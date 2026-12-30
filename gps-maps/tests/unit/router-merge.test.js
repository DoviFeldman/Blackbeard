// Unit tests of joining two areas' road graphs (web/router-worker.js merge) and of choosing the
// areas for a trip (web/route-link.js areasForPoints), on small synthetic graphs:
//   node gps-maps/tests/unit/router-merge.test.js
// The two graphs are cut from one street grid with overlapping boxes, like two areas of a metro
// cut from one OpenStreetMap file. Checks: a route from deep in one into the other is one
// continuous line with the right length and turns; road pieces in both graphs are kept once;
// two different nodes at the same position (a bridge over a street) are never joined.
"use strict";
const path = require("path");
const WEB = path.join(__dirname, "..", "..", "web");
global.self = global;
global.fflate = require(path.join(WEB, "vendor", "fflate.min.js"));
const RL = require(path.join(WEB, "route-link.js"));
global.RouteLink = RL;
require(path.join(WEB, "router-worker.js"));
const R = global.GPSRouter;

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + detail : ""));
}

// ---------- a GMG1 file from a list of edges ----------
// edges: [{a: nodeId, b: nodeId, pts: [[lat,lon]...] (a..b, 1e-6 deg), name, cls, flags, speed}]
function gmg(nodes, edges, bbox) {
  const ids = new Map(), vLat = [], vLon = [];
  const vid = (n) => { if (!ids.has(n)) { ids.set(n, vLat.length); vLat.push(nodes[n][0]); vLon.push(nodes[n][1]); } return ids.get(n); };
  const names = [""], nameIdx = new Map([["", 0]]);
  const E = edges.map((e) => {
    if (!nameIdx.has(e.name || "")) { nameIdx.set(e.name, names.length); names.push(e.name); }
    const pts = [nodes[e.a]].concat(e.mid || [], [nodes[e.b]]);
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += RL.distM(pts[i - 1][1] / 1e6, pts[i - 1][0] / 1e6, pts[i][1] / 1e6, pts[i][0] / 1e6);
    return { a: vid(e.a), b: vid(e.b), len, name: nameIdx.get(e.name || ""), mid: e.mid || [], cls: e.cls == null ? 6 : e.cls, flags: e.flags == null ? 15 : e.flags, speed: e.speed || 40 };
  });
  const nV = vLat.length, nE = E.length, nS = E.reduce((s, e) => s + e.mid.length, 0);
  const nb = Buffer.from(names.join("\n"), "utf8");
  const size = 40 + nV * 8 + nE * 8 + nE * 4 + nE * 4 + (nE + 1) * 4 + nS * 8 + nE * 3 + nV + nb.length;
  const buf = new ArrayBuffer(size), dv = new DataView(buf), u8 = new Uint8Array(buf);
  u8.set([71, 77, 71, 49]);
  dv.setUint32(4, 1, true); dv.setUint32(8, nV, true); dv.setUint32(12, nE, true); dv.setUint32(16, nS, true); dv.setUint32(20, nb.length, true);
  bbox.forEach((x, i) => dv.setInt32(24 + 4 * i, Math.round(x * 1e6), true));
  let o = 40;
  const w32 = (arr, f) => arr.forEach((x) => { f(o, x); o += 4; });
  w32(vLat, (p, x) => dv.setInt32(p, x, true)); w32(vLon, (p, x) => dv.setInt32(p, x, true));
  w32(E.map((e) => e.a), (p, x) => dv.setUint32(p, x, true)); w32(E.map((e) => e.b), (p, x) => dv.setUint32(p, x, true));
  w32(E.map((e) => e.len), (p, x) => dv.setFloat32(p, x, true)); w32(E.map((e) => e.name), (p, x) => dv.setUint32(p, x, true));
  let s = 0;
  const shape = E.map((e) => { const v = s; s += e.mid.length; return v; }).concat([s]);
  w32(shape, (p, x) => dv.setUint32(p, x, true));
  const sl = [], so = [];
  E.forEach((e) => e.mid.forEach((m) => { sl.push(m[0]); so.push(m[1]); }));
  w32(sl, (p, x) => dv.setInt32(p, x, true)); w32(so, (p, x) => dv.setInt32(p, x, true));
  E.forEach((e) => { u8[o++] = e.cls; }); E.forEach((e) => { u8[o++] = e.flags; }); E.forEach((e) => { u8[o++] = e.speed; });
  for (let i = 0; i < nV; i++) u8[o++] = 0;
  u8.set(nb, o);
  return buf;
}

