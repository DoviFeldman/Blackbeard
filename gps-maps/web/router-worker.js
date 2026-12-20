/* In-browser router for GPS Maps.
 * Loads the compact road graph built by graph/build_graph.py (format documented there)
 * and runs an edge-based A* (so turns can be penalised) for three profiles:
 *   quiet   - car, avoids big roads (motorway/trunk/primary/secondary), prefers
 *             residential/tertiary, heavy turn penalty => quiet & straight routes
 *   fastest - car, shortest travel time
 *   bike    - bicycle, prefers cycleways and residential streets
 * Runs in a Web Worker (messages below) or, if workers are unavailable, on the main
 * thread through self.GPSRouter. Plain ES2017 so it also runs in old Android WebViews.
 *
 * Worker messages in:  {type:"load", buffer}            -> {type:"loaded", stats}
 *                      {type:"route", id, from, to, mode} -> {type:"route", id, ok, path|error}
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

  function load(buffer) {
    var t0 = Date.now();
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
      nV: nV, nE: nE, bbox: bbox,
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

    // Adjacency (CSR): outgoing directed edges per vertex. state s = e*2 + d,
    // d=0 means a->b, d=1 means b->a. Any edge usable by car or bike in a direction.
    var deg = new Uint32Array(nV + 1);
    var e, f;
    for (e = 0; e < nE; e++) {
      f = g.eFlags[e];
      if (f & 5) deg[g.eA[e]]++;
      if (f & 10) deg[g.eB[e]]++;
    }
    var start = new Uint32Array(nV + 1);
    for (var v = 0; v < nV; v++) start[v + 1] = start[v] + deg[v];
    var fill = start.slice(0, nV);
    var adj = new Uint32Array(start[nV]);
    var udeg = new Uint16Array(nV);      // undirected degree (for turn costs at real junctions)
    for (e = 0; e < nE; e++) {
      f = g.eFlags[e];
      if (f & 5) adj[fill[g.eA[e]]++] = e * 2;
      if (f & 10) adj[fill[g.eB[e]]++] = e * 2 + 1;
      udeg[g.eA[e]]++; udeg[g.eB[e]]++;
    }
    g.adjStart = start; g.adj = adj; g.udeg = udeg;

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
    G = g;
    modeCache = {};
    return { vertices: nV, edges: nE, names: g.names.length, bbox: bbox, ms: Date.now() - t0 };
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
  function snap(lat, lon, M) {
    var g = G, gr = g.grid;
    var mask = M.fwdBit | M.bwdBit, main = M.main;
    var cx = Math.floor((lon - gr.minLon) / CELL_LON), cy = Math.floor((lat - gr.minLat) / CELL_LAT);
    var best = null, seen = {};
    for (var r = 0; r < 6; r++) {
      for (var y = cy - r; y <= cy + r; y++) for (var x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
        if (x < 0 || y < 0 || x >= gr.nx || y >= gr.ny) continue;
        var c = y * gr.nx + x;
        for (var k = gr.start[c]; k < gr.start[c + 1]; k++) {
          var e = gr.items[k];
          if (seen[e] || !(g.eFlags[e] & mask) || !main[g.eA[e]]) continue;
          seen[e] = 1;
          var p = projectOnEdge(g, e, lat, lon);
          // slight preference for real streets over service roads and paths
          p.score = p.dist + (g.eCls[e] === 8 ? 12 : 0) + (g.eCls[e] >= 10 ? 6 : 0);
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
    var minRate = Infinity;
    var fwdBit = P.vehicle === "bike" ? 4 : 1, bwdBit = P.vehicle === "bike" ? 8 : 2;
    for (var e = 0; e < n; e++) {
      var speed = P.vehicle === "bike" ? P.speed : Math.max(g.eSpeed[e], 5);
      var t = g.eLen[e] / (speed / 3.6);
      var f = P.factor[g.eCls[e]];
      if (P.vehicle === "car" && g.eSpeed[e] >= 70) f *= P.fastRoadFactor;
      if (P.vehicle === "bike" && g.eSpeed[e] >= 55 && g.eCls[e] < 9) f *= P.fastRoadFactor;
      time[e] = t;
      cost[e] = t * f;
      if ((g.eFlags[e] & (fwdBit | bwdBit)) && g.eLen[e] > 5) minRate = Math.min(minRate, cost[e] / g.eLen[e]);
    }
    modeCache[mode] = { P: P, cost: cost, time: time, fwdBit: fwdBit, bwdBit: bwdBit, hRate: minRate * 0.98,
      main: mainComponent(fwdBit | bwdBit) };
    return modeCache[mode];
  }

  // Vertices of the largest (undirected) component of the edges usable with this mask.
  function mainComponent(mask) {
    var g = G, n = g.nV, parent = new Int32Array(n), size = new Int32Array(n), v, e;
    for (v = 0; v < n; v++) { parent[v] = v; size[v] = 1; }
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    for (e = 0; e < g.nE; e++) {
      if (!(g.eFlags[e] & mask)) continue;
      var a = find(g.eA[e]), b = find(g.eB[e]);
      if (a === b) continue;
      if (size[a] < size[b]) { var t = a; a = b; b = t; }
      parent[b] = a; size[a] += size[b];
    }
    var best = 0;
    for (v = 0; v < n; v++) if (parent[v] === v && size[v] > size[best]) best = v;
    var main = new Uint8Array(n);
    for (v = 0; v < n; v++) main[v] = find(v) === best ? 1 : 0;
    return main;
  }

  function allowed(M, s) {
    return (G.eFlags[s >> 1] & ((s & 1) ? M.bwdBit : M.fwdBit)) !== 0;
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
    var c = (G.vFlags[v] & 1) ? M.P.signal : 0;
    if ((s1 >> 1) === (s2 >> 1)) return G.udeg[v] <= 1 ? c + M.P.turn.uturn * 0.25 : -1; // u-turn only at dead ends
    if (G.udeg[v] <= 2) return c;                                // just a bend, not a junction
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
    var A = snap(fLat, fLon, M), B = snap(tLat, tLon, M);
    if (!A || A.dist > 1500) throw new Error("Start is outside the routing area");
    if (!B || B.dist > 1500) throw new Error("Destination is outside the routing area");

    var nS = g.nE * 2;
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
    if (bestState < 0) throw new Error("No route found between these points");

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
    var res = buildPath(seq, A, B, M, bestDirect);
    res.stats = { settled: settled, ms: Date.now() - t0, cost: best, mode: mode };
    return res;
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
        if (g.vFlags[v] & 1) tt += M.P.vehicle === "bike" ? 10 : 15;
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
      var junction = g.udeg[vtx] > 2;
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

  var api = {
    load: load,
    route: route,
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
        else if (m.type === "route") root.postMessage({ type: "route", id: m.id, ok: true, path: route(m.from, m.to, m.mode) });
      } catch (err) {
        root.postMessage({ type: m.type === "load" ? "loaded" : "route", id: m.id, ok: false, error: String(err && err.message || err) });
      }
    };
  }
})(typeof self !== "undefined" ? self : this);
