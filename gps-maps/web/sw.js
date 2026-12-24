/* Service worker: offline app shell (precached, versioned), cached map tiles/styles/fonts,
 * the search file and road graph of each city you have used (cached when first fetched;
 * other cities are never downloaded), and byte-range serving of a fully downloaded PMTiles
 * region file.
 * VERSION is replaced by the commit id when the Pages workflow builds the site, so every
 * deploy installs a new worker; the page then offers "A new version is available".
 */
const VERSION = "dev-5";
const SHELL = "gpsmaps-shell-" + VERSION;
const TILES = "gpsmaps-tiles";     // OpenFreeMap tiles/styles/glyphs (cache-first)
const PMTILES = "gpsmaps-pmtiles"; // whole region .pmtiles files (written by app.js)
const DATA = "gpsmaps-data";       // road graphs + local search indexes of the cities you used

const SHELL_FILES = [
  "./", "index.html", "style.css", "themes.css", "app.js", "themes.js", "water-worker.js", "config.js", "boot.js", "router-worker.js", "search-worker.js", "route-link.js", "manifest.webmanifest",
  "regions.json",
  "vendor/maplibre-gl.js", "vendor/maplibre-gl.css", "vendor/pmtiles.js", "vendor/basemaps.js", "vendor/fflate.min.js",
  "vendor/legacy/maplibre-gl.js", "vendor/legacy/maplibre-gl.css",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-192.png", "icons/maskable-512.png",
  "icons/apple-touch-icon.png",
  "assets/sprites/light.json", "assets/sprites/light.png", "assets/sprites/light@2x.json", "assets/sprites/light@2x.png"
];
const SHELL_PATHS = new Set(SHELL_FILES.map((f) => new URL(f, self.location).pathname));

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.addAll(SHELL_FILES.map((f) => new Request(f, { cache: "reload" })));
    // no city data here: each city's files are cached when the app first uses them
    // first install: take over at once; updates wait until the page asks (SKIP_WAITING)
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("gpsmaps-shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isTileHost(url) {
  return /(^|\.)openfreemap\.org$/.test(url.hostname);
}

async function rangeFromCachedFile(request, cached) {
  const range = request.headers.get("range");
  const blob = await cached.blob();
  if (!range) return new Response(blob, { status: 200, headers: { "Content-Length": String(blob.size) } });
  const m = /bytes=(\d+)-(\d*)/.exec(range);
  if (!m) return new Response(null, { status: 416 });
  const start = +m[1];
  const end = m[2] ? Math.min(+m[2], blob.size - 1) : blob.size - 1;
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Range": "bytes " + start + "-" + end + "/" + blob.size,
      "Content-Length": String(end - start + 1),
      "Content-Type": "application/octet-stream"
    }
  });
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // PMTiles: serve ranges from the downloaded region file if we have it, else network.
  if (url.pathname.endsWith(".pmtiles")) {
    e.respondWith((async () => {
      const cache = await caches.open(PMTILES);
      const cached = await cache.match(url.href);
      if (cached) return rangeFromCachedFile(req, cached);
      return fetch(req);
    })());
    return;
  }

  // OpenFreeMap: tiles/glyphs/sprites are immutable -> cache-first.
  // Style + TileJSON can change (new tile versions) -> network-first, cache fallback.
  if (isTileHost(url)) {
    const immutable = /\.(pbf|png|mvt)$/.test(url.pathname);
    e.respondWith((async () => {
      const cache = await caches.open(TILES);
      const hit = await cache.match(req);
      if (hit && immutable) return hit;
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        return hit || new Response("", { status: 504 });
      }
    })());
    return;
  }

  // A city's road graph and search index (only cities you used): serve the cached copy at once
  // and refresh it in the background.
  if (url.origin === self.location.origin && /\/data\/[^/]+\.gm[gs]$/.test(url.pathname)) {
    e.respondWith((async () => {
      const cache = await caches.open(DATA);
      const hit = await cache.match(req, { ignoreSearch: true });
      const net = fetch(req).then((res) => { if (res.ok && res.status === 200) cache.put(req, res.clone()); return res; }).catch(() => null);
      if (hit) { e.waitUntil(net); return hit; }
      return (await net) || new Response("Offline", { status: 503 });
    })());
    return;
  }

  // App shell: served from the precache of this version (instant start, works offline).
  // New deploys arrive as a new service worker version (see the update flow in app.js).
  if (url.origin === self.location.origin && (req.mode === "navigate" || SHELL_PATHS.has(url.pathname))) {
    e.respondWith((async () => {
      const cache = await caches.open(SHELL);
      const hit = await cache.match(req.mode === "navigate" ? "./" : req, { ignoreSearch: true });
      if (hit) return hit;
      try { return await fetch(req); } catch (err) { return new Response("Offline", { status: 503 }); }
    })());
    return;
  }

  // Other same-origin files (fonts, extra assets): network first, cached copy when offline.
  // Never cache the API.
  if (url.origin === self.location.origin && !url.pathname.startsWith("/api/")) {
    e.respondWith((async () => {
      const cache = await caches.open(SHELL);
      try {
        const res = await fetch(req);
        if (res.ok && res.status === 200) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: true });
        return hit || new Response("Offline", { status: 503 });
      }
    })());
  }
});
