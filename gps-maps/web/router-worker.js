/* In-browser router for GPS Maps.
 * Loads the compact road graph built by graph/build_graph.py (format documented there)
 * and runs an edge-based A* (so turns can be penalised) for three profiles:
 *   quiet   - car, avoids big roads (motorway/trunk/primary/secondary), prefers
 *             residential/tertiary, heavy turn penalty => quiet & straight routes
 *   fastest - car, shortest travel time
 *   bike    - bicycle, prefers cycleways and residential streets
 *   walk    - on foot, 5 km/h, any street or path except motorways/trunks, one-ways in both
 *             directions (the graph has bike-usable paths, not every footway)
 * describe(coords, mode) turns any line (e.g. the route of a route link) into a path with a turn
 * list, times and an analysis (road classes, gaps off the road network, wrong-way one-ways).
 * Runs in a Web Worker (messages below) or, if workers are unavailable, on the main
 * thread through self.GPSRouter. Plain ES2017 so it also runs in old Android WebViews.
 *
 * Worker messages in:  {type:"load", buffer}            -> {type:"loaded", stats}
 *                      {type:"merge", id, buffer}     -> {type:"merge", id, ok, stats|error}
 *                                                    (joins another area's graph, see merge();
 *                                                    overview: true = the main roads between areas)
 *                      {type:"route", id, from, to, mode} -> {type:"route", id, ok, path|error}
 *                      {type:"describe", id, coords, mode, opts} -> {type:"describe", id, ok, path|error}
 */
