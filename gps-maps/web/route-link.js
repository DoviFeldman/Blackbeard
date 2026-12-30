/* Route links for GPS Maps: links that carry a specific route, a list of via points or a place.
 * Used by the web app (window.RouteLink), the router worker (turn detection) and the command
 * line tool gps-maps/tools/route-cli.js (require). No dependencies; plain ES2017.
 *
 * Link forms (everything is in the #fragment, which browsers never send to any server):
 *   #r=1.<base64url(deflate-raw(JSON))>   a specific route ("0.<base64url(JSON)>" = not compressed)
 *        JSON: {"m":mode,"g":region,"p":polyline,"q":precision(5 if absent),"t":title,"d":description,
 *               "w":[[lat,lon,"name"],...]}       polyline = Google encoded polyline, lat/lon order
 *   #via=lat,lon;lat,lon;...&mode=quiet&title=...&desc=...&names=A|B|C
 *                                           the app routes through the points in order
 *   #place=lat,lon&name=...                 a place (pin + place card)
 *   #q=address&region=nyc                   a search in the city's on-device data
 *   #route=lat,lon;lat,lon;mode             (older A->B form, still supported)
 * Machine-readable spec: route-link.schema.json. Guide for people and AI agents: AI-ROUTES.md.
 */
(function (root) {
  "use strict";

  var VERSION = 1;
  var MODES = ["quiet", "fastest", "bike", "walk"];
  var LIMITS = {
    maxInputChars: 200000,   // refuse to look at anything longer
    warnLinkChars: 4000,     // some chat apps cut links longer than this
    maxPoints: 20000,
    maxInflated: 2000000,
    maxTitle: 120,
    maxDesc: 600,
    maxName: 80,
    maxWaypoints: 25
  };
  var DEFAULT_BASE = "https://dovifeldman.github.io/Blackbeard/";

  function LinkError(msg, code) {
    var e = new Error(msg);
    e.name = "LinkError";
    e.code = code || "invalid";
    e.friendly = true;
    return e;
  }

  // ---------- encoded polyline (Google's algorithm; coordinates given as [lon, lat]) ----------
  function encNum(v) {
    v = v < 0 ? ~(v << 1) : (v << 1);
    var s = "";
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>>= 5; }
    return s + String.fromCharCode(v + 63);
  }
  function encodePolyline(coords, precision) {
    var f = Math.pow(10, precision || 5), out = [], pLat = 0, pLon = 0;
    for (var i = 0; i < coords.length; i++) {
      var lat = Math.round(coords[i][1] * f), lon = Math.round(coords[i][0] * f);
      out.push(encNum(lat - pLat), encNum(lon - pLon));
      pLat = lat; pLon = lon;
    }
    return out.join("");
  }
  function decodePolyline(str, precision) {
    if (typeof str !== "string") throw LinkError("The route in this link is missing.", "geometry");
    var f = Math.pow(10, precision || 5), i = 0, n = str.length, lat = 0, lon = 0, out = [];
    function next() {
      var shift = 0, result = 0, b;
      do {
        if (i >= n) throw LinkError("The route in this link is cut off (it may have been shortened when it was copied).", "truncated");
        b = str.charCodeAt(i++) - 63;
        if (b < 0 || b > 63) throw LinkError("The route in this link is damaged.", "geometry");
        result |= (b & 0x1f) << shift;
        shift += 5;
        if (shift > 30) throw LinkError("The route in this link is damaged.", "geometry");
      } while (b >= 0x20);
      return (result & 1) ? ~(result >> 1) : (result >> 1);
    }
    while (i < n) {
      lat += next();
      lon += next();
      out.push([lon / f, lat / f]);
      if (out.length > LIMITS.maxPoints) throw LinkError("This route has too many points (more than " + LIMITS.maxPoints + ").", "too-long");
    }
    return out;
  }

  // ---------- geometry ----------
  var D2R = Math.PI / 180;
  function distM(aLon, aLat, bLon, bLat) {
    var dLat = (bLat - aLat) * D2R, dLon = (bLon - aLon) * D2R;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * D2R) * Math.cos(bLat * D2R) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function bearing(aLon, aLat, bLon, bLat) {
    var y = Math.sin((bLon - aLon) * D2R) * Math.cos(bLat * D2R);
    var x = Math.cos(aLat * D2R) * Math.sin(bLat * D2R) - Math.sin(aLat * D2R) * Math.cos(bLat * D2R) * Math.cos((bLon - aLon) * D2R);
    return (Math.atan2(y, x) / D2R + 360) % 360;
  }
  function angleDiff(a, b) { return ((b - a) % 360 + 540) % 360 - 180; } // >0: b is to the right of a

  function cumulative(coords) {
    var n = coords.length, cum = new Float64Array(n);
    for (var i = 1; i < n; i++) cum[i] = cum[i - 1] + distM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    return cum;
  }
  function lineInfo(coords) { var cum = cumulative(coords); return { coords: coords, cum: cum, total: cum.length ? cum[cum.length - 1] : 0 }; }

  // Point at a distance along the line: {i, t, point, along}; the point lies on segment i..i+1.
  function pointAtAlong(coords, cum, along) {
    var n = coords.length;
    if (n < 2 || along <= 0) return { i: 0, t: 0, point: coords[0].slice(), along: 0 };
    if (along >= cum[n - 1]) return { i: n - 2, t: 1, point: coords[n - 1].slice(), along: cum[n - 1] };
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (cum[mid] <= along) lo = mid; else hi = mid; }
    var L = cum[lo + 1] - cum[lo], t = L > 0 ? (along - cum[lo]) / L : 0;
    var a = coords[lo], b = coords[lo + 1];
    return { i: lo, t: t, point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], along: along };
  }

  // Nearest point of the line to (lon, lat), only at or after `fromAlong` metres if given.
  // Returns {i, t, d, along, point}.
  function nearestOnLine(coords, lon, lat, opts) {
    opts = opts || {};
    var cum = opts.cum || cumulative(coords), from = opts.fromAlong || 0, to = opts.toAlong == null ? Infinity : opts.toAlong;
    var kx = 111320 * Math.cos(lat * D2R), ky = 110574, best = null;
    for (var i = 0; i < coords.length - 1; i++) {
      if (cum[i + 1] < from || cum[i] > to) continue;
      var ax = (coords[i][0] - lon) * kx, ay = (coords[i][1] - lat) * ky;
      var bx = (coords[i + 1][0] - lon) * kx, by = (coords[i + 1][1] - lat) * ky;
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      var t = L2 > 0 ? -(ax * dx + ay * dy) / L2 : 0;
      var L = cum[i + 1] - cum[i];
      var tMin = from > cum[i] && L > 0 ? (from - cum[i]) / L : 0;
      t = Math.max(tMin, Math.min(1, t));
      var qx = ax + t * dx, qy = ay + t * dy, d = Math.sqrt(qx * qx + qy * qy);
      if (!best || d < best.d) best = { i: i, t: t, d: d, along: cum[i] + t * L };
    }
    if (!best) return { i: 0, t: 0, d: coords.length ? distM(lon, lat, coords[0][0], coords[0][1]) : Infinity, along: 0, point: coords[0] ? coords[0].slice() : [lon, lat] };
    var a = coords[best.i], b = coords[best.i + 1] || a;
    best.point = [a[0] + (b[0] - a[0]) * best.t, a[1] + (b[1] - a[1]) * best.t];
    return best;
  }

  // Douglas-Peucker in metres; keeps the first and last point.
  function simplify(coords, tolM) {
    var n = coords.length;
    if (n < 3 || !(tolM > 0)) return coords.slice();
    var lat0 = coords[0][1], kx = 111320 * Math.cos(lat0 * D2R), ky = 110574;
    var keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
    var stack = [[0, n - 1]], tol2 = tolM * tolM;
    while (stack.length) {
      var r = stack.pop(), a = r[0], b = r[1];
      var ax = coords[a][0] * kx, ay = coords[a][1] * ky, bx = coords[b][0] * kx, by = coords[b][1] * ky;
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, maxD = -1, idx = -1;
      for (var i = a + 1; i < b; i++) {
        var px = coords[i][0] * kx - ax, py = coords[i][1] * ky - ay;
        var t = L2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / L2)) : 0;
        var ex = px - t * dx, ey = py - t * dy, d2 = ex * ex + ey * ey;
        if (d2 > maxD) { maxD = d2; idx = i; }
      }
      if (maxD > tol2) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
    }
    var out = [];
    for (var j = 0; j < n; j++) if (keep[j]) out.push(coords[j]);
    return out;
  }

  function bboxOf(coords) {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    for (var i = 0; i < coords.length; i++) {
      var c = coords[i];
      if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1]; if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1];
    }
    return b;
  }

  // Candidate turns of a line from its shape alone: vertices where the direction ~win metres
  // before and after differs by at least minAngle degrees; the strongest one per window.
  function geomTurns(coords, cum, opts) {
    opts = opts || {};
    var win = opts.win || 20, minAngle = opts.minAngle || 30, n = coords.length;
    cum = cum || cumulative(coords);
    var total = cum[n - 1], out = [];
    for (var i = 1; i < n - 1; i++) {
      var s = cum[i];
      if (s < 3 || total - s < 3) continue;
      if (cum[i] - cum[i - 1] < 0.01) continue;
      var pb = pointAtAlong(coords, cum, Math.max(0, s - win)).point, pa = pointAtAlong(coords, cum, Math.min(total, s + win)).point;
      var c = coords[i];
      if (distM(pb[0], pb[1], c[0], c[1]) < 2 || distM(c[0], c[1], pa[0], pa[1]) < 2) continue;
      var ang = angleDiff(bearing(pb[0], pb[1], c[0], c[1]), bearing(c[0], c[1], pa[0], pa[1]));
      if (Math.abs(ang) < minAngle) continue;
      var last = out[out.length - 1];
      if (last && s - last.along < win) {
        if (Math.abs(ang) > Math.abs(last.angle)) out[out.length - 1] = { idx: i, along: s, angle: ang };
        continue;
      }
      out.push({ idx: i, along: s, angle: ang });
    }
    return out;
  }

  var DIRS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  function compass(b) { return DIRS[Math.round(b / 45) % 8]; }
  function turnText(ang, name) {
    var aa = Math.abs(ang), side = ang > 0 ? "right" : "left";
    if (aa > 150) return { text: "Make a U-turn" + (name ? " onto " + name : ""), sign: 8 };
    var text = (aa < 60 ? "Turn slight " : (aa > 120 ? "Turn sharp " : "Turn ")) + side + (name ? " onto " + name : "");
    var sign = ang > 0 ? (aa < 60 ? 1 : (aa > 120 ? 3 : 2)) : (aa < 60 ? -1 : (aa > 120 ? -3 : -2));
    return { text: text, sign: sign };
  }
  // the street name in an instruction text ("Turn left onto X", "Head north on X")
  function nameIn(text) {
    var m = / (?:onto|on) (.+)$/.exec(String(text || ""));
    return m ? m[1].replace(/^.*?continue on /, "") : "";
  }

  var SPEED = { quiet: 30, fastest: 35, bike: 16, walk: 5 }; // km/h, for routes without road data

  // A route from its shape alone (no road data): head, turns, arrive.
  function fallbackPath(coords, mode, opts) {
    opts = opts || {};
    var info = lineInfo(coords), cum = info.cum, n = coords.length;
    var v = (SPEED[mode] || 30) / 3.6;
    var instr = [];
    var p1 = pointAtAlong(coords, cum, Math.min(info.total, 15)).point;
    instr.push({ text: "Head " + compass(bearing(coords[0][0], coords[0][1], p1[0], p1[1])), sign: 0, interval: [0, 0] });
    geomTurns(coords, cum, { win: 20, minAngle: 40 }).forEach(function (t) {
      var tt = turnText(t.angle, "");
      instr.push({ text: tt.text, sign: tt.sign, interval: [t.idx, t.idx] });
    });
    instr.push({ text: "Arrive at " + (opts.endName || "your destination"), sign: 4, interval: [n - 1, n - 1] });
    finishInstructions(instr, cum, function (a, b) { return (b - a) / v; });
    return { points: { type: "LineString", coordinates: coords }, distance: info.total, time: Math.round(info.total / v * 1000),
      bbox: bboxOf(coords), instructions: instr, analysis: null, fallback: true };
  }

  // distance/time of every instruction from the line (instructions sorted by interval[0])
  function finishInstructions(instr, cum, timeBetween) {
    for (var k = 0; k < instr.length; k++) {
      var a = cum[instr[k].interval[0]], b = k + 1 < instr.length ? cum[instr[k + 1].interval[0]] : a;
      instr[k].distance = Math.max(0, b - a);
      instr[k].time = Math.round(timeBetween(a, b) * 1000);
    }
    return instr;
  }

  // ---------- paths (GraphHopper-like objects: points, distance, time, bbox, instructions) ----------
  // The part of a path from a point on it (`at` from nearestOnLine / pointAtAlong) to its end.
  function slicePath(path, at) {
    var c = path.points.coordinates, cum = cumulative(c), n = c.length;
    var i = Math.max(0, Math.min(n - 2, at.i)), point = at.point || pointAtAlong(c, cum, at.along).point;
    var along = at.along != null ? at.along : cum[i] + (at.t || 0) * (cum[i + 1] - cum[i]);
    var coords = [point.slice()].concat(c.slice(i + 1));
    var ncum = cumulative(coords);
    var rate = path.distance > 0 ? path.time / path.distance : 0; // ms per metre (fallback)
    var instr = path.instructions || [], out = [], cur = null;
    for (var k = 0; k < instr.length; k++) {
      var idx = (instr[k].interval || [0])[0];
      if (idx <= i && instr[k].sign !== 4) { cur = instr[k]; continue; }
      out.push({ text: instr[k].text, sign: instr[k].sign, interval: [Math.max(0, idx - i), Math.max(0, idx - i)],
        r: instr[k].distance > 0 ? instr[k].time / instr[k].distance : rate });
    }
    var nm = cur ? nameIn(cur.text) : "";
    out.unshift({ text: "Continue" + (nm ? " on " + nm : ""), sign: 0, interval: [0, 0],
      r: cur && cur.distance > 0 ? cur.time / cur.distance : rate });
    for (var j = 0; j < out.length; j++) {
      var a = ncum[out[j].interval[0]], b = j + 1 < out.length ? ncum[out[j + 1].interval[0]] : a;
      out[j].distance = Math.max(0, b - a);
      out[j].time = Math.round(out[j].distance * out[j].r);
      delete out[j].r;
    }
    var time = out.reduce(function (s, x) { return s + x.time; }, 0);
    var res = { points: { type: "LineString", coordinates: coords }, distance: ncum[ncum.length - 1], time: time,
      bbox: bboxOf(coords), instructions: out, slicedAt: along };
    return res;
  }

  // Path a, then path b. b's first instruction becomes joinText (", continue on <street>").
  // The result has joinIdx: the index of b's first point in the joined coordinates.
  function concatPaths(a, b, joinText, joinSign) {
    var ca = a.points.coordinates, cb = b.points.coordinates;
    var same = distM(ca[ca.length - 1][0], ca[ca.length - 1][1], cb[0][0], cb[0][1]) < 0.5;
    // keep b's points exactly (b is usually the shared line): drop a's last point if it is the same spot
    var off = same ? ca.length - 1 : ca.length;
    var coords = (same ? ca.slice(0, -1) : ca).concat(cb);
    var instr = (a.instructions || []).filter(function (x) { return x.sign !== 4; }).map(function (x) {
      return { text: x.text, sign: x.sign, distance: x.distance, time: x.time, interval: x.interval.slice() };
    });
    // the last instruction of a now runs to the join point
    (b.instructions || []).forEach(function (x, k) {
      var y = { text: x.text, sign: x.sign, distance: x.distance, time: x.time, interval: [x.interval[0] + off, x.interval[1] + off] };
      if (k === 0 && joinText) {
        var nm = nameIn(x.text);
        y.text = joinText + (nm ? ", continue on " + nm : "");
        y.sign = joinSign == null ? 5 : joinSign;
      }
      instr.push(y);
    });
    if (!same && instr.length) {
      // a short straight piece between the two: add it to the last instruction of a
      var gap = distM(ca[ca.length - 1][0], ca[ca.length - 1][1], cb[0][0], cb[0][1]);
      var lastA = null;
      for (var k = 0; k < instr.length; k++) if (instr[k].interval[0] < off) lastA = instr[k];
      if (lastA) lastA.distance += gap;
    }
    return { points: { type: "LineString", coordinates: coords }, distance: (a.distance || 0) + (b.distance || 0),
      time: (a.time || 0) + (b.time || 0), bbox: bboxOf(coords), instructions: instr, joinIdx: off };
  }

  // Joins route legs (A->B, B->C, ...) into one path; names[k] labels the k-th point.
  // opts.stops: the points between are stops you go to ("Arrive at X (stop 1), continue on ..."),
  // not just points to pass. The result has stopIdx: the index in the joined coordinates of each
  // point between the first and the last (where one leg ends and the next starts).
  function joinLegs(legs, names, opts) {
    opts = opts || {};
    var p = legs[0], stopIdx = [];
    for (var k = 1; k < legs.length; k++) {
      var nm = names && names[k] ? names[k] : "stop " + (k + 1);
      var txt = opts.stops ? "Arrive at " + (names && names[k] ? names[k] + " (stop " + k + ")" : "stop " + k) : "Pass " + nm;
      p = concatPaths(p, legs[k], txt, 5);
      stopIdx.push(p.joinIdx);
    }
    if (names && names[legs.length]) {
      var last = p.instructions[p.instructions.length - 1];
      if (last && last.sign === 4) last.text = "Arrive at " + names[legs.length];
    }
    p.stopIdx = stopIdx;
    return p;
  }

  // ---------- areas (regions.json): which area's road data a trip needs ----------
  // Big metros are split into areas whose boxes overlap by a few km. A trip uses one area that
  // holds every point, or two neighbouring (overlapping) areas that together hold them: their
  // road graphs are then joined in the router (router-worker.js merge). Points are [lon, lat].
  function pointInPolygon(lon, lat, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inArea(r, lon, lat) {
    var b = r.bbox;
    if (!(lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3])) return false;
    return !r.polygon || pointInPolygon(lon, lat, r.polygon);
  }
  // how far (km) a point is inside an area (its box, and its polygon if any)
  function depthKm(r, lon, lat) {
    var b = r.bbox, k = Math.cos(lat * D2R);
    var d = Math.min((lon - b[0]) * k, (b[2] - lon) * k, lat - b[1], b[3] - lat);
    var P = r.polygon;
    if (P) for (var i = 0; i < P.length; i++) {
      var A = P[i], B = P[(i + 1) % P.length];
      var ax = (A[0] - lon) * k, ay = A[1] - lat, bx = (B[0] - lon) * k, by = B[1] - lat;
      var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      var t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
      d = Math.min(d, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return d * 111.2;
  }
  // neighbouring areas: their boxes overlap
  function areasOverlap(a, b) {
    var p = a.bbox, q = b.bbox;
    return a !== b && p[0] < q[2] && q[0] < p[2] && p[1] < q[3] && q[1] < p[3];
  }
  function neighbours(list, r) { return (list || []).filter(function (x) { return areasOverlap(r, x); }); }
  // The area(s) for a trip through pts: {areas: [r]} or {areas: [a, b]} (two neighbouring areas),
  // or {areas: [], ends: [area of the first point, area of the last point]} when no one area or
  // pair holds every point. prefer: ids to use when they work (what is loaded / the active area).
  // overviews ("overviews" in regions.json): when the points lie in up to MAX_FAR areas that belong
  // to one overview (a main-roads graph of the whole region), {areas: [a, b, ...], overview: o}.
  var MAX_FAR = 4;
  function areasForPoints(list, pts, prefer, overviews) {
    prefer = prefer || [];
    var pref = function (r) { return prefer.indexOf(r.id) >= 0 ? 1 : 0; };
    var single = list.filter(function (r) { return pts.every(function (p) { return inArea(r, p[0], p[1]); }); });
    if (single.length) {
      var depth1 = function (r) { return Math.min.apply(null, pts.map(function (p) { return depthKm(r, p[0], p[1]); })); };
      single.sort(function (x, y) { return pref(y) - pref(x) || depth1(y) - depth1(x); });
      return { areas: [single[0]] };
    }
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
      var a = list[i], b = list[j];
      if (!areasOverlap(a, b)) continue;
      var ok = true, worst = Infinity;
      for (var k = 0; k < pts.length && ok; k++) {
        var ia = inArea(a, pts[k][0], pts[k][1]), ib = inArea(b, pts[k][0], pts[k][1]);
        if (!ia && !ib) ok = false;
        else worst = Math.min(worst, Math.max(ia ? depthKm(a, pts[k][0], pts[k][1]) : 0, ib ? depthKm(b, pts[k][0], pts[k][1]) : 0));
      }
      if (!ok) continue;
      var score = (pref(a) + pref(b)) * 1000 + worst;
      if (score > bestScore) { bestScore = score; best = [a, b]; }
    }
    if (best) {
      // the area of the first point first (the route starts there)
      var p0 = pts[0];
      if (!inArea(best[0], p0[0], p0[1])) best.reverse();
      return { areas: best };
    }
    var at = function (p) {
      var r = null, d = -Infinity;
      list.forEach(function (x) { if (inArea(x, p[0], p[1])) { var dd = depthKm(x, p[0], p[1]); if (dd > d) { d = dd; r = x; } } });
      return r;
    };
    var ends = [at(pts[0]), at(pts[pts.length - 1])];
    for (var o = 0; o < (overviews || []).length; o++) {
      var far = [], here = true;
      for (var q = 0; q < pts.length && here; q++) {
        if (far.some(function (x) { return inArea(x, pts[q][0], pts[q][1]); })) continue;
        var own = at(pts[q]);
        if (!own || own.overview !== overviews[o].id) here = false; else far.push(own);
      }
      if (here && far.length <= MAX_FAR) return { areas: far, overview: overviews[o] };
    }
    return { areas: [], ends: ends };
  }
  // The area(s) for a given line (a shared route): as for its points; a line through many areas
  // needs only those of its ends and stops, with the main roads between them.
  function areasForLine(list, coords, prefer, overviews, stops) {
    var r = areasForPoints(list, samplePoints(coords, 200), prefer);
    if (r.areas.length) return r;
    var ends = [coords[0]].concat(stops || [], [coords[coords.length - 1]]);
    var f = areasForPoints(list, ends, prefer, overviews);
    if (f.areas.length < 2) return r;
    // two neighbours hold the ends but the line leaves them: the main roads too
    return f.overview ? f : { areas: f.areas, overview: (overviews || []).filter(function (o) { return f.areas.every(function (a) { return a.overview === o.id; }); })[0] };
  }
  // a few points along a line (every ~n-th), with both ends: enough to find the areas it crosses
  function samplePoints(coords, n) {
    n = n || 40;
    var step = Math.max(1, Math.floor(coords.length / n)), out = [];
    for (var i = 0; i < coords.length; i += step) out.push(coords[i]);
    if (out[out.length - 1] !== coords[coords.length - 1]) out.push(coords[coords.length - 1]);
    return out;
  }

  // ---------- bytes ----------
  function utf8Encode(s) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s);
    var b = unescape(encodeURIComponent(s)), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function utf8Decode(u8) {
    if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8", { fatal: false }).decode(u8);
    var s = "";
    for (var i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    return decodeURIComponent(escape(s));
  }
  function b64urlEncode(u8) {
    var s = "";
    for (var i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    var b = typeof btoa === "function" ? btoa(s) : Buffer.from(s, "binary").toString("base64");
    return b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function b64urlDecode(str) {
    if (!/^[A-Za-z0-9_-]*$/.test(str) || str.length % 4 === 1) throw LinkError("This route link is damaged (it may have been cut off when it was copied).", "format");
    var b = str.replace(/-/g, "+").replace(/_/g, "/");
    while (b.length % 4) b += "=";
    var s;
    try { s = typeof atob === "function" ? atob(b) : Buffer.from(b, "base64").toString("binary"); }
    catch (e) { throw LinkError("This route link is damaged.", "format"); }
    var u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }

  // Compression: a sync codec if set (Node: zlib), else the browser's CompressionStream
  // ("deflate-raw"), else fflate if loaded. Encoding works without any of them (version 0).
  var codec = null;
  function setCodec(c) { codec = c; }
  function viaStream(u8, Kind, limit) {
    var cs = new Kind("deflate-raw");
    var w = cs.writable.getWriter();
    w.write(u8).catch(function () {});
    w.close().catch(function () {});
    var reader = cs.readable.getReader(), chunks = [], size = 0;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) {
          var out = new Uint8Array(size), o = 0;
          chunks.forEach(function (c) { out.set(c, o); o += c.length; });
          return out;
        }
        size += r.value.length;
        if (limit && size > limit) { reader.cancel().catch(function () {}); throw LinkError("This route link is too large.", "too-long"); }
        chunks.push(r.value);
        return pump();
      });
    }
    return pump();
  }
  function deflate(u8) {
    try {
      if (codec) return Promise.resolve(codec.deflate(u8));
      if (typeof CompressionStream !== "undefined") {
        return viaStream(u8, CompressionStream).catch(function () { return fflateDeflate(u8); });
      }
    } catch (e) { /* fall through */ }
    return Promise.resolve(fflateDeflate(u8));
  }
  function fflateDeflate(u8) { return root.fflate && root.fflate.deflateSync ? root.fflate.deflateSync(u8, { level: 9 }) : null; }
  function inflate(u8) {
    var damaged = function () { return LinkError("This route link is damaged (it may have been cut off when it was copied).", "format"); };
    try {
      if (codec) return Promise.resolve(codec.inflate(u8));
      if (typeof DecompressionStream !== "undefined") {
        return viaStream(u8, DecompressionStream, LIMITS.maxInflated).catch(function (e) { throw e && e.friendly ? e : damaged(); });
      }
      if (root.fflate && root.fflate.inflateSync) return Promise.resolve(root.fflate.inflateSync(u8));
    } catch (e) { return Promise.reject(e && e.friendly ? e : damaged()); }
    return Promise.reject(LinkError("This browser cannot open compressed route links. Please update it.", "unsupported"));
  }

  // ---------- route links ----------
  function cleanText(s, max) {
    if (s == null) return "";
    // no control characters; trimmed and limited
    return String(s).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
  }
  function validLatLon(lat, lon) { return isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180; }

  // route: {mode, region, coords:[[lon,lat]...], title, desc, waypoints:[{lat, lon, name}]}
  // opts: {precision: 5|6, simplify: metres (default 1; 0 = keep every point), compress: true}
  // Resolves to the fragment "r=1.xxxx" (or "r=0.xxxx").
  function encodeRoute(route, opts) {
    opts = opts || {};
    var coords = (route && route.coords) || [];
    if (coords.length < 2) return Promise.reject(LinkError("A route needs at least two points.", "geometry"));
    for (var i = 0; i < coords.length; i++) {
      if (!validLatLon(coords[i][1], coords[i][0])) return Promise.reject(LinkError("Point " + i + " of the route is not a valid position.", "geometry"));
    }
    var prec = opts.precision === 6 ? 6 : 5;
    var tol = opts.simplify == null ? 1 : opts.simplify;
    var c = tol > 0 ? simplify(coords, tol) : coords;
    if (c.length > LIMITS.maxPoints) return Promise.reject(LinkError("This route has too many points.", "too-long"));
    var payload = { m: MODES.indexOf(route.mode) >= 0 ? route.mode : "quiet" };
    if (route.region) payload.g = String(route.region);
    payload.p = encodePolyline(c, prec);
    if (prec !== 5) payload.q = prec;
    var t = cleanText(route.title, LIMITS.maxTitle), d = cleanText(route.desc, LIMITS.maxDesc);
    if (t) payload.t = t;
    if (d) payload.d = d;
    var w = (route.waypoints || []).filter(function (x) { return x && validLatLon(x.lat, x.lon); }).slice(0, LIMITS.maxWaypoints);
    if (w.length) payload.w = w.map(function (x) { var a = [+(+x.lat).toFixed(5), +(+x.lon).toFixed(5)]; var nm = cleanText(x.name, LIMITS.maxName); if (nm) a.push(nm); return a; });
    var bytes = utf8Encode(JSON.stringify(payload));
    var plain = "0." + b64urlEncode(bytes);
    if (opts.compress === false) return Promise.resolve("r=" + plain);
    return deflate(bytes).then(function (z) {
      if (!z) return "r=" + plain;
      var comp = VERSION + "." + b64urlEncode(z instanceof Uint8Array ? z : new Uint8Array(z));
      return "r=" + (comp.length < plain.length ? comp : plain);
    }, function () { return "r=" + plain; });
  }

  // Accepts a whole URL, "#r=...", "r=..." or just "1.xxxx". Resolves to
  // {v, mode, region, coords, title, desc, waypoints, warnings, precision}; rejects with a
  // LinkError whose message can be shown to people.
  function decodeRoute(input) {
    return Promise.resolve().then(function () {
      var s = String(input == null ? "" : input).trim();
      if (s.length > LIMITS.maxInputChars) throw LinkError("This link is too long to be a route link.", "too-long");
      var val = null;
      if (/^\d+\./.test(s)) val = s;
      else {
        var p = parseParams(s);
        val = p.r;
      }
      if (!val) throw LinkError("This link has no route in it.", "empty");
      var m = /^(\d+)\.([A-Za-z0-9_-]+)$/.exec(val);
      if (!m) throw LinkError("This route link is damaged (it may have been cut off when it was copied).", "format");
      var ver = +m[1];
      if (ver > VERSION) throw LinkError("This route link was made by a newer version of the app. Reload the page to update it.", "version");
      var bytes = b64urlDecode(m[2]);
      return (ver === 1 ? inflate(bytes) : Promise.resolve(bytes)).then(function (raw) {
        var obj;
        try { obj = JSON.parse(utf8Decode(raw instanceof Uint8Array ? raw : new Uint8Array(raw))); }
        catch (e) { throw LinkError("This route link is damaged (it may have been cut off when it was copied).", "format"); }
        return normalize(obj, ver);
      });
    });
  }

  function normalize(obj, ver) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw LinkError("This route link is damaged.", "format");
    var prec = obj.q == null ? 5 : obj.q;
    if (prec !== 5 && prec !== 6) throw LinkError("This route link uses an unknown precision.", "format");
    var coords = decodePolyline(obj.p, prec);
    if (coords.length < 2) throw LinkError("The route in this link has fewer than two points.", "geometry");
    for (var i = 0; i < coords.length; i++) {
      if (!validLatLon(coords[i][1], coords[i][0])) throw LinkError("The route in this link has an impossible position.", "geometry");
    }
    var warnings = [];
    var mode = obj.m == null ? "quiet" : obj.m;
    if (MODES.indexOf(mode) < 0) { warnings.push("unknown mode \"" + String(mode).slice(0, 20) + "\", using quiet"); mode = "quiet"; }
    var region = typeof obj.g === "string" && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(obj.g) ? obj.g : null;
    var wps = [];
    if (Array.isArray(obj.w)) {
      obj.w.slice(0, LIMITS.maxWaypoints).forEach(function (x) {
        if (Array.isArray(x) && validLatLon(+x[0], +x[1])) wps.push({ lat: +x[0], lon: +x[1], name: cleanText(x[2], LIMITS.maxName) });
      });
    }
    return { v: ver, mode: mode, region: region, coords: coords, precision: prec,
      title: cleanText(obj.t, LIMITS.maxTitle), desc: cleanText(obj.d, LIMITS.maxDesc), waypoints: wps, warnings: warnings };
  }

  // ---------- fragment parameters and the other link forms ----------
  var TEXT_KEYS = { title: 1, desc: 1, name: 1, q: 1, names: 1 };
  function parseParams(s) {
    s = String(s == null ? "" : s);
    var h = s.indexOf("#");
    if (h >= 0) s = s.slice(h + 1);
    else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = ""; // a URL without a fragment
    var out = {};
    s.split("&").forEach(function (kv) {
      if (!kv) return;
      var e = kv.indexOf("="), k = e >= 0 ? kv.slice(0, e) : kv, v = e >= 0 ? kv.slice(e + 1) : "";
      if (TEXT_KEYS[k]) v = v.replace(/\+/g, " ");
      try { v = decodeURIComponent(v); } catch (err) { /* keep it as it is */ }
      if (!(k in out)) out[k] = v;
    });
    return out;
  }
  function parseLatLon(s, what) {
    var m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(String(s || ""));
    if (!m || !validLatLon(+m[1], +m[2])) throw LinkError("The " + what + " in this link is not a valid \"latitude,longitude\" position.", "position");
    return [+m[1], +m[2]];
  }

  // What a link (URL or fragment) asks for:
  //   {kind:"route", value}  {kind:"via", points:[[lat,lon]...], mode, title, desc, names}
  //   {kind:"place", lat, lon, name}  {kind:"q", q, region}  {kind:"legacy", value}  or null.
  // Throws a LinkError for a link that is recognisably one of them but broken.
  function parseLink(s) {
    var p = parseParams(s);
    if (p.r != null) return { kind: "route", value: p.r };
    if (p.via != null) {
      var parts = p.via.split(/[;|]/).filter(function (x) { return x.trim(); });
      if (parts.length < 2) throw LinkError("A via link needs at least two points (via=lat,lon;lat,lon).", "position");
      if (parts.length > LIMITS.maxWaypoints) throw LinkError("A via link can have at most " + LIMITS.maxWaypoints + " points.", "too-long");
      var pts = parts.map(function (x, i) { return parseLatLon(x, "point " + (i + 1)); });
      var mode = p.mode || "quiet";
      if (MODES.indexOf(mode) < 0) throw LinkError("Unknown route type \"" + String(mode).slice(0, 20) + "\" (use quiet, fastest, bike or walk).", "mode");
      var names = p.names ? p.names.split("|").map(function (x) { return cleanText(x, LIMITS.maxName); }) : [];
      return { kind: "via", points: pts, mode: mode, title: cleanText(p.title, LIMITS.maxTitle), desc: cleanText(p.desc, LIMITS.maxDesc), names: names };
    }
    if (p.place != null) {
      var ll = parseLatLon(p.place, "place");
      return { kind: "place", lat: ll[0], lon: ll[1], name: cleanText(p.name, LIMITS.maxName) };
    }
    if (p.q != null) {
      var q = cleanText(p.q, 200);
      if (!q) throw LinkError("The search in this link is empty.", "empty");
      return { kind: "q", q: q, region: /^[a-z0-9_-]{1,40}$/.test(p.region || "") ? p.region : null };
    }
    if (p.route != null) return { kind: "legacy", value: p.route };
    return null;
  }

  function cleanBase(base) {
    base = String(base || DEFAULT_BASE);
    var h = base.indexOf("#");
    return h >= 0 ? base.slice(0, h) : base;
  }
  function fmt(x, d) { return (+x).toFixed(d).replace(/\.?0+$/, ""); }
  function buildPlaceUrl(base, p) {
    if (!validLatLon(p.lat, p.lon)) throw LinkError("Not a valid position.", "position");
    var nm = cleanText(p.name, LIMITS.maxName);
    return cleanBase(base) + "#place=" + fmt(p.lat, 6) + "," + fmt(p.lon, 6) + (nm ? "&name=" + encodeURIComponent(nm) : "");
  }
  // v: {points:[[lat,lon]...], mode, title, desc, names}
  function buildViaUrl(base, v) {
    var pts = (v.points || []).map(function (x) {
      if (!validLatLon(x[0], x[1])) throw LinkError("Not a valid position.", "position");
      return fmt(x[0], 5) + "," + fmt(x[1], 5);
    });
    if (pts.length < 2) throw LinkError("A via link needs at least two points.", "position");
    var s = cleanBase(base) + "#via=" + pts.join(";") + "&mode=" + (MODES.indexOf(v.mode) >= 0 ? v.mode : "quiet");
    var t = cleanText(v.title, LIMITS.maxTitle), d = cleanText(v.desc, LIMITS.maxDesc);
    if (t) s += "&title=" + encodeURIComponent(t);
    if (d) s += "&desc=" + encodeURIComponent(d);
    if (v.names && v.names.some(function (x) { return x; })) s += "&names=" + v.names.map(function (x) { return encodeURIComponent(cleanText(x, LIMITS.maxName).replace(/\|/g, "/")); }).join("|");
    return s;
  }
  function buildRouteUrl(base, route, opts) {
    return encodeRoute(route, opts).then(function (frag) { return cleanBase(base) + "#" + frag; });
  }

  // Instructions to paste into any AI chat (menu > Copy AI prompt), so that it can answer with
  // links that open here. regions = the list in regions.json.
  function buildAiPrompt(base, regions, overviews) {
    var b = cleanBase(base);
    var areas = (regions || []).map(function (r) { return r.id + " (" + r.name + ")"; }).join(", ");
    var far = (overviews || []).map(function (o) {
      return " Car routes also work between any of these: " + (regions || []).filter(function (r) { return r.overview === o.id; }).map(function (r) { return r.id; }).join(", ") + ".";
    }).join("");
    return [
      "You can give me places and routes as links that open in my map website, GPS Maps. Nothing to install and no API: you only write the link. Always answer with the full link.",
      "",
      "Rules: coordinates are decimal latitude,longitude with 5 decimals (latitude first). URL-encode names and titles (space = %20). Never guess coordinates: look them up with your map or search tool, or use a search link (1), which needs none.",
      "",
      "1) Search for an address or a place (no coordinates needed). AREA is one of the area ids below:",
      b + "#q=233%20S%20Wacker%20Dr&region=chicago",
      "",
      "2) A place:",
      b + "#place=41.88258,-87.62255&name=Cloud%20Gate",
      "",
      "3) A route through points, in order (2 to 25 points). My website picks the roads between them, so add points on the streets you want it to use:",
      b + "#via=41.91280,-87.62620;41.86850,-87.61280;41.83900,-87.60750&mode=bike&title=Lakefront%20ride&names=North%20Avenue%20Beach|Museum%20Campus|31st%20Street%20Beach",
      "mode is quiet (car, small streets), fastest (car), bike or walk. names has one name per point, separated by |. A named point in the middle becomes a stop; leave a name empty (A||C) if the point only shapes the route.",
      "",
      "4) An exact line, if you have your own routing tool and can run code: " + b + "#r=0.DATA",
      'DATA is this JSON as base64url (UTF-8, no = padding): {"m":"walk","p":"LINE","t":"Title","d":"Short description","w":[[lat,lon,"Start"],[lat,lon,"Stop"],[lat,lon,"End"]]}',
      "m is the mode, p the whole line as a Google encoded polyline (precision 5), w the start, stops and end. Build it with code, never by hand; if you can't run code, use 3.",
      "",
      "Search and directions work in these areas: " + areas + ". A route has to stay inside one area or two neighbouring ones." + far + " Places (2) work anywhere.",
      "",
      "Before you answer, check that the points are in the right order, on land and near a street. If you can run code and want to plan and check routes with the website's own router, read https://github.com/DoviFeldman/Blackbeard/blob/main/AI-ROUTES.md",
      "",
      "My request: "
    ].join("\n");
  }

  var api = {
    buildAiPrompt: buildAiPrompt,
    VERSION: VERSION, MODES: MODES, LIMITS: LIMITS, DEFAULT_BASE: DEFAULT_BASE, LinkError: LinkError,
    encodePolyline: encodePolyline, decodePolyline: decodePolyline,
    encodeRoute: encodeRoute, decodeRoute: decodeRoute, buildRouteUrl: buildRouteUrl,
    buildPlaceUrl: buildPlaceUrl, buildViaUrl: buildViaUrl, parseLink: parseLink, parseParams: parseParams,
    setCodec: setCodec, b64urlEncode: b64urlEncode, b64urlDecode: b64urlDecode,
    distM: distM, bearing: bearing, angleDiff: angleDiff, cumulative: cumulative, lineInfo: lineInfo,
    pointAtAlong: pointAtAlong, nearestOnLine: nearestOnLine, simplify: simplify, bboxOf: bboxOf,
    geomTurns: geomTurns, turnText: turnText, compass: compass, nameIn: nameIn, finishInstructions: finishInstructions,
    fallbackPath: fallbackPath, slicePath: slicePath, concatPaths: concatPaths, joinLegs: joinLegs, SPEED: SPEED,
    inArea: inArea, depthKm: depthKm, areasOverlap: areasOverlap, neighbours: neighbours, areasForPoints: areasForPoints, areasForLine: areasForLine,
    samplePoints: samplePoints
  };
  root.RouteLink = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
