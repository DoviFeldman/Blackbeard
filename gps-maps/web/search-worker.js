/* Local search over a region's index built by graph/build_search.py: addresses, streets,
 * postcodes and named places, matched by word prefixes (one typo allowed when nothing
 * matches exactly) and ranked by how well the name matches, then by distance from the
 * user. Runs in a Web Worker (or on the main thread in old WebViews); nothing leaves
 * the device. Plain ES5 for old WebViews.
 */
(function (root) {
  "use strict";
  var IDX = null;
  var D2R = Math.PI / 180;

  var ABBR = { north: "n", south: "s", east: "e", west: "w", street: "st", avenue: "ave", av: "ave",
    drive: "dr", boulevard: "blvd", road: "rd", place: "pl", court: "ct", parkway: "pkwy", lane: "ln",
    terrace: "ter", expressway: "expy", square: "sq", saint: "st", mount: "mt", plaza: "plz", turnpike: "tpke",
    // Route 35 = Rte 35 = Highway 35 = State Highway 35 (and "NJ 35", "US 9", see tokens())
    highway: "rt", hwy: "rt", route: "rt", rte: "rt",
    northeast: "ne", northwest: "nw", southeast: "se", southwest: "sw",
    first: "1st", second: "2nd", third: "3rd", fourth: "4th", fifth: "5th", sixth: "6th", seventh: "7th",
    eighth: "8th", ninth: "9th", tenth: "10th", eleventh: "11th", twelfth: "12th" };
  // "NJ 35", "US 9", "CR 16": a route when followed by a number
  var ROUTE_PREFIX = { nj: 1, us: 1, ny: 1, il: 1, cr: 1, sr: 1, co: 1, state: 1 };
  // place words ignored at the end of a query ("..., Chicago IL 60606"); the index adds its region's
  var DROP0 = { usa: 1, us: 1 }, DROP = DROP0, DROP2 = {};

  function norm(s) {
    s = String(s || "").toLowerCase();
    if (s.normalize) s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return s.replace(/&/g, " and ").replace(/['\u2019.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }
  function tokens(s) {
    // keep Queens-style house numbers "123-45" together
    var t = norm(String(s || "").replace(/^\s*(\d+)-(\d+[a-z]?)\b/i, "$1h$2")).split(" "), out = [];
    for (var i = 0; i < t.length; i++) {
      if (!t[i]) continue;
      if (ROUTE_PREFIX[t[i]] && /^\d{1,3}[a-z]?$/.test(t[i + 1] || "") && (i > 0 || t.length > 1)) { out.push("rt"); continue; }
      out.push(ABBR[t[i]] || t[i]);
    }
    if (/^\d+h\d+[a-z]?$/.test(out[0] || "")) out[0] = out[0].replace("h", "-");
    return out;
  }
  function dist(aLon, aLat, bLon, bLat) {
    var x = (bLon - aLon) * Math.cos((aLat + bLat) / 2 * D2R), y = bLat - aLat;
    return Math.sqrt(x * x + y * y) * 111195;
  }
  function lev1(a, b) { // edit distance <= 1 ?
    if (a === b) return true;
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    if (la === lb) { // one swap of neighbours ("feild" -> "field")
      for (var x = 0; x < la - 1; x++) if (a.charAt(x) !== b.charAt(x)) {
        if (a.charAt(x) === b.charAt(x + 1) && a.charAt(x + 1) === b.charAt(x) && a.slice(x + 2) === b.slice(x + 2)) return true;
        break;
      }
    }
    var i = 0, j = 0, e = 0;
    while (i < la && j < lb) {
      if (a.charAt(i) === b.charAt(j)) { i++; j++; continue; }
      if (++e > 1) return false;
      if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
    }
    return e + (la - i) + (lb - j) <= 1;
  }
  var DIRS = { n: 1, s: 1, e: 1, w: 1, ne: 1, nw: 1, se: 1, sw: 1 };
  // does query token q match index token t? exact pass: prefix; fuzzy pass: one typo
  function tokMatch(q, t, fuzzy) {
    if (t.lastIndexOf(q, 0) === 0) return true;
    if (!fuzzy || q.length < 4) return false;
    return lev1(q, t) || (t.length > q.length && lev1(q, t.slice(0, q.length)));
  }
  // Every query word matches a word of the name. A direction (N/S/E/W) that is not the last
  // word must be the street's own direction: "1400 S Lake Shore Dr" is never N Lake Shore Dr
  // ("s" would otherwise match "shore"). A name without any direction still matches
  // ("100 N Main St" -> Main Street); then the result is 2 instead of 1 (callers rank it lower).
  function allMatch(qt, tt, fuzzy) {
    var res = 1;
    for (var i = 0; i < qt.length; i++) {
      var q = qt[i], ok = false, j;
      if (DIRS[q] && i < qt.length - 1) {
        var other = false;
        for (j = 0; j < tt.length && !ok; j++) { if (tt[j] === q) ok = true; else if (DIRS[tt[j]]) other = true; }
        if (ok) continue;
        if (other) return false;
        res = 2;
        continue;
      }
      for (j = 0; j < tt.length && !ok; j++) ok = tokMatch(q, tt[j], fuzzy);
      if (!ok) return false;
    }
    return res;
  }
  function noThe(s) { return s.lastIndexOf("the ", 0) === 0 ? s.slice(4) : s; }
  var WP = 0.25; // tierOf() marker for a whole-word name prefix
  // tierOf() marker: the whole typed text, place words included, is the name ("California State
  // University, Long Beach" while "long beach" is a place word): far nearer than a place that only
  // matches what is left without the place words (California State University Los Angeles)
  var EXF = 0.125;
  function wordPrefix(s, q) { return s === q || s.lastIndexOf(q + " ", 0) === 0; }
  function undelta(a) { var out = new Array(a.length), v = 0; for (var i = 0; i < a.length; i++) { v += a[i]; out[i] = v; } return out; }

  // house-number ranges per block (US Census, graph/tiger.py): 9 numbers per block, here made
  // absolute: left from, left to, right from, right to, lon1, lat1, lon2, lat2, postcode index
  function unrange(a) {
    var lf = 0, rf = 0, x = 0, y = 0;
    for (var i = 0; i < a.length; i += 9) {
      lf = a[i] += lf; a[i + 1] += lf;
      rf = a[i + 2] += rf; a[i + 3] += rf;
      a[i + 4] += x; a[i + 5] += y;
      x = a[i + 6] += a[i + 4]; y = a[i + 7] += a[i + 5];
    }
    return a;
  }
  // where house number n would be on its block: [[lon, lat, postcode index], ...], one per
  // place that has such a block (the same street name often exists in several towns)
  function inRanges(a, n) {
    var out = [];
    for (var i = 0; i < a.length; i += 9) for (var side = 0; side < 4; side += 2) {
      var f = a[i + side], t = a[i + side + 1];
      if (!f || n < Math.min(f, t) || n > Math.max(f, t) || (f % 2 === t % 2 && n % 2 !== f % 2)) continue;
      var u = f === t ? 0.5 : 0.05 + 0.9 * (n - f) / (t - f);
      var dx = a[i + 6] - a[i + 4], dy = a[i + 7] - a[i + 5], c = Math.cos(a[i + 5] / 1e5 * D2R);
      var len = Math.sqrt(dx * c * dx * c + dy * dy) || 1, s = side ? -10 : 10; // ~10 m to its side of the street
      var lon = (a[i + 4] + dx * u - dy / len * s / c) / 1e5, lat = (a[i + 5] + dy * u + dx * c / len * s) / 1e5, dup = false;
      for (var k = 0; k < out.length && !dup; k++) dup = dist(out[k][0], out[k][1], lon, lat) < 400;
      if (!dup) out.push([lon, lat, a[i + 8]]);
    }
    return out;
  }

  function decompress(buf) {
    var u8 = new Uint8Array(buf);
    if (u8[0] === 0x1f && u8[1] === 0x8b) {
      if (!root.fflate) throw new Error("gzip decoder missing");
      u8 = root.fflate.gunzipSync(u8);
    }
    return root.fflate && root.fflate.strFromU8 ? root.fflate.strFromU8(u8) : new TextDecoder().decode(u8);
  }

  function load(buffer) {
    var t0 = Date.now();
    var d = JSON.parse(decompress(buffer));
    if (d.v !== 1) throw new Error("unknown search index version");
    var streets = [], pois = [], naddr = 0, nrng = 0, pcSum = {}, pcRng = {};
    for (var i = 0; i < d.streets.length; i++) {
      var s = d.streets[i], sm = s[1], lons = [], lats = [], vlon = 0, vlat = 0;
      for (var k = 0; k < sm.length; k += 2) { vlon += sm[k]; vlat += sm[k + 1]; lons.push(vlon / 1e5); lats.push(vlat / 1e5); }
      var hns = s[2] ? s[2].split(",") : [];
      var st = { name: s[0], toks: tokens(s[0]), lons: lons, lats: lats, hns: hns, hnl: null,
        alat: undelta(s[3]), alon: undelta(s[4]), apc: s[5], rng: s[6] ? unrange(s[6]) : null };
      naddr += hns.length;
      if (st.rng) for (k = 0; k < st.rng.length; k += 9) {
        nrng++;
        var rp = d.pc[st.rng[k + 8]];
        if (!rp) continue;
        var ra = pcRng[rp] || (pcRng[rp] = [0, 0, 0]);
        ra[0] += st.rng[k + 4]; ra[1] += st.rng[k + 5]; ra[2]++;
      }
      for (k = 0; k < hns.length; k++) {
        var pc = d.pc[st.apc[k]];
        if (!pc) continue;
        var acc = pcSum[pc] || (pcSum[pc] = [0, 0, 0]);
        acc[0] += st.alon[k]; acc[1] += st.alat[k]; acc[2]++;
      }
      if (!lons.length && hns.length) { lons.push(st.alon[0] / 1e5); lats.push(st.alat[0] / 1e5); }
      streets.push(st);
    }
    for (i = 0; i < d.pois.length; i++) {
      var p = d.pois[i], cat = d.cats[p[1]] || "";
      if (p[4] === 1) p[4] = p[0]; // brand tag equal to the name
      pois.push({ name: p[0], cat: cat, lon: p[2] / 1e5, lat: p[3] / 1e5, brand: p[4] || "", addr: p[5] || "",
        nn: noThe(tokens(p[0]).join(" ")), nb: p[4] ? noThe(tokens(p[4]).join(" ")) : "",
        toks: tokens(p[0] + " " + (p[4] || "")), extra: tokens(cat + " " + (p[5] || "")) });
    }
    var pcs = {};
    Object.keys(pcRng).forEach(function (pc) { if (!pcSum[pc]) pcSum[pc] = pcRng[pc]; });
    Object.keys(pcSum).forEach(function (pc) { var a = pcSum[pc]; pcs[pc] = [a[0] / a[2] / 1e5, a[1] / a[2] / 1e5, a[2]]; });
    IDX = { streets: streets, pois: pois, pcs: pcs, pc: d.pc, bbox: d.bbox, x: d.x || [], region: d.region || "",
      pcn: d.pcn || [], towns: {} };
    // towns by name, for "100 Main St Freehold" (rank 0 = city, 1 = town, 2 = hamlet, 3 = township, 4 = neighbourhood)
    (d.towns || []).forEach(function (t) {
      var k = noThe(tokens(t[0]).join(" "));
      if (k) (IDX.towns[k] || (IDX.towns[k] = [])).push({ name: t[0], lon: t[1] / 1e5, lat: t[2] / 1e5, rank: t[3] });
    });
    DROP = {};
    Object.keys(DROP0).forEach(function (k) { DROP[k] = 1; });
    DROP2 = {};
    // two-word place names ("miami beach") are dropped as a pair, never one word alone
    (d.drop || ["chicago", "il", "illinois"]).forEach(function (w) { if (/ /.test(w)) DROP2[tokens(w).join(" ")] = 1; else DROP[w] = 1; });
    return { region: IDX.region, streets: streets.length, addresses: naddr, ranges: nrng, places: pois.length, intersections: IDX.x.length / 4,
      postcodes: Object.keys(pcs).length, ms: Date.now() - t0 };
  }

  // "South Wacker Drive" -> "S Wacker Dr"
  // (direction only as the first word, street type only as the last: "West North Avenue" -> "W North Ave")
  var TYPES = { st: 1, ave: 1, dr: 1, blvd: 1, rd: 1, pl: 1, ct: 1, pkwy: 1, ln: 1, ter: 1, rt: 1, expy: 1, sq: 1, way: 1, plz: 1, tpke: 1 };
  // same-name helpers (a bike-share dock or ticket office called "Millennium Park") rank after the real place
  // a transit stop named after the place it serves ("Miami International Airport" Metrorail
  // station) counts as farther than the place itself; "Union Station" is not affected
  var STOP = /^(station|subway entrance|tram stop)$/i;
  function stopW(p) { return STOP.test(p.cat) && !/station|terminal/.test(p.nn) ? 2.5 : 1; }
  // big landmarks count as a bit nearer than a shop or motel with the same words ("Rose Bowl":
  // the stadium before the Rose Bowl Motel), a bare building as a bit farther than the place
  // of the same name ("Wynwood Walls": the attraction, not a building tagged with that name)
  var MAJOR = /^(stadium|university|college|airport|park|museum|attraction|theme park|zoo|aquarium|national park|nature reserve|garden|beach|arena|shopping mall)$/i;
  function catW(p) { return MAJOR.test(p.cat) ? 0.7 : (p.cat === "Building" ? 1.3 : 1); }
  var MINOR = /bike share|bicycle rental|bus stop|stop position|platform|ticket|parking|charging|entrance|artwork|bench|vending|atm|post box|taxi|toilet|drinking water|information/i;
  function short(name) {
    var w = String(name).split(/\s+/), last = w.length - 1;
    return w.map(function (x, i) {
      var a = ABBR[x.toLowerCase()];
      if (!a || w.length < 3 && i === 0 && DIRS[a]) return x;
      if (i === 0 && DIRS[a]) return a.toUpperCase();
      if (i === last && !DIRS[a]) return a.charAt(0).toUpperCase() + a.slice(1);
      return x;
    }).join(" ");
  }
  function nearestSample(st, o) {
    var best = 0, bd = Infinity;
    for (var i = 0; i < st.lons.length; i++) {
      var dd = dist(o.lon, o.lat, st.lons[i], st.lats[i]);
      if (dd < bd) { bd = dd; best = i; }
    }
    return [st.lons[best], st.lats[best], bd];
  }
  // fuzzy pass: every word of the name matches one query word ("millenium park" ~ "millennium park")
  function sameWords(qt, name) {
    var nt = name.split(" ");
    if (nt.length !== qt.length) return false;
    for (var i = 0; i < nt.length; i++) if (!(qt[i] === nt[i] || (qt[i].length >= 4 && lev1(qt[i], nt[i])))) return false;
    return true;
  }
  function tierOf(qn, qt, nn, nb, toks, extra, fuzzy, qfull) {
    if (qfull && qfull !== qn && (nn === qfull || (nb && nb === qfull))) return EXF;
    if (nn === qn || (nb && nb === qn) || (qfull && nn === qfull) || nn === noThe(qn)) return 0;
    if (fuzzy && (sameWords(qt, nn) || (nb && sameWords(qt, nb)))) return 0;
    // whole-word prefix ("Mariano's Fresh Market" for "Mariano's") competes with exact names; see WP below
    if (wordPrefix(nn, qn) || (nb && wordPrefix(nb, qn)) || wordPrefix(nn, noThe(qn))) return WP;
    if (nn.lastIndexOf(qn, 0) === 0 || (nb && nb.lastIndexOf(qn, 0) === 0)) return 1;
    if (allMatch(qt, toks, fuzzy)) {
      // the words in a row ("The Art Institute of Chicago") beat the same words scattered
      var padded = " " + nn + " ";
      // ... and fewer extra words first ("The Art Institute of Chicago" before "School of the Art Institute ...")
      var more = Math.min(9, Math.max(0, nn.replace(/^the /, "").split(" ").length - qt.length)) * 0.01;
      return (padded.indexOf(" " + qn + " ") >= 0 || (qfull && padded.indexOf(" " + qfull + " ") >= 0) ? 1.5 : 2) + more;
    }
    if (extra && allMatch(qt, toks.concat(extra), fuzzy)) return 3;
    return -1;
  }

  // o = {lon, lat} of the user (or the map). Returns {items, addressLike}.
  // "..., Chicago IL 60606" -> drop the city/state words at the end (but keep "Chicago Ave")
  function dropTail(t) {
    t = t.slice();
    for (;;) {
      var n = t.length, last = t[n - 1], zip = /^\d{5}$/.test(last || "");
      if (n > 1 && DROP[last]) t.pop();
      else if (zip && n > 1 && DROP[t[n - 2]]) t.splice(n - 2, 1);
      else if (n > 2 && DROP2[t[n - 2] + " " + last]) t.splice(n - 2, 2);
      else if (zip && n > 3 && DROP2[t[n - 3] + " " + t[n - 2]]) t.splice(n - 3, 2);
      else break;
    }
    return t;
  }
  // street-name words the query didn't mention ("Lower", "Service", "Wicker Park"), ignoring N/S/St/Ave
  // (a street type counts too when the query names one: "1 Wall St" is Wall Street before Wall Street Plaza)
  function extraWords(qt, toks, fuzzy) {
    var extra = 0, qType = false;
    for (var q = 0; q < qt.length; q++) if (TYPES[qt[q]]) qType = true;
    for (var k = 0; k < toks.length; k++) {
      var tk = toks[k];
      if (DIRS[tk] || (TYPES[tk] && !qType)) continue;
      var hit = false;
      for (var m = 0; m < qt.length && !hit; m++) hit = tokMatch(qt[m], tk, fuzzy);
      if (!hit) extra++;
    }
    return extra;
  }
  // the street's own direction: "N Main St", "4th Ave S"
  function dirOf(t) { var l = t[t.length - 1]; return DIRS[t[0]] && t.length > 1 ? t[0] : DIRS[l] ? l : ""; }
  function core(qt) { for (var i = 0; i < qt.length; i++) if (!DIRS[qt[i]] && !TYPES[qt[i]]) return true; return false; }
  function zipText(i) { return (IDX.pcn[i] ? IDX.pcn[i] + " " : "") + IDX.pc[i]; }   // "Lakewood 08701"

  // The town at the end of the typed text ("100 Main St Freehold NJ", "Starbucks Red Bank"):
  // {q: the text before it, at: its middle (the one nearest to o)}, or null.
  var STATE = { nj: 1, ny: 1, pa: 1, md: 1, de: 1, ct: 1, usa: 1, us: 1 }, TOWN = ["City", "Town", "Town", "Town"];
  function townWords(q) {
    var w = norm(q).split(" ");
    while (w.length > 1 && (STATE[w[w.length - 1]] || (w.length > 2 && /^\d{5}$/.test(w[w.length - 1])))) w.pop();
    return w;
  }
  function townOf(q, o) {
    var w = townWords(q), n = w.length;
    for (var len = Math.min(3, n - 1); len > 0; len--) {
      var l = IDX.towns[tokens(w.slice(n - len, n).join(" ")).join(" ")], best = null, bd = Infinity;
      (l || []).forEach(function (t) { var d = dist(o.lon, o.lat, t.lon, t.lat) + (t.rank === 3 ? 10000 : 0); if (d < bd) { bd = d; best = t; } });   // the town before the township around it
      // "100 Newark" is a house number on a street called Newark, not a place in Newark
      if (best && !(n - len === 1 && /^\d/.test(w[0]))) return { q: w.slice(0, n - len).join(" "), at: best, away: bd };
    }
    return null;
  }
  // o = {lon, lat} of the user (or the map). Returns {items, addressLike}. When the text ends with
  // the name of a town, what is in or near that town comes first, however far it is from the user.
  function search(q, o, limit) {
    // an address with the state written out ("150 Norwood Ave Long Branch New Jersey")
    if (/^\s*\d+\S*\s+\S+\s/.test(q)) q = q.replace(/[\s,]+(new jersey|connecticut|pennsylvania|maryland|delaware)[\s,]*(\d{5})?\s*$/i, " $2");
    var r = searchTown(q, o, limit), w = q.trim().split(/[\s,]+/);
    // an address with a neighbourhood or town the map does not know: without its last words
    for (var n = w.length - 1; !r.items.length && r.addressLike && n >= 3 && n >= w.length - 4; n--) {
      var s = searchTown(w.slice(0, n).join(" "), o, limit);
      if (s.items.some(function (it) { return it.kind === "address" && it.tier < 1; })) return s;
    }
    return r;
  }
  function searchTown(q, o, limit) {
    var r = search1(q, o, limit), own = IDX.towns[noThe(tokens(townWords(q).join(" ")).join(" "))];
    // the text is a town: the town itself first
    own = (own || []).filter(function (t) { return t.rank < 4; }).map(function (t) {
      return { name: t.name, sub: TOWN[t.rank], lon: t.lon, lat: t.lat, kind: "town", rank: t.rank, dist: dist(o.lon, o.lat, t.lon, t.lat) };
    }).sort(function (a, b) { return a.dist + (a.rank === 3 ? 10000 : 0) - b.dist - (b.rank === 3 ? 10000 : 0); });
    own = own.filter(function (t, i) { return t.rank !== 3 || !own.some(function (x) { return x.rank < 3 && dist(t.lon, t.lat, x.lon, x.lat) < 10000; }); }).slice(0, 3);
    if (own.length) {
      own.forEach(function (t, i) { t.tier = -1 + i / 100; });
      return { items: own.concat(r.items.filter(function (it) { return !own.some(function (x) { return x.name === it.name && dist(x.lon, x.lat, it.lon, it.lat) < 3000 && /^(city|town|village|hamlet)$/i.test(it.sub); }); })).slice(0, limit || 12), addressLike: r.addressLike };
    }
    var t = townOf(q, o);
    // already in that town (or city): the nearest good match is right
    if (!t || (t.away < (t.at.rank ? 1500 : 20000) && r.items.length && r.items[0].tier < 2)) return r;
    // the whole text is a name ("Hotel Princeton", "Lake Hopatcong"): keep that
    if (r.items.length && r.items[0].tier < 1 && norm(r.items[0].name).indexOf(norm(q)) >= 0) return r;
    var reach = t.at.rank ? 8000 : 15000, r2 = search1(t.q, t.at, limit);
    // (when the whole text found nothing: also the street without that number, or a rougher match)
    var there = r2.items.filter(function (it) { return it.tier < (r.items.length ? 2 : 5) && it.dist < reach; });
    if (!there.length && !r.items.length && /^\d+[a-z]? /.test(t.q)) {
      there = search1(t.q.replace(/^\S+ /, ""), t.at, limit).items.filter(function (it) { return it.kind === "street" && it.tier < 2 && it.dist < reach; }).slice(0, 2);
      there.forEach(function (it) { it.sub = "Street (number " + t.q.split(" ")[0] + " is not in the map data)"; });
    }
    if (!there.length) return r;
    there.forEach(function (it, i) { it.dist = dist(o.lon, o.lat, it.lon, it.lat); it.tier = -1 + i / 100; });
    var rest = r.items.filter(function (it) { return !there.some(function (x) { return x.name === it.name && dist(x.lon, x.lat, it.lon, it.lat) < 60; }); });
    return { items: there.concat(rest).slice(0, limit || 12), addressLike: r.addressLike || r2.addressLike };
  }
  function search1(q, o, limit) {
    if (!IDX) throw new Error("search index not loaded");
    limit = limit || 12;
    var qt = dropTail(tokens(q)), qfull = norm(q).split(" ").map(function (t) { return ABBR[t] || t; }).join(" ");
    var res = [], addressLike = false;
    if (!qt.length) return { items: [], addressLike: false };
    var qn = qt.join(" ");
    // postcode
    if (qt.length === 1 && /^\d{5}$/.test(qt[0])) {
      addressLike = true;
      var pc = IDX.pcs[qt[0]];
      if (pc) res.push({ name: qt[0], sub: "ZIP code" + (IDX.pcn[IDX.pc.indexOf(qt[0])] ? ", " + IDX.pcn[IDX.pc.indexOf(qt[0])] : ""), lon: pc[0], lat: pc[1], kind: "postcode", tier: 0 });
    }
    // house number + street
    var hn = /^\d+(-\d+)?[a-z]?$/.test(qt[0]) && qt.length > 1 ? qt[0] : null;
    if (hn) addressLike = true;
    var stq = hn ? qt.slice(1).filter(function (t) { return !/^\d{5}$/.test(t); }) : null;
    // a ZIP code typed after the street picks the right one of several towns
    var qz = hn && /^\d{5}$/.test(qt[qt.length - 1]) && qt.length > 2 ? qt[qt.length - 1] : "";
    for (var pass = 0; pass < 2 && hn && !res.length; pass++) {
      var fuzzy = pass === 1;
      for (var i = 0; i < IDX.streets.length; i++) {
        var st = IDX.streets[i], am;
        if (!(st.hns.length || st.rng) || !(am = allMatch(stq, st.toks, fuzzy))) continue;
        var all = [], near = -1, nd = Infinity, nkm = Infinity, n0 = parseInt(hn, 10);
        for (var k = 0; k < st.hns.length; k++) {
          var h = st.hns[k].toLowerCase();
          if (h === hn) { all.push(k); continue; }      // one per town with this address
          var n = parseInt(h, 10), off = Math.abs(n - n0);
          if (isNaN(n) || n % 2 !== n0 % 2 || off > nd) continue;
          var km = dist(o.lon, o.lat, st.alon[k] / 1e5, st.alat[k] / 1e5);
          if (off < nd || km < nkm) { nd = off; near = k; nkm = km; }
        }
        // words of the street name the query didn't mention ("Lower", "Service") rank it lower
        var extra = extraWords(stq, st.toks, fuzzy);
        // no such number in OpenStreetMap at this spot: its place on the block from the Census ranges
        var est = st.rng && /^\d+[a-z]?$/.test(hn) ? inRanges(st.rng, n0) : [];
        for (k = 0; k < est.length; k++) {
          var e = est[k], ez = IDX.pc[e[2]];
          if (all.some(function (x) { return dist(e[0], e[1], st.alon[x] / 1e5, st.alat[x] / 1e5) < 600; })) continue;
          res.push({ est: 1, zip: ez, dir: dirOf(st.toks), name: hn + " " + short(st.name), sub: "Address (approximate)" + (ez ? ", " + zipText(e[2]) : ""), lon: e[0], lat: e[1],
            kind: "address", w: 1.5,
            tier: (fuzzy ? 1 : 0) /* misspelled street: a mapped address first */ + (extra ? 1 : 0) + (am === 2 ? 1 : 0) + (qz && ez && ez !== qz ? 0.5 : 0) });
        }
        var exact = all.length > 0, hits = exact ? all : (near >= 0 && nd <= 60 ? [near] : []);
        for (k = 0; k < hits.length; k++) {
          var idx = hits[k], zip = IDX.pc[st.apc[idx]];
          res.push({ exact: exact, zip: zip, dir: dirOf(st.toks), name: st.hns[idx] + " " + short(st.name), sub: (exact ? "Address" : "Nearest number on this street") + (zip ? ", " + zipText(st.apc[idx]) : ""),
            lon: st.alon[idx] / 1e5, lat: st.alat[idx] / 1e5, kind: "address", tier: (exact ? 0 : 2) + (extra ? 1 : 0) + (am === 2 ? 1 : 0) + (qz && zip && zip !== qz ? 0.5 : 0) });
        }
      }
    }
    // the same address under another spelling of the street ("S Lake Shore Dr" in the Census, "S DuSable
    // Lake Shore Dr" on the map), or a rough estimate in the same ZIP code: the mapped one only. "100 N Main St" and "100 S Main St" stay two.
    var exacts = res.filter(function (r) { return r.exact; });
    res = res.filter(function (r) {
      return !r.est || !exacts.some(function (x) { return !(r.dir && x.dir && r.dir !== x.dir) &&
        ((r.zip && r.zip === x.zip) || dist(r.lon, r.lat, x.lon, x.lat) < 1000); });
    });
    // a number together with words that are a street name also counts as an address
    if (!addressLike && /\d/.test(qn)) {
      var words = qt.filter(function (t) { return !/^\d+(-\d+)?[a-z]?$/.test(t); });
      if (words.length) for (i = 0; i < IDX.streets.length && !addressLike; i++) if (allMatch(words, IDX.streets[i].toks, false)) addressLike = true;
    }
    // places and streets by name
    for (pass = 0; pass < 2 && res.filter(function (r) { return r.kind !== "address" && r.kind !== "postcode"; }).length === 0; pass++) {
      fuzzy = pass === 1;
      // a chain ("Home Depot", "Mariano's"): every branch counts as an exact match, nearest first,
      // whether it is called "The Home Depot" or "Mariano's Fresh Market"
      var chain = false, qb = noThe(qn);
      for (i = 0; i < IDX.pois.length && !chain; i++) if (IDX.pois[i].nb === qb) chain = true;
      for (i = 0; i < IDX.pois.length; i++) {
        var p = IDX.pois[i];
        if (chain && (wordPrefix(p.nn, qb) || wordPrefix(p.nb, qb))) {
          // only the brand matches ("Rebecca Stafford Student Center", brand Monmouth University):
          // counts as farther than a place that has the name itself
          res.push({ name: p.name, sub: [p.cat, p.addr].filter(Boolean).join(", "), lon: p.lon, lat: p.lat, kind: "place",
            tier: 0, w: (MINOR.test(p.cat) ? 3 : 1) * (wordPrefix(p.nn, qb) ? 1 : 3) });
          continue;
        }
        var t = tierOf(qn, qt, p.nn, p.nb, p.toks, p.extra, fuzzy, qfull);
        if (t < 0) continue;
        res.push({ name: p.name, sub: [p.cat, p.addr].filter(Boolean).join(", "), lon: p.lon, lat: p.lat, kind: "place",
          tier: (t === WP || t === EXF ? 0 : t) + (fuzzy ? 4 : 0), w: (t === WP ? 4 : t === EXF ? 0.1 : 1) * (MINOR.test(p.cat) ? 3 : 1) * stopW(p) * catW(p) });
      }
      if (!hn) for (i = 0; i < IDX.streets.length; i++) {
        st = IDX.streets[i];
        if (!st.lons.length) continue;
        t = tierOf(qn, qt, st.toks.join(" "), "", st.toks, null, fuzzy);
        if (t < 0) continue;
        var ns = nearestSample(st, o);
        res.push({ name: st.name, sub: "Street", lon: ns[0], lat: ns[1], kind: "street",
          tier: t + (fuzzy ? 4 : 0) + (t > 0 ? Math.min(0.5, 0.25 * extraWords(qt, st.toks, fuzzy)) : 0) });
      }
    }
    // the street is known but has no house numbers near that one in the map data (common outside
    // big cities): offer the street itself, nearest part first, and say so
    if (hn && !res.length) {
      for (pass = 0; pass < 2 && !res.length; pass++) {
        fuzzy = pass === 1;
        for (i = 0; i < IDX.streets.length; i++) {
          st = IDX.streets[i];
          if (!st.lons.length || !(am = allMatch(stq, st.toks, fuzzy))) continue;
          var ns0 = nearestSample(st, o), ex0 = extraWords(stq, st.toks, fuzzy);
          res.push({ name: short(st.name), sub: "Street (number " + hn + " is not in the map data)", lon: ns0[0], lat: ns0[1],
            kind: "street", tier: 3 + (ex0 ? 1 : 0) + (am === 2 ? 1 : 0) + (fuzzy ? 4 : 0) });
        }
      }
    }
    // intersections: "Clark and Division", "Damen & North", "Halsted / Fullerton", "Clark @ Lake"
    var raw = String(q).replace(/\s*(&|@|\/|\+)\s*/g, " and ");
    var it = dropTail(tokens(raw)), cut = it.indexOf("and");
    if (!hn && cut > 0 && cut < it.length - 1) {
      var left = it.slice(0, cut), right = it.slice(cut + 1);
      for (pass = 0; pass < 2; pass++) {
        fuzzy = pass === 1;
        var A = {}, B = {}, na = 0, nb = 0;
        for (i = 0; i < IDX.streets.length; i++) {
          var tk = IDX.streets[i].toks;
          // "North Ave" (only direction/type words) means W North Ave, not N Milwaukee Ave
          if (allMatch(left, tk, fuzzy) && (core(left) || !extraWords(left, tk, fuzzy))) { A[i] = 1; na++; }
          if (allMatch(right, tk, fuzzy) && (core(right) || !extraWords(right, tk, fuzzy))) { B[i] = 1; nb++; }
        }
        var found = 0, X = IDX.x;
        if (na && nb) for (i = 0; i < X.length; i += 4) {
          var a = X[i], b = X[i + 1];
          if (!((A[a] && B[b]) || (A[b] && B[a]))) continue;
          var sa = A[a] && B[b] ? a : b, sb = sa === a ? b : a;
          res.push({ name: short(IDX.streets[sa].name) + " & " + short(IDX.streets[sb].name), sub: "Intersection",
            lon: X[i + 2] / 1e5, lat: X[i + 3] / 1e5, kind: "intersection",
            tier: (fuzzy ? 4 : 0) + Math.min(1, 0.25 * (extraWords(left.concat(right), IDX.streets[sa].toks, fuzzy) +
              extraWords(left.concat(right), IDX.streets[sb].toks, fuzzy))) });
          found++;
        }
        if (found) break;
      }
    }
    for (i = 0; i < res.length; i++) res[i].dist = dist(o.lon, o.lat, res[i].lon, res[i].lat);
    // same tier: nearest first, where a longer name or a minor feature (bike dock, ticket office) counts
    // as farther, so a far "Mariano's" loses to a near "Mariano's Fresh Market" but a near
    // "Millennium Park Plaza" doesn't beat Millennium Park itself
    res.sort(function (a, b) { return a.tier - b.tier || a.dist * (a.w || 1) - b.dist * (b.w || 1); });
    // the same place twice (node + building), same name within 60 m
    var out = [];
    for (i = 0; i < res.length && out.length < limit; i++) {
      var dup = false;
      for (k = 0; k < out.length && !dup; k++) dup = out[k].name === res[i].name && dist(out[k].lon, out[k].lat, res[i].lon, res[i].lat) < 60;
      if (!dup) out.push(res[i]);
    }
    return { items: out, addressLike: addressLike };
  }

  var api = { load: load, search: search, tokens: tokens };
  root.GPSSearch = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  var isWorker = typeof WorkerGlobalScope !== "undefined" && root instanceof WorkerGlobalScope;
  if (isWorker) {
    root.onmessage = function (ev) {
      var m = ev.data || {};
      try {
        if (m.type === "load") root.postMessage({ type: "loaded", stats: load(m.buffer) });
        else if (m.type === "search") root.postMessage({ type: "search", id: m.id, ok: true, result: search(m.q, m.origin, m.limit) });
      } catch (err) {
        root.postMessage({ type: m.type === "load" ? "loaded" : "search", id: m.id, ok: false, error: String(err && err.message || err) });
      }
    };
  }
})(typeof self !== "undefined" ? self : this);
