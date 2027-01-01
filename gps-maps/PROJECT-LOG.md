# No-Google Maps: project log

Plain-language notes on what we started with, what you found, what we changed, and what's in progress.

Live site: https://dovifeldman.github.io/No-Account-No-App-No-Tracking-Maps/ (this repo). It first ran from DoviFeldman/Claude-Duet at https://dovifeldman.github.io/Claude-Duet/, where it still is.

---

## 1. What we started with

- **Goal:** a no-Google map that looks like Google Maps, gives accurate GPS and has its own router that picks quiet, straight routes. Self-hosted, simple, no account, no tracking.
- **First version (v0.1):**
  - **Map:** a website on GitHub Pages using free OpenStreetMap maps from OpenFreeMap. No Google.
  - **Location:** your phone's GPS chip only. No Google location service.
  - **Directions:** the whole Chicago road network (about 5 MB) downloads into the browser, and routes are calculated on your phone. Three modes:
    - **Quiet & straight:** avoids big roads, traffic lights and extra turns.
    - **Fastest.**
    - **Bike.**
  - **Search:** went to Photon, a free search service run by Komoot that uses OpenStreetMap data. OpenStreetMap's own search (Nominatim) was the backup.
  - **Android app (APK):** wraps the same website, with a home-screen GPS widget.
  - **Testing:** automatic browser tests, plus an Android 9 emulator for the app.

## 2. What you found when testing

| # | What you found | Cause |
|---|---|---|
| 1 | "GitHub Pages doesn't work" | The link I gave you was lowercase (`/claude-duet/`). GitHub needs the exact repo name, `/Claude-Duet/`. The site itself was working and had passed every test. |
| 2 | Search suggested random places, not Chicago | Search used your location only as a hint, not a limit, so places worldwide could show up. |
| 3 | Searching a store didn't show the closest one first | Results weren't sorted by distance from you. |
| 4 | After pressing Directions and walking, the map stayed on the route line and didn't follow you | There was no real navigation mode, just a route drawn on the map. Your blue dot moved fine. |
| 5 | You wanted a very fast location fix after turning the screen back on | The site didn't do anything special when you returned. It waited for normal GPS updates. |
| 6 | You wanted good battery use | GPS kept running while the page was hidden. |
| 7 | You wanted a PWA install button under Settings, and iPhone support | There was no install button and no iPhone-specific setup. |
| 8 | You asked what Photon is and whether it gets your data | Every search, including full addresses, went to Photon with your location (accurate to about 10 m). Directions never went there. |

## 3. What we learned about privacy

- **Directions:** calculated on your phone. Nobody gets your start, destination or route.
- **GPS position:** stays on your phone.
- **OpenFreeMap (map pictures):** sees which map squares you load, so your rough area, plus your IP address.
- **GitHub Pages:** sees your IP when you open the site, like any website.
- **Photon (the old way):** got your search words, including addresses, plus your exact location.
  - I can't check what Komoot logs. Assume every request is logged with your IP.
  - As far as I know, Komoot was bought by Bending Spoons in 2025.
  - No evidence they sell the data, but we don't trust it.
- **Your decision:** don't rely on Photon. Keep it only as a backup, ideally used with a VPN, and it should never get your address or location.

## 4. What we did in v0.2 (built, tested and live)

**Fixes for what you found**
- **Search:** limited to Chicago, sorted by distance from you, with suggestions as you type. Store names like "Walgreens" list the closest branches first, with distances (for example 0.3 mi, 0.6 mi, 0.8 mi from Wicker Park).
- **Navigation:**
  - The map follows you, with your direction of travel at the top (the compass button switches to north-up).
  - The current turn is shown in a banner and moves forward as you pass it.
  - Remaining time, distance and arrival time update, and the part already travelled greys out.
  - About 35 m off the route for a few seconds gives a new route automatically. You're told when you've arrived.
  - Works at walking and driving speeds. A Re-center button appears if you pan away. The screen stays on while navigating.
