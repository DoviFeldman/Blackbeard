// Trips between areas that do not touch (CI): the road graphs of the start's and the destination's
// areas, joined over the main-roads graph ("overviews" in web/regions.json), with the router and
// route-cli.   node gps-maps/tests/far-area-test.js [DATA_DIR]
// Trips are in tests/regions/cross.json "far". Checks: the areas and the main roads are picked, all
// graphs join, the route is about as long as the straight line suggests, has no U-turns, gaps or
// wrong-way pieces, the way back works; links pass `check`; bike and walk say why they can't.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { spawnSync } = require("child_process");

const DATA = path.resolve(process.argv[2] || path.join(__dirname, "..", "web", "data"));
const CLI = path.join(__dirname, "..", "tools", "route-cli.js");
const WEB = path.join(__dirname, "..", "web");
const FAR = JSON.parse(fs.readFileSync(path.join(__dirname, "regions", "cross.json"), "utf8")).far;
const BASE = "https://dovifeldman.github.io/Blackbeard/";
global.self = global;
global.fflate = require(path.join(WEB, "vendor", "fflate.min.js"));
const RL = require(path.join(WEB, "route-link.js"));
global.RouteLink = RL;
RL.setCodec({ deflate: (u8) => new Uint8Array(zlib.deflateRawSync(u8)), inflate: (u8) => new Uint8Array(zlib.inflateRawSync(u8)) });
require(path.join(WEB, "router-worker.js"));
const R = global.GPSRouter;
const J = JSON.parse(fs.readFileSync(path.join(WEB, "regions.json"), "utf8"));

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " - " + String(detail).slice(0, 600) : ""));
}
const buf = (id) => { const b = fs.readFileSync(path.join(DATA, id + "-graph.gmg")); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const ll = (p) => p[0] + "," + p[1], xy = (p) => [p[1], p[0]];
function cli(args) {
  const r = spawnSync(process.execPath, [CLI].concat(args, ["--data", DATA]), { encoding: "utf8", maxBuffer: 64 << 20 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}

FAR.trips.forEach(([A, B]) => {
  const label = A[2] + " -> " + B[2];
  const pick = RL.areasForPoints(J.regions, [xy(A), xy(B)], [], J.overviews);
  const ids = pick.areas.map((x) => x.id);
  check(label + ": start and destination areas, and the main roads between them", ids.length === 2 && !!pick.overview, ids.join("+") + " " + (pick.overview || {}).id);
  if (ids.length !== 2 || !pick.overview) return;
  const t0 = Date.now();
  R.load(buf(ids[0]));
  R.merge(buf(ids[1]));
  const st = R.merge(buf(pick.overview.id), true);
  const tLoad = Date.now() - t0;
  check(label + ": graphs joined", st.joined > 1000 && tLoad < 20000, st.joined + " junctions, " + st.edges + " edges, " + tLoad + " ms");
  const straight = RL.distM(A[1], A[0], B[1], B[0]);
  ["quiet", "fastest"].forEach((mode) => {
    try {
      const t1 = Date.now(), p = R.route(xy(A), xy(B), mode), ms = Date.now() - t1;
      const an = R.describe(p.points.coordinates, mode, {}).analysis;
      const u = p.instructions.filter((i) => Math.abs(i.sign) === 8 || /U-turn/i.test(i.text)).length;
      const back = R.route(xy(B), xy(A), mode);
      check(label + " (" + mode + ") and back", p.distance >= straight * 0.99 && p.distance < straight * 1.8 && u === 0 && an.matchedPct >= 97 && an.wrongWayMeters < 30 &&
        ms < 15000 && Math.abs(back.distance - p.distance) < p.distance * 0.2,
        Math.round(p.distance / 1609.34) + " mi (straight " + Math.round(straight / 1609.34) + "), " + Math.round(p.time / 60000) + " min, back " + Math.round(back.distance / 1609.34) +
        " mi, " + p.instructions.length + " steps, matched " + an.matchedPct + "%, wrong way " + an.wrongWayMeters + " m, " + u + " U-turns, " + ms + " ms");
    } catch (e) { check(label + " (" + mode + ")", false, e.message); }
  });
});

const [A, B] = FAR.trips[0];
let r = cli(["link", "--from", ll(A), "--to", ll(B), "--mode", "fastest", "--base", BASE]);
const url = r.out.trim();
check("route-cli: a route link for " + A[2] + " -> " + B[2], r.code === 0 && /#r=/.test(url) && url.length < 8000, url.length + " chars " + r.err.trim());
r = cli(["check", url]);
check("that link passes check", r.code === 0 && /^OK/.test(r.out), (r.out + r.err).split("\n").slice(0, 4).join(" | "));
["bike", "walk"].forEach((mode) => {
  const x = cli(["route", "--from", ll(A), "--to", ll(B), "--mode", mode]);
  check("route-cli: " + mode + " over such a distance: a clear message", x.code !== 0 && /inside one area or two neighbouring areas/i.test(x.err), x.err.trim());
});
console.log(pass + "/" + (pass + fail) + " far-trip checks passed");
process.exit(fail ? 1 : 0);
