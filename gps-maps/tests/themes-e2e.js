// Browser test of the themes (menu > Themes).
//   BASE_URL=http://localhost:8765/ REGION=miami DEVICE=android|desktop OUT=out node themes-e2e.js
// Checks: the menu item is there and opens the strip; every theme draws the map AND the route on
// the screen (looks at the pixels of a screenshot, not only at what MapLibre reports); switching
// keeps the route; the choice survives a reload, opens in new tabs
// and reaches tabs that are already open; Original removes every trace; the item is hidden
// on the legacy engine; no page errors; only the site and the map tiles are contacted.
"use strict";
const fs = require("fs");
const path = require("path");
let pw;
try { pw = require("playwright"); } catch (e) { pw = require(path.join(process.env.NODE_PATH || "", "playwright")); }
const BASE = process.env.BASE_URL || "http://localhost:8765/";
const OUT = process.env.OUT || "out";
const REGION = process.env.REGION || "chicago";
const ANDROID = (process.env.DEVICE || "android") !== "desktop";
const HERE = JSON.parse(fs.readFileSync(path.join(__dirname, "regions", REGION + ".json"), "utf8")).e2e.here;
fs.mkdirSync(OUT, { recursive: true });

let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail !== undefined ? " - " + detail : ""));
}

(async () => {
  const browser = await pw.chromium.launch({
    channel: process.env.PW_CHANNEL || undefined, executablePath: process.env.CHROME_PATH || undefined,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
  });
  const context = await browser.newContext({
    ...(ANDROID ? { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } }),
    geolocation: { latitude: HERE[0], longitude: HERE[1], accuracy: 20 }, permissions: ["geolocation"],
    locale: "en-US", serviceWorkers: "block", ignoreHTTPSErrors: !!process.env.HTTPS_PROXY
  });
  const page = await context.newPage();
  const errors = [], hosts = new Set();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { const u = new URL(r.url()); if (/^http/.test(u.protocol)) hosts.add(u.hostname); });

  const settled = () => page.evaluate(async () => {
    const m = window.__map, t0 = performance.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(250);
    while (!(m.loaded() && m.areTilesLoaded() && !m.isMoving()) && performance.now() - t0 < 20000) await wait(60);
    await wait(250);
  });
  // how much of the free part of the map (between the panels, without markers) has detail
  const detail = async () => {
    const shot = (await page.screenshot()).toString("base64");
    return page.evaluate(async (b64) => {
      const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
      const top = document.getElementById("dirPanel").getBoundingClientRect().bottom + 8;
      const bottom = document.getElementById("sheet").getBoundingClientRect().top - 8;
      const wide = innerWidth > 700, x = wide ? 520 : 10, w = wide ? 600 : 290;
      const y = wide ? 100 : top, h = wide ? 500 : bottom - top;
      const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h);
      const g = c.getContext("2d"), k = img.width / innerWidth;
      g.drawImage(img, x * k, y * k, w * k, h * k, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let cells = 0, busy = 0;
      for (let cy = 0; cy + 20 <= c.height; cy += 20) for (let cx = 0; cx + 20 <= c.width; cx += 20) {
        cells++;
        let lo = 999, hi = -1;
        for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) {
          const p = ((cy + j) * c.width + cx + i) * 4, v = (d[p] + d[p + 1] + d[p + 2]) / 3;
          if (v < lo) lo = v; if (v > hi) hi = v;
        }
        if (hi - lo > 6) busy++;
      }
      return Math.round(100 * busy / cells);
    }, shot);
  };
  const pick = (id) => page.evaluate((id) => {
    if (document.getElementById("themeSheet").classList.contains("hidden")) document.getElementById("miTheme").click();
    document.querySelector('.theme-opt[data-theme="' + id + '"]').click();
  }, id);

  await page.goto(BASE);
  await page.waitForSelector("body.map-ready", { timeout: 60000 });
  await page.click("#menuBtn");
  check("Themes is in the menu", await page.isVisible("#miTheme"));
  await page.waitForTimeout(400);
  await page.click("#miTheme");
  check("the strip opens", await page.isVisible("#themeSheet"));
  const ids = await page.evaluate(() => window.GpsThemes.LIST.map((t) => t.id));
  check("12 themes and Original", ids.length === 12 && (await page.locator(".theme-opt").count()) === 13);
  await page.click("#themeClose");

  const to = [HERE[0] + 0.018, HERE[1] - 0.012];
  await page.evaluate((h) => { location.hash = h; }, "#route=" + HERE.slice(0, 2).join(",") + ";" + to.join(",") + ";bike");
  await page.waitForSelector("#stepList", { timeout: 90000 });
  for (const id of [""].concat(ids)) {
    await pick(id);
    await page.waitForTimeout(300);
    await page.click("#themeClose");
    await settled();
    const r = await page.evaluate(() => ({ cls: document.body.className, route: window.__map.queryRenderedFeatures({ layers: ["route-line"] }).length }));
    const busy = await detail();
    check((id || "original") + ": map and route on the screen",
      busy >= 15 && r.route > 0 && (id ? r.cls.includes("t-" + id) : !/themed/.test(r.cls)), busy + "% of the map has detail, route pieces " + r.route);
    if (id === "chart" || id === "bit") await page.screenshot({ path: path.join(OUT, "theme-" + id + ".png") });
  }

  await pick("moon");
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForSelector("body.map-ready", { timeout: 60000 });
  check("the choice survives a reload", await page.evaluate(() => document.body.classList.contains("t-moon")));
  await pick("");
  await page.waitForTimeout(500);
  check("Original removes the theme", await page.evaluate(() => !/(^| )(themed|t-)/.test(document.body.className) && !localStorage.getItem("gpsmaps.theme")));

  // a new tab opens in the chosen theme; a change in one tab reaches the other open tab
  await pick("glass");
  const tab2 = await context.newPage();
  tab2.on("pageerror", (e) => errors.push("tab 2: " + e.message));
  await tab2.goto(BASE);
  await tab2.waitForSelector("body.map-ready", { timeout: 60000 });
  const look = (p) => p.evaluate(() => (document.body.className.match(/(?:^| )t-(?!dark|bottom)(\w+)/) || [, "original"])[1] + "/" + (window.__map.getLayer("gm-bg") ? window.__map.getPaintProperty("gm-bg", "background-color") : "original map"));
  check("a new tab opens in the chosen theme", (await look(tab2)).startsWith("glass/#"), await look(tab2));
  for (const id of ["china", ""]) {
    await tab2.evaluate((id) => { document.getElementById("miTheme").click(); document.querySelector('.theme-opt[data-theme="' + id + '"]').click(); }, id);
    const want = id || "original";
    let a = "", b = "";
    for (let i = 0; i < 50; i++) {
      await page.waitForTimeout(100);
      a = await look(page).catch(() => ""); b = await look(tab2).catch(() => "");
      if (a === b && a.startsWith(want + "/") && (id ? a.includes("#") : a.includes("original map"))) break;
    }
    check("the other open tab follows to " + want, a === b && a.startsWith(want + "/") && (id ? a.includes("#") : a.includes("original map")), a + " and " + b);
  }
  await tab2.close();

  await page.goto(BASE + "?legacy=1");
  await page.waitForSelector("body.map-ready", { timeout: 60000 });
  check("no Themes item on the legacy engine", !(await page.evaluate(() => { const e = document.getElementById("miTheme"); return e && getComputedStyle(e).display !== "none"; })));

  check("no page errors", !errors.length, errors.join(" | ") || undefined);
  const other = [...hosts].filter((h) => h !== new URL(BASE).hostname && h !== "tiles.openfreemap.org");
  check("only the site and the map tiles are contacted", !other.length, [...hosts].join(", "));
  await browser.close();
  console.log(failed ? failed + " FAILED" : "all passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
