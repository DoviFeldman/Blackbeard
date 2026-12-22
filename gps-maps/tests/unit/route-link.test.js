// Unit tests for web/route-link.js (no graph, no browser): node gps-maps/tests/unit/route-link.test.js
// Encode/decode round trips (compressed and not), polyline precision, simplification, link size,
// malformed and hostile links (always a friendly LinkError, never a crash), place / via / query
// links, and the path helpers used to join and rejoin shared routes.
"use strict";
const assert = require("assert");
const path = require("path");
const zlib = require("zlib");
const RL = require(path.join(__dirname, "..", "..", "web", "route-link.js"));

let passed = 0, failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }
async function run() {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log("PASS " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n   " + (e && e.stack || e)); }
  }
  console.log(passed + "/" + (passed + failed) + " unit tests passed");
  if (failed) process.exit(1);
}

// a wiggly 25 km test line near Chicago, a point every ~12 m
function makeLine(n, lon0, lat0) {
  const c = [];
  let lon = lon0 || -87.65, lat = lat0 || 41.88;
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / 60) % 4; // straight blocks with right angles
    lon += [0.00015, 0, -0.00002, 0][k] + 0.000001 * Math.sin(i);
    lat += [0, 0.00011, 0, -0.00003][k];
    c.push([+lon.toFixed(6), +lat.toFixed(6)]);
  }
  return c;
}
let savedCS = null;
// a curvy line (like a park path or a winding road): sine wiggles of 30 m every 200 m
function curvyLine(n) {
  const c = [];
  for (let i = 0; i < n; i++) {
    const s = i * 12, lon = -87.70 + s / 83000, lat = 41.85 + 30 * Math.sin(s / 200 * 2 * Math.PI) / 111000 + (i % 400 < 200 ? 0 : 0.002);
    c.push([+lon.toFixed(6), +lat.toFixed(6)]);
  }
  return c;
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
async function expectLinkError(p, re) {
  try { await p; } catch (e) {
    assert.strictEqual(e.name, "LinkError", "expected LinkError, got " + e.name + ": " + e.message);
    assert.ok(e.friendly && typeof e.message === "string" && e.message.length > 10, "friendly message");
    if (re) assert.ok(re.test(e.message), "message " + JSON.stringify(e.message) + " should match " + re);
    return e;
  }
  throw new Error("expected a LinkError");
}

const zcodec = {
  deflate: (u8) => new Uint8Array(zlib.deflateRawSync(u8, { level: 9 })),
  inflate: (u8) => { try { return new Uint8Array(zlib.inflateRawSync(u8)); } catch (e) { throw RL.LinkError("This route link is damaged.", "format"); } }
};

test("polyline: known Google example", () => {
  // https://developers.google.com/maps/documentation/utilities/polylinealgorithm
  const coords = [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]];
  assert.strictEqual(RL.encodePolyline(coords, 5), "_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  assert.deepStrictEqual(RL.decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5), coords);
});

test("polyline: precision 5 and 6 round trip within half a unit", () => {
  const c = makeLine(500);
  for (const p of [5, 6]) {
    const d = RL.decodePolyline(RL.encodePolyline(c, p), p);
    assert.strictEqual(d.length, c.length);
    const tol = 0.5 / Math.pow(10, p) + 1e-12;
    d.forEach((x, i) => { assert.ok(near(x[0], c[i][0], tol) && near(x[1], c[i][1], tol), "point " + i); });
  }
});

test("polyline: negative, zero and extreme coordinates", () => {
  const c = [[0, 0], [-179.99999, -89.99999], [179.99999, 89.99999], [0.00001, -0.00001]];
  const d = RL.decodePolyline(RL.encodePolyline(c, 5), 5);
  d.forEach((x, i) => assert.ok(near(x[0], c[i][0], 1e-5) && near(x[1], c[i][1], 1e-5)));
});

for (const mode of ["sync zlib codec", "fflate fallback", "no compression available"]) {
  test("encode/decode round trip (" + mode + ")", async () => {
    if (mode === "sync zlib codec") { RL.setCodec(zcodec); global.fflate = undefined; }
    else if (mode === "fflate fallback") { RL.setCodec(null); global.self = global; global.fflate = require(path.join(__dirname, "..", "..", "web", "vendor", "fflate.min.js")); }
    else { RL.setCodec(null); global.fflate = undefined; savedCS = global.CompressionStream; global.CompressionStream = undefined; }
    const coords = makeLine(800);
    const route = { mode: "bike", region: "chicago", coords, title: "Lakefront – ride ☀", desc: "Quiet & scenic, \"quoted\" <b>", waypoints: [
      { lat: coords[0][1], lon: coords[0][0], name: "Start" }, { lat: coords[400][1], lon: coords[400][0], name: "Mid" }, { lat: coords[799][1], lon: coords[799][0], name: "End" }] };
    const frag = await RL.encodeRoute(route, { simplify: 0 });
    assert.ok(/^r=[01]\.[A-Za-z0-9_-]+$/.test(frag), frag.slice(0, 40));
    if (mode === "no compression available") assert.ok(frag.startsWith("r=0."), "uncompressed form");
    const back = await RL.decodeRoute("https://example.org/app/#" + frag);
    assert.strictEqual(back.mode, "bike");
    assert.strictEqual(back.region, "chicago");
    assert.strictEqual(back.title, route.title);
    assert.strictEqual(back.desc, route.desc);
    assert.strictEqual(back.coords.length, coords.length);
    back.coords.forEach((x, i) => assert.ok(near(x[0], coords[i][0], 5e-6) && near(x[1], coords[i][1], 5e-6)));
    assert.deepStrictEqual(back.waypoints.map((w) => w.name), ["Start", "Mid", "End"]);
    // also accepted: "#r=...", "r=..." and the bare value
    for (const form of ["#" + frag, frag, frag.slice(2)]) assert.strictEqual((await RL.decodeRoute(form)).coords.length, coords.length);
    if (savedCS) { global.CompressionStream = savedCS; savedCS = null; }
  });
}

test("compressed links are used when shorter; both versions decode", async () => {
  RL.setCodec(zcodec);
  const route = { mode: "walk", coords: makeLine(300), title: "x" };
  const z = await RL.encodeRoute(route, { simplify: 0 });
  const plain = await RL.encodeRoute(route, { simplify: 0, compress: false });
  assert.ok(plain.startsWith("r=0."));
  assert.ok(z.length <= plain.length, z.length + " <= " + plain.length);
  assert.strictEqual((await RL.decodeRoute(plain)).coords.length, 300);
  assert.strictEqual((await RL.decodeRoute(z)).coords.length, 300);
});

test("simplify keeps the shape within the tolerance and the end points", () => {
  const c = makeLine(2000);
  const s = RL.simplify(c, 1);
  assert.ok(s.length < c.length * 0.5, s.length + " of " + c.length);
  assert.deepStrictEqual(s[0], c[0]);
  assert.deepStrictEqual(s[s.length - 1], c[c.length - 1]);
  const cum = RL.cumulative(s);
  for (let i = 0; i < c.length; i += 7) {
    const nr = RL.nearestOnLine(s, c[i][0], c[i][1], { cum });
    assert.ok(nr.d <= 1.05, "point " + i + " is " + nr.d.toFixed(2) + " m from the simplified line");
  }
});

test("size: a 24 km winding route with a point every 12 m makes a short link", async () => {
  RL.setCodec(zcodec);
  const c = curvyLine(2000);
  const info = RL.lineInfo(c);
  const url = await RL.buildRouteUrl("https://dovifeldman.github.io/Blackbeard/", { mode: "quiet", region: "chicago", coords: c, title: "Long ride" });
  console.log("   " + (info.total / 1000).toFixed(1) + " km, " + c.length + " points -> " + url.length + " characters");
  assert.ok(url.length < 4000, "link length " + url.length);
  const straight = await RL.buildRouteUrl("https://dovifeldman.github.io/Blackbeard/", { mode: "quiet", coords: makeLine(2000) });
  console.log("   grid-like 15 km route -> " + straight.length + " characters");
  assert.ok(straight.length < 400, "grid route link length " + straight.length);
});

test("limits: too many points, too long input", async () => {
  RL.setCodec(zcodec);
  await expectLinkError(RL.encodeRoute({ coords: makeLine(RL.LIMITS.maxPoints + 10) }, { simplify: 0 }), /too many points/);
  await expectLinkError(RL.decodeRoute("#r=1." + "A".repeat(RL.LIMITS.maxInputChars)), /too long/);
  // a polyline with more points than allowed
  const big = RL.encodePolyline(makeLine(RL.LIMITS.maxPoints + 5), 5);
  const frag = "r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "quiet", p: big })));
  await expectLinkError(RL.decodeRoute(frag), /too many points/);
  // a deflate bomb is refused by the inflate limit (zlib maxOutputLength)
  const bomb = zlib.deflateRawSync(Buffer.alloc(5000000, 32));
  RL.setCodec({ deflate: zcodec.deflate, inflate: (u8) => { try { return new Uint8Array(zlib.inflateRawSync(u8, { maxOutputLength: RL.LIMITS.maxInflated })); } catch (e) { throw RL.LinkError("This route link is too large.", "too-long"); } } });
  await expectLinkError(RL.decodeRoute("r=1." + RL.b64urlEncode(new Uint8Array(bomb))), /too large/);
  RL.setCodec(zcodec);
});

test("malformed links: friendly errors, no crash", async () => {
  RL.setCodec(zcodec);
  const good = await RL.encodeRoute({ mode: "quiet", coords: makeLine(200) }, { simplify: 0 });
  const cases = [
    ["", /no route/], ["#", /no route/], ["#r=", /no route|damaged/], ["#r=1.", /damaged/], ["#r=1.!!!", /damaged/],
    ["#r=abc", /damaged/], ["#r=9.abcd", /newer version/], ["#r=1.abcd", /damaged/], ["#r=0.abcd", /damaged/],
    [good.slice(0, Math.floor(good.length / 2)), /damaged|cut off/],
    ["r=0." + RL.b64urlEncode(Buffer.from("{not json")), /damaged/],
    ["r=0." + RL.b64urlEncode(Buffer.from("[1,2,3]")), /damaged/],
    ["r=0." + RL.b64urlEncode(Buffer.from("null")), /damaged/],
    ["r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "quiet" }))), /missing/],
    ["r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "quiet", p: 42 }))), /missing/],
    ["r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "quiet", p: "_p~iF" }))), /cut off|fewer than two/],
    ["r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "quiet", p: "_p~iF~ps|U", q: 7 }))), /precision/],
    ["r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "quiet", p: RL.encodePolyline([[0, 0], [0, 95]], 5) }))), /impossible/],
    ["r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "quiet", p: "\u0001\u0002" }))), /damaged/]
  ];
  for (const [input, re] of cases) await expectLinkError(RL.decodeRoute(input), re);
  // random garbage never throws anything but a LinkError
  for (let i = 0; i < 300; i++) {
    const len = 1 + Math.floor(Math.random() * 80);
    let s = "";
    for (let k = 0; k < len; k++) s += String.fromCharCode(32 + Math.floor(Math.random() * 95));
    const input = (i % 3 === 0 ? "#r=1." : (i % 3 === 1 ? "#r=0." : "")) + s;
    try { await RL.decodeRoute(input); } catch (e) { assert.strictEqual(e.name, "LinkError", "input " + JSON.stringify(input) + ": " + e.message); }
  }
  // flipped characters in a good link
  for (let i = 5; i < good.length; i += 3) {
    const ch = good[i] === "A" ? "B" : "A";
    const input = good.slice(0, i) + ch + good.slice(i + 1);
    try { await RL.decodeRoute(input); } catch (e) { assert.strictEqual(e.name, "LinkError", e.message); }
  }
});

test("unknown mode in a link falls back to quiet with a warning; text is cleaned", async () => {
  const frag = "r=0." + RL.b64urlEncode(Buffer.from(JSON.stringify({ m: "rocket", p: RL.encodePolyline([[-87.6, 41.8], [-87.61, 41.81]], 5),
    t: "a\u0000b\nc" + "x".repeat(500), g: "../../etc", w: [[41.8, -87.6, "ok"], ["x", 1], [91, 0]] })));
  const r = await RL.decodeRoute(frag);
  assert.strictEqual(r.mode, "quiet");
  assert.ok(r.warnings.length === 1 && /unknown mode/.test(r.warnings[0]));
  assert.ok(!/[\u0000-\u001f]/.test(r.title) && r.title.length <= RL.LIMITS.maxTitle);
  assert.strictEqual(r.region, null);
  assert.strictEqual(r.waypoints.length, 1);
});

test("parseLink: via, place, q, legacy route, nothing", () => {
  const v = RL.parseLink("https://x.org/#via=41.9117,-87.6262;41.8676,-87.614;41.8384,-87.6067&mode=bike&title=Lakefront+ride&names=North%20Ave|Shedd|31st");
  assert.strictEqual(v.kind, "via");
  assert.deepStrictEqual(v.points, [[41.9117, -87.6262], [41.8676, -87.614], [41.8384, -87.6067]]);
  assert.strictEqual(v.mode, "bike");
  assert.strictEqual(v.title, "Lakefront ride");
  assert.deepStrictEqual(v.names, ["North Ave", "Shedd", "31st"]);
  const p = RL.parseLink("#place=40.7061,-73.9969&name=Brooklyn%20Bridge");
  assert.deepStrictEqual([p.kind, p.lat, p.lon, p.name], ["place", 40.7061, -73.9969, "Brooklyn Bridge"]);
  const q = RL.parseLink("#q=350%205th%20Ave&region=nyc");
  assert.deepStrictEqual([q.kind, q.q, q.region], ["q", "350 5th Ave", "nyc"]);
  assert.strictEqual(RL.parseLink("#route=41.9,-87.6;41.8,-87.5;quiet").kind, "legacy");
  assert.strictEqual(RL.parseLink("#r=1.abc").kind, "route");
  assert.strictEqual(RL.parseLink("https://x.org/"), null);
  assert.strictEqual(RL.parseLink("#foo=bar"), null);
  assert.strictEqual(RL.parseLink("https://x.org/?via=1,2;3,4"), null); // only the fragment counts
});

test("parseLink: broken via/place/q links give friendly errors", () => {
  const bad = [["#via=41.9,-87.6", /at least two/], ["#via=41.9,-87.6;abc", /point 2/], ["#via=41.9,-87.6;95,0", /point 2/],
    ["#via=41.9,-87.6;41.8,-87.5&mode=plane", /Unknown route type/], ["#place=hello", /place/], ["#place=41.9", /place/],
    ["#q=", /empty/], ["#via=" + Array(30).fill("41.9,-87.6").join(";"), /at most/]];
  for (const [s, re] of bad) {
    let err = null;
    try { RL.parseLink(s); } catch (e) { err = e; }
    assert.ok(err && err.name === "LinkError" && re.test(err.message), s + " -> " + (err && err.message));
  }
});

test("place and via links: build -> parse round trip", () => {
  const base = "https://dovifeldman.github.io/Blackbeard/";
  const u = RL.buildPlaceUrl(base + "#old", { lat: 41.882702, lon: -87.623367, name: "Cloud Gate & \"The Bean\"" });
  assert.ok(u.startsWith(base + "#place=41.882702,-87.623367&name="), u);
  const p = RL.parseLink(u);
  assert.deepStrictEqual([p.lat, p.lon, p.name], [41.882702, -87.623367, "Cloud Gate & \"The Bean\""]);
  const v = RL.buildViaUrl(base, { points: [[40.71274, -74.00597], [40.70608, -73.99686]], mode: "walk", title: "Bridge walk", desc: "Over the river", names: ["City Hall", "Bridge|Tower"] });
  const pv = RL.parseLink(v);
  assert.deepStrictEqual(pv.points, [[40.71274, -74.00597], [40.70608, -73.99686]]);
  assert.deepStrictEqual([pv.mode, pv.title, pv.desc], ["walk", "Bridge walk", "Over the river"]);
  assert.deepStrictEqual(pv.names, ["City Hall", "Bridge/Tower"]);
});

function fakePath(coords) {
  const cum = RL.cumulative(coords), n = coords.length;
  const instr = [{ text: "Head east on A St", sign: 0, interval: [0, 0] }, { text: "Turn left onto B Ave", sign: -2, interval: [60, 60] },
    { text: "Turn right onto C St", sign: 2, interval: [120, 120] }, { text: "Arrive at your destination", sign: 4, interval: [n - 1, n - 1] }];
  RL.finishInstructions(instr, cum, (a, b) => (b - a) / 10);
  return { points: { type: "LineString", coordinates: coords }, distance: cum[n - 1], time: Math.round(cum[n - 1] / 10 * 1000), instructions: instr };
}

test("nearestOnLine / pointAtAlong, also only ahead of a position", () => {
  const c = makeLine(300), info = RL.lineInfo(c);
  const at = RL.pointAtAlong(c, info.cum, 1234.5);
  assert.ok(near(at.along, 1234.5, 1e-6));
  const nr = RL.nearestOnLine(c, at.point[0], at.point[1], { cum: info.cum });
  assert.ok(nr.d < 0.01 && near(nr.along, 1234.5, 0.05), JSON.stringify(nr));
  const ahead = RL.nearestOnLine(c, at.point[0], at.point[1], { cum: info.cum, fromAlong: 2000 });
  assert.ok(ahead.along >= 2000 - 1e-6, "ahead " + ahead.along);
  assert.ok(near(RL.pointAtAlong(c, info.cum, -5).along, 0, 0) && near(RL.pointAtAlong(c, info.cum, 1e9).along, info.total, 1e-6));
});

test("slicePath: the rest of a route from a point on it", () => {
  const c = makeLine(300), p = fakePath(c), info = RL.lineInfo(c);
  const at = RL.pointAtAlong(c, info.cum, info.cum[90] + 3);
  const s = RL.slicePath(p, at);
  assert.ok(near(s.distance, info.total - at.along, 0.5), s.distance + " vs " + (info.total - at.along));
  assert.deepStrictEqual(s.points.coordinates[s.points.coordinates.length - 1], c[c.length - 1]);
  assert.strictEqual(s.instructions[0].text, "Continue on B Ave");
  assert.strictEqual(s.instructions[1].text, "Turn right onto C St");
  assert.strictEqual(s.instructions[s.instructions.length - 1].sign, 4);
  const sum = s.instructions.reduce((a, x) => a + x.distance, 0);
  assert.ok(near(sum, s.distance, 0.5), "instruction distances add up");
  // the sliced coordinates are the original ones (the shared line is kept exactly)
  for (let i = 1; i < s.points.coordinates.length; i++) assert.deepStrictEqual(s.points.coordinates[i], c[at.i + i]);
});

test("concatPaths / joinLegs: approach + shared route, legs through stops", () => {
  const c = makeLine(300), p = fakePath(c);
  const appr = fakePath(makeLine(130, -87.66, 41.875).concat([c[0]]));
  const j = RL.concatPaths(appr, p, "Join the route");
  assert.strictEqual(j.joinIdx, appr.points.coordinates.length - 1);
  assert.deepStrictEqual(j.points.coordinates.slice(j.joinIdx), c);
  assert.ok(near(j.distance, appr.distance + p.distance, 1e-6));
  const joinStep = j.instructions.find((x) => x.interval[0] === j.joinIdx);
  assert.strictEqual(joinStep.text, "Join the route, continue on A St");
  assert.strictEqual(j.instructions.filter((x) => x.sign === 4).length, 1, "one arrival");
  const legs = RL.joinLegs([appr, p], ["", "Bridge", "Park"]);
  assert.ok(legs.instructions.some((x) => /^Pass Bridge/.test(x.text)));
  assert.strictEqual(legs.instructions[legs.instructions.length - 1].text, "Arrive at Park");
});

test("geomTurns and fallbackPath: turns from the shape alone", () => {
  const c = makeLine(250); // right angles every 60 points
  const turns = RL.geomTurns(c, null, { win: 20, minAngle: 40 });
  assert.ok(turns.length >= 3, turns.length + " turns");
  const f = RL.fallbackPath(c, "bike", { endName: "the lake" });
  assert.ok(/^Head /.test(f.instructions[0].text));
  assert.strictEqual(f.instructions[f.instructions.length - 1].text, "Arrive at the lake");
  assert.ok(f.instructions.some((x) => /^Turn (left|right)/.test(x.text)));
  assert.ok(near(f.time, f.distance / (16 / 3.6) * 1000, 2));
});

test("AI prompt: every example link in it opens, all areas listed", async () => {
  const regs = require(path.join(__dirname, "..", "..", "web", "regions.json")).regions;
  const base = "https://example.org/maps/";
  const t = RL.buildAiPrompt(base, regs);
  const links = t.match(/https:\/\/example\.org\S+/g).filter((u) => !/DATA/.test(u));
  assert.deepStrictEqual(links.map((u) => RL.parseLink(u).kind), ["q", "place", "via"]);
  const via = RL.parseLink(links[2]);
  assert.strictEqual(via.points.length, 3);
  assert.strictEqual(via.mode, "bike");
  regs.forEach((r) => assert.ok(t.indexOf(r.id + " (" + r.name + ")") > 0, r.id));
  // the exact-line recipe, done as described
  const json = { m: "walk", p: RL.encodePolyline([[-87.65, 41.88], [-87.64, 41.89]], 5), t: "Title", d: "x", w: [[41.88, -87.65, "Start"], [41.89, -87.64, "End"]] };
  const r = await RL.decodeRoute("#r=0." + Buffer.from(JSON.stringify(json)).toString("base64url"));
  assert.strictEqual(r.coords.length, 2);
  assert.strictEqual(r.waypoints.length, 2);
});

run();