// a street grid: rows 0..R-1 (east-west streets "Row r"), columns 0..C-1 ("Col c"), 0.002 deg apart
const LAT0 = 40.0, LON0 = -80.0, STEP = 0.002, ROWS = 6, COLS = 30;
const nodes = {};
const nid = (r, c) => "n" + r + "_" + c;
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) nodes[nid(r, c)] = [Math.round((LAT0 + r * STEP) * 1e6), Math.round((LON0 + c * STEP) * 1e6)];
// A bridge: an expressway "Skyway" over the grid along row 3, with a node exactly on top of grid
// node (3,14) (a different OpenStreetMap node at the same spot, not joined to the street below).
// It has its own ramps only at both ends. The cut between the graphs ends one skyway piece there.
nodes.sky0 = [Math.round((LAT0 + 3 * STEP) * 1e6), Math.round((LON0 + 2 * STEP) * 1e6) + 50];
nodes.skyMid = nodes[nid(3, 14)].slice();
nodes.sky1 = [Math.round((LAT0 + 3 * STEP) * 1e6), Math.round((LON0 + 27 * STEP) * 1e6) + 50];
function edgesIn(c0, c1) {
  const out = [];
  for (let r = 0; r < ROWS; r++) for (let c = c0; c <= c1; c++) {
    if (c < c1) out.push({ a: nid(r, c), b: nid(r, c + 1), name: "Row " + r });
    if (r < ROWS - 1) out.push({ a: nid(r, c), b: nid(r + 1, c), name: "Col " + c });
  }
  return out;
}
// the skyway (one-way east, fast) in both graphs where they hold it; the ends are joined to the grid by ramps
function skyEdges(c0, c1) {
  const out = [];
  if (c0 <= 2) out.push({ a: nid(3, 2), b: "sky0", name: "Ramp", flags: 3 });
  if (c0 <= 14 && c1 >= 14) {
    if (c0 <= 2) out.push({ a: "sky0", b: "skyMid", name: "Skyway", cls: 0, flags: 1, speed: 100 });
    if (c1 >= 27) out.push({ a: "skyMid", b: "sky1", name: "Skyway", cls: 0, flags: 1, speed: 100 });
  }
  if (c1 >= 27) out.push({ a: "sky1", b: nid(3, 27), name: "Ramp", flags: 3 });
  return out;
}
const bbA = [LON0 - 0.0005, LAT0 - 0.0005, LON0 + 16 * STEP + 0.0005, LAT0 + (ROWS - 1) * STEP + 0.0005];  // columns 0..16
const bbB = [LON0 + 12 * STEP - 0.0005, LAT0 - 0.0005, LON0 + (COLS - 1) * STEP + 0.0005, LAT0 + (ROWS - 1) * STEP + 0.0005]; // 12..29
const gA = gmg(nodes, edgesIn(0, 16).concat(skyEdges(0, 16)), bbA);
const gB = gmg(nodes, edgesIn(12, COLS - 1).concat(skyEdges(12, COLS - 1)), bbB);
const ll = (r, c) => [LON0 + c * STEP, LAT0 + r * STEP];

// ---------- A alone cannot reach B ----------
R.load(gA.slice(0));
let err = "";
try { R.route(ll(1, 1), ll(1, 26), "fastest"); } catch (e) { err = e.message; }
check("one area alone: a point deep in the other area is outside it", /outside the routing area/.test(err), err);

