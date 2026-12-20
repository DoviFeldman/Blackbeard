// Default configuration for the web app.
// Values here can be overridden by the Settings dialog (stored in localStorage)
// and, inside the Android app, by the native settings screen.
window.GPSMAPS_CONFIG = {
  // Routing. Empty routerUrl = built-in router: the road graph of the city you are in
  // (data/<city>-graph.gmg) is loaded into the browser and routed in a Web Worker (no
  // server). Set a GraphHopper base URL (e.g. "/api" behind router/nginx.conf) to use a
  // self-hosted server instead.
  routerUrl: "",
  // Cities with on-device search and directions (id, name, bbox, polygon, centre). For each
  // city CI builds data/<id>-graph.gmg and data/<id>-search.gms (gzip inside; not named .gz
  // because the Android build would silently gunzip it). Only the city you use is downloaded.
  regionsUrl: "regions.json",
  dataDir: "data/",
  // GraphHopper profile (only used with routerUrl)
  profile: "quiet",
  // Online search fallback (only for words the local index does not know; can be switched
  // off in Privacy): Photon (komoot, OpenStreetMap data), Nominatim after Enter. No Google.
  // It gets the words and the fixed box of the city (from regions.json), never a location.
  searchUrl: "https://photon.komoot.io/api",
  searchType: "photon",
  fallbackSearchUrl: "https://nominatim.openstreetmap.org/search",
  // auto | pmtiles | online
  mapSource: "auto",
  // Self-hosted PMTiles extract produced by router/setup.sh (served by nginx with Range support).
  // Empty = skip (the GitHub Pages build has none).
  pmtilesUrl: "",
  // Online map: OpenFreeMap vector tiles (OpenStreetMap data, no API key, no Google)
  onlineStyle: "https://tiles.openfreemap.org/styles/liberty",
  onlineTiles: "https://tiles.openfreemap.org/planet",
  // Initial view before the first GPS fix (and before any saved view): Chicago
  center: [-87.6298, 41.8781],
  // Address put in front of share links (#place=, #r=). Empty = the address of this page; inside
  // the Android app the public site (route-link.js DEFAULT_BASE).
  shareBaseUrl: "",
  zoom: 12,
  units: "auto"
};