(function (root) {
  "use strict";

  var CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
    "residential", "living_street", "service", "cycleway", "path", "track"];

  // Cost multipliers on travel time per road class (index = class id).
  var PROFILES = {
    quiet: {
      vehicle: "car",
      factor: [6, 4.5, 2.6, 1.7, 1.1, 1.0, 1.0, 1.0, 1.6, 1, 1, 1],
      fastRoadFactor: 1.5,                     // extra x for edges with speed >= 70 km/h
      turn: { slight: 4, right: 25, left: 40, sharp: 50, uturn: 180 },
      signal: 8
    },
    fastest: {
      vehicle: "car",
      factor: [1, 1, 1, 1, 1, 1, 1.05, 1.2, 1.3, 1, 1, 1],
      fastRoadFactor: 1,
      turn: { slight: 1, right: 4, left: 9, sharp: 12, uturn: 60 },
      signal: 12
    },
    bike: {
      vehicle: "bike",
      speed: 16,
      factor: [99, 99, 2.5, 1.8, 1.2, 1.0, 1.0, 1.0, 1.2, 0.75, 0.85, 1.3],
      fastRoadFactor: 1.3,
      turn: { slight: 1, right: 5, left: 10, sharp: 12, uturn: 30 },
      signal: 15
    },
    walk: {
      vehicle: "walk",
      speed: 5,
      factor: [99, 99, 1.3, 1.15, 1.05, 1.0, 1.0, 1.0, 1.1, 1.25, 0.9, 1.1],   // bike paths: only if better
      banned: [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // motorway, trunk (and their ramps)
      fastRoadFactor: 1.2,
      turn: { slight: 0, right: 2, left: 3, sharp: 8, uturn: 60 },
      signal: 10
    }
  };

  var G = null;          // loaded graph
  var modeCache = {};    // per-profile precomputed edge costs

  function decompress(buf) {
    var u8 = new Uint8Array(buf);
    if (u8[0] === 0x1f && u8[1] === 0x8b) {
      if (!root.fflate) throw new Error("gzip decoder missing");
      u8 = root.fflate.gunzipSync(u8);
    }
    return u8;
  }

  // Reads a graph file into its arrays (no indexes yet).
  function parse(buffer) {
    var u8 = decompress(buffer);
    // copy into a fresh, aligned buffer
    var buf = u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer;
    var dv = new DataView(buf);
    var magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
    if (magic !== "GMG1") throw new Error("not a GPS Maps graph");
    var nV = dv.getUint32(8, true), nE = dv.getUint32(12, true), nS = dv.getUint32(16, true), nB = dv.getUint32(20, true);
    var bbox = [dv.getInt32(24, true) / 1e6, dv.getInt32(28, true) / 1e6, dv.getInt32(32, true) / 1e6, dv.getInt32(36, true) / 1e6];
    var off = 40;
    function take(Type, n) { var a = new Type(buf, off, n); off += n * Type.BYTES_PER_ELEMENT; return a; }
    var g = {
      nV: nV, nE: nE, nS: nS, bbox: bbox,
      vLat: take(Int32Array, nV), vLon: take(Int32Array, nV),
      eA: take(Uint32Array, nE), eB: take(Uint32Array, nE),
      eLen: take(Float32Array, nE), eName: take(Uint32Array, nE),
      eShape: take(Uint32Array, nE + 1),
      sLat: take(Int32Array, nS), sLon: take(Int32Array, nS),
      eCls: take(Uint8Array, nE), eFlags: take(Uint8Array, nE), eSpeed: take(Uint8Array, nE),
      vFlags: take(Uint8Array, nV)
    };
    var namesBytes = new Uint8Array(buf, off, nB);
    g.names = utf8(namesBytes).split("\n");
    return g;
  }

  function load(buffer) {
    var t0 = Date.now();
    var g = parse(buffer);
    g.boxes = [g.bbox];
    g.ovStart = Infinity;
    finish(g);
    G = g;
    modeCache = {};
    eBox = null;
    return { vertices: g.nV, edges: g.nE, names: g.names.length, bbox: g.bbox, ms: Date.now() - t0 };
  }

  // Joins the road graph of a neighbouring area (overlapping box) to the loaded one, so one route
  // can run across both. Both graphs are built from the same OpenStreetMap data and keep every
  // junction as a vertex at the node's exact position, so in the overlap the same junction has the
  // same coordinates (1e-6 degrees) in both: those vertices become one. A position held by two
  // vertices in either graph (two nodes on top of each other, e.g. a bridge over a road) is left
  // unjoined, so bridges never connect to the road below. A road piece that is in both graphs
  // (same two junctions, same length) is kept once.
  // overview = true: the buffer is a main-roads graph of a large region ("overviews" in regions.json:
  // motorways, trunk and primary roads), joined last, so a trip between areas that do not touch
  // runs over it. Its builder splits every road where it leaves an area's box, exactly where that
  // area's own graph ends, so the roads continue there; its pieces inside the loaded areas are
  // dropped (those areas have all the roads). Areas joined before it may be far apart.
  function merge(buffer, overview) {
    if (!G) throw new Error("routing data not loaded");
    if (G.ovStart < Infinity) throw new Error("no area can be joined after the main roads");
    var t0 = Date.now();
    var a = G, b = parse(buffer);
    var boxes = a.boxes.map(function (x) { return x.map(function (y) { return Math.round(y * 1e6); }); });
    // the whole piece lies in one loaded area
    function covered(e) {
      return boxes.some(function (x) {
        var all = true;
        forEachPoint(b, e, function (lat, lon) { if (lon < x[0] || lon > x[2] || lat < x[1] || lat > x[3]) all = false; });
        return all;
      });
    }
    var ib = [Math.max(a.bbox[0], b.bbox[0]) - 0.002, Math.max(a.bbox[1], b.bbox[1]) - 0.002,
      Math.min(a.bbox[2], b.bbox[2]) + 0.002, Math.min(a.bbox[3], b.bbox[3]) + 0.002];
    var x0 = Math.round(ib[0] * 1e6), y0 = Math.round(ib[1] * 1e6), x1 = Math.round(ib[2] * 1e6), y1 = Math.round(ib[3] * 1e6);
    function inside(lat, lon) { return lon >= x0 && lon <= x1 && lat >= y0 && lat <= y1; }
    var v, e, key;
    // vertices of each graph in the overlap, by position (-1 = two vertices there)
    var atA = new Map(), atB = new Map();
    for (v = 0; v < a.nV; v++) if (inside(a.vLat[v], a.vLon[v])) { key = a.vLat[v] + "," + a.vLon[v]; atA.set(key, atA.has(key) ? -1 : v); }
    for (v = 0; v < b.nV; v++) if (inside(b.vLat[v], b.vLon[v])) { key = b.vLat[v] + "," + b.vLon[v]; atB.set(key, atB.has(key) ? -1 : v); }
    var remap = new Int32Array(b.nV), nV = a.nV, joined = 0;
    var target = new Uint8Array(a.nV);
    for (v = 0; v < b.nV; v++) {
      var m = -1;
      if (inside(b.vLat[v], b.vLon[v])) {
        key = b.vLat[v] + "," + b.vLon[v];
        var va = atA.get(key);
        if (va != null && va >= 0 && atB.get(key) === v) m = va;
      }
      if (m >= 0) { remap[v] = m; target[m] = 1; joined++; } else remap[v] = -1;
    }
    // Positions with several vertices (a bridge node right above a street junction): a vertex of b
    // there is joined to the vertex of a there whose neighbours are its neighbours (already joined),
    // never by position alone.
    var ambA = new Map(), ambB = new Map();
    atA.forEach(function (x, k) { if (x === -1) ambA.set(k, []); });
    atB.forEach(function (x, k) { if (x === -1 && ambA.has(k)) ambB.set(k, []); });
    if (ambB.size) {
      var nbA = new Map(), nbB = new Map();
      var addNb = function (M, x, y) { var l = M.get(x); if (l) l.push(y); else M.set(x, [y]); };
      for (v = 0; v < a.nV; v++) if (inside(a.vLat[v], a.vLon[v])) { key = a.vLat[v] + "," + a.vLon[v]; if (ambB.has(key)) ambA.get(key).push(v); }
      for (v = 0; v < b.nV; v++) if (inside(b.vLat[v], b.vLon[v])) { key = b.vLat[v] + "," + b.vLon[v]; if (ambB.has(key)) ambB.get(key).push(v); }
      var isAmbA = new Set(), isAmbB = new Set();
      ambA.forEach(function (l) { l.forEach(function (x) { isAmbA.add(x); }); });
      ambB.forEach(function (l) { l.forEach(function (x) { isAmbB.add(x); }); });
      for (e = 0; e < a.nE; e++) {
        if (isAmbA.has(a.eA[e])) addNb(nbA, a.eA[e], a.eB[e]);
        if (isAmbA.has(a.eB[e])) addNb(nbA, a.eB[e], a.eA[e]);
      }
      for (e = 0; e < b.nE; e++) {
        if (isAmbB.has(b.eA[e])) addNb(nbB, b.eA[e], b.eB[e]);
        if (isAmbB.has(b.eB[e])) addNb(nbB, b.eB[e], b.eA[e]);
      }
      ambB.forEach(function (bl, k) {
        var al = ambA.get(k), used = {};
        bl.forEach(function (vb) {
          var mine = (nbB.get(vb) || []).map(function (x) { return remap[x]; }).filter(function (x) { return x >= 0; });
          var best = -1, bestN = 0, tie = false;
          al.forEach(function (va) {
            if (used[va]) return;
            var theirs = nbA.get(va) || [], n = 0;
            mine.forEach(function (x) { if (theirs.indexOf(x) >= 0) n++; });
            if (n > bestN) { bestN = n; best = va; tie = false; } else if (n && n === bestN) tie = true;
          });
          if (best >= 0 && !tie) { used[best] = 1; remap[vb] = best; target[best] = 1; joined++; }
        });
        // the same number of vertices there in both graphs and one left on each side: the same node
        var la = al.filter(function (va) { return !used[va]; }), lb = bl.filter(function (vb) { return remap[vb] < 0; });
        if (al.length === bl.length && la.length === 1 && lb.length === 1) { remap[lb[0]] = la[0]; target[la[0]] = 1; joined++; }
      });
    }
    for (v = 0; v < b.nV; v++) if (remap[v] < 0) remap[v] = nV++;
    // road pieces of a between joined vertices, to drop b's copy of them
    var K = 67108864, pairs = new Map();
    for (e = 0; e < a.nE; e++) {
      var p = a.eA[e], q = a.eB[e];
      if (!target[p] || !target[q]) continue;
      key = Math.min(p, q) * K + Math.max(p, q);
      var l = pairs.get(key);
      if (l) l.push(e); else pairs.set(key, [e]);
    }
    var keep = new Uint8Array(b.nE), nKeep = 0, nShapeB = 0, dup = 0;
    for (e = 0; e < b.nE; e++) {
      var ra = remap[b.eA[e]], rb = remap[b.eB[e]], drop = false;
      if (ra < a.nV && rb < a.nV) {
        var list = pairs.get(Math.min(ra, rb) * K + Math.max(ra, rb));
        if (list) for (var k = 0; k < list.length && !drop; k++) {
          if (Math.abs(a.eLen[list[k]] - b.eLen[e]) <= Math.max(1, 0.02 * b.eLen[e])) drop = true;
        }
      }
      if (overview && !drop && (ra < a.nV || rb < a.nV) && covered(e)) drop = true;
      if (drop) { dup++; continue; }
      keep[e] = 1; nKeep++; nShapeB += b.eShape[e + 1] - b.eShape[e];
    }
    // names of b -> names of the joined graph
    var names = a.names.slice(), nameIdx = new Map();
    names.forEach(function (n, i) { if (!nameIdx.has(n)) nameIdx.set(n, i); });
    var bName = new Uint32Array(b.names.length);
    b.names.forEach(function (n, i) {
      var j = nameIdx.get(n);
      if (j == null) { j = names.length; names.push(n); nameIdx.set(n, j); }
      bName[i] = j;
    });
    var nE = a.nE + nKeep, nS = a.nS + nShapeB;
    var g = {
      nV: nV, nE: nE, nS: nS,
      bbox: [Math.min(a.bbox[0], b.bbox[0]), Math.min(a.bbox[1], b.bbox[1]), Math.max(a.bbox[2], b.bbox[2]), Math.max(a.bbox[3], b.bbox[3])],
      vLat: new Int32Array(nV), vLon: new Int32Array(nV), vFlags: new Uint8Array(nV),
      eA: new Uint32Array(nE), eB: new Uint32Array(nE), eLen: new Float32Array(nE), eName: new Uint32Array(nE),
      eShape: new Uint32Array(nE + 1), sLat: new Int32Array(nS), sLon: new Int32Array(nS),
      eCls: new Uint8Array(nE), eFlags: new Uint8Array(nE), eSpeed: new Uint8Array(nE), names: names,
      boxes: overview ? a.boxes : a.boxes.concat([b.bbox]), ovStart: overview ? a.nE : Infinity
    };
    g.vLat.set(a.vLat); g.vLon.set(a.vLon); g.vFlags.set(a.vFlags);
    for (v = 0; v < b.nV; v++) {
      var r = remap[v];
      if (r >= a.nV) { g.vLat[r] = b.vLat[v]; g.vLon[r] = b.vLon[v]; g.vFlags[r] = b.vFlags[v]; }
      else g.vFlags[r] |= b.vFlags[v];
    }
    g.eA.set(a.eA); g.eB.set(a.eB); g.eLen.set(a.eLen); g.eName.set(a.eName);
    g.eCls.set(a.eCls); g.eFlags.set(a.eFlags); g.eSpeed.set(a.eSpeed);
    g.eShape.set(a.eShape.subarray(0, a.nE + 1)); g.sLat.set(a.sLat); g.sLon.set(a.sLon);
    var o = a.nE, so = a.nS;
    for (e = 0; e < b.nE; e++) {
      if (!keep[e]) continue;
      g.eA[o] = remap[b.eA[e]]; g.eB[o] = remap[b.eB[e]]; g.eLen[o] = b.eLen[e]; g.eName[o] = bName[b.eName[e]];
      g.eCls[o] = b.eCls[e]; g.eFlags[o] = b.eFlags[e]; g.eSpeed[o] = b.eSpeed[e];
      g.eShape[o] = so;
      for (var s = b.eShape[e]; s < b.eShape[e + 1]; s++) { g.sLat[so] = b.sLat[s]; g.sLon[so] = b.sLon[s]; so++; }
      o++;
    }
    g.eShape[nE] = so;
    finish(g);
    G = g;
    modeCache = {};
    eBox = null;
    return { vertices: nV, edges: nE, joined: joined, duplicates: dup, bbox: g.bbox, ms: Date.now() - t0 };
  }

  // adjacency, degrees, bearings and the snapping grid
  function finish(g) {
    var nV = g.nV, nE = g.nE;
    // Adjacency (CSR): outgoing directed edges per vertex. state s = e*2 + d,
    // d=0 means a->b, d=1 means b->a. Both directions of every edge (walking may use a
    // one-way street both ways); each mode filters with its own ok[] table.
    var deg = new Uint32Array(nV + 1);
    var e, f;
    for (e = 0; e < nE; e++) {
      f = g.eFlags[e];
      if (f & 47) { deg[g.eA[e]]++; deg[g.eB[e]]++; }
    }
    var start = new Uint32Array(nV + 1);
    for (var v = 0; v < nV; v++) start[v + 1] = start[v] + deg[v];
    var fill = start.slice(0, nV);
    var adj = new Uint32Array(start[nV]);
    var udeg = new Uint16Array(nV);      // undirected degree of car/bike roads (turn costs at real junctions)
    var wdeg = new Uint16Array(nV);      // the same with walk-only paths (walk mode)
    for (e = 0; e < nE; e++) {
      f = g.eFlags[e];
      if (f & 47) { adj[fill[g.eA[e]]++] = e * 2; adj[fill[g.eB[e]]++] = e * 2 + 1; }
      if (f & 15) { udeg[g.eA[e]]++; udeg[g.eB[e]]++; }
      wdeg[g.eA[e]]++; wdeg[g.eB[e]]++;
    }
    g.adjStart = start; g.adj = adj; g.udeg = udeg; g.wdeg = wdeg;

    // Bearings at both ends: bearA = leaving A towards B, bearB = leaving B towards A.
    g.bearA = new Float32Array(nE); g.bearB = new Float32Array(nE);
    for (e = 0; e < nE; e++) {
      var s0 = g.eShape[e], s1 = g.eShape[e + 1];
      var aLat = g.vLat[g.eA[e]], aLon = g.vLon[g.eA[e]], bLat = g.vLat[g.eB[e]], bLon = g.vLon[g.eB[e]];
      var nLat = s1 > s0 ? g.sLat[s0] : bLat, nLon = s1 > s0 ? g.sLon[s0] : bLon;
      var pLat = s1 > s0 ? g.sLat[s1 - 1] : aLat, pLon = s1 > s0 ? g.sLon[s1 - 1] : aLon;
      g.bearA[e] = bearing(aLat, aLon, nLat, nLon);
      g.bearB[e] = bearing(bLat, bLon, pLat, pLon);
    }
    buildGrid(g);
  }

  function utf8(bytes) {
    if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8").decode(bytes);
    var s = "";
    for (var i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return decodeURIComponent(escape(s));
  }

  var K = Math.PI / 180e6;
  function bearing(lat1, lon1, lat2, lon2) {
    var x = (lon2 - lon1) * Math.cos((lat1 + lat2) * 0.5 * K);
    var y = lat2 - lat1;
    var b = Math.atan2(x, y) * 180 / Math.PI;
    return b < 0 ? b + 360 : b;
  }
  function distE6(lat1, lon1, lat2, lon2) {
    var x = (lon2 - lon1) * K * Math.cos((lat1 + lat2) * 0.5 * K);
    var y = (lat2 - lat1) * K;
    return 6371008.8 * Math.sqrt(x * x + y * y);
  }

  // ---------- spatial grid over edge segments (for snapping) ----------
  var CELL_LAT = 4000, CELL_LON = 5000; // 1e-6 deg (~450 m x ~415 m in Chicago)
  function buildGrid(g) {
    var minLat = g.bbox[1] * 1e6, minLon = g.bbox[0] * 1e6;
    var nx = Math.max(1, Math.ceil((g.bbox[2] - g.bbox[0]) * 1e6 / CELL_LON) + 1);
    var ny = Math.max(1, Math.ceil((g.bbox[3] - g.bbox[1]) * 1e6 / CELL_LAT) + 1);
    var counts = new Uint32Array(nx * ny + 1);
    function cellsOf(e, cb) {
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      forEachPoint(g, e, function (lat, lon) {
        if (lon < x0) x0 = lon; if (lon > x1) x1 = lon; if (lat < y0) y0 = lat; if (lat > y1) y1 = lat;
      });
      var cx0 = clamp(Math.floor((x0 - minLon) / CELL_LON), 0, nx - 1), cx1 = clamp(Math.floor((x1 - minLon) / CELL_LON), 0, nx - 1);
      var cy0 = clamp(Math.floor((y0 - minLat) / CELL_LAT), 0, ny - 1), cy1 = clamp(Math.floor((y1 - minLat) / CELL_LAT), 0, ny - 1);
      for (var cy = cy0; cy <= cy1; cy++) for (var cx = cx0; cx <= cx1; cx++) cb(cy * nx + cx);
    }
    var e;
    for (e = 0; e < g.nE; e++) cellsOf(e, function (c) { counts[c + 1]++; });
    for (var i = 0; i < nx * ny; i++) counts[i + 1] += counts[i];
    var fill = counts.slice(0, nx * ny);
    var items = new Uint32Array(counts[nx * ny]);
    for (e = 0; e < g.nE; e++) cellsOf(e, function (c) { items[fill[c]++] = e; });
    g.grid = { nx: nx, ny: ny, minLat: minLat, minLon: minLon, start: counts, items: items };
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function forEachPoint(g, e, cb) {
    cb(g.vLat[g.eA[e]], g.vLon[g.eA[e]]);
    for (var i = g.eShape[e]; i < g.eShape[e + 1]; i++) cb(g.sLat[i], g.sLon[i]);
    cb(g.vLat[g.eB[e]], g.vLon[g.eB[e]]);
  }
  function edgePoints(g, e) {
    var pts = [];
    forEachPoint(g, e, function (lat, lon) { pts.push([lat, lon]); });
    return pts;
  }

  // Nearest point on an edge usable in this profile and connected to its main network
  // (so a start inside an isolated park path does not fail). Returns {e, along, lat, lon, dist}.
  // comp: only edges of that component (the start's), else any big component;
  // keep(e): optional extra test an edge must pass
  function snap(lat, lon, M, comp, keep) {
    var g = G, gr = g.grid;
    var ok = M.ok, main = M.main;
    var cx = Math.floor((lon - gr.minLon) / CELL_LON), cy = Math.floor((lat - gr.minLat) / CELL_LAT);
    var best = null, seen = {};
    for (var r = 0; r < 6; r++) {
      for (var y = cy - r; y <= cy + r; y++) for (var x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
        if (x < 0 || y < 0 || x >= gr.nx || y >= gr.ny) continue;
        var c = y * gr.nx + x;
        for (var k = gr.start[c]; k < gr.start[c + 1]; k++) {
          var e = gr.items[k];
          if (seen[e] || !(ok[2 * e] | ok[2 * e + 1]) || !main[g.eA[e]] || (comp && main[g.eA[e]] !== comp) || (keep && !keep(e))) continue;
          seen[e] = 1;
          var p = projectOnEdge(g, e, lat, lon);
          // slight preference for real streets over service roads and paths (walking: over bike paths)
          var cl = g.eCls[e];
          p.score = p.dist + (cl === 8 ? 12 : 0) + (M.P.vehicle === "walk" ? (cl === 9 ? 6 : 0) : (cl >= 10 ? 6 : 0));
          if (!best || p.score < best.score) best = p;
        }
      }
      // ring r covers at least r cells in every direction
      if (best && best.dist < r * 400) break;
    }
    return best;
  }

  function projectOnEdge(g, e, lat, lon) {
    var pts = edgePoints(g, e);
    var cosl = Math.cos(lat * K);
    var best = { e: e, dist: Infinity, along: 0, lat: 0, lon: 0, seg: 0 };
    var acc = 0;
    for (var i = 0; i < pts.length - 1; i++) {
      var ax = pts[i][1] * cosl, ay = pts[i][0], bx = pts[i + 1][1] * cosl, by = pts[i + 1][0];
      var px = lon * cosl, py = lat;
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      var t = L2 > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / L2, 0, 1) : 0;
      var qLat = ay + t * dy, qLon = (ax + t * dx) / cosl;
      var d = distE6(lat, lon, qLat, qLon);
      var segLen = distE6(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (d < best.dist) { best.dist = d; best.along = acc + t * segLen; best.lat = qLat; best.lon = qLon; best.seg = i; }
      acc += segLen;
    }
    // scale "along" to the stored edge length (both are sums of the same segments)
    if (acc > 0) best.along *= g.eLen[e] / acc;
    return best;
  }

  // ---------- costs ----------
  function profileData(mode) {
    if (modeCache[mode]) return modeCache[mode];
    var P = PROFILES[mode];
    if (!P) throw new Error("unknown mode " + mode);
    var g = G, n = g.nE;
    var cost = new Float32Array(n), time = new Float32Array(n);
    // ok[e*2+d]: may this edge be used in direction d (0 = a->b, 1 = b->a)
    var ok = new Uint8Array(n * 2);
    var minRate = Infinity;
    var fwdBit = P.vehicle === "bike" ? 4 : 1, bwdBit = P.vehicle === "bike" ? 8 : 2;
    for (var e = 0; e < n; e++) {
      var fl = g.eFlags[e];
      if (P.vehicle === "walk") {
        if ((fl & 47) && !P.banned[g.eCls[e]]) ok[2 * e] = ok[2 * e + 1] = 1;   // bit5 = walk-only path
      } else {
        ok[2 * e] = (fl & fwdBit) ? 1 : 0;
        ok[2 * e + 1] = (fl & bwdBit) ? 1 : 0;
      }
      var speed = P.vehicle !== "car" ? P.speed : Math.max(g.eSpeed[e], 5);
      var t = g.eLen[e] / (speed / 3.6);
      var f = P.factor[g.eCls[e]];
      if (P.vehicle === "car" && g.eSpeed[e] >= 70) f *= P.fastRoadFactor;
      // the long stretch between two far areas: the fastest main roads, also in quiet mode
      if (P.vehicle === "car" && e >= g.ovStart) f = PROFILES.fastest.factor[g.eCls[e]];
      if (P.vehicle !== "car" && g.eSpeed[e] >= 55 && g.eCls[e] < 9) f *= P.fastRoadFactor;
      time[e] = t;
      cost[e] = t * f;
      if ((ok[2 * e] | ok[2 * e + 1]) && g.eLen[e] > 5) minRate = Math.min(minRate, cost[e] / g.eLen[e]);
    }
    modeCache[mode] = { P: P, cost: cost, time: time, ok: ok, deg: P.vehicle === "walk" ? g.wdeg : g.udeg, fwdBit: fwdBit, bwdBit: bwdBit, hRate: minRate * 0.98,
      main: mainComponent(ok) };
    return modeCache[mode];
  }

  // The big (undirected) components of the edges usable with this mask: main[v] = component
  // number (1, 2, ...) or 0 for small islands. Usually one; more where water splits a city for
  // a mode (San Francisco and Oakland by bike: the Bay Bridge has no bike path to SF).
  function mainComponent(ok) {
    var g = G, n = g.nV, parent = new Int32Array(n), size = new Int32Array(n), v, e;
    for (v = 0; v < n; v++) { parent[v] = v; size[v] = 1; }
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    for (e = 0; e < g.nE; e++) {
      if (!(ok[2 * e] | ok[2 * e + 1])) continue;
      var a = find(g.eA[e]), b = find(g.eB[e]);
      if (a === b) continue;
      if (size[a] < size[b]) { var t = a; a = b; b = t; }
      parent[b] = a; size[a] += size[b];
    }
    var best = 0;
    for (v = 0; v < n; v++) if (parent[v] === v && size[v] > size[best]) best = v;
    var id = new Int32Array(n), next = 0, min = Math.max(500, size[best] * 0.1);
    for (v = 0; v < n; v++) if (parent[v] === v && (v === best || size[v] >= min) && next < 250) id[v] = ++next;
    var main = new Uint8Array(n);
    for (v = 0; v < n; v++) main[v] = id[find(v)];
    return main;
  }

  function allowed(M, s) {
    return M.ok[s] === 1;
  }
  function headOf(s) { return (s & 1) ? G.eA[s >> 1] : G.eB[s >> 1]; }
  function tailOf(s) { return (s & 1) ? G.eB[s >> 1] : G.eA[s >> 1]; }
  function outBearing(s) { return (s & 1) ? G.bearB[s >> 1] : G.bearA[s >> 1]; }
  function inBearing(s) { var b = ((s & 1) ? G.bearA[s >> 1] : G.bearB[s >> 1]) + 180; return b >= 360 ? b - 360 : b; }
  function turnAngle(s1, s2) {   // >0 = right, <0 = left
    var d = outBearing(s2) - inBearing(s1);
    while (d > 180) d -= 360;
    while (d <= -180) d += 360;
    return d;
  }

  function turnCost(M, s1, s2, v) {
    var c = (G.vFlags[v] & 1) ? M.P.signal : 0, deg = M.deg[v];
    if ((s1 >> 1) === (s2 >> 1)) return deg <= 1 ? c + M.P.turn.uturn * 0.25 : -1; // u-turn only at dead ends
    if (deg <= 2) return c;                                      // just a bend, not a junction
    if ((G.eFlags[s1 >> 1] & 16) && (G.eFlags[s2 >> 1] & 16)) return c; // inside roundabout
    var a = turnAngle(s1, s2), aa = Math.abs(a), T = M.P.turn;
    if (aa < 25) return c;
    if (aa < 45) return c + T.slight;
    if (aa > 150) return c + T.uturn;
    if (aa > 120) return c + T.sharp;
    return c + (a > 0 ? T.right : T.left);
  }

  // ---------- binary heap ----------
  function Heap() { this.k = new Float64Array(1024); this.v = new Int32Array(1024); this.n = 0; }
  Heap.prototype.push = function (key, val) {
    if (this.n === this.k.length) {
      var k2 = new Float64Array(this.n * 2); k2.set(this.k); this.k = k2;
      var v2 = new Int32Array(this.n * 2); v2.set(this.v); this.v = v2;
    }
    var i = this.n++, k = this.k, v = this.v;
    while (i > 0) {
      var p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  };
  Heap.prototype.pop = function () {
    var k = this.k, v = this.v, top = v[0];
    this.topKey = k[0];
    var n = --this.n;
    if (n > 0) {
      var key = k[n], val = v[n], i = 0;
      for (;;) {
        var l = 2 * i + 1;
        if (l >= n) break;
        var r = l + 1, c = (r < n && k[r] < k[l]) ? r : l;
        if (k[c] >= key) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = key; v[i] = val;
    }
    return top;
  };

  // ---------- routing ----------
  function route(from, to, mode) {
    if (!G) throw new Error("routing data not loaded");
    var t0 = Date.now();
    var M = profileData(mode || "quiet");
    var g = G;
    var fLat = Math.round(from[1] * 1e6), fLon = Math.round(from[0] * 1e6);
    var tLat = Math.round(to[1] * 1e6), tLon = Math.round(to[0] * 1e6);
    var A = snap(fLat, fLon, M), comp = A && M.main[g.eA[A.e]], B = A && snap(tLat, tLon, M, comp);
    if (!A || A.dist > 1500) throw new Error("Start is outside the routing area");
    if (!B || B.dist > 1500) {
      // roads there, but none this mode can get to from the start (a bridge without a bike path)
      var any = snap(tLat, tLon, M);
      throw new Error(any && any.dist <= 1500 ? "No route found between these points" : "Destination is outside the routing area");
    }

    var nS = g.nE * 2;
    var r = search(B);
    // The nearest road can be one nobody can drive out of, though it touches the network (a one-way
    // way into a park whose exit is not in the graph): start from the nearest road outside that pocket.
    var trap = null;
    for (var tries = 0; r.bestState < 0 && tries < 5; tries++) {
      var n = 0, few = Math.min(2000, g.nE * 0.1);
      for (var i = 0; i < nS && n <= few; i++) if (r.dist[i] < Infinity) n++;
      if (n > few) break;
      if (!trap) trap = new Uint8Array(g.nE);
      for (i = 0; i < nS; i++) if (r.dist[i] < Infinity) trap[i >> 1] = 1;
      trap[A.e] = 1;
      var A2 = snap(fLat, fLon, M, comp, function (e) { return !trap[e]; });
      if (!A2 || A2.dist > 1500) break;
      A = A2;
      r = search(B);
    }
    if (r.bestState < 0) {
      // The nearest road can be one nobody can drive into, though it touches the network: a
      // one-way exit from a parking lot or garden whose inner aisles are not in the graph
      // (components are counted without one-way rules). The failed search reached every road
      // that can be reached, so the destination moves to the nearest of those.
      var reached = r.dist;
      var B2 = snap(tLat, tLon, M, comp, function (e) { return reached[2 * e] < Infinity || reached[2 * e + 1] < Infinity; });
      if (B2 && B2.dist <= 1500 && B2.e !== B.e) { B = B2; r = search(B); }
    }
    if (r.bestState < 0) throw new Error("No route found between these points");
    var res = buildPath(r.seq, A, B, M, r.bestDirect);
    res.stats = { settled: r.settled, ms: Date.now() - t0, cost: r.best, mode: mode };
    return res;

    function search(B) {
    var dist = new Float64Array(nS).fill(Infinity);
    var pred = new Int32Array(nS).fill(-1);
    var done = new Uint8Array(nS);
    var heap = new Heap();
    function h(s) { var v = headOf(s); return distE6(g.vLat[v], g.vLon[v], tLat, tLon) * M.hRate; }

    var best = Infinity, bestState = -1, bestPred = -1, bestDirect = false;
    // start states: continue along the start edge in either allowed direction
    for (var d = 0; d < 2; d++) {
      var s0 = A.e * 2 + d;
      if (!allowed(M, s0)) continue;
      var frac = d === 0 ? 1 - A.along / g.eLen[A.e] : A.along / g.eLen[A.e];
      var c0 = M.cost[A.e] * frac;
      dist[s0] = c0;
      heap.push(c0 + h(s0), s0);
      // same edge, destination ahead in this direction
      if (B.e === A.e && ((d === 0 && B.along >= A.along) || (d === 1 && B.along <= A.along))) {
        var cd = M.cost[A.e] * Math.abs(B.along - A.along) / g.eLen[A.e];
        if (cd < best) { best = cd; bestState = s0; bestDirect = true; }
      }
    }
    var settled = 0;
    while (heap.n > 0) {
      var s = heap.pop();
      if (heap.topKey >= best) break;
      if (done[s]) continue;
      done[s] = 1; settled++;
      var v = headOf(s), ds = dist[s];
      for (var k = g.adjStart[v]; k < g.adjStart[v + 1]; k++) {
        var s2 = g.adj[k];
        if (!allowed(M, s2)) continue;
        var tc = turnCost(M, s, s2, v);
        if (tc < 0) continue;
        var e2 = s2 >> 1;
        if (e2 === B.e) {   // reaching the destination part-way along this edge
          var part = (s2 & 1) ? (g.eLen[e2] - B.along) : B.along;
          var cand = ds + tc + M.cost[e2] * part / g.eLen[e2];
          if (cand < best) { best = cand; bestState = s2; bestPred = s; bestDirect = false; }
        }
        var nd = ds + tc + M.cost[e2];
        if (nd < dist[s2]) {
          dist[s2] = nd;
          pred[s2] = s;
          heap.push(nd + h(s2), s2);
        }
      }
    }
    if (bestState < 0) return { bestState: -1, dist: dist };

    // reconstruct directed edge sequence (start edge ... destination edge)
    var seq = [bestState];
    if (!bestDirect) {
      var p = bestPred;
      var guard = 0;
      while (p >= 0 && guard++ < nS) {
        seq.push(p);
        p = pred[p];
      }
      seq.reverse();
    }
    return { bestState: bestState, seq: seq, bestDirect: bestDirect, settled: settled, best: best };
    }
  }

  // Points of directed state s between distances [d0, d1] measured from its tail.
  function partialPoints(s, d0, d1) {
    var e = s >> 1, pts = edgePoints(G, e);
    if (s & 1) pts.reverse();
    var L = G.eLen[e], acc = 0, out = [];
    var lens = [];
    var total = 0;
    for (var i = 0; i < pts.length - 1; i++) { var l = distE6(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]); lens.push(l); total += l; }
    var sc = total > 0 ? total / L : 1;
    d0 *= sc; d1 *= sc;
    for (i = 0; i < pts.length - 1; i++) {
      var a = acc, b = acc + lens[i];
      if (b >= d0 && a <= d1) {
        var t0 = lens[i] > 0 ? clamp((d0 - a) / lens[i], 0, 1) : 0;
        var t1 = lens[i] > 0 ? clamp((d1 - a) / lens[i], 0, 1) : 1;
        var p0 = lerp(pts[i], pts[i + 1], t0), p1 = lerp(pts[i], pts[i + 1], t1);
        if (!out.length) out.push(p0);
        out.push(p1);
      }
      acc = b;
    }
    if (!out.length) out.push(pts[0]);
    return out;
  }
  function lerp(p, q, t) { return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; }

  function roadName(e) {
    var n = G.names[G.eName[e]];
    if (n) return n;
    var c = CLASSES[G.eCls[e]];
    if (G.eFlags[e] & 32) return "the footpath";
    if (c === "cycleway" || c === "path") return "the bike path";
    if (c === "service") return "the service road";
    if (c === "motorway" || c === "trunk") return "the highway";
    return "";
  }

  var DIRS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

  function buildPath(seq, A, B, M, direct) {
    var g = G, coords = [], instr = [];
    var distance = 0, time = 0;
    var segs = [];   // per state: {s, len, time, startIdx}
    for (var i = 0; i < seq.length; i++) {
      var s = seq[i], e = s >> 1, L = g.eLen[e];
      var d0 = 0, d1 = L;
      if (i === 0) d0 = (s & 1) ? L - A.along : A.along;
      if (i === seq.length - 1) d1 = (s & 1) ? L - B.along : B.along;
      if (direct) { d0 = (s & 1) ? L - A.along : A.along; d1 = (s & 1) ? L - B.along : B.along; }
      if (d1 < d0) d1 = d0;
      var pts = partialPoints(s, d0, d1);
      var startIdx = Math.max(coords.length - 1, 0);
      for (var j = coords.length ? 1 : 0; j < pts.length; j++) coords.push([pts[j][1] / 1e6, pts[j][0] / 1e6]);
      var len = d1 - d0, tt = M.time[e] * len / L;
      if (i > 0) {
        var v = tailOf(s);
        if (g.vFlags[v] & 1) tt += M.P.vehicle === "car" ? 15 : (M.P.vehicle === "bike" ? 10 : 20);
        var a = turnAngle(seq[i - 1], s);
        if (Math.abs(a) > 45) tt += a > 0 ? 3 : 6;
      }
      distance += len; time += tt;
      segs.push({ s: s, len: len, time: tt, idx: startIdx });
    }
    if (coords.length < 2) coords.push(coords[0] ? coords[0].slice() : [0, 0]);

    // Instructions
    function push(text, sign, seg) { instr.push({ text: text, sign: sign, distance: 0, time: 0, interval: [seg.idx, seg.idx] }); }
    var first = segs[0];
    var b0 = outBearing(first.s);
    var nm0 = roadName(first.s >> 1);
    push("Head " + DIRS[Math.round(b0 / 45) % 8] + (nm0 ? " on " + nm0 : ""), 0, first);
    var curName = nm0;
    for (i = 1; i < segs.length; i++) {
      var sg = segs[i], prev = segs[i - 1];
      var e2 = sg.s >> 1, e1 = prev.s >> 1, vtx = tailOf(sg.s);
      var nm = roadName(e2);
      var ang = turnAngle(prev.s, sg.s), aa = Math.abs(ang);
      var junction = M.deg[vtx] > 2;
      var inRb = g.eFlags[e1] & 16, toRb = g.eFlags[e2] & 16;
      var text = null, sign = 0;
      if (toRb && !inRb) { text = "Enter the roundabout"; sign = 6; }
      else if (inRb && !toRb) { text = "Exit the roundabout" + (nm ? " onto " + nm : ""); sign = 6; }
      else if (inRb && toRb) { text = null; }
      else if (junction && aa >= 35 && !(aa < 60 && nm && nm === curName)) {
        var side = ang > 0 ? "right" : "left";
        if (aa > 150) { text = "Make a U-turn"; sign = 8; }
        else {
          text = (aa < 60 ? "Turn slight " : (aa > 120 ? "Turn sharp " : "Turn ")) + side + (nm ? " onto " + nm : "");
          sign = ang > 0 ? (aa < 60 ? 1 : (aa > 120 ? 3 : 2)) : (aa < 60 ? -1 : (aa > 120 ? -3 : -2));
        }
      } else if (junction && nm && nm !== curName) {
        if (aa >= 12) { text = "Keep " + (ang > 0 ? "right" : "left") + " onto " + nm; sign = ang > 0 ? 1 : -1; }
        else { text = "Continue onto " + nm; sign = 0; }
      }
      if (text) { push(text, sign, sg); curName = nm; }
      else if (nm) curName = curName || nm;
      var last = instr[instr.length - 1];
      last.distance += sg.len; last.time += sg.time;
    }
    instr[0].distance += first.len; instr[0].time += first.time;
    // drop tiny steps (e.g. a 2 m jog between two path segments)
    for (i = instr.length - 2; i >= 1; i--) {
      if (instr[i].distance < 8 && instr[i].sign !== 6) {
        instr[i - 1].distance += instr[i].distance; instr[i - 1].time += instr[i].time;
        instr.splice(i, 1);
      }
    }
    while (instr.length > 1 && instr[instr.length - 1].distance < 3) {   // turn right at the destination
      var dropped = instr.pop();
      instr[instr.length - 1].distance += dropped.distance; instr[instr.length - 1].time += dropped.time;
    }
    instr.push({ text: "Arrive at your destination", sign: 4, distance: 0, time: 0, interval: [coords.length - 1, coords.length - 1] });

    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    coords.forEach(function (c) { if (c[0] < minX) minX = c[0]; if (c[0] > maxX) maxX = c[0]; if (c[1] < minY) minY = c[1]; if (c[1] > maxY) maxY = c[1]; });
    return {
      points: { type: "LineString", coordinates: coords },
      distance: distance,
      time: Math.round(time * 1000),
      bbox: [minX, minY, maxX, maxY],
      instructions: instr.map(function (x) { return { text: x.text, sign: x.sign, distance: x.distance, time: Math.round(x.time * 1000), interval: x.interval }; }),
      snapped: { from: [A.lon / 1e6, A.lat / 1e6], to: [B.lon / 1e6, B.lat / 1e6], fromDist: A.dist, toDist: B.dist }
    };
  }

  // ---------- describe a given line (route links) ----------
  // Matches the line to the road graph every ~20 m (nearest road, preferring roads that run
  // the same way) and returns a path like route(): the SAME coordinates, a turn list with street
  // names, distance/time, and an analysis for checking routes (gaps off the road network,
  // wrong-way one-ways, roads the mode may not use, road classes, share on quiet streets).
  var eBox = null, stamp = null, stampN = 0;
  function edgeBoxes() {
    if (eBox) return eBox;
    var g = G;
    eBox = new Int32Array(g.nE * 4);
    for (var e = 0; e < g.nE; e++) {
      var a = 2147483647, b = 2147483647, c = -2147483648, d = -2147483648;
      forEachPoint(g, e, function (lat, lon) {
        if (lat < a) a = lat; if (lon < b) b = lon; if (lat > c) c = lat; if (lon > d) d = lon;
      });
      eBox[4 * e] = a; eBox[4 * e + 1] = b; eBox[4 * e + 2] = c; eBox[4 * e + 3] = d;
    }
    stamp = new Uint32Array(g.nE);
    return eBox;
  }

  // nearest edge to (lat, lon) in 1e-6 deg within maxM metres; brg = direction of travel
  function nearestEdge(lat, lon, maxM, brg, mask) {
    mask = mask || 15;
    var g = G, gr = g.grid, box = edgeBoxes();
    var dLat = Math.ceil(maxM / 0.1112), dLon = Math.ceil(dLat / Math.max(0.2, Math.cos(lat * K)));
    var cx0 = clamp(Math.floor((lon - dLon - gr.minLon) / CELL_LON), 0, gr.nx - 1), cx1 = clamp(Math.floor((lon + dLon - gr.minLon) / CELL_LON), 0, gr.nx - 1);
    var cy0 = clamp(Math.floor((lat - dLat - gr.minLat) / CELL_LAT), 0, gr.ny - 1), cy1 = clamp(Math.floor((lat + dLat - gr.minLat) / CELL_LAT), 0, gr.ny - 1);
    if (++stampN >= 4294967295) { stamp.fill(0); stampN = 1; }
    var best = null;
    for (var cy = cy0; cy <= cy1; cy++) for (var cx = cx0; cx <= cx1; cx++) {
      var c = cy * gr.nx + cx;
      for (var k = gr.start[c]; k < gr.start[c + 1]; k++) {
        var e = gr.items[k];
        if (stamp[e] === stampN) continue;
        stamp[e] = stampN;
        if (!(g.eFlags[e] & mask)) continue;
        if (lat < box[4 * e] - dLat || lat > box[4 * e + 2] + dLat || lon < box[4 * e + 1] - dLon || lon > box[4 * e + 3] + dLon) continue;
        var p = projectOnEdge(g, e, lat, lon);
        if (p.dist > maxM) continue;
        var pts = edgePoints(g, e), q0 = pts[p.seg], q1 = pts[Math.min(p.seg + 1, pts.length - 1)];
        var sb = bearing(q0[0], q0[1], q1[0], q1[1]);
        var diff = brg == null ? 0 : Math.abs(((sb - brg) % 360 + 540) % 360 - 180); // 0..180
        var und = Math.min(diff, 180 - diff);                                         // 0..90
        p.fwd = diff <= 90;
        p.score = p.dist + (und > 25 ? (und - 25) * 0.6 : 0);
        if (!best || p.score < best.score) best = p;
      }
    }
    return best;
  }

  var QUIET = { tertiary: 1, unclassified: 1, residential: 1, living_street: 1, cycleway: 1, path: 1, track: 1, service: 1 };
  var DEFAULT_SPEED = { car: 30, bike: 16, walk: 5 };

  function describe(coords, mode, opts) {
    if (!G) throw new Error("routing data not loaded");
    opts = opts || {};
    var RL = root.RouteLink;
    if (!RL) throw new Error("route-link.js not loaded");
    var t0 = Date.now(), g = G, M = profileData(mode || "quiet");
    var n = coords.length;
    if (n < 2) throw new Error("a route needs at least two points");
    var cum = RL.cumulative(coords), total = cum[n - 1];
    var STEP = 20, MAXSNAP = 25;
    // 1. samples every 20 m, matched to the nearest road
    var samples = [];
    var segI = 0;
    for (var s = Math.min(STEP / 2, total / 2); s < total; s += STEP) {
      while (segI < n - 2 && cum[segI + 1] < s) segI++;
      var j = segI;
      while (j < n - 2 && cum[j + 1] - cum[j] < 0.5) j++;
      var at = RL.pointAtAlong(coords, cum, s);
      var brg = RL.bearing(coords[j][0], coords[j][1], coords[j + 1][0], coords[j + 1][1]);
      samples.push({ s: s, i: segI, lon: at.point[0], lat: at.point[1], brg: brg, len: Math.min(STEP, total - s + STEP / 2) });
    }
    var vehicle = M.P.vehicle, defV = DEFAULT_SPEED[vehicle] / 3.6;
    var walkMask = vehicle === "walk" ? 47 : 15;   // walk-only paths count only for walking
    var classes = {}, names = {}, matched = 0, quiet = 0, wrongWay = 0, wrongWayN = 0, notAllowed = 0, notAllowedN = 0;
    var gaps = [], curGap = null, maxSnap = 0, tAcc = 0, tcum = new Float64Array(samples.length + 1);
    var prevWrong = false, prevNot = false, wrongList = [], notList = [];
    for (var k = 0; k < samples.length; k++) {
      var sm = samples[k];
      var m = nearestEdge(Math.round(sm.lat * 1e6), Math.round(sm.lon * 1e6), MAXSNAP + 15, sm.brg, walkMask);
      if (!m || m.dist > MAXSNAP) {
        sm.e = -1;
        if (!curGap) { curGap = { from: sm.s - STEP / 2, to: sm.s + STEP / 2, lat: sm.lat, lon: sm.lon }; gaps.push(curGap); }
        else curGap.to = sm.s + STEP / 2;
        tAcc += sm.len / defV;
        prevWrong = prevNot = false;
      } else {
        curGap = null;
        var e = m.e;
        sm.e = e; sm.name = roadName(e); sm.cls = CLASSES[g.eCls[e]]; sm.fwd = m.fwd; sm.snap = m.dist;
        if (m.dist > maxSnap) maxSnap = m.dist;
        matched += sm.len;
        classes[sm.cls] = (classes[sm.cls] || 0) + sm.len;
        if (sm.name && sm.name.indexOf("the ") !== 0) names[sm.name] = (names[sm.name] || 0) + sm.len;
        if (QUIET[sm.cls]) quiet += sm.len;
        var okFwd = M.ok[2 * e], okBwd = M.ok[2 * e + 1], okHere = m.fwd ? okFwd : okBwd;
        if (!okHere && (okFwd || okBwd)) {
          wrongWay += sm.len;
          if (!prevWrong) { wrongWayN++; wrongList.push({ along: Math.round(sm.s), lat: +sm.lat.toFixed(5), lon: +sm.lon.toFixed(5), road: sm.name }); }
          prevWrong = true;
        } else prevWrong = false;
        if (!okFwd && !okBwd) {
          notAllowed += sm.len;
          if (!prevNot) { notAllowedN++; notList.push({ along: Math.round(sm.s), lat: +sm.lat.toFixed(5), lon: +sm.lon.toFixed(5), road: sm.name, cls: sm.cls }); }
          prevNot = true;
        } else prevNot = false;
        tAcc += g.eLen[e] > 0 ? sm.len * M.time[e] / g.eLen[e] : sm.len / defV;
      }
      tcum[k + 1] = tAcc;
    }
    // time from the start to `along` metres (from the samples)
    function timeAt(a) {
      if (!samples.length) return a / defV;
      var idx = Math.floor(a / STEP);
      if (idx <= 0) return tcum[1] * Math.max(0, a) / STEP;
      if (idx >= samples.length) return tcum[samples.length];
      var fr = (a - idx * STEP) / STEP;
      return tcum[idx] + (tcum[idx + 1] - tcum[idx]) * fr;
    }
    function sampleNear(a) {
      var idx = clamp(Math.round((a - STEP / 2) / STEP), 0, samples.length - 1);
      return samples[idx];
    }
    // 2. turns: shape turns confirmed by the road graph (a junction, a different road)
    var instr = [];
    var firstName = "";
    for (k = 0; k < samples.length && k < 4; k++) if (samples[k].e >= 0 && samples[k].name) { firstName = samples[k].name; break; }
    var hp = RL.pointAtAlong(coords, cum, Math.min(total, 15)).point;
    instr.push({ text: "Head " + RL.compass(RL.bearing(coords[0][0], coords[0][1], hp[0], hp[1])) + (firstName ? " on " + firstName : ""), sign: 0, interval: [0, 0], along: 0 });
    var cand = RL.geomTurns(coords, cum, { win: 20, minAngle: 30 });
    var turnsAt = [];
    var curName = firstName;
    cand.forEach(function (c) {
      var sb = sampleNear(c.along - 22), sa = sampleNear(c.along + 22), aa = Math.abs(c.angle), keep;
      if (sb.e >= 0 && sa.e >= 0) {
        if (sb.e === sa.e) keep = aa > 150;
        else {
          var junction = false, vs = [g.eA[sb.e], g.eB[sb.e]], ws = [g.eA[sa.e], g.eB[sa.e]];
          for (var x = 0; x < 2; x++) for (var y = 0; y < 2; y++) if (vs[x] === ws[y] && M.deg[vs[x]] > 2) junction = true;
          var differentRoad = sa.name !== sb.name;
          keep = (junction || differentRoad || sb.e !== sa.e) && (aa >= 35 || differentRoad && aa >= 25);
          if (!junction && !differentRoad && aa < 60) keep = false; // a bend of the same road
        }
      } else keep = aa >= 45;
      if (!keep) return;
      var nm = sa.e >= 0 ? sa.name : "";
      var tt = RL.turnText(c.angle, nm);
      instr.push({ text: tt.text, sign: tt.sign, interval: [c.idx, c.idx], along: c.along });
      turnsAt.push(c.along);
      if (nm) curName = nm;
    });
    // 3. the street changes name without a turn: "Continue onto ..."
    curName = firstName;
    var ti = 0, sorted = instr.slice(1).sort(function (a, b) { return a.along - b.along; });
    for (k = 1; k < samples.length - 1; k++) {
      var smp = samples[k];
      while (ti < sorted.length && sorted[ti].along <= smp.s) { var nn = RL.nameIn(sorted[ti].text); if (nn) curName = nn; ti++; }
      if (smp.e < 0 || !smp.name || smp.name === curName || smp.name.indexOf("the ") === 0) continue;
      if (samples[k + 1].name !== smp.name) continue;              // must last at least 2 samples
      var nearTurn = turnsAt.some(function (a) { return Math.abs(a - smp.s) < 40; });
      if (nearTurn) { curName = smp.name; continue; }
      var vi = smp.i;
      if (vi === 0 || vi >= n - 1) { curName = smp.name; continue; }
      instr.push({ text: "Continue onto " + smp.name, sign: 0, interval: [vi, vi], along: cum[vi] });
      curName = smp.name;
    }
    // 4. stops (waypoints between the first and the last point)
    var wps = opts.waypoints || [];
    // a named waypoint is a stop ("Arrive at <name> (stop k)", as in the app's routes with stops);
    // an unnamed one only shapes the line ("Pass stop k")
    var fromA = 0, nStop = 0;
    for (k = 1; k < wps.length - 1; k++) {
      if (wps[k].name) nStop++;
      var nr = RL.nearestOnLine(coords, wps[k].lon, wps[k].lat, { cum: cum, fromAlong: fromA });
      if (nr.d > 200) continue;
      fromA = nr.along;
      var vi2 = nr.t > 0.5 && nr.i + 1 < n - 1 ? nr.i + 1 : nr.i;
      if (vi2 === 0) continue;
      instr.push({ text: wps[k].name ? "Arrive at " + wps[k].name + " (stop " + nStop + ")" : "Pass stop " + (k + 1), sign: 5, interval: [vi2, vi2], along: cum[vi2] });
    }
    var prio = function (x) { return x.sign === 5 ? 2 : (x.sign === 0 ? 1 : 0); };
    instr.sort(function (a, b) { return a.interval[0] - b.interval[0] || prio(a) - prio(b); });
    // two instructions at the same point: keep the turn
    instr = instr.filter(function (x, idx) { return idx === 0 || x.interval[0] !== instr[idx - 1].interval[0] || x.sign === 5; });
    instr.push({ text: "Arrive at " + (opts.endName || "your destination"), sign: 4, interval: [n - 1, n - 1], along: total });
    // turn time (as in route())
    var turnTime = 0;
    instr.forEach(function (x) { if (x.sign === 2 || x.sign === 3 || x.sign === 1) turnTime += 3; else if (x.sign < 0) turnTime += 6; });
    RL.finishInstructions(instr, cum, function (a, b) { return timeAt(b) - timeAt(a); });
    instr.forEach(function (x) { delete x.along; });
    var turns = instr.filter(function (x) { return x.sign !== 0 && x.sign !== 4 && x.sign !== 5; }).length;
    var uturns = instr.filter(function (x) { return x.sign === 8; }).length;
    var clsOut = {};
    Object.keys(classes).forEach(function (c) { clsOut[c] = Math.round(classes[c]); });
    var topNames = Object.keys(names).sort(function (a, b) { return names[b] - names[a]; }).slice(0, 8)
      .map(function (nm) { return [nm, Math.round(names[nm])]; });
    var gapList = gaps.map(function (x) { return { from: Math.max(0, Math.round(x.from)), to: Math.min(Math.round(total), Math.round(x.to)), length: Math.round(Math.min(total, x.to) - Math.max(0, x.from)), lat: +x.lat.toFixed(5), lon: +x.lon.toFixed(5) }; });
    var major = (classes.motorway || 0) + (classes.trunk || 0) + (classes.primary || 0) + (classes.secondary || 0);
    return {
      points: { type: "LineString", coordinates: coords },
      distance: total,
      time: Math.round((tAcc + turnTime) * 1000),
      bbox: RL.bboxOf(coords),
      instructions: instr,
      analysis: {
        mode: mode, samples: samples.length, matchedPct: total > 0 ? Math.round(1000 * Math.min(1, matched / total)) / 10 : 0,
        gapMeters: gapList.reduce(function (a, x) { return a + x.length; }, 0), gaps: gapList,
        maxSnap: Math.round(maxSnap * 10) / 10,
        wrongWayMeters: Math.round(wrongWay), wrongWayCount: wrongWayN, wrongWay: wrongList.slice(0, 20),
        notAllowedMeters: Math.round(notAllowed), notAllowedCount: notAllowedN, notAllowed: notList.slice(0, 20),
        quietPct: matched > 0 ? Math.round(1000 * quiet / matched) / 10 : 0,
        majorPct: matched > 0 ? Math.round(1000 * major / matched) / 10 : 0,
        classes: clsOut, roads: topNames, turns: turns, uturns: uturns, ms: Date.now() - t0
      }
    };
  }

  var api = {
    load: load,
    merge: merge,
    route: route,
    describe: describe,
    graph: function () { return G; },
    info: function () { return G ? { vertices: G.nV, edges: G.nE, bbox: G.bbox } : null; },
    profiles: Object.keys(PROFILES)
  };
  root.GPSRouter = api;

  // Worker mode
  var isWorker = typeof WorkerGlobalScope !== "undefined" && root instanceof WorkerGlobalScope;
  if (isWorker) {
    root.onmessage = function (ev) {
      var m = ev.data || {};
      try {
        if (m.type === "load") root.postMessage({ type: "loaded", stats: load(m.buffer) });
        else if (m.type === "merge") root.postMessage({ type: "merge", id: m.id, ok: true, stats: merge(m.buffer, m.overview) });
        else if (m.type === "route") root.postMessage({ type: "route", id: m.id, ok: true, path: route(m.from, m.to, m.mode) });
        else if (m.type === "describe") root.postMessage({ type: "describe", id: m.id, ok: true, path: describe(m.coords, m.mode, m.opts) });
      } catch (err) {
        root.postMessage({ type: m.type === "load" ? "loaded" : m.type, id: m.id, ok: false, error: String(err && err.message || err) });
      }
    };
  }
})(typeof self !== "undefined" ? self : this);
