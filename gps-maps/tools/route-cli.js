#!/usr/bin/env node
/* route-cli: plan, compare, check and share routes on your own computer, with the same router,
 * search and link code as the GPS Maps web app (web/router-worker.js, web/search-worker.js,
 * web/route-link.js). Needs only Node 18+ and the city files (data/<city>-graph.gmg,
 * data/<city>-search.gms). See AI-ROUTES.md for the full guide.
 *
 *   node gps-maps/tools/route-cli.js help
 */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const WEB = path.join(__dirname, "..", "web");
global.self = global;
global.fflate = require(path.join(WEB, "vendor", "fflate.min.js"));
const RL = require(path.join(WEB, "route-link.js"));
global.RouteLink = RL;
RL.setCodec({
  deflate: (u8) => new Uint8Array(zlib.deflateRawSync(u8, { level: 9 })),
  inflate: (u8) => {
    try { return new Uint8Array(zlib.inflateRawSync(u8, { maxOutputLength: RL.LIMITS.maxInflated })); }
    catch (e) { throw RL.LinkError("This route link is damaged (it may have been cut off when it was copied).", "format"); }
  }
});

const HELP = `route-cli: plan, compare, check and share GPS Maps routes locally (no server, no network)

Usage: node gps-maps/tools/route-cli.js <command> [arguments] [options]

Points (P) are "lat,lon" (e.g. 41.8826,-87.6226) or "@words" to use the first result of the
city's on-device search (e.g. "@Navy Pier"). A list of points is separated by ";".

Commands
  regions                          the cities, their boxes and whether their files are here
  search <words>                   search the city's data (--near P, --limit N)
  route --from P --to P            route A->B (--via "P;P", --mode, --steps, --json)
  route --points "P;P;P"           route through the points in order (stops)
  alternatives --from P --to P     candidates: every mode, plus detours through via points to the
                                   left/right of the straight line; scored and ranked
                                   (--modes quiet,bike, --spread 0.15,0.3, --prefer, --top N, --links)
  compare <link|spec> ...          score several links or specs side by side (a spec is
                                   "mode:P;P;P", e.g. "bike:41.91,-87.63;41.87,-87.61")
  check <link>                     validate a link: decodes, inside the city, on roads, no gaps,
                                   no wrong-way one-ways (car modes), allowed roads, length
  link --from P --to P | --points  make a shareable link (--form route|via, --title, --desc,
                                   --names "A|B|C", --base URL, --simplify M, --precision 5|6)
  link --gpx FILE                  make a route link from a GPX track or route
  gpx <link> | --from P --to P     export as GPX (--out FILE; default: print)
  decode <link>                    print what a link contains (JSON)

Options
  --region ID     city (default: found from the points; needed for search). Two neighbouring
                  areas joined with "+" (e.g. miami+fort-lauderdale) route and search across
                  both; without --region a trip into the next area joins the two automatically
  --data DIR      folder with <city>-graph.gmg / <city>-search.gms (default gps-maps/web/data)
  --mode M        quiet (default) | fastest | bike | walk
  --prefer K      ranking for alternatives: quiet (default) | fast | short | turns
  --base URL      start of the links (default ${RL.DEFAULT_BASE})
  --json          machine-readable output

Exit code 0 = ok, 1 = check failed / no route, 2 = bad arguments or missing data.`;

// ---------- arguments ----------
function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x.startsWith("--")) {
      const eq = x.indexOf("=");
      if (eq > 0) { a[x.slice(2, eq)] = x.slice(eq + 1); continue; }
      const k = x.slice(2), next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) a[k] = true;
      else { a[k] = next; i++; }
    } else a._.push(x);
  }
  return a;
}
class UsageError extends Error {}
function die(msg, code) { console.error("route-cli: " + msg); process.exit(code == null ? 2 : code); }