- **Screen back on:** your last position shows instantly (grey until fresh), then a fresh GPS fix is requested right away. The map isn't reloaded.
- **Battery:** GPS stops while the page is hidden, high-accuracy GPS is only used while navigating or following you, and the map doesn't redraw while you stand still.
- **PWA:** "Install app / Add to Home Screen" is in the top-left menu, right under Settings.
  - **Android:** one tap opens Chrome's install prompt.
  - **iPhone:** shows the Share → Add to Home Screen steps, because Apple doesn't let websites show an install button.
  - The item hides once the app is installed. The site loads offline after the first visit, and a "new version" bar offers updates.
- **iPhone support:** home-screen icon, full-screen layout that respects the notch and home bar, and every test also runs in Safari's engine.

**Privacy changes for search**
- **Search on your phone:**
  - A Chicago search file (3.8 MB, downloaded the first time you tap the search box, then kept) holds about 540,000 addresses, 10,500 streets, 52,000 intersections and 43,000 places: stores, restaurants, parks, stations and landmarks.
  - Searching happens in your browser. It handles typos ("millenium park", "wrigley feild"), St/Ave/N/S/W/E in any form, ZIP codes and intersections ("Clark and Division").
- **Addresses never go online.** If one isn't found on your phone, the site says "Address not found in Chicago data".
- **Photon only as a last resort:** you typed a word, it isn't an address, and your phone found nothing (or you tap "Search online").
  - Then Photon gets only the words plus the fixed Chicago area, which is the same for everyone.
  - No location goes out, not even rounded. Your phone sorts the results by distance.
- **Never sent to Photon:** nothing on opening the site, moving the map, directions, navigation, or an empty search box. The tests check this.
- **Off switch:** "Online search fallback" in Settings (and in Menu › Privacy). Off means Photon gets zero requests ever.
- **Privacy note** in the menu listing exactly what's sent where.

**Search comparison: our phone search vs Photon** (67 real Chicago searches, full table in `tests/search-benchmark.md`)

| | Phone search | Photon |
|---|---|---|
| Addresses (right number on the right street) | 22 of 22 | 21 of 22 |
| Stores and chains (right chain first) | 21 of 21 | 21 of 21 |
| Closest branch really the closest | 21 of 21 | (reference) |
| Landmarks, intersections, typos (right spot) | 23 of 24 | 17 of 24 |
| **Total** | **66 of 67 (99%)** | **59 of 67 (88%)** |
| Typical time | about 30 ms, no internet | about 120 ms, over the internet |

- Photon was tested at its best (we gave it the test location; the app never does). Our search still came out ahead, mostly on intersections and typos.
- The one miss: "O'Hare" finds the O'Hare neighbourhood rather than the airport terminals. Photon does the same.