// ---------- merged ----------
const st = R.merge(gB.slice(0));
const edgesA = edgesIn(0, 16).length + skyEdges(0, 16).length, edgesB = edgesIn(12, COLS - 1).length + skyEdges(12, COLS - 1).length;
const overlapEdges = edgesIn(12, 16).length;
check("merge: the shared junctions are joined once, the road pieces in both graphs kept once",
  st.joined === ROWS * 5 + 1 && st.duplicates === overlapEdges && st.edges === edgesA + edgesB - overlapEdges,
  JSON.stringify(st) + " (expected joined " + (ROWS * 5 + 1) + " with the skyway node, duplicates " + overlapEdges + ")");
const gm = R.graph();
check("merge: the bbox covers both areas", Math.abs(gm.bbox[0] - bbA[0]) < 1e-6 && Math.abs(gm.bbox[2] - bbB[2]) < 1e-6, gm.bbox.join(","));

for (const mode of ["quiet", "bike", "walk"]) {
  const p = R.route(ll(1, 1.5), ll(1, 26.5), mode);
  const c = p.points.coordinates;
  let jump = 0;
  for (let i = 1; i < c.length; i++) jump = Math.max(jump, RL.distM(c[i - 1][0], c[i - 1][1], c[i][0], c[i][1]));
  const straight = RL.distM(ll(1, 1.5)[0], ll(1, 1.5)[1], ll(1, 26.5)[0], ll(1, 26.5)[1]);
  check("route across both areas (" + mode + "): one continuous line, about the straight distance, along Row 1",
    jump <= STEP * 111320 * 0.8 + 1 && Math.abs(p.distance - straight) < 5 && p.instructions.length === 2 && /Row 1/.test(p.instructions[0].text),
    Math.round(p.distance) + " m (straight " + Math.round(straight) + "), largest step " + Math.round(jump) + " m, " + p.instructions.map((x) => x.text).join(" / "));
}
// a route with a turn in the overlap and one in the other area: the turns are right
const t = R.route(ll(0, 3), ll(5, 22), "quiet");
const turns = t.instructions.filter((x) => x.sign !== 0 && x.sign !== 4);
check("route across both areas with turns: correct turn list", turns.length >= 1 && turns.length <= 2 && t.instructions[t.instructions.length - 1].sign === 4 &&
  RL.distM(t.points.coordinates[t.points.coordinates.length - 1][0], t.points.coordinates[t.points.coordinates.length - 1][1], ll(5, 22)[0], ll(5, 22)[1]) < 2,
  t.instructions.map((x) => x.text).join(" / "));
// the skyway: a node at the position of grid node (3,14) must not be joined to it
const s = R.route(ll(3, 2), ll(3, 27), "fastest");
const onSky = (q) => s.points.coordinates.some((c) => Math.abs(c[1] * 1e6 - q[0]) < 2 && Math.abs(c[0] * 1e6 - q[1]) < 2);
check("fast route uses the expressway across both areas (joined at the bridge node)", onSky(nodes.sky0) && onSky(nodes.skyMid) && onSky(nodes.sky1) && s.distance < 26 * STEP * 111320,
  Math.round(s.distance) + " m: " + s.instructions.map((x) => x.text).join(" / "));
// the bridge node and the junction under it: two vertices, the skyway's (2 skyway pieces) and the
// grid's (4 streets), never one
const at = [];
for (let i = 0; i < gm.nV; i++) if (gm.vLat[i] === nodes[nid(3, 14)][0] && gm.vLon[i] === nodes[nid(3, 14)][1]) at.push(i);
const kinds = at.map((i) => { const n = []; for (let e = 0; e < gm.nE; e++) if (gm.eA[e] === i || gm.eB[e] === i) n.push(gm.names[gm.eName[e]]); return n.sort().join(","); });
check("a bridge node right above a street junction stays apart from it (joined to its own skyway in the other graph)",
  at.length === 2 && kinds.indexOf("Skyway,Skyway") >= 0 && kinds.indexOf("Col 14,Col 14,Row 3,Row 3") >= 0, kinds.join(" | "));