// ---------- regions and data ----------
const RJ = JSON.parse(fs.readFileSync(path.join(WEB, "regions.json"), "utf8"));
const REGIONS = RJ.regions, OVERVIEWS = RJ.overviews || [];   // overviews: main roads between far areas
function pointInPolygon(lon, lat, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inRegion(r, lon, lat) {
  const b = r.bbox;
  if (!(lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3])) return false;
  return !r.polygon || pointInPolygon(lon, lat, r.polygon);
}
// Same rules as the app (web/app.js): big metros are split into areas that overlap by a few km;
// a point belongs to the area it is deepest inside, a trip to an area that holds all its points.
function depthKm(r, lon, lat) {
  const b = r.bbox, k = Math.cos(lat * Math.PI / 180);
  let d = Math.min((lon - b[0]) * k, (b[2] - lon) * k, lat - b[1], b[3] - lat);
  // with a polygon: also the distance to its nearest edge
  const P = r.polygon;
  if (P) for (let i = 0; i < P.length; i++) {
    const A = P[i], B = P[(i + 1) % P.length];
    const ax = (A[0] - lon) * k, ay = A[1] - lat, bx = (B[0] - lon) * k, by = B[1] - lat;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    d = Math.min(d, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return d * 111.2;
}
function regionAt(lon, lat) {
  let best = null, bd = -Infinity;
  REGIONS.forEach((r) => {
    if (!inRegion(r, lon, lat)) return;
    const d = depthKm(r, lon, lat);
    if (d > bd) { bd = d; best = r; }
  });
  return best;
}
function regionById(id) { return REGIONS.concat(OVERVIEWS).find((r) => r.id === id) || null; }

let ARGS = {};
function dataDir() { return path.resolve(ARGS.data || path.join(WEB, "data")); }
function fileOf(id, kind) { return path.join(dataDir(), id + (kind === "graph" ? "-graph.gmg" : "-search.gms")); }
function readBuf(f) { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }

// The road graph of one area, or of two neighbouring areas joined (as the app does for a trip
// into the next area): router("miami") or router(["miami", "fort-lauderdale"]) or an area list.
let routerRegion = null;
function router(which) {
  if (!global.GPSRouter) require(path.join(WEB, "router-worker.js"));
  const ids = (Array.isArray(which) ? which : [which]).map((x) => (typeof x === "string" ? x : x.id));
  const key = ids.join("+");
  if (routerRegion !== key) {
    ids.forEach((id, i) => {
      const f = ARGS.graph && routerRegion === null && i === 0 ? path.resolve(ARGS.graph) : fileOf(id, "graph");
      if (!fs.existsSync(f)) die("no road graph for " + id + " at " + f + " (download it: see AI-ROUTES.md, 'Get the city files')");
      if (i === 0) global.GPSRouter.load(readBuf(f));
      else {
        const st = global.GPSRouter.merge(readBuf(f), OVERVIEWS.some((o) => o.id === id));
        if (ARGS.verbose) console.error("joined " + id + ": " + st.joined + " shared junctions, " + st.duplicates + " shared road pieces, " + st.ms + " ms");
      }
    });
    routerRegion = key;
  }
  return global.GPSRouter;
}
let searchRegion = null;
function searcher(id) {
  if (!global.GPSSearch) require(path.join(WEB, "search-worker.js"));
  if (searchRegion !== id) {
    const f = fileOf(id, "search");
    if (!fs.existsSync(f)) die("no search file for " + id + " at " + f + " (see AI-ROUTES.md, 'Get the city files')");
    global.GPSSearch.load(readBuf(f));
    searchRegion = id;
  }
  return global.GPSSearch;
}

// ---------- points ----------
function parsePoint(s, regionHint) {
  s = String(s).trim();
  if (s.startsWith("@")) {
    // --region may name two neighbouring areas ("miami+fort-lauderdale"): each is searched in turn
    const regs = regionHint ? [].concat(regionHint) : String(ARGS.region || "").split("+").map(regionById).filter(Boolean);
    if (!regs.length) throw new UsageError("\"" + s + "\": give --region to search by name");
    const near = ARGS.near ? parseLatLon(ARGS.near) : null;
    let it = null;
    for (const reg of regs) {
      const o = near ? { lat: near[0], lon: near[1] } : { lon: reg.center[0], lat: reg.center[1] };
      const r = searcher(reg.id).search(s.slice(1), o);
      if (r.items.length) { it = r.items[0]; break; }
    }
    if (!it) throw new UsageError("search found nothing for \"" + s.slice(1) + "\" in " + regs.map((x) => x.id).join(" or "));
    return { lat: it.lat, lon: it.lon, name: it.name, query: s.slice(1) };
  }
  const ll = parseLatLon(s);
  return { lat: ll[0], lon: ll[1], name: "" };
}
function parseLatLon(s) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(s));
  if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) throw new UsageError("not a \"lat,lon\" point: " + s);
  return [+m[1], +m[2]];
}
function splitList(s) { return String(s || "").split(";").map((x) => x.trim()).filter(Boolean); }
// all points from --points or --from/--via/--to
function pointsFromArgs(regionHint) {
  const reg = regionHint || null;
  let raw;
  if (ARGS.points) raw = splitList(ARGS.points);
  else {
    if (!ARGS.from || !ARGS.to) throw new UsageError("give --from P --to P (and optionally --via \"P;P\") or --points \"P;P;...\"");
    raw = [ARGS.from].concat(splitList(ARGS.via === true ? "" : ARGS.via), [ARGS.to]);
  }
  if (raw.length < 2) throw new UsageError("need at least two points");
  const pts = raw.map((x) => parsePoint(x, reg));
  if (ARGS.names) String(ARGS.names).split("|").forEach((n, i) => { if (pts[i] && n) pts[i].name = n; });
  return pts;
}
// The area(s) for these points, as the app picks them (RouteLink.areasForPoints): one area that
// holds them all, or two neighbouring areas whose road graphs are joined. Returns an array with
// .id ("miami" or "miami+fort-lauderdale") and .name.
function areaList(list) {
  const a = list.slice();
  a.id = list.map((x) => x.id).join("+");
  a.name = list.map((x) => x.name).join(" + ");
  return a;
}
function regionForPoints(pts) {
  if (ARGS.region) {
    const ids = String(ARGS.region).split("+").map((x) => regionById(x));
    if (ids.some((r) => !r)) throw new UsageError("unknown region " + ARGS.region);
    return areaList(ids);
  }
  const r = RL.areasForPoints(REGIONS, pts.map((p) => [p.lon, p.lat]), [], OVERVIEWS);
  if (r.areas.length) return areaList(r.areas.concat(r.overview || []));   // the main roads last
  const e = r.ends || [];
  if (e[0] && e[1]) throw new UsageError("the points are in " + e[0].id + " and " + e[1].id + ", which are not neighbouring areas (a route may use one area, two that overlap, or areas with the same \"overview\" in regions.json)");
  throw new UsageError("the points are not in a covered city (" + REGIONS.map((x) => x.id).join(", ") + ")");
}
function modeArg(m) {
  m = m || ARGS.mode || "quiet";
  if (RL.MODES.indexOf(m) < 0) throw new UsageError("unknown mode " + m + " (" + RL.MODES.join(", ") + ")");
  return m;
}