**Testing results**
- **Browsers:** desktop Chrome, a Galaxy S24 simulation, an iPhone 15 simulation (Safari's engine) and the older-browser version, all passing: 56, 56, 50 and 50 checks.
- **Navigation:** simulated walks and drives check that the map follows, turns advance, rerouting works and arrival is detected.
- **Other checks:** screen off and back on, GPS stopping while hidden, the install button, offline loading, no errors.
- **Network watch:** every request is recorded. Address, store and landmark searches sent nothing online. A made-up word sent exactly one request to Photon, with no location in it.
- **Live site:** the same tests run again on the real site after each update. The Android app gets the same fixes.

## 5. v0.3: more cities (Chicago, NJ Shore, New York)

**What changed for you**
- Three cities now have search and directions on your phone:
  - **Chicago** (with Evanston, Oak Park and Cicero).
  - **NJ Shore (Oakhurst–Deal):** Ocean Township (Oakhurst, Wanamassa), Deal, Interlaken, Allenhurst, Loch Arbour, Asbury Park, Ocean Grove, Neptune, Long Branch, Elberon, West Long Branch, Eatontown, Monmouth Beach.
  - **New York:** all of Manhattan and all of Brooklyn, in one city. Hoboken and Jersey City across the river, and Queens, are left out (the area is drawn as an outline that follows the boroughs, not a rectangle).
- The app picks the city from your GPS position and downloads **only that city**: the search file when you first tap the search box, the directions file when you first ask for a route. Nothing is downloaded at start, and other cities are never touched (the tests check this).
- Menu ☰ → **City** lets you pick a city by hand (for planning a trip), and *Automatic* goes back to GPS.
- Outside all cities the map still works and the app says where search and directions are available.
- Search understands New York and New Jersey addresses: "350 5th Ave", "1 Wall St", "E 14th St", "Flatbush Ave", Brooklyn numbers, "Norwood Ave", "Route 35" (also "NJ-35", "Highway 35"), "Monmouth Rd".
- **Bug fixed:** "1400 S Lake Shore Dr" used to find 1400 **N** Lake Shore Dr, and the benchmark counted it as right. Now search treats N/S/E/W as part of the address (a different direction is never offered as the answer), and the benchmark checks the direction too.

**Sizes (what your phone downloads for one city)**

| City | Search file | Directions file | Total |
|---|---|---|---|
| Chicago | 3.9 MB | 5.4 MB | 9.3 MB |
| NJ Shore | 0.15 MB | 0.6 MB | 0.75 MB |
| New York (Manhattan + Brooklyn) | 2.4 MB | 1.2 MB | 3.6 MB |

New York fits easily under the 15 MB goal, so both boroughs are complete. NJ Shore is small because OpenStreetMap has few house numbers there (about 1,400), so many NJ house-number searches find only the street.

**How the cities are built**
- One list, `gps-maps/web/regions.json`, says for each city: name, box, optional outline, centre, and where to download the OpenStreetMap data (first choice and backups).
- Once a week GitHub Actions builds every city at the same time: it downloads the data (BBBike city extracts for Chicago and New York; the Geofabrik New Jersey file for the shore, with the free Overpass service as a backup), cuts out the city, and writes the two files per city. If every download fails, it keeps last week's data instead of failing.
- Adding a city is now: add an entry to that list, push. See "Add your own city" in the main README.

**Testing**
- Every city is tested in desktop Chrome and a phone simulation; the iPhone simulation and the older-browser version also run for some cities (NJ Shore for both, Chicago on iPhone, New York on the old browser).
- Each test: map loads, the right city is detected, address, chain store and landmark searches, the three route types, simulated walking and driving navigation, only that city's files downloaded, switching city in the menu, and (desktop) what happens outside all cities.
- The search benchmark now runs per city against Photon (numbers in the main README and `tests/search-benchmark.md`).

**Why the last live check got cancelled, and the fix**
- The live check had to install the browsers' system packages from Ubuntu's download mirror. That day the mirror sent about 60 KB per second, the install took 26 minutes, and the job ran out of its 40-minute limit in the middle of the tests, so GitHub cancelled it.
- Now each device is its own short job that installs only the one browser it needs, installs system packages only if the browser does not start without them, keeps those packages in a cache between runs, and cuts a stuck download after 7 minutes and retries.

## 6. v0.4: route links (made by people or AI)

**What changed**
- **A link can carry a whole route.** `#r=1.<data>` holds the exact line (Google encoded polyline, simplified to 1 m, deflate-compressed, base64url), the mode, the city, an optional title/description and named stops. A 30 km curvy route is about 700 characters. The app draws that exact line (it is never recomputed), snaps it to the city's road graph to make the turn list, distance and time, and shows the usual route sheet with Start and a new Share button.
- **Via links** (`#via=lat,lon;lat,lon;...&mode=bike&title=...`): the app routes through the points in order with its own router. Easy to write by hand, and the way an AI can force a route by choosing via points.
- **Place links** (`#place=lat,lon&name=...`) and **search links** (`#q=...`) open a pin and the place card; Directions works from there. The older `#route=` link still works.
- **Share buttons** on the place card, the route sheet and in navigation (current destination), and menu ☰ → *Share my location* (only when tapped). They use the phone's share menu, or copy the link. Links are in the `#` part of the address, which browsers never send, so nobody (not even GitHub Pages) sees a shared route.
- **Following a shared route:** Start within 40 m of the line joins it at the nearest point ahead. Farther away, the app offers *Go to start* and *Join nearest point*, routes there and then continues on the shared line. Off-route re-routing during a shared route goes back to the shared line instead of making a new A→B route.
- **Walk mode** (both directions on every street, no highways, plus walk-only paths: park paths, pedestrian streets, steps and foot bridges such as the Brooklyn Bridge promenade, now in the road graph with their own flag). Sidewalks and crossings are left out because the street next to them is already there; paths that only touched a sidewalk are joined to the nearest street by short connectors. Car and bike routes ignore the walk-only paths. Cost: the directions files grew (Chicago 5.4 → 7.0 MB, New York 1.2 → 2.1 MB, NJ Shore 0.6 → 0.7 MB), still well under the 15 MB goal.
- **For AI agents:** [`AI-ROUTES.md`](../AI-ROUTES.md) and the command line tool `tools/route-cli.js` (search, route, alternatives, compare, check, link, gpx), which loads the app's own router and link code in Node, so a route that checks out locally looks the same in the app. Schema: `web/route-link.schema.json`.
- **Repository:** this work is in *Blackbeard*, a copy of the original repository. GitHub Pages must be switched on once by the owner (Settings → Pages → Source: GitHub Actions); until then the Pages workflow builds and tests everything and skips the deploy with a notice instead of failing.

**Testing**
- Unit tests of the link code: round trips with every compression path, size limits, deflate bombs, random and damaged links (always a friendly message, never a crash).
- `route-cli` runs against every city's real graph in CI: all commands, the example links (Chicago lakefront by bike, Brooklyn Bridge walk, Ocean Avenue drive) must pass `check` and use the expected roads, and `check` must catch an off-road line, the wrong way on a one-way, a car on a bike path and a route outside the city.
- Browser tests for every city on desktop and Android emulation (iPhone and the older browser for some cities): the shared line drawn exactly, the turn list, Start on the route, Start far away (*Go to start*, *Join nearest point*), off-route rejoin, via, place and search links, the share buttons (link contents checked), the old `#route=` link, broken links, and the privacy check that no link data goes over the network.

**What's next**
- Route collections ("playlists") and GPX import in the app.
- QR codes for links; offline route packs.
- Turn list for routes outside the covered cities (needs a graph there).
- More walking paths (unnamed park paths, separately mapped sidewalks) if the file size allows.

## 7. v0.5: 14 cities and areas, Android app link, search only on the phone

**What changed for you**
- **Seven new places** with search and directions on the phone: Miami (from Boca Raton and Pompano Beach down to South Beach and Kendall), Tucson, the Phoenix metro, Los Angeles (with Orange County), San Francisco with Oakland and Berkeley, Portland and Seattle with Bellevue.
- **Big metros are split into areas of about 10 MB each** (the size of Chicago, which loads fast), so a phone only downloads the area it is in: Miami area = Miami-Dade + Fort Lauderdale/Boca Raton; Phoenix area = Phoenix/Glendale/Peoria + East Valley (Scottsdale, Tempe, Mesa, Chandler, Gilbert); Los Angeles area = Central & South Bay + Valley & Pasadena + Orange County. Tucson, San Francisco + Oakland, Portland and Seattle + Bellevue are one file each. In all: 14 cities and areas (table and sizes in the main README).
- Neighbouring areas **overlap by a few km**. The app picks the area you are deepest inside, and the City menu lists the nearest areas first ("You are here", "Next to you, 3 km away").
- **Menu ☰ → Download Android app (APK)** (shown on Android phones, not inside the app itself). The link always gives the newest build: every change on `main` rebuilds the APK, tests it on an Android emulator (also installing it over the previous version) and replaces `gps-maps.apk` in the release marked *latest*.
- **Search runs 100% on the phone.** The Photon backup for unknown words is switched off (the code stays in `app.js`, off, with how to turn it back on: `ONLINE_FALLBACK`). The app sends no search to any server.

**Is the phone's search as good as Photon? (CI benchmark, every build)**

| City / area | Our search (on your phone) | Photon (online) | Typical speed: ours / Photon |
|---|---|---|---|
| Chicago | **67 of 67 right (100%)** | 60/67 (90%) | 45 ms / 119 ms |
| NJ Shore (Oakhurst–Deal) | **26 of 27 right (96%)** | 26/27 (96%) | 2 ms / 106 ms |
| New York (Manhattan + Brooklyn) | **34 of 34 right (100%)** | 31/34 (91%) | 23 ms / 152 ms |
| Miami (Miami-Dade) | **35 of 36 right (97%)** | 35/36 (97%) | 11 ms / 123 ms |
| Fort Lauderdale + Boca Raton | **31 of 31 right (100%)** | 30/31 (97%) | 12 ms / 155 ms |
| Tucson | **26 of 26 right (100%)** | 26/26 (100%) | 13 ms / 122 ms |
| Phoenix (Phoenix, Glendale, Peoria) | **27 of 28 right (96%)** | 26/28 (93%) | 20 ms / 144 ms |
| Phoenix East Valley (Scottsdale–Mesa) | **27 of 29 right (93%)** | 26/29 (90%) | 25 ms / 143 ms |
| LA Central & South Bay | **51 of 51 right (100%)** | 51/51 (100%) | 28 ms / 148 ms |
| LA Valley & Pasadena | **34 of 34 right (100%)** | 33/34 (97%) | 30 ms / 169 ms |
| Orange County (Anaheim–Irvine) | **28 of 29 right (97%)** | 28/29 (97%) | 29 ms / 116 ms |
| San Francisco + Oakland | 35 of 39 right (90%) | 36/39 (92%) | 23 ms / 115 ms |
| Portland | **34 of 34 right (100%)** | 34/34 (100%) | 24 ms / 144 ms |
| Seattle + Bellevue | **38 of 38 right (100%)** | 38/38 (100%) | 20 ms / 136 ms |
| **All 14** | **493 of 503 right (98%)** | 480/503 (95%) | |

Over all 14 places our search got 493 of 503 (98%) right and Photon 480 (95%), with Photon even given the test location as a hint (the app never did that). Ours is about 5 to 10 times faster as well. The only area where Photon is one ahead is San Francisco, and not for missing data: "3601 Lyon St" finds the Palace of Fine Arts, which is at 3601 Lyon St, but the benchmark only accepts a plain address there, and "Twin Peaks" lands 1 km from the summit point the test expects. So Photon stays off.

**Search fixes found by the benchmark**
- A landmark counts as a bit nearer than a shop or motel with the same words ("Rose Bowl": the stadium, not the Rose Bowl Motel), a bare building a bit farther than the place of that name ("Wynwood Walls").
- Two-word place names at the end of a query are dropped as a pair ("1111 Lincoln Rd, Miami Beach"), and when the whole typed text is a place's name ("California State University, Long Beach") that place comes first.
- A campus or airport mapped as several pieces is found at its main piece (University of Arizona), and a transit stop named after a place no longer beats the place itself (Miami International Airport).

**Directions fixes**
- Bike routes work where water splits a city for bikes (San Francisco and Oakland: the Bay Bridge has no bike path into SF): the destination is matched to the start's side.
- A destination whose nearest road cannot be driven into (a one-way exit from a parking lot or garden whose inner lanes are not in the data, e.g. the Desert Botanical Garden) now routes to the nearest road that can be reached, instead of "No route found".

**How it is built and tested**
- One download per state file (Florida, Arizona, SoCal, NorCal, Oregon, Washington), cut into every area of it and cached for the week, then one build job per area. If Geofabrik fails, the openstreetmap.fr mirror is tried.
- Every area is tested in desktop Chrome and an Android phone simulation (iPhone and the older browser for some), with search, the three route types, walking and driving navigation, off-route rerouting, route links and the privacy checks (zero requests to Photon or Nominatim).
- Test fix: after walking 100 m off the route, the new route may start back on the old street when that is the nearest walkable road (beside a canal or a big block in Miami and Mesa); the test used to expect another street within 60 m.
- The APK build retries when Maven Central answers "429 Too Many Requests" (one build failed on that).

**Limits**
- (v0.5) Directions worked inside one area at a time; a trip from deep inside one area to deep inside the next got a message. **v0.6 removes this limit** for neighbouring areas (below).
- House numbers are thinner in OpenStreetMap in parts of Los Angeles, Tucson and Broward County; search then shows the street and says the number is missing.

## 8. v0.6: stops, place links, Share route, trips into the next area

**What changed for you**
- **Place card:** the coordinates button next to Directions now copies a **link to the place** (`#place=lat,lon&name=…`): whoever opens it sees the site with the pin and the place card. The toast also shows the coordinates, and a small copy button right next to it copies the plain "lat, lon" as before.
- **Stops (more destinations):** a **+** right under the swap arrows in directions. Like Google Maps, your destination becomes stop 1 and you choose the next one (up to 8 stops). Drag a row by its ≡ handle to reorder (finger or mouse; the arrow keys work on the handle too), × removes one. The route goes through every stop in order, in every mode, with numbered markers on the map and "Arrive at … (stop 1)" in the turn list.
- **Navigation with stops:** arriving at a stop shows "Arrived at … Continuing to …" and carries on; leaving the route reroutes through the stops not reached yet; the bottom bar names the next stop.
- **Share route** sits right of Start and Hide steps on the route sheet (one row, also on a small phone). It copies the link of the route on the screen, stops included, and says so ("Route link copied (with 2 stops)"). Opening the link shows the same line, the same stops (markers, rows, turn list), and sharing it again gives the same link.
- **Trips into the next area:** Kendall → Boca Raton, Downtown Miami → Fort Lauderdale, LAX → Van Nuys, Glendale AZ → Mesa now give one continuous route. The second area's directions file downloads **only when a trip needs it** (a small "Loading directions for …" note shows meanwhile) and is joined to the first on the phone; the turn list, navigation, rerouting and Share route cover the whole trip. The old "pick the other area in the menu" message is gone; two areas that don't touch (Chicago → Miami) get a clear message.
- **Search in the next area:** when your area has no good match, the result list offers "Search <next area> too". One tap downloads that area's search file once, and its places join the list (marked with the area's name). Nothing is downloaded before the tap.

