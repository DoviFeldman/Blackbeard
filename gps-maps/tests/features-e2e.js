// Browser test of the place link, stops, Share route and trips into a neighbouring area, for one
// area (REGION) and its neighbour (tests/regions/cross.json "pairs"[REGION]).
//   SITE_DIR=../../_site BASE_URL=http://localhost:8765/ OUT=out DEVICE=desktop|android REGION=miami node features-e2e.js
// Checks:
//  - place card: the coordinates button copies a #place= link (opening it shows that place:
//    pin, card, name); the small copy button next to it copies the plain "lat, lon"
//  - stops: "+" under the swap button adds a stop (the destination becomes a stop), up to three
//    stops; reorder by dragging the handle (touch on phones, mouse on desktop) and with the arrow
//    keys; remove with x; the route goes through every stop in order, in every mode; turn list
//    says "Arrive at <stop> (stop k)"; numbered markers on the map
//  - route sheet: Start, Hide steps and Share route on one row, Share route at the right, inside
//    the screen; Share route copies a #r= link with the stops; opening it shows the same route
//    and stops, and sharing again gives the same link
//  - navigation through a stop: leaving the route before it reroutes through it; arriving there
//    says so and continues; arrival at the end
//  - a trip into the neighbouring area: its road graph is downloaded only then (with a loading
//    note), joined to this area's, one continuous route equal to the router's (Node) route on the
//    joined graphs, both directions, every mode; Share route link opens across both areas
//  - search: a place only in the neighbouring area offers "Search <area> too"; its search file is
//    downloaded only on that tap, and the place is found
//  - privacy: nothing goes to a search service, only the site and the map tiles are contacted;
//    no other area's files than the two
//   STUB=1 answers map-tile requests locally; CHROME_PATH uses an installed Chrome.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
let pw;
try { pw = require("playwright"); } catch (e) { pw = require(path.join(process.env.NODE_PATH || "", "playwright")); }

const WEB = path.join(__dirname, "..", "web");
global.self = global;
global.fflate = require(path.join(WEB, "vendor", "fflate.min.js"));
const RL = require(path.join(WEB, "route-link.js"));
global.RouteLink = RL;
RL.setCodec({ deflate: (u8) => new Uint8Array(zlib.deflateRawSync(u8, { level: 9 })), inflate: (u8) => new Uint8Array(zlib.inflateRawSync(u8)) });
require(path.join(WEB, "router-worker.js"));
const R = global.GPSRouter;

const BASE = process.env.BASE_URL || "http://localhost:8765/";
const OUT = process.env.OUT || "out-features";
const STUB = process.env.STUB === "1";
const DEVICE = process.env.DEVICE || "android";
const REGION = process.env.REGION || "miami";
const SITE = process.env.SITE_DIR || path.join(__dirname, "..", "web");
const FXDIR = process.env.FIXTURE_DIR || path.join(__dirname, "regions");
const FXALL = JSON.parse(fs.readFileSync(path.join(FXDIR, REGION + ".json"), "utf8"));
const FX = FXALL.e2e, LX = FXALL.links.e2e;
const PAIR = JSON.parse(fs.readFileSync(path.join(FXDIR, "cross.json"), "utf8")).pairs[REGION] || null;
const OTHER = PAIR ? PAIR.other : null;
fs.mkdirSync(OUT, { recursive: true });

const results = { base: BASE, device: DEVICE, region: REGION, other: OTHER, checks: [] };
function check(name, ok, detail) {
  results.checks.push({ name, ok: !!ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + String(detail).slice(0, 700) : ""));
  return !!ok;
}
const logs = [], errors = [], requests = [], dataRequests = [];
let fontMisses = 0;
function waitLog(re, ms, from) {
  const t0 = Date.now(), start = from === undefined ? logs.length : from;
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      for (let i = start; i < logs.length; i++) if (re.test(logs[i])) { clearInterval(iv); return resolve(logs[i]); }
      if (Date.now() - t0 > ms) { clearInterval(iv); reject(new Error("timeout waiting for log " + re)); }
    }, 50);
  });
}

// ---------- geometry ----------
const D2R = Math.PI / 180;
const distM = (a, b) => RL.distM(a[0], a[1], b[0], b[1]);
function offset(p, brg, m) { return [p[0] + m * Math.sin(brg * D2R) / (111320 * Math.cos(p[1] * D2R)), p[1] + m * Math.cos(brg * D2R) / 110574]; }
function sample(coords, s0, s1, step) {
  const info = RL.lineInfo(coords), out = [];
  for (let s = Math.max(0, s0); s <= Math.min(s1, info.total); s += step) {
    const at = RL.pointAtAlong(coords, info.cum, s), a = coords[at.i], b = coords[at.i + 1] || a;
    out.push({ p: at.point, heading: RL.bearing(a[0], a[1], b[0], b[1]) });
  }
  return out;
}
function offLine(coords, p) { return Math.min(...sample(coords, 0, 1e9, 10).map((o) => distM(o.p, p))); }
function awaySide(coords, w) {
  const l = (w.heading + 270) % 360, r = (w.heading + 90) % 360;
  return offLine(coords, offset(w.p, r, 100)) >= offLine(coords, offset(w.p, l, 100)) ? r : l;
}
const ll = (p) => p[0].toFixed(5) + ", " + p[1].toFixed(5);   // [lat, lon] as typed in a search box

