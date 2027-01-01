/* GPS Maps - Google-free map + routing web app.
 * MapLibre GL JS + OpenStreetMap vector tiles (OpenFreeMap or self-hosted PMTiles),
 * on-device search and routing for the city you are in (regions.json: each city has a
 * search file and a road graph, downloaded only when first used; search-worker.js,
 * router-worker.js; the Photon fallback below is switched off: search is 100% on the device), or a
 * self-hosted GraphHopper; offline caching via service worker.
 * Written as plain ES2017 so it also runs in old Android WebViews (see boot.js).
 * Inside the Android app, location and offline PMTiles come from the native side
 * through window.AndroidBridge (see android/app/src/main/java/.../WebBridge.kt).
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const Native = window.AndroidBridge || null;
  const SETTINGS_KEY = "gpsmaps.settings";

  // ---------- configuration ----------
  function loadConfig() {
    const base = Object.assign({}, window.GPSMAPS_CONFIG || {});
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"); } catch (e) { /* ignore */ }
    let nativeCfg = {};
    if (Native && Native.getConfig) {
      try { nativeCfg = JSON.parse(Native.getConfig()); } catch (e) { console.warn("bad native config", e); }
    }
    // Native settings win inside the app; the web Settings dialog wins in the browser.
    const cfg = Object.assign(base, stored, nativeCfg);
    // Drop empty strings so defaults stay in effect.
    Object.keys(cfg).forEach((k) => { if (cfg[k] === "") cfg[k] = base[k]; });
    return cfg;
  }
  let CFG = loadConfig();
  // Remember the persisted view if we have one.
  try {
    const v = JSON.parse(localStorage.getItem("gpsmaps.view") || "null");
    if (v && Array.isArray(v.center)) { CFG.center = v.center; CFG.zoom = v.zoom; }
  } catch (e) { /* ignore */ }

  const imperial = () => CFG.units === "imperial" || (CFG.units !== "metric" && /^en-(US|LR|MM)/.test(navigator.language || ""));

  function absUrl(u) { return new URL(u, location.href).href; }
  function routerBase() { return CFG.routerUrl ? absUrl(String(CFG.routerUrl).replace(/\/+$/, "") + "/") : ""; }
  const LEGACY = !!window.GPSMAPS_LEGACY;
  // themes.js; the old engine (old WebViews) only has the original look
  const Themes = LEGACY ? null : (window.GpsThemes || null);
  const turnIcon = Themes ? Themes.turnIcon : (ch) => ch;

  // ---------- UI helpers ----------
  let toastTimer = null;
  function toast(msg, ms) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toastTimer);
    if (ms !== 0) toastTimer = setTimeout(() => t.classList.add("hidden"), ms || 3500);
  }
  function fmtDist(m) {
    if (imperial()) {
      const mi = m / 1609.344;
      return mi < 0.19 ? Math.round(m * 3.28084 / 10) * 10 + " ft" : (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + " mi";
    }
    return m < 1000 ? Math.round(m) + " m" : (m < 10000 ? (m / 1000).toFixed(1) : Math.round(m / 1000)) + " km";
  }
  function fmtTime(ms) {
    const min = Math.round(ms / 60000);
    if (min < 60) return Math.max(min, 1) + " min";
    return Math.floor(min / 60) + " h " + (min % 60) + " min";
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  // ---------- map styles ----------
  let protocol = null;
  if (!LEGACY && window.pmtiles) {
    protocol = new pmtiles.Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
  }

  // Google-Maps-like style for MapLibre 1.x (old WebViews), on OpenFreeMap's
  // OpenMapTiles-schema vector tiles and fonts.
  function legacyStyle() {
    const F = ["Noto Sans Regular"];
    const road = (id, filter, color, w, minzoom) => ({
      id, type: "line", source: "omt", "source-layer": "transportation", minzoom: minzoom || 0, filter,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": color, "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 8, w[0], 13, w[1], 18, w[2]] }
    });
    return {
      version: 8,
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      sources: { omt: { type: "vector", url: CFG.onlineTiles,
        attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' } },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#f5f3ef" } },
        { id: "park", type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": "#c6e8c4" } },
        { id: "landcover", type: "fill", source: "omt", "source-layer": "landcover",
          filter: ["in", "class", "grass", "wood", "farmland"], paint: { "fill-color": "#d4ecd0", "fill-opacity": 0.7 } },
        { id: "landuse", type: "fill", source: "omt", "source-layer": "landuse",
          filter: ["in", "class", "hospital", "school", "university", "cemetery"], paint: { "fill-color": "#ebe7e0" } },
        { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": "#9cc0f9" } },
        { id: "waterway", type: "line", source: "omt", "source-layer": "waterway", paint: { "line-color": "#9cc0f9", "line-width": 1.5 } },
        { id: "building", type: "fill", source: "omt", "source-layer": "building", minzoom: 14,
          paint: { "fill-color": "#e8e5e0", "fill-outline-color": "#dcd8d2" } },
        road("road-minor-case", ["in", "class", "minor", "service", "tertiary"], "#dadce0", [0.5, 2.5, 18], 12),
        road("road-minor", ["in", "class", "minor", "service", "tertiary"], "#ffffff", [0.3, 1.8, 15], 12),
        road("road-path", ["in", "class", "path", "track"], "#c9c4bb", [0.2, 0.6, 2], 14),
        road("road-major-case", ["in", "class", "primary", "secondary", "trunk"], "#e3b55b", [0.8, 4, 24]),
        road("road-major", ["in", "class", "primary", "secondary", "trunk"], "#fde293", [0.5, 3, 20]),
        road("road-motorway-case", ["==", "class", "motorway"], "#e09d3a", [1.2, 4.5, 26]),
        road("road-motorway", ["==", "class", "motorway"], "#f6c26b", [0.8, 3.5, 22]),
        road("rail", ["==", "class", "rail"], "#bdbdbd", [0.3, 1, 2], 12),
        { id: "road-label", type: "symbol", source: "omt", "source-layer": "transportation_name", minzoom: 13,
          layout: { "symbol-placement": "line", "text-field": "{name}", "text-font": F, "text-size": 11 },
          paint: { "text-color": "#5f6368", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } },
        { id: "water-label", type: "symbol", source: "omt", "source-layer": "water_name",
          layout: { "text-field": "{name}", "text-font": F, "text-size": 13 },
          paint: { "text-color": "#3367d6", "text-halo-color": "#ffffff", "text-halo-width": 1 } },
        { id: "poi-label", type: "symbol", source: "omt", "source-layer": "poi", minzoom: 15,
          filter: ["<=", "rank", 20],
          layout: { "text-field": "{name}", "text-font": F, "text-size": 11, "text-max-width": 8 },
          paint: { "text-color": "#6b6b6b", "text-halo-color": "#ffffff", "text-halo-width": 1 } },
        { id: "place-label", type: "symbol", source: "omt", "source-layer": "place",
          filter: ["in", "class", "city", "town", "suburb", "neighbourhood", "village"],
          layout: { "text-field": "{name}", "text-font": F, "text-max-width": 8,
            "text-size": ["match", ["get", "class"], "city", 16, "town", 14, "suburb", 13, 12] },
          paint: { "text-color": "#3c4043", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } }
      ]
    };
  }

  // pmtiles Source that reads byte ranges from the offline file via the native bridge.
  class NativeSource {
    getKey() { return "native-offline"; }
    async getBytes(offset, length) {
      const b64 = Native.readRange(offset, length);
      if (b64 == null) throw new Error("native readRange failed");
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return { data: out.buffer };
    }
  }

  const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  let ringsOk = false; // rings along the shore (themes.js) available

  function pmtilesStyle(sourceUrl) {
    if (theme()) return Themes.mapStyle(theme(), { schema: "pm", source: { type: "vector", url: sourceUrl, attribution: '<a href="https://protomaps.com">Protomaps</a> ' + OSM_ATTR } });
    return {
      version: 8,
      // (concatenate: new URL() would percent-encode the {tokens})
      glyphs: absUrl("assets/fonts/") + "{fontstack}/{range}.pbf",
      sprite: absUrl("assets/sprites/light"),
      sources: {
        protomaps: {
          type: "vector",
          url: sourceUrl,
          attribution: '<a href="https://protomaps.com">Protomaps</a> &copy; <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>'
        }
      },
      layers: basemaps.layers("protomaps", basemaps.namedFlavor("light"), { lang: "en" })
    };
  }

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
  }

  let mapMode = "online"; // native | pmtiles | online
  async function chooseStyle() {
    const want = CFG.mapSource || "auto";
    if (LEGACY) { mapMode = "online (legacy engine)"; return legacyStyle(); }
    if (Native && Native.hasOfflineMap && Native.hasOfflineMap() && want !== "online") {
      try {
        const p = new pmtiles.PMTiles(new NativeSource());
        await p.getHeader();
        protocol.add(p);
        mapMode = "native";
        return pmtilesStyle("pmtiles://native-offline");
      } catch (e) { console.warn("offline map unreadable", e); }
    }
    if (want !== "online" && CFG.pmtilesUrl) {
      const url = absUrl(CFG.pmtilesUrl);
      try {
        const p = new pmtiles.PMTiles(url);
        await withTimeout(p.getHeader(), 5000);
        protocol.add(p);
        mapMode = "pmtiles";
        return pmtilesStyle("pmtiles://" + url);
      } catch (e) { console.info("server PMTiles not available, using online tiles", e.message); }
    }
    mapMode = "online";
    if (theme()) return Themes.mapStyle(theme(), { schema: "omt", source: { type: "vector", url: CFG.onlineTiles }, rings: ringsOk });
    return CFG.onlineStyle;
  }

  // ---------- regions (cities with on-device search and directions) ----------
  // regions.json lists them. The city you are in is picked from your position (point in its
  // box/polygon), or by hand in the menu (City). Only that city's files are downloaded: its
  // search file on the first search, its road graph on the first route.
  const REGION_KEY = "gpsmaps.region"; // "" = automatic (from your location), else a region id
  const Regions = { list: [], overviews: [], sizes: {}, active: null, pinned: localStorage.getItem(REGION_KEY) || "", ready: null, outsideShown: false };
  function regionsReady() {
    if (Regions.ready) return Regions.ready;
    Regions.ready = fetch(CFG.regionsUrl || "regions.json")
      .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then((j) => { Regions.list = (j && j.regions) || []; Regions.overviews = (j && j.overviews) || []; })
      .catch((e) => { console.warn("GPSMAPS regions.json: " + e.message); Regions.list = []; })
      .then(() => {
        // file sizes for the City menu (written by CI next to the data files; optional)
        fetch(dataDir() + "manifest.json").then((r) => (r.ok ? r.json() : null)).then((m) => {
          if (m && m.regions) Regions.sizes = m.regions;
        }).catch(() => {});
        chooseRegion("start");
        return Regions.list;
      });
    return Regions.ready;
  }
  function dataDir() { return String(CFG.dataDir || "data/").replace(/\/?$/, "/"); }
  function regionFile(r, kind) { return dataDir() + r.id + (kind === "graph" ? "-graph.gmg" : "-search.gms"); }
  function regionById(id) { return Regions.list.concat(Regions.overviews).filter((r) => r.id === id)[0] || null; }
  function pointInPolygon(lon, lat, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inRegion(r, lon, lat, margin) {
    const b = r.bbox, m = margin || 0;
    if (!(lon >= b[0] - m && lon <= b[2] + m && lat >= b[1] - m && lat <= b[3] + m)) return false;
    return m > 0 || !r.polygon || pointInPolygon(lon, lat, r.polygon);
  }
  // How far (km) a point is inside a region's box. Big metros are split into areas whose
  // boxes overlap by a few km; in an overlap the area the point is deepest inside wins.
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
    Regions.list.forEach((r) => {
      if (!inRegion(r, lon, lat)) return;
      const d = depthKm(r, lon, lat);
      if (d > bd) { bd = d; best = r; }
    });
    return best;
  }
  // Which area(s) a trip needs: RouteLink.areasForPoints (one area that holds every point, or two
  // neighbouring areas), used by the Router below.
  // A small "Loading directions for <area>…" pill while a neighbouring area's road data downloads.
  function showAreaLoading(text) {
    $("areaLoadingText").textContent = text;
    $("areaLoading").classList.remove("hidden");
    console.log("GPSMAPS " + text);
  }
  function hideAreaLoading() { $("areaLoading").classList.add("hidden"); }
  // "Chicago, ..., Los Angeles area (5 areas), ...": a split metro is named once
  function regionNames() {
    const out = [], groups = {};
    Regions.list.forEach((r) => {
      if (!r.group) { out.push(r.name); return; }
      if (groups[r.group]) { groups[r.group].n++; return; }
      groups[r.group] = { n: 1, i: out.length };
      out.push(r.group);
    });
    Object.keys(groups).forEach((g) => { if (groups[g].n > 1) out[groups[g].i] = g + " (" + groups[g].n + " areas)"; });
    return out.join(", ");
  }
  function availableText() { return "Search and directions are available in: " + regionNames() + "."; }
  function regionName() { return Regions.active ? Regions.active.name : "this area"; }
  // automatic: the region of your position (also the last known one); before any position,
  // the region under the map or the one used last time
  function chooseRegion(reason) {
    if (!Regions.list.length) return;
    let r = null, why = reason;
    if (Regions.pinned) { r = regionById(Regions.pinned); why = "chosen in the menu"; }
    if (!r && myLoc) { r = regionAt(myLoc.lon, myLoc.lat); why = "your location"; }
    else if (!r) {
      const c = map ? map.getCenter() : { lng: CFG.center[0], lat: CFG.center[1] };
      r = regionAt(c.lng, c.lat) || regionById(localStorage.getItem("gpsmaps.lastRegion") || "");
      why = "map position";
    }
    setRegion(r, why);
  }
  function setRegion(r, why) {
    const changed = !Regions.decided || (r ? r.id : null) !== (Regions.active ? Regions.active.id : null);
    Regions.decided = true;
    Regions.active = r;
    if (r) localStorage.setItem("gpsmaps.lastRegion", r.id);
    $("searchInput").placeholder = r ? "Search " + r.name.replace(/\s*\(.*\)$/, "") : "Search";
    if (!changed) return;
    console.log("GPSMAPS region " + (r ? r.id : "none") + " (" + why + ")");
    LocalSearch.reset();
    Neighbours.reset();
    if (!r && myLoc && !Regions.outsideShown) {
      Regions.outsideShown = true;
      toast("You are outside the cities this app covers. The map works everywhere. " + availableText(), 9000);
    }
    updateDrawerStatus();
  }
  function onLocationRegion() {
    if (!Regions.list.length || Regions.pinned || !myLoc) return;
    if (Regions.active && inRegion(Regions.active, myLoc.lon, myLoc.lat)) return;
    chooseRegion("location");
  }

  // ---------- map ----------
  let map;
  let myLoc = null;       // {lat, lon, acc, heading, speed, ts, source, ...}
  let follow = false;
  let firstFix = true;
  let placeMarker = null;
  let selected = null;    // {name, sub, lon, lat}
  let routeFrom = null;   // null = my location
  let routeTo = null;
  let currentPath = null; // last computed route (router response)
  let shared = null;      // the route of a route link being shown (see openSharedRoute)
  let headingUp = localStorage.getItem("gpsmaps.headingUp") !== "0";

  async function init() {
    if (Themes) ringsOk = Themes.registerRings(maplibregl, absUrl(CFG.onlineTiles));
    const style = (await Promise.all([chooseStyle(), theme() ? Themes.fonts(theme()) : null]))[0];
    map = new maplibregl.Map({
      container: "map",
      style,
      center: CFG.center,
      zoom: CFG.zoom,
      attributionControl: false,
      hash: false,
      maxPitch: 60,
      // keep the last frame in the canvas: avoids blank map areas with software GL
      // (old WebViews, emulators, headless browsers) when the page is re-composited
      preserveDrawingBuffer: true,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: false }
    });
    window.__map = map; // for debugging / tests
    if (CFG.canvasMirror || /[?&]mirror=1/.test(location.search)) setupCanvasMirror();
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
    map.addControl(new maplibregl.ScaleControl({ unit: imperial() ? "imperial" : "metric" }), "bottom-left");

    map.on("style.load", () => { if (theme()) Themes.addImages(map, theme()); });
    map.on("pitch", tiltBuildings);
    map.on("load", () => {
      addOverlayLayers();
      if (myLoc) updateAccuracy();
      console.log("GPSMAPS map loaded (" + mapMode + ", MapLibre " + (maplibregl.getVersion ? maplibregl.getVersion() : maplibregl.version) + ")");
      document.body.classList.add("map-ready");
      applyHash();
    });
    let mapErrors = 0;
    map.on("error", (e) => {
      // Missing glyph ranges / offline tiles produce errors; don't spam the user.
      if (mapErrors++ < 5) console.warn("GPSMAPS map error: " + (e && e.error && e.error.message));
    });
    let lastRenderLog = 0, renderLogs = 0;
    map.on("idle", () => {
      // diagnostics for CI (reads the canvas back): only a few times per page load
      if (Date.now() - lastRenderLog < 4000 || renderLogs >= 8) return;
      renderLogs++;
      lastRenderLog = Date.now();
      setTimeout(logRenderState, 500);
    });
    map.on("dragstart", () => setFollow(false));
    // in navigation a user zoom/rotate also stops following (the Re-center button brings it back)
    const userMove = (e) => { if (nav.active && e && e.originalEvent) setFollow(false); };
    map.on("zoomstart", userMove);
    map.on("rotatestart", userMove);
    map.on("rotate", setPuckHeading);
    let lastViewSave = 0;
    map.on("moveend", () => {
      if (Date.now() - lastViewSave < 5000) return;
      lastViewSave = Date.now();
      localStorage.setItem("gpsmaps.view", JSON.stringify({ center: map.getCenter().toArray(), zoom: map.getZoom() }));
    });
    map.on("contextmenu", (e) => dropPin(e.lngLat));
    setupLongPress();
    updateDrawerStatus();
  }

  // Android emulator workaround: its GPU emulation draws WebGL fine, but the stock
  // WebView 66 never puts GPU-backed canvases (WebGL or 2D) on screen. Copy finished
  // frames into an <img> above the map (images are composited normally). Only enabled by
  // the Android app on emulators (WebBridge.getConfig), or with ?mirror=1.
  function setupCanvasMirror() {
    const gl = map.getCanvas();
    const img = document.createElement("img");
    img.className = "map-mirror";
    img.alt = "";
    img.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;";
    gl.parentNode.insertBefore(img, gl.nextSibling);
    let busy = false, again = false, frames = 0;
    function copy() {
      if (busy) { again = true; return; }
      busy = true;
      try {
        img.src = gl.toDataURL("image/jpeg", 0.85);
        if (++frames % 50 === 1) console.log("GPSMAPS canvas mirror: frame " + frames);
      } catch (e) { console.warn("GPSMAPS canvas mirror failed: " + e.message); }
      setTimeout(() => { busy = false; if (again) { again = false; copy(); } }, 300);
    }
    map.on("render", copy);
    map.on("idle", copy);
    console.log("GPSMAPS canvas mirror on");
  }

  // Diagnostics for CI: are tiles loaded, and does the canvas actually contain a map?
  let lastRenderMsg = "";
  function logRenderState() {
    if (!map.getStyle()) return; // the theme is being switched
    const src = Object.keys(map.getStyle().sources).filter((k) => map.getSource(k).type === "vector")[0];
    let n = -1, painted = -1;
    try { n = src ? map.querySourceFeatures(src, { sourceLayer: "transportation" }).length : -1; } catch (err) { /* ignore */ }
    try {
      const c = document.createElement("canvas"); c.width = 48; c.height = 48;
      const ctx = c.getContext("2d");
      ctx.drawImage(map.getCanvas(), 0, 0, 48, 48);
      const d = ctx.getImageData(0, 0, 48, 48).data;
      const seen = {};
      for (let i = 0; i < d.length; i += 4) seen[(d[i] >> 4) + "," + (d[i + 1] >> 4) + "," + (d[i + 2] >> 4)] = 1;
      painted = Object.keys(seen).length;
    } catch (err) { /* ignore */ }
    const msg = "GPSMAPS render: source=" + src + " road features=" + n + " canvas colours=" + painted +
      " canvas=" + map.getCanvas().width + "x" + map.getCanvas().height + " zoom=" + map.getZoom().toFixed(1);
    if (msg !== lastRenderMsg) console.log(msg);
    lastRenderMsg = msg;
  }

  function setupLongPress() {
    let timer = null, start = null;
    const el = map.getCanvasContainer();
    el.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { clearTimeout(timer); return; }
      const t = e.touches[0];
      start = [t.clientX, t.clientY];
      timer = setTimeout(() => {
        const r = el.getBoundingClientRect();
        dropPin(map.unproject([start[0] - r.left, start[1] - r.top]));
      }, 650);
    }, { passive: true });
    el.addEventListener("touchmove", (e) => {
      const t = e.touches[0];
      if (start && Math.hypot(t.clientX - start[0], t.clientY - start[1]) > 10) clearTimeout(timer);
    }, { passive: true });
    el.addEventListener("touchend", () => clearTimeout(timer), { passive: true });
  }

  function emptyFC() { return { type: "FeatureCollection", features: [] }; }

  // GeoJSON of the route, the travelled part and the position circle. Kept, so that it can be put
  // back after a change of theme (a new map style starts empty).
  const overlay = { "route-done": null, "route": null, "route-ends": null, "me-acc": null };
  function setOverlay(id, data) {
    overlay[id] = data;
    const s = map && map.getSource(id);
    if (s) s.setData(data);
  }

  function addOverlayLayers() {
    if (map.getSource("route")) return;
    if (theme()) {
      Object.keys(overlay).forEach((id) => map.addSource(id, { type: "geojson", data: overlay[id] || emptyFC() }));
      // under the names, over everything else
      const first = map.getStyle().layers.filter((l) => l.type === "symbol")[0];
      Themes.overlayLayers(theme()).forEach((l) => map.addLayer(l, first && first.id));
      return;
    }
    // the part of the route already travelled in navigation (grey, below the blue line)
    map.addSource("route-done", { type: "geojson", data: overlay["route-done"] || emptyFC() });
    map.addLayer({ id: "route-done", type: "line", source: "route-done",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#9aa0a6", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 4, 16, 9, 19, 15] } });
    map.addSource("route", { type: "geojson", data: overlay["route"] || emptyFC() });
    map.addLayer({ id: "route-casing", type: "line", source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#1557b0", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 5, 16, 12, 19, 20] } });
    map.addLayer({ id: "route-line", type: "line", source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#4285f4", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 3, 16, 8, 19, 14] } });

    map.addSource("route-ends", { type: "geojson", data: overlay["route-ends"] || emptyFC() });
    map.addLayer({ id: "route-start", type: "circle", source: "route-ends",
      paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": "#202124", "circle-stroke-width": 2.5 } });

    map.addSource("me-acc", { type: "geojson", data: overlay["me-acc"] || emptyFC() });
    map.addLayer({ id: "me-acc", type: "fill", source: "me-acc",
      paint: { "fill-color": "#4285f4", "fill-opacity": 0.15, "fill-outline-color": "#4285f4" } });
    // the location dot itself is a DOM marker (see ensurePuck): it moves smoothly between
    // fixes without re-uploading GeoJSON every frame
  }

  // ---------- themes ----------
  function theme() { return Themes ? Themes.current() : ""; }
  // themes: 3D buildings only while the map is tilted (navigation); flat, they would lean over the streets
  function tiltBuildings() {
    if (!theme() || !map.getLayer("gm-bld-3d")) return;
    const v = map.getPitch() > 10 ? "visible" : "none";
    if (map.getLayoutProperty("gm-bld-3d", "visibility") !== v) map.setLayoutProperty("gm-bld-3d", "visibility", v);
  }
  let themeSeq = 0;
  async function setTheme(id) {
    if (!Themes || id === theme()) return;
    const my = ++themeSeq;
    Themes.save(id);
    Themes.applyPage(id);
    updateDrawerStatus();
    if (!$("sheet").classList.contains("hidden")) measureSheet();
    const style = (await Promise.all([chooseStyle(), Themes.fonts(id)]))[0];
    if (my !== themeSeq || !map) return;
    map.once("style.load", () => { addOverlayLayers(); tiltBuildings(); console.log("GPSMAPS theme " + (theme() || "original")); });
    map.setStyle(style, { diff: false });
  }
  // the same look in every open tab: follow a change made in another one ("storage"), also when
  // coming back to a tab that was asleep or restored with the Back button
  function followTheme() {
    if (!Themes || Themes.saved() === theme()) return;
    setTheme(Themes.saved());
    if (!$("themeSheet").classList.contains("hidden")) openThemes();
  }
  window.addEventListener("storage", followTheme);
  window.addEventListener("pageshow", followTheme);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) followTheme(); });
  function openThemes() {
    closeDrawer();
    const box = $("themeList");
    box.innerHTML = "";
    [Themes.ORIGINAL].concat(Themes.LIST).forEach((t) => {
      const b = document.createElement("button");
      b.className = "theme-opt";
      b.setAttribute("role", "radio");
      b.setAttribute("data-theme", t.id);
      b.innerHTML = Themes.preview(t) + "<span>" + esc(t.name) + "</span>";
      b.onclick = () => { setTheme(t.id); mark(); };
      box.appendChild(b);
    });
    const mark = () => Array.prototype.forEach.call(box.children, (b) => {
      const on = b.getAttribute("data-theme") === theme();
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
      if (on) box.scrollLeft = b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2;
    });
    $("themeSheet").classList.remove("hidden");
    document.body.classList.add("theme-open");
    mark();
  }
  function closeThemes() { $("themeSheet").classList.add("hidden"); document.body.classList.remove("theme-open"); }

  // ---------- geometry ----------
  const D2R = Math.PI / 180;
  function distM(aLon, aLat, bLon, bLat) {
    const dLat = (bLat - aLat) * D2R, dLon = (bLon - aLon) * D2R;
    const s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * D2R) * Math.cos(bLat * D2R) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function bearingTo(aLon, aLat, bLon, bLat) {
    const y = Math.sin((bLon - aLon) * D2R) * Math.cos(bLat * D2R);
    const x = Math.cos(aLat * D2R) * Math.sin(bLat * D2R) - Math.sin(aLat * D2R) * Math.cos(bLat * D2R) * Math.cos((bLon - aLon) * D2R);
    return (Math.atan2(y, x) / D2R + 360) % 360;
  }
  function angleDiff(a, b) { return ((b - a) % 360 + 540) % 360 - 180; }

  // ---------- location (browser geolocation OR native GPS bridge) ----------
  function circlePolygon(lon, lat, radiusM, n) {
    n = n || 48;
    const coords = [];
    const dLat = radiusM / 111320;
    const dLon = radiusM / (111320 * Math.cos(lat * Math.PI / 180));
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * 2 * Math.PI;
      coords.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
    }
    return { type: "Feature", geometry: { type: "Polygon", coordinates: [coords] }, properties: {} };
  }

  const LASTLOC_KEY = "gpsmaps.lastloc";
  let puck = null;          // maplibregl.Marker for the blue dot
  let shown = null;         // position currently drawn {lon, lat}
  let anim = null;          // requestAnimationFrame id of the running fix-to-fix animation
  let staleTimer = null;
  let lastSaved = 0;
  let lastFixWall = 0;      // Date.now() of the previous fix (animation length)
  let resumeAt = 0;         // performance.now() of the last resume until a fresh fix arrives
  let resumeWall = 0;
  let cameraBusyUntil = 0;  // a camera animation (e.g. leaving navigation) is running

  function ensurePuck(lon, lat) {
    if (puck || !map) return;
    const el = document.createElement("div");
    el.className = "puck";
    el.innerHTML = '<div class="puck-cone"></div><div class="puck-dot"></div>';
    puck = new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(map);
  }
  function setPuckHeading() {
    if (!puck) return;
    const el = puck.getElement();
    const b = map.getBearing();
    $("headingBtn").firstElementChild.style.transform = b ? "rotate(" + Math.round(-b) + "deg)" : "";
    // in navigation on the route the cone points along the road, else the GPS/movement heading
    const h = nav.active && !nav.offRoute ? nav.bearing : (myLoc ? myLoc.heading : null);
    el.classList.toggle("has-heading", h != null);
    if (h != null) el.firstChild.style.transform = "rotate(" + Math.round(h - map.getBearing()) + "deg)";
  }
  function markStale() {
    const stale = !myLoc || myLoc.source === "cache" || Date.now() - myLoc.recv > 30000;
    if (puck) puck.getElement().classList.toggle("stale", stale);
  }
  function drawAt(lon, lat) {
    shown = { lon, lat };
    ensurePuck(lon, lat);
    if (puck) puck.setLngLat([lon, lat]);
  }
  function updateAccuracy() {
    if (!map || !myLoc) return;
    const show = myLoc.acc > 5 && !nav.active;
    setOverlay("me-acc", show ? circlePolygon(myLoc.lon, myLoc.lat, myLoc.acc) : emptyFC());
  }
  function cancelAnim() { if (anim) cancelAnimationFrame(anim); anim = null; }

  // Moves the dot (and, when following, the camera) to a new position. At most one short
  // animation per fix and no continuous loop: the map only redraws while something moves.
  function moveTo(lon, lat, o) {
    cancelAnim();
    o = o || {};
    if (!map) return;
    const far = !shown || distM(shown.lon, shown.lat, lon, lat) > 500;
    if (far || o.jump || document.hidden || !(o.duration > 16)) {
      drawAt(lon, lat);
      if (follow && Date.now() > cameraBusyUntil) {
        const c = { center: [lon, lat] };
        if (o.bearing != null) c.bearing = o.bearing;
        if (o.zoom != null) c.zoom = o.zoom;
        map.jumpTo(c);
      }
      setPuckHeading();
      return;
    }
    const from = shown, t0 = performance.now(), dur = o.duration;
    const c0 = map.getCenter(), b0 = map.getBearing(), z0 = map.getZoom();
    const db = o.bearing != null && follow ? angleDiff(b0, o.bearing) : 0;
    const dz = o.zoom != null && follow ? o.zoom - z0 : 0;
    // standing still: nothing to redraw
    if (distM(from.lon, from.lat, lon, lat) < 0.3 && Math.abs(db) < 1 && Math.abs(dz) < 0.01 &&
        (!follow || distM(c0.lng, c0.lat, lon, lat) < 0.3)) { setPuckHeading(); return; }
    let lastFrame = 0;
    function frame(now) {
      const k = Math.min(1, (now - t0) / dur);
      // ~30 frames per second is smooth enough for a moving dot and halves the GPU work
      if (k < 1 && now - lastFrame < 30) { anim = requestAnimationFrame(frame); return; }
      lastFrame = now;
      drawAt(from.lon + (lon - from.lon) * k, from.lat + (lat - from.lat) * k);
      if (follow && Date.now() > cameraBusyUntil) {
        const c = { center: [c0.lng + (lon - c0.lng) * k, c0.lat + (lat - c0.lat) * k] };
        if (db) c.bearing = b0 + db * k;
        if (dz) c.zoom = z0 + dz * k;
        map.jumpTo(c);
      }
      setPuckHeading();
      anim = k < 1 ? requestAnimationFrame(frame) : null;
    }
    anim = requestAnimationFrame(frame);
  }

  function saveLastLoc() {
    if (!myLoc || myLoc.source === "cache") return;
    lastSaved = Date.now();
    try {
      localStorage.setItem(LASTLOC_KEY, JSON.stringify({ lat: myLoc.lat, lon: myLoc.lon, acc: myLoc.acc, ts: myLoc.ts || Date.now() }));
    } catch (e) { /* storage full / private mode */ }
  }
  function cachedLoc() {
    try {
      const c = JSON.parse(localStorage.getItem(LASTLOC_KEY) || "null");
      if (c && isFinite(c.lat) && isFinite(c.lon) && Date.now() - c.ts < 7 * 86400000) return c;
    } catch (e) { /* ignore */ }
    return null;
  }

  let loggedLoc = null;
  function onLocation(loc) {
    loc.recv = Date.now();
    if (!loc.ts) loc.ts = loc.recv;
    // iOS reports -1 / NaN for unknown speed and heading; Android 0 when not moving
    if (loc.speed == null || !isFinite(loc.speed) || loc.speed < 0) loc.speed = null;
    let h = loc.bearing;
    if (h == null || !isFinite(h) || h < 0 || (loc.speed != null && loc.speed < 0.5)) h = null;
    loc.heading = h;
    const prev = myLoc;
    const fresh = loc.source !== "cache";
    if (prev && fresh && prev.source !== "cache") {
      const d = distM(prev.lon, prev.lat, loc.lon, loc.lat), dt = (loc.ts - prev.ts) / 1000;
      // a coarse (network) fix right after a precise one, inside its circle: keep the precise one
      if (!nav.active && loc.acc > 40 && loc.acc > 2 * (prev.acc || 0) && dt < 60 && d < loc.acc) return;
      if (dt >= 1 && dt < 30 && d / dt < 70) loc.speedEst = d / dt;
      if (loc.heading == null) {
        if (d > Math.max(3, (loc.acc || 0) / 3) && dt < 30) loc.heading = bearingTo(prev.lon, prev.lat, loc.lon, loc.lat);
        else if (d <= 3) loc.heading = prev.heading;
      }
    }
    myLoc = loc;
    const wall = Date.now();
    const sinceLast = lastFixWall ? wall - lastFixWall : 0;
    if (fresh) lastFixWall = wall;
    let resumed = false;
    if (fresh && resumeAt && loc.ts >= resumeWall - 5000) {
      console.log("GPSMAPS resume fix after " + Math.round(performance.now() - resumeAt) + " ms (" + loc.source + ")");
      resumeAt = 0;
      resumed = true;
    }
    if (fresh && wall - lastSaved > 5000) saveLastLoc();
    if (!fresh) {
      console.log("GPSMAPS cached location " + loc.lat.toFixed(5) + "," + loc.lon.toFixed(5) + " (last known)");
    } else if (!loggedLoc || Math.abs(loggedLoc.lat - loc.lat) + Math.abs(loggedLoc.lon - loc.lon) > 0.001) {
      loggedLoc = loc;
      console.log("GPSMAPS location " + loc.lat.toFixed(5) + "," + loc.lon.toFixed(5) + " ±" + Math.round(loc.acc || 0) + "m (" + loc.source + ")");
    }
    clearTimeout(staleTimer);
    if (fresh) staleTimer = setTimeout(markStale, 31000);
    onLocationRegion();
    if (!map) return;
    ensurePuck(loc.lon, loc.lat);
    markStale();
    if (nav.active) {
      navOnFix(loc, resumed, sinceLast);
    } else if (firstFix) {
      firstFix = false;
      setFollow(true);
      drawAt(loc.lon, loc.lat);
      map.jumpTo({ center: [loc.lon, loc.lat], zoom: Math.max(map.getZoom(), 15) });
      setPuckHeading();
      updateAccuracy();
    } else {
      if (!shown || distM(shown.lon, shown.lat, loc.lon, loc.lat) > 0.5 || resumed) {
        moveTo(loc.lon, loc.lat, { duration: resumed ? 0 : Math.min(500, sinceLast * 0.8) });
      } else setPuckHeading();
      updateAccuracy();
    }
    if ($("drawer").classList.contains("open")) updateDrawerStatus();
  }

  function setFollow(on) {
    follow = on;
    $("locateBtn").classList.toggle("active", on);
    $("recenterBtn").classList.toggle("hidden", on || !nav.active);
    if (geoStarted) refreshWatch(on ? "follow on" : "follow off");
  }

  // Called by the native Android app (MainActivity.kt) for every GPS fix.
  window.gpsMaps = {
    setLocation: function (lat, lon, acc, bearing, speed, sats) {
      onLocation({ lat, lon, acc, bearing, speed, sats, ts: Date.now(), source: "native-gps" });
    },
    getState: function () {
      return {
        myLoc, shown, follow, mapMode, cfg: CFG, headingUp,
        region: Regions.active ? Regions.active.id : null, regionPinned: Regions.pinned || null,
        watch: { id: watchId, high: watchHigh },
        nav: { active: nav.active, step: nav.step, stepCount: nav.steps.length, along: nav.along, total: nav.total,
          remaining: nav.remaining, remainingTime: nav.remainingTime, offRoute: nav.offRoute, rerouting: nav.rerouting,
          reroutes: nav.reroutes, arrived: nav.arrived, followZoom: nav.followZoom,
          stepPos: nav.stepPos ? Array.from(nav.stepPos, Math.round) : [],
          shared: nav.shared ? { joinIdx: nav.shared.joinIdx, joinAlong: nav.shared.joinAlong, progress: nav.shared.progress, total: nav.shared.base.total } : null,
          stopsLeft: nav.stopsLeft.map((x) => ({ name: x.name, along: Math.round(x.along) })), stopsDone: nav.stopsDone },
        stops: routeStops.map((x) => (x ? { name: x.name, lat: x.lat, lon: x.lon, mine: !!x.mine } : null)),
        from: routeFrom ? { name: routeFrom.name, lat: routeFrom.lat, lon: routeFrom.lon } : null,
        to: routeTo ? { name: routeTo.name, lat: routeTo.lat, lon: routeTo.lon, mine: !!routeTo.mine } : null,
        routeStops: currentPath && currentPath.stops ? currentPath.stops.map((x) => x.name) : [],
        routerAreas: Router.ids(), searchAreas: [Regions.active ? Regions.active.id : null].concat(Neighbours.ids()),
        shared: currentPath && currentPath.shared ? { kind: currentPath.shared.kind, mode: currentPath.shared.mode, title: currentPath.shared.title,
          points: currentPath.shared.coords.length, steps: (currentPath.instructions || []).length, fallback: !!currentPath.fallback } : null
      };
    },
    inRegion: function (id, lon, lat) { const r = Regions.list.filter((x) => x.id === id)[0]; return !!r && inRegion(r, lon, lat); },
    routeCoords: function () { return nav.active ? nav.coords : (currentPath ? currentPath.points.coordinates : null); },
    reload: function () { location.reload(); }
  };

  // ----- browser geolocation: adaptive accuracy, stopped while hidden, fast resume -----
  let geoStarted = false;
  let watchId = null, watchHigh = null, boostUntil = 0, boostTimer = null, deniedShown = false;
  const hasGeo = () => !Native && "geolocation" in navigator;

  function onBrowserPos(p, source) {
    const c = p.coords;
    onLocation({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, bearing: c.heading, speed: c.speed,
      ts: p.timestamp || Date.now(), source: source || "browser" });
  }
  function onGeoError(err) {
    if (err.code === 1) {
      if (!deniedShown) toast("Location permission denied. Allow location for this site to see where you are.", 6000);
      deniedShown = true;
      stopWatch("permission denied");
    } else console.warn("GPSMAPS geolocation: " + err.message + " (code " + err.code + ")");
  }
  // High accuracy (GPS) while navigating, following or right after start/resume; otherwise
  // network location, which costs much less battery.
  function wantHigh() { return nav.active || follow || Date.now() < boostUntil; }
  function refreshWatch(reason, force) {
    if (!hasGeo() || deniedShown) return;
    if (document.hidden && !nav.active) return;
    const high = wantHigh();
    if (watchId != null && high === watchHigh && !force) return;
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchHigh = high;
    watchId = navigator.geolocation.watchPosition((p) => onBrowserPos(p), onGeoError,
      { enableHighAccuracy: high, maximumAge: high ? 1000 : 15000, timeout: 30000 });
    console.log("GPSMAPS geo watch on (" + (high ? "high" : "low") + " accuracy, " + reason + ")");
  }
  function stopWatch(reason) {
    if (watchId == null) return;
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    console.log("GPSMAPS geo watch off (" + reason + ")");
  }
  function boost(ms) {
    boostUntil = Date.now() + ms;
    clearTimeout(boostTimer);
    boostTimer = setTimeout(() => refreshWatch("boost ended"), ms + 50);
  }

  function onHidden() {
    cancelAnim();
    saveLastLoc();
    // Browsers pause geolocation for hidden pages anyway; stop it ourselves so nothing keeps
    // the GPS awake. In navigation the watch is kept in case the browser does deliver fixes.
    if (!nav.active) stopWatch("page hidden");
  }
  let lastResume = 0;
  function onResume(why) {
    if (document.hidden) return;
    if (nav.active) requestWakeLock();
    if (!hasGeo() || deniedShown) return;
    const now = Date.now();
    if (now - lastResume < 1500 && watchId != null) return; // visibilitychange + pageshow + focus
    lastResume = now;
    resumeAt = performance.now();
    resumeWall = now;
    // show the last known position at once (it is still on the map; mark it stale if old)
    if (!myLoc) { const c = cachedLoc(); if (c) onLocation({ lat: c.lat, lon: c.lon, acc: c.acc, ts: c.ts, source: "cache" }); }
    markStale();
    console.log("GPSMAPS resume (" + why + "), requesting a fresh fix");
    navigator.geolocation.getCurrentPosition((p) => onBrowserPos(p, "resume"), (e) => console.warn("GPSMAPS resume fix: " + e.message),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 });
    boost(30000);
    refreshWatch("resume " + why, true);
  }

  function startGeolocation() {
    const c = cachedLoc();
    if (c && !myLoc) onLocation({ lat: c.lat, lon: c.lon, acc: c.acc, ts: c.ts, source: "cache" });
    geoStarted = true;
    if (!hasGeo()) return; // the native app pushes GPS fixes itself
    boost(30000);
    refreshWatch("start");
    document.addEventListener("visibilitychange", () => { if (document.hidden) onHidden(); else onResume("visible"); });
    window.addEventListener("pagehide", onHidden);
    window.addEventListener("pageshow", (e) => { if (e.persisted) onResume("pageshow"); });
    window.addEventListener("focus", () => onResume("focus"));
  }

  // ---------- search ----------
  // Results are limited to the active city's box and ranked by distance from you (or from
  // the map centre / the city centre when your position is unknown or elsewhere).
  function areaBox() { return Regions.active ? Regions.active.bbox : null; }
  function inArea(lon, lat, m) {
    const A = areaBox();
    m = m || 0;
    return !!A && lon >= A[0] - m && lon <= A[2] + m && lat >= A[1] - m && lat <= A[3] + m;
  }
  function searchOrigin() {
    if (myLoc && inArea(myLoc.lon, myLoc.lat, 0.05)) return { lon: myLoc.lon, lat: myLoc.lat, user: true };
    if (map) {
      const c = map.getCenter();
      if (inArea(c.lng, c.lat) && map.getZoom() > 9) return { lon: c.lng, lat: c.lat, user: false };
    }
    const b = (Regions.active && Regions.active.center) || CFG.center;
    return { lon: b[0], lat: b[1], user: false };
  }

  // ----- local search: the city's index (addresses, streets, places) searched on the device -----
  // makeSearch(regionFn): one area's search file in its own worker. LocalSearch is the active
  // area's; Neighbours holds those of the neighbouring areas the user asked to search too.
  function makeSearch(regionFn) {
    let worker = null, ready = null, seq = 0, status = "not loaded", rid = null;
    const pending = {};
    function reset() {
      if (worker) worker.terminate();
      worker = null; ready = null; rid = null; status = "not loaded";
      Object.keys(pending).forEach((k) => { pending[k].reject(new Error("city changed")); delete pending[k]; });
    }
    function call(key, msg, transfer, ms) {
      return withTimeout(new Promise((resolve, reject) => { pending[key] = { resolve, reject }; worker.postMessage(msg, transfer || []); }), ms || 30000);
    }
    function load() {
      const reg = regionFn();
      if (!reg) return Promise.reject(new Error("outside the covered cities"));
      if (ready && rid === reg.id) return ready;
      if (ready) reset();
      rid = reg.id;
      const url = regionFile(reg, "search");
      const t0 = Date.now();
      status = "loading";
      const my = ready = (async () => {
        const res = await fetch(url);
        if (!res.ok) throw new Error("search data: HTTP " + res.status);
        const buf = await res.arrayBuffer();
        let stats;
        try {
          if (typeof Worker === "undefined") throw new Error("no Worker support");
          if (regionFn !== activeRegion && typeof Blob === "undefined") throw new Error("no Blob support");
          const parts = await Promise.all(["vendor/fflate.min.js", "search-worker.js"].map((u) =>
            fetch(u).then((r) => { if (!r.ok) throw new Error(u + ": HTTP " + r.status); return r.text(); })));
          worker = new Worker(URL.createObjectURL(new Blob([parts[0], "\n", parts[1]], { type: "application/javascript" })));
          worker.onmessage = (ev) => {
            const m = ev.data || {}, key = m.type === "loaded" ? "load" : m.id, p = pending[key];
            if (!p) return;
            delete pending[key];
            if (m.ok === false) p.reject(new Error(m.error)); else p.resolve(m);
          };
          stats = (await call("load", { type: "load", buffer: buf }, [buf], 60000)).stats;
        } catch (e) {
          // (one area at a time on the main thread: no neighbouring areas there)
          if (regionFn !== activeRegion) throw e;
          console.warn("search worker unavailable, searching on the main thread: " + e.message);
          if (worker) worker.terminate();
          worker = null;
          const loadScript = (src) => new Promise((ok, no) => { const el = document.createElement("script"); el.src = src; el.onload = ok; el.onerror = () => no(new Error("cannot load " + src)); document.head.appendChild(el); });
          if (!window.fflate) await loadScript("vendor/fflate.min.js");
          if (!window.GPSSearch) await loadScript("search-worker.js");
          stats = window.GPSSearch.load(buf.byteLength ? buf : await (await fetch(url)).arrayBuffer());
        }
        status = reg.name + ": " + stats.places + " places, " + stats.addresses + " addresses, " + stats.streets + " streets";
        console.log("GPSMAPS search index loaded (" + reg.id + "): " + status + " in " + (Date.now() - t0) + " ms" + (worker ? " (worker)" : " (main thread)"));
        return stats;
      })();
      my.catch((e) => { if (ready === my) { status = "failed: " + e.message; ready = null; } });
      return my;
    }
    async function search(q, origin) {
      await regionsReady();
      await load();
      if (worker) { const id = ++seq; return (await call(id, { type: "search", id, q, origin: { lon: origin.lon, lat: origin.lat } })).result; }
      return window.GPSSearch.search(q, origin);
    }
    return { load, search, reset, status: () => status, region: () => rid };
  }
  function activeRegion() { return Regions.active; }
  const LocalSearch = makeSearch(activeRegion);
  // Search in a neighbouring area (overlapping box): only after the user taps "Search <area> too"
  // (its search file is downloaded then, never before), for the rest of the visit in that area.
  const Neighbours = {
    on: {},       // region id -> makeSearch instance
    list() { return Regions.active ? RouteLink.neighbours(Regions.list, Regions.active) : []; },
    // areas further away that the typed text names ("Inner Harbor Baltimore", "Scranton"): offered too
    named(q) {
      const norm = (s) => " " + s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ", words = norm(q);
      const hit = (r) => (r.name + "," + r.description).split(/[,;:()+]/).map(norm).filter((w) => w.length > 5 && words.indexOf(w) >= 0)
        .reduce((m, w) => Math.max(m, w.length), 0);
      return Regions.list.filter((r) => r !== Regions.active && r.overview && Regions.active && r.overview === Regions.active.overview && hit(r))
        .sort((x, y) => hit(y) - hit(x)).slice(0, 3);
    },
    enabled(id) { return !!this.on[id]; },
    enable(r) {
      if (!this.on[r.id]) { this.on[r.id] = makeSearch(() => r); console.log("GPSMAPS search: also searching " + r.id + " (neighbouring area)"); }
      return this.on[r.id];
    },
    reset() { Object.keys(this.on).forEach((k) => this.on[k].reset()); this.on = {}; },
    ids() { return Object.keys(this.on); }
  };

  // ----- online fallback (Photon, Nominatim): DISABLED -----
  // Search is 100% on the device: the CI benchmark (tests/search-benchmark.js, every city) finds
  // our own search file as good as or better than Photon everywhere, so the app sends Photon
  // nothing at all. The code below is kept only as an optional backup and is never reached
  // while ONLINE_FALLBACK is false.
  // To re-enable it: set ONLINE_FALLBACK = true here, and uncomment the "Online search" switches
  // in index.html (Settings: Search URL, Search type, Online search fallback; Privacy: Online
  // search fallback) and restore the privacy text there and in README.md. It then works as
  // before: only for word queries the local data does not know, never for addresses or numbers,
  // never when switched off, and with NO location: only the typed words and the fixed box of
  // the active city from regions.json (the same for every user); results ranked here.
  const ONLINE_FALLBACK = false;
  const ONLINE_KEY = "gpsmaps.onlineSearch";
  function onlineAllowed() { return ONLINE_FALLBACK && localStorage.getItem(ONLINE_KEY) !== "0"; }
  function setOnlineAllowed(on) { localStorage.setItem(ONLINE_KEY, on ? "1" : "0"); }
  function looksLikeAddress(q) { return /^\s*\d+[a-z]?\b/i.test(q) || !/[a-z]{2,}/i.test(q); }
  function wordQuery(q) { return /[a-z]{3,}/i.test(q) && !looksLikeAddress(q); }

  function searchUrl(q, type, baseUrl) {
    const base = String(baseUrl).replace(/\/+$/, "");
    const A = areaBox();
    if (type === "nominatim") { // no position at all, only the fixed box of the city
      const u = /\/search$/.test(base) ? base : base + "/search";
      const vb = [A[0], A[3], A[2], A[1]].join(",");
      return u + "?format=jsonv2&addressdetails=1&limit=15&viewbox=" + vb + "&bounded=1&q=" + encodeURIComponent(q);
    }
    return base + "?limit=20&lang=en&bbox=" + A.join(",") + "&q=" + encodeURIComponent(q);
  }
  async function fetchJson(url, signal) {
    const init = { headers: { Accept: "application/json" }, credentials: "omit", referrerPolicy: "no-referrer" };
    if (signal) init.signal = signal;
    const r = await withTimeout(fetch(url, init), 8000);
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // One Photon request; Nominatim (its policy forbids autocomplete) only after Enter when
  // Photon failed.
  async function geocode(q, explicit, signal) {
    const o = searchOrigin(); // used only locally, for ranking
    const tries = [[CFG.searchType || "photon", CFG.searchUrl]];
    if (explicit && tries[0][0] !== "nominatim" && CFG.fallbackSearchUrl) tries.push(["nominatim", CFG.fallbackSearchUrl]);
    let lastErr = null;
    for (let i = 0; i < tries.length; i++) {
      try {
        const raw = parseResults(await fetchJson(searchUrl(q, tries[i][0], tries[i][1]), signal), tries[i][0]);
        return { items: rankResults(raw, q, o), origin: o, via: tries[i][0] };
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
        lastErr = e;
        console.warn("search via " + tries[i][1] + " failed: " + e.message);
      }
    }
    throw lastErr;
  }

  const KIND = { pharmacy: "Pharmacy", supermarket: "Supermarket", cafe: "Café", restaurant: "Restaurant", fast_food: "Fast food",
    bank: "Bank", atm: "ATM", fuel: "Gas station", park: "Park", station: "Station", hospital: "Hospital", school: "School",
    convenience: "Convenience store", department_store: "Department store", hotel: "Hotel", library: "Library", bar: "Bar",
    museum: "Museum", parking: "Parking", stop: "Stop", platform: "Platform", university: "University" };
  function parseResults(json, type) {
    if (type === "nominatim") {
      return (json || []).map((r) => {
        const parts = String(r.display_name || "").split(",");
        const name = r.name || parts[0];
        return { name, sub: parts.slice(name === parts[0] ? 1 : 0, 4).join(",").trim(), lon: +r.lon, lat: +r.lat };
      });
    }
    return ((json && json.features) || []).map((f) => {
      const p = f.properties || {};
      const street = [p.housenumber, p.street].filter(Boolean).join(" ");
      const name = p.name || street || p.city || "Unnamed";
      const kind = p.name && KIND[p.osm_value] ? KIND[p.osm_value] : "";
      const sub = [kind, p.name ? street : "", p.district || p.locality || "", p.city && p.city !== name ? p.city : ""]
        .filter(Boolean).join(", ");
      return { name, sub, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
    });
  }

  function norm(s) {
    s = String(s || "").toLowerCase();
    return s.normalize ? s.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : s;
  }
  // Inside the area only, de-duplicated, then by how well the name matches and nearest first
  // within each group: 0 = the name is the query ("Walgreens", "Millennium Park"),
  // 1 = starts with it (also while typing "Walg"), 2 = contains every word, 3 = the words
  // are in the address, 4 = anything else Photon found.
  function rankResults(items, q, o) {
    const nq = norm(q).replace(/[^a-z0-9]+/g, " ").trim();
    const toks = nq.split(" ").filter(Boolean);
    const out = [];
    items.forEach((it) => {
      if (!isFinite(it.lat) || !isFinite(it.lon) || !inArea(it.lon, it.lat)) return;
      if (out.some((x) => x.name === it.name && distM(x.lon, x.lat, it.lon, it.lat) < 60)) return;
      it.dist = distM(o.lon, o.lat, it.lon, it.lat);
      const nm = norm(it.name).replace(/[^a-z0-9]+/g, " ").trim(), all = norm(it.name + " " + it.sub);
      it.tier = nm === nq ? 0 : (nm.indexOf(nq) === 0 ? 1 : (toks.every((t) => nm.indexOf(t) >= 0) ? 2 :
        (toks.every((t) => all.indexOf(t) >= 0) ? 3 : 4)));
      out.push(it);
    });
    out.sort((a, b) => a.tier - b.tier || a.dist - b.dist);
    return out.slice(0, 12);
  }

  function parseCoords(q) {
    const m = q.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (!m) return null;
    const lat = +m[1], lon = +m[2];
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return [{ name: lat.toFixed(5) + ", " + lon.toFixed(5), sub: "Coordinates", lat, lon }];
  }

  // this area's results plus those of neighbouring areas: one list, best match then nearest first
  // (a place in the overlap is in both files: kept once)
  function mergeAreaResults(items, more) {
    const out = items.slice();
    more.forEach((m) => (m.res.items || []).forEach((it) => {
      if (out.some((x) => x.name === it.name && distM(x.lon, x.lat, it.lon, it.lat) < 60)) return;
      it.area = m.r.id;
      it.sub = (it.sub ? it.sub + " \u00b7 " : "") + m.r.name;
      out.push(it);
    }));
    out.sort((a, b) => a.tier - b.tier || a.dist * (a.w || 1) - b.dist * (b.w || 1));
    return out.slice(0, 15);
  }

  function attachSearch(input, list, onPick, extraItems) {
    let timer = null, seq = 0, ctrl = null;
    const main = list.id === "searchResults";
    let picked = null, home = false;   // the name last picked; the list shows the saved places
    function choose(it) {
      list.classList.add("hidden");
      input.blur();
      picked = it.name;
      if (!it.mine) Places.visit(it);
      onPick(it);
    }
    // nothing typed yet: the saved places (in the search bar also "Save my parking" and "History")
    function renderHome() {
      clearTimeout(timer);
      seq++;
      if (ctrl) ctrl.abort();
      render([]);
      const row = (cls, name, sub, right, fn) => {
        const li = document.createElement("li");
        li.className = cls;
        li.innerHTML = '<span class="r-text"><span class="r-name">' + esc(name) + "</span>" + (sub ? '<span class="r-sub">' + esc(sub) + "</span>" : "") + "</span>" +
          (right ? '<span class="r-dist">' + esc(right) + "</span>" : "");
        li.addEventListener("click", fn);
        list.appendChild(li);
      };
      const close = (fn) => () => { list.classList.add("hidden"); input.blur(); fn(); };
      if (main) row("r-more r-park", "Save my parking", "", "", close(saveParking));
      Places.saved().forEach((p) => {
        const it = Places.item(p);
        row("r-saved", it.name, it.sub, myLoc ? fmtDist(distM(myLoc.lon, myLoc.lat, it.lon, it.lat)) : "", () => choose(it));
      });
      if (main && Places.history().length) row("r-more r-history", "History", "", "", close(() => openPlaces("history")));
      home = true;
    }
    const onlineCache = {};
    function render(items, note, onlineQ, more) {
      list.innerHTML = "";
      home = false;
      if (list.id === "dirResults") placeDirResults();
      // saved places whose name fits what is typed come first ("home", "parking")
      const mine = Places.match(input.value);
      const all = (extraItems ? extraItems() : []).concat(mine, items.filter((it) => !mine.some((m) => Places.same(m, it))));
      all.forEach((it) => {
        const li = document.createElement("li");
        if (it.dist != null) {
          li.setAttribute("data-lat", it.lat); li.setAttribute("data-lon", it.lon);
          li.setAttribute("data-dist", Math.round(it.dist)); li.setAttribute("data-tier", it.tier);
          li.setAttribute("data-w", it.w || 1);
          li.setAttribute("data-src", it.src || "local");
          if (it.area) li.setAttribute("data-area", it.area);
        }
        li.innerHTML = '<span class="r-text"><span class="r-name">' + esc(it.name) + "</span>" +
          (it.sub ? '<span class="r-sub">' + esc(it.sub) + "</span>" : "") + "</span>" +
          (it.dist != null ? '<span class="r-dist">' + fmtDist(it.dist) + "</span>" : "");
        if (it.saved) li.className = "r-saved";
        li.addEventListener("click", () => choose(it));
        list.appendChild(li);
      });
      if (note) list.insertAdjacentHTML("beforeend", '<li class="r-empty">' + esc(note) + "</li>");
      // neighbouring areas: one tap downloads that area's search file and searches it too
      (more || []).forEach((r) => {
        const li = document.createElement("li");
        li.className = "r-more";
        li.setAttribute("data-region", r.id);
        const sz = (Regions.sizes[r.id] || {}).searchBytes;
        li.innerHTML = '<span class="r-text"><span class="r-name">Search ' + esc(r.name) + ' too</span><span class="r-sub">' + (Regions.active && RouteLink.areasOverlap(Regions.active, r) ? "Next area" : "Another area") +
          (sz ? " \u00b7 downloads its search data once (" + mb(sz) + ")" : "") + "</span></span>";
        li.addEventListener("click", (e) => {
          e.stopPropagation();
          Neighbours.enable(r);
          const q = input.value.trim();
          if (q.length >= 2) run(q, true);
        });
        list.appendChild(li);
      });
      if (onlineQ) {
        const li = document.createElement("li");
        li.className = "r-online";
        li.textContent = "Search online for \u201c" + onlineQ + "\u201d";
        li.addEventListener("click", () => run(onlineQ, true, true));
        list.appendChild(li);
      }
      list.classList.remove("hidden");
    }
    async function goOnline(q, explicit, my) {
      if (ctrl) ctrl.abort();
      ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const key = q.toLowerCase();
      const t0 = Date.now();
      try {
        const res = onlineCache[key] || await geocode(q, explicit, ctrl && ctrl.signal);
        if (my !== seq) return;
        onlineCache[key] = res;
        res.items.forEach((it) => { it.src = "online"; });
        console.log("GPSMAPS search online \"" + q + "\": " + res.items.length + " results in " + (Date.now() - t0) + " ms via " + res.via);
        render(res.items, res.items.length ? "From online search (" + (res.via === "nominatim" ? "Nominatim" : "Photon") + ")" : "No results in the " + regionName() + " area");
      } catch (e) {
        if (my !== seq || (e && e.name === "AbortError")) return;
        render([], "Online search unavailable (" + e.message + "). Press Enter to retry.");
      }
    }
    function renderOutside() {
      // outside every covered city: no local data and nothing sent online; offer the cities
      list.innerHTML = "";
      list.insertAdjacentHTML("beforeend", '<li class="r-empty">' + esc("You are outside the covered cities. " + availableText()) + "</li>");
      Regions.list.forEach((r) => {
        const li = document.createElement("li");
        li.className = "r-region";
        li.setAttribute("data-region", r.id);
        li.innerHTML = '<span class="r-text"><span class="r-name">' + esc(r.name) + '</span><span class="r-sub">Use this city</span></span>';
        li.addEventListener("click", () => { pinRegion(r.id, true); input.dispatchEvent(new Event("input")); });
        list.appendChild(li);
      });
      list.classList.remove("hidden");
    }
    async function run(q, explicit, forceOnline) {
      const my = ++seq;
      if (ctrl) ctrl.abort();
      await regionsReady();
      if (my !== seq) return;
      if (!Regions.active) { console.log("GPSMAPS search outside the covered cities \"" + q + "\""); renderOutside(); return; }
      const where = regionName();
      if (forceOnline) {
        if (onlineAllowed() && wordQuery(q)) return goOnline(q, true, my);
        return render([], onlineAllowed() ? "Addresses and numbers are only searched in the " + where + " data" : "Online search is off (menu \u203a Privacy)");
      }
      const o = searchOrigin();
      const t0 = Date.now();
      let local = null, err = null;
      if (LocalSearch.status() === "loading" || LocalSearch.status() === "not loaded") render([], "Loading " + where + " search data\u2026");
      try { local = await LocalSearch.search(q, o); } catch (e) { err = e; console.warn("GPSMAPS local search: " + e.message); }
      if (my !== seq) return;
      const addressLike = (local && local.addressLike) || looksLikeAddress(q);
      if (local) console.log("GPSMAPS search local \"" + q + "\": " + local.items.length + " results in " + (Date.now() - t0) +
        " ms, nearest first from " + (o.user ? "your location" : "the map") + (addressLike ? ", address" : "") + ": " +
        local.items.slice(0, 4).map((it) => it.name + " " + Math.round(it.dist) + "m").join(", "));
      // neighbouring areas the user chose to search too; the others are offered when this area
      // has no good match
      const nbs = Neighbours.list();
      let items = local ? local.items : [];
      const on = Regions.list.filter((r) => r !== Regions.active && Neighbours.enabled(r.id));
      if (on.length) {
        if (on.some((r) => /^(not loaded|loading)$/.test(Neighbours.on[r.id].status()))) render(items, "Loading " + on.map((r) => r.name).join(", ") + " search data\u2026");
        const more = await Promise.all(on.map((r) => Neighbours.on[r.id].search(q, o).then((res) => ({ r, res }), (e) => { console.warn("GPSMAPS search " + r.id + ": " + e.message); return null; })));
        if (my !== seq) return;
        items = mergeAreaResults(items, more.filter(Boolean));
        console.log("GPSMAPS search neighbours \"" + q + "\" (" + on.map((r) => r.id).join(", ") + "): " + items.length + " results: " +
          items.slice(0, 4).map((it) => it.name + (it.area ? " [" + it.area + "]" : "") + " " + Math.round(it.dist) + "m").join(", "));
      }
      const named = Neighbours.named(q);
      const offer = named.concat(nbs.filter((r) => named.indexOf(r) < 0)).filter((r) => !Neighbours.enabled(r.id) && (named.indexOf(r) >= 0 || !items.length || items[0].tier >= 2 || items.length < 3));
      if (items.length) {
        render(items, null, onlineAllowed() && wordQuery(q) && !addressLike ? q : null, offer);
        return;
      }
      if (addressLike) { render([], "Address not found in " + where + " data", null, offer); return; }
      if (!onlineAllowed()) { render([], (err ? "Search data not available" : "No results in " + where + " data") + (ONLINE_FALLBACK ? ". Online search is off (menu \u203a Privacy)." : ". Search runs only on your device."), null, offer); return; }
      if (!wordQuery(q)) { render([], "No results in " + where + " data"); return; }
      if (!explicit && (CFG.searchType || "photon") === "nominatim") { render([], "Not in the " + where + " data. Press Enter to search online."); return; }
      if (!explicit) {
        // not known locally: go online only once the user has stopped typing
        render([], "Not in the " + where + " data \u2013 searching online\u2026");
        await new Promise((r) => setTimeout(r, 700));
        if (my !== seq) return;
      }
      goOnline(q, explicit, my);
    }
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { renderHome(); return; }
      const coords = parseCoords(q);
      if (coords) { seq++; render(coords); return; }
      timer = setTimeout(() => run(q, false), 150); // debounced search-as-you-type (local)
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") list.classList.add("hidden");
      if (e.key === "Enter") {
        clearTimeout(timer);
        const q = input.value.trim();
        if (q.length >= 2 && !parseCoords(q)) run(q, true);
      }
    });
    const open = () => { if (!main || input.value.trim().length < 2 || input.value === picked) renderHome(); };
    input.addEventListener("focus", () => { regionsReady().then(() => LocalSearch.load()).catch(() => {}); open(); });
    input.addEventListener("click", () => { if (list.classList.contains("hidden")) open(); });
    // leaving the search bar closes the saved places (pressing a row must not count as leaving)
    list.addEventListener("mousedown", (e) => { if (e.target.closest && e.target.closest("li")) e.preventDefault(); });
    if (main) input.addEventListener("blur", () => setTimeout(() => { if (home && document.activeElement !== input) list.classList.add("hidden"); }, 150));
  }

  // ---------- saved places, parking and history: kept in this browser only ----------
  const Places = (function () {
    const KEYS = { saved: "gpsmaps.saved", history: "gpsmaps.history" }, MAX_HISTORY = 500;
    function read(k) {
      try {
        const l = JSON.parse(localStorage.getItem(KEYS[k]) || "[]");
        return Array.isArray(l) ? l.filter((p) => p && p.name && isFinite(p.lat) && isFinite(p.lon)) : [];
      } catch (e) { return []; }
    }
    function write(k, l) {
      try { localStorage.setItem(KEYS[k], JSON.stringify(l)); return true; } catch (e) { toast("Could not save: this browser's storage is full or switched off"); return false; }
    }
    const slim = (p) => {
      const o = { name: p.name, sub: p.sub || "", lat: +p.lat, lon: +p.lon, ts: Date.now() };
      if (p.parking) { o.parking = true; o.at = p.at; o.sub = ""; }
      if (p.orig) o.orig = p.orig;
      return o;
    };
    function same(a, b) {
      return !a.parking === !b.parking && distM(a.lon, a.lat, b.lon, b.lat) < 5 && (a.name === b.name || a.orig === b.name || a.name === b.orig);
    }
    // parking first, then the newest
    const saved = () => read("saved").sort((a, b) => (b.parking ? 1 : 0) - (a.parking ? 1 : 0) || b.ts - a.ts);
    const history = () => read("history").sort((a, b) => b.ts - a.ts);
    const find = (p) => saved().find((s) => same(s, p));
    function add(p) { return write("saved", [slim(p)].concat(saved().filter((s) => !(p.parking ? s.parking : same(s, p))))); }
    const remove = (k, p) => write(k, read(k).filter((s) => !(s.ts === p.ts && same(s, p))));
    function rename(p, name) {
      return write("saved", read("saved").map((s) => (s.ts === p.ts && same(s, p) ? Object.assign(s, { orig: s.orig || s.name, name }) : s)));
    }
    // every place looked up or driven to, newest first; the same place again right away counts once
    function visit(p) {
      const h = history();
      if (h[0] && same(h[0], p)) h.shift();
      write("history", [slim(p)].concat(h).slice(0, MAX_HISTORY));
    }
    const item = (p) => ({ name: p.name, sub: p.parking ? "Saved " + when(p.at) : p.sub, lat: p.lat, lon: p.lon, parking: p.parking, at: p.at, orig: p.orig, saved: true });
    function match(q) {
      const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
      if (words.join("").length < 2) return [];
      return saved().filter((p) => {
        const has = p.name.toLowerCase().split(/[^a-z0-9\u0080-\uffff]+/);
        return words.every((w) => has.some((h) => h.indexOf(w) === 0));
      }).map(item);
    }
    return { saved, history, find, add, remove, rename, visit, item, match, same, clearHistory: () => write("history", []) };
  })();
  // "today 3:12 PM", "yesterday 9:05 AM", "Dec 30, 9:05 AM"
  function when(ts) {
    const d = new Date(ts), now = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const ago = Math.round((day(now) - day(d)) / 86400000), t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (ago === 0) return "today " + t;
    if (ago === 1) return "yesterday " + t;
    return d.toLocaleDateString([], d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" }) + ", " + t;
  }

  // "Save my parking": one tap. Waits a few seconds for a good GPS fix when there is none yet.
  let parkingWait = null;
  function parkingFix(maxAcc) { return myLoc && myLoc.source !== "cache" && Date.now() - myLoc.recv < 15000 && (myLoc.acc || 0) <= maxAcc; }
  function saveParking() {
    if (parkingWait) return;
    if (parkingFix(30)) { storeParking(); return; }
    toast("Finding your exact location\u2026", 0);
    if (hasGeo() && !deniedShown) {
      navigator.geolocation.getCurrentPosition((p) => onBrowserPos(p, "parking"), () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
      boost(15000);
      refreshWatch("parking");
    }
    const t0 = Date.now();
    parkingWait = setInterval(() => {
      const late = Date.now() - t0 > 12000;
      if (!parkingFix(30) && !late) return;
      clearInterval(parkingWait);
      parkingWait = null;
      if (parkingFix(late ? 200 : 30)) storeParking();
      else toast("Parking not saved: your location isn't exact enough yet. Try again outdoors.", 6000);
    }, 200);
  }
  function storeParking() {
    const p = { name: "My parking", parking: true, lat: myLoc.lat, lon: myLoc.lon, at: Date.now() };
    if (!Places.add(p)) return;
    Places.visit(p);   // earlier parking spots stay in the history
    console.log("GPSMAPS parking saved " + p.lat.toFixed(5) + "," + p.lon.toFixed(5) + " \u00b1" + Math.round(myLoc.acc || 0) + "m");
    showPlace(Places.item(p));
    toast("Parking saved" + (myLoc.acc > 30 ? " (your location is only exact to about " + fmtDist(myLoc.acc) + ")" : ""));
  }

  // menu > Saved places / History
  const ICON_EDIT = '<svg class="bi" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z"/></svg>';
  let placesKind = "saved";
  function openPlaces(kind) {
    placesKind = kind;
    closeDrawer();
    $("placesTitle").textContent = kind === "saved" ? "Saved places" : "History";
    $("placesClear").textContent = "Clear history";
    renderPlaces();
    $("placesDlg").classList.remove("hidden");
    $("placesList").scrollTop = 0;
  }
  function renderPlaces() {
    const isSaved = placesKind === "saved", list = isSaved ? Places.saved() : Places.history(), box = $("placesList");
    $("placesClear").classList.toggle("hidden", isSaved || !list.length);
    box.innerHTML = list.length ? "" : '<p class="dlg-note">' + (isSaved ? "No saved places yet. Tap the star next to a place's name to save it." : "No history yet.") + "</p>";
    list.forEach((p) => {
      const it = Places.item(p), row = document.createElement("div");
      if (!isSaved) { const t = when(p.ts); it.sub = t.charAt(0).toUpperCase() + t.slice(1) + (p.sub ? " \u00b7 " + p.sub : ""); }
      row.className = "place-row";
      row.innerHTML = '<button class="pr-main"><span class="ro-name">' + esc(it.name) + '</span><span class="ro-sub">' + esc(it.sub) + "</span></button>" +
        (isSaved && !p.parking ? '<button class="icon-btn pr-edit" title="Rename" aria-label="Rename ' + esc(it.name) + '">' + ICON_EDIT + "</button>" : "") +
        '<button class="icon-btn pr-x" title="Remove" aria-label="Remove ' + esc(it.name) + '">\u00d7</button>';
      row.querySelector(".pr-main").onclick = () => {
        $("placesDlg").classList.add("hidden");
        Places.visit(p);
        showPlace(Places.item(p));
      };
      row.querySelector(".pr-x").onclick = () => { Places.remove(placesKind, p); renderPlaces(); updateSaveStar(); };
      const edit = row.querySelector(".pr-edit");
      if (edit) edit.onclick = () => {
        const inp = document.createElement("input");
        inp.value = p.name;
        inp.maxLength = 60;
        inp.setAttribute("aria-label", "Name");
        row.replaceChild(inp, row.firstChild);
        edit.remove();
        let done = false;
        const finish = (keep) => {
          if (done) return;
          done = true;
          const name = inp.value.trim();
          if (keep && name && name !== p.name) Places.rename(p, name);
          renderPlaces();
        };
        inp.onkeydown = (e) => { if (e.key === "Enter") finish(true); if (e.key === "Escape") finish(false); };
        inp.onblur = () => setTimeout(() => finish(true), 100);
        inp.focus();
        inp.select();
      };
      box.appendChild(row);
    });
    if (theme()) Themes.icons(theme());
  }

  // ---------- place / pin ----------
  function pinElement() {
    const d = document.createElement("div");
    d.innerHTML = '<svg class="pin" viewBox="0 0 27 43"><path fill="#ea4335" stroke="#a52714" d="M13.5 1C6.6 1 1 6.6 1 13.5 1 23 13.5 42 13.5 42S26 23 26 13.5C26 6.6 20.4 1 13.5 1z"/><circle cx="13.5" cy="13.5" r="5" fill="#a52714"/></svg>';
    return d.firstChild;
  }
  function setPlaceMarker(lon, lat) {
    if (!placeMarker) placeMarker = new maplibregl.Marker({ element: pinElement(), anchor: "bottom" });
    placeMarker.setLngLat([lon, lat]).addTo(map);
  }

  const ICON_SHARE = '<svg class="bi" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11A2.99 2.99 0 0 0 21 5a3 3 0 1 0-5.91.7L8.04 9.81A2.99 2.99 0 0 0 3 12a2.99 2.99 0 0 0 5.04 2.19l7.12 4.16c-.05.21-.08.43-.08.65A2.92 2.92 0 1 0 18 16.08z"/></svg>';

  const ICON_STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>';
  function updateSaveStar() {
    const b = $("sheetSave");
    if (!b || !selected) return;
    const on = !!Places.find(selected);
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.title = on ? "Saved. Tap to remove" : "Save this place";
  }
  function showPlace(p) {
    selected = p;
    setPlaceMarker(p.lon, p.lat);
    map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 15) });
    setFollow(false);
    openSheet(
      '<div class="place-head"><h2>' + esc(p.name) + '</h2><button id="sheetSave" class="icon-btn" aria-label="Save this place">' + ICON_STAR + "</button></div>" +
      '<div class="sub">' + esc(p.sub || (p.lat.toFixed(5) + ", " + p.lon.toFixed(5))) +
      (myLoc && myLoc.source !== "cache" ? " · " + fmtDist(distM(myLoc.lon, myLoc.lat, p.lon, p.lat)) + " away" : "") + "</div>" +
      // the coordinates button copies a link to this place (#place=lat,lon&name=...)
      '<div class="actions"><button class="btn primary" id="sheetDir">Directions</button>' +
      '<button class="btn" id="sheetCopy" title="Copy a link to this place" aria-label="Copy a link to this place">' +
      p.lat.toFixed(5) + ", " + p.lon.toFixed(5) + "</button></div>"
    );
    const nm = p.name === "Dropped pin" ? "" : p.name;
    updateSaveStar();
    $("sheetSave").onclick = () => {
      const s = Places.find(p);
      if (s ? Places.remove("saved", s) : Places.add(p)) toast(s ? "Removed from your saved places" : "Saved");
      updateSaveStar();
    };
    $("sheetDir").onclick = () => { Places.visit(p); openDirections(p); };
    $("sheetCopy").onclick = () => {
      const url = RouteLink.buildPlaceUrl(shareBase(), { lat: p.lat, lon: p.lon, name: nm });
      console.log("GPSMAPS copy place link " + url);
      copyText(url, "Link to this place copied");
    };
  }

  function dropPin(lngLat) {
    showPlace({ name: "Dropped pin", sub: lngLat.lat.toFixed(5) + ", " + lngLat.lng.toFixed(5), lon: lngLat.lng, lat: lngLat.lat });
  }

  function openSheet(html) {
    $("sheetBody").innerHTML = html;
    $("sheet").classList.remove("hidden");
    document.body.classList.add("sheet-open");
    if (theme()) Themes.icons(theme()); // the sheet's own icons
    measureSheet();
  }
  function measureSheet() {
    requestAnimationFrame(() => document.body.style.setProperty("--sheet-h", Math.min($("sheet").offsetHeight, window.innerHeight * 0.5) + "px"));
  }
  function closeSheet() {
    $("sheet").classList.add("hidden");
    document.body.classList.remove("sheet-open");
  }

  // ---------- built-in router: prebuilt road graph + A* in a Web Worker ----------
  const Router = (function () {
    let worker = null, seq = 0, status = "not loaded yet", rid = null;
    const pending = {};
    function reset() {
      if (worker) worker.terminate();
      worker = null; rid = null;
      Object.keys(pending).forEach((k) => { pending[k].reject(new Error("city changed")); delete pending[k]; });
    }
    function text(u) {
      return fetch(u).then((r) => { if (!r.ok) throw new Error(u + ": HTTP " + r.status); return r.text(); });
    }
    function scriptTag(src) {
      return new Promise((res, rej) => {
        const el = document.createElement("script");
        el.src = src; el.onload = res; el.onerror = () => rej(new Error("cannot load " + src));
        document.head.appendChild(el);
      });
    }
    // The worker is created from a Blob of (fflate + router-worker.js), which works the
    // same on GitHub Pages, a local server and inside the Android app's asset loader.
    async function startWorker() {
      const parts = await Promise.all([text("vendor/fflate.min.js"), text("route-link.js"), text("router-worker.js")]);
      const url = URL.createObjectURL(new Blob([parts[0], "\n", parts[1], "\n", parts[2]], { type: "application/javascript" }));
      const w = new Worker(url);
      w.onmessage = (ev) => {
        const m = ev.data || {};
        const key = m.type === "loaded" ? "load" : m.id;
        const p = pending[key];
        if (!p) return;
        delete pending[key];
        if (m.ok === false) p.reject(new Error(m.error)); else p.resolve(m);
      };
      w.onerror = (ev) => {
        Object.keys(pending).forEach((k) => { pending[k].reject(new Error("worker error: " + (ev.message || "?"))); delete pending[k]; });
      };
      return w;
    }
    function call(key, msg, transfer, timeoutMs) {
      return withTimeout(new Promise((resolve, reject) => {
        pending[key] = { resolve, reject };
        worker.postMessage(msg, transfer || []);
      }), timeoutMs || 60000);
    }
    // The road graph of the trip's area in memory; for a trip into a neighbouring area, that
    // area's graph is downloaded then (not before) and joined to it in the worker (merge), so one
    // route runs across both. ids: the areas in memory now.
    let ids = [], chain = Promise.resolve();
    function fetchGraph(reg) {
      const url = regionFile(reg, "graph");
      return fetch(url).then((res) => { if (!res.ok) throw new Error("road graph " + url + ": HTTP " + res.status); return res.arrayBuffer(); });
    }
    async function loadFirst(reg) {
      reset();
      ids = [];
      rid = reg.id;
      status = "loading " + reg.name + " road graph…";
      const t0 = Date.now();
      const buf = await fetchGraph(reg);
      let stats = null;
      try {
        if (typeof Worker === "undefined" || typeof Blob === "undefined") throw new Error("no Worker support");
        worker = await startWorker();
        const copy = buf.slice(0);
        stats = (await call("load", { type: "load", buffer: copy }, [copy], 60000)).stats;
      } catch (e) {
        console.warn("Web Worker routing unavailable, routing on the main thread: " + e.message);
        if (worker) worker.terminate();
        worker = null;
        if (!window.fflate) await scriptTag("vendor/fflate.min.js");
        if (!window.RouteLink) await scriptTag("route-link.js");
        if (!window.GPSRouter) await scriptTag("router-worker.js");
        stats = window.GPSRouter.load(buf);
      }
      ids = [reg.id];
      status = "built-in, " + reg.name + " (" + stats.vertices + " junctions, " + stats.edges + " road segments)";
      console.log("GPSMAPS graph loaded (" + reg.id + "): " + stats.vertices + " vertices, " + stats.edges + " edges, " +
        (buf.byteLength / 1048576).toFixed(1) + " MB in " + (Date.now() - t0) + " ms" + (worker ? " (worker)" : " (main thread)"));
      updateDrawerStatus();
      return stats;
    }
    async function join(reg, overview) {
      const t0 = Date.now(), sz = (Regions.sizes[reg.id] || {}).graphBytes;
      status = "loading " + reg.name + " road graph…";
      showAreaLoading("Loading directions for " + reg.name + (sz ? " (" + mb(sz) + ")" : "") + "\u2026");
      try {
        const buf = await fetchGraph(reg);
        let stats;
        if (worker) { const id = ++seq; stats = (await call(id, { type: "merge", id, buffer: buf, overview: !!overview }, [buf], 120000)).stats; }
        else stats = window.GPSRouter.merge(buf, !!overview);
        ids = ids.concat([reg.id]);
        rid = ids.join("+");
        status = "built-in, " + ids.map((x) => (regionById(x) || { name: x }).name).join(" + ") + " (" + stats.vertices + " junctions, " + stats.edges + " road segments)";
        console.log("GPSMAPS graph joined (" + reg.id + ") to " + ids[0] + ": " + stats.joined + " shared junctions, " + stats.duplicates +
          " shared road pieces, " + stats.vertices + " vertices, " + stats.edges + " edges in " + (Date.now() - t0) + " ms");
        updateDrawerStatus();
        return stats;
      } finally { hideAreaLoading(); }
    }
    // the road data of these areas in memory: one area, two neighbouring ones, or for a trip
    // between areas that do not touch: those of its points and, last, the main roads between them
    function ensure(areas, overview) {
      const want = areas.concat(overview ? [overview] : []).map((r) => r.id);
      const p = chain.then(async () => {
        if (want.every((x) => ids.indexOf(x) >= 0)) return;
        if (!(ids.length === 1 && want.indexOf(ids[0]) >= 0)) await loadFirst(areas[0]);
        for (const r of areas) if (ids.indexOf(r.id) < 0) await join(r);
        if (overview) await join(overview, true);
      });
      chain = p.catch((e) => { status = "failed: " + e.message; ids = []; reset(); updateDrawerStatus(); });
      return p;
    }
    // the city's road graph (opening directions loads it early)
    function load(reg) {
      reg = reg || Regions.active;
      if (!reg) return Promise.reject(new Error(availableText()));
      return ensure([reg]);
    }
    function prefer() { return ids.length ? ids : (Regions.active ? [Regions.active.id] : []); }
    function areasFor(points) {
      return RouteLink.areasForPoints(Regions.list, points, prefer(), Regions.overviews);
    }
    function noAreaText(r) {
      const e = r.ends || [];
      if (e[0] && e[1] && e[0] !== e[1]) return "This trip goes from " + e[0].name + " to " + e[1].name + ". Directions work inside one area, across two neighbouring areas, or between the areas of the US Northeast.";
      if (e[0] || e[1]) return "Part of this trip is outside the covered cities. " + availableText();
      return "Not in a covered city. " + availableText();
    }
    function callRoute(from, to, mode) {
      if (worker) { const id = ++seq; return call(id, { type: "route", id, from, to, mode }, null, 60000).then((m) => m.path); }
      return Promise.resolve().then(() => window.GPSRouter.route(from, to, mode));
    }
    // routes through the points in order ([lon, lat] each): one path per leg
    async function legs(points, mode) {
      await regionsReady();
      const r = areasFor(points);
      if (!r.areas.length) throw new Error(noAreaText(r));
      if (r.overview && (mode === "bike" || mode === "walk")) throw new Error("This trip is too long to " + (mode === "bike" ? "bike" : "walk") + ". Bike and walking directions work inside one area or across two neighbouring areas.");
      await ensure(r.areas, r.overview);
      const out = [];
      try {
        for (let i = 0; i < points.length - 1; i++) out.push(await callRoute(points[i], points[i + 1], mode));
      } catch (e) {
        // two neighbours whose roads do not meet inside them: over the main roads
        const ov = !r.overview && r.areas.length === 2 && /No route found|outside the routing area/.test(e.message) && mode !== "bike" && mode !== "walk" &&
          Regions.overviews.filter((o) => r.areas.every((a) => a.overview === o.id))[0];
        if (ov) {
          await ensure(r.areas, ov);
          out.length = 0;
          for (let i = 0; i < points.length - 1; i++) out.push(await callRoute(points[i], points[i + 1], mode));
          return out;
        }
        if (/outside the routing area/.test(e.message)) e.message += " (" + r.areas.map((x) => x.name).join(" + ") + "). " + availableText();
        throw e;
      }
      return out;
    }
    async function route(from, to, mode) { return (await legs([from, to], mode))[0]; }
    // turn list, times and analysis for a given line (the route of a route link)
    async function describe(coords, mode, reg, opts) {
      await regionsReady();
      const r = RouteLink.areasForLine(Regions.list, coords, prefer(), Regions.overviews,
        ((opts && opts.waypoints) || []).filter((w) => w && w.lat != null).map((w) => [w.lon, w.lat]));
      const areas = r.areas.length ? r.areas : (reg ? [reg] : []);
      if (!areas.length) throw new Error("Not in a covered city. " + availableText());
      await ensure(areas, r.areas.length ? r.overview : null);
      if (worker) {
        const id = ++seq;
        return (await call(id, { type: "describe", id, coords, mode, opts }, null, 60000)).path;
      }
      return window.GPSRouter.describe(coords, mode, opts);
    }
    return { load, route, legs, describe, reset, areasFor, ids: () => ids.slice(), status: () => status };
  })();

  // ---------- directions ----------
  const MODE_LABEL = { quiet: "Quiet & straight", fastest: "Fastest", bike: "Bike", walk: "Walk" };
  const MODE_SUB = { quiet: "Quiet streets, fewer turns", fastest: "Fastest route by car", bike: "Bike-friendly streets and trails", walk: "On foot, streets and paths" };
  let routeMode = localStorage.getItem("gpsmaps.mode") || "quiet";
  if (!MODE_LABEL[routeMode]) routeMode = "quiet";
  let routeSeq = 0;

  function setMode(m, recompute) {
    if (!MODE_LABEL[m]) return;
    routeMode = m;
    localStorage.setItem("gpsmaps.mode", m);
    Array.prototype.forEach.call(document.querySelectorAll("#modes .mode"), (b) => {
      const on = b.getAttribute("data-mode") === m;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
    });
    if (recompute && !$("dirPanel").classList.contains("hidden") && routeTo) computeRoute();
  }

  const myLocationItem = () => [{ name: "Your location", sub: myLoc ? "GPS ±" + Math.round(myLoc.acc || 0) + " m" : "Waiting for GPS…", mine: true }];

  // ---------- stops (more destinations): From, stops in order, To ----------
  // routeStops: the places between From and To (null = a row not filled in yet). The route goes
  // through them in order; rows are added with "+", removed with x and reordered by dragging
  // their handle (mouse, touch or the arrow keys).
  let routeStops = [];
  const MAX_STOPS = 8;  // with From and To: 10 points, like Google Maps
  const MINE = () => ({ mine: true, name: "Your location" });
  let stopMarkers = [];
  function filledStops() { return routeStops.filter(Boolean); }
  function stopName(p, k) { return p && p.name && !p.mine ? p.name : (p && p.mine ? "Your location" : "Stop " + k); }
  function dirRows() { return Array.prototype.slice.call($("dirInputs").querySelectorAll(".dirfield")); }
  function placeDirResults() { $("dirResults").style.top = Math.round($("dirPanel").getBoundingClientRect().bottom + 6) + "px"; }
  function renderStops() {
    const box = $("stopRows");
    box.innerHTML = "";
    routeStops.forEach((p, i) => {
      const row = document.createElement("div");
      row.className = "dirfield stop-row";
      row.setAttribute("data-stop", i);
      row.innerHTML = '<span class="dot-stop">' + (i + 1) + '</span><input class="stop-input" placeholder="Add stop" autocomplete="off" aria-label="Stop ' + (i + 1) + '">' +
        '<button class="row-x" title="Remove stop" aria-label="Remove stop ' + (i + 1) + '">\u00d7</button>' + DRAG_HANDLE;
      const inp = row.querySelector("input");
      inp.value = p ? p.name : "";
      attachSearch(inp, $("dirResults"), (q) => {
        routeStops[i] = q.mine ? MINE() : q;
        inp.value = routeStops[i].name;
        console.log("GPSMAPS stop " + (i + 1) + " set: " + routeStops[i].name);
        computeRoute();
      }, myLocationItem);
      row.querySelector(".row-x").onclick = () => removePoint(i + 1);
      box.appendChild(row);
    });
    const has = routeStops.length > 0;
    $("dirPanel").classList.toggle("has-stops", has);
    $("toInput").placeholder = has ? "Add stop" : "Choose destination";
    $("dirAdd").disabled = routeStops.length >= MAX_STOPS;
    $("dirSwap").title = has ? "Reverse the order" : "Swap";
    dirRows().forEach((r) => wireDrag(r));
    placeDirResults();
  }
  // all points in order: From (null = your location), stops, To (null = not chosen)
  function allPoints() { return [routeFrom || MINE()].concat(routeStops, [routeTo]); }
  function setAllPoints(list) {
    routeFrom = list[0] && !list[0].mine ? list[0] : null;
    routeTo = list[list.length - 1] || null;
    routeStops = list.slice(1, -1);
    $("fromInput").value = routeFrom ? routeFrom.name : "";
    $("toInput").value = routeTo ? routeTo.name : "";
    renderStops();
  }
  // "+": like Google Maps, the destination becomes a stop and a new destination row is added
  function addStop() {
    if (routeStops.length >= MAX_STOPS) return;
    if (!routeTo) { $("toInput").focus(); return; }
    routeStops.push(routeTo);
    routeTo = null;
    $("toInput").value = "";
    renderStops();
    console.log("GPSMAPS stop added (" + routeStops.length + " stops)");
    $("toInput").focus();
  }
  // k: index in allPoints() (1 .. last); removing To makes the last stop the destination
  function removePoint(k) {
    const list = allPoints();
    if (k <= 0 || k >= list.length || list.length <= 2) return;
    const gone = list.splice(k, 1)[0];
    setAllPoints(list);
    console.log("GPSMAPS stop removed: " + stopName(gone, k) + " (" + routeStops.length + " stops)");
    computeRoute();
  }
  function movePoint(from, to) {
    const list = allPoints();
    if (from === to || to < 0 || to >= list.length) return;
    const it = list.splice(from, 1)[0];
    list.splice(to, 0, it);
    setAllPoints(list);
    console.log("GPSMAPS stops reordered: " + allPoints().map((p, i) => stopName(p, i)).join(" > "));
    computeRoute();
  }
  const DRAG_HANDLE = '<span class="drag" role="button" tabindex="0" title="Drag to reorder" aria-label="Drag to reorder (or use the arrow keys)">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15h18v-2H3v2zm0 4h18v-2H3v2zm0-8h18V9H3v2zm0-6v2h18V5H3z"/></svg></span>';
  // drag a row by its handle: pointer events (mouse, pen, touch); touch events where there are none
  function wireDrag(row) {
    const h = row.querySelector(".drag");
    if (!h || h.wired) return;
    h.wired = true;
    let st = null;
    const yOf = (e) => (e.touches && e.touches[0] ? e.touches[0].clientY : (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : e.clientY));
    function down(e) {
      if (e.button > 0) return;
      e.preventDefault();
      const rows = dirRows(), idx = rows.indexOf(row);
      st = { y0: yOf(e), idx, to: idx, rows, mids: rows.map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; }), hgt: row.getBoundingClientRect().height + 6 };
      row.classList.add("dragging");
      if (e.pointerId != null && h.setPointerCapture) try { h.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    function move(e) {
      if (!st) return;
      e.preventDefault();
      const dy = yOf(e) - st.y0, c = st.mids[st.idx] + dy;
      let to = 0, best = Infinity;
      st.mids.forEach((m, i) => { const d = Math.abs(m - c); if (d < best) { best = d; to = i; } });
      st.to = to;
      st.rows.forEach((r, i) => {
        let t = 0;
        if (i === st.idx) t = dy;
        else if (st.idx < to && i > st.idx && i <= to) t = -st.hgt;
        else if (st.idx > to && i < st.idx && i >= to) t = st.hgt;
        r.style.transform = t ? "translateY(" + Math.round(t) + "px)" : "";
      });
    }
    function up() {
      if (!st) return;
      const s0 = st;
      st = null;
      s0.rows.forEach((r) => { r.style.transform = ""; r.classList.remove("dragging"); });
      if (s0.to !== s0.idx) movePoint(s0.idx, s0.to);
    }
    if (window.PointerEvent) {
      h.addEventListener("pointerdown", down);
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up);
      h.addEventListener("pointercancel", up);
    } else {
      h.addEventListener("touchstart", down, { passive: false });
      h.addEventListener("touchmove", move, { passive: false });
      h.addEventListener("touchend", up);
      h.addEventListener("mousedown", (e) => {
        down(e);
        const mm = (ev) => move(ev), mu = () => { up(); document.removeEventListener("mousemove", mm); document.removeEventListener("mouseup", mu); };
        document.addEventListener("mousemove", mm);
        document.addEventListener("mouseup", mu);
      });
    }
    h.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const i = dirRows().indexOf(row);
      movePoint(i, i + (e.key === "ArrowUp" ? -1 : 1));
      const r2 = dirRows()[Math.max(0, Math.min(dirRows().length - 1, i + (e.key === "ArrowUp" ? -1 : 1)))];
      if (r2 && r2.querySelector(".drag")) r2.querySelector(".drag").focus();
    });
  }
  function clearStopMarkers() { stopMarkers.forEach((m) => m.remove()); stopMarkers = []; }
  function drawStopMarkers(list) {
    clearStopMarkers();
    list.forEach((p, i) => {
      const el = document.createElement("div");
      el.className = "stop-mk";
      el.textContent = String(i + 1);
      el.title = p.name || "Stop " + (i + 1);
      stopMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map));
    });
  }

  function openDirections(dest, from) {
    $("topbar").classList.add("hidden");
    $("searchResults").classList.add("hidden");
    $("dirPanel").classList.remove("hidden");
    routeTo = dest || selected || null;
    routeFrom = from || null;
    routeStops = [];
    $("fromInput").value = routeFrom ? routeFrom.name : "";
    $("fromInput").placeholder = "Your location";
    $("toInput").value = routeTo ? routeTo.name : "";
    renderStops();
    // first route in this city: start loading its road graph now
    if (!CFG.routerUrl && !routeTo && Regions.active) Router.load().catch(() => {});
    if (routeTo) computeRoute(); else { closeSheet(); $("toInput").focus(); }
  }
  function closeDirections() {
    if (nav.active) { endNav("closed"); return; }
    routeSeq++;
    currentPath = null;
    shared = null;
    routeStops = [];
    renderStops();
    clearStopMarkers();
    $("dirPanel").classList.add("hidden");
    $("dirResults").classList.add("hidden");
    $("topbar").classList.remove("hidden");
    setOverlay("route", emptyFC());
    setOverlay("route-ends", emptyFC());
    setOverlay("route-done", emptyFC());
    closeSheet();
  }

  function pointOf(p) {
    if (!p || p.mine) return myLoc ? [myLoc.lon, myLoc.lat] : null;
    return [p.lon, p.lat];
  }

  async function graphhopperRoute(a, b, more) {
    const pts = more ? more : [a, b];
    const body = { points: pts, profile: CFG.profile || "quiet", points_encoded: false, instructions: true, locale: "en", calc_points: true };
    const r = await fetch(routerBase() + "route", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok || !j.paths || !j.paths.length) throw new Error(j.message || ("HTTP " + r.status));
    return j.paths[0];
  }

  // a route through several points: legs joined, "Arrive at <stop>" between them; path.stops
  // are the stops (for navigation)
  async function routeThrough(pts, places, mode) {
    let path;
    if (CFG.routerUrl) path = await graphhopperRoute(null, null, pts);
    else {
      const legs = await Router.legs(pts, mode);
      path = legs.length === 1 ? legs[0] : RouteLink.joinLegs(legs, places.map((p, i) => i === 0 ? "" : (i === places.length - 1 ? (p && !p.mine ? p.name : "") : stopName(p, i))), { stops: true });
    }
    path.stops = places.slice(1, -1).map((p, i) => ({ name: stopName(p, i + 1), lon: pts[i + 1][0], lat: pts[i + 1][1] }));
    return path;
  }

  async function computeRoute() {
    const a = pointOf(routeFrom);
    const b = pointOf(routeTo);
    if (!b) return;
    if (!a) { toast("Waiting for your location… or choose a start point"); return; }
    const stops = filledStops();
    const places = [routeFrom || MINE()].concat(stops, [routeTo]);
    const pts = places.map(pointOf);
    if (pts.some((x) => !x)) { toast("Waiting for your location…"); return; }
    const my = ++routeSeq;
    shared = null; // the user changed the route: it is no longer the one of the link
    openSheet('<div class="sub">Finding a route (' + esc(MODE_LABEL[routeMode]) + (stops.length ? ", " + stops.length + (stops.length > 1 ? " stops" : " stop") : "") + ')…</div>');
    try {
      const path = await routeThrough(pts, places, routeMode);
      if (my !== routeSeq) return;
      showRoute(path, a, b);
      console.log("GPSMAPS route ok mode=" + routeMode + " distance=" + Math.round(path.distance) + "m time=" +
        Math.round(path.time / 1000) + "s steps=" + (path.instructions || []).length + (stops.length ? " stops=" + stops.length : "") +
        (Router.ids().length > 1 ? " areas=" + Router.ids().join("+") : ""));
    } catch (e) {
      if (my !== routeSeq) return;
      console.warn("GPSMAPS route failed: " + e.message);
      openSheet('<h2>No route</h2><div class="sub">' + esc(e.message) + (CFG.routerUrl ? "<br>Router: " + esc(routerBase()) : "") + "</div>");
    }
  }

  const SIGN_ICON = { "-3": "↲", "-2": "↰", "-1": "↖", "0": "↑", "1": "↗", "2": "↱", "3": "↳", "4": "◉", "5": "◎", "6": "↻", "8": "↶" };

  function stepsHtml(path) {
    return (path.instructions || []).map((i, k) =>
      '<li data-step="' + k + '"' + (i.sign === 5 ? ' class="via"' : "") + '><span class="ic">' + turnIcon(SIGN_ICON[String(i.sign)] || "↑") + '</span><span class="t">' + esc(i.text) +
      '</span><span class="d">' + (i.distance > 0 ? fmtDist(i.distance) : "") + "</span></li>").join("");
  }

  function showRoute(path, a, b) {
    currentPath = path;
    const sh = path.shared || null;
    const line = { type: "Feature", geometry: path.points, properties: {} };
    setOverlay("route", line);
    setOverlay("route-done", emptyFC());
    const ends = [{ type: "Feature", geometry: { type: "Point", coordinates: path.points.coordinates[0] || a }, properties: {} }];
    if (sh) (sh.waypoints || []).slice(1, -1).filter((w) => !w.name).forEach((w) => ends.push({ type: "Feature", geometry: { type: "Point", coordinates: [w.lon, w.lat] }, properties: {} }));
    setOverlay("route-ends", { type: "FeatureCollection", features: ends });
    drawStopMarkers(path.stops || []);
    if (routeTo && !routeTo.mine) setPlaceMarker(b[0], b[1]);
    setFollow(false);
    const steps = stepsHtml(path);
    const mode = sh ? sh.mode : routeMode;
    const label = CFG.routerUrl && !sh ? "GraphHopper (" + esc(CFG.profile) + ")" : esc(MODE_SUB[mode] || "");
    const nStops = (path.stops || []).length;
    openSheet(
      (sh && sh.title ? '<h2 id="routeTitle">' + esc(sh.title) + "</h2>" : "") +
      (sh && sh.desc ? '<div class="sub" id="routeDesc">' + esc(sh.desc) + "</div>" : "") +
      '<div><span class="route-time">' + fmtTime(path.time) + '</span><span class="route-dist">(' + fmtDist(path.distance) + ")</span></div>" +
      '<div class="sub">' + label + (sh ? " &middot; shared route" : "") + " &middot; to " + esc(routeTo.name) +
      (nStops ? " via " + nStops + (nStops > 1 ? " stops" : " stop") : "") + "</div>" +
      // Start, Hide steps and a share icon on one row (the icon copies the route's link)
      '<div class="actions route-actions"><button class="btn primary" id="startNav">Start</button><button class="btn" id="showSteps">Hide steps</button>' +
      '<button class="btn icon-only" id="routeShare" title="Copy a link to this route" aria-label="Share route: copy its link">' + ICON_SHARE + "</button></div>" +
      '<ul class="steps" id="stepList">' + steps + "</ul>"
    );
    const bb = path.bbox; // [minLon, minLat, maxLon, maxLat]
    if (bb) {
      const top = $("dirPanel").offsetHeight + 30;
      const bottom = Math.min($("sheet").offsetHeight, window.innerHeight * 0.5) + 24;
      const pad = window.innerHeight - top - bottom > 120 ? { top, bottom, left: 30, right: 80 } : { top: 40, bottom: 40, left: 30, right: 80 };
      map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: pad, duration: 600, maxZoom: 17 });
    }
    $("showSteps").onclick = () => {
      const hidden = $("stepList").classList.toggle("hidden");
      $("showSteps").textContent = hidden ? "Steps" : "Hide steps";
    };
    $("startNav").onclick = startNav;
    // the link is made now, so that it is ready when Share route is tapped
    if (!path.shareUrl) path.shareUrl = routeShareUrl(path);
    $("routeShare").onclick = () => {
      Promise.resolve(path.shareUrl).then((u) => {
        console.log("GPSMAPS share route " + u);
        return copyText(u, "Route link copied" + (nStops ? " (with " + nStops + (nStops > 1 ? " stops)" : " stop)") : ""));
      }, (e) => toast("Can't make a link: " + e.message));
    };
  }

  // ---------- turn-by-turn navigation ----------
  // The route is projected to local metres once; every fix is snapped to it to get the
  // distance travelled, the next manoeuvre, what is left, and whether we are off the route.
  const nav = {
    active: false, path: null, steps: [], coords: null, xy: null, cum: null, total: 0,
    lon0: 0, lat0: 0, kx: 1, ky: 1, stepPos: [], step: 0, seg: 0, along: 0, remaining: 0, remainingTime: 0,
    offCount: 0, offSince: 0, offRoute: false, rerouting: false, lastReroute: 0, reroutes: 0, arrived: false,
    dest: null, destName: "", lastLine: -1, wake: null, followZoom: 17.5, zoomVotes: 0, bearing: 0,
    // following a shared route: {base: {path, coords, cum, total}, joinIdx, joinAlong, progress}
    // joinIdx = where the shared line starts in nav.coords, joinAlong = metres along the shared
    // line at that point, progress = metres along the shared line now
    shared: null,
    // stops still ahead: [{name, lon, lat, along}] (along = metres along nav.coords)
    stopsLeft: [], stopsDone: 0, fixes: 0
  };

  function navLoadPath(path) {
    const c = path.points.coordinates, n = c.length;
    nav.path = path; nav.coords = c; nav.steps = path.instructions || [];
    nav.lon0 = c[0][0]; nav.lat0 = c[0][1];
    nav.kx = 111320 * Math.cos(nav.lat0 * D2R); nav.ky = 110574;
    nav.xy = new Float64Array(n * 2); nav.cum = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      nav.xy[2 * i] = (c[i][0] - nav.lon0) * nav.kx;
      nav.xy[2 * i + 1] = (c[i][1] - nav.lat0) * nav.ky;
      if (i) nav.cum[i] = nav.cum[i - 1] + Math.hypot(nav.xy[2 * i] - nav.xy[2 * i - 2], nav.xy[2 * i + 1] - nav.xy[2 * i - 1]);
    }
    nav.total = nav.cum[n - 1];
    nav.stepPos = nav.steps.map((st) => nav.cum[Math.min(n - 1, Math.max(0, (st.interval || [0])[0]))]);
    nav.step = Math.min(1, Math.max(0, nav.steps.length - 1));
    nav.seg = 0; nav.along = 0; nav.offCount = 0; nav.offRoute = false; nav.lastLine = -1; nav.startOff = null;
    nav.remaining = nav.total; nav.remainingTime = path.time || 0;
    navStopsAlong();
    $("navSteps").innerHTML = stepsHtml(path);
  }
  // where each stop still ahead is along the route being followed (in order)
  function navStopsAlong() {
    let from = 0;
    nav.stopsLeft.forEach((st) => {
      const nr = RouteLink.nearestOnLine(nav.coords, st.lon, st.lat, { cum: nav.cum, fromAlong: from });
      st.along = nr.along; st.off = nr.d;
      from = nr.along;
    });
    // a stop the line does not go near (joined a shared route after it): not on this way any more
    nav.stopsLeft = nav.stopsLeft.filter((st) => st.off < 400);
  }
  // a stop on the way is reached: say so and continue to the next one
  function navStopReached(st, quiet) {
    nav.stopsLeft.shift();
    nav.stopsDone++;
    const next = nav.stopsLeft[0] ? nav.stopsLeft[0].name : nav.destName;
    console.log("GPSMAPS nav " + (quiet ? "passed (before the start) " : "arrived at ") + "stop " + nav.stopsDone + ": " + st.name + ", continuing to " + next +
      " (" + nav.stopsLeft.length + " stops left)");
    if (!quiet) toast("Arrived at " + st.name + ". Continuing to " + next + ".", 5000);
  }

  function navSnap(lon, lat) {
    const px = (lon - nav.lon0) * nav.kx, py = (lat - nav.lat0) * nav.ky, xy = nav.xy;
    const last = nav.coords.length - 1;
    function scan(a, b) {
      let best = null;
      for (let i = a; i < b; i++) {
        const x1 = xy[2 * i], y1 = xy[2 * i + 1], dx = xy[2 * i + 2] - x1, dy = xy[2 * i + 3] - y1;
        const L2 = dx * dx + dy * dy;
        let t = L2 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const qx = x1 + t * dx, qy = y1 + t * dy, d = Math.hypot(px - qx, py - qy);
        if (!best || d < best.d) best = { i, t, d, qx, qy };
      }
      return best;
    }
    // look near the last position first (routes can double back on themselves)
    let best = scan(Math.max(0, nav.seg - 3), Math.min(last, nav.seg + 400));
    if (!best || best.d > 25) {
      const all = scan(0, last);
      if (all && (!best || all.d < best.d - 5)) best = all;
    }
    if (!best) return { i: 0, t: 0, d: Infinity, along: 0, lon, lat, bearing: null };
    const i = best.i;
    best.along = nav.cum[i] + best.t * (nav.cum[i + 1] - nav.cum[i]);
    best.lon = nav.lon0 + best.qx / nav.kx;
    best.lat = nav.lat0 + best.qy / nav.ky;
    // direction of the road ~20 m ahead (steadier than one short segment)
    let j = i + 1;
    while (j < last && nav.cum[j] - best.along < 20) j++;
    const p = nav.coords[j];
    best.bearing = distM(best.lon, best.lat, p[0], p[1]) > 1 ? bearingTo(best.lon, best.lat, p[0], p[1]) : null;
    return best;
  }

  function zoomForSpeed(v) {
    const z = v < 3 ? 17.5 : (v < 8 ? 17 : (v < 18 ? 16 : 15));
    if (z === nav.followZoom) nav.zoomVotes = 0;
    else if (++nav.zoomVotes >= 2) { nav.followZoom = z; nav.zoomVotes = 0; }
    return nav.followZoom;
  }

  function navOnFix(loc, jump, sinceLast) {
    if (!nav.coords) return;
    const s = navSnap(loc.lon, loc.lat);
    let offLimit = Math.max(35, Math.min(60, loc.acc || 0));
    // starting in a park or a big parking lot: the route begins at the nearest road, so being that
    // far from it is not "off route" until the road is reached (or you move away from it)
    if (nav.startOff == null) nav.startOff = s.along < 30 && s.d <= 300 ? s.d : 0;
    if (s.d <= offLimit) nav.startOff = 0;
    else if (nav.startOff) offLimit = Math.max(offLimit, nav.startOff + 25);
    let lon = loc.lon, lat = loc.lat, bearing = loc.heading;
    if (s.d > offLimit) {
      if (!nav.offCount) nav.offSince = loc.ts;
      nav.offCount++;
      nav.offRoute = true;
      if (nav.offCount >= 2 && loc.ts - nav.offSince >= 3000) navReroute(loc, Math.round(s.d) + " m from the route");
    } else {
      nav.offCount = 0;
      nav.offRoute = false;
      nav.seg = s.i;
      nav.along = s.along;
      if (nav.shared) {
        const L = nav.cum[Math.min(nav.shared.joinIdx, nav.cum.length - 1)];
        nav.shared.progress = nav.shared.joinAlong + Math.max(0, nav.along - L);
      }
      if (s.d < 20) { lon = s.lon; lat = s.lat; } // draw the dot on the line
      if (s.bearing != null) bearing = s.bearing;
    }
    // next manoeuvre: advance once we are 8 m past the current one
    let k = nav.step;
    while (k < nav.steps.length - 1 && nav.stepPos[k] - nav.along < -8) k++;
    if (k !== nav.step) {
      nav.step = k;
      console.log("GPSMAPS nav step " + k + "/" + (nav.steps.length - 1) + ": " + nav.steps[k].text);
    }
    nav.remaining = Math.max(0, nav.total - nav.along);
    let t = 0;
    for (let i = k; i < nav.steps.length; i++) t += nav.steps[i].time || 0;
    const prevStep = nav.steps[k - 1];
    if (prevStep && prevStep.distance > 0) t += (prevStep.time || 0) * Math.min(1, Math.max(0, nav.stepPos[k] - nav.along) / prevStep.distance);
    nav.remainingTime = t;
    // stops on the way: reached when we are at them or past them on the route
    nav.fixes++;
    while (nav.stopsLeft.length && !nav.offRoute) {
      const st0 = nav.stopsLeft[0];
      const at = distM(loc.lon, loc.lat, st0.lon, st0.lat) < Math.max(20, Math.min(35, loc.acc || 0));
      if (!(at || nav.along >= st0.along - 12)) break;
      navStopReached(st0, nav.fixes === 1 && nav.along > st0.along + 30);
    }
    const dDest = distM(loc.lon, loc.lat, nav.dest[0], nav.dest[1]);
    // (a shared route can be a loop that ends where it starts: only near the end of it; with
    // stops, only once every stop is reached)
    const nearEnd = (!nav.shared || nav.remaining < 150) && !nav.stopsLeft.length;
    if ((nearEnd && dDest < Math.max(15, Math.min(30, loc.acc || 0))) || (!nav.offRoute && nav.remaining < 15)) { navArrive(); return; }
    if (!nav.offRoute) navUpdateLine(s);
    navRenderUI();
    if (bearing != null) nav.bearing = bearing;
    const v = loc.speed != null ? loc.speed : (loc.speedEst || 0);
    moveTo(lon, lat, { jump, duration: Math.min(1000, (sinceLast || 0) * 0.9), bearing: headingUp ? nav.bearing : 0, zoom: zoomForSpeed(v) });
  }

  function lineFeature(coords) { return { type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: {} }; }
  function navUpdateLine(s) {
    if (nav.lastLine >= 0 && Math.abs(nav.along - nav.lastLine) < 3) return;
    nav.lastLine = nav.along;
    const c = nav.coords, p = [s.lon, s.lat];
    const done = c.slice(0, s.i + 1); done.push(p);
    setOverlay("route", lineFeature([p].concat(c.slice(s.i + 1))));
    setOverlay("route-done", lineFeature(done));
  }

  function navRenderUI() {
    const st = nav.steps[nav.step] || {};
    $("navBanner").classList.toggle("off", nav.offRoute || nav.rerouting);
    const icon = nav.rerouting ? "⟳" : (SIGN_ICON[String(st.sign)] || "↑");
    if ($("nbIcon").textContent !== icon || !$("nbIcon").firstElementChild) $("nbIcon").innerHTML = turnIcon(icon);
    $("nbText").textContent = nav.rerouting ? "Rerouting…" : (st.text || "");
    $("nbDist").textContent = nav.rerouting ? "" : fmtDist(Math.max(0, (nav.stepPos[nav.step] || 0) - nav.along));
    $("nvTime").textContent = fmtTime(nav.remainingTime);
    const eta = new Date(Date.now() + nav.remainingTime);
    $("nvSub").textContent = fmtDist(nav.remaining) + " · arrive " + eta.getHours() + ":" + ("0" + eta.getMinutes()).slice(-2) +
      (nav.stopsLeft.length ? " · next stop: " + nav.stopsLeft[0].name : "");
    Array.prototype.forEach.call($("navSteps").children, (li, i) => {
      li.classList.toggle("current", i === nav.step);
      li.classList.toggle("done", i < nav.step);
    });
  }

  async function navReroute(loc, why) {
    if (nav.rerouting || Date.now() - nav.lastReroute < 8000) return;
    if (nav.shared) return navRejoin(loc, why);
    nav.rerouting = true;
    nav.lastReroute = Date.now();
    console.log("GPSMAPS nav off route (" + why + "), rerouting");
    navRenderUI();
    try {
      const a = [loc.lon, loc.lat];
      // through the stops not reached yet, then to the destination
      const left = nav.stopsLeft.map((x) => ({ name: x.name, lon: x.lon, lat: x.lat }));
      const places = [{ name: "" }].concat(left, [{ name: nav.destName }]);
      const path = await routeThrough([a].concat(left.map((x) => [x.lon, x.lat]), [nav.dest]), places, routeMode);
      if (!nav.active) return;
      nav.reroutes++;
      currentPath = path;
      navLoadPath(path);
      setOverlay("route", lineFeature(path.points.coordinates));
      setOverlay("route-done", emptyFC());
      console.log("GPSMAPS nav reroute ok #" + nav.reroutes + " distance=" + Math.round(path.distance) + "m steps=" + nav.steps.length +
        (left.length ? " through " + left.length + " stops left" : ""));
      nav.rerouting = false;
      if (myLoc) navOnFix(myLoc, false, 0);
    } catch (e) {
      console.warn("GPSMAPS nav reroute failed: " + e.message);
      toast("Can't find a new route: " + e.message);
    } finally {
      nav.rerouting = false;
    }
  }

  // Off a shared route: route back to the shared line a little ahead of where we left it (or
  // to its end when little is left), then continue along the shared line, not a new A->B route.
  function routeLeg(a, b, mode) { return CFG.routerUrl ? graphhopperRoute(a, b) : Router.route(a, b, mode); }
  async function navRejoin(loc, why) {
    const sh = nav.shared, b = sh.base;
    nav.rerouting = true;
    nav.lastReroute = Date.now();
    console.log("GPSMAPS nav off route (" + why + "), rejoining the shared route");
    navRenderUI();
    try {
      const a = [loc.lon, loc.lat];
      const near = RouteLink.nearestOnLine(b.coords, loc.lon, loc.lat, { cum: b.cum, fromAlong: Math.max(0, (sh.progress || 0) - 30) });
      // still on the way to the chosen start (or nearest point) of the shared route: keep going there
      const approach = !!sh.approach && nav.along < nav.cum[Math.min(sh.joinIdx, nav.cum.length - 1)] - 1;
      const target = approach ? sh.joinAlong : Math.min(b.total, near.along + 30);
      let path, joinAlong = target;
      if (b.total - target < 40) {
        path = await routeLeg(a, b.coords[b.coords.length - 1], b.path.shared.mode);
        path.joinIdx = path.points.coordinates.length - 1;
        joinAlong = b.total;
      } else {
        const at = RouteLink.pointAtAlong(b.coords, b.cum, target);
        const appr = await routeLeg(a, at.point, b.path.shared.mode);
        path = RouteLink.concatPaths(appr, RouteLink.slicePath(b.path, at), "Rejoin the route");
      }
      if (!nav.active) return;
      nav.reroutes++;
      path.shared = b.path.shared;
      currentPath = path;
      navLoadPath(path);
      nav.shared = { base: b, joinIdx: path.joinIdx, joinAlong, progress: sh.progress, approach };
      setOverlay("route", lineFeature(path.points.coordinates));
      setOverlay("route-done", emptyFC());
      console.log("GPSMAPS nav reroute ok #" + nav.reroutes + " (rejoin the shared route at " + Math.round(joinAlong) + " m of " +
        Math.round(b.total) + " m) distance=" + Math.round(path.distance) + "m steps=" + nav.steps.length);
      nav.rerouting = false;
      if (myLoc) navOnFix(myLoc, false, 0);
    } catch (e) {
      console.warn("GPSMAPS nav rejoin failed: " + e.message);
      toast("Can't find the way back to the route: " + e.message);
    } finally {
      nav.rerouting = false;
    }
  }

  async function requestWakeLock() {
    // keep the screen on while navigating: browsers stop location updates when it turns off
    if (!nav.active || nav.wake || document.hidden || !navigator.wakeLock) return;
    try {
      nav.wake = await navigator.wakeLock.request("screen");
      nav.wake.addEventListener("release", () => { nav.wake = null; });
    } catch (e) { console.info("GPSMAPS wake lock unavailable: " + e.message); }
  }

  function navPadding() {
    return { top: Math.round(window.innerHeight * 0.42), bottom: 90, left: 0, right: 0 };
  }

  function startNav() {
    if (!myLoc) { toast("Waiting for GPS…"); return; }
    if (!currentPath) return;
    if (currentPath.shared) { startShared(currentPath); return; }
    beginNav(currentPath, null, "");
  }

  // path: what to follow; sh: shared-route state (or null); seg: segment to start snapping from
  function beginNav(path, sh, how, seg) {
    nav.active = true; nav.arrived = false; nav.reroutes = 0; nav.lastReroute = 0;
    const c = path.points.coordinates;
    nav.dest = sh ? c[c.length - 1] : (pointOf(routeTo) || c[c.length - 1]);
    nav.destName = (routeTo && routeTo.name) || "destination";
    const v = myLoc.speed || 0;
    nav.followZoom = v < 3 ? 17.5 : (v < 8 ? 17 : (v < 18 ? 16 : 15));
    nav.bearing = map.getBearing();
    currentPath = path;
    nav.stopsLeft = (path.stops || []).map((x) => ({ name: x.name, lon: x.lon, lat: x.lat }));
    nav.stopsDone = 0; nav.fixes = 0;
    navLoadPath(path);
    nav.shared = sh;
    if (seg) nav.seg = seg;
    if (path !== (sh && sh.base.path)) setOverlay("route", lineFeature(c));
    document.body.classList.add("navigating");
    closeSheet();
    ["dirPanel", "dirResults", "topbar", "searchResults"].forEach((id) => $(id).classList.add("hidden"));
    ["navBanner", "navBar"].forEach((id) => $(id).classList.remove("hidden"));
    $("navSteps").classList.add("hidden");
    updateAccuracy();
    if (map.setPadding) map.setPadding(navPadding());
    map.jumpTo({ pitch: 45 });
    setFollow(true);
    console.log("GPSMAPS nav start" + (sh ? " shared (" + how + ")" : "") + " to " + nav.destName + " distance=" + Math.round(nav.total) + "m steps=" + nav.steps.length +
      (nav.stopsLeft.length ? " stops=" + nav.stopsLeft.length : ""));
    navOnFix(myLoc, true, 0);
    requestWakeLock();
  }

  // ---------- following a shared route ----------
  const JOIN_M = 40; // closer than this to the shared line: Start joins it where you are
  function sharedBase(path) {
    if (!path.sharedBase) {
      const info = RouteLink.lineInfo(path.points.coordinates);
      path.sharedBase = { path, coords: info.coords, cum: info.cum, total: info.total };
    }
    return path.sharedBase;
  }
  function startShared(path) {
    const b = sharedBase(path);
    const near = RouteLink.nearestOnLine(b.coords, myLoc.lon, myLoc.lat, { cum: b.cum });
    if (near.d <= JOIN_M) {
      beginNav(path, { base: b, joinIdx: 0, joinAlong: 0, progress: near.along }, "joined at " + Math.round(near.along) + " m", near.i);
      return;
    }
    console.log("GPSMAPS shared route: you are " + Math.round(near.d) + " m from it, offering go to start / join nearest point");
    openSheet('<h2>You are ' + fmtDist(near.d) + " from this route</h2>" +
      '<div class="sub">Get to the route first; navigation then continues along it.</div>' +
      '<div class="actions"><button class="btn primary" id="goStart">Go to start</button>' +
      '<button class="btn" id="goNearest">Join nearest point</button><button class="btn" id="goBack">Back</button></div>');
    $("goStart").onclick = () => approachShared(b, { i: 0, t: 0, point: b.coords[0].slice(), along: 0 }, "go to start");
    $("goNearest").onclick = () => approachShared(b, near, "join nearest point");
    $("goBack").onclick = () => showRoute(path, b.coords[0], b.coords[b.coords.length - 1]);
  }
  async function approachShared(b, at, how) {
    if (!myLoc) { toast("Waiting for GPS…"); return; }
    openSheet('<div class="sub">Finding the way to the route…</div>');
    try {
      const appr = await routeLeg([myLoc.lon, myLoc.lat], at.point, b.path.shared.mode);
      const rest = at.along > 0.5 ? RouteLink.slicePath(b.path, at) : b.path;
      const path = RouteLink.concatPaths(appr, rest, at.along > 0.5 ? "Join the route" : "Start the route");
      path.shared = b.path.shared;
      path.stops = b.path.stops;
      path.sharedBase = null;
      beginNav(path, { base: b, joinIdx: path.joinIdx, joinAlong: at.along, progress: at.along, approach: true }, how + ": " + Math.round(appr.distance) + " m to the route, joining at " + Math.round(at.along) + " m");
    } catch (e) {
      console.warn("GPSMAPS route to the shared route failed: " + e.message);
      openSheet('<h2>No route</h2><div class="sub">' + esc(e.message) + "</div>");
    }
  }

  function endNav(reason) {
    if (!nav.active) return;
    nav.active = false;
    cancelAnim();
    if (nav.wake) { nav.wake.release().catch(() => {}); nav.wake = null; }
    document.body.classList.remove("navigating");
    ["navBanner", "navBar", "navSteps", "recenterBtn"].forEach((id) => $(id).classList.add("hidden"));
    if (map.setPadding) map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    console.log("GPSMAPS nav end (" + reason + ")");
    closeDirections();
    cameraBusyUntil = Date.now() + 600;
    map.easeTo({ pitch: 0, bearing: 0, zoom: Math.min(map.getZoom(), 16), duration: 500 });
    updateAccuracy();
    refreshWatch("navigation ended");
  }

  function navArrive() {
    nav.arrived = true;
    const name = nav.destName;
    console.log("GPSMAPS nav arrived at " + name + " (" + nav.reroutes + " reroutes)");
    endNav("arrived");
    openSheet('<h2>You have arrived</h2><div class="sub">' + esc(name) + '</div>' +
      '<div class="actions"><button class="btn primary" id="arrDone">Done</button></div>');
    $("arrDone").onclick = closeSheet;
  }

  function recenter() {
    if (!myLoc) return;
    setFollow(true);
    if (nav.active) navOnFix(myLoc, false, 400);
    else map.easeTo({ center: [myLoc.lon, myLoc.lat], zoom: Math.max(map.getZoom(), 16), duration: 600 });
  }

  function toggleHeading() {
    headingUp = !headingUp;
    localStorage.setItem("gpsmaps.headingUp", headingUp ? "1" : "0");
    $("headingBtn").classList.toggle("active", headingUp);
    toast(headingUp ? "Direction of travel up" : "North up", 1500);
    if (nav.active && follow && myLoc) navOnFix(myLoc, false, 400);
    else if (!headingUp) map.easeTo({ bearing: 0, duration: 400 });
  }

  // #route=lat,lon;lat,lon[;mode] opens directions between two points (older link form,
  // also used by the Android smoke test).
  function applyHashRoute() {
    const m = /[#&]route=([^&]+)/.exec(location.hash);
    if (!m) return;
    const parts = decodeURIComponent(m[1]).split(";");
    const pa = parts[0].split(",").map(Number), pb = (parts[1] || "").split(",").map(Number);
    if (pa.length !== 2 || pb.length !== 2 || pa.concat(pb).some(isNaN)) return;
    if (parts[2]) setMode(parts[2], false);
    const fmt = (p) => p[0].toFixed(5) + ", " + p[1].toFixed(5);
    openDirections({ name: fmt(pb), lat: pb[0], lon: pb[1] }, { name: fmt(pa), lat: pa[0], lon: pa[1] });
  }

  // ---------- links: shared routes, via points, places (route-link.js) ----------
  // Everything is in the #fragment, which the browser never sends to a server. Opening a
  // link computes nothing online: the turn list comes from the city's road graph on the device.
  function shareBase() {
    if (CFG.shareBaseUrl) return CFG.shareBaseUrl;
    if (!Native && /^https?:$/.test(location.protocol)) return location.origin + location.pathname;
    return RouteLink.DEFAULT_BASE; // inside the Android app: the public site
  }
  // Shares a link with the system share sheet, or copies it. Only ever on a tap; the app itself
  // sends the link nowhere.
  function shareLink(kind, url, title) {
    console.log("GPSMAPS share " + kind + " " + url);
    const done = (how) => { if (how) console.log("GPSMAPS share " + kind + " done via " + how); };
    if (navigator.share) {
      return navigator.share({ title: title || "GPS Maps", url }).then(() => done("share sheet"), (e) => {
        if (e && e.name === "AbortError") return;
        return copyLink(url).then(done);
      });
    }
    return copyLink(url).then(done);
  }
  function copyLink(url) { return copyText(url, "Link copied"); }
  // to the clipboard with a short message; without clipboard access, a dialog to copy it by hand
  function copyText(text, msg) {
    const manual = () => { window.prompt(/^https?:/.test(text) ? "Copy this link:" : "Copy:", text); return "dialog"; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => { toast(msg || "Copied"); return "clipboard"; }, manual);
    }
    return Promise.resolve(manual());
  }
  function sharePlace(kind, lat, lon, name) {
    return shareLink(kind, RouteLink.buildPlaceUrl(shareBase(), { lat, lon, name }), name || "Place");
  }
  // the link of a route on the screen: the link it came from, or a new #r= link of this route
  function routeShareUrl(path) {
    const sh = path.shared;
    if (sh && sh.url) return Promise.resolve(sh.url);
    const c = path.points.coordinates;
    const reg = Router.areasFor(RouteLink.samplePoints(c)).areas[0];
    const from = routeFrom && !routeFrom.mine ? routeFrom.name : "Start";
    return RouteLink.buildRouteUrl(shareBase(), {
      mode: routeMode, region: reg ? reg.id : null, coords: c,
      title: routeTo && routeTo.name ? "Route to " + routeTo.name : "",
      // the stops are named waypoints: opening the link shows them as stops again
      waypoints: [{ lat: c[0][1], lon: c[0][0], name: from }].concat((path.stops || []).map((x) => ({ lat: x.lat, lon: x.lon, name: x.name })),
        [{ lat: c[c.length - 1][1], lon: c[c.length - 1][0], name: routeTo ? routeTo.name : "" }])
    });
  }

  function linkError(e) {
    console.warn("GPSMAPS link error: " + (e && e.message));
    toast(e && e.friendly ? e.message : "This link could not be opened: " + (e && e.message), 8000);
  }
  let lastHash = "";
  function applyHash() {
    const h = location.hash || "";
    if (h.length < 3 || h === lastHash) return;
    lastHash = h;
    let link;
    try { link = RouteLink.parseLink(h); } catch (e) { linkError(e); return; }
    if (!link) return;
    if (nav.active) endNav("opened a link");
    console.log("GPSMAPS link " + link.kind);
    if (link.kind === "legacy") applyHashRoute();
    else if (link.kind === "route") {
      RouteLink.decodeRoute(link.value).then((r) => {
        r.kind = "route";
        r.url = shareBase() + "#r=" + link.value;
        return openSharedRoute(r);
      }).catch(linkError);
    } else if (link.kind === "via") openViaRoute(link).catch(linkError);
    else if ((link.kind === "place" || link.kind === "q") && (currentPath || !$("dirPanel").classList.contains("hidden"))) {
      closeDirections();   // a place link replaces the route on the screen
    }
    if (link.kind === "place") {
      showPlace({ name: link.name || "Shared place", sub: link.lat.toFixed(5) + ", " + link.lon.toFixed(5), lat: link.lat, lon: link.lon });
      Places.visit(selected);
      console.log("GPSMAPS place link " + link.lat + "," + link.lon);
    } else if (link.kind === "q") openQueryLink(link).catch(linkError);
  }

  // directions panel and sheet for a route that comes from a link
  function showLinkPanel(sh) {
    closeSheet();
    $("topbar").classList.add("hidden");
    $("searchResults").classList.add("hidden");
    $("dirPanel").classList.remove("hidden");
    const c = sh.coords, w = sh.waypoints || [];
    routeFrom = { name: (w[0] && w[0].name) || "Route start", lon: c[0][0], lat: c[0][1] };
    routeTo = { name: (w.length > 1 && w[w.length - 1].name) || sh.title || "Route end", lon: c[c.length - 1][0], lat: c[c.length - 1][1] };
    // named points between the ends are stops (a link made with stops); unnamed ones only shape the route
    routeStops = linkStops(sh);
    $("fromInput").value = routeFrom.name;
    $("toInput").value = routeTo.name;
    renderStops();
    setMode(sh.mode, false);
  }
  function linkStops(sh) {
    return (sh.waypoints || []).slice(1, -1).filter((x) => x.name).map((x) => ({ name: x.name, lon: x.lon, lat: x.lat }));
  }

  // #r= : the exact line of the link is drawn and followed (it is never recomputed). The turn
  // list and times come from matching the line to the city's road graph on the device.
  async function openSharedRoute(sh) {
    await regionsReady();
    const c = sh.coords;
    const reg = (sh.region && regionById(sh.region)) || Router.areasFor(RouteLink.samplePoints(c)).areas[0];
    shared = sh;
    showLinkPanel(sh);
    const my = ++routeSeq;
    openSheet('<div class="sub">Opening the shared route…</div>');
    const endName = routeTo.name;
    let path;
    try {
      if (CFG.routerUrl || !reg) throw new Error(reg ? "an external router is set" : "outside the covered cities");
      path = await Router.describe(c, sh.mode, reg, { waypoints: sh.waypoints, endName });
    } catch (e) {
      console.warn("GPSMAPS shared route without road data (" + e.message + ")");
      path = RouteLink.fallbackPath(c, sh.mode, { endName });
    }
    if (my !== routeSeq) return;
    path.points.coordinates = c; // exactly the line of the link
    path.shared = sh;
    path.stops = linkStops(sh);
    shared = sh;
    showRoute(path, c[0], c[c.length - 1]);
    console.log("GPSMAPS shared route shown kind=" + sh.kind + " mode=" + sh.mode + " points=" + c.length + " distance=" + Math.round(path.distance) +
      "m time=" + Math.round(path.time / 1000) + "s steps=" + path.instructions.length + (path.fallback ? " (no road data)" : "") +
      (path.analysis ? " matched=" + path.analysis.matchedPct + "%" : ""));
    (sh.warnings || []).forEach((w) => console.warn("GPSMAPS link warning: " + w));
  }

  // #via= : the app routes through the points in order with its own router; the result is then
  // a fixed route like a #r= link (Start joins it, leaving it rejoins it).
  async function openViaRoute(v) {
    await regionsReady();
    const pts = v.points.map((p) => [p[1], p[0]]);
    const names = v.points.map((p, i) => v.names[i] || "");
    const sh = { kind: "via", mode: v.mode, coords: pts, title: v.title, desc: v.desc,
      waypoints: v.points.map((p, i) => ({ lat: p[0], lon: p[1], name: names[i] || (i === 0 ? "Start" : (i === pts.length - 1 ? "" : "Stop " + (i + 1))) })) };
    sh.url = RouteLink.buildViaUrl(shareBase(), v);
    showLinkPanel(sh);
    const my = ++routeSeq;
    openSheet('<div class="sub">Finding the route through ' + pts.length + " points (" + esc(MODE_LABEL[v.mode]) + ")…</div>");
    try {
      let legs = [];
      if (CFG.routerUrl) for (let i = 0; i < pts.length - 1; i++) legs.push(await routeLeg(pts[i], pts[i + 1], v.mode));
      else legs = await Router.legs(pts, v.mode);   // all points pick the area(s), as for stops
      if (my !== routeSeq) return;
      const path = legs.length === 1 ? legs[0] : RouteLink.joinLegs(legs, names.map((n, i) => (i === 0 || i === pts.length - 1 ? "" : n)), { stops: true });
      if (names[names.length - 1]) path.instructions[path.instructions.length - 1].text = "Arrive at " + names[names.length - 1];
      sh.coords = path.points.coordinates;
      path.shared = sh;
      path.stops = linkStops(sh);
      shared = sh;
      showRoute(path, sh.coords[0], sh.coords[sh.coords.length - 1]);
      console.log("GPSMAPS via route ok legs=" + legs.length + " mode=" + v.mode + " distance=" + Math.round(path.distance) + "m steps=" + path.instructions.length);
    } catch (e) {
      if (my !== routeSeq) return;
      console.warn("GPSMAPS via route failed: " + e.message);
      openSheet('<h2>No route</h2><div class="sub">' + esc(e.message) + "</div>");
    }
  }

  // #q= : searched in the city's data on the device only (never online)
  async function openQueryLink(l) {
    await regionsReady();
    if (l.region && regionById(l.region) && (!Regions.active || Regions.active.id !== l.region)) setRegion(regionById(l.region), "link");
    $("searchInput").value = l.q;
    $("clearSearch").classList.remove("hidden");
    if (!Regions.active) { toast(availableText(), 6000); return; }
    const res = await LocalSearch.search(l.q, searchOrigin());
    const top = res && res.items && res.items[0];
    console.log("GPSMAPS place link q \"" + l.q + "\": " + (top ? top.name : "not found"));
    if (top) { Places.visit(top); showPlace(top); }
    else toast("Not found in the " + regionName() + " data: " + l.q, 6000);
  }

  // ---------- offline ----------
  function lon2tile(lon, z) { return Math.floor((lon + 180) / 360 * Math.pow(2, z)); }
  function lat2tile(lat, z) {
    const r = lat * Math.PI / 180;
    return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z));
  }

  async function downloadOffline() {
    closeDrawer();
    if (Native && Native.openOfflineManager) { Native.openOfflineManager(); return; }
    if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) {
      toast("Offline download needs HTTPS (service worker not active). Reload once over HTTPS and retry.", 6000);
      return;
    }
    if (mapMode === "pmtiles") return downloadPmtilesFile();
    return downloadViewportTiles();
  }

  async function downloadPmtilesFile() {
    const url = absUrl(CFG.pmtilesUrl);
    let size = 0;
    try { const h = await fetch(url, { method: "HEAD" }); size = +h.headers.get("content-length") || 0; } catch (e) { /* ignore */ }
    if (!confirm("Download the whole region map (" + (size ? (size / 1048576).toFixed(0) + " MB" : "unknown size") + ") for offline use?")) return;
    toast("Downloading region map…", 0);
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const reader = r.body.getReader();
      const chunks = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length;
        if (size) toast("Downloading region map… " + Math.floor(got * 100 / size) + "%", 0);
      }
      const blob = new Blob(chunks, { type: "application/octet-stream" });
      const cache = await caches.open("gpsmaps-pmtiles");
      await cache.put(url, new Response(blob, { headers: { "Content-Length": String(blob.size), "Content-Type": "application/octet-stream" } }));
      toast("Region map saved for offline use (" + (blob.size / 1048576).toFixed(0) + " MB)");
    } catch (e) { toast("Download failed: " + e.message, 6000); }
  }

  async function downloadViewportTiles() {
    const src = Object.keys(map.getStyle().sources).map((k) => map.getSource(k))
      .find((s) => s && s.type === "vector" && s.tiles && /^https?:/.test(s.tiles[0]));
    const tmpl = src && src.tiles && src.tiles[0];
    if (!tmpl) { toast("Tile source not ready yet"); return; }
    const maxSrcZoom = Math.min(src.maxzoom || 14, 14);
    const b = map.getBounds();
    const z0 = Math.max(0, Math.floor(map.getZoom()) - 2);
    const urls = [];
    for (let z = z0; z <= maxSrcZoom; z++) {
      const x1 = lon2tile(b.getWest(), z), x2 = lon2tile(b.getEast(), z);
      const y1 = lat2tile(b.getNorth(), z), y2 = lat2tile(b.getSouth(), z);
      for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) {
        urls.push(tmpl.replace("{z}", z).replace("{x}", x).replace("{y}", y));
      }
      if (urls.length > 6000) break;
    }
    if (urls.length > 6000) { toast("Area too large (" + urls.length + " tiles). Zoom in and try again.", 6000); return; }
    if (!confirm("Download " + urls.length + " map tiles of the visible area (zoom " + z0 + "–" + maxSrcZoom + ") for offline use?")) return;
    let done = 0, failed = 0, i = 0;
    async function worker() {
      while (i < urls.length) {
        const u = urls[i++];
        try { const r = await fetch(u); if (!r.ok) failed++; } catch (e) { failed++; }
        done++;
        if (done % 25 === 0) toast("Saving offline tiles… " + done + "/" + urls.length, 0);
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    toast("Offline area saved: " + (done - failed) + " tiles" + (failed ? " (" + failed + " failed)" : ""), 5000);
  }

  // ---------- drawer / settings ----------
  function openDrawer() { $("drawer").classList.add("open"); $("drawerScrim").classList.remove("hidden"); updateDrawerStatus(); }
  function closeDrawer() { $("drawer").classList.remove("open"); $("drawerScrim").classList.add("hidden"); }
  function updateDrawerStatus() {
    const loc = myLoc ? myLoc.lat.toFixed(5) + ", " + myLoc.lon.toFixed(5) + " ±" + Math.round(myLoc.acc || 0) + " m (" + myLoc.source + ")" : "no fix yet";
    const router = CFG.routerUrl ? "GraphHopper " + routerBase() : Router.status();
    const t = Themes && Themes.get(theme());
    $("miTheme").textContent = "Themes: " + (t ? t.name : "Original");
    $("miRegion").textContent = "City: " + (Regions.active ? Regions.active.name : "none here") + (Regions.pinned ? "" : " (automatic)");
    $("drawerStatus").innerHTML = "City: " + esc(Regions.active ? Regions.active.name : "outside the covered cities") +
      "<br>Map: " + esc(mapMode) + "<br>Routing: " + esc(router) + "<br>Search: " + esc(LocalSearch.status()) +
      (onlineAllowed() ? " + online fallback" : (ONLINE_FALLBACK ? ", online off" : " (on this device only)")) + "<br>Location: " + esc(loc);
  }

  // ---------- City picker ----------
  function mb(bytes) { return bytes ? (bytes / 1048576).toFixed(1) + " MB" : ""; }
  function pinRegion(id, fly) {
    Regions.pinned = id || "";
    localStorage.setItem(REGION_KEY, Regions.pinned);
    chooseRegion("menu");
    const r = Regions.active;
    if (fly && r && map && (!myLoc || !inRegion(r, myLoc.lon, myLoc.lat))) {
      setFollow(false);
      map.jumpTo({ center: r.center, zoom: r.zoom || 12 });
    }
  }
  function openRegions() {
    closeDrawer();
    regionsReady().then(() => {
      const here = myLoc ? regionAt(myLoc.lon, myLoc.lat) : null;
      const box = $("regionList");
      box.innerHTML = "";
      // nearest first (from your position, else the map): the areas next to you come right
      // after yours, so a neighbouring area of a split metro is one tap away
      const c = map ? map.getCenter() : { lng: CFG.center[0], lat: CFG.center[1] };
      const ref = myLoc ? [myLoc.lon, myLoc.lat] : [c.lng, c.lat];
      const away = (r) => {
        const b = r.bbox, k = Math.cos(ref[1] * Math.PI / 180);
        return Math.hypot(Math.max(b[0] - ref[0], 0, ref[0] - b[2]) * k, Math.max(b[1] - ref[1], 0, ref[1] - b[3])) * 111.2;
      };
      const list = Regions.list.map((r) => ({ r, km: away(r) })).sort((x, y) => x.km - y.km);
      const opts = [{ id: "", name: "Automatic", sub: "From your location" + (myLoc ? ": " + (here ? here.name : "outside the covered cities") : "") }]
        .concat(list.map((o) => {
          const r = o.r, sz = Regions.sizes[r.id] || {};
          const size = sz.searchBytes || sz.graphBytes ? "Search " + mb(sz.searchBytes) + ", directions " + mb(sz.graphBytes) : "";
          const near = here === r ? "You are here" : (!myLoc ? "" : (o.km < 0.01 ? "Also covers your position" : (o.km < 60 ? "Next to you, " + fmtDist(o.km * 1000) + " away" : "")));
          return { id: r.id, name: r.name, sub: [near, r.group || "", r.description || "", size].filter(Boolean).join(" \u00b7 ") };
        }));
      opts.forEach((o) => {
        const b = document.createElement("button");
        b.className = "region-opt" + ((Regions.pinned || "") === o.id ? " active" : "");
        b.setAttribute("data-region", o.id);
        b.innerHTML = '<span class="ro-name">' + esc(o.name) + '</span><span class="ro-sub">' + esc(o.sub) + "</span>";
        b.onclick = () => { pinRegion(o.id, true); $("regionDlg").classList.add("hidden"); toast(Regions.active ? "City: " + Regions.active.name : availableText(), 3000); };
        box.appendChild(b);
      });
      $("regionDlg").classList.remove("hidden");
    });
  }

  function openSettings() {
    closeDrawer();
    if (Native && Native.openSettings) { Native.openSettings(); return; }
    $("setRouter").value = CFG.routerUrl || "";
    $("setProfile").value = CFG.profile || "";
    if ($("setSearch")) $("setSearch").value = CFG.searchUrl || "";           // online fallback fields:
    if ($("setSearchType")) $("setSearchType").value = CFG.searchType || "photon"; // commented out in index.html
    $("setMapSource").value = CFG.mapSource || "auto";
    $("setPmtiles").value = CFG.pmtilesUrl || "";
    $("setUnits").value = CFG.units || "auto";
    if ($("setOnline")) $("setOnline").checked = onlineAllowed();
    $("settingsDlg").classList.remove("hidden");
  }
  function saveSettings() {
    const s = {
      routerUrl: $("setRouter").value.trim(), profile: $("setProfile").value.trim(),
      searchUrl: $("setSearch") ? $("setSearch").value.trim() : (CFG.searchUrl || ""), searchType: $("setSearchType") ? $("setSearchType").value : (CFG.searchType || "photon"),
      mapSource: $("setMapSource").value, pmtilesUrl: $("setPmtiles").value.trim(), units: $("setUnits").value
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    if ($("setOnline")) setOnlineAllowed($("setOnline").checked);
    location.reload();
  }

  // ---------- wiring ----------
  function wire() {
    attachSearch($("searchInput"), $("searchResults"), (p) => { $("searchInput").value = p.name; $("clearSearch").classList.remove("hidden"); showPlace(p); });
    $("searchInput").addEventListener("input", () => $("clearSearch").classList.toggle("hidden", !$("searchInput").value));
    $("clearSearch").onclick = () => {
      $("searchInput").value = ""; $("clearSearch").classList.add("hidden"); $("searchResults").classList.add("hidden");
      if (placeMarker) placeMarker.remove(); selected = null; closeSheet();
    };
    attachSearch($("fromInput"), $("dirResults"), (p) => { routeFrom = p.mine ? null : p; $("fromInput").value = p.mine ? "" : p.name; computeRoute(); }, myLocationItem);
    attachSearch($("toInput"), $("dirResults"), (p) => { routeTo = p.mine ? { mine: true, name: "Your location" } : p; $("toInput").value = routeTo.name; computeRoute(); }, myLocationItem);
    $("dirClose").onclick = closeDirections;
    $("dirSwap").onclick = () => {
      // two points: swap them; with stops: the whole order reversed
      const list = allPoints();
      if (!list[list.length - 1]) list[list.length - 1] = MINE();
      setAllPoints(list.reverse());
      computeRoute();
    };
    $("dirAdd").onclick = addStop;
    $("toRemove").onclick = () => removePoint(allPoints().length - 1);
    $("dirBtn").onclick = () => openDirections(selected);
    Array.prototype.forEach.call(document.querySelectorAll("#modes .mode"), (b) => {
      b.onclick = () => setMode(b.getAttribute("data-mode"), true);
    });
    setMode(routeMode, false);
    $("locateBtn").onclick = () => {
      if (!myLoc) { toast(Native ? "Waiting for GPS fix… (outdoors, can take 30 s – 2 min)" : "Waiting for location…"); return; }
      recenter();
    };
    $("recenterBtn").onclick = recenter;
    $("headingBtn").onclick = toggleHeading;
    $("headingBtn").classList.toggle("active", headingUp);
    $("navEnd").onclick = () => endNav("ended by user");
    $("navStepsBtn").onclick = () => $("navSteps").classList.toggle("hidden");
    $("navShare").onclick = () => { if (nav.active && nav.dest) sharePlace("destination", nav.dest[1], nav.dest[0], nav.destName); };
    $("miShareLoc").onclick = () => {
      closeDrawer();
      if (!myLoc) { toast("Waiting for your location…"); return; }
      sharePlace("location", myLoc.lat, myLoc.lon, "Shared location");
    };
    // instructions to paste into any AI, so that it can answer with links that open here
    $("miAiPrompt").onclick = () => {
      closeDrawer();
      copyText(RouteLink.buildAiPrompt(shareBase(), Regions.list, Regions.overviews), "AI prompt copied. Paste it into any AI and add your request at the end.");
    };
    $("miInstall").onclick = installApp;
    $("miApk").addEventListener("click", () => {
      closeDrawer();
      console.log("GPSMAPS apk download " + $("miApk").href);
      toast("Downloading the Android app (APK). Open it when done; Android asks once to allow installing apps from your browser.", 8000);
    });
    // (privOnline: the online search switch, commented out in index.html while ONLINE_FALLBACK is false)
    $("miPrivacy").onclick = () => { closeDrawer(); if ($("privOnline")) $("privOnline").checked = onlineAllowed(); $("privacyDlg").classList.remove("hidden"); };
    $("privClose").onclick = () => { if ($("privOnline")) setOnlineAllowed($("privOnline").checked); $("privacyDlg").classList.add("hidden"); };
    if ($("privOnline")) $("privOnline").onchange = () => setOnlineAllowed($("privOnline").checked);
    $("installClose").onclick = () => $("installDlg").classList.add("hidden");
    $("layersBtn").onclick = downloadOffline;
    $("menuBtn").onclick = openDrawer;
    $("drawerScrim").onclick = closeDrawer;
    $("miOffline").onclick = downloadOffline;
    $("miSettings").onclick = openSettings;
    $("miTheme").classList.toggle("hidden", !Themes);
    $("miTheme").onclick = openThemes;
    $("themeClose").onclick = closeThemes;
    // themes with the search bar at the bottom: at the top while typing or while a card is open
    const lift = () => document.body.classList.toggle("search-on", document.activeElement === $("searchInput") || !$("searchResults").classList.contains("hidden"));
    $("searchInput").addEventListener("focus", lift);
    $("searchInput").addEventListener("blur", () => setTimeout(lift, 150));
    if (window.MutationObserver) new MutationObserver(lift).observe($("searchResults"), { attributes: true, attributeFilter: ["class"] });
    $("miParking").onclick = () => { closeDrawer(); saveParking(); };
    $("miSaved").onclick = () => openPlaces("saved");
    $("miHistory").onclick = () => openPlaces("history");
    $("placesClose").onclick = () => $("placesDlg").classList.add("hidden");
    $("placesClear").onclick = () => {
      // a second tap confirms
      if ($("placesClear").textContent === "Clear history") { $("placesClear").textContent = "Tap again to clear"; return; }
      Places.clearHistory();
      renderPlaces();
    };
    $("miRegion").onclick = openRegions;
    $("regionClose").onclick = () => $("regionDlg").classList.add("hidden");
    $("miAbout").onclick = () => {
      closeDrawer();
      toast("Map data © OpenStreetMap contributors. House-number ranges: US Census Bureau (TIGER/Line). Tiles: OpenFreeMap / Protomaps. Routing and search: on your device only. No Google services. See menu › Privacy.", 8000);
    };
    $("setCancel").onclick = () => $("settingsDlg").classList.add("hidden");
    $("setSave").onclick = saveSettings;
    $("map").addEventListener("click", () => { $("searchResults").classList.add("hidden"); $("dirResults").classList.add("hidden"); });
  }

  // ---------- install (Add to Home Screen) ----------
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function isStandalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  }
  function updateInstallItem() { $("miInstall").classList.toggle("hidden", !!Native || isStandalone()); }
  // "Download Android app (APK)": Android browsers only, never inside the app itself
  const isAndroid = /Android/i.test(navigator.userAgent);
  function updateApkItem() { $("miApk").classList.toggle("hidden", !!Native || !isAndroid); }
  function installApp() {
    closeDrawer();
    const bip = window.__gpsmapsInstallPrompt; // beforeinstallprompt, captured early by boot.js
    if (bip) {
      window.__gpsmapsInstallPrompt = null;
      console.log("GPSMAPS install: showing the browser's install prompt");
      Promise.resolve(bip.prompt()).then(() => bip.userChoice).then((c) => {
        console.log("GPSMAPS install prompt: " + (c && c.outcome));
        updateInstallItem();
      }).catch((e) => console.warn("GPSMAPS install prompt failed: " + e.message));
      return;
    }
    $("installIOS").classList.toggle("hidden", !isIOS);
    $("installOther").classList.toggle("hidden", isIOS);
    $("installDlg").classList.remove("hidden");
    console.log("GPSMAPS install: showing " + (isIOS ? "iOS" : "browser menu") + " instructions");
  }
  window.addEventListener("gpsmaps-installprompt", updateInstallItem);
  window.addEventListener("appinstalled", () => { window.__gpsmapsInstallPrompt = null; updateInstallItem(); toast("GPS Maps installed"); });

  // ---------- service worker: offline app shell + update flow ----------
  function registerSW() {
    if (Native) return; // assets are served by the native app
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    let updateRequested = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (updateRequested) location.reload();
    });
    navigator.serviceWorker.register("sw.js").then((reg) => {
      const offer = (w) => {
        if (!navigator.serviceWorker.controller) return; // first install: nothing to update
        console.log("GPSMAPS update available");
        $("updateBar").classList.remove("hidden");
        $("updateBtn").onclick = () => {
          if (nav.active && !confirm("Reload now? Navigation will stop.")) return;
          updateRequested = true;
          w.postMessage({ type: "SKIP_WAITING" });
        };
      };
      if (reg.waiting) offer(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        if (w) w.addEventListener("statechange", () => { if (w.state === "installed") offer(w); });
      });
      let lastCheck = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && Date.now() - lastCheck > 3600000) { lastCheck = Date.now(); reg.update().catch(() => {}); }
      });
    }).catch((e) => console.warn("SW registration failed: " + e.message));
  }

  if (Themes) Themes.applyPage(Themes.saved()); // (boot.js did it already; this adds the icons of the page)
  wire();
  updateInstallItem();
  updateApkItem();
  registerSW();
  regionsReady();
  init().then(startGeolocation).catch((e) => { console.error(e); toast("Map failed to start: " + e.message, 8000); });
  // Nothing city-specific is downloaded at start: the search file on the first search, the
  // road graph on the first route, and only for the city you are in.
  window.addEventListener("hashchange", () => { if (document.body.classList.contains("map-ready")) applyHash(); });
  if (Native && Native.onWebReady) Native.onWebReady();
})();
