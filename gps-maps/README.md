# GPS Maps: Google-free maps and GPS

A Google-Maps-style map app for the browser and your phone, with no Google services involved.
It covers the cities listed in [`web/regions.json`](web/regions.json) (the Northeast from
Connecticut to Annapolis, Chicago, South Florida, Arizona, Los Angeles and the West Coast) and needs **no server at all**: it
is a static site on GitHub Pages, and search and routing run in the browser on per-city files
built by GitHub Actions. The app downloads only the city you are in.

| Part | What it is |
|---|---|
| `web/` | PWA built on MapLibre GL JS with OpenStreetMap vector tiles (OpenFreeMap online, or your own PMTiles extract). It has an on-device search box (a per-city index of addresses, streets, intersections and places built from OSM; no online search: Photon is not used), a blue location dot with accuracy circle, A→B routing with a turn list ("Quiet & straight", "Fastest", "Bike") and "download area for offline". |
| `graph/` | `build_graph.py` turns an OSM extract into a compact road graph (`web/data/<city>-graph.gmg`, built in CI); `build_search.py` builds the search file (`web/data/<city>-search.gms`); `region_tool.py` downloads and cuts the OSM extract of a city from `web/regions.json`. `web/router-worker.js` loads it and runs A* in a Web Worker. |
| `router/` | Docker Compose stack: **GraphHopper** with a *quiet roads + few turns* car profile, and **nginx**, which serves the web app, the `/api` router and the `/tiles` map file. Setup is one command. |
| `android/` | Native Kotlin app (minSdk 26, targetSdk 34). It uses **GPS_PROVIDER only**: no Play Services, no FusedLocation, no AndroidX, no dependencies. It shows the bundled web app in a WebView and feeds it native GPS fixes. It also has offline PMTiles maps, a Settings screen and a home-screen widget (lat/lon, accuracy, satellites). |
| `../.github/workflows/gps-maps*.yml` | `gps-maps-graph.yml` builds the road graph and search file of every city (matrix), `gps-maps-pages.yml` deploys the web app to GitHub Pages and tests it in headless Chromium, `gps-maps.yml` builds the APK, runs an emulator smoke test on API 28 and publishes it as `gps-maps.apk` in the `gps-maps-v0.1` release (latest). |

The self-hosted GraphHopper server below is optional; use it for long trips between cities or areas not in `regions.json`.

---

## 0. Online version (GitHub Pages, no server)

Open the Pages URL of this repo (`https://<owner>.github.io/<repo>/`), allow location, search
for a place, tap **Directions**, then **Start**. Test links: `…/#route=41.9088,-87.6776;41.7943,-87.5966;quiet`
opens a route between two `lat,lon` points (mode: `quiet`, `fastest` or `bike`).