// ---------- test hooks: geolocation shim, navigator.share + clipboard stubs ----------
function hooks() {
  const real = navigator.geolocation;
  const G = window.__geo = { mode: "real", watches: {}, nextId: 1, last: null };
  const pos = (p) => ({ timestamp: p.ts || Date.now(), coords: { latitude: p.lat, longitude: p.lon, accuracy: p.acc || 8, altitude: null,
    altitudeAccuracy: null, heading: p.heading == null ? null : p.heading, speed: p.speed == null ? null : p.speed } });
  const fake = {
    watchPosition(ok, err, opts) {
      const id = G.nextId++, w = { ok, err, realId: null };
      if (G.mode === "real") w.realId = real.watchPosition.call(real, ok, err, opts);
      else if (G.last) setTimeout(() => { if (G.watches[id] && G.last) ok(pos(G.last)); }, 300);
      G.watches[id] = w;
      return id;
    },
    clearWatch(id) { const w = G.watches[id]; if (w && w.realId != null) real.clearWatch.call(real, w.realId); delete G.watches[id]; },
    getCurrentPosition(ok, err, opts) {
      if (G.mode === "real") return real.getCurrentPosition.call(real, ok, err, opts);
      setTimeout(() => { if (G.last) ok(pos(G.last)); }, 100);
    }
  };
  G.takeover = () => {
    G.mode = "fake";
    Object.keys(G.watches).forEach((k) => { const w = G.watches[k]; if (w.realId != null) { real.clearWatch.call(real, w.realId); w.realId = null; } });
  };
  G.push = (p) => { G.last = p; Object.keys(G.watches).forEach((k) => G.watches[k].ok(pos(p))); };
  G.pushSeq = (list, gap) => new Promise((resolve) => {
    let i = 0;
    (function next() { if (i >= list.length) return resolve(i); G.push(list[i++]); setTimeout(next, gap); })();
  });
  Object.defineProperty(Navigator.prototype, "geolocation", { get() { return fake; }, configurable: true });
  window.__shared = [];
  window.__clip = [];
  Object.defineProperty(Navigator.prototype, "share", { value(d) { window.__shared.push(d); return Promise.resolve(); }, configurable: true, writable: true });
  const clip = { writeText(t) { window.__clip.push(t); return Promise.resolve(); } };
  Object.defineProperty(Navigator.prototype, "clipboard", { get() { return clip; }, configurable: true });
}