**How the join works**
- All areas of a state are cut from the same OpenStreetMap file, and the graph builder keeps every road junction at its exact OSM position (1e-6°). So a junction in the few-km overlap of two areas is in both files at the same spot.
- The router worker (`router-worker.js`, `merge`) matches the second graph's junctions to the first's inside the overlap box by position. Where two different junctions share a position (a bridge over a street: the bridge's node and the street's crossing node), it uses neighbours that already matched, so a bridge is never connected to the street under it. Road pieces present in both files are kept once; everything else of the second area is added. Then the routing tables are rebuilt.
- Joining takes about half a second on the real areas (CI, in Node and in the browser's worker: Miami + Fort Lauderdale 10,135 shared junctions in 0.4–0.8 s; LA Central + LA Valley 61,295 in 0.5–0.6 s; Phoenix + East Valley 64,603 in 0.5 s), plus the download of the second file (2–8 MB). Routes across both then take 0.1–0.2 s. It needs no change to the build or the file format. `route-cli` does the same (`--region miami+fort-lauderdale`, or automatically from the points).

**How it is tested (CI)**
- Unit tests: the join on synthetic graphs (shared junctions, duplicate road pieces, a bridge at a junction's position, routes in every mode across the seam, either join order), area choice (`areasForPoints`), stop texts.
- `cross-area` job (route-cli + router on the real graphs): Miami ↔ Fort Lauderdale, LA Central ↔ LA Valley, Phoenix ↔ Phoenix East in every mode and both directions, same route inside one area with or without the join, stops in the overlap, route and via links passing `check`.
- `features` job (browser, real data, Android emulation and desktop): place-link copy (the copied link opens that place), coordinates copy, adding three stops, reordering by touch drag and by keys, removing, routing through them in every mode, the Share route button's position and link round trip, navigation leaving the route before a stop (rerouted through it), arriving at the stop and continuing, arrival; a trip into the next area: its graph downloaded only then, the route equal to the router's on the joined graphs, both directions, the shared link opening across both areas; neighbour search on tap only; privacy (only the site and the map tiles contacted).
- The existing per-area browser tests and link tests still run for all 14 areas (the Share route button now copies instead of opening the share sheet).

**Limits**
- Two areas at most: a trip whose start and end are in areas that don't overlap (for example Long Beach to Burbank when neither area holds both) needs a stop in the middle area or the optional server.
- Joining adds the second area's file to memory (5–10 MB of download, roughly twice the memory while routing); it stays until the page is reloaded or the area changes.
- Neighbour search is offered, not automatic, so that no file is downloaded unless you ask.

## 9. v0.7: street numbers everywhere, Copy AI prompt

- **What was wrong:** search only knew house numbers that volunteers had put into OpenStreetMap: about 1,400 at the NJ Shore, so "150 Norwood Ave" found number 128 or just the street.
- **Fix:** the build also reads the **US Census** address ranges (TIGER/Line ADDRFEAT, free and public domain): the first and last house number on each side of every block. `graph/tiger.py` downloads them per county and matches street names ("N Clark St" = "North Clark Street"); `search-worker.js` places the typed number on its block and side and marks it "Address (approximate)". A number that OpenStreetMap has still wins. It all stays in the search file on the phone; nothing is looked up online.
- **Same street name in several towns:** every town's match is listed, nearest first, with its ZIP code; typing the ZIP picks that town.
- **Copy AI prompt** in the menu: instructions to paste into any AI so it can answer with search, place and route links for this site. The area list in it comes from `regions.json`.
- **Tests:** `tests/unit/tiger_test.py` (made-up Census and OSM files through the real build to search results), the prompt's example links are parsed in the unit tests, and the menu item is tested in the browser.

## 10. v0.8: themes

- **Themes** at the bottom of the menu: 12 new looks (Admiralty, Moonwater, Woodblock, Field Guide, Sashiko, Two-Ink, Prairie Glass, Porcelain, Noir, Engraver, One-Bit, Blank). Tap one and the map and the app change at once, also with a route on the screen or while navigating. **Original** is still the default and looks as before.
- **Same app:** the same buttons and features. Moonwater, Sashiko, Porcelain and Blank have the search bar at the bottom, near the thumb; it moves up while you type.
- **Privacy:** no new servers. The fonts are in the site and download only when a theme uses them; the choice stays on the phone. New tabs open in it, and tabs that are already open change with it.
- **Rings along the shore** (Admiralty, Engraver and others) are drawn on the phone from the shape of the water, in every city. They are decoration, **not real depths**.
- **Learned:** Chromium leaves out the whole map when a solid, exactly square scrolling panel lies over it. The square themes therefore have a 1px corner.
- **Tests:** `tests/themes-e2e.js` looks at the pixels on the screen in every theme with a route open, and checks switching, the saved choice and that only the site and the map tiles are contacted.
- **Limit:** old Android WebViews keep the original look; the Themes item is hidden there.

## 11. v0.9: the Northeast, Connecticut to Annapolis

- **25 areas, about 5 to 12 MB each**, where there were two: all of New Jersey (Lakewood, Jackson, Toms River, Atlantic City, Newark, Morristown ...), Queens and western Nassau, Staten Island, the Bronx and Westchester, the Hudson Valley, Connecticut, Philadelphia, the Lehigh Valley, Wilkes-Barre + Scranton + the Poconos, Delaware, Baltimore and Annapolis. The phone still downloads only the one it is in. All have the Census street numbers.
- **One map source:** the six state files are merged before the areas are cut, so roads join exactly at state lines. (OpenStreetMap's own ids need gigabytes of memory in a many-area cut; `osmium renumber` first makes it small.)
- **Long car trips** (Deal to Baltimore, 176 miles): directions of both ends plus one 4 MB file, `northeast-roads`, with only the main roads of the whole region. The roads are split at the edge of every area so the files meet there. Joining takes 1 to 2 seconds, the route under half a second.
- **Towns in search:** "100 E County Line Rd Lakewood" or "Wawa Jackson" looks in that town first, a town's own name finds the town, and results show the town with the ZIP code. "Fort McHenry Baltimore" from New Jersey offers to search the Baltimore area.
- **Fixed on the way, in every city:** a route could fail with "No route found" when it started next to a one-way road that leads into a park or parking lot and not out. It now starts from the nearest road you can leave by.
- **Fixed in navigation:** starting from a spot well away from the road (a park, a big parking lot) counted as "off route" at once, and on a shared route that could skip the start you chose to go to. Both now wait until you reach the road, and a new way still leads to the chosen start.
- **Android app:** the new areas are not inside the APK (it would be 200 MB bigger). The app downloads one from the website when first used and renews it every two weeks.
- **Tests:** data for each new area, `far-area-test.js` and `far-e2e.js` for the long trips.
- **Limits:** far trips are for cars only, with up to four areas; between the areas only main roads are known.

## 12. v0.10: saved places, parking, history

- **Saved places:** a star next to the place's name. They show as soon as the search bar or a directions field is tapped, parking first, then the newest; typing a saved name ("home") finds it first. Rename and remove in the menu.
- **Save my parking:** one tap, under the search bar or in the menu. It waits up to 12 seconds for a good GPS position and refuses one that is off by more than 200 m. A new spot replaces the old one; old ones stay in the history.
- **History:** every place looked up, opened from a link or driven to, newest first, with the time (the last 500).
- **Privacy:** only in the browser's own storage (`gpsmaps.saved`, `gpsmaps.history`), never sent. Clearing the site's data erases them, and they do not move between the website and the Android app.
- **Tests:** `tests/places-e2e.js`.

## 13. Known limits

- **37 cities and areas** for search and directions (the map itself works everywhere). Directions inside one city or area, or across two neighbouring areas (the second area's file is downloaded when the trip needs it), or by car between any two Northeast areas; other long trips need a routing server (optional, in `router/`).
- **Approximate addresses:** where OpenStreetMap has no house number, the position is estimated from the Census block range (right block and side, possibly some houses off).
- **No tracking with the screen off:** no website can do it, on Android or iPhone. It picks up again the moment the screen comes on.
- **No live traffic data.**
- **First GPS fix outdoors** can take 30 seconds to 2 minutes without Google's help. After that it's fast.

## 14. Later options

- **Run your own Photon on your VPS,** so online search never leaves your server.
- **Run your own map server on your VPS** (the setup already exists in `router/`), so OpenFreeMap doesn't see your area either.
- **Add more cities** (see "Add your own city" in the main README).
