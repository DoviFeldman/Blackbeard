// Browser test of saved places, "Save my parking" and the history.
//   BASE_URL=http://localhost:8765/ OUT=out DEVICE=android|desktop REGION=nj-shore node places-e2e.js
//   STUB=1 answers map-tile requests locally; CHROME_PATH uses an installed Chrome.
"use strict";
const fs = require("fs");
const path = require("path");
let pw;
try { pw = require("playwright"); } catch (e) { pw = require(path.join(process.env.NODE_PATH || "", "playwright")); }
const BASE = process.env.BASE_URL || "http://localhost:8765/";
const OUT = process.env.OUT || "out-places";
const REGION = process.env.REGION || "nj-shore";
const FX = JSON.parse(fs.readFileSync(path.join(process.env.FIXTURE_DIR || path.join(__dirname, "regions"), REGION + ".json"), "utf8")).e2e;
fs.mkdirSync(OUT, { recursive: true });
let bad = 0, n = 0;
function check(name, ok, detail) { n++; if (!ok) bad++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + String(detail).slice(0, 500) : "")); }

(async () => {
  const phone = (process.env.DEVICE || "android") === "android";
  const d = phone ? Object.assign({}, pw.devices["Galaxy S9+"] || pw.devices["Galaxy S8"]) : { viewport: { width: 1280, height: 800 } };
  delete d.defaultBrowserType;
  const browser = await pw.chromium.launch({ channel: process.env.PW_CHANNEL || undefined, executablePath: process.env.CHROME_PATH || undefined,
    args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const context = await browser.newContext(Object.assign(d, { geolocation: { latitude: FX.here[0], longitude: FX.here[1], accuracy: 10 }, permissions: ["geolocation"], locale: "en-US", serviceWorkers: "block" }));
  if (process.env.STUB === "1") await context.route("https://tiles.openfreemap.org/**", (r) => (r.request().url().includes("/styles/")
    ? r.fulfill({ contentType: "application/json", body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef0e6" } }] }) })
    : r.fulfill({ status: 200, contentType: "application/x-protobuf", body: Buffer.alloc(0) })));
  const page = await context.newPage();
  const errors = [], hosts = new Set(), logs = [];
  page.on("console", (m) => { logs.push(m.text()); if (m.type() === "error" && !/fonts\/|404/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (/^https?:/.test(r.url())) hosts.add(new URL(r.url()).host); });
  const tap = (sel) => (phone ? page.tap(sel) : page.click(sel));
  const shot = (f) => page.waitForTimeout(700).then(() => page.screenshot({ path: path.join(OUT, f) }));
  const store = (k) => page.evaluate((x) => JSON.parse(localStorage.getItem("gpsmaps." + x) || "[]"), k);
  const rows = (sel) => page.$$eval(sel + " li", (l) => l.map((x) => ({ cls: x.className, name: (x.querySelector(".r-name") || x).textContent, sub: (x.querySelector(".r-sub") || { textContent: "" }).textContent })));
  const visible = (sel) => page.$eval(sel, (e) => !e.classList.contains("hidden"));
  const toast = () => page.$eval("#toast", (e) => e.textContent);
  const ready = async () => { await page.waitForSelector("body.map-ready", { timeout: 60000 }); await page.waitForFunction(() => window.gpsMaps.getState().region, null, { timeout: 20000 }); };
  const menu = async (id) => { await tap("#menuBtn"); await page.waitForTimeout(350); await tap(id); await page.waitForTimeout(350); };
  // search for a place and open the first result; returns its name
  async function find(q) {
    await tap("#searchInput");
    await page.fill("#searchInput", q);
    const li = page.locator("#searchResults li[data-lat]").first();
    await li.waitFor({ state: "visible", timeout: 60000 });
    const name = (await li.locator(".r-name").textContent()).trim();
    if (phone) await li.tap(); else await li.click();
    await page.waitForSelector("#sheetSave");
    await page.waitForTimeout(300);
    return name;
  }
  async function empty() { await page.fill("#searchInput", ""); await page.evaluate(() => document.activeElement.blur()); await page.waitForTimeout(300); }
  try {
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await ready();
    await tap("#searchInput");
    let r = await rows("#searchResults");
    check("first use: tapping the search bar offers \"Save my parking\" only", r.length === 1 && r[0].name === "Save my parking", JSON.stringify(r));

    // ---------- parking ----------
    await page.locator("#searchResults .r-park").click();
    await page.waitForFunction(() => /Parking saved/.test(document.getElementById("toast").textContent), null, { timeout: 20000 });
    let s = await store("saved");
    check("one tap saves the parking at my position", s.length === 1 && s[0].parking && Math.abs(s[0].lat - FX.here[0]) < 1e-4 && Math.abs(s[0].lon - FX.here[1]) < 1e-4, JSON.stringify(s));
    check("the parking card shows when it was saved", /^Saved today \d/.test(await page.$eval("#sheetBody .sub", (e) => e.textContent)), await page.$eval("#sheetBody .sub", (e) => e.textContent));
    await shot("P01-parking.png");

    // ---------- star ----------
    const a = await find(FX.place[0]);
    check("a new place is not saved yet", await page.getAttribute("#sheetSave", "aria-pressed") === "false");
    const box = await page.$eval("#sheetSave", (e) => { const b = e.getBoundingClientRect(); return { r: b.right, w: innerWidth, size: b.width, icons: Array.from(e.querySelectorAll("svg")).filter((x) => getComputedStyle(x).display !== "none").length }; });
    check("the star is an icon at the right of the name, inside the screen", box.r <= box.w && box.size >= 40 && box.icons === 1, JSON.stringify(box));
    await tap("#sheetSave");
    s = await store("saved");
    check("the star saves the place", s.length === 2 && s.some((p) => p.name === a) && await page.getAttribute("#sheetSave", "aria-pressed") === "true" && await toast() === "Saved", s.map((p) => p.name).join(" | "));
    await shot("P02-place-saved.png");

    await empty();
    await tap("#searchInput");
    r = await rows("#searchResults");
    check("tapping the search bar shows the saved places at once: parking, then the place, then History",
      r.map((x) => x.name).join("|") === ["Save my parking", "My parking", a, "History"].join("|"), r.map((x) => x.name).join(" | "));
    await shot("P03-search-saved.png");
    await page.locator("#searchResults .r-saved").nth(1).click();
    await page.waitForTimeout(400);
    check("a saved place opens with one tap, its star is on", await page.$eval("#sheetBody h2", (e) => e.textContent) === a && await page.getAttribute("#sheetSave", "aria-pressed") === "true" && !(await visible("#searchResults")));
    await tap("#searchInput");
    check("tapping the search bar again with that name in it shows them too", (await rows("#searchResults")).some((x) => x.name === "My parking"));
    await page.fill("#searchInput", "");
    check("clearing the text shows them too", (await rows("#searchResults")).some((x) => x.name === a) && await visible("#searchResults"));
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(400);
    check("leaving the search bar closes the list", !(await visible("#searchResults")));

    // ---------- rename, type its name ----------
    await menu("#miSaved");
    check("menu > Saved places lists them", (await page.$$eval("#placesList .ro-name", (l) => l.map((x) => x.textContent))).join("|") === "My parking|" + a);
    await tap("#placesList .pr-edit");
    await page.fill("#placesList input", "Home <b>");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    check("rename", (await page.$$eval("#placesList .ro-name", (l) => l.map((x) => x.textContent))).join("|") === "My parking|Home <b>");
    await shot("P04-saved-list.png");
    await tap("#placesClose");
    await tap("#searchInput");
    await page.fill("#searchInput", "hom");
    await page.waitForTimeout(1500);
    r = await rows("#searchResults");
    check("typing its name finds it first", r[0].name === "Home <b>" && /r-saved/.test(r[0].cls), r.slice(0, 3).map((x) => x.name).join(" | "));
    await empty();
    await find(FX.place[0]);
    check("the renamed place is still recognised as saved", await page.getAttribute("#sheetSave", "aria-pressed") === "true");

    // ---------- directions ----------
    await tap("#sheetDir");
    await page.waitForFunction(() => window.gpsMaps.getState().route || /route/i.test(document.getElementById("sheetBody").textContent), null, { timeout: 60000 }).catch(() => {});
    await tap("#toInput");
    await page.waitForTimeout(200);
    r = await rows("#dirResults");
    check("directions: tapping a field shows Your location and the saved places", r.map((x) => x.name).join("|") === "Your location|My parking|Home <b>", r.map((x) => x.name).join(" | "));
    await shot("P05-directions-saved.png");
    await page.locator("#dirResults .r-saved").first().click();
    check("one tap on My parking sets it as the destination", await page.$eval("#toInput", (e) => e.value) === "My parking");
    await page.waitForTimeout(500);
    await tap("#dirClose");

    // ---------- history ----------
    await empty();
    const b = await find(FX.place[1] || "library");
    let h = await store("history");
    check("history keeps the places in order of time, the same one twice in a row counts once",
      h[0].name === b && h.every((p, i) => !i || h[i - 1].ts >= p.ts) && h.every((p, i) => !i || p.name !== h[i - 1].name || p.lat !== h[i - 1].lat), h.map((p) => p.name).join(" | "));
    // a day ago and older: shown with the day
    await page.evaluate(() => { const l = JSON.parse(localStorage.getItem("gpsmaps.history")); l.push(Object.assign({}, l[0], { name: "Old place", ts: Date.now() - 86400000 })); localStorage.setItem("gpsmaps.history", JSON.stringify(l)); });
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready();
    await menu("#miHistory");
    const hl = await page.$$eval("#placesList .place-row", (l) => l.map((x) => x.querySelector(".ro-name").textContent + " / " + x.querySelector(".ro-sub").textContent));
    check("after a reload, menu > History lists them newest first with the time", hl[0].indexOf(b + " / Today ") === 0 && /^Old place \/ Yesterday /.test(hl[hl.length - 1]) && hl.length === h.length + 1, hl.join(" | "));
    await shot("P06-history.png");
    await page.locator("#placesList .pr-x").last().click();
    check("x removes one entry", (await store("history")).length === h.length);
    await tap("#placesClear");
    check("Clear history asks for a second tap", (await store("history")).length === h.length && /again/.test(await page.$eval("#placesClear", (e) => e.textContent)));
    await tap("#placesClear");
    check("Clear history clears it and keeps the saved places", (await store("history")).length === 0 && (await store("saved")).length === 2);
    await tap("#placesClose");

    // ---------- parking again, no good position ----------
    await context.setGeolocation({ latitude: FX.here[0] + 0.002, longitude: FX.here[1], accuracy: 12 });
    await page.waitForTimeout(1500);
    await menu("#miParking");
    await page.waitForFunction((lat) => { const p = JSON.parse(localStorage.getItem("gpsmaps.saved")).find((x) => x.parking); return Math.abs(p.lat - lat) < 1e-4; }, FX.here[0] + 0.002, { timeout: 20000 }).catch(() => {});
    s = await store("saved");
    check("menu > Save my parking replaces the old spot", s.filter((p) => p.parking).length === 1 && Math.abs(s.find((p) => p.parking).lat - FX.here[0] - 0.002) < 1e-4, JSON.stringify(s.map((p) => [p.name, p.lat])));
    await context.setGeolocation({ latitude: FX.here[0] + 0.01, longitude: FX.here[1], accuracy: 900 });
    await page.waitForTimeout(16000);
    await menu("#miParking");
    await page.waitForFunction(() => /Parking not saved/.test(document.getElementById("toast").textContent), null, { timeout: 20000 }).catch(() => {});
    s = await store("saved");
    check("a position that is far too rough is not saved as parking, and it says so", /Parking not saved/.test(await toast()) && Math.abs(s.find((p) => p.parking).lat - FX.here[0] - 0.002) < 1e-4, await toast());

    await menu("#miSaved");
    await page.locator("#placesList .pr-x").first().click();
    check("x in Saved places removes it", (await store("saved")).length === 1);
    await tap("#placesClose");
    await tap("#menuBtn");
    await shot("P07-menu.png");
    const m = await page.$eval("#drawer", (e) => ({ h: e.clientHeight, sh: e.scrollHeight, scroll: getComputedStyle(e).overflowY }));
    check("every menu item can be reached", m.sh <= m.h || m.scroll === "auto", JSON.stringify(m));
    await page.evaluate(() => document.getElementById("drawerScrim").click());
    const site = new URL(BASE).host;
    check("privacy: only the site and the map tiles were contacted", Array.from(hosts).every((x) => x === site || /(^|\.)openfreemap\.org$/.test(x)), Array.from(hosts).join(", "));
  } catch (e) { check("places scenario completed", false, e.stack || e.message); await page.screenshot({ path: path.join(OUT, "P99-error.png") }).catch(() => {}); }
  check("no console or page errors", !errors.length, errors.slice(0, 4).join(" || "));
  await browser.close();
  console.log(n - bad + "/" + n + " saved places checks passed (" + (phone ? "phone" : "desktop") + ", " + REGION + ")");
  process.exit(bad ? 1 : 0);
})();