// ---------- routing and analysis ----------
function routeThrough(reg, pts, mode) {
  const R = router(Array.isArray(reg) ? reg : [reg]);
  if (Array.isArray(reg) && reg.some((x) => OVERVIEWS.indexOf(x) >= 0) && (mode === "bike" || mode === "walk")) throw new UsageError(mode + " routes work inside one area or two neighbouring areas only");
  const legs = [];
  try {
    for (let i = 0; i < pts.length - 1; i++) legs.push(R.route([pts[i].lon, pts[i].lat], [pts[i + 1].lon, pts[i + 1].lat], mode));
  } catch (e) {
    // two neighbours whose roads do not meet inside them: over the main roads, as the app does
    const ov = Array.isArray(reg) && reg.length === 2 && mode !== "bike" && mode !== "walk" && OVERVIEWS.find((o) => reg.every((a) => a.overview === o.id));
    if (!ov || !/No route found|outside the routing area/.test(e.message)) throw e;
    return routeThrough(areaList(reg.concat(ov)), pts, mode);
  }
  const names = pts.map((p) => p.name || "");
  const p = legs.length === 1 ? legs[0] : RL.joinLegs(legs, names.map((n, i) => (i && i < pts.length - 1 ? n : "")), { stops: true });
  if (names[names.length - 1]) p.instructions[p.instructions.length - 1].text = "Arrive at " + names[names.length - 1];
  p.analysis = R.describe(p.points.coordinates, mode, {}).analysis;
  return p;
}
function fmtKm(m) { return (m / 1000).toFixed(2) + " km"; }
function fmtMin(ms) { return (ms / 60000).toFixed(1) + " min"; }
function summary(p) {
  const a = p.analysis || {};
  const turns = (p.instructions || []).filter((i) => [0, 4, 5].indexOf(i.sign) < 0).length;
  return { km: +(p.distance / 1000).toFixed(3), min: +(p.time / 60000).toFixed(1), turns, quietPct: a.quietPct, majorPct: a.majorPct,
    matchedPct: a.matchedPct, gapMeters: a.gapMeters, wrongWayMeters: a.wrongWayMeters, notAllowedMeters: a.notAllowedMeters,
    roads: (a.roads || []).slice(0, 4).map((r) => r[0] + " " + (r[1] / 1000).toFixed(1) + "km").join(", ") };
}
function score(s, prefer) {
  switch (prefer) {
    case "fast": return s.min;
    case "short": return s.km;
    case "turns": return s.turns * 1000 + s.min;
    default: return s.min * (1 + (100 - (s.quietPct || 0)) / 100) + s.turns * 0.25; // quiet: time weighted by busy share, few turns
  }
}
function printSteps(p) {
  p.instructions.forEach((i, k) => console.log("  " + String(k + 1).padStart(2) + ". " + i.text + (i.distance > 0 ? "  (" + Math.round(i.distance) + " m)" : "")));
}
function table(rows, cols) {
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] == null ? "" : r[c]).length)));
  console.log(cols.map((c, i) => c.padEnd(w[i])).join("  "));
  console.log(w.map((x) => "-".repeat(x)).join("  "));
  rows.forEach((r) => console.log(cols.map((c, i) => String(r[c] == null ? "" : r[c]).padEnd(w[i])).join("  ")));
}

