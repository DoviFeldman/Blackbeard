// Trips between two neighbouring areas (CI): the road graphs of both areas joined (router-worker.js
// merge), with route-cli and the router directly.
//   node gps-maps/tests/cross-area-test.js HOME [DATA_DIR]
// HOME is an area of tests/regions/cross.json "pairs"; DATA_DIR holds HOME's and its neighbour's
// graph files. Checks: the graphs join at many shared junctions, fast; routes across in every mode
// and both directions follow the joined road network (no gaps, no wrong-way one-ways, no
// U-turns at the seam); a route inside one area is the same on the joined graph; joining in
// either order gives the same route; stops across the two areas (route and via links pass
// `check`); two areas that are not neighbours give a clear message.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { spawnSync } = require("child_process");

const HOME = process.argv[2] || "miami";
const DATA = path.resolve(process.argv[3] || path.join(__dirname, "..", "web", "data"));
const CLI = path.join(__dirname, "..", "tools", "route-cli.js");
const WEB = path.join(__dirname, "..", "web");
const FXDIR = process.env.FIXTURE_DIR || path.join(__dirname, "regions");
const PAIR = JSON.parse(fs.readFileSync(path.join(FXDIR, "cross.json"), "utf8")).pairs[HOME];
if (!PAIR) { console.error("no pair for " + HOME + " in tests/regions/cross.json"); process.exit(2); }
const OTHER = PAIR.other;
const FX = JSON.parse(fs.readFileSync(path.join(FXDIR, HOME + ".json"), "utf8"));
const BASE = "https://dovifeldman.github.io/Blackbeard/";
global.self = global;
global.fflate = require(path.join(WEB, "vendor", "fflate.min.js"));
const RL = require(path.join(WEB, "route-link.js"));
global.RouteLink = RL;
RL.setCodec({ deflate: (u8) => new Uint8Array(zlib.deflateRawSync(u8)), inflate: (u8) => new Uint8Array(zlib.inflateRawSync(u8)) });
require(path.join(WEB, "router-worker.js"));
const R = global.GPSRouter;
const REGIONS = JSON.parse(fs.readFileSync(path.join(WEB, "regions.json"), "utf8")).regions;
const reg = (id) => REGIONS.filter((r) => r.id === id)[0];

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + String(detail).slice(0, 600) : ""));
  return ok;
}
function cli(args) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [CLI].concat(args, ["--data", DATA]), { encoding: "utf8", maxBuffer: 64 << 20 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "", ms: Date.now() - t0 };
}
const json = (r) => { try { return JSON.parse(r.out); } catch (e) { return null; } };
const ll = (p) => p[0] + "," + p[1];
const buf = (id) => { const b = fs.readFileSync(path.join(DATA, id + "-graph.gmg")); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

(async () => {
  console.log("cross-area " + HOME + " + " + OTHER + " (" + DATA + ")");
  const A = PAIR.from, B = PAIR.to, C = PAIR.cli[0], D = PAIR.cli[1];
  check("the test points: start only in " + HOME + ", end only in " + OTHER, RL.inArea(reg(HOME), A[1], A[0]) && !RL.inArea(reg(OTHER), A[1], A[0]) &&
    RL.inArea(reg(OTHER), B[1], B[0]) && !RL.inArea(reg(HOME), B[1], B[0]) && RL.areasOverlap(reg(HOME), reg(OTHER)), "");
  const pick = RL.areasForPoints(REGIONS, [[A[1], A[0]], [B[1], B[0]]]);
  check("areasForPoints picks the two areas, start's area first", pick.areas.map((x) => x.id).join("+") === HOME + "+" + OTHER, pick.areas.map((x) => x.id).join("+"));

  // ---------- the join, in the router ----------
  const sa = R.load(buf(HOME));
  const t0 = Date.now();
  const st = R.merge(buf(OTHER));
  const tJoin = Date.now() - t0;
  check("graphs joined at many shared junctions, quickly", st.joined > 200 && st.vertices < sa.vertices + 2000000 && tJoin < 20000,
    HOME + " " + sa.vertices + " vertices + " + OTHER + ": " + st.joined + " shared junctions, " + st.duplicates + " shared road pieces dropped, " +
    st.vertices + " vertices, " + st.edges + " edges, " + tJoin + " ms");
  const fwd = {};
  for (const mode of ["quiet", "fastest", "bike", "walk"]) {
    const t1 = Date.now();
    let p = null, err = "";
    try { p = R.route([A[1], A[0]], [B[1], B[0]], mode); } catch (e) { err = e.message; }
    const ms = Date.now() - t1;
    fwd[mode] = p;
    const straight = RL.distM(A[1], A[0], B[1], B[0]);
    const an = p ? R.describe(p.points.coordinates, mode, {}).analysis : null;
    check("router: " + A[2] + " -> " + B[2] + " (" + mode + ") across both areas", p && p.distance > straight && p.distance < straight * 2.5 && an.matchedPct >= 97 &&
      an.wrongWayMeters < 30 && an.notAllowedMeters < 30 && ms < 15000,
      p ? Math.round(p.distance) + " m (straight " + Math.round(straight) + "), " + Math.round(p.time / 60000) + " min, matched " + an.matchedPct + "%, " + ms + " ms" : err);
  }
  check("walk slower than bike, bike slower than fastest", fwd.walk && fwd.bike && fwd.fastest && fwd.walk.time > fwd.bike.time && fwd.bike.time > fwd.fastest.time, "");
  // no U-turn / no odd manoeuvre where the two graphs meet
  const seamBad = (p) => (p.instructions || []).filter((i) => Math.abs(i.sign) === 8 || /U-turn/i.test(i.text));
  check("no U-turns on the cross-area routes", ["quiet", "fastest", "bike", "walk"].every((m) => fwd[m] && seamBad(fwd[m]).length === 0),
    ["quiet", "fastest"].map((m) => m + ": " + (fwd[m] ? fwd[m].instructions.length + " steps" : "-")).join(", "));
  // inside one area the joined graph gives the same route as that area alone
  const [lab, f0, t0b] = FX.routes[0];
  const joinedIn = R.route(f0, t0b, "quiet");
  R.load(buf(HOME));
  const aloneIn = R.route(f0, t0b, "quiet");
  check("inside " + HOME + " (" + lab + "): same route on the joined graph as on " + HOME + " alone", Math.abs(joinedIn.distance - aloneIn.distance) < Math.max(20, aloneIn.distance * 0.01),
    Math.round(joinedIn.distance) + " m vs " + Math.round(aloneIn.distance) + " m");
  // join in the other order
  R.load(buf(OTHER));
  const st2 = R.merge(buf(HOME));
  const rev = R.route([A[1], A[0]], [B[1], B[0]], "quiet");
  check("joined in the other order: the same route", st2.joined === st.joined && Math.abs(rev.distance - fwd.quiet.distance) < Math.max(20, fwd.quiet.distance * 0.005),
    st2.joined + " shared junctions; " + Math.round(rev.distance) + " m vs " + Math.round(fwd.quiet.distance) + " m");
  const back = R.route([B[1], B[0]], [A[1], A[0]], "quiet");
  check(B[2] + " -> " + A[2] + " (the way back)", back && back.distance > 0 && Math.abs(back.distance - fwd.quiet.distance) < fwd.quiet.distance * 0.3,
    Math.round(back.distance) + " m");

  // ---------- route-cli ----------
  let r = cli(["route", "--from", ll(C), "--to", ll(D), "--json", "--verbose"]);
  let j = json(r);
  check("route-cli route " + C[2] + " -> " + D[2] + ": joins the two areas by itself", r.code === 0 && j && j.region === HOME + "+" + OTHER && j.analysis.matchedPct >= 97 &&
    /joined /.test(r.err), j ? j.region + ", " + j.summary.km + " km, " + j.summary.min + " min, " + j.summary.turns + " turns, " + r.ms + " ms; " + r.err.trim() : r.err);
  r = cli(["route", "--from", ll(D), "--to", ll(C), "--mode", "fastest", "--json"]);
  j = json(r);
  check("route-cli route " + D[2] + " -> " + C[2] + " (fastest): " + OTHER + " first", r.code === 0 && j && j.region === OTHER + "+" + HOME, j ? j.region + ", " + j.summary.km + " km" : r.err);
  r = cli(["route", "--from", ll(A), "--to", ll(B), "--steps"]);
  check("route-cli --steps across the areas", r.code === 0 && /^\s+1\. Head /m.test(r.out) && /Arrive/.test(r.out), r.out.split("\n").slice(0, 2).join(" | "));
  // stops: one in each area and one in the overlap
  const ov = [(Math.max(reg(HOME).bbox[1], reg(OTHER).bbox[1]) + Math.min(reg(HOME).bbox[3], reg(OTHER).bbox[3])) / 2,
    (Math.max(reg(HOME).bbox[0], reg(OTHER).bbox[0]) + Math.min(reg(HOME).bbox[2], reg(OTHER).bbox[2])) / 2];
  const both = REGIONS.filter((x) => x.id === HOME || x.id === OTHER);
  // the overlap's middle can be outside a polygon area: walk toward the end until it is in both
  let mid = ov;
  for (let k = 0; k <= 20 && !both.every((x) => RL.inArea(x, mid[1], mid[0])); k++) mid = [ov[0] + (B[0] - ov[0]) * k / 20, ov[1] + (B[1] - ov[1]) * k / 20];
  const pts = [A, mid, B].map(ll).join(";");
  r = cli(["route", "--points", pts, "--names", A[2] + "|Overlap stop|" + B[2], "--steps"]);
  check("route-cli: a route with a stop in the overlap", r.code === 0 && /Arrive at Overlap stop \(stop 1\)/.test(r.out), r.out.split("\n")[0] + " | mid " + mid.map((x) => x.toFixed(4)).join(","));
  r = cli(["link", "--points", pts, "--names", A[2] + "|Overlap stop|" + B[2], "--title", "Across " + HOME + " and " + OTHER, "--base", BASE]);
  const url = r.out.trim();
  const rc = cli(["check", url, "--json"]);
  j = json(rc);
  // (turning back after a stop is allowed: the stop is an arbitrary point on some road)
  const uturns = (w) => (w || []).filter((x) => /U-turn/.test(x)).map((x) => parseInt(x, 10) || 1).reduce((a, b) => a + b, 0);
  check("route link across both areas (with the stop) passes check", r.code === 0 && rc.code === 0 && j && j.ok && j.info.areas.join("+") === HOME + "+" + OTHER &&
    uturns(j.warnings) <= 1, j ? JSON.stringify({ errors: j.errors, warnings: j.warnings, areas: j.info.areas, km: j.info.distanceKm }) : rc.out + rc.err);
  const r2 = cli(["link", "--from", ll(A), "--to", ll(B), "--base", BASE]);
  const rc2 = cli(["check", r2.out.trim(), "--json"]);
  const j2 = json(rc2);
  check("route link across both areas without stops passes check, no U-turn", r2.code === 0 && rc2.code === 0 && j2 && j2.ok && uturns(j2.warnings) === 0,
    j2 ? JSON.stringify({ warnings: j2.warnings, areas: j2.info.areas, km: j2.info.distanceKm, turns: j2.info.turns }) : rc2.out + rc2.err);
  const dec = await RL.decodeRoute(url);
  check("the link keeps the stop as a named waypoint", dec.waypoints.length === 3 && dec.waypoints[1].name === "Overlap stop", JSON.stringify(dec.waypoints));
  r = cli(["link", "--points", pts, "--names", A[2] + "|Overlap stop|" + B[2], "--form", "via", "--base", BASE]);
  const rv = cli(["check", r.out.trim()]);
  check("via link across both areas passes check", r.code === 0 && rv.code === 0 && /^OK via link/.test(rv.out), r.out.trim() + " | " + rv.out.split("\n")[0]);
  console.log("EXAMPLE " + url);
  // not neighbours: a clear message, exit 2
  const far = REGIONS.filter((x) => x.id !== HOME && x.id !== OTHER && !RL.areasOverlap(x, reg(HOME)))[0];
  r = cli(["route", "--from", ll(A), "--to", far.center[1] + "," + far.center[0]]);
  check("two areas that are not neighbours: a clear message", r.code === 2 && /not neighbouring areas/.test(r.err), r.err.trim());

  console.log(pass + "/" + (pass + fail) + " cross-area checks passed (" + HOME + " + " + OTHER + ")");
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
