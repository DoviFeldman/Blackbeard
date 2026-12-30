// Browser test of route links, place links and sharing, for one city (region) and device.
//   SITE_DIR=../../_site BASE_URL=http://localhost:8765/ OUT=out DEVICE=desktop|android|iphone REGION=chicago node links-e2e.js
// The shared route is made here in Node with the same router and link code as the app
// (web/router-worker.js + web/route-link.js, on SITE_DIR/data/REGION-graph.gmg), through the
// via points in tests/regions/REGION.json "links.e2e". Checks:
//  - a #r= link opens with exactly the line of the link (not recomputed), its turn list, summary, title
//  - Start while ON the line joins it where you are and follows the shared line
//  - leaving the line reroutes back onto the shared line (rejoin), not a new A->B route
//  - Start while FAR offers "Go to start" and "Join nearest point"; both work and continue onto the line
//  - #via= link (routed by the app through the points), #place= link, #q= link (local search only)
//  - Share buttons (place card, route sheet, navigation, menu "Share my location") make the right
//    links, with navigator.share and with the clipboard fallback (both stubbed)
//  - the older #route= link still works; broken links show a friendly message, no page errors
//  - privacy: links are fragments: no request carries any part of a link, only the site and the map
//    tiles are contacted, nothing goes to a search service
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
const OUT = process.env.OUT || "out-links";
const STUB = process.env.STUB === "1";
const DEVICE = process.env.DEVICE || "desktop";
const REGION = process.env.REGION || "chicago";
const SITE = process.env.SITE_DIR || path.join(__dirname, "..", "web");
const FXALL = JSON.parse(fs.readFileSync(process.env.FIXTURE || path.join(__dirname, "regions", REGION + ".json"), "utf8"));
const FX = FXALL.links.e2e;
fs.mkdirSync(OUT, { recursive: true });

const results = { base: BASE, device: DEVICE, region: REGION, checks: [] };
function check(name, ok, detail) {
  results.checks.push({ name, ok: !!ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + detail : ""));
  return !!ok;
}
const logs = [], errors = [], requests = [];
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
function sample(coords, s0, s1, step) { // points every `step` m along coords between s0 and s1, with heading
  const info = RL.lineInfo(coords), out = [];
  for (let s = Math.max(0, s0); s <= Math.min(s1, info.total); s += step) {
    const at = RL.pointAtAlong(coords, info.cum, s), a = coords[at.i], b = coords[at.i + 1] || a;
    out.push({ p: at.point, heading: RL.bearing(a[0], a[1], b[0], b[1]) });
  }
  return out;
}
// how far p is from the line (m), on points every 10 m
function offLine(coords, p) {
  return Math.min(...sample(coords, 0, 1e9, 10).map((o) => distM(o.p, p)));
}
// step sideways off the line to the side that really leaves it (where the line turns, one side
// runs along its next part)
function awaySide(coords, w) {
  const l = (w.heading + 270) % 360, r = (w.heading + 90) % 360;
  return offLine(coords, offset(w.p, r, 100)) >= offLine(coords, offset(w.p, l, 100)) ? r : l;
}
function sameCoords(a, b, tol) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i][0] - b[i][0]) > tol || Math.abs(a[i][1] - b[i][1]) > tol) return false;
  return true;
}

// ---------- test hooks (geolocation shim, as in e2e.js; navigator.share + clipboard stubs) ----------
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