// describe() of a line across both areas (shared links): all of it on roads
const d = R.describe(R.route(ll(2, 0), ll(2, 29), "quiet").points.coordinates, "quiet", {});
check("describe a line across both areas: matched to roads all the way", d.analysis.matchedPct >= 99 && d.analysis.gapMeters === 0, "matched " + d.analysis.matchedPct + "%");

// merging the same order again works (B then A)
R.load(gB.slice(0));
const st2 = R.merge(gA.slice(0));
const p2 = R.route(ll(4, 28.5), ll(4, 0.5), "quiet");
check("merge works in either order", st2.joined === ROWS * 5 + 1 && Math.abs(p2.distance - RL.distM(ll(4, 28.5)[0], ll(4, 28.5)[1], ll(4, 0.5)[0], ll(4, 0.5)[1])) < 5, Math.round(p2.distance) + " m");

// ---------- areasForPoints ----------
const AREAS = [
  { id: "west", bbox: bbA }, { id: "east", bbox: bbB },
  { id: "far", bbox: [LON0 + 1, LAT0, LON0 + 1.2, LAT0 + 0.2] },
  { id: "poly", bbox: [LON0 - 0.1, LAT0 - 0.1, LON0 - 0.001, LAT0 + 0.1], polygon: [[LON0 - 0.1, LAT0 - 0.1], [LON0 - 0.001, LAT0 - 0.1], [LON0 - 0.1, LAT0 + 0.1]] }
];
const ids = (r) => r.areas.map((x) => x.id).join("+");
check("areas: both points in one area", ids(RL.areasForPoints(AREAS, [ll(1, 1), ll(2, 5)])) === "west");
check("areas: both points in the overlap, the loaded area preferred", ids(RL.areasForPoints(AREAS, [ll(1, 13), ll(2, 15)], ["east"])) === "east");
check("areas: deep in one and deep in the neighbour: the pair, starting with the start's area", ids(RL.areasForPoints(AREAS, [ll(1, 26), ll(1, 1)])) === "east+west");
check("areas: stops in both areas", ids(RL.areasForPoints(AREAS, [ll(1, 1), ll(1, 26), ll(2, 3)])) === "west+east");
const none = RL.areasForPoints(AREAS, [ll(1, 1), [LON0 + 1.1, LAT0 + 0.1]]);
check("areas: areas that do not overlap: none, with the area of each end", none.areas.length === 0 && none.ends[0].id === "west" && none.ends[1].id === "far");
check("areas: polygon areas count only inside the polygon", ids(RL.areasForPoints(AREAS, [[LON0 - 0.09, LAT0 - 0.09], [LON0 - 0.08, LAT0 - 0.08]])) === "poly" &&
  RL.areasForPoints(AREAS, [[LON0 - 0.01, LAT0 + 0.09], [LON0 - 0.01, LAT0 + 0.08]]).areas.length === 0);
check("neighbours: overlapping boxes", RL.neighbours(AREAS, AREAS[0]).map((x) => x.id).join() === "east");