* **Cities**: the app picks the city from your GPS position (point in the city's box or polygon),
  else from the map centre. Menu › **City** pins a city by hand ("Automatic" goes back to GPS).
  Outside all cities the map still works and a message lists where search and directions are
  available. Nothing city-specific is downloaded at start: the search file on the first tap in
  the search box, the road graph on the first route. The service worker caches only the files of
  cities you used.
* **Themes**: Menu › **Themes** (the last item) changes the look of the map and the app: Original
  plus Admiralty, Moonwater, Woodblock, Field Guide, Sashiko, Two-Ink, Prairie Glass, Porcelain,
  Noir, Engraver, One-Bit and Blank. Buttons and features stay the same. The choice is kept on
  the phone (`localStorage`). Old WebViews (MapLibre 1.15) only have the original look.
* **Search** runs on the phone: `graph/build_search.py` turns the city's OSM extract into
  `data/<city>-search.gms` (gzipped addresses, streets, intersections and named places), which is
  downloaded the first time you tap the search box and cached. Results are nearest first with the
  distance from you, so "Walgreens" or "Starbucks" shows the closest branches; typos, St/Ave/N/S
  abbreviations ("E 14th St", "350 5th Ave", "Route 35", "NJ-35") and "Clark and Division"
  intersections work; N/S/E/W in an address must match ("1400 S Lake Shore Dr" never gives 1400 N).
  There is **no online search**: the Photon/Nominatim fallback of earlier versions is switched off
  (`ONLINE_FALLBACK = false` in `web/app.js`; the code is kept, with how to re-enable it), because
  local search was as good or better than Photon in every city. A word that is not in the data
  gives "No results in <city> data".
  `tests/search-benchmark.js` compares local search with Photon per city (queries in
  `tests/regions/<city>.json`; the tables are in each Pages workflow run, job *Search benchmark*).
* **Navigation** (after Start): the map follows you with the direction of travel up (compass
  button: north up), the banner shows the next turn and the distance to it, the bottom bar the
  time, distance and arrival time left. The part already travelled turns grey. More than ~35 m
  off the route for a few seconds gives a new route; arrival ends navigation. Pan the map to look
  around, **Re-center** to follow again. The screen is kept on while navigating, because
  browsers stop location updates when the screen is off.
* **Location** is stopped while the page is hidden (battery). When you come back, the last known
  position shows at once (grey) and a fresh fix replaces it, usually within a second or two.
* **Install**: menu → *Install app / Add to Home Screen* (Android/Chrome shows the install
  prompt; on iPhone it explains Share → Add to Home Screen). Installed, the app shell and road
  graph start from the service worker cache and work offline; map tiles you viewed are cached.

How routing works without a server:

* For each city in `web/regions.json`, CI downloads the first OSM extract whose header box covers
  the city (BBBike city extracts, Geofabrik state extracts as fallback, refreshed weekly), cuts it
  to the city's bbox or polygon with `osmium extract`, and writes the roads as a gzip binary graph
  (Chicago ~7.0 MB, NYC ~2.1 MB, NJ Shore ~0.7 MB). Drivable roads and bike-friendly ways
  (cycleways, paths with `bicycle=yes`) are kept; alleys, driveways and parking aisles are not.
  Footways, park paths, steps and foot bridges are kept as walk-only edges (flag bit 5) for the
  Walk mode; sidewalks and crossings are not, and paths that only touched a sidewalk are joined
  to the nearest street with short walk-only connectors.
* The browser downloads the graph once (the service worker caches it), and an edge-based A*
  in a Web Worker computes routes in well under a second.
* **Quiet & straight**: travel time multiplied by the road class (motorway ×6, trunk ×4.5,
  primary ×2.6, secondary ×1.7, tertiary ×1.1, residential/unclassified/living street ×1),
  plus 25 s for a right turn, 40 s for a left turn at junctions, so routes stay on quiet streets
  and make few turns. **Fastest**: plain travel time with small turn and signal costs.
  **Bike**: 16 km/h, cycleways preferred, no motorways/trunks.
* Oneways, roundabouts and access tags are respected. Turn restrictions (no-left-turn
  relations) and live traffic are not modelled.
* Old browsers (e.g. the never-updated WebView of an Android 9 emulator) get MapLibre 1.15 and a
  built-in Google-like style instead of MapLibre 5; see `web/boot.js`.

Run it locally: `cd web && python3 -m http.server 8000`. Without `web/data/<city>-graph.gmg`
routing reports "road graph: HTTP 404"; get the files from the `region-<city>` artifact of a
CI run, or build them:

```bash
pip install osmium            # and apt install osmium-tool for the cut
python3 graph/region_tool.py fetch nyc nyc.osm.pbf
python3 graph/build_graph.py nyc.osm.pbf web/data/nyc-graph.gmg --region nyc
python3 graph/build_search.py nyc.osm.pbf web/data/nyc-search.gms --region nyc
python3 graph/region_tool.py manifest web/data
node graph/test/test_router.js web/data/nyc-graph.gmg --region nyc   # sanity check
node graph/test/test_search.js web/data/nyc-search.gms nyc
```

Browser test: `cd tests && npm i playwright && BASE_URL=http://localhost:8000/ REGION=nyc DEVICE=android node e2e.js`
(`REGION` = a city id, fixtures in `tests/regions/`; `DEVICE=desktop|android|iphone`; iphone needs `npx playwright install webkit`; add `?legacy=1`
to the URL for the old-WebView engine; `STUB=1` answers tile and search requests locally for
offline sandboxes). It simulates GPS for walking and driving navigation, page hide/show,
install, manifest, service worker and offline start, and checks that only the files of that
city are downloaded and that the City picker switches cities.

![web app](docs/web-route.png)

---

## 1. Server (VPS): one command

You need a Linux VPS (for example RackNerd) with a public IP. Run this as root:

```bash
git clone https://github.com/<you>/gps-maps.git && cd gps-maps/router
REGION=north-america/us/vermont ./setup.sh
```

* `REGION` is any path from <https://download.geofabrik.de/>, for example
  `north-america/us/ohio`, `europe/netherlands` or `europe/germany/bremen`.
* The script does the following:
  * Installs Docker if it is missing.
  * Adds a 2 GB swapfile on low-RAM boxes.
  * Downloads the Geofabrik extract.
  * Builds a PMTiles map extract of the same area from the Protomaps daily build.
  * Starts GraphHopper and nginx on port 80.
* The **first start imports the map and builds the routing graph**. That takes a few minutes
  for a small state and up to an hour for a big one. Follow it with
  `docker compose logs -f graphhopper`. Later restarts take seconds.
* Open `http://YOUR-VPS-IP/` in a browser.

**HTTPS (recommended).** Browsers only allow geolocation and offline caching on HTTPS.
Point a domain at the VPS, then run:

```bash
REGION=north-america/us/vermont DOMAIN=maps.example.com ./setup.sh
```

This adds Caddy with an automatic Let's Encrypt certificate. The Android app does **not**
need HTTPS.

Other commands:

```bash
./setup.sh --update     # fresh OSM data + map extract, rebuild graph
./setup.sh --rebuild    # rebuild graph after editing graphhopper/custom_models/quiet.json
./setup.sh --no-tiles   # skip the PMTiles extract (web app falls back to OpenFreeMap)
docker compose logs -f graphhopper
docker compose down
```

### RAM: pick a state-sized extract

GraphHopper loads the road graph into RAM. The peak happens at the one-time import and
contraction-hierarchies preparation, and turn costs add to it. These are rough figures for this car-only config:

| VPS RAM | Extract (.osm.pbf) | Examples |
|---|---|---|
| 1 GB + 2 GB swap | up to ~80 MB | Vermont, Delaware, Rhode Island, small EU regions |
| 2 GB | up to ~250 MB | most mid-size US states, e.g. Oregon, Colorado |
| 4 GB | up to ~600 MB | big states, small countries |
| 8 GB+ | 1 GB+ | California, Texas, Germany |

* `setup.sh` gives GraphHopper about 60 % of RAM. You can override it with
  `GH_JAVA_OPTS="-Xmx1500m" ./setup.sh`.
* Serving needs less RAM than importing. On a tiny VPS you can add
  `-Ddw.graphhopper.graph.dataaccess.default_type=MMAP` to `GH_JAVA_OPTS`.
* Alternatively, do the import on your PC with the same compose file and copy
  `router/data/graph-cache/` to the VPS.
* nginx needs about 10 MB. Disk use is the extract, plus about 1–2× that for the graph,
  plus the PMTiles file (roughly 50–300 MB per state at zoom 15).

### Routing profile

The `quiet` profile is in [`router/graphhopper/custom_models/quiet.json`](router/graphhopper/custom_models/quiet.json):

* **Avoided roads:** motorway (×0.1), trunk (×0.15), primary (×0.3), secondary (×0.6), and roads
  with signed limits of 70 km/h or more.
* **Preferred roads:** residential, living_street, unclassified and tertiary.
* **Straight routes:** turn costs are on (turn restrictions are obeyed), and every turn adds a
  penalty of 20–45 s (left costs more than right). U-turns cost 120 s.

Edit the file, then run `./setup.sh --rebuild`.

Search runs on the device from the local index; there is no online search (see section 0).

---

## 2. Phone (Samsung Galaxy S10, Android 9)

1. On the phone, download **[gps-maps.apk](https://github.com/DoviFeldman/Blackbeard/releases/latest/download/gps-maps.apk)** (the web app shows the same link on Android:
   menu ☰ → *Download Android app (APK)*). Open it and allow "Install unknown apps" for your browser.
   To update, download and open it again: every build is signed with the same key
   (`android/ci/gps-maps-ci.keystore`, public on purpose), so it installs over the old one.
   An app installed from the old `gps-maps-debug.apk` must be uninstalled once (different key).
2. Launch **GPS Maps** and allow location ("While using the app"). Map tiles (OpenFreeMap)
   and search need a data connection; **routing in the covered cities works offline** on the road
   graphs bundled in the APK.
3. Optional, for other regions: Menu (☰) → **Settings** → **Server URL**, enter `http://YOUR-VPS-IP` (or
   `https://maps.example.com`), tap **Test server**, then **Save**. Routing then uses that GraphHopper.
4. **Offline map:** in Settings → Offline map, tap **Download**. This downloads the server's
   `region.pmtiles` into app storage. With that file installed the map works with no
   connection at all.
5. **Widget:** long-press the home screen → Widgets → GPS Maps → *GPS status*. It shows
   lat/lon, accuracy, satellites used in the fix, and the age of the fix. Tap it to open the app. Tap ⟳ for a
   fresh fix. To keep the widget live in the background, enable *Keep GPS running in the
   background* in Settings. This shows a notification and uses battery.

### How location works (no Google)

* The app calls `LocationManager.requestLocationUpdates(GPS_PROVIDER, …)` and nothing else.
  It does not use the network provider, the fused provider or Play Services. The WebView's
  own geolocation is disabled, because on most phones it is backed by Google. Native fixes are pushed into the page
  through a JS bridge.
* The small chip at the bottom-left shows the raw native fix: `lat, lon · ±m · N sats`.

### First fix can take 30 s – 2 min

Without network-assisted GPS, the receiver has to download the satellite orbit data
(ephemeris) from the satellites themselves at 50 bit/s. A **cold first fix outdoors with a
clear sky usually takes 30 seconds to 2 minutes**, and longer indoors, in cities or in a moving car.
After the first fix, later fixes within a few hours take seconds.

Ways to speed it up without Google:

1. **XTRA / LTO predicted orbits.** These are not Google. The S10's GPS driver downloads
   predicted-orbit files from the **chip vendor**:
   * Snapdragon models (US/China): Qualcomm XTRA from `*.izatcloud.net`.
   * Exynos models (EU/intl): Broadcom LTO from `*.glpals.com`.

   This happens below Android, in the GPS HAL, and works without Play Services as long as
   mobile data or Wi-Fi is on. In the app, tap **Settings → Refresh GPS assistance data (XTRA
   + time)** to force a download. This does the same as "Inject XTRA/time" in the open-source
   [GPSTest](https://f-droid.org/packages/com.android.gpstest.osmdroid/) app. Do it once on Wi-Fi
   before a trip; the data stays valid for several days.
2. **SUPL (A-GPS over the cell network).** Many phones ship with `SUPL_HOST=supl.google.com`
   in `gps.conf`. The GPS chip contacts it directly (not through Play Services), and it learns
   your cell ID.
   * **Without root** you cannot change it. Samsung exposes no setting for it. If you want no
     Google contact at all, rely on XTRA and accept slower cold starts.
   * **With root** you can edit `/vendor/etc/gps.conf` (or `/system/etc/gps.conf`). Set
     `SUPL_HOST=supl.vodafone.com` and `SUPL_PORT=7275`, or another carrier SUPL server. You
     can also remove the SUPL lines to disable SUPL, then reboot. Keep `XTRA_SERVER_*`
     as is.
3. Make sure **Settings → Connections → Location** is on. The *Improve accuracy* toggles
   (Wi-Fi/Bluetooth scanning) are **not** needed by this app and can stay off.
4. Get the first fix standing still with a clear view of the sky.

---

## 3. Building and CI

* GitHub Actions ([`gps-maps.yml`](../.github/workflows/gps-maps.yml)) runs on pushes and PRs that touch `gps-maps/`:
  * Builds the road graph and search file of every city ([`gps-maps-graph.yml`](../.github/workflows/gps-maps-graph.yml)) and puts them in `web/data/`.
  * `./gradlew assembleRelease` with JDK 17 and AGP 8.5.2 / Gradle 8.9 (wrapper included), signed
    with the fixed CI key `android/ci/gps-maps-ci.keystore` (public, like a debug key: it makes
    updates install over each other, it proves nothing about the builder; repository secrets
    `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` switch to a private key).
    versionCode is the run number. The web app in `web/` (single source) and every city's graph
    and search file are packed into the APK assets (checked), so routing works offline in the app.
  * A smoke test runs on an **API 28 AOSP emulator** (KVM enabled, `reactivecircus/android-emulator-runner`):
    1. Installs the APK and launches `MainActivity`.
    2. Injects a fix in Chicago with `adb emu geo fix -87.625 41.875`.
    3. Asserts the native chip shows `41.87500, -87.62500`, and that the web app loaded the map,
       received the fix (blue dot) and loaded the road graph.
    4. Opens a route with `am start --es route "lat,lon;lat,lon;quiet"` and asserts it was found.
    5. Installs the previous published APK first and the new one over it (`adb install -r`), when
       both have the same signing key: an update must work.
    6. Uploads screenshots, UI dump and logcat as the `smoke-test-results` artifact.
  * When the smoke test passes on `main`, the APK replaces `gps-maps.apk` in the `gps-maps-v0.1`
    release, which is marked *latest*, so `releases/latest/download/gps-maps.apk` is always the
    newest build (the workflow downloads it again to check).
* [`gps-maps-pages.yml`](../.github/workflows/gps-maps-pages.yml) deploys `web/` + graph to GitHub
  Pages (from `main`) and runs `tests/e2e.js` per city on desktop Chromium and an emulated Galaxy S phone
  (Chromium), plus an emulated iPhone (WebKit) and the legacy engine for some cities, against a
  local copy and against the live URL. It also runs the search benchmark per city. Screenshots are printed into the job log (`tests/log-images.sh`).
* Local build: install the Android SDK (or Android Studio) and run `cd android && ./gradlew assembleDebug`.
  The web app in `web/` is packed into the APK assets automatically.
* Web app without the server: see section 0.
* Route links (exact routes, via points, places) and the command line tool for making them: see [`../AI-ROUTES.md`](../AI-ROUTES.md) and "Route links" in the main README.

## Layout

```
web/                 PWA (no build step). vendor/ = MapLibre GL 5 (+1.15 in legacy/), pmtiles, protomaps basemaps, fflate
  regions.json       the cities: id, name, bbox, optional polygon, centre, OSM extract URLs
  router-worker.js   in-browser router (A* on data/<city>-graph.gmg, built by CI)
  search-worker.js   in-browser search (data/<city>-search.gms, built by CI)
  themes.js, themes.css  the themes: colours, map style, icons, page styles
  water-worker.js    draws the rings along the shore for some themes (decoration, not real depths)
  assets/ui-fonts/   fonts of the themes (OFL), downloaded only when a theme uses them
  route-link.js      route/place/via links: encode, decode, path helpers (also used by tools/route-cli.js)
  route-link.schema.json  JSON schema of the #r= route payload
tools/route-cli.js   command line: search, route, alternatives, compare, check, link, gpx (see ../AI-ROUTES.md)
graph/               region_tool.py (download + cut), build_graph.py, build_search.py, test/
tests/regions/       per-city test and benchmark fixtures
tests/e2e.js         Playwright browser test
tests/links-e2e.js   Playwright test of route/via/place links, sharing, joining a shared route
tests/themes-e2e.js  Playwright test of the themes
tests/route-cli-test.js  route-cli against a real city graph, example links
tests/unit/          unit tests (node tests/unit/route-link.test.js)
  assets/            bundled glyphs (Noto Sans, Latin/Greek/Cyrillic) + sprites for PMTiles style
router/
  setup.sh           one-command install
  docker-compose.yml graphhopper + nginx (+ optional caddy for HTTPS)
  nginx.conf         web app, /api → GraphHopper, /tiles (Range) for PMTiles
  graphhopper/       Dockerfile, config.yml, custom_models/quiet.json
android/             Kotlin app (no dependencies), ci/smoke-test.sh
docs/                screenshots
```

## Credits

* Map data © OpenStreetMap contributors (ODbL).
* Tiles from OpenFreeMap and Protomaps.
* Built with MapLibre GL JS (BSD-3), fflate (MIT) and GraphHopper (Apache-2.0); search is compared with Photon (komoot) in CI.
* OSM extracts from BBBike / Geofabrik.
