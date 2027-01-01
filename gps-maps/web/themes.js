/* Themes: looks for the whole app (map, cards, buttons, fonts). "" = the original look.
 * A theme is a set of colours for the map (m) plus a block of rules in themes.css
 * (body.t-<id>). The map styles are built here for both tile sources (OpenFreeMap and
 * PMTiles); the rings that follow the shore are drawn by water-worker.js.
 * Everything stays on the device: the choice is kept in localStorage "gpsmaps.theme".
 * To add a theme: add it to LIST, add its body.t-<id> block to themes.css.
 */
(function () {
  "use strict";
  const KEY = "gpsmaps.theme";

  // m: land, water (deep), bands [[colour, metres from the shore, line width]], contour [colour, width],
  // shore [colour, width, dashes], park, sand, bld, bldLine, minor/major roads, cas (road edges),
  // label + halo, wl (water names), route + rc (its edge), rw/rcw (widths). *Pat = pattern names.
  const LIST = [
    { id: "chart", name: "Admiralty", f: "Libre Caslon Text", fd: "IM Fell English", card: "#fdf6dc",
      m: { land: "#f2dfa6", water: "#fbfdfa", bands: [["#8fcbdc", 0], ["#b4dde7", 130], ["#d6edf0", 330], ["#fbfdfa", 620]], contour: ["#4c93a8", 0.8], shore: ["#3b3a2c", 1.3], park: "#cfd59a", sand: "#f8edc4", bld: "#e2c77f", bldLine: "#b79a55", minor: "#fdf5d6", major: "#fffbe8", cas: "#c2a662", label: "#3b3a2c", halo: "#f7e9bd", wl: "#1d6277", route: "#c4187c", rc: "#ffffff", rw: 5 } },
    { id: "moon", name: "Moonwater", f: "Instrument Sans", fd: "Marcellus", dark: 1, bottom: 1, card: "#122728",
      m: { land: "#15292a", water: "#0a1a1b", bands: [["#1d4442", 0], ["#143331", 70], ["#0e2526", 190], ["#0a1a1b", 420]], shore: ["#3d6d66", 0.8], park: "#1b3a33", sand: "#2a4540", bld: "#203a3a", bldLine: "#2f5250", minor: "#2f5150", major: "#4a7671", cas: "#15292a", label: "#cfe2d4", halo: "#122324", wl: "#8cc4b7", route: "#f6f3cf", rc: "#0d1f20", rw: 5, glow: "#dfe8a8" } },
    { id: "wood", name: "Woodblock", f: "Shippori Mincho", fd: "Shippori Mincho", card: "#f5f2ea",
      m: { land: "#e6e4dc", water: "#16335b", bands: [["#b9d0d6", 0], ["#8db4c4", 90], ["#5d8fae", 220], ["#356594", 420], ["#1f4577", 720], ["#16335b", 1100]], contour: ["#f3eee4", 0.9], shore: ["#1a2a40", 1.6], park: "#9fb08a", sand: "#efe3c2", bld: "#cfcfca", bldLine: "#8b93a0", minor: "#f8f6f0", major: "#f8f6f0", cas: "#a9aeb4", label: "#1a2a40", halo: "#eeece5", wl: "#f3eee4", wh: "#16335b", wl2: "#16335b", wh2: "#b9d0d6", route: "#d93a22", rc: "#f8f6f0", rw: 5.5 } },
    { id: "field", name: "Field Guide", f: "Nunito Sans", fd: "Young Serif", card: "#fbfdf4",
      m: { land: "#eff3e3", water: "#b5d3d6", bands: [["#d3e6e2", 0], ["#c3dddc", 120], ["#b5d3d6", 300]], shore: ["#6d9a94", 1.1], park: "#8dbb74", parkPat: "leaf", sand: "#f0e6b8", bld: "#dde5cd", bldLine: "#c5d2b2", minor: "#ffffff", major: "#ffffff", cas: "#cbd7b8", label: "#24452f", halo: "#f3f7e8", wl: "#2f6a6e", route: "#7a1f5c", rc: "#ffffff", rw: 5.5 } },
    { id: "stitch", name: "Sashiko", f: "Zen Maru Gothic", fd: "Zen Maru Gothic", dark: 1, bottom: 1, card: "#f4f1e9",
      m: { land: "#27406a", landPat: "weave", water: "#1a2c4b", waterPat: "seigaiha", bands: [], shore: ["#f4f1e9", 1.8, [2.2, 1.6]], park: "#2c5468", parkPat: "cross", sand: "#4a628a", bld: "#304c79", bldLine: "#3a5888", minor: "#8ea5c9", major: "#e9e6dc", stitch: 1, cas: "#6f8abb", label: "#f4f1e9", halo: "#22395f", wl: "#f4f1e9", wh: "#1a2c4b", route: "#ff5a48", rc: "#1a2c4b", rw: 5.5, dash: [2.1, 0.9] } },
    { id: "riso", name: "Two-Ink", f: "Familjen Grotesk", fd: "Dela Gothic One", card: "#fdfcf8",
      m: { land: "#fdfcf8", water: "#b9c3f0", waterPat: "dotsB", bands: [], shore: ["#1f3bb8", 2], river: "#8a9be6", park: "#fff1b8", parkPat: "lines", sand: "#ffe9a8", bld: "#ffb3c6", bldPat: "dotsP", bldLine: "#ff5c86", minor: "#fdfcf8", major: "#fdfcf8", cas: "#ff9db6", label: "#1f3bb8", halo: "#fdfcf8", wl: "#1f3bb8", wh: "#fdfcf8", route: "#1f3bb8", rc: "#ffd91a", rw: 6, rcw: 7 } },
    { id: "glass", name: "Prairie Glass", f: "Josefin Sans", fd: "Josefin Sans", card: "#faf5de",
      m: { land: "#f3efd6", water: "#a5cbc8", bands: [["#e4efe0", 0], ["#d3e6db", 160], ["#bcd9d2", 420], ["#a5cbc8", 800]], contour: ["#2a2a22", 1.1], shore: ["#22221c", 2.6], park: "#7fa650", sand: "#edd07a", bld: "glass", bldLine: "#2a2a22", minor: "#f3efd6", major: "#fffbe6", cas: "#6b6a55", label: "#22221c", halo: "#f7f3dc", wl: "#22463f", route: "#b3201f", rc: "#22221c", rw: 5, rcw: 3.5 } },
    { id: "china", name: "Porcelain", f: "Hanken Grotesk", fd: "Libre Caslon Display", bottom: 1, card: "#ffffff",
      m: { land: "#ffffff", water: "#2546bd", bands: [["#dfe6fa", 0], ["#b5c4f1", 60], ["#7e95e2", 170], ["#4866cf", 360], ["#2546bd", 640]], shore: ["#1233a6", 1], park: "#e6ecfb", sand: "#f3f5fc", bld: "#f3f5fa", bldLine: "#d3daeb", minor: "#dfe5f3", major: "#c4cfe9", cas: "#ffffff", label: "#1233a6", halo: "#ffffff", wl: "#ffffff", wh: "#2546bd", wl2: "#1233a6", wh2: "#dfe6fa", route: "#0b1f73", rc: "#ffffff", rw: 5 } },
    { id: "noir", name: "Noir", f: "Instrument Sans", fd: "Bodoni Moda", dark: 1, card: "#000000",
      m: { land: "#0b0b0b", water: "#000000", bands: [["#000000", 0], ["#000000", 45], ["#000000", 125], ["#000000", 255], ["#000000", 465], ["#000000", 775], ["#000000", 1220]], contour: ["#3c3c3c", 0.8], shore: ["#ffffff", 1.2], park: "#1b1b1b", sand: "#2a2a2a", bld: "#262626", bldPat: "win", bldLine: "#4d4d4d", minor: "#6a6a6a", major: "#a8a8a8", cas: "#4d4d4d", label: "#ffffff", halo: "#0b0b0b", wl: "#d0d0d0", route: "#ffffff", rc: "#000000", rw: 6, rcw: 5, glow: "#ffffff", thin: 1 } },
    { id: "engr", name: "Engraver", f: "Cormorant Garamond", fd: "IM Fell English SC", card: "#ffffff",
      m: { land: "#ffffff", water: "#ffffff", bands: [["#ffffff", 0], ["#ffffff", 25, 1.1], ["#ffffff", 45, 1], ["#ffffff", 68, 1], ["#ffffff", 95, 0.9], ["#ffffff", 125, 0.9], ["#ffffff", 162, 0.8], ["#ffffff", 205, 0.8], ["#ffffff", 255, 0.7], ["#ffffff", 315, 0.7], ["#ffffff", 385, 0.6], ["#ffffff", 465, 0.6], ["#ffffff", 555, 0.5], ["#ffffff", 655, 0.5], ["#ffffff", 775, 0.5], ["#ffffff", 905, 0.4], ["#ffffff", 1050, 0.4], ["#ffffff", 1220, 0.4]], contour: ["#000000", 0.8], shore: ["#000000", 2], river: "#777777", park: "#ffffff", parkPat: "stip", sand: "#ffffff", bld: "#ffffff", bldPat: "hatch", bldLine: "#000000", minor: "#ffffff", major: "#ffffff", cas: "#777777", label: "#000000", halo: "#ffffff", wl: "#000000", wh: "#ffffff", route: "#000000", rc: "#ffffff", rw: 7, rcw: 7, light: 0.2, big: 1.12 } },
    { id: "bit", name: "One-Bit", f: "Jersey Pixel", fd: "Jersey Pixel", card: "#ffffff",
      m: { land: "#ffffff", water: "#bbbbbb", waterPat: "x50", bands: [], shore: ["#000000", 2], river: "#000000", park: "#ffffff", parkPat: "x25", sand: "#ffffff", bld: "#ffffff", bldPat: "x12", bldLine: "#000000", minor: "#ffffff", major: "#ffffff", cas: "#000000", label: "#000000", halo: "#ffffff", wl: "#000000", wh: "#ffffff", route: "#000000", rc: "#ffffff", rw: 8, rcw: 6, inl: ["#ffffff", 4, [1.5, 1.5]], flat: 1, big: 1.25 } },
    { id: "blank", name: "Blank", f: "Hanken Grotesk", fd: "Hanken Grotesk", bottom: 1, card: "#ffffff",
      m: { land: "#ffffff", water: "#f1f1f1", bands: [], shore: ["#000000", 1], river: "#dddddd", park: "#f8f8f8", sand: "#ffffff", bld: "#ffffff", bldLine: "#e4e4e4", minor: "#d2d2d2", major: "#8a8a8a", cas: "#d2d2d2", label: "#000000", halo: "#ffffff", wl: "#000000", route: "#000000", rc: "#ffffff", rw: 8, rcw: 6, thin: 1, light: 0.35 } }
  ];
  // colours of the original look, only for its preview in the picker
  const ORIGINAL = { id: "", name: "Original", m: { land: "#f8f4f0", water: "#9ebdff", bands: [], shore: ["#9ebdff", 1], park: "#d8e8c8", minor: "#ffffff", major: "#ffeeaa", cas: "#e0d8cc", route: "#4285f4", rc: "#1557b0" } };

  const get = (id) => LIST.filter((t) => t.id === id)[0] || null;

  // ---------- patterns (drawn at twice their size) ----------
  function pattern(n, m) {
    const c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true });
    const size = (w, h, bg) => { c.width = w; c.height = h; g.fillStyle = bg; g.fillRect(0, 0, w, h); };
    const line = (x1, y1, x2, y2) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); };
    const disc = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    if (n === "seigaiha") {
      size(64, 32, m.water); g.strokeStyle = "rgba(244,241,233,.3)"; g.lineWidth = 2; g.setLineDash([5, 4]);
      for (let r = -1; r < 4; r++) for (let x = -1; x < 3; x++) {
        const X = x * 64 + (r % 2 ? 32 : 0), Y = r * 16 + 32;
        g.fillStyle = m.water; disc(X, Y, 32);
        [31, 20, 9].forEach((q) => { g.beginPath(); g.arc(X, Y, q, Math.PI, 2 * Math.PI); g.stroke(); });
      }
    } else if (n === "weave") {
      size(8, 8, m.land); g.fillStyle = "rgba(255,255,255,.045)"; g.fillRect(0, 0, 4, 4); g.fillRect(4, 4, 4, 4);
      g.fillStyle = "rgba(0,0,0,.07)"; g.fillRect(4, 0, 4, 2);
    } else if (n === "cross") {
      size(28, 28, m.park); g.strokeStyle = "rgba(244,241,233,.6)"; g.lineWidth = 2.4; g.lineCap = "round";
      [[7, 7], [21, 21]].forEach((p) => { line(p[0] - 4, p[1], p[0] + 4, p[1]); line(p[0], p[1] - 4, p[0], p[1] + 4); });
    } else if (n === "leaf") {
      size(52, 52, m.park);
      [[13, 13, 0.5], [39, 39, -0.6]].forEach((p) => {
        g.save(); g.translate(p[0], p[1]); g.rotate(p[2]); g.fillStyle = "#6fa259"; g.beginPath(); g.moveTo(0, -10);
        g.quadraticCurveTo(9, 0, 0, 10); g.quadraticCurveTo(-9, 0, 0, -10); g.fill();
        g.strokeStyle = "#b9dba4"; g.lineWidth = 1.5; line(0, -7, 0, 13); g.restore();
      });
    } else if (n === "dotsB" || n === "dotsP") {
      const w = n === "dotsB" ? 14 : 10; size(w, w, m.land); g.fillStyle = n === "dotsB" ? "#8a9be6" : "#ff7c9e";
      [[0, 0], [w, 0], [0, w], [w, w], [w / 2, w / 2]].forEach((p) => disc(p[0], p[1], w * 0.27));
    } else if (n === "lines" || n === "hatch") {
      size(12, 12, n === "lines" ? m.park : m.bld); g.strokeStyle = n === "lines" ? "#ffd91a" : "#000"; g.lineWidth = n === "lines" ? 4 : 1.3;
      (n === "lines" ? [-12, 0, 12] : [-12, -6, 0, 6, 12]).forEach((o) => line(o - 2, 14, o + 14, -2));
    } else if (n === "stip") {
      size(36, 36, m.park); g.fillStyle = "#000";
      [[5, 6, 1.5], [17, 3, 1.1], [28, 9, 1.6], [10, 18, 1.2], [22, 20, 1.6], [33, 24, 1.1], [4, 30, 1.5], [16, 31, 1.2], [27, 32, 1.4]].forEach((p) => disc(p[0], p[1], p[2]));
    } else if (n === "win") {
      size(20, 24, "#0b0b0b"); g.fillStyle = "#fff"; g.fillRect(4, 4, 4, 7); g.fillRect(14, 16, 3, 6); g.fillStyle = "#777"; g.fillRect(14, 4, 3, 6);
    } else if (n === "x50" || n === "x25" || n === "x12") {
      const M = { x50: ["10", "01"], x25: ["1000", "0000", "0010", "0000"], x12: ["10000000", "00000000", "00000000", "00000000", "00001000", "00000000", "00000000", "00000000"] }[n];
      size(M[0].length * 4, M.length * 4, "#fff"); g.fillStyle = "#000";
      M.forEach((r, y) => { for (let x = 0; x < r.length; x++) if (r[x] === "1") g.fillRect(x * 4, y * 4, 4, 4); });
    } else if (n === "gm-dot") {       // a place
      size(18, 18, "rgba(0,0,0,0)"); g.fillStyle = m.halo; disc(9, 9, 8); g.fillStyle = m.label; disc(9, 9, 5);
    } else if (n === "gm-oneway") {    // one-way street arrow (points right)
      size(36, 20, "rgba(0,0,0,0)"); g.strokeStyle = m.label; g.lineWidth = 2.6; g.lineCap = "round"; g.lineJoin = "round";
      line(4, 10, 30, 10); g.beginPath(); g.moveTo(23, 3.5); g.lineTo(31, 10); g.lineTo(23, 16.5); g.stroke();
    } else return null;
    return g.getImageData(0, 0, c.width, c.height);
  }

  // ---------- map style ----------
  // Where each kind of thing is in the two tile schemas: OpenMapTiles (OpenFreeMap) and Protomaps.
  const inn = (key, list) => ["match", ["get", key], list, true, false];
  const isLine = ["==", ["geometry-type"], "LineString"], isPoly = ["==", ["geometry-type"], "Polygon"], isPoint = ["==", ["geometry-type"], "Point"];
  const and = function () { return ["all"].concat(Array.prototype.slice.call(arguments)); };
  const SCHEMA = {
    omt: {
      park: [["park", null], ["landcover", inn("class", ["grass", "wood"])], ["landuse", inn("class", ["cemetery"])]],
      sand: ["landcover", inn("class", ["sand"])],
      runway: ["aeroway", isLine], airport: ["aeroway", isPoly],
      water: ["water", null], river: ["waterway", isLine], pier: ["transportation", isPoly],
      roads: "transportation",
      path: inn("class", ["path", "track"]), minor: inn("class", ["minor", "service", "busway"]), mid: inn("class", ["tertiary"]),
      sec: inn("class", ["secondary"]), major: inn("class", ["primary", "trunk", "motorway"]), rail: inn("class", ["rail", "transit"]),
      bld: ["building", ["!=", ["get", "hide_3d"], true]], height: ["coalesce", ["get", "render_height"], 6],
      oneway: ["==", ["get", "oneway"], 1], names: ["transportation_name", isLine], bigNames: inn("class", ["primary", "secondary", "tertiary", "trunk", "motorway"]),
      wname: "water_name", border: ["boundary", ["<=", ["get", "admin_level"], 4]],
      poi: ["poi", ["any", ["<=", ["get", "rank"], 8], ["all", [">=", ["zoom"], 16.5], ["<=", ["get", "rank"], 25]], [">=", ["zoom"], 17.5]]],
      place: "place", hood: inn("class", ["neighbourhood", "suburb", "quarter"]), town: inn("class", ["town", "village"]), city: inn("class", ["city"]), region: inn("class", ["state", "country"])
    },
    pm: {
      park: [["landcover", inn("kind", ["grassland", "forest"])], ["landuse", inn("kind", ["park", "national_park", "nature_reserve", "forest", "wood", "grass", "golf_course", "cemetery", "garden", "recreation_ground", "protected_area"])]],
      sand: ["landuse", inn("kind", ["beach", "sand"])],
      runway: ["roads", inn("kind_detail", ["runway", "taxiway"])], airport: ["landuse", inn("kind", ["aerodrome", "runway"])],
      water: ["water", isPoly], river: ["water", isLine], pier: ["landuse", inn("kind", ["pier"])],
      roads: "roads",
      path: inn("kind", ["path"]), minor: and(inn("kind", ["minor_road"]), ["!=", ["get", "kind_detail"], "tertiary"]), mid: ["==", ["get", "kind_detail"], "tertiary"],
      sec: ["==", ["get", "kind_detail"], "secondary"], major: and(inn("kind", ["major_road", "highway"]), ["!", inn("kind_detail", ["secondary", "tertiary"])]), rail: inn("kind", ["rail"]),
      bld: ["buildings", inn("kind", ["building", "building_part"])], height: ["coalesce", ["get", "height"], 6],
      oneway: ["==", ["get", "oneway"], "yes"], names: ["roads", and(isLine, inn("kind", ["minor_road", "major_road", "highway"]))], bigNames: inn("kind", ["major_road", "highway"]),
      wname: "water", border: ["boundaries", null],
      poi: ["pois", [">=", ["zoom"], ["+", ["coalesce", ["get", "min_zoom"], 16], 0]]],
      place: "places", hood: inn("kind", ["neighbourhood", "macrohood"]), town: and(inn("kind", ["locality"]), ["!", inn("kind_detail", ["city"])]), city: and(inn("kind", ["locality"]), inn("kind_detail", ["city"])), region: inn("kind", ["country", "region"])
    }
  };
  const NAME = ["coalesce", ["get", "name:en"], ["get", "name"]];
  // line widths: a at zoom 12, b at zoom 17
  const W = (a, b) => ["interpolate", ["exponential", 1.6], ["zoom"], 7, a * 0.3, 10, a * 0.6, 12, a, 17, b, 20, b * 3.6];
  // each building its own pane of glass
  const GLASS = ["match", ["%", ["+", ["round", ["*", 3, ["coalesce", ["get", "render_height"], ["get", "height"], 5]]], ["floor", ["/", ["to-number", ["id"], 0], 10]]], 7],
    0, "#d79a1e", 1, "#f0dc9a", 2, "#8fb35c", 3, "#f7efcf", 4, "#e6b84a", 5, "#c4d79a", "#a8321f"];

  // o: { schema: "omt" | "pm", source: the vector source, rings: draw the rings along the shore }
  function mapStyle(id, o) {
    const t = get(id), m = t.m, S = SCHEMA[o.schema], L = [], B = m.bands, big = m.big || 1;
    const add = (lid, type, src, filter, paint, layout, extra) => {
      const l = Object.assign({ id: "gm-" + lid, type, paint: paint || {}, layout: layout || {} }, extra || {});
      if (src) { l.source = "map"; l["source-layer"] = src; }
      if (filter) l.filter = filter;
      L.push(l);
    };
    const rings = !!(o.rings && B.length);
    const parkPaint = m.parkPat ? { "fill-pattern": m.parkPat } : { "fill-color": m.park };
    add("bg", "background", null, null, { "background-color": m.land });
    if (m.landPat) add("bg-pat", "background", null, null, { "background-pattern": m.landPat });
    S.park.forEach((p, i) => add("park" + i, "fill", p[0], p[1], parkPaint));
    add("sand", "fill", S.sand[0], S.sand[1], { "fill-color": m.sand });
    add("airport", "fill", S.airport[0], S.airport[1], { "fill-color": m.park, "fill-opacity": 0.5 });
    add("runway", "line", S.runway[0], S.runway[1], { "line-color": m.cas, "line-width": W(1.5, 24) }, {}, { minzoom: 10 });
    add("river", "line", S.river[0], S.river[1], { "line-color": m.river || (B[0] || [m.water])[0], "line-width": W(1, 5) }, { "line-cap": "round" }, { minzoom: 9 });
    add("water", "fill", S.water[0], S.water[1], m.waterPat ? { "fill-pattern": m.waterPat }
      : { "fill-color": rings ? ["step", ["zoom"], m.water, 10, B[0][0]] : (B.length > 2 && !m.contour ? B[1][0] : m.water) });
    if (rings) L.push({ id: "gm-rings", type: "raster", source: "rings", minzoom: 10, paint: { "raster-fade-duration": 0 }, layout: {} });
    add("shore", "line", S.water[0], S.water[1], Object.assign({ "line-color": m.shore[0], "line-width": ["interpolate", ["linear"], ["zoom"], 8, m.shore[1] * 0.35, 12, m.shore[1] * 0.6, 14, m.shore[1]] },
      m.shore[2] ? { "line-dasharray": m.shore[2] } : {}), { "line-join": "round" });
    add("pier", "fill", S.pier[0], S.pier[1], { "fill-color": m.land });
    add("border", "line", S.border[0], S.border[1], { "line-color": m.cas, "line-width": 1, "line-dasharray": [4, 3] });

    const rd = { "line-join": "round", "line-cap": m.stitch ? "butt" : "round" };
    const road = (lid, f, a, b, color, minz, dash) => add(lid, "line", S.roads, and(isLine, f), Object.assign({ "line-color": color, "line-width": W(a, b) }, dash ? { "line-dasharray": dash } : {}), rd, minz ? { minzoom: minz } : null);
    road("path", S.path, 0.5, 2, m.cas, 14, [2, 1.5]);
    if (!m.stitch && !m.thin) {
      road("minor-case", S.minor, 1.3, 15, m.cas, 12); road("mid-case", S.mid, 1.8, 17, m.cas, 11);
      road("sec-case", S.sec, 2.6, 20, m.cas, 9); road("major-case", S.major, 3.2, 23, m.cas);
    }
    const w = m.thin ? [[0.5, 1.8], [0.6, 2.2], [0.8, 2.8], [1, 3.4]] : (m.stitch ? [[0.9, 2.6], [1, 2.6], [1.1, 2.8], [1.4, 3]] : [[0.8, 12.5], [1.2, 14.5], [1.8, 17], [2.2, 20]]);
    const sd = m.stitch ? [3.2, 2] : null;
    road("minor", S.minor, w[0][0], w[0][1], m.minor, 12, sd); road("mid", S.mid, w[1][0], w[1][1], m.minor, 11, sd);
    road("sec", S.sec, w[2][0], w[2][1], m.major, 9, sd); road("major", S.major, w[3][0], w[3][1], m.major, 0, sd);
    road("rail", S.rail, 0.6, 1.2, m.cas, 11, [4, 3]);

    const bc = m.bld === "glass" ? GLASS : m.bld;
    add("bld", "fill", S.bld[0], S.bld[1], m.bldPat ? { "fill-pattern": m.bldPat } : { "fill-color": bc }, {}, { minzoom: 13.5 });
    add("bld-line", "line", S.bld[0], S.bld[1], { "line-color": m.bldLine, "line-width": m.bld === "glass" ? ["interpolate", ["linear"], ["zoom"], 13, 0.4, 15, 1.5] : (m.flat ? ["interpolate", ["linear"], ["zoom"], 14, 0.7, 17, 2] : 0.7) }, {}, { minzoom: 13.5 });
    // 3D buildings: only while the map is tilted (navigation), see app.js
    if (!m.flat) add("bld-3d", "fill-extrusion", S.bld[0], S.bld[1], Object.assign(m.bldPat ? { "fill-extrusion-pattern": m.bldPat } : { "fill-extrusion-color": bc },
      { "fill-extrusion-vertical-gradient": false, "fill-extrusion-height": ["*", 0.45, S.height], "fill-extrusion-opacity": m.bldPat ? 1 : 0.93 }), { visibility: "none" }, { minzoom: 14.5 });

    const text = { "text-color": m.label, "text-halo-color": m.halo, "text-halo-width": m.stitch ? 2.6 : 1.9 };
    const f = [t.f], fd = [t.fd], z = (a, za, b, zb) => ["interpolate", ["linear"], ["zoom"], za, a * big, zb, b * big];
    add("oneway", "symbol", S.roads, and(isLine, S.oneway, ["!", S.path]), { "icon-opacity": 0.55 }, { "symbol-placement": "line", "icon-image": "gm-oneway", "icon-size": 0.62, "symbol-spacing": 220, "icon-rotation-alignment": "map" }, { minzoom: 16 });
    add("poi", "symbol", S.poi[0], and(isPoint, ["has", "name"], S.poi[1]), Object.assign({}, text, { "text-opacity": 0.86, "icon-opacity": 0.86 }),
      { "icon-image": "gm-dot", "icon-size": 0.8, "text-field": NAME, "text-font": f, "text-size": 11.5 * big, "text-anchor": "top", "text-offset": [0, 0.55], "text-max-width": 8, "text-padding": 6 }, { minzoom: 15 });
    const names = { "symbol-placement": "line", "text-field": NAME, "text-font": f, "text-size": z(12, 14, 15, 17), "symbol-spacing": 340 };
    add("street-minor", "symbol", S.names[0], and(S.names[1], ["!", S.bigNames]), text, names, { minzoom: 14.5 });
    add("street-major", "symbol", S.names[0], and(S.names[1], S.bigNames), text, names, { minzoom: 12.5 });
    // (wl2/wh2: closer in, where the names are over the pale water near the shore)
    const near = (a, b) => b && rings ? ["step", ["zoom"], a, 13, b] : a;
    const wt = { "text-color": near(m.wl, m.wl2), "text-halo-color": near(m.wh || (B[0] || [m.water])[0], m.wh2), "text-halo-width": 1.6 };
    add("water-line", "symbol", S.wname, isLine, wt, { "symbol-placement": "line", "text-field": NAME, "text-font": fd, "text-size": ["interpolate", ["linear"], ["zoom"], 10, 12 * big, 12, 18 * big, 15, 14 * big], "text-letter-spacing": 0.06, "symbol-spacing": 420 });
    add("water-name", "symbol", S.wname, isPoint, wt, { "text-field": NAME, "text-font": fd, "text-size": ["interpolate", ["linear"], ["zoom"], 8, 12 * big, 11.5, 21 * big, 14, 14.5 * big], "text-letter-spacing": 0.06, "text-max-width": 6 });
    const place = (lid, flt, size, extra) => add(lid, "symbol", S.place, and(flt, isPoint), text, { "text-field": NAME, "text-font": fd, "text-size": size, "text-max-width": 7, "text-padding": 10 }, extra);
    place("hood", S.hood, z(13, 11, 17, 15), { minzoom: 11.5, maxzoom: 16 });
    place("town", S.town, z(12, 8, 18, 13), { minzoom: 8, maxzoom: 15 });
    place("city", S.city, z(13, 5, 26, 12), { minzoom: 4, maxzoom: 13.5 });
    place("region", S.region, z(12, 3, 18, 6), { maxzoom: 7 });

    const sources = { map: o.source };
    if (rings) sources.rings = { type: "raster", tiles: ["gmrings://" + id + "/{z}/{x}/{y}"], tileSize: 512, minzoom: 10, maxzoom: 16 };
    // no "glyphs": MapLibre then draws labels with the page's own fonts (the theme's)
    return { version: 8, light: { anchor: "viewport", color: "#ffffff", intensity: m.light || 0.32, position: [1.3, 220, 35] }, sources, layers: L };
  }

  function addImages(map, id) {
    const m = get(id).m;
    [m.landPat, m.waterPat, m.parkPat, m.bldPat, "gm-dot", "gm-oneway"].forEach((n) => {
      if (n && !map.hasImage(n)) map.addImage(n, pattern(n, m), { pixelRatio: 2 });
    });
  }

  // The route and position layers in the theme's colours (same ids as the original look's in app.js).
  function overlayLayers(id) {
    const m = get(id).m, rj = { "line-join": "round", "line-cap": "round" };
    const w = (v) => ["interpolate", ["linear"], ["zoom"], 5, v * 0.7, 14, v, 17.5, v * 2.1, 20, v * 2.6];
    const line = (lid, source, color, width, extra, layout) => ({ id: lid, type: "line", source, layout: layout || rj, paint: Object.assign({ "line-color": color, "line-width": width }, extra || {}) });
    const butt = { "line-join": "round", "line-cap": "butt" };
    const out = [line("route-done", "route-done", m.label, w(m.rw), { "line-opacity": 0.32 })];
    if (m.glow) [[26, 0.12], [15, 0.2]].forEach((g, i) => out.push(line("route-glow" + i, "route", m.glow, w(g[0]), { "line-blur": w(g[0] * 0.8), "line-opacity": g[1] })));
    out.push(line("route-casing", "route", m.rc, w(m.rw + (m.rcw || 4))));
    out.push(line("route-line", "route", m.route, w(m.rw), m.dash ? { "line-dasharray": m.dash } : null, m.dash ? butt : rj));
    if (m.inl) out.push(line("route-inlay", "route", m.inl[0], w(m.inl[1]), { "line-dasharray": m.inl[2] }, butt));
    out.push({ id: "route-start", type: "circle", source: "route-ends", paint: { "circle-radius": 6.5, "circle-color": m.route, "circle-stroke-color": m.rc, "circle-stroke-width": 3 } });
    out.push({ id: "me-acc", type: "fill", source: "me-acc", paint: { "fill-color": m.route, "fill-opacity": 0.13, "fill-outline-color": m.route } });
    return out;
  }

  // ---------- rings along the shore (water-worker.js), served to MapLibre as raster tiles ----------
  let worker = null, seq = 0;
  const waiting = {};
  function registerRings(gl, tilesUrl) {
    if (!gl.addProtocol || !window.Worker || !window.createImageBitmap) return false;
    try { worker = new Worker("water-worker.js"); } catch (e) { console.warn("GPSMAPS rings off: " + e.message); return false; }
    worker.onmessage = (e) => {
      const d = e.data, w = waiting[d.id];
      delete waiting[d.id];
      if (!w) return;
      if (d.error) w.reject(new Error(d.error));
      else createImageBitmap(new ImageData(new Uint8ClampedArray(d.pixels), d.size, d.size)).then((b) => w.resolve({ data: b }), w.reject);
    };
    worker.onerror = (e) => { console.warn("GPSMAPS rings worker: " + e.message); Object.keys(waiting).forEach((k) => { waiting[k].reject(new Error("worker")); delete waiting[k]; }); };
    gl.addProtocol("gmrings", (req, abort) => new Promise((resolve, reject) => {
      const p = /gmrings:\/\/(\w+)\/(\d+)\/(\d+)\/(\d+)/.exec(req.url), m = get(p[1]).m, id = ++seq;
      waiting[id] = { resolve, reject };
      if (abort && abort.signal) abort.signal.addEventListener("abort", () => { if (waiting[id]) { delete waiting[id]; worker.postMessage({ cancel: id }); reject(new DOMException("aborted", "AbortError")); } });
      worker.postMessage({ id, z: +p[2], x: +p[3], y: +p[4], size: (window.devicePixelRatio || 1) > 1.2 ? 1024 : 512, bands: m.bands, contour: m.contour || null, tilejson: tilesUrl });
    }));
    return true;
  }

  // ---------- page: colours, fonts, icons ----------
  const P = {
    menu: "M4 7h16M4 12h16M4 17h16", layers: "M12 3 3 8.5l9 5.5 9-5.5zM3.5 13 12 18.2 20.5 13",
    locate: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 1.500V5M12 19v3.500M1.500 12H5M19 12h3.500M12 10.400a1.600 1.600 0 1 0 0 3.200 1.600 1.600 0 0 0 0-3.200z",
    dir: "M6 20v-6a4 4 0 0 1 4-4h9M15 5.500l4.500 4.500L15 14.500", back: "M20 12H5M11 5.500 4.500 12l6.500 6.500",
    swap: "M8 4v15M4.500 15.500 8 19.500l3.500-4M16 20V5M12.500 8.500 16 4.500l3.500 4", plus: "M12 5v14M5 12h14",
    share: "M12 15V3.500M7.500 7.500 12 3.200l4.500 4.300M5 12v8.500h14V12", list: "M9 6.500h11M9 12h11M9 17.500h11M4 6.500h1.500M4 12h1.500M4 17.500h1.500",
    star: "M12 3l2.700 5.900 6.300.700-4.700 4.300 1.300 6.300L12 17l-5.600 3.200 1.300-6.300L3 9.600l6.300-.700z", edit: "M4 20l1-4L16.500 4.500l3 3L8 19zM14 7l3 3",
    x: "M6 6l12 12M18 6 6 18", nav: "M12 3 5 20l7-3.500L19 20z",
    quiet: "M12 21v-7M12 14c-4.500 0-7-2.500-7-5.500S8 3 12 3s7 2.500 7 5.500-2.500 5.500-7 5.500z", fastest: "M13.500 2.500 5 14h6l-1 7.500L19 10h-6.500z",
    bike: "M6 12.500a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM18 12.500a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM6 16.500 9.500 9h6L18 16.500M9.500 9l3.500 7.500 2.500-7.500M8 6.500h3M15.500 9l-1-3.500H17",
    walk: "M13 3a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM12.500 9 10 14.500l4 2.500 1 5M10.500 14 9 18l-3 3.500M12.500 9 8 11v3M12.500 9l2.500 3 3 .8"
  };
  // turn arrows, keyed by the characters app.js uses
  const TURN = {
    "↑": "M12 21V4M6 10l6-6.200 6 6.200", "↗": "M8 21v-7.500L17 5M10 4.500h7.500V12", "↖": "M16 21v-7.500L7 5M14 4.500H6.500V12",
    "↱": "M7 21v-8a4 4 0 0 1 4-4h8.500M14.500 4 19.500 9l-5 5", "↰": "M17 21v-8a4 4 0 0 0-4-4H4.500M9.500 4 4.500 9l5 5",
    "↳": "M6 21V8a3 3 0 0 1 5-2l7.500 10M19 9.500V17h-7.500", "↲": "M18 21V8a3 3 0 0 0-5-2L5.500 16M5 9.500V17h7.500",
    "↶": "M17 21V9a5 5 0 0 0-10 0v8M3 13l4 4.500 4-4.500", "↻": "M19.500 12A7.500 7.500 0 1 1 15 5.100M15.500 1.500V5.500h-4", "⟳": "M19.500 12A7.500 7.500 0 1 1 15 5.100M15.500 1.500V5.500h-4",
    "◉": "M6 21V4M6 5h12l-3 4 3 4H6", "◎": "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z"
  };
  const svg = (d) => '<svg class="gi" viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
  // a turn arrow: the character, and a drawn one that only the themes show
  const turnIcon = (ch) => '<span class="ch">' + ch + "</span>" + (TURN[ch] ? svg(TURN[ch]) : "");
  function compassRose() {
    let r = "";
    for (let k = 0; k < 8; k++) {
      const l = k % 2 ? 17 : 30;
      r += '<g transform="rotate(' + k * 45 + ' 33 33)"><path d="M33 ' + (33 - l) + 'L37 29 33 33z" fill="#fdf6dc" stroke="#2f3026" stroke-width=".8"/><path d="M33 ' + (33 - l) + 'L29 29 33 33z" fill="' + (k ? "#2f3026" : "#b31570") + '" stroke="#2f3026" stroke-width=".8"/></g>';
    }
    return '<svg class="gi" viewBox="0 0 66 66" aria-hidden="true"><circle cx="33" cy="33" r="22" fill="none" stroke="#2f3026" stroke-width=".8"/><circle cx="33" cy="33" r="25" fill="none" stroke="#2f3026" stroke-width="2.5" stroke-dasharray="1 5.54"/>' + r + "</svg>";
  }
  const ICONS = { "#menuBtn": "menu", "#clearSearch": "x", "#dirClose": "back", "#dirSwap": "swap", "#dirAdd": "plus", "#navEnd": "x", "#navShare": "share",
    "#navStepsBtn": "list", "#layersBtn": "layers", "#locateBtn": "locate", "#dirBtn": "dir", "#recenterBtn": "nav", "#routeShare": "share", "#sheetSave": "star", ".pr-edit": "edit", "#startNav": "nav", ".mode[data-mode]": "mode" };
  // puts the theme's drawn icon next to each original one (themes.css shows one or the other)
  function icons(id) {
    Object.keys(ICONS).forEach((sel) => Array.prototype.forEach.call(document.querySelectorAll(sel), (el) => {
      Array.prototype.forEach.call(el.querySelectorAll("svg.gi"), (s) => s.remove());
      if (!id) return;
      const n = ICONS[sel] === "mode" ? el.getAttribute("data-mode") : ICONS[sel];
      el.insertAdjacentHTML("afterbegin", id === "chart" && n === "locate" ? compassRose() : svg(P[n]));
    }));
  }

  let current = "";
  function applyPage(id) {
    const t = get(id), b = document.body;
    LIST.forEach((x) => b.classList.remove("t-" + x.id));
    b.classList.toggle("themed", !!t);
    b.classList.toggle("t-dark", !!(t && t.dark));
    b.classList.toggle("t-bottom", !!(t && t.bottom));
    current = t ? t.id : "";
    if (t) {
      b.classList.add("t-" + t.id);
      const v = { f: '"' + t.f + '"', fd: '"' + t.fd + '"', land: t.m.land, route: t.m.route, rc: t.m.rc };
      Object.keys(v).forEach((k) => b.style.setProperty("--" + k, v[k]));
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t ? t.card : "#ffffff");
    icons(current);
  }
  function saved() {
    let id = "";
    try { id = localStorage.getItem(KEY) || ""; } catch (e) { /* storage blocked */ }
    return get(id) ? id : "";
  }
  function save(id) { try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch (e) { /* storage blocked */ } }

  // the map draws its labels with these fonts, so they must be there first (3 s at most)
  function fonts(id) {
    const t = get(id);
    if (!t || !document.fonts) return Promise.resolve();
    return Promise.race([
      Promise.all([t.f, t.fd].map((n) => document.fonts.load('400 24px "' + n + '"').catch(() => {}))),
      new Promise((r) => setTimeout(r, 3000))
    ]);
  }

  // a tiny map in the theme's colours
  function preview(t) {
    const m = t.m, B = m.bands, c = (i) => (B[Math.min(i, B.length - 1)] || [m.water])[0];
    const bw = m.contour ? ' stroke="' + m.contour[0] + '" stroke-width=".8"' : "";
    const park = { lines: "#ffe873", x25: "#d9d9d9", stip: "#dddddd" }[m.parkPat] || m.park;
    const edge = m.cas, wide = m.thin ? 1.2 : 3.4;
    const roads = "M-2 22 58 12M-2 44 60 40M-2 66 52 70M16-2 22 86M40-2 42 86";
    return '<svg viewBox="0 0 92 84" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="92" height="84" fill="' + m.land + '"/>' +
      '<path d="M0 44 21 42 22 68 0 66z" fill="' + park + '"/>' +
      '<path d="M58-4C52 14 66 26 60 42S50 66 56 90H100V-4z" fill="' + c(0) + '" stroke="' + m.shore[0] + '" stroke-width="' + m.shore[1] + '"/>' +
      (B.length ? '<path d="M68-4C63 14 76 26 70 42S62 66 68 90H100V-4z" fill="' + c(Math.floor(B.length / 2)) + '"' + bw + '/><path d="M80-4C76 14 87 26 82 42S76 66 81 90H100V-4z" fill="' + c(9) + '"' + bw + "/>" : "") +
      (m.thin || m.stitch ? "" : '<path d="' + roads + '" stroke="' + edge + '" stroke-width="5" fill="none"/>') +
      '<path d="' + roads + '" stroke="' + m.minor + '" stroke-width="' + (m.stitch ? 1.6 : wide) + '" fill="none"' + (m.stitch ? ' stroke-dasharray="4 2.500"' : "") + "/>" +
      '<path d="M18 74 20 43 41 41 40 17" stroke="' + m.rc + '" stroke-width="8" fill="none" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path d="M18 74 20 43 41 41 40 17" stroke="' + m.route + '" stroke-width="4.200" fill="none" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<circle cx="40" cy="17" r="5.500" fill="' + m.route + '" stroke="' + m.rc + '" stroke-width="2"/></svg>';
  }

  window.GpsThemes = { LIST, ORIGINAL, get, saved, save, applyPage, fonts, mapStyle, addImages, overlayLayers, registerRings, icons, turnIcon, preview, current: () => current };
})();
