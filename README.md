# No Account. No App. No Tracking. Maps.

A Google-Maps-style map that runs in your web browser. No account, no app store, no analytics, no Google.
It has GPS location, search and turn-by-turn navigation, and it prefers quiet, straight routes.

**Open it:** https://dovifeldman.github.io/Blackbeard/ (this repository, *Blackbeard*; the original stays at https://dovifeldman.github.io/No-Account-No-App-No-Tracking-Maps/)

> **Owner, one-time step:** GitHub Pages is not switched on for this repository yet. Open **Settings → Pages → Build and deployment → Source: GitHub Actions**, then re-run the *GPS Maps Pages* workflow (Actions tab). Until then the workflow builds and tests everything and skips only the deploy and live-site checks (with a notice), and the site above shows a 404.

**Download the source code (anonymous mirror):** https://anonymous.4open.science/r/No-Account-No-App-No-Tracking-Maps-1CF7/ (also in the app: menu ☰ → *Download the source code*)

(On a phone: open the link, allow location, then menu ☰ → *Install app / Add to Home Screen* if you want an icon.)

## Cities

The map itself works everywhere. **Search and directions** work in these cities, and run entirely on your phone:

| City | What is covered | Search file | Directions file | Downloaded in total |
|---|---|---|---|---|
| **Chicago** | Chicago with Evanston, Oak Park and Cicero | 3.9 MB | 5.4 MB | 9.3 MB |
| **NJ Shore (Oakhurst–Deal)** | Ocean Township (Oakhurst, Wanamassa), Deal, Interlaken, Allenhurst, Loch Arbour, Asbury Park, Ocean Grove, Neptune, Long Branch, Elberon, West Long Branch, Eatontown, Monmouth Beach | 0.15 MB | 0.6 MB | 0.75 MB |
| **New York (Manhattan + Brooklyn)** | All of Manhattan (with Roosevelt and Governors Island) and all of Brooklyn | 2.4 MB | 1.2 MB | 3.6 MB |

