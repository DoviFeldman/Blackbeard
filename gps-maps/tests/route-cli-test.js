// Tests gps-maps/tools/route-cli.js on a city's real road graph and search file (CI):
//   node gps-maps/tests/route-cli-test.js REGION [DATA_DIR]
// Runs every command as a real process, makes the example links of tests/regions/REGION.json
// ("links.examples") and checks them, checks the example links written in AI-ROUTES.md, and
// makes sure `check` catches broken routes: off the road network, the wrong way on a one-way,
// a car on a bike path, outside the city, damaged links. Prints the example links.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { spawnSync } = require("child_process");

const REGION = process.argv[2] || "chicago";
const DATA = path.resolve(process.argv[3] || path.join(__dirname, "..", "web", "data"));
const ROOT = path.join(__dirname, "..", "..");
const CLI = path.join(__dirname, "..", "tools", "route-cli.js");
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "regions", REGION + ".json"), "utf8"));
const LX = FX.links || {};
const BASE = process.env.LINK_BASE || "https://dovifeldman.github.io/Blackbeard/";
const WEB = path.join(__dirname, "..", "web");
global.self = global;
global.fflate = require(path.join(WEB, "vendor", "fflate.min.js"));
const RL = require(path.join(WEB, "route-link.js"));
RL.setCodec({ deflate: (u8) => new Uint8Array(zlib.deflateRawSync(u8)), inflate: (u8) => new Uint8Array(zlib.inflateRawSync(u8)) });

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
const ll = (p) => p[0] + "," + p[1];
const json = (r) => { try { return JSON.parse(r.out); } catch (e) { return null; } };