function routeObj(reg, pts, mode, p) {
  return { mode, region: Array.isArray(reg) ? reg[0].id : reg.id, coords: p.points.coordinates, title: ARGS.title || "", desc: ARGS.desc || "",
    waypoints: pts.map((x) => ({ lat: x.lat, lon: x.lon, name: x.name || "" })) };
}
function encodeOpts() {
  return { simplify: ARGS.simplify != null ? +ARGS.simplify : 1, precision: ARGS.precision ? +ARGS.precision : 5 };
}
function baseUrl() { return ARGS.base || RL.DEFAULT_BASE; }

// "1.xxx", "r=1.xxx", "via=..." or a whole URL -> something parseLink understands
function asLink(s) {
  s = String(s || "").trim();
  if (/^\d+\.[A-Za-z0-9_-]*$/.test(s)) return "#r=" + s;
  if (s.indexOf("#") < 0 && /^(r|via|place|q|route)=/.test(s)) return "#" + s;
  return s;
}

// ---------- check ----------
// Validates a link (any form). Returns {ok, kind, errors[], warnings[], info}.
async function checkLink(link) {
  const res = { ok: false, kind: null, errors: [], warnings: [], info: {} };
  const err = (m) => res.errors.push(m), warn = (m) => res.warnings.push(m);
  const s = String(link || "").trim();
  res.info.length = s.length;
  if (s.length > RL.LIMITS.warnLinkChars) warn("the link is " + s.length + " characters; some apps cut links longer than " + RL.LIMITS.warnLinkChars + " (try --simplify 3 or a via link)");
  let parsed;
  try { parsed = RL.parseLink(asLink(s)); }
  catch (e) { err(e.message); return res; }
  if (!parsed) { err("no route or place in this link (expected #r=, #via=, #place=, #q= or #route=)"); return res; }
  res.kind = parsed.kind;
  let coords, mode, reg, waypoints = [];
  if (parsed.kind === "route") {
    let r;
    try { r = await RL.decodeRoute(parsed.value); }
    catch (e) { err(e.message); return res; }
    r.warnings.forEach(warn);
    coords = r.coords; mode = r.mode; waypoints = r.waypoints;
    res.info.title = r.title; res.info.points = coords.length; res.info.region = r.region;
    if (r.region && !regionById(r.region)) err("unknown region \"" + r.region + "\"");
    // the area(s) the line runs through (two neighbouring areas for a trip into the next area)
    const ar = RL.areasForLine(REGIONS, coords, r.region ? [r.region] : [], OVERVIEWS, waypoints.map((w) => [w.lon, w.lat]));
    reg = ar.areas.length ? areaList(ar.areas.concat(ar.overview || [])) : (regionById(r.region) || regionAt(coords[0][0], coords[0][1]));
  } else if (parsed.kind === "via") {
    mode = parsed.mode;
    const pts = parsed.points.map((p, i) => ({ lat: p[0], lon: p[1], name: parsed.names[i] || "" }));
    pts.forEach((p, i) => { if (!regionAt(p.lon, p.lat)) err("via point " + (i + 1) + " (" + p.lat + "," + p.lon + ") is outside the covered cities"); });
    if (res.errors.length) return res;
    try { reg = regionForPoints(pts); } catch (e) { err(e.message); return res; }
    try { coords = routeThrough(reg, pts, mode).points.coordinates; }
    catch (e) { err("the app could not route through the points: " + e.message); return res; }
    res.info.title = parsed.title; res.info.points = pts.length;
    // each via point should be on the route (not snapped to a far road)
    const cum = RL.cumulative(coords);
    pts.forEach((p, i) => {
      const nr = RL.nearestOnLine(coords, p.lon, p.lat, { cum });
      if (nr.d > 60) warn("via point " + (i + 1) + " is " + Math.round(nr.d) + " m from the nearest road the " + mode + " route can use; move it onto the street you mean");
    });
  } else if (parsed.kind === "place") {
    reg = regionAt(parsed.lon, parsed.lat);
    if (!reg) warn("the place is outside the covered cities (the map works, directions do not)");
    res.info.place = parsed;
    res.ok = !res.errors.length;
    return res;
  } else if (parsed.kind === "q") {
    reg = parsed.region ? regionById(parsed.region) : null;
    if (parsed.region && !reg) err("unknown region " + parsed.region);
    if (reg && fs.existsSync(fileOf(reg.id, "search"))) {
      const r = searcher(reg.id).search(parsed.q, { lon: reg.center[0], lat: reg.center[1] });
      if (!r.items.length) err("\"" + parsed.q + "\" is not found in the " + reg.id + " search data");
      else res.info.found = r.items[0].name + " (" + r.items[0].lat.toFixed(5) + "," + r.items[0].lon.toFixed(5) + ")";
    } else warn("no region given (add &region=ID) or no search file: not searched");
    res.ok = !res.errors.length;
    return res;
  } else if (parsed.kind === "legacy") {
    const parts = parsed.value.split(";");
    try { parts.slice(0, 2).forEach((x) => parseLatLon(x)); } catch (e) { err(e.message); }
    res.ok = !res.errors.length;
    return res;
  }
  if (!reg) { err("the route is not in a covered city (" + REGIONS.map((x) => x.id).join(", ") + ")"); return res; }
  res.info.region = reg.id;
  res.info.mode = mode;
  const areas = Array.isArray(reg) ? reg : [reg];
  let outside = 0;
  coords.forEach((c) => { if (!areas.some((x) => inRegion(x, c[0], c[1]))) outside++; });
  if (outside) err(outside + " of " + coords.length + " points are outside " + areas.map((x) => x.name).join(" + ") +
    " (turn list and navigation work inside one city or area, or two neighbouring areas)");
  res.info.areas = areas.map((x) => x.id);
  const d = router(areas).describe(coords, mode, { waypoints });
  const a = d.analysis;
  res.info.distanceKm = +(d.distance / 1000).toFixed(3);
  res.info.timeMin = +(d.time / 60000).toFixed(1);
  res.info.turns = a.turns;
  res.info.matchedPct = a.matchedPct; res.info.quietPct = a.quietPct; res.info.majorPct = a.majorPct; res.info.roads = a.roads;
  res.info.classes = a.classes;
  const bigGaps = a.gaps.filter((g) => g.length >= 60);
  if (bigGaps.length) err(bigGaps.length + " part(s) of the route are off the road network: " +
    bigGaps.slice(0, 5).map((g) => g.length + " m at " + g.lat + "," + g.lon + " (" + g.from + "-" + g.to + " m along)").join("; "));
  else if (a.gapMeters > 0) warn(a.gapMeters + " m in short pieces not on a mapped road (" + a.gaps.length + " piece(s); fine for squares, crossings and plazas)");
  if (a.matchedPct < 90) err("only " + a.matchedPct + "% of the route is on roads the router knows");
  if (mode === "quiet" || mode === "fastest" || mode === "bike") {
    if (a.wrongWayMeters >= 30) err("goes the wrong way on one-way streets for " + (mode === "bike" ? "bikes" : "cars") + ": " + a.wrongWayMeters + " m at " +
      a.wrongWay.slice(0, 5).map((x) => (x.road || "?") + " " + x.lat + "," + x.lon).join("; "));
    else if (a.wrongWayMeters > 0) warn(a.wrongWayMeters + " m possibly against a one-way (often a snapping artefact at a junction)");
  }
  if (a.notAllowedMeters >= 30) err("uses roads a " + mode + " route may not use for " + a.notAllowedMeters + " m: " +
    a.notAllowed.slice(0, 5).map((x) => (x.road || x.cls) + " (" + x.cls + ") " + x.lat + "," + x.lon).join("; "));
  if (a.uturns) warn(a.uturns + " U-turn(s) in the turn list");
  if (d.distance < 50) warn("the route is very short (" + Math.round(d.distance) + " m)");
  res.ok = res.errors.length === 0;
  return res;
}