- The app finds out which city you are in from your GPS position and downloads **only that city's files**: the search file the first time you tap the search box, the directions file the first time you ask for a route. Other cities are never downloaded.
- To use another city (for example to plan a trip), open the menu ☰ → **City** and pick it. *Automatic* goes back to "the city I am in".
- Outside all cities the map still works, and the app says: *"Search and directions are available in: Chicago, NJ Shore (Oakhurst–Deal), New York (Manhattan + Brooklyn)."*
- Want your city? See [Add your own city](#add-your-own-city). It takes a few minutes and costs nothing.

---

## What it does

- **Map** with 3D buildings, and a blue location dot with an accuracy circle.
- **Location** from your device's GPS through the browser's standard location feature. No Google location service.
- **Search on your device:** addresses ("350 5th Ave", "233 S Wacker Dr", "399 Monmouth Rd"), streets ("E 14th St", "Flatbush Ave", "Route 35"), intersections ("Clark and Division", "North Ave & Damen"), ZIP codes, stores and landmarks. Typos are fine ("wrigley feild", "prospect prak"). Stores are sorted by distance, so "Starbucks" or "Dunkin" lists the nearest first.
- **Directions on your device**, four kinds:
  - **Quiet & straight** (default): avoids big roads, traffic lights and extra turns.
  - **Fastest.**
  - **Bike:** prefers bike paths and never uses highways.
  - **Walk:** both directions on every street, footpaths and foot bridges, no highways.
- **Navigation:** the map follows you with your direction of travel up, a banner shows the next turn, time and distance left update, the road already travelled turns grey. About 35 m off the route for a few seconds gives a new route. Works walking or driving.
- **Fast resume:** when you turn the screen back on, your last spot shows at once and a fresh GPS fix replaces it within a second or two.
- **Battery-friendly:** GPS stops while the page is hidden, and nothing redraws while you stand still.
- **Install it like an app (PWA):** menu ☰ → *Install app / Add to Home Screen*. Android: one tap. iPhone: it shows the Share → Add to Home Screen steps (Apple doesn't let websites show an install button). After the first visit it starts without internet; the city files you used work offline too.

---

## Route links (made by people or AI)

A link can carry a **whole route**, not just a destination. Open it and the app draws exactly that line, with the turn list, distance and time, and **Start** navigates along it. Links are made by the app's **Share** buttons, by hand, or by an AI agent that plans the route on its own computer with the same router the app uses.

| Link | What it opens |
|---|---|
| `#r=1.<data>` | an exact route line (compressed polyline + mode, title, stops) |
| `#via=lat,lon;lat,lon;...&mode=bike&title=...` | the app routes through these points in order (easy to write by hand or by an AI) |
| `#place=lat,lon&name=...` | a pin and its place card (Directions, Share) |
| `#q=Navy Pier&region=chicago` | a search in the city's on-device data |
| `#route=lat,lon;lat,lon;quiet` | the older A→B link, still works |

Examples (each is checked against the city's road data in every CI run):

- Chicago lakefront by bike: https://dovifeldman.github.io/Blackbeard/#via=41.9128,-87.6262;41.8685,-87.6128;41.839,-87.6075&mode=bike&title=Chicago%20lakefront%20by%20bike&names=North%20Avenue%20Beach|Museum%20Campus|31st%20Street%20Beach
- Brooklyn Bridge walk: https://dovifeldman.github.io/Blackbeard/#via=40.7128,-74.006;40.7058,-73.9967;40.6996,-73.99&mode=walk&title=Brooklyn%20Bridge%20walk&names=City%20Hall|Brooklyn%20Bridge|DUMBO
- Ocean Avenue drive, Long Branch to Asbury Park: https://dovifeldman.github.io/Blackbeard/#via=40.2985,-73.983;40.27,-73.986;40.2458,-73.9915;40.231,-73.9975;40.2235,-73.9995&mode=fastest&title=Ocean%20Avenue%3A%20Long%20Branch%20to%20Asbury%20Park
- A place: https://dovifeldman.github.io/Blackbeard/#place=40.7061,-73.9969&name=Brooklyn%20Bridge

**Following a shared route:** press Start near the line (within 40 m) and navigation joins it at the nearest point ahead. Far from it, the app offers **Go to start** or **Join nearest point**, takes you there, then continues on the shared line. If you leave the route, it guides you back to the shared line instead of making a different route.

**Sharing:** Share buttons on the place card, the route sheet and in navigation (your destination), and menu ☰ → *Share my location*. They use your phone's share menu (or copy the link). The app never shares anything on its own, and the whole link is in the `#` part of the address, which browsers never send to any server, so even GitHub Pages doesn't see it.

**For AI agents:** [AI-ROUTES.md](AI-ROUTES.md) explains the formats, how to get the road data locally, and the command line tool [`gps-maps/tools/route-cli.js`](gps-maps/tools/route-cli.js) (search, route, alternatives, compare, check, link, GPX) for planning, testing and outputting a link. Machine-readable spec: [`gps-maps/web/route-link.schema.json`](gps-maps/web/route-link.schema.json).

---

## The 3 parts and how they differ

A map app does three different jobs. Each one works differently here, and each one has a different privacy story.

### 1. Map pictures (tiles): OpenFreeMap

- The map you see is drawn from small squares ("tiles") downloaded from **OpenFreeMap** (`tiles.openfreemap.org`), a free service built on OpenStreetMap data.
- **What they see:** your IP address and which map squares you load, so roughly which area you are looking at. Nothing else: no searches, no routes, no GPS position.
- This is fine for most people. If you want to remove even that, you can host the map tiles yourself (the optional server in `gps-maps/router/` does it with one command), and set the map source in Settings.

### 2. Search: our own search file, Photon only as a backup

- Most free map sites send every search to a search server. A common free one is **Photon**, run by Komoot (a hiking-app company, bought by Bending Spoons in 2025). We can't check what it logs, so we assume it logs everything with your IP address. We don't want your searches going there.
- **So we built our own search.** Once a week, GitHub Actions downloads the OpenStreetMap data of each city and turns it into one compact search file per city (addresses, streets, intersections, stores, landmarks). Your browser downloads your city's file once and **searches it on your phone**. Nobody sees what you search for.
- **Photon is only an optional backup** for *words* that are not in the file (for example a brand-new shop name). Even then it gets **only the typed words and the fixed box of the city** (the same for everyone). It **never gets your location and never gets addresses**, house numbers or ZIP codes. You can switch the backup off: menu ☰ → Privacy (or Settings) → *Online search fallback*. Off means Photon gets zero requests.
- **Is our search as good? As good or better.** Every build runs the same real searches through our file and through Photon. Photon was even given the test location as a hint (the app never does that), and ours is as good or better in every city:

  | City | Our search (on your phone) | Photon (online) | Typical speed: ours / Photon |
  |---|---|---|---|
  | Chicago | **67 of 67 right (100%)** | 60 of 67 (90%) | 29 ms / 137 ms |
  | NJ Shore | **26 of 27 right (96%)** | 26 of 27 (96%) | 4 ms / 159 ms |
  | New York | **34 of 34 right (100%)** | 31 of 34 (91%) | 25 ms / 218 ms |

  Counted: the right house number on the right street with the right direction (an answer on N Lake Shore Dr for "1400 S Lake Shore Dr" is wrong), the nearest branch of a chain, and the real spot of landmarks, intersections and misspelled names. Full tables: [`gps-maps/tests/search-benchmark.md`](gps-maps/tests/search-benchmark.md).

### 3. Directions (routing): prepared by GitHub Actions, calculated on your phone

- Normally a routing server gets your start and destination for every route. Here there is **no routing server at all**.
- **GitHub Actions** (GitHub's free build computers) does the heavy preparation **once a week**: it downloads the OpenStreetMap data of each city and turns it into a compact road-network file (which streets connect, one-way streets, speed, road type).
- It does **not** calculate any routes in advance. Your browser downloads the city's road file once and **calculates each route itself in milliseconds**, so your start and destination never leave your phone.
- **Limit:** long trips between cities would need a server, because no phone should download a whole country. The optional self-hosted GraphHopper server in `gps-maps/router/` can do that; set its address in Settings.

---

## Privacy: what goes where

The short version: **your location, your routes and your addresses never leave your device.**

| What you do | Who gets a request | What they can see |
|---|---|---|
| Open the site | **GitHub Pages** (the host) | Your IP address and that you loaded the site, like any website. |
| Look at the map | **OpenFreeMap** (`tiles.openfreemap.org`) | Your IP address and which map squares you load, so your rough area. |
| First search / first route in a city | **GitHub Pages** | That your browser downloaded that city's search or road file (the same file for everyone). Not what you searched for, not where you are going. |
| Search an address, street, ZIP code or intersection | **Nobody** | Nothing. Searched on your device only. If it isn't found, the site says "Address not found in … data" instead of going online. |
| Search a store, place or landmark that's in the city file | **Nobody** | Nothing. |
| Search a word the city file doesn't have | **Photon** (`photon.komoot.io`), and Nominatim (`nominatim.openstreetmap.org`) only if Photon fails and you press Enter. Only if "Online search fallback" is on. | The typed words, the fixed box of the city (the same for every user) and your IP address. **No location, not even rounded.** |
| Get directions or navigate | **Nobody** | Nothing. Start, destination and route stay on your device. |
| Open or share a route/place link | **Nobody** | Nothing. The link is in the `#` part of the address, which the browser never sends. Sharing only happens when you tap Share, through your phone's share menu. |
| Your GPS position | **Nobody** | Never sent. The last position is kept only in your own browser, for the fast resume. Choosing the city from your position also happens on your device. |

**Also true:**
- No accounts, no cookies used for tracking, no analytics, no ads, no Google anything (no Google Maps, Fonts, location service or Play Services).
- Settings, the chosen city and your last position live only in your browser's storage. Clearing the site's data erases them.
- The site has a **Privacy** screen (menu → Privacy) that lists exactly the above, with the online-search switch.
- **Automated tests check these rules** on every change, for every city: every network request is recorded, and the tests fail if anything goes to Photon when opening the site, moving the map, routing or navigating; if an address, store or landmark search goes online; if a made-up word sends more than one request or any location; or if the app downloads another city's files.

**Remaining exposures, and how to remove them:** OpenFreeMap sees your IP and rough area (self-host the tiles); GitHub sees your IP when the site loads (once installed, the site mostly starts from your device); Photon sees the backup words (switch it off, or use a VPN).

---

## Add your own city

You need a free GitHub account. You don't need to install anything.

1. **Copy the project.** On GitHub, press **Fork** (top right of this page). You now have your own copy at `https://github.com/<you>/No-Account-No-App-No-Tracking-Maps`.
2. **Find your city's box.** Open <https://bboxfinder.com>, draw a rectangle around the area you want, and copy the numbers shown as *Box* (four numbers: west, south, east, north).
3. **Find an OpenStreetMap download that contains it.**
   - City-sized files: **BBBike** (<https://download.bbbike.org/osm/bbbike/>, for example `.../Boston/Boston.osm.pbf`).
   - State or country files: **Geofabrik** (<https://download.geofabrik.de/>, for example `.../north-america/us/massachusetts-latest.osm.pbf`). The build cuts out your box, so a big file is fine.
4. **Add your city to [`gps-maps/web/regions.json`](gps-maps/web/regions.json).** In your fork, open the file, click the pencil, and add an entry to the list (mind the commas between entries):

   ```json
   {
     "id": "boston",
     "name": "Boston",
     "description": "Boston, Cambridge and Somerville",
     "bbox": [-71.19, 42.30, -70.99, 42.42],
     "center": [-71.0589, 42.3601],
     "zoom": 12,
     "country": "US",
     "placeWords": ["boston", "ma", "massachusetts", "cambridge", "somerville"],
     "extracts": [
       "https://download.bbbike.org/osm/bbbike/Boston/Boston.osm.pbf",
       "https://download.geofabrik.de/north-america/us/massachusetts-latest.osm.pbf"
     ]
   }
   ```

   | Field | What it means |
   |---|---|
   | `id` | Short name, lowercase, no spaces. The files will be `data/boston-graph.gmg` and `data/boston-search.gms`. |
   | `name` | What people see in the City menu and messages. |
   | `description` | One line about what is covered (shown in the City menu). |
   | `bbox` | The box from bboxfinder: `[west, south, east, north]`. Search and directions work inside it. |
   | `polygon` | Optional. A list of `[longitude, latitude]` corners when a box would take in too much (New York uses one to leave out New Jersey and Queens). |
   | `center`, `zoom` | Where the map goes when someone picks the city in the menu (`[longitude, latitude]`; zoom 12 shows a whole city). |
   | `country` | Country code, for information. |
   | `placeWords` | City, state and town names people add at the end of an address ("…, Boston MA 02108"). Search ignores them there. |
   | `extracts` | One or more download links; the first that works and covers the box is used. |

5. **How big may the area be?** A city is fine, a metro area is fine (Chicago with suburbs is about 9 MB to download), a whole state is too big for phones. The build warns above 15 MB per city and stops when the search file alone is over 12 MB.
6. **Optional: test searches.** Add `gps-maps/tests/regions/boston.json` (copy [`nyc.json`](gps-maps/tests/regions/nyc.json) and change the places). It holds a few routes and searches that must work, the browser test's positions, and ~20 benchmark searches compared with Photon. Without it the build still works and does a basic route check.
7. **Turn on the website:** in your fork, **Settings → Pages → Source: GitHub Actions**.
8. **Run it:** **Actions → "GPS Maps Pages" → Run workflow** (the first time, press *I understand my workflows, go ahead and enable them*). It builds every city, tests the site, publishes it at `https://<you>.github.io/No-Account-No-App-No-Tracking-Maps/` and checks the live site. It also runs by itself every Monday with fresh map data.

**What it costs:** nothing for a public repository. GitHub Actions minutes are free for public repos, and GitHub Pages is free with soft limits of about 1 GB per site, 100 MB per file and about 100 GB of traffic per month (a city's files are a few MB, so that is thousands of people).

**Give your city back to everyone:** open a **pull request** from your fork to this repository (GitHub shows a *Contribute → Open pull request* button on your fork). The automatic tests run on it; once it is merged, your city is on the main site too.

---

## Limits

- **Search and directions only inside the listed cities.** The map works everywhere.
- **Long trips between cities** need the optional server (`gps-maps/router/`).
- **Address data comes from OpenStreetMap.** It is very complete in Chicago and New York, but thinner in some towns (around the NJ Shore many houses have no number in the data yet; search then shows the street and says the number is missing).
- **No tracking with the screen off.** No website can do this on Android or iPhone. It resumes the moment the screen comes back on, and the screen stays on while navigating.
- **No live traffic** and no turn-restriction signs.
- **First GPS fix outdoors** can take 30 seconds to 2 minutes without Google's assisted location. After that it's fast.

## What's in this repo

| Path | What it is |
|---|---|
| `gps-maps/web/` | The website (PWA): map, on-device search (`search-worker.js`), on-device router (`router-worker.js`), city list (`regions.json`), service worker, manifest. |
| `gps-maps/graph/` | `build_graph.py` (road file) and `build_search.py` (search file), `region_tool.py` (downloads and cuts each city's OpenStreetMap data). They run in GitHub Actions. |
| `gps-maps/tests/` | Browser tests (`e2e.js`, per city, with the network-request privacy checks), the Photon comparison (`search-benchmark.js`) and each city's test data (`regions/`). |
| `gps-maps/android/` | Optional Android app: the same website with all cities built in (works offline), GPS chip only (no Google Play Services), and a home-screen GPS widget. |
| `gps-maps/router/` | Optional self-hosted server: GraphHopper with a quiet-roads profile, plus nginx for the site and offline maps. |
| `gps-maps/README.md` | Technical details. |
| `gps-maps/PROJECT-LOG.md` | The story: what we started with, what testing found, and what was changed. |
| `.github/workflows/gps-maps*.yml` | Build (per city), test (per city and device) and deploy for the website, and the Android app. |

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- Map tiles: [OpenFreeMap](https://openfreemap.org).
- Map engine: [MapLibre GL JS](https://maplibre.org).
- OpenStreetMap downloads: [BBBike](https://extract.bbbike.org) and [Geofabrik](https://www.geofabrik.de).
- Optional search backup: [Photon](https://photon.komoot.io) by Komoot.