(async () => {
  console.log("route-cli on " + REGION + " (" + DATA + ")");
  let r = cli(["help"]);
  check("help", r.code === 0 && /alternatives/.test(r.out) && /check <link>/.test(r.out));
  r = cli(["regions", "--json"]);
  const regs = json(r) || [];
  check("regions: " + REGION + " has its graph and search file", regs.some((x) => x.id === REGION && x.graph === "yes" && x.search === "yes"), r.out.slice(0, 200));

  // search
  const place = FX.e2e.place;
  r = cli(["search", place[0], "--region", REGION, "--json"]);
  let j = json(r);
  check("search \"" + place[0] + "\"", r.code === 0 && j && j.items.length && new RegExp(place[1], "i").test(j.items[0].name), j && j.items.slice(0, 2).map((x) => x.name).join(", "));
  r = cli(["search", "Qwzxkvbnmzz", "--region", REGION]);
  check("search for nonsense: nothing, exit 1", r.code === 1 && /nothing found/.test(r.out), r.out);

  // route in every mode
  const [label, from, to] = FX.routes[0];
  const A = [from[1], from[0]], B = [to[1], to[0]];
  const byMode = {};
  for (const mode of ["quiet", "fastest", "bike", "walk"]) {
    r = cli(["route", "--from", ll(A), "--to", ll(B), "--mode", mode, "--json"]);
    j = json(r);
    byMode[mode] = j;
    const straight = RL.distM(from[0], from[1], to[0], to[1]);
    check("route " + label + " (" + mode + ")", r.code === 0 && j && j.summary.km * 1000 > straight * 0.9 && j.summary.km * 1000 < straight * 3 && j.instructions.length >= 2 &&
      j.analysis.matchedPct >= 95 && j.analysis.wrongWayMeters < 30, j ? j.summary.km + " km, " + j.summary.min + " min, " + j.summary.turns + " turns, quiet " + j.summary.quietPct + "%, " + r.ms + " ms" : r.err);
  }
  check("walk is slower than bike, bike slower than fastest", byMode.walk && byMode.bike && byMode.fastest &&
    byMode.walk.summary.min > byMode.bike.summary.min && byMode.bike.summary.min > byMode.fastest.summary.min,
    ["walk", "bike", "fastest"].map((m) => m + " " + (byMode[m] && byMode[m].summary.min) + " min").join(", "));
  check("walk ignores one-ways: never against a car one-way counts as wrong", byMode.walk && byMode.walk.analysis.wrongWayMeters === 0 && byMode.walk.analysis.notAllowedMeters === 0, "");
  r = cli(["route", "--from", ll(A), "--to", ll(B), "--steps"]);
  check("route --steps prints a turn list", r.code === 0 && /^\s+1\. Head /m.test(r.out) && /Arrive/.test(r.out), r.out.split("\n").slice(0, 3).join(" | "));
  r = cli(["route", "--from", "@" + place[0], "--to", ll(B), "--region", REGION]);
  check("route from a searched place (@words)", r.code === 0 && /route in /.test(r.out), r.out.split("\n")[0] || r.err);

  // alternatives and compare
  r = cli(["alternatives", "--from", ll(A), "--to", ll(B), "--modes", "quiet,bike", "--json", "--links"]);
  j = json(r);
  check("alternatives: several candidates, ranked, each with a link", j && j.length >= 3 && j.every((x, i) => !i || x.score >= j[i - 1].score) && j.every((x) => /#r=[01]\./.test(x.link)),
    j ? j.map((x) => x.mode + "/" + x.variant + " " + x.km + "km q" + x.quietPct).join("; ") : r.err);
  r = cli(["alternatives", "--from", ll(A), "--to", ll(B), "--modes", "quiet", "--prefer", "turns"]);
  check("alternatives table output", r.code === 0 && /ranked by turns/.test(r.out), r.out.split("\n").slice(0, 3).join(" | "));
  r = cli(["compare", "quiet:" + ll(A) + ";" + ll(B), "fastest:" + ll(A) + ";" + ll(B), "--json"]);
  j = json(r);
  check("compare two specs", j && j.length === 2 && j[0].mode === "quiet" && j[1].mode === "fastest", r.out.slice(0, 300));

  // the example links of this city: route form and via form, check, decode, gpx
  const made = [];
  for (const ex of LX.examples || []) {
    const pts = ex.via.map(ll).join(";");
    const common = ["--points", pts, "--mode", ex.mode, "--title", ex.title, "--desc", ex.desc || "", "--names", (ex.names || []).join("|"), "--base", BASE];
    r = cli(["link"].concat(common));
    const url = r.out.trim();
    check("example \"" + ex.title + "\": route link made", r.code === 0 && url.startsWith(BASE + "#r="), url.length + " characters " + r.err);
    r = cli(["check", url, "--json"]);
    j = json(r);
    const ok = check("example \"" + ex.title + "\": check passes", r.code === 0 && j && j.ok, j ? JSON.stringify({ errors: j.errors, warnings: j.warnings, info: { km: j.info.distanceKm, min: j.info.timeMin, quiet: j.info.quietPct, roads: j.info.roads } }) : r.err);
    if (ok && ex.expectRoad) {
      const onIt = (j.info.roads || []).filter((x) => new RegExp(ex.expectRoad, "i").test(x[0])).reduce((a, x) => a + x[1], 0);
      check("example \"" + ex.title + "\": mostly on " + ex.expectRoad, onIt >= (ex.expectRoadMeters || 1000), onIt + " m on it; roads " + JSON.stringify(j.info.roads));
    }
    if (ok) check("example \"" + ex.title + "\": no U-turns", !(j.warnings || []).some((w) => /U-turn/.test(w)), JSON.stringify(j.warnings));
    if (ok && ex.minQuietPct) check("example \"" + ex.title + "\": at least " + ex.minQuietPct + "% quiet", j.info.quietPct >= ex.minQuietPct, j.info.quietPct + "%");
    r = cli(["link"].concat(common, ["--form", "via"]));
    const vurl = r.out.trim();
    const rv = cli(["check", vurl]);
    check("example \"" + ex.title + "\": via link made and checks", r.code === 0 && /#via=/.test(vurl) && rv.code === 0 && /^OK via link/.test(rv.out), vurl + " | " + rv.out.split("\n")[0]);
    const dec = await RL.decodeRoute(url);
    r = cli(["decode", url, "--coords"]);
    j = json(r);
    check("example \"" + ex.title + "\": decode", j && j.title === ex.title && j.mode === ex.mode && j.region === REGION && j.coords.length === dec.coords.length, r.err);
    const gpxFile = path.join(require("os").tmpdir(), REGION + "-ex.gpx");
    r = cli(["gpx", url, "--out", gpxFile]);
    const g = fs.existsSync(gpxFile) ? fs.readFileSync(gpxFile, "utf8") : "";
    const trk = (g.match(/<trkpt /g) || []).length;
    check("example \"" + ex.title + "\": GPX export", r.code === 0 && /^<\?xml/.test(g) && /<\/gpx>\s*$/.test(g) && trk === dec.coords.length && g.indexOf("<name>" + ex.title.replace(/&/g, "&amp;")) >= 0, trk + " track points");
    r = cli(["link", "--gpx", gpxFile, "--mode", ex.mode, "--base", BASE]);
    const back = r.code === 0 ? await RL.decodeRoute(r.out.trim()) : null;
    check("example \"" + ex.title + "\": GPX import gives the same route", back && back.title === ex.title && Math.abs(RL.lineInfo(back.coords).total - RL.lineInfo(dec.coords).total) < 5, r.err);
    r = cli(["route", "--points", pts, "--mode", ex.mode, "--steps"]);
    console.log("   turn list of \"" + ex.title + "\":\n" + r.out.split("\n").map((x) => "     " + x).join("\n"));
    made.push({ title: ex.title, url, via: vurl, km: dec ? (RL.lineInfo(dec.coords).total / 1000).toFixed(2) : "?" });
  }

  // links written in AI-ROUTES.md (only those of this city) must pass `check`
  const doc = fs.readFileSync(path.join(ROOT, "AI-ROUTES.md"), "utf8");
  const urls = Array.from(new Set((doc.match(/https:\/\/[^\s)`'"<>]+#(r|via)=[^\s)`'"<>]+/g) || [])));
  let mine = 0;
  for (const u of urls) {
    let line = null;   // [lon, lat]
    try {
      const p = RL.parseLink(u);
      if (p.kind === "via") line = p.points.map((q) => [q[1], q[0]]);
      else { const d = await RL.decodeRoute(p.value); line = d.coords; if (d.region && d.region !== REGION) continue; }
    } catch (e) { if (/<|\.\.\./.test(u)) continue; check("AI-ROUTES.md link decodes: " + u.slice(0, 60), false, e.message); continue; }
    // areas overlap: the link belongs to the area the app and the tool use for it
    const own = RL.areasForPoints(JSON.parse(fs.readFileSync(path.join(WEB, "regions.json"), "utf8")).regions, line).areas;
    if (own.length !== 1 || own[0].id !== REGION) continue;
    mine++;
    r = cli(["check", u]);
    check("AI-ROUTES.md link checks: " + u.slice(u.indexOf("#"), u.indexOf("#") + 40) + "…", r.code === 0, r.out.split("\n").slice(0, 4).join(" | "));
  }
  console.log("   " + mine + " link(s) of " + REGION + " in AI-ROUTES.md");

  // check must catch broken routes
  if (LX.offroad) {
    const pts = LX.offroad.map((p) => [p[1], p[0]]);
    const line = [];
    for (let k = 0; k <= 40; k++) line.push([pts[0][0] + (pts[1][0] - pts[0][0]) * k / 40, pts[0][1] + (pts[1][1] - pts[0][1]) * k / 40]);
    const u = await RL.buildRouteUrl(BASE, { mode: "bike", region: REGION, coords: line, title: "through the water" });
    r = cli(["check", u]);
    check("check: a line across water fails (off the road network)", r.code === 1 && /off the road network|on roads the router knows/.test(r.out), r.out.split("\n").slice(0, 3).join(" | "));
  }
  // the wrong way down a one-way street, and a car on a bike path, found in the graph
  require(path.join(WEB, "router-worker.js"));
  const gb = fs.readFileSync(path.join(DATA, REGION + "-graph.gmg"));
  global.GPSRouter.load(gb.buffer.slice(gb.byteOffset, gb.byteOffset + gb.byteLength));
  const G = global.GPSRouter.graph();
  function edgeLine(e, reverse) {
    const pts = [[G.vLon[G.eA[e]] / 1e6, G.vLat[G.eA[e]] / 1e6]];
    for (let i = G.eShape[e]; i < G.eShape[e + 1]; i++) pts.push([G.sLon[i] / 1e6, G.sLat[i] / 1e6]);
    pts.push([G.vLon[G.eB[e]] / 1e6, G.vLat[G.eB[e]] / 1e6]);
    return reverse ? pts.reverse() : pts;
  }
  let oneway = -1, cyc = -1;
  for (let e = 0; e < G.nE; e++) {
    const f = G.eFlags[e], c = G.eCls[e];
    // a residential one-way for cars (a->b only), not one for bikes either way restrictions aside
    if (oneway < 0 && c === 6 && (f & 3) === 1 && G.eLen[e] > 150 && G.eLen[e] < 600 && G.names[G.eName[e]]) oneway = e;
    if (cyc < 0 && c === 9 && (f & 3) === 0 && (f & 12) && G.eLen[e] > 200) cyc = e;
    if (oneway >= 0 && cyc >= 0) break;
  }
  if (oneway >= 0) {
    const u = await RL.buildRouteUrl(BASE, { mode: "fastest", region: REGION, coords: edgeLine(oneway, true), title: "wrong way" });
    r = cli(["check", u]);
    check("check: driving the wrong way down " + G.names[G.eName[oneway]] + " fails", r.code === 1 && /wrong way on one-way/.test(r.out), r.out.split("\n").slice(0, 3).join(" | "));
    const u2 = await RL.buildRouteUrl(BASE, { mode: "fastest", region: REGION, coords: edgeLine(oneway, false), title: "right way" });
    r = cli(["check", u2]);
    check("check: the same street the right way passes", r.code === 0, r.out.split("\n").slice(0, 3).join(" | "));
    const u3 = await RL.buildRouteUrl(BASE, { mode: "walk", region: REGION, coords: edgeLine(oneway, true), title: "walking" });
    r = cli(["check", u3]);
    check("check: walking against the one-way passes", r.code === 0, r.out.split("\n").slice(0, 3).join(" | "));
  } else console.log("   (no residential one-way found for the wrong-way test)");
  if (cyc >= 0) {
    const u = await RL.buildRouteUrl(BASE, { mode: "fastest", region: REGION, coords: edgeLine(cyc, false), title: "car on a bike path" });
    r = cli(["check", u]);
    check("check: a car route on a bike-only path fails", r.code === 1 && /may not use/.test(r.out), r.out.split("\n").slice(0, 3).join(" | "));
  } else console.log("   (no bike-only path found for the not-allowed test)");
  // outside the city, damaged links, junk
  const out = await RL.buildRouteUrl(BASE, { mode: "quiet", coords: [[-98.4, 38.95], [-98.39, 38.96]], title: "Kansas" });
  r = cli(["check", out]);
  check("check: a route outside every city fails", r.code === 1 && /not in a covered city/.test(r.out), r.out.split("\n")[1]);
  for (const bad of [BASE + "#r=1.garbage", BASE + "#r=9.abcd", BASE + "#via=1,2", "hello"]) {
    r = cli(["check", bad]);
    check("check: broken link " + bad.slice(-14) + " fails with a message, no crash", r.code === 1 && /ERROR /.test(r.out) && !/at .*\.js:\d+/.test(r.err + r.out), r.out.split("\n")[1]);
  }
  r = cli(["route", "--from", "1,2"]);
  check("bad arguments: exit 2 with a message", r.code === 2 && /route-cli:/.test(r.err), r.err.trim());

  console.log("\nExample links for " + REGION + " (base " + BASE + "):");
  made.forEach((m) => { console.log("EXAMPLE " + REGION + " | " + m.title + " | " + m.km + " km\n  " + m.url + "\n  " + m.via); });
  console.log(pass + "/" + (pass + fail) + " route-cli checks passed (" + REGION + ")");
  if (fail) process.exit(1);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