// ---------- a trip between two areas that do not touch, over the main roads between them ----------
// Areas: columns 0..10 and 20..29. The overview has only Row 1 (a primary road), split at the last
// node inside each area (columns 10 and 20), as build_graph.py makes it.
const box = (c0, c1) => [LON0 + c0 * STEP - 0.0005, LAT0 - 0.0005, LON0 + c1 * STEP + 0.0005, LAT0 + (ROWS - 1) * STEP + 0.0005];
const row1 = (c0, c1) => ({ a: nid(1, c0), b: nid(1, c1), name: "Row 1", cls: 2, flags: 15, speed: 80, mid: Array.from({ length: c1 - c0 - 1 }, (_, i) => nodes[nid(1, c0 + 1 + i)]) });
const gW = gmg(nodes, edgesIn(0, 10), box(0, 10)), gE = gmg(nodes, edgesIn(20, 29), box(20, 29));
const gO = gmg(nodes, [row1(0, 10), row1(10, 20), row1(20, 29)], box(0, 29));
R.load(gW.slice(0));
R.merge(gE.slice(0));
let farErr = "";
try { R.route(ll(4, 1), ll(4, 28), "quiet"); } catch (e) { farErr = e.message; }
check("far areas without the main roads: no way across", farErr !== "", farErr);
const so = R.merge(gO.slice(0), true);
check("main roads joined where each area ends; their pieces inside the areas dropped", so.edges === edgesIn(0, 10).length + edgesIn(20, 29).length + 1, JSON.stringify(so));
for (const mode of ["quiet", "fastest"]) {
  const p = R.route(ll(4, 1), ll(4, 28), mode), c = p.points.coordinates;
  const want = RL.distM(ll(4, 1)[0], ll(4, 1)[1], ll(4, 28)[0], ll(4, 28)[1]) + 6 * STEP * 111195;
  check("far trip (" + mode + "): down to Row 1, across the gap, up again", Math.abs(p.distance - want) < 15 && c.some((x) => Math.abs(x[0] - ll(1, 15)[0]) < 1e-6 && Math.abs(x[1] - ll(1, 15)[1]) < 1e-6),
    Math.round(p.distance) + " m, expected " + Math.round(want));
}
let after = "";
try { R.merge(gB.slice(0)); } catch (e) { after = e.message; }
check("no area can be joined after the main roads (the app reloads instead)", /after the main roads/.test(after), after);
const FAR = [{ id: "w", bbox: box(0, 10), overview: "o" }, { id: "m", bbox: box(9, 21), overview: "o" }, { id: "e", bbox: box(20, 29), overview: "o" }, { id: "other", bbox: [LON0 + 1, LAT0, LON0 + 1.2, LAT0 + 0.2] }];
const OV = [{ id: "o", name: "Main roads" }];
const farPick = RL.areasForPoints(FAR, [ll(1, 28), ll(1, 1)], [], OV);
check("areas: two far areas of one overview: both, the start's first, with the overview", ids(farPick) === "e+w" && farPick.overview === OV[0]);
check("areas: neighbours still need no overview", ids(RL.areasForPoints(FAR, [ll(1, 1), ll(1, 15)], [], OV)) === "w+m" && !RL.areasForPoints(FAR, [ll(1, 1), ll(1, 15)], [], OV).overview);
check("areas: an area without the overview cannot be reached", RL.areasForPoints(FAR, [ll(1, 1), [LON0 + 1.1, LAT0 + 0.1]], [], OV).areas.length === 0);
const lineAreas = RL.areasForLine(FAR, Array.from({ length: 30 }, (_, c) => ll(1, c)), [], OV);
check("areasForLine: a long shared line: the areas of its ends and the overview", ids(lineAreas) === "w+e" && lineAreas.overview === OV[0], ids(lineAreas));

// ---------- joinLegs with stops ----------
R.load(gA.slice(0));
const legs = [R.route(ll(1, 1), ll(1, 5), "quiet"), R.route(ll(1, 5), ll(4, 5), "quiet"), R.route(ll(4, 5), ll(4, 9), "quiet")];
const j = RL.joinLegs(legs, ["", "Bakery", "", "Park"], { stops: true });
const txt = j.instructions.map((x) => x.text);
check("joinLegs (stops): 'Arrive at <name> (stop 1)' and 'Arrive at stop 2', then the final 'Arrive at Park'",
  txt.some((x) => /^Arrive at Bakery \(stop 1\)/.test(x)) && txt.some((x) => /^Arrive at stop 2/.test(x)) && txt[txt.length - 1] === "Arrive at Park" &&
  j.stopIdx.length === 2 && RL.distM(j.points.coordinates[j.stopIdx[0]][0], j.points.coordinates[j.stopIdx[0]][1], ll(1, 5)[0], ll(1, 5)[1]) < 2, txt.join(" / ") + " stopIdx " + j.stopIdx);
const jv = RL.joinLegs(legs, ["", "Bakery", "", ""]);
check("joinLegs (via): 'Pass <name>'", jv.instructions.some((x) => /^Pass Bakery/.test(x.text)), "");

console.log(pass + "/" + (pass + fail) + " router merge checks passed");
if (fail) process.exit(1);
