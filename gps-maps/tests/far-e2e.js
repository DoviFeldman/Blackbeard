// Browser test of a trip between areas that do not touch, and of search in a far area.
//   BASE_URL=http://localhost:8765/ OUT=out DEVICE=desktop|android node far-e2e.js
// Uses tests/regions/cross.json "far": the browser is at trips[0]'s start.
// Checks: nothing but this area's files before the trip; then only the destination's directions and the
// main roads are downloaded; one route with a turn list, also after a swap; walking says why it can't;
// a place with a far area's town in the text offers that area, and is found there; no other hosts.
"use strict";
const fs = require("fs");
const path = require("path");
let pw;
try { pw = require("playwright"); } catch (e) { pw = require(path.join(process.env.NODE_PATH || "", "playwright")); }
const BASE = process.env.BASE_URL || "http://localhost:8765/", OUT = process.env.OUT || "out-far", DEVICE = process.env.DEVICE || "android";
const FAR = JSON.parse(fs.readFileSync(path.join(__dirname, "regions", "cross.json"), "utf8")).far;
const [A, B] = FAR.trips[0], S = FAR.search;
fs.mkdirSync(OUT, { recursive: true });
let fail = 0;
function check(name, ok, detail) { if (!ok) fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + String(detail).slice(0, 700) : "")); }
const logs = [], data = [], hosts = new Set(), errors = [];
async function waitLog(re, ms, from) {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) {
    const l = logs.slice(from).find((x) => re.test(x));
    if (l) return l;
    await new Promise((r) => setTimeout(r, 50));
  }
  return "timeout waiting for " + re;
}
(async () => {
  const dev = DEVICE === "android" ? Object.assign({}, pw.devices["Galaxy S24"] || pw.devices["Galaxy S9+"]) : { viewport: { width: 1280, height: 800 } };
  delete dev.defaultBrowserType;
  const browser = await pw.chromium.launch({ channel: process.env.PW_CHANNEL || undefined, executablePath: process.env.CHROME_PATH || undefined, args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const context = await browser.newContext(Object.assign(dev, { geolocation: { latitude: A[0], longitude: A[1], accuracy: 10 }, permissions: ["geolocation"], locale: "en-US", serviceWorkers: "block" }));
  const page = await context.newPage();
  page.on("console", (m) => { logs.push(m.text()); if (/^GPSMAPS (route|graph|search|Loading)/.test(m.text())) console.log("   [app] " + m.text().slice(0, 250)); });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (q) => {
    const m = /\/data\/([^/?#]+\.gm[gs])/.exec(q.url());
    if (m) data.push(m[1]);
    if (/^https?:/.test(q.url())) hosts.add(new URL(q.url()).host);
  });
  const uniq = () => Array.from(new Set(data)).sort();
  const state = () => page.evaluate(() => window.gpsMaps.getState());
  const shot = async (n) => { await page.waitForTimeout(4000); await page.screenshot({ path: path.join(OUT, n) }); };
  try {
    const home = FAR.homes[0], dest = FAR.homes[1], ov = FAR.overview;
    await page.goto(BASE + "#route=" + A[0] + "," + A[1] + ";" + B[0] + "," + B[1] + ";fastest", { waitUntil: "domcontentloaded" });
    let r = await waitLog(/route (ok|failed)/, 180000, 0);
    let st = await state();
    check(A[2] + " -> " + B[2] + ": one route over the main roads", /route ok/.test(r) && r.includes(ov) && st.routerAreas.join("+") === [home, dest, ov].join("+"), r);
    const g = uniq().filter((f) => /-graph/.test(f));
    check("only the two areas' directions and the main roads were downloaded, once each", g.join() === [home, dest, ov].map((x) => x + "-graph.gmg").sort().join() &&
      data.filter((f) => /-graph/.test(f)).length === 3, data.join(", "));
    const steps = await page.$$eval("#stepList li .t", (l) => l.map((x) => x.textContent.trim()));
    check("turn list from start to arrival", steps.length > 10 && /^Head /.test(steps[0]) && /Arrive/.test(steps[steps.length - 1]), steps.length + " steps");
    await shot("X1-far-route.png");
    let mark = logs.length;
    await page.click("#dirSwap");
    r = await waitLog(/route (ok|failed)/, 60000, mark);
    check("the way back (swap), nothing downloaded again", /route ok/.test(r) && data.filter((f) => /-graph/.test(f)).length === 3, r);
    mark = logs.length;
    await page.click('#modes .mode[data-mode="walk"]');
    await page.waitForTimeout(3000);
    const txt = await page.evaluate(() => document.body.innerText);
    const said = (txt.match(/.*too long to walk.*/i) || ["no message"])[0];
    check("walking that far: a clear message", said !== "no message", said);
    await shot("X2-far-walk.png");
    await page.click("#dirClose");
    mark = logs.length;
    await page.click("#searchInput");
    await page.fill("#searchInput", S[0]);
    const more = page.locator('#searchResults li.r-more[data-region="' + dest + '"]');
    const offered = await more.waitFor({ state: "visible", timeout: 60000 }).then(() => true, () => false);
    check("search \"" + S[0] + "\" from " + home + ": offers to search " + dest + ", not downloaded yet", offered && !data.includes(dest + "-search.gms"), uniq().join(", "));
    await shot("X3-far-search-offer.png");
    if (offered) {
      await more.click();
      const hit = page.locator('#searchResults li[data-area="' + dest + '"]').filter({ hasText: new RegExp(S[1], "i") }).first();
      check("one tap finds it there", await hit.waitFor({ state: "visible", timeout: 60000 }).then(() => true, () => false), uniq().join(", "));
      await shot("X4-far-search.png");
    }
    const site = new URL(BASE).host;
    check("only the site and the map tiles are contacted", Array.from(hosts).every((h) => h === site || /(^|\.)openfreemap\.org$/.test(h)), Array.from(hosts).join(", "));
    check("no page errors", errors.length === 0, errors.join(" | "));
  } catch (e) { check("far-trip scenario completed", false, e.stack || e.message); }
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