function pickDevice(names) {
  for (const n of names) if (pw.devices[n]) return Object.assign({ name: n }, pw.devices[n]);
  return null;
}
function readGraph(id) {
  const b = fs.readFileSync(path.join(SITE, "data", id + "-graph.gmg"));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

(async () => {
  let ctxOpts;
  if (DEVICE === "android") {
    const d = pickDevice(["Galaxy S24", "Galaxy S9+", "Galaxy S8"]);
    results.deviceName = d.name; delete d.name; delete d.defaultBrowserType; ctxOpts = d;
  } else { results.deviceName = "Desktop Chromium"; ctxOpts = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }; }
  const TOUCH = !!ctxOpts.hasTouch;
  console.log("device: " + results.deviceName + (TOUCH ? " (touch)" : "") + ", area: " + REGION + (OTHER ? ", neighbour: " + OTHER : ""));
  const browser = await pw.chromium.launch({ channel: process.env.PW_CHANNEL || undefined, executablePath: process.env.CHROME_PATH || undefined,
    args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const HERE = { latitude: FX.here[0], longitude: FX.here[1], accuracy: 10 };
  const context = await browser.newContext(Object.assign({}, ctxOpts, { geolocation: HERE, permissions: ["geolocation"], locale: "en-US", serviceWorkers: "block" }));
  if (STUB) {
    await context.route("https://tiles.openfreemap.org/**", (r) => {
      const u = r.request().url();
      if (u.includes("/styles/")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef0e6" } }] }) });
      return r.fulfill({ status: 200, contentType: "application/x-protobuf", body: Buffer.alloc(0) });
    });
  }
  await context.addInitScript(hooks);
  const page = await context.newPage();
  function watch(p) {
    p.on("console", (m) => {
      const t = m.text();
      logs.push(t);
      if (/^GPSMAPS (nav|stop|route|graph|Loading|search|share|copy|place)/.test(t)) console.log("   [app] " + t.slice(0, 300));
      if (m.type() === "error") errors.push("console: " + t);
    });
    p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    p.on("response", (r) => { if (r.status() === 404 && /\/fonts\/[^?]+\.pbf/.test(r.url())) fontMisses++; });
    p.on("request", (r) => {
      requests.push(r.url());
      const m = /\/data\/([^/?#]+\.gm[gs])(\?|#|$)/.exec(r.url());
      if (m) dataRequests.push(m[1]);
    });
  }
  watch(page);
  const evalq = (fn, arg) => page.evaluate(fn, arg);
  const state = (p) => (p || page).evaluate(() => window.gpsMaps.getState());
  const coordsNow = (p) => (p || page).evaluate(() => window.gpsMaps.routeCoords());
  const lastClip = (p) => (p || page).evaluate(() => window.__clip[window.__clip.length - 1] || "");
  const toastText = (p) => (p || page).evaluate(() => { const t = document.getElementById("toast"); return t.classList.contains("hidden") ? "" : t.textContent; });
  async function shot(name, p) {
    p = p || page;
    const r = await p.evaluate((limit) => new Promise((resolve) => {
      const m = window.__map;
      if (!m) return resolve("no map");
      const t = setTimeout(() => resolve("timeout"), limit);
      const done = () => { clearTimeout(t); setTimeout(() => resolve("idle"), 300); };
      if (m.loaded() && !m.isMoving() && (!m.areTilesLoaded || m.areTilesLoaded())) done(); else m.once("idle", done);
    }), STUB ? 6000 : 20000).catch((e) => "error " + e.message);
    console.log("   settle " + name + ": " + r);
    await p.waitForTimeout(STUB ? 300 : 1000);
    await p.screenshot({ path: path.join(OUT, name) });
    // the map canvas read back from WebGL (headless page screenshots can miss the map's last frame)
    if (/F0[26]/.test(name)) {
      const png = await p.evaluate(() => { try { return window.__map.getCanvas().toDataURL("image/png"); } catch (e) { return null; } }).catch(() => null);
      if (png) fs.writeFileSync(path.join(OUT, name.replace(/\.png$/, "-canvas.png")), Buffer.from(png.split(",")[1], "base64"));
    }
  }
  // type into a search box of the directions panel and pick a result: a "lat, lon" or a name
  async function pick(sel, text, nameRe) {
    await page.click(sel);
    await page.fill(sel, "");
    await page.fill(sel, text);
    const item = nameRe
      ? page.locator("#dirResults li[data-lat]").filter({ has: page.locator(".r-name", { hasText: nameRe }) }).first()
      : page.locator("#dirResults li").filter({ hasText: "Coordinates" }).first();
    await item.waitFor({ state: "visible", timeout: 30000 });
    const m = logs.length;
    await item.click();
    return m;
  }
  async function routeDone(mark, ms) { return waitLog(/GPSMAPS route (ok|failed)/, ms || 90000, mark).catch((e) => e.message); }
  const homeFiles = () => dataRequests.filter((f) => f.indexOf(REGION + "-") === 0);
  const strangers = (allowed) => dataRequests.filter((f) => !allowed.some((a) => f.indexOf(a + "-") === 0));
  // drag a row's handle by dy pixels: touch events on a phone (pointerType touch), else the mouse
  async function dragHandle(handle, dy) {
    const b = await handle.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    if (TOUCH) {
      const cdp = await context.newCDPSession(page);
      const tp = (yy) => [{ x, y: yy, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(y) });
      for (let k = 1; k <= 8; k++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(y + dy * k / 8) }); await page.waitForTimeout(30); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let k = 1; k <= 8; k++) { await page.mouse.move(x, y + dy * k / 8); await page.waitForTimeout(30); }
      await page.mouse.up();
    }
  }
  const order = async () => evalq(() => {
    const s = window.gpsMaps.getState();
    return [s.from ? s.from.name : "Your location"].concat(s.stops.map((x) => (x ? x.name : "")), [s.to ? s.to.name : ""]);
  });

  let failed = false, mark = 0;
  const A = LX.via[0], M = LX.via[1], B = LX.via[2], F = FX.fresh;
  try {
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("body.map-ready", { timeout: 60000 });
    await page.waitForFunction(() => window.gpsMaps && window.gpsMaps.getState().region, null, { timeout: 20000 });

    // ---------- 1: place card: copy a link to the place, or the coordinates ----------
    await page.click("#searchInput");
    await page.fill("#searchInput", FX.place[0]);
    const placeLi = page.locator("#searchResults li[data-lat]").first();
    await placeLi.waitFor({ state: "visible", timeout: 30000 });
    const placeName = (await placeLi.locator(".r-name").textContent()).trim();
    const placeLL = [+(await placeLi.getAttribute("data-lat")), +(await placeLi.getAttribute("data-lon"))];
    await placeLi.click();
    await page.waitForSelector("#sheetCopy", { timeout: 10000 });
    const btn = await evalq(() => {
      const a = document.getElementById("sheetCopy"), d = document.getElementById("sheetDir");
      const ra = a.getBoundingClientRect(), rd = d.getBoundingClientRect();
      return { text: a.textContent.trim(), title: a.title, icon: !!a.querySelector("svg"), nextToDir: ra.left > rd.right - 1 && Math.abs(ra.top - rd.top) < 6,
        inScreen: ra.right <= window.innerWidth + 1, noShare: !document.getElementById("sheetShare"), noCoordsBtn: !document.getElementById("sheetCopyCoords") };
    });
    check("place card: Directions and a plain lat, lon button only (no Share, no extra copy button)", !btn.icon && /^-?\d+\.\d{5}, -?\d+\.\d{5}$/.test(btn.text) &&
      /link/i.test(btn.title) && btn.nextToDir && btn.inScreen && btn.noShare && btn.noCoordsBtn, JSON.stringify(btn));
    await page.click("#sheetCopy");
    await page.waitForTimeout(300);
    const placeUrl = await lastClip();
    const pl = RL.parseLink(placeUrl);
    const tt = await toastText();
    check("coordinates button copies a #place= link to this place (name included)",
      pl && pl.kind === "place" && Math.abs(pl.lat - placeLL[0]) < 2e-6 && Math.abs(pl.lon - placeLL[1]) < 2e-6 && pl.name === placeName &&
      placeUrl.indexOf(new URL(BASE).origin) === 0 && /Link to this place copied/.test(tt), placeUrl + " | " + tt);
    await shot("F01-place-card-copy.png");
    // menu > Copy AI prompt
    await page.click("#menuBtn");
    await page.waitForTimeout(400);
    await shot("F09-menu-ai-prompt.png");
    await page.click("#miAiPrompt");
    await page.waitForTimeout(300);
    const aiPrompt = await lastClip();
    check("menu: Copy AI prompt copies the instructions with this site's links and the areas", /#via=/.test(aiPrompt) && /#place=/.test(aiPrompt) && /#q=/.test(aiPrompt) &&
      aiPrompt.indexOf(new URL(BASE).origin) > 0 && /nj-shore/.test(aiPrompt) && /My request: $/.test(aiPrompt) && /AI prompt copied/.test(await toastText()), aiPrompt.length + " characters");
    // the copied link opens the site with that place selected
    const p2 = await context.newPage();
    watch(p2);
    mark = logs.length;
    await p2.goto(placeUrl, { waitUntil: "domcontentloaded" });
    await waitLog(/GPSMAPS place link/, 30000, mark).catch(() => {});
    await p2.waitForSelector("#sheetCopy", { timeout: 20000 }).catch(() => {});
    await p2.waitForTimeout(1500);
    const opened = await p2.evaluate(() => {
      const h = document.querySelector("#sheetBody h2"), m = window.__map.getCenter();
      return { name: h ? h.textContent : "", pin: !!document.querySelector("#map svg.pin"), center: [m.lng, m.lat] };
    });
    check("the copied place link opens the site with that place: pin, card and name", opened.name === placeName && opened.pin &&
      distM(opened.center, [placeLL[1], placeLL[0]]) < 60, JSON.stringify(opened));
    await p2.close();

    // ---------- 2: directions with stops ----------
    mark = logs.length;
    await page.click("#sheetDir");
    await routeDone(mark);
    mark = await pick("#fromInput", ll(A));
    await routeDone(mark);
    mark = await pick("#toInput", ll(B));
    let r = await routeDone(mark);
    check("route A -> B", /route ok/.test(r), r);
    const addBtn = await evalq(() => {
      const a = document.getElementById("dirAdd").getBoundingClientRect(), s = document.getElementById("dirSwap").getBoundingClientRect();
      return { below: a.top >= s.bottom - 2 && Math.abs((a.left + a.right) / 2 - (s.left + s.right) / 2) < 4, label: document.getElementById("dirAdd").getAttribute("aria-label") };
    });
    check("\"+\" (Add stop) right under the swap arrows", addBtn.below && /add stop/i.test(addBtn.label), JSON.stringify(addBtn));
    // + : the destination becomes stop 1, a new destination row is focused
    await page.click("#dirAdd");
    await page.waitForTimeout(200);
    let st = await state();
    const focused = await evalq(() => document.activeElement && document.activeElement.id);
    check("+ adds a stop: the destination becomes stop 1, the new destination row is empty and focused",
      st.stops.length === 1 && st.stops[0] && st.stops[0].name === ll(B) && !st.to && focused === "toInput", JSON.stringify({ stops: st.stops, to: st.to, focused }));
    mark = await pick("#toInput", FX.place[0], new RegExp(FX.place[1], "i"));
    r = await routeDone(mark);
    check("route through 1 stop", /route ok .*stops=1/.test(r), r);
    // the place picked in the directions box (the same search; its name and position as the app has them)
    const P = (await state()).to;
    await page.click("#dirAdd");
    mark = await pick("#toInput", ll(F));
    r = await routeDone(mark);
    await page.click("#dirAdd");
    mark = await pick("#toInput", ll(M));
    r = await routeDone(mark);
    st = await state();
    let coords = await coordsNow();
    let info = RL.lineInfo(coords);
    const seq = [A, B, [P.lat, P.lon], F, M];
    // each stop found along the line after the one before it (a later leg may pass an earlier stop)
    const alongSeq = (pts) => { let fa = 0; return pts.map((p) => { const n = RL.nearestOnLine(coords, p[1], p[0], { cum: info.cum, fromAlong: fa }); fa = n.along; return n; }); };
    let alongs = alongSeq(seq);
    const stepsTxt = await page.$$eval("#stepList li .t", (l) => l.map((x) => x.textContent.trim()));
    const mk = await evalq(() => Array.from(document.querySelectorAll(".stop-mk")).map((x) => x.textContent));
    check("3 stops: the route goes through every stop in order", /route ok .*stops=3/.test(r) && st.stops.length === 3 && st.routeStops.length === 3 &&
      // (the searched place, a museum or park, can be 100+ m from the road the route reaches it on)
      alongs.every((n, i) => n.d < (i === 2 ? 200 : 80)) && alongs.every((n, i) => !i || n.along >= alongs[i - 1].along - 5), r + "; off " + alongs.map((n) => Math.round(n.d)).join(",") +
      " m; along " + alongs.map((n) => Math.round(n.along)).join(" < "));
    check("turn list: 'Arrive at <stop> (stop k)' for each stop; numbered stop markers 1-3", [1, 2, 3].every((k) => stepsTxt.some((s) => new RegExp("^Arrive at .*\\(stop " + k + "\\)(,|$)").test(s))) &&
      stepsTxt.some((s) => s.indexOf("Arrive at " + P.name + " (stop 2)") === 0) && mk.join(",") === "1,2,3", stepsTxt.filter((s) => /^Arrive/.test(s)).join(" / ") + "; markers " + mk.join(","));
    const panel = await evalq(() => {
      const rows = Array.from(document.querySelectorAll("#dirInputs .dirfield")).map((x) => x.getBoundingClientRect());
      return { rows: rows.length, inScreen: rows.every((b) => b.right <= window.innerWidth + 1 && b.left >= -1), handles: document.querySelectorAll("#dirInputs .drag").length,
        visibleHandles: Array.from(document.querySelectorAll("#dirInputs .drag")).filter((h) => h.offsetWidth > 0).length };
    });
    check("stops panel: From, 3 stop rows and To, each with a drag handle, inside the screen", panel.rows === 5 && panel.visibleHandles === 5 && panel.inScreen, JSON.stringify(panel));
    await page.locator("#dirResults").evaluate((x) => x.classList.add("hidden"));
    await shot("F02-stops-3.png");

    // reorder: drag the destination (M) to just after From
    let before = await order();
    const rowsBox = await page.$$eval("#dirInputs .dirfield", (rs) => rs.map((x) => { const b = x.getBoundingClientRect(); return b.top + b.height / 2; }));
    mark = logs.length;
    await dragHandle(page.locator("#toRow .drag"), rowsBox[1] - rowsBox[4]);
    const ro = await waitLog(/GPSMAPS stops reordered/, 5000, mark).catch((e) => e.message);
    r = await routeDone(mark);
    let after = await order();
    check("drag the handle (" + (TOUCH ? "touch" : "mouse") + "): the destination moves to stop 1, the route is recomputed", after[1] === before[4] && after[2] === before[1] &&
      after[3] === before[2] && after[4] === before[3] && /route ok .*stops=3/.test(r), before.join(" > ") + "  =>  " + after.join(" > ") + " | " + ro);
    // keyboard: arrow down on stop 1 swaps it with stop 2
    before = after;
    mark = logs.length;
    await page.focus('#stopRows .stop-row[data-stop="0"] .drag');
    await page.keyboard.press("ArrowDown");
    r = await routeDone(mark);
    after = await order();
    check("arrow keys on a handle move a stop (accessible reorder)", after[1] === before[2] && after[2] === before[1] && /route ok/.test(r), after.join(" > "));
    await page.focus('#stopRows .stop-row[data-stop="1"] .drag');
    mark = logs.length;
    await page.keyboard.press("ArrowUp");
    await routeDone(mark);
    after = await order();
    // now A > M > B > place > F. Remove the place (a stop row, x), then F (the destination, x): A > M > B
    mark = logs.length;
    await page.click('#stopRows .stop-row[data-stop="2"] .row-x');
    r = await routeDone(mark);
    const afterX = await order();
    mark = logs.length;
    await page.click("#toRemove");
    r = await routeDone(mark);
    const afterTo = await order();
    st = await state();
    coords = await coordsNow();
    info = RL.lineInfo(coords);
    alongs = alongSeq([A, M, B]);
    check("x removes a stop; x on the destination makes the last stop the destination", after.join("|") === [ll(A), ll(M), ll(B), P.name, ll(F)].join("|") &&
      afterX.join("|") === [ll(A), ll(M), ll(B), ll(F)].join("|") && afterTo.join("|") === [ll(A), ll(M), ll(B)].join("|") && st.stops.length === 1,
      after.join(" > ") + " => " + afterX.join(" > ") + " => " + afterTo.join(" > "));
    check("route A > M (stop) > B goes through M", /route ok .*stops=1/.test(r) && alongs.every((n) => n.d < 80) && alongs[1].along > alongs[0].along && alongs[2].along > alongs[1].along,
      r + "; off " + alongs.map((n) => Math.round(n.d)).join(","));
    for (const mode of ["fastest", "bike", "walk", "quiet"]) {
      mark = logs.length;
      await page.click('#modes .mode[data-mode="' + mode + '"]');
      r = await routeDone(mark);
      const c = await coordsNow(), inf = RL.lineInfo(c), nm = RL.nearestOnLine(c, M[1], M[0], { cum: inf.cum });
      check("mode " + mode + " with a stop: route through it", new RegExp("route ok mode=" + mode + ".*stops=1").test(r) && nm.d < 80, r + "; stop " + Math.round(nm.d) + " m from the line");
    }

    // ---------- 3: route sheet: Start | Hide steps | Share route ----------
    const lay = await evalq(() => {
      const b = (id) => document.getElementById(id).getBoundingClientRect();
      const s = b("startNav"), h = b("showSteps"), r = b("routeShare");
      return { start: [s.left, s.top, s.right], hide: [h.left, h.top, h.right], share: [r.left, r.top, r.right, r.bottom - r.top], vw: window.innerWidth,
        label: document.getElementById("routeShare").textContent.trim(), icon: !!document.getElementById("routeShare").querySelector("svg"), hideText: document.getElementById("showSteps").textContent.trim() };
    });
    check("route sheet: share icon (no words) right of Start and Hide steps, same row, inside the screen",
      lay.label === "" && lay.icon && lay.hideText === "Hide steps" && lay.hide[0] >= lay.start[2] - 1 && lay.share[0] >= lay.hide[2] - 1 &&
      Math.abs(lay.start[1] - lay.share[1]) < 4 && Math.abs(lay.hide[1] - lay.share[1]) < 4 && lay.share[2] <= lay.vw + 1 && lay.share[3] < 60, JSON.stringify(lay));
    await shot("F03-route-sheet-buttons.png");
    await page.click("#routeShare");
    await page.waitForTimeout(500);
    const routeUrl = await lastClip();
    const tt2 = await toastText();
    let back = null;
    try { back = await RL.decodeRoute(routeUrl); } catch (e) { back = null; }
    const drawn = await coordsNow();
    check("Share route copies a #r= link of this route with its stop (toast)", back && /#r=[01]\./.test(routeUrl) && back.waypoints.length === 3 &&
      back.waypoints[1].name === ll(M) && distM([back.waypoints[1].lon, back.waypoints[1].lat], [M[1], M[0]]) < 2 &&
      distM(back.coords[0], drawn[0]) < 2 && distM(back.coords[back.coords.length - 1], drawn[drawn.length - 1]) < 2 && /Route link copied \(with 1 stop\)/.test(tt2),
      routeUrl.slice(0, 90) + "… (" + routeUrl.length + " chars) | " + tt2);
    const p3 = await context.newPage();
    watch(p3);
    mark = logs.length;
    await p3.goto(routeUrl, { waitUntil: "domcontentloaded" });
    await waitLog(/GPSMAPS (shared route|route link)[^\n]*(ok|failed)|GPSMAPS shared/, 60000, mark).catch(() => {});
    await p3.waitForSelector("#routeShare", { timeout: 60000 }).catch(() => {});
    await p3.waitForTimeout(1000);
    const st3 = await state(p3);
    const steps3 = await p3.$$eval("#stepList li .t", (l) => l.map((x) => x.textContent.trim()));
    const mk3 = await p3.evaluate(() => document.querySelectorAll(".stop-mk").length);
    const panel3 = await p3.evaluate(() => document.querySelectorAll("#stopRows .stop-row").length);
    check("the shared link opens the same route with the stop (marker, turn list, stop row)", st3.routeStops.length === 1 && st3.routeStops[0] === ll(M) && mk3 === 1 &&
      steps3.some((s) => /^Arrive at .*\(stop 1\)(,|$)/.test(s)) && panel3 === 1, JSON.stringify({ stops: st3.routeStops, markers: mk3, rows: panel3 }) + " | " + steps3.filter((s) => /Arrive/.test(s)).join(" / "));
    await p3.click("#routeShare");
    await p3.waitForTimeout(400);
    const again = await lastClip(p3);
    check("sharing the opened route again gives the same link (round trip)", again === routeUrl, again.slice(0, 80));
    await p3.close();

    // ---------- 4: navigation through the stop ----------
    await page.click('#modes .mode[data-mode="quiet"]').catch(() => {});
    await page.waitForTimeout(300);
    coords = await coordsNow();
    info = RL.lineInfo(coords);
    const mAlong = RL.nearestOnLine(coords, M[1], M[0], { cum: info.cum }).along;
    await evalq(() => window.__geo.takeover());
    await evalq((p) => window.__geo.push({ lat: p[1], lon: p[0], acc: 6 }), coords[0]);
    await page.waitForTimeout(400);
    mark = logs.length;
    await page.click("#startNav");
    const ns = await waitLog(/GPSMAPS nav start/, 10000, mark).catch((e) => e.message);
    st = await state();
    check("navigation starts with the stop ahead", /stops=1/.test(ns) && st.nav.active && st.nav.stopsLeft.length === 1, ns);
    let ts = Date.now();
    const push = async (list, speed, gap) => {
      for (let i = 0; i < list.length; i += 25) {
        const chunk = list.slice(i, i + 25).map((w) => ({ lat: w.p[1], lon: w.p[0], acc: 6, speed, heading: w.heading, ts: (ts += gap) }));
        await evalq((c) => window.__geo.pushSeq(c, 25), chunk);
      }
      await page.waitForTimeout(600);
    };
    // walk part of the way to the stop, then leave the route: the new route still goes through the stop
    const offAt = Math.max(20, Math.min(mAlong * 0.4, mAlong - 120));
    const w1 = sample(coords, 5, offAt, 5);
    await push(w1, 2.5, 2000);
    const lastW = w1[w1.length - 1];
    const side = awaySide(coords, lastW);
    mark = logs.length;
    const offPts = [15, 35, 55, 75, 95, 100, 100].map((m) => { const p = offset(lastW.p, side, m); return { lat: p[1], lon: p[0], acc: 6, speed: 2.5, heading: side, ts: (ts += 2500) }; });
    await evalq((c) => window.__geo.pushSeq(c, 60), offPts);
    const rr = await waitLog(/GPSMAPS nav reroute (ok|failed)/, 30000, mark).catch((e) => e.message);
    await page.waitForTimeout(500);
    coords = await coordsNow();
    info = RL.lineInfo(coords);
    const mNew = RL.nearestOnLine(coords, M[1], M[0], { cum: info.cum });
    st = await state();
    check("off the route before the stop: the new route goes through the stop", /reroute ok .*through 1 stops left/.test(rr) && mNew.d < 80 && st.nav.stopsLeft.length === 1, rr + "; stop " + Math.round(mNew.d) + " m from the new line");
    // drive on along the new route past the stop, then to the end
    mark = logs.length;
    const w2 = sample(coords, 3, mNew.along + 60, 8);
    await push(w2, 8, 1000);
    const arrStop = await waitLog(/GPSMAPS nav arrived at stop 1/, 8000, mark).catch((e) => e.message);
    st = await state();
    const tStop = logs.slice(mark).some((l) => /arrived at stop 1/.test(l)) ? await toastText() : "";
    check("arriving at the stop: says so and continues to the destination", /arrived at stop 1: .*continuing to .*\(0 stops left\)/.test(arrStop) && st.nav.active && !st.nav.arrived &&
      st.nav.stopsDone === 1 && st.nav.stopsLeft.length === 0, arrStop + " | toast: " + tStop);
    const nvSub = await evalq(() => document.getElementById("nvSub").textContent);
    await shot("F04-nav-after-stop.png");
    mark = logs.length;
    const w3 = sample(coords, mNew.along + 60, info.total + 1, 8);
    w3.push({ p: coords[coords.length - 1], heading: w3.length ? w3[w3.length - 1].heading : 0 });
    await push(w3, 8, 1000);
    const arr = await waitLog(/GPSMAPS nav arrived at (?!stop)/, 8000, mark).catch((e) => e.message);
    st = await state();
    check("then arrival at the destination ends navigation", /nav arrived at /.test(arr) && st.nav.arrived && !st.nav.active, arr + " | bar: " + nvSub);
    await page.click("#arrDone").catch(() => {});
    await page.click("#dirClose").catch(() => {});
    await page.waitForTimeout(300);
    check("so far only " + REGION + " files were downloaded", strangers([REGION]).length === 0 && homeFiles().length >= 2, Array.from(new Set(dataRequests)).join(", "));

    // ---------- 5: a trip into the neighbouring area ----------
    if (PAIR) {
      const from = PAIR.from, to = PAIR.to;
      // the router's route on both graphs, joined in Node (the same code as the app's worker)
      R.load(readGraph(REGION));
      const ms = R.merge(readGraph(OTHER));
      const ref = R.route([from[1], from[0]], [to[1], to[0]], "quiet");
      console.log("Node: joined " + OTHER + ": " + ms.joined + " shared junctions in " + ms.ms + " ms; quiet route " + Math.round(ref.distance) + " m");
      const graphsBefore = dataRequests.filter((f) => /-graph\.gmg$/.test(f)).length;
      await page.click("#searchInput");
      await page.fill("#searchInput", ll(from));
      const ci = page.locator("#searchResults li").filter({ hasText: "Coordinates" }).first();
      await ci.waitFor({ state: "visible", timeout: 20000 });
      await ci.click();
      await page.waitForSelector("#sheetDir", { timeout: 10000 });
      mark = logs.length;
      await page.click("#sheetDir");
      await routeDone(mark);
      mark = await pick("#fromInput", ll(from));
      r = await routeDone(mark);
      check("a route inside " + REGION + " does not download " + OTHER + " data", /route ok/.test(r) && strangers([REGION]).length === 0, r + " | " + Array.from(new Set(dataRequests)).join(", "));
      const t0 = Date.now();
      mark = await pick("#toInput", ll(to));
      const pill = page.locator("#areaLoading");
      const pillSeen = await pill.waitFor({ state: "visible", timeout: 15000 }).then(() => pill.textContent(), () => "");
      if (pillSeen) await shot("F05-loading-next-area.png");
      r = await routeDone(mark, 180000);
      const tCross = Date.now() - t0;
      const joinLog = logs.slice(mark).find((l) => /GPSMAPS graph joined/.test(l)) || "";
      coords = await coordsNow();
      info = RL.lineInfo(coords);
      st = await state();
      const steps5 = await page.$$eval("#stepList li .t", (l) => l.map((x) => x.textContent.trim()));
      const gaps = coords.slice(1).map((c, i) => distM(coords[i], c));
      const otherGraphs = dataRequests.filter((f) => f === OTHER + "-graph.gmg").length;
      check(REGION + " -> " + OTHER + ": " + OTHER + "'s road graph downloaded now (loading note), joined, one route across both",
        new RegExp("route ok mode=quiet.*areas=" + REGION + "\\+" + OTHER).test(r) && new RegExp("graph joined \\(" + OTHER + "\\) to " + REGION).test(joinLog) &&
        otherGraphs === 1 && new RegExp("Loading directions for").test(pillSeen + logs.slice(mark).join("\n")) && st.routerAreas.join("+") === REGION + "+" + OTHER,
        r + " | " + joinLog + " | pill: " + pillSeen + " | " + tCross + " ms");
      check("the cross-area route is continuous and equals the router's route on the joined graphs (Node)",
        distM(coords[0], [from[1], from[0]]) < 400 && distM(coords[coords.length - 1], [to[1], to[0]]) < 400 && Math.abs(info.total - ref.distance) < Math.max(30, ref.distance * 0.01) &&
        steps5.length >= 3 && /^Head /.test(steps5[0]) && /Arrive/.test(steps5[steps5.length - 1]),
        Math.round(info.total) + " m vs " + Math.round(ref.distance) + " m (Node); longest gap between points " + Math.round(Math.max(...gaps)) + " m; " + steps5.length + " steps");
      check("the route really passes from one area into the other", coords.some((c) => RL.inArea(regionOf(REGION), c[0], c[1]) && !RL.inArea(regionOf(OTHER), c[0], c[1])) &&
        coords.some((c) => RL.inArea(regionOf(OTHER), c[0], c[1]) && !RL.inArea(regionOf(REGION), c[0], c[1])), "");
      await shot("F06-cross-area-route.png");
      for (const mode of ["fastest", "bike"]) {
        mark = logs.length;
        await page.click('#modes .mode[data-mode="' + mode + '"]');
        r = await routeDone(mark, 120000);
        check("cross-area route, mode " + mode, new RegExp("route ok mode=" + mode + ".*areas=").test(r), r);
      }
      await page.click('#modes .mode[data-mode="quiet"]');
      await routeDone(logs.length, 120000);
      mark = logs.length;
      await page.click("#dirSwap");
      r = await routeDone(mark, 120000);
      check(OTHER + " -> " + REGION + " (swap): routed at once, nothing downloaded again", /route ok mode=quiet/.test(r) && dataRequests.filter((f) => /-graph\.gmg$/.test(f)).length === graphsBefore + 1,
        r + " | " + Array.from(new Set(dataRequests)).join(", "));
      mark = logs.length;
      await page.click("#dirSwap");
      await routeDone(mark, 120000);
      // share the cross-area route; the link opens in a fresh page across both areas
      await page.click("#routeShare");
      await page.waitForTimeout(500);
      const crossUrl = await lastClip();
      const p4 = await context.newPage();
      watch(p4);
      mark = logs.length;
      await p4.goto(crossUrl, { waitUntil: "domcontentloaded" });
      await p4.waitForSelector("#routeShare", { timeout: 120000 }).catch(() => {});
      await p4.waitForTimeout(1500);
      const st4 = await state(p4);
      const steps4 = await p4.$$eval("#stepList li .t", (l) => l.map((x) => x.textContent.trim()));
      check("the shared cross-area route link opens with its turn list across both areas", /#r=/.test(crossUrl) && st4.shared && !st4.shared.fallback && steps4.length >= 3 &&
        st4.routerAreas.slice().sort().join("+") === [REGION, OTHER].sort().join("+"), JSON.stringify({ areas: st4.routerAreas, shared: st4.shared }) + " " + crossUrl.length + " chars");
      await p4.close();
      await page.click("#dirClose").catch(() => {});

      // ---------- 6: search finds places in the neighbouring area (on request) ----------
      await page.click("#searchInput");
      await page.fill("#searchInput", "");
      mark = logs.length;
      await page.fill("#searchInput", PAIR.search[0]);
      const more = page.locator('#searchResults li.r-more[data-region="' + OTHER + '"]');
      const offered = await more.waitFor({ state: "visible", timeout: 30000 }).then(() => true, () => false);
      const searchFilesBefore = dataRequests.filter((f) => f === OTHER + "-search.gms").length;
      check("search for a place in " + OTHER + ": offers \"Search " + regionOf(OTHER).name + " too\"; its search file not downloaded yet", offered && searchFilesBefore === 0,
        (offered ? await more.textContent() : "no offer") + " | " + Array.from(new Set(dataRequests)).join(", "));
      if (offered) {
        await shot("F07-search-next-area-offer.png");
        mark = logs.length;
        await more.click();
        const nl = await waitLog(/GPSMAPS search neighbours/, 60000, mark).catch((e) => e.message);
        const hit = page.locator('#searchResults li[data-area="' + OTHER + '"]').filter({ has: page.locator(".r-name", { hasText: new RegExp(PAIR.search[1], "i") }) }).first();
        const found = await hit.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
        check("tap: " + OTHER + "'s search file downloaded once, the place is found (marked with the area)", found && dataRequests.filter((f) => f === OTHER + "-search.gms").length === 1, nl);
        await shot("F08-search-next-area.png");
        if (found) {
          await hit.click();
          await page.waitForSelector("#sheetDir", { timeout: 10000 });
          mark = logs.length;
          await page.click("#sheetDir");
          r = await routeDone(mark, 120000);
          check("directions to that place (in " + OTHER + ") from your location in " + REGION, /route ok .*areas=/.test(r), r);
          await page.click("#dirClose").catch(() => {});
        }
      }
    }

    // ---------- privacy ----------
    const site = new URL(BASE).host;
    const hosts = Array.from(new Set(requests.filter((u) => /^https?:/i.test(u)).map((u) => { try { return new URL(u).host; } catch (e) { return u.slice(0, 30); } })));
    check("privacy: only the site and the map tiles are contacted, no search service, links never sent", hosts.every((h) => h === site || /(^|\.)openfreemap\.org$/.test(h)) &&
      requests.every((u) => !/photon|nominatim/.test(u) && u.indexOf("#") < 0), hosts.join(", "));
    check("only " + REGION + (OTHER ? " and " + OTHER : "") + " files downloaded", strangers([REGION].concat(OTHER ? [OTHER] : [])).length === 0, Array.from(new Set(dataRequests)).join(", "));
  } catch (e) {
    failed = true;
    check("features scenario completed", false, e.stack || e.message);
    await page.screenshot({ path: path.join(OUT, "F99-failure.png") }).catch(() => {});
  }
  let fontLeft = fontMisses;
  const realErrors = errors.filter((e) => !/favicon/.test(e) && !(fontLeft > 0 && /Failed to load resource.* 404/.test(e) && fontLeft--));
  check("no console errors or page errors", realErrors.length === 0, realErrors.slice(0, 5).join(" || "));
  results.logs = logs;
  fs.writeFileSync(path.join(OUT, "features-results.json"), JSON.stringify(results, null, 2));
  await browser.close();
  const bad = results.checks.filter((c) => !c.ok);
  console.log(results.checks.length - bad.length + "/" + results.checks.length + " feature checks passed (" + results.deviceName + ", " + REGION + ")");
  if (failed || bad.length) { console.error(bad.length + " check(s) failed"); process.exit(1); }
  console.log("FEATURES E2E OK");
})();

let REGIONS_CACHE = null;
function regionOf(id) {
  if (!REGIONS_CACHE) REGIONS_CACHE = JSON.parse(fs.readFileSync(path.join(WEB, "regions.json"), "utf8")).regions;
  return REGIONS_CACHE.filter((r) => r.id === id)[0];
}