// ---------- GPX ----------
function xml(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c])); }
function toGpx(r) {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="GPS Maps route-cli" xmlns="http://www.topografix.com/GPX/1/1">',
    "  <metadata><name>" + xml(r.title || "Route") + "</name>" + (r.desc ? "<desc>" + xml(r.desc) + "</desc>" : "") + "</metadata>"];
  (r.waypoints || []).forEach((w) => lines.push('  <wpt lat="' + w.lat + '" lon="' + w.lon + '"><name>' + xml(w.name || "") + "</name></wpt>"));
  lines.push("  <trk><name>" + xml(r.title || "Route") + "</name><type>" + xml(r.mode || "") + "</type><trkseg>");
  r.coords.forEach((c) => lines.push('    <trkpt lat="' + c[1].toFixed(6) + '" lon="' + c[0].toFixed(6) + '"/>'));
  lines.push("  </trkseg></trk>", "</gpx>");
  return lines.join("\n") + "\n";
}
function fromGpx(text) {
  const pts = [];
  const re = /<(trkpt|rtept)\b([^>]*)>/g;
  let m;
  while ((m = re.exec(text))) {
    const lat = /\blat\s*=\s*["']([-\d.]+)["']/.exec(m[2]), lon = /\blon\s*=\s*["']([-\d.]+)["']/.exec(m[2]);
    if (lat && lon) pts.push([+lon[1], +lat[1]]);
  }
  const name = /<name>([^<]*)<\/name>/.exec(text);
  return { coords: pts, title: name ? name[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : "" };
}

// a link, or a route described by the options, as {route, path}
async function resolveRoute(arg) {
  if (arg) {
    const s = String(arg).trim();
    const parsed = RL.parseLink(asLink(s));
    if (parsed && parsed.kind === "route") {
      const r = await RL.decodeRoute(parsed.value);
      return { route: r };
    }
    if (parsed && parsed.kind === "via") {
      const pts = parsed.points.map((p, i) => ({ lat: p[0], lon: p[1], name: parsed.names[i] || "" }));
      const reg = regionForPoints(pts);
      const p = routeThrough(reg, pts, parsed.mode);
      return { route: { mode: parsed.mode, region: reg.id, coords: p.points.coordinates, title: parsed.title, desc: parsed.desc, waypoints: pts }, path: p };
    }
    throw new UsageError("not a route link: " + s.slice(0, 80));
  }
  const pts = pointsFromArgs();
  const reg = regionForPoints(pts);
  const mode = modeArg();
  const p = routeThrough(reg, pts, mode);
  return { route: routeObj(reg, pts, mode, p), path: p };
}

// ---------- commands ----------
const COMMANDS = {
  help() { console.log(HELP); },

  regions() {
    const rows = REGIONS.map((r) => ({ id: r.id, name: r.name, bbox: r.bbox.join(","),
      graph: fs.existsSync(fileOf(r.id, "graph")) ? "yes" : "missing", search: fs.existsSync(fileOf(r.id, "search")) ? "yes" : "missing" }));
    if (ARGS.json) console.log(JSON.stringify(rows, null, 2)); else table(rows, ["id", "name", "bbox", "graph", "search"]);
  },

  search() {
    const q = ARGS._.slice(1).join(" ");
    if (!q) throw new UsageError("search <words> --region ID");
    const reg = ARGS.region ? regionById(ARGS.region) : (ARGS.near ? regionAt(parseLatLon(ARGS.near)[1], parseLatLon(ARGS.near)[0]) : null);
    if (!reg) throw new UsageError("give --region ID (" + REGIONS.map((r) => r.id).join(", ") + ") or --near lat,lon");
    const near = ARGS.near ? parseLatLon(ARGS.near) : [reg.center[1], reg.center[0]];
    const r = searcher(reg.id).search(q, { lat: near[0], lon: near[1] });
    const items = r.items.slice(0, +(ARGS.limit || 8)).map((it) => ({ name: it.name, sub: it.sub, lat: +it.lat.toFixed(6), lon: +it.lon.toFixed(6), dist_m: Math.round(it.dist) }));
    if (ARGS.json) { console.log(JSON.stringify({ query: q, region: reg.id, addressLike: r.addressLike, items }, null, 2)); return; }
    if (!items.length) { console.log("nothing found for \"" + q + "\" in " + reg.id); process.exitCode = 1; return; }
    items.forEach((it, i) => console.log((i + 1) + ". " + it.name + (it.sub ? " - " + it.sub : "") + "  " + it.lat + "," + it.lon + "  (" + (it.dist_m / 1000).toFixed(1) + " km away)"));
  },

  route() {
    const pts = pointsFromArgs();
    const reg = regionForPoints(pts);
    const mode = modeArg();
    const p = routeThrough(reg, pts, mode);
    const s = summary(p);
    if (ARGS.json) {
      console.log(JSON.stringify({ region: reg.id, mode, points: pts, summary: s, analysis: p.analysis, instructions: p.instructions,
        coordinates: ARGS.coords ? p.points.coordinates : undefined }, null, 2));
      return;
    }
    console.log(mode + " route in " + reg.id + ": " + fmtKm(p.distance) + ", " + fmtMin(p.time) + ", " + s.turns + " turns, " +
      s.quietPct + "% quiet streets, " + s.majorPct + "% big roads");
    console.log("roads: " + s.roads);
    if (ARGS.steps) printSteps(p);
  },

  alternatives() {
    const pts = pointsFromArgs();
    const reg = regionForPoints(pts);
    const modes = String(ARGS.modes || ARGS.mode || "quiet,fastest,bike,walk").split(",").map((m) => modeArg(m.trim()));
    const spreads = String(ARGS.spread || "0.15,0.3").split(",").map(Number).filter((x) => x > 0);
    const A = pts[0], B = pts[pts.length - 1];
    const L = RL.distM(A.lon, A.lat, B.lon, B.lat), brg = RL.bearing(A.lon, A.lat, B.lon, B.lat);
    const mid = { lon: (A.lon + B.lon) / 2, lat: (A.lat + B.lat) / 2 };
    const off = (p, b, m) => ({ lon: p.lon + m * Math.sin(b * Math.PI / 180) / (111320 * Math.cos(p.lat * Math.PI / 180)), lat: p.lat + m * Math.cos(b * Math.PI / 180) / 110574 });
    const variants = [{ label: "direct", pts }];
    spreads.forEach((k) => [-1, 1].forEach((side) => {
      const v = off(mid, brg + 90 * side, k * L);
      v.lat = +v.lat.toFixed(5); v.lon = +v.lon.toFixed(5); v.name = "";
      variants.push({ label: (side < 0 ? "left " : "right ") + Math.round(k * 100) + "%", pts: pts.slice(0, -1).concat([v], [B]) });
    }));
    const rows = [], seen = [];
    modes.forEach((mode) => variants.forEach((v) => {
      let p;
      try { p = routeThrough(reg, v.pts, mode); } catch (e) { return; }
      const s = summary(p);
      // drop near-duplicates (same mode, length within 1%, same start of the line)
      const sig = mode + ":" + Math.round(s.km * 100);
      if (seen.indexOf(sig) >= 0) return;
      seen.push(sig);
      rows.push(Object.assign({ mode, variant: v.label, via: v.pts.slice(1, -1).map((x) => x.lat + "," + x.lon).join(";"), path: p, ptsUsed: v.pts }, s));
    }));
    const prefer = ARGS.prefer || "quiet";
    rows.forEach((r) => { r.score = +score(r, prefer).toFixed(2); });
    rows.sort((a, b) => a.score - b.score);
    const top = rows.slice(0, +(ARGS.top || 12));
    const links = ARGS.links ? Promise.all(top.map((r) => RL.buildRouteUrl(baseUrl(), routeObj(reg, r.ptsUsed, r.mode, r.path), encodeOpts()))) : Promise.resolve([]);
    return links.then((ls) => {
      if (ARGS.json) {
        console.log(JSON.stringify(top.map((r, i) => ({ rank: i + 1, mode: r.mode, variant: r.variant, via: r.via, score: r.score, km: r.km, min: r.min, turns: r.turns,
          quietPct: r.quietPct, majorPct: r.majorPct, roads: r.roads, link: ls[i] })), null, 2));
        return;
      }
      console.log("alternatives " + reg.id + " (" + Math.round(L) + " m straight line), ranked by " + prefer + " (lower score = better):");
      table(top.map((r, i) => ({ "#": i + 1, mode: r.mode, variant: r.variant, km: r.km, min: r.min, turns: r.turns, "quiet%": r.quietPct, "big%": r.majorPct, score: r.score, via: r.via })),
        ["#", "mode", "variant", "km", "min", "turns", "quiet%", "big%", "score", "via"]);
      if (ls.length) ls.forEach((u, i) => console.log("#" + (i + 1) + " " + u));
    });
  },

  async compare() {
    const items = ARGS._.slice(1);
    if (!items.length) throw new UsageError("compare <link|mode:P;P;...> ...");
    const rows = [];
    for (const it of items) {
      const m = /^(quiet|fastest|bike|walk):(.+)$/.exec(it);
      let path, mode, label;
      if (m) {
        const pts = splitList(m[2]).map((x) => parsePoint(x));
        const reg = regionForPoints(pts);
        mode = m[1]; path = routeThrough(reg, pts, mode); label = it.slice(0, 40);
      } else {
        const r = await resolveRoute(it);
        mode = r.route.mode;
        const ar = RL.areasForLine(REGIONS, r.route.coords, r.route.region ? [r.route.region] : [], OVERVIEWS, (r.route.waypoints || []).map((w) => [w.lon, w.lat]));
        const reg = ar.areas.length ? ar.areas : (regionById(r.route.region) ? [regionById(r.route.region)] : null);
        if (!reg) throw new UsageError("not in a covered city: " + it.slice(0, 60));
        path = r.path || router(reg).describe(r.route.coords, mode, { waypoints: r.route.waypoints });
        if (!path.analysis) path.analysis = router(reg).describe(path.points.coordinates, mode, {}).analysis;
        label = (r.route.title || it).slice(0, 40);
      }
      rows.push(Object.assign({ route: label, mode }, summary(path)));
    }
    if (ARGS.json) { console.log(JSON.stringify(rows, null, 2)); return; }
    table(rows, ["route", "mode", "km", "min", "turns", "quietPct", "majorPct", "matchedPct", "gapMeters", "wrongWayMeters", "roads"]);
  },

  async check() {
    const link = ARGS._.slice(1).join(" ");
    if (!link) throw new UsageError("check <link>");
    const res = await checkLink(link);
    if (ARGS.json) console.log(JSON.stringify(res, null, 2));
    else {
      console.log((res.ok ? "OK" : "FAILED") + " " + (res.kind || "") + " link" + (res.info.title ? " \"" + res.info.title + "\"" : "") +
        (res.info.distanceKm != null ? ": " + res.info.distanceKm + " km, " + res.info.timeMin + " min, " + res.info.turns + " turns, " +
          res.info.quietPct + "% quiet, " + res.info.matchedPct + "% on known roads (" + res.info.mode + ", " + res.info.region + ")" : ""));
      if (res.info.roads) console.log("  roads: " + res.info.roads.slice(0, 5).map((r) => r[0] + " " + (r[1] / 1000).toFixed(1) + "km").join(", "));
      if (res.info.found) console.log("  found: " + res.info.found);
      res.errors.forEach((e) => console.log("  ERROR " + e));
      res.warnings.forEach((w) => console.log("  warning " + w));
      console.log("  link length: " + res.info.length + " characters");
    }
    if (!res.ok) process.exitCode = 1;
  },

  async link() {
    let route;
    if (ARGS.gpx) {
      const g = fromGpx(fs.readFileSync(ARGS.gpx, "utf8"));
      if (g.coords.length < 2) throw new UsageError("no track or route points in " + ARGS.gpx);
      const reg = ARGS.region ? regionById(ARGS.region) : regionAt(g.coords[0][0], g.coords[0][1]);
      route = { mode: modeArg(), region: reg ? reg.id : null, coords: g.coords, title: ARGS.title || g.title, desc: ARGS.desc || "", waypoints: [] };
    } else {
      const pts = pointsFromArgs();
      const reg = regionForPoints(pts);
      const mode = modeArg();
      if (ARGS.form === "via") {
        const url = RL.buildViaUrl(baseUrl(), { points: pts.map((p) => [p.lat, p.lon]), mode, title: ARGS.title, desc: ARGS.desc, names: pts.map((p) => p.name || "") });
        console.log(url);
        return;
      }
      const p = routeThrough(reg, pts, mode);
      route = routeObj(reg, pts, mode, p);
    }
    const url = await RL.buildRouteUrl(baseUrl(), route, encodeOpts());
    if (ARGS.json) console.log(JSON.stringify({ url, length: url.length, points: route.coords.length }));
    else console.log(url);
  },

  async gpx() {
    const r = await resolveRoute(ARGS._[1]);
    const out = toGpx(r.route);
    if (ARGS.out) { fs.writeFileSync(ARGS.out, out); console.log("wrote " + ARGS.out + " (" + r.route.coords.length + " points)"); }
    else process.stdout.write(out);
  },

  async decode() {
    const s = ARGS._.slice(1).join(" ");
    const parsed = RL.parseLink(asLink(s));
    if (!parsed) throw new UsageError("no link to decode");
    if (parsed.kind === "route") {
      const r = await RL.decodeRoute(parsed.value);
      const out = Object.assign({ kind: "route" }, r);
      if (!ARGS.coords) out.coords = r.coords.length + " points (add --coords to print them)";
      console.log(JSON.stringify(out, null, 2));
    } else console.log(JSON.stringify(parsed, null, 2));
  }
};
COMMANDS.alt = COMMANDS.alternatives;

async function main(argv) {
  ARGS = parseArgs(argv);
  const cmd = ARGS._[0] || "help";
  const f = COMMANDS[cmd];
  if (!f || ARGS.help) { console.log(HELP); if (!f && cmd !== "help") process.exitCode = 2; return; }
  try {
    await f();
  } catch (e) {
    if (e instanceof UsageError) die(e.message, 2);
    if (e && e.friendly) die(e.message, 1);
    if (e && /outside the routing area|No route found/.test(e.message)) die(e.message, 1);
    throw e;
  }
}

if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(e && e.stack || e); process.exit(3); });
module.exports = { main, checkLink, toGpx, fromGpx, routeThrough, regionAt, regionById };