(async () => {
  // ---------- the shared route, made in Node ----------
  const gfile = path.join(SITE, "data", REGION + "-graph.gmg");
  const gb = fs.readFileSync(gfile);
  R.load(gb.buffer.slice(gb.byteOffset, gb.byteOffset + gb.byteLength));
  const via = FX.via.map((p) => [p[1], p[0]]);
  const legs = [];
  for (let i = 0; i < via.length - 1; i++) legs.push(R.route(via[i], via[i + 1], FX.mode));
  // how far each via point is from the road the router snaps it to (a point in a park is farther)
  const viaSnap = FX.via.map((p, i) => i < legs.length ? legs[i].snapped.fromDist : legs[legs.length - 1].snapped.toDist);
  const routed = RL.joinLegs(legs, []);
  const title = "E2E shared " + REGION + " route";
  const route = { mode: FX.mode, region: REGION, coords: routed.points.coordinates, title, desc: "Made by the links test",
    waypoints: FX.via.map((p, i) => ({ lat: p[0], lon: p[1], name: i === 0 ? "Test start" : (i === FX.via.length - 1 ? "Test end" : "") })) };
  const frag = await RL.encodeRoute(route);
  const linkValue = frag.slice(2);
  const shared = (await RL.decodeRoute(frag)).coords;   // exactly what the app must draw
  const info = RL.lineInfo(shared);
  console.log("shared route: " + shared.length + " points, " + Math.round(info.total) + " m, " + FX.mode + ", link " + (BASE.length + frag.length + 1) + " characters");
  const onAt = RL.pointAtAlong(shared, info.cum, info.total * 0.3);
  const segB = RL.bearing(shared[onAt.i][0], shared[onAt.i][1], shared[onAt.i + 1][0], shared[onAt.i + 1][1]);
  const onRoute = offset(onAt.point, segB + 90, 8);   // 8 m beside the line, 30% along
  const far = [FX.far[1], FX.far[0]];
  const farNear = RL.nearestOnLine(shared, far[0], far[1], { cum: info.cum });
  console.log("far point is " + Math.round(farNear.d) + " m from the route (nearest at " + Math.round(farNear.along) + " m)");

  // ---------- browser ----------
  let browserType = pw.chromium, ctxOpts;
  if (DEVICE === "iphone") {
    browserType = pw.webkit;
    const d = pickDevice(["iPhone 15", "iPhone 14", "iPhone 13", "iPhone 12"]);
    results.deviceName = d.name; delete d.name; delete d.defaultBrowserType; ctxOpts = d;
  } else if (DEVICE === "android") {
    const d = pickDevice(["Galaxy S24", "Galaxy S9+", "Galaxy S8"]);
    results.deviceName = d.name; delete d.name; delete d.defaultBrowserType; ctxOpts = d;
  } else { results.deviceName = "Desktop Chromium"; ctxOpts = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }; }
  console.log("device: " + results.deviceName + ", city: " + REGION);
  const launch = browserType === pw.chromium
    ? { channel: process.env.PW_CHANNEL || undefined, executablePath: process.env.CHROME_PATH || undefined,
      args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } : {};
  const browser = await browserType.launch(launch);
  const context = await browser.newContext(Object.assign({}, ctxOpts, {
    geolocation: { latitude: onRoute[1], longitude: onRoute[0], accuracy: 8 }, permissions: ["geolocation"], locale: "en-US", serviceWorkers: "block" }));
  if (STUB) {
    await context.route("https://tiles.openfreemap.org/**", (r) => {
      const u = r.request().url();
      if (u.includes("/styles/")) return r.fulfill({ contentType: "application/json", body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef0e6" } }] }) });
      return r.fulfill({ status: 200, contentType: "application/x-protobuf", body: Buffer.alloc(0) });
    });
  }
  await context.addInitScript(hooks);
  const page = await context.newPage();
  page.on("console", (m) => {
    const t = m.text();
    logs.push(t);
    if (/^GPSMAPS (nav|link|shared|via|place|share|route)/.test(t)) console.log("   [app] " + t.slice(0, 300));
    if (m.type() === "error") errors.push("console: " + t);
  });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  // The tile host has no glyphs for some label characters (emoji in a shop name): its font
  // range answers 404. MapLibre draws the label without them; not an app error.
  page.on("response", (r) => { if (r.status() === 404 && /\/fonts\/[^?]+\.pbf/.test(r.url())) fontMisses++; });
  page.on("request", (r) => requests.push(r.url()));
  page.on("response", (r) => { if (r.status() >= 400) console.log("   [http " + r.status() + "] " + r.url().slice(0, 200)); });
  const evalq = (fn, arg) => page.evaluate(fn, arg);
  const state = () => evalq(() => window.gpsMaps.getState());
  const coordsNow = () => evalq(() => window.gpsMaps.routeCoords());
  async function shot(name) {
    // wait until the map has finished moving and drawing (as e2e.js does), then a little more
    const r = await page.evaluate((limit) => new Promise((resolve) => {
      const m = window.__map;
      if (!m) return resolve("no map");
      const t = setTimeout(() => resolve("timeout"), limit);
      const done = () => { clearTimeout(t); setTimeout(() => resolve("idle"), 300); };
      if (m.loaded() && !m.isMoving() && (!m.areTilesLoaded || m.areTilesLoaded())) done(); else m.once("idle", done);
    }), STUB ? 8000 : 20000).catch((e) => "error " + e.message);
    console.log("   settle " + name + ": " + r);
    await page.waitForTimeout(STUB ? 300 : 1000);
    await page.screenshot({ path: path.join(OUT, name) });
  }
  async function openLink(hash) {
    const m = logs.length;
    await page.goto(BASE + hash, { waitUntil: "domcontentloaded" });
    return m;
  }
  async function lastShared() { return evalq(() => window.__shared[window.__shared.length - 1] || null); }
  // the route sheet's "Share route" copies the link to the clipboard (no share sheet)
  async function lastCopied() { return evalq(() => { const t = window.__clip[window.__clip.length - 1]; return t ? { url: t } : null; }); }
  async function toastText() { return evalq(() => { const t = document.getElementById("toast"); return t.classList.contains("hidden") ? "" : t.textContent; }); }
  async function walk(list, speed, gapMs) {
    let ts = Date.now() + 1000;
    for (let i = 0; i < list.length; i += 25) {
      const chunk = list.slice(i, i + 25).map((w) => ({ lat: w.p[1], lon: w.p[0], acc: 6, speed, heading: w.heading, ts: (ts += gapMs) }));
      await evalq((c) => window.__geo.pushSeq(c, 25), chunk);
    }
    await page.waitForTimeout(800);
  }

  let failed = false;
  try {
    // ---------- A: open a #r= link while standing on the route ----------
    let mark = await openLink("#" + frag);
    await page.waitForSelector("body.map-ready", { timeout: 60000 });
    const shownLog = await waitLog(/GPSMAPS shared route shown/, 60000, mark);
    await page.waitForFunction(() => { const s = window.gpsMaps.getState(); return s.myLoc && s.myLoc.source !== "cache"; }, null, { timeout: 20000 });
    let st = await state();
    let drawn = await coordsNow();
    const src = await evalq(() => { const d = window.__map.getSource("route").serialize().data; return d && d.geometry ? d.geometry.coordinates : null; });
    check("#r= link: the drawn route is exactly the link's line (not recomputed)", sameCoords(drawn, shared, 1e-9) && sameCoords(src, shared, 1e-9) && st.shared && st.shared.kind === "route",
      shownLog + "; drawn " + (drawn && drawn.length) + " points, link " + shared.length);
    const steps = await page.$$eval("#stepList li .t", (l) => l.map((x) => x.textContent.trim()));
    const head = await evalq(() => ({ title: (document.getElementById("routeTitle") || {}).textContent, desc: (document.getElementById("routeDesc") || {}).textContent,
      body: document.getElementById("sheetBody").textContent, from: document.getElementById("fromInput").value, to: document.getElementById("toInput").value }));
    check("#r= link: turn list with street names, summary, title, description", steps.length >= 3 && /^Head /.test(steps[0]) && /Arrive/.test(steps[steps.length - 1]) &&
      steps.some((s) => / (on|onto) /.test(s)) && head.title === title && head.desc === "Made by the links test" && /min/.test(head.body) && /\((\d|\.)+ ?(mi|km|ft|m)\)/.test(head.body) &&
      !st.shared.fallback, steps.length + " steps: " + steps.slice(0, 4).join(" / ") + " | " + head.from + " -> " + head.to);
    check("#r= link: Start and Share buttons on the route sheet", await evalq(() => !!document.getElementById("startNav") && !!document.getElementById("routeShare")), "");
    await shot("L01-shared-route.png");

    // Share the shared route: the same link comes back
    await page.click("#routeShare");
    await page.waitForTimeout(300);
    let sh = await lastCopied();
    check("Share on a shared route gives the same link", sh && sh.url === new URL(BASE).origin + new URL(BASE).pathname + "#" + frag, sh && sh.url.slice(0, 120));

    // Start while on the line: joins where we are
    await evalq(() => window.__geo.takeover());
    await evalq((p) => window.__geo.push({ lat: p[1], lon: p[0], acc: 6 }), onRoute);
    await page.waitForTimeout(400);
    mark = logs.length;
    await page.click("#startNav");
    const joinLog = await waitLog(/GPSMAPS nav start/, 10000, mark);
    st = await state();
    drawn = await coordsNow();
    check("Start ON the route: navigation joins the shared line where you are", /nav start shared \(joined at \d+ m\)/.test(joinLog) && st.nav.active &&
      sameCoords(drawn, shared, 1e-9) && st.nav.shared && Math.abs(st.nav.shared.progress - onAt.along) < 40,
      joinLog + "; progress " + Math.round(st.nav.shared && st.nav.shared.progress) + " m (expected ~" + Math.round(onAt.along) + ")");
    // walk 400 m along the shared line
    const w1 = sample(shared, onAt.along + 5, onAt.along + 400, 4.2);
    const rem0 = st.nav.remaining;
    await walk(w1, 1.4, 3000);
    st = await state();
    drawn = await coordsNow();
    check("following the shared line: progress grows, remaining drops, same line, no reroute", st.nav.active && st.nav.reroutes === 0 && sameCoords(drawn, shared, 1e-9) &&
      st.nav.shared.progress > onAt.along + 300 && st.nav.remaining < rem0 - 300,
      "progress " + Math.round(st.nav.shared.progress) + " m, remaining " + Math.round(rem0) + " -> " + Math.round(st.nav.remaining) + " m");
    await shot("L02-shared-following.png");

    // share the destination in navigation
    await page.click("#navShare");
    await page.waitForTimeout(300);
    sh = await lastShared();
    let pl = sh ? RL.parseLink(sh.url) : null;
    const end = shared[shared.length - 1];
    check("Share in navigation: a place link to the destination", pl && pl.kind === "place" && Math.abs(pl.lat - end[1]) < 2e-6 && Math.abs(pl.lon - end[0]) < 2e-6 && pl.name === "Test end",
      sh && sh.url);

    // leave the line: 100 m sideways -> rejoin the shared line
    const lastW = w1[w1.length - 1];
    const side = awaySide(shared, lastW);
    let ts = Date.now() + 600000;
    const offPts = [15, 35, 55, 75, 95, 100, 100].map((m) => { const p = offset(lastW.p, side, m); return { lat: p[1], lon: p[0], acc: 6, speed: 1.4, heading: side, ts: (ts += 2500) }; });
    mark = logs.length;
    const progBefore = st.nav.shared.progress;
    await evalq((c) => window.__geo.pushSeq(c, 60), offPts);
    const rj = await waitLog(/GPSMAPS nav (reroute ok|rejoin failed)/, 30000, mark).catch((e) => e.message);
    st = await state();
    drawn = await coordsNow();
    const joinIdx = st.nav.shared ? st.nav.shared.joinIdx : -1;
    const tail = drawn.slice(joinIdx + 1);
    const tailMatches = tail.length >= 1 && sameCoords(tail, shared.slice(shared.length - tail.length), 1e-9);
    const fromOff = Math.min(...offPts.map((o) => distM(drawn[0], [o.lon, o.lat])));
    check("off the shared route: reroutes back ONTO the shared line (rejoin), not a new A->B route",
      /rejoin the shared route/.test(rj) && st.nav.reroutes >= 1 && tailMatches && fromOff < 150 &&
      st.nav.shared.joinAlong >= progBefore - 120 && st.nav.shared.joinAlong <= progBefore + 120,
      rj + "; rejoins at " + Math.round(st.nav.shared.joinAlong) + " m (left at ~" + Math.round(progBefore) + " m); the last " + tail.length + " points are the shared line: " + tailMatches + "; new start " + Math.round(fromOff) + " m from you");
    await shot("L03-shared-rejoin.png");
    // follow the way back and on along the shared line
    const nowInfo = RL.lineInfo(drawn);
    const back = sample(drawn, 3, nowInfo.cum[joinIdx] + 250, 6);
    await walk(back, 2, 2000);
    st = await state();
    check("after the rejoin: navigation continues along the shared line", st.nav.active && !st.nav.offRoute && st.nav.shared.progress > st.nav.shared.joinAlong + 150,
      "progress " + Math.round(st.nav.shared.progress) + " m, rejoined at " + Math.round(st.nav.shared.joinAlong) + " m, reroutes " + st.nav.reroutes);
    await page.click("#navEnd");
    await page.waitForTimeout(500);

    // ---------- B: Start while far from the route ----------
    await evalq((p) => window.__geo.push({ lat: p[1], lon: p[0], acc: 6 }), far);
    await page.waitForTimeout(500);
    mark = await openLink("#" + frag + "&t=far1");
    await waitLog(/GPSMAPS shared route shown/, 60000, mark);
    await page.click("#startNav");
    await page.waitForSelector("#goStart", { timeout: 5000 });
    const offer = await evalq(() => ({ h: document.querySelector("#sheetBody h2").textContent, near: !!document.getElementById("goNearest") }));
    check("Start FAR from the route: offers 'Go to start' and 'Join nearest point'", offer.near && /from this route/.test(offer.h), offer.h);
    await shot("L04-shared-far-offer.png");
    mark = logs.length;
    await page.click("#goStart");
    const gs = await waitLog(/GPSMAPS nav start/, 60000, mark);
    st = await state();
    drawn = await coordsNow();
    const gsTail = drawn.slice(st.nav.shared.joinIdx);
    check("'Go to start': routes you to the start, then the whole shared line follows", /go to start/.test(gs) && distM(drawn[0], far) < 80 &&
      sameCoords(gsTail, shared, 1e-9) && st.nav.shared.joinAlong === 0, gs + "; approach " + st.nav.shared.joinIdx + " points, then " + gsTail.length + " shared points");
    // standing 60 m from the road where the way starts: not "off route"
    const g0 = sample(drawn, 0, 30, 5), away = offset(g0[0].p, awaySide(drawn, g0[0]), 60);
    let gts = Date.now() + 900000;
    const still = (p, n) => Array.from({ length: n }, () => ({ lat: p[1], lon: p[0], acc: 6, speed: 0, ts: (gts += 2500) }));
    mark = logs.length;
    await page.click("#navEnd");
    await evalq((p) => window.__geo.push(p), still(away, 1)[0]);
    await page.waitForTimeout(400);
    mark = await openLink("#" + frag + "&t=away");
    await waitLog(/GPSMAPS shared route shown/, 60000, mark);
    await page.click("#startNav");
    await page.waitForSelector("#goStart", { timeout: 5000 });
    await page.click("#goStart");
    await waitLog(/GPSMAPS nav start shared/, 30000, mark);
    await evalq((c) => window.__geo.pushSeq(c, 60), still(away, 6));
    await page.waitForTimeout(500);
    st = await state();
    check("waiting 60 m from the road at the start: not off route, no reroute", st.nav.active && st.nav.reroutes === 0, "reroutes " + st.nav.reroutes);
    // straying on the way there: the new way still goes to the start of the shared route
    // (a point well away from the whole way: it may bend back past a fixed one)
    const way = await coordsNow();
    const offWay = (p) => RL.nearestOnLine(way, p[0], p[1]).d;
    let far2 = null;
    for (const m of [150, 200, 250, 300]) for (let b = 0; b < 360; b += 30) {
      const p = offset(away, b, m);
      if (!far2 || offWay(p) > offWay(far2)) far2 = p;
      if (offWay(far2) > 130) break;
    }
    mark = logs.length;
    await evalq((c) => window.__geo.pushSeq(c, 60), still(far2, 5));
    const strayed = await waitLog(/GPSMAPS nav (reroute ok|rejoin failed)/, 30000, mark).catch((e) => e.message);
    st = await state();
    check("straying on the way to the start: the new way still leads to the start", /rejoin the shared route at 0 m/.test(strayed) && st.nav.shared.joinAlong === 0, strayed);
    await page.click("#navEnd");
    await evalq((p) => window.__geo.push(p), { lat: far[1], lon: far[0], acc: 6 });
    await page.waitForTimeout(400);
    mark = await openLink("#" + frag + "&t=far1");
    await waitLog(/GPSMAPS shared route shown/, 60000, mark);
    await page.click("#startNav");
    await page.waitForSelector("#goStart", { timeout: 5000 });
    await page.click("#goStart");
    await waitLog(/GPSMAPS nav start shared/, 30000, mark);
    await page.waitForTimeout(300);
    drawn = await coordsNow();
    st = await state();
    // two fixes at the far point, 4 s apart: what made this fail now and then on slow machines
    await evalq((c) => window.__geo.pushSeq(c, 60), [0, 4000, 8000].map((d) => ({ lat: far[1], lon: far[0], acc: 6, speed: 0, ts: (gts += d) })));
    const gInfo = RL.lineInfo(drawn);
    const drive = sample(drawn, 3, gInfo.cum[st.nav.shared.joinIdx] + 300, 13);
    await walk(drive, 13, 1000);
    st = await state();
    check("after reaching the start: continues onto the shared route automatically", st.nav.active && st.nav.reroutes === 0 && st.nav.shared.progress > 200,
      "progress on the shared line " + Math.round(st.nav.shared.progress) + " m");
    await shot("L05-shared-go-to-start.png");
    await page.click("#navEnd");
    await page.waitForTimeout(400);

    await evalq((p) => window.__geo.push({ lat: p[1], lon: p[0], acc: 6 }), far);
    await page.waitForTimeout(400);
    mark = await openLink("#" + frag + "&t=far2");
    await waitLog(/GPSMAPS shared route shown/, 60000, mark);
    await page.click("#startNav");
    await page.waitForSelector("#goNearest", { timeout: 5000 });
    mark = logs.length;
    await page.click("#goNearest");
    const gn = await waitLog(/GPSMAPS nav start/, 60000, mark);
    st = await state();
    drawn = await coordsNow();
    const nTail = drawn.slice(st.nav.shared.joinIdx + 1);
    check("'Join nearest point': routes to the nearest point of the line, then continues along it",
      /join nearest point/.test(gn) && Math.abs(st.nav.shared.joinAlong - farNear.along) < 5 && distM(drawn[0], far) < 80 &&
      sameCoords(nTail, shared.slice(farNear.i + 1), 1e-9),
      gn + "; joins at " + Math.round(st.nav.shared.joinAlong) + " m (nearest " + Math.round(farNear.along) + " m)");
    await page.click("#navEnd");
    await page.waitForTimeout(400);

    // ---------- C: #via= link ----------
    await evalq((p) => window.__geo.push({ lat: p[1], lon: p[0], acc: 6 }), onRoute);
    const viaUrl = RL.buildViaUrl(BASE, { points: FX.via, mode: FX.mode, title: "Via test", names: ["", "Middle stop", ""] });
    mark = await openLink(viaUrl.slice(viaUrl.indexOf("#")));
    const vl = await waitLog(/GPSMAPS via route (ok|failed)/, 60000, mark);
    drawn = await coordsNow();
    const vInfo = RL.lineInfo(drawn || [[0, 0], [0, 0]]);
    const viaDist = FX.via.map((p) => Math.round(RL.nearestOnLine(drawn, p[1], p[0], { cum: vInfo.cum }).d));
    const vsteps = await page.$$eval("#stepList li .t", (l) => l.map((x) => x.textContent.trim()));
    const vt = await evalq(() => (document.getElementById("routeTitle") || {}).textContent);
    check("#via= link: the app routes through every point in order", /via route ok legs=/.test(vl) && viaDist.every((d, i) => d < Math.max(40, viaSnap[i] + 25)) && vt === "Via test" &&
      vsteps.some((s) => /Arrive at Middle stop \(stop 1\)/.test(s)), vl + "; via points " + viaDist.join(", ") + " m from the route (" + viaSnap.map(Math.round).join(", ") + " m from the nearest road); " + vsteps.length + " steps");
    check("#via= link: the route is the same as the router's (Node) route", drawn && Math.abs(vInfo.total - routed.distance) < Math.max(30, routed.distance * 0.01),
      Math.round(vInfo.total) + " m vs " + Math.round(routed.distance) + " m");
    await shot("L06-via-link.png");
    await page.click("#routeShare");
    await page.waitForTimeout(300);
    sh = await lastCopied();
    const pv = sh ? RL.parseLink(sh.url) : null;
    check("Share on a via route gives the via link", pv && pv.kind === "via" && pv.points.length === FX.via.length && pv.mode === FX.mode && pv.title === "Via test", sh && sh.url);

    // ---------- D: #place= link, share, directions ----------
    const P = FX.via[1];
    mark = await openLink("#place=" + P[0] + "," + P[1] + "&name=E2E%20Place");
    await waitLog(/GPSMAPS place link/, 20000, mark);
    await page.waitForSelector("#sheetCopy", { timeout: 10000 });
    const pc = await evalq(() => {
      return { h: document.querySelector("#sheetBody h2").textContent, pin: !!document.querySelector("#map svg.pin.maplibregl-marker"),
        dirHidden: document.getElementById("dirPanel").classList.contains("hidden"),
        routeCleared: !window.gpsMaps.routeCoords() };
    });
    check("#place= link: pin and place card; the earlier route is cleared", pc.h === "E2E Place" && pc.pin && pc.dirHidden && pc.routeCleared, JSON.stringify(pc));
    await shot("L07-place-link.png");
    check("place card has no Share button (only Directions and the coordinates)", await evalq(() => !document.getElementById("sheetShare")), "");
    await page.click("#sheetCopy");
    await page.waitForTimeout(400);
    const clip = await evalq(() => window.__clip[window.__clip.length - 1] || "");
    pl = RL.parseLink(clip);
    check("coordinates button copies a #place= link", pl && pl.kind === "place" && Math.abs(pl.lat - P[0]) < 1e-6 && Math.abs(pl.lon - P[1]) < 1e-6 && pl.name === "E2E Place" &&
      /Link to this place copied/.test(await toastText()), clip);
    mark = logs.length;
    await page.click("#sheetDir");
    const dl = await waitLog(/GPSMAPS route (ok|failed)/, 60000, mark);
    check("Directions from a place link", /route ok/.test(dl), dl);
    // share a normal (computed) route: a #r= link of exactly this route
    drawn = await coordsNow();
    await page.click("#routeShare");
    await page.waitForTimeout(500);
    sh = await lastCopied();
    let rOk = false, rDetail = sh && sh.url.slice(0, 80);
    if (sh && /#r=[01]\./.test(sh.url)) {
      const back = await RL.decodeRoute(sh.url);
      const dInfo = RL.lineInfo(drawn);
      const maxOff = Math.max(...back.coords.map((c) => RL.nearestOnLine(drawn, c[0], c[1], { cum: dInfo.cum }).d));
      rOk = distM(back.coords[0], drawn[0]) < 1.5 && distM(back.coords[back.coords.length - 1], drawn[drawn.length - 1]) < 1.5 && maxOff < 1.5 && back.title === "Route to E2E Place";
      rDetail = back.coords.length + " of " + drawn.length + " points (simplified), max " + maxOff.toFixed(2) + " m off; title " + back.title + "; " + sh.url.length + " characters";
    }
    check("Share on a computed route: a #r= link of exactly that route", rOk, rDetail);
    await page.click("#dirClose");

    // ---------- E: #q= link (on-device search only) ----------
    const searchBefore = requests.filter((u) => /photon|nominatim/.test(u)).length;
    const pq = FXALL.e2e && FXALL.e2e.place;
    if (pq) {
      mark = await openLink("#q=" + encodeURIComponent(pq[0]) + "&region=" + REGION);
      const ql = await waitLog(/GPSMAPS place link q/, 60000, mark).catch((e) => e.message);
      const qh = await evalq(() => { const h = document.querySelector("#sheetBody h2"); return h ? h.textContent : ""; });
      check("#q= link: found in the city's data on the device, place card shown, nothing sent online", new RegExp(pq[1], "i").test(qh) &&
        requests.filter((u) => /photon|nominatim/.test(u)).length === searchBefore, ql + " | " + qh);
    }

    // ---------- F: Share my location (menu) ----------
    await page.click("#clearSearch").catch(() => {});
    await page.click("#menuBtn");
    await page.waitForTimeout(400);
    await page.click("#miShareLoc");
    await page.waitForTimeout(400);
    sh = await lastShared();
    pl = sh ? RL.parseLink(sh.url) : null;
    st = await state();
    check("menu 'Share my location' (only on tap): a #place= link of your position", pl && pl.kind === "place" && Math.abs(pl.lat - st.myLoc.lat) < 1e-6 && Math.abs(pl.lon - st.myLoc.lon) < 1e-6,
      sh && sh.url);

    // ---------- G: the older #route= link still works ----------
    if (FXALL.e2e && FXALL.e2e.farRoute) {
      mark = await openLink("#route=" + FXALL.e2e.farRoute);
      const lr = await waitLog(/GPSMAPS route (ok|failed)/, 60000, mark);
      check("older #route= link still works", /route ok/.test(lr), lr);
      await page.click("#dirClose").catch(() => {});
    }

    // ---------- H: broken links ----------
    for (const [h, re] of [["#r=1.garbage", /damaged/], ["#r=9.abcdef", /newer version/], ["#via=41,1", /at least two/], ["#place=nowhere", /not a valid/],
      ["#r=" + linkValue.slice(0, Math.floor(linkValue.length * 0.6)), /damaged|cut off/]]) {
      await openLink(h);
      await page.waitForTimeout(700);
      const t = await toastText();
      check("broken link " + h.slice(0, 24) + "…: friendly message, app keeps working", re.test(t) && await evalq(() => document.body.classList.contains("map-ready")), t);
    }
    await shot("L08-broken-link.png");

    // ---------- privacy ----------
    const site = new URL(BASE).host;
    // blob: and data: URLs are made inside the page (the router worker, map images): not network requests
    const hosts = Array.from(new Set(requests.filter((u) => /^https?:/i.test(u)).map((u) => { try { return new URL(u).host; } catch (e) { return u.slice(0, 30); } })));
    const leak = requests.filter((u) => u.indexOf("#") >= 0 || u.indexOf(linkValue.slice(2, 22)) >= 0 || /E2E|Via%20test|Middle/.test(u) ||
      u.indexOf(String(onRoute[1]).slice(0, 7)) >= 0);
    check("privacy: links are fragments - no request carries a link, a title or your position", leak.length === 0, leak.slice(0, 3).join(" | "));
    check("privacy: only the site and the map tiles are contacted, no search service", hosts.every((h) => h === site || /(^|\.)openfreemap\.org$/.test(h)) &&
      requests.every((u) => !/photon|nominatim/.test(u)), hosts.join(", "));
  } catch (e) {
    failed = true;
    check("links scenario completed", false, e.stack || e.message);
    await page.screenshot({ path: path.join(OUT, "L99-failure.png") }).catch(() => {});
  }
  let fontLeft = fontMisses;
  const realErrors = errors.filter((e) => !/favicon/.test(e) && !(fontLeft > 0 && /Failed to load resource.* 404/.test(e) && fontLeft--));
  check("no console errors or page errors", realErrors.length === 0, realErrors.slice(0, 5).join(" || "));
  results.logs = logs;
  fs.writeFileSync(path.join(OUT, "links-results.json"), JSON.stringify(results, null, 2));
  await browser.close();
  const bad = results.checks.filter((c) => !c.ok);
  console.log(results.checks.length - bad.length + "/" + results.checks.length + " link checks passed (" + results.deviceName + ", " + REGION + ")");
  if (failed || bad.length) { console.error(bad.length + " check(s) failed"); process.exit(1); }
  console.log("LINKS E2E OK");
})();
