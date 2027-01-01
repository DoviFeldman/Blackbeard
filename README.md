# No Account. No App. No Tracking. Maps.

A Google-Maps-style map that runs in your web browser. No account, no app store, no analytics, no Google.
It has GPS location, search and turn-by-turn navigation, and it prefers quiet, straight routes.

**Open it:** https://dovifeldman.github.io/Blackbeard/ (this repository, *Blackbeard*; the original stays at https://dovifeldman.github.io/No-Account-No-App-No-Tracking-Maps/)

**Download the source code (anonymous mirror):** https://anonymous.4open.science/r/No-Account-No-App-No-Tracking-Maps-1CF7/ (also in the app: menu ☰ → *Download the source code*)

(On a phone: open the link, allow location, then menu ☰ → *Install app / Add to Home Screen* if you want an icon.)

**Android app (APK), if you prefer an app to giving the browser your location:** https://github.com/DoviFeldman/Blackbeard/releases/latest/download/gps-maps.apk (also in the app on Android: menu ☰ → *Download Android app (APK)*). Same map, search and directions, most cities built in, location from the phone's GPS chip only (no Google Play Services). See [Android app](#android-app).

## Cities

The map itself works everywhere. **Search and directions** work in these cities, and run entirely on your phone. Big metros are split into a few **areas** of about 10 MB each, so a phone never downloads more than one area at a time:

| City / area | What is covered | Search file | Directions file | Downloaded in total |
|---|---|---|---|---|
| **Chicago** | Chicago with Evanston, Oak Park and Cicero | 5.2 MB | 6.7 MB | 11.9 MB |
| **New Jersey:** NJ Shore (Deal, Lakewood, Toms River) | Deal, Oakhurst, Long Branch, Asbury Park, Red Bank, Middletown, Freehold, Howell, Lakewood, Jackson, Brick, Toms River, Point Pleasant, Seaside Heights, Barnegat, Manahawkin | 3.1 MB | 6.5 MB | 9.6 MB |
| **New York area:** New York (Manhattan + Brooklyn) | Manhattan and Brooklyn, with western Queens and the south Bronx | 4.5 MB | 4.0 MB | 8.5 MB |
| **New York area:** Staten Island + Perth Amboy | St. George, New Dorp, Great Kills, Tottenville; in New Jersey: Perth Amboy, Carteret, Linden, Bayonne | 1.2 MB | 1.4 MB | 2.5 MB |
| **New Jersey:** South Jersey Shore (Atlantic City, Cape May) | Atlantic City, Ocean City, Cape May, Wildwood, Vineland, Millville, Bridgeton, Hammonton, Egg Harbor, Long Beach Island | 2.1 MB | 4.3 MB | 6.4 MB |
| **New Jersey:** South Jersey (Cherry Hill, Camden) | Camden, Cherry Hill, Mount Laurel, Moorestown, Marlton, Voorhees, Glassboro, Burlington, Medford | 4.5 MB | 6.3 MB | 10.8 MB |
| **New Jersey:** Central Jersey (Edison, New Brunswick, Princeton) | New Brunswick, Edison, Woodbridge, Perth Amboy, Princeton, Trenton, Hightstown, East Windsor, Somerville, Bridgewater, Plainfield | 3.6 MB | 7.8 MB | 11.4 MB |
| **New Jersey:** North Jersey (Newark, Jersey City, Passaic) | Newark, Jersey City, Hoboken, Elizabeth, Union, Livingston, Montclair, Clifton, Passaic, Paterson, Hackensack, Teaneck, Fort Lee, Englewood | 4.0 MB | 6.5 MB | 10.4 MB |
| **New Jersey:** Bergen + Rockland (Paramus, Wayne, Monsey) | Paramus, Ridgewood, Mahwah, Wayne, Fair Lawn, Bergenfield; in New York: Monsey, Spring Valley, Nyack, Suffern, New City | 2.6 MB | 4.3 MB | 6.9 MB |
| **New Jersey:** Northwest Jersey (Morristown, Dover, Newton) | Morristown, Parsippany, Dover, Randolph, Denville, Sparta, Newton, Hackettstown, Flemington, Clinton, Phillipsburg | 3.5 MB | 8.1 MB | 11.6 MB |
| **New York area:** Queens + western Nassau | Flushing, Jamaica, Forest Hills, Far Rockaway, JFK and LaGuardia airports, Great Neck, Five Towns, Garden City, Hempstead, Mineola | 4.9 MB | 4.1 MB | 9.0 MB |
| **New York area:** Bronx + southern Westchester | The Bronx, Yonkers, Mount Vernon, New Rochelle, Scarsdale, White Plains, Tarrytown, Rye, Port Chester | 3.3 MB | 4.0 MB | 7.2 MB |
| **New York area:** Hudson Valley (Peekskill, Monroe, Brewster) | Peekskill, Mount Kisco, Yorktown, Carmel, Brewster, West Point, Newburgh, Monroe, Kiryas Joel, Harriman | 3.3 MB | 5.1 MB | 8.4 MB |
| **Connecticut:** Connecticut Southwest (Stamford, Bridgeport, Danbury) | Greenwich, Stamford, Norwalk, Westport, Fairfield, Bridgeport, Stratford, Danbury, Ridgefield, Newtown | 3.9 MB | 6.0 MB | 9.9 MB |
| **Connecticut:** Connecticut South (New Haven, Waterbury) | New Haven, West Haven, Hamden, Milford, Branford, Guilford, Meriden, Wallingford, Middletown, Waterbury, Old Saybrook | 4.2 MB | 5.8 MB | 10.0 MB |
| **Connecticut:** Connecticut North (Hartford, Bristol, Torrington) | Hartford, West Hartford, East Hartford, Manchester, New Britain, Bristol, Farmington, Simsbury, Windsor, Enfield, Torrington, Litchfield, New Milford | 4.6 MB | 6.2 MB | 10.8 MB |
| **Connecticut:** Connecticut East (New London, Norwich, Mystic) | New London, Groton, Mystic, Norwich, Uncasville, Willimantic, Storrs, Putnam, Danielson | 2.5 MB | 3.5 MB | 6.1 MB |
| **Philadelphia area:** Philadelphia | Center City, South Philadelphia, University City, Northeast Philadelphia, Germantown, airport, Bala Cynwyd, Ardmore, Upper Darby | 4.7 MB | 5.9 MB | 10.7 MB |
| **Philadelphia area:** Philadelphia West (King of Prussia, West Chester) | King of Prussia, Wayne, Bryn Mawr, Conshohocken, Norristown, Phoenixville, Media, Chester, West Chester, Exton, Downingtown | 3.1 MB | 6.6 MB | 9.7 MB |
| **Philadelphia area:** Philadelphia North (Bucks, Montgomery County) | Bensalem, Levittown, Langhorne, Newtown, Doylestown, Willow Grove, Abington, Lansdale, Ambler, New Hope, Quakertown | 3.3 MB | 6.6 MB | 10.0 MB |
| **Delaware + Maryland:** Delaware (Wilmington, Newark, Dover) | Wilmington, Newark, New Castle, Christiana, Bear, Middletown, Smyrna, Dover; in Maryland: Elkton, Chesapeake City; in New Jersey: Salem, Pennsville | 2.2 MB | 4.9 MB | 7.1 MB |
| **Delaware + Maryland:** Maryland Northeast (Bel Air, Aberdeen) | Bel Air, Aberdeen, Edgewood, Havre de Grace, Perryville, Rising Sun, Elkton, White Marsh, Hunt Valley | 2.7 MB | 4.2 MB | 6.8 MB |
| **Delaware + Maryland:** Baltimore | Inner Harbor, Fells Point, Mount Washington, Pikesville, Owings Mills, Reisterstown, Towson, Catonsville, Dundalk, Ellicott City, BWI airport | 4.7 MB | 5.7 MB | 10.5 MB |
| **Delaware + Maryland:** Annapolis + Columbia | Annapolis, Columbia, Laurel, Bowie, Severna Park, Glen Burnie, Odenton, Crofton, Kent Island | 4.1 MB | 5.7 MB | 9.8 MB |
| **Eastern Pennsylvania:** Lehigh Valley (Allentown, Bethlehem, Easton) | Allentown, Bethlehem, Easton, Nazareth, Emmaus, Kutztown, Lehighton, Jim Thorpe, Palmerton | 3.0 MB | 4.6 MB | 7.6 MB |
| **Eastern Pennsylvania:** Wilkes-Barre, Scranton + Poconos | Wilkes-Barre, Kingston, Nanticoke, Hazleton, Pittston, Scranton, Dunmore, Clarks Summit, Carbondale, Honesdale, Mount Pocono, Stroudsburg, Hawley | 3.1 MB | 5.9 MB | 9.0 MB |
| **Miami area:** Miami (Miami-Dade) | Miami Beach, South Beach, Downtown, Brickell, Wynwood, Little Havana, Coral Gables, Coconut Grove, Key Biscayne, Hialeah, Doral, North Miami, Aventura, Kendall | 3.5 MB | 5.0 MB | 8.5 MB |
| **Miami area:** Fort Lauderdale + Boca Raton | Hallandale Beach, Hollywood, Fort Lauderdale, Pompano Beach, Deerfield Beach, Coral Springs, Plantation, Davie, Pembroke Pines, Miramar, Boca Raton, Delray Beach, Boynton Beach | 2.4 MB | 5.3 MB | 7.6 MB |
| **Tucson** | Tucson with South Tucson, Marana, Oro Valley, Catalina Foothills, Tanque Verde, Davis-Monthan and the airport | 1.6 MB | 3.4 MB | 5.1 MB |
| **Phoenix area:** Phoenix (Phoenix, Glendale, Peoria) | Downtown, Sky Harbor, Arcadia, North Phoenix, Ahwatukee, Glendale, Peoria, west Tempe | 5.1 MB | 5.6 MB | 10.7 MB |
| **Phoenix area:** East Valley (Scottsdale–Mesa) | Scottsdale, Tempe, Mesa, Chandler, Gilbert, Sky Harbor Airport | 4.8 MB | 5.2 MB | 10.0 MB |
| **Los Angeles area:** LA Central & South Bay | Downtown LA, Hollywood, West Hollywood, Beverly Hills, Koreatown, Silver Lake, Santa Monica, Venice, Westwood, Culver City, Inglewood, LAX, South LA, Torrance, the Beach Cities, Palos Verdes, San Pedro, Carson, Compton, Long Beach | 3.9 MB | 7.4 MB | 11.3 MB |
| **Los Angeles area:** LA Valley & Pasadena | San Fernando Valley (Van Nuys, North Hollywood, Studio City, Encino, Sherman Oaks, Northridge), Burbank, Glendale, Universal City, Pasadena, Alhambra, East LA, San Gabriel Valley, Whittier | 3.5 MB | 7.6 MB | 11.1 MB |
| **Los Angeles area:** Orange County (Anaheim–Irvine) | Anaheim (Disneyland), Santa Ana, Orange, Irvine, Huntington Beach, Costa Mesa, Newport Beach, Fullerton, Garden Grove, east Long Beach | 5.0 MB | 6.0 MB | 11.0 MB |
| **San Francisco + Oakland** | San Francisco, north Daly City, Treasure Island, Oakland, Berkeley, Emeryville, Alameda, Piedmont | 2.5 MB | 2.8 MB | 5.3 MB |
| **Portland** | Portland with Beaverton, east Hillsboro, Tigard, Lake Oswego, Milwaukie, Happy Valley, Gresham | 3.8 MB | 4.4 MB | 8.2 MB |
| **Seattle + Bellevue** | Seattle, Shoreline, Lake Forest Park, north Burien, Tukwila, west Renton, Mercer Island, Bellevue, Kirkland, west Redmond | 3.4 MB | 4.9 MB | 8.4 MB |

(Sizes as built by GitHub Actions in December 2026; they change a little every week with the map data.)

- The app finds out which city or area you are in from your GPS position and downloads **only that one's files**: the search file the first time you tap the search box, the directions file the first time you ask for a route. Other cities and areas are never downloaded.
- To use another city (for example to plan a trip), open the menu ☰ → **City** and pick it. The list starts with the areas nearest to you ("You are here", "Next to you, 3 km away"). *Automatic* goes back to "the city I am in".
- **Long trips in the Northeast.** All the areas from Connecticut to Annapolis (New Jersey, New York area, Philadelphia, Lehigh Valley, Wilkes-Barre, Delaware, Baltimore) belong together. A car trip between any of them (Deal to Baltimore, Lakewood to Monsey, Deal to Wilkes-Barre or Hartford) downloads the directions of the two ends plus one 4 MB file with the **main roads of the whole Northeast**, and gives one route. Stops can add areas, up to four. Bike and walking directions stay inside one area or two neighbouring ones.
- **Trips into the next area work too.** Areas next to each other overlap by a few kilometres. A trip inside one area uses only that area's file. A trip from one area into its neighbour (Kendall to Boca Raton, Downtown Miami to Fort Lauderdale, LAX to Van Nuys, Glendale AZ to Mesa) downloads the neighbour's directions file **at that moment, not before** (a small "Loading directions for …" note shows while it comes in) and joins the two road networks on your phone, so you get one continuous route with one turn list, as if it were one area. Two far areas outside the Northeast (Chicago to Miami) get a clear message instead.
- **Search in the next area:** when a place isn't in your area's data (or only weak matches are), the result list offers **"Search Fort Lauderdale + Boca Raton too"** (the neighbouring area's name). One tap downloads that area's search file once and adds its places to the list, marked with the area's name. Nothing is downloaded until you tap.
- Outside all cities the map still works, and the app lists where search and directions are available.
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
- **Stops (more destinations):** in directions, the **+** under the swap arrows adds a stop, like Google Maps: your destination becomes stop 1 and you choose the next one (up to 8 stops). Drag a row by its handle (≡) to reorder (works with a finger), or use the arrow keys on the handle; × removes a stop. The route goes through all stops in order, in every mode, with numbered stop markers and "Arrive at … (stop 1)" in the turn list.
- **Saved places, parking and history:** the star next to a place's name saves it; rename it ("Home") or remove it in menu ☰ → *Saved places*. Tap the search bar, or a field in directions, and your saved places are there before you type. **Save my parking** (first row under the search bar, or in the menu) saves where you stand with one tap. *History* lists the places you looked up or went to, newest first. All of it stays in your browser.
- **Navigation:** the map follows you with your direction of travel up, a banner shows the next turn, time and distance left update, the road already travelled turns grey. About 35 m off the route for a few seconds gives a new route (through the stops you haven't reached yet). At a stop it says "Arrived at … Continuing to …" and goes on to the next one. Works walking or driving.
- **Fast resume:** when you turn the screen back on, your last spot shows at once and a fresh GPS fix replaces it within a second or two.
- **Battery-friendly:** GPS stops while the page is hidden, and nothing redraws while you stand still.
- **Install it like an app (PWA):** menu ☰ → *Install app / Add to Home Screen*. Android: one tap. iPhone: it shows the Share → Add to Home Screen steps (Apple doesn't let websites show an install button). After the first visit it starts without internet; the city files you used work offline too.

### Android app

For people on Android who would rather install an app than give the browser access to their location: **[download the APK](https://github.com/DoviFeldman/Blackbeard/releases/latest/download/gps-maps.apk)** (menu ☰ → *Download Android app (APK)* shows it only on Android phones).

- It is the same website inside a small app, with most cities **built in** (they work offline, about 130 MB). The Northeast areas added later (everything there except the NJ Shore and Manhattan + Brooklyn) download from the website the first time you use them, about 10 MB each, and then stay on the phone, location straight from the phone's **GPS chip** (no Google Play Services), and a home-screen GPS widget.
- Install: open the downloaded file and allow "Install unknown apps" for your browser once. **Updates:** download it again and open it; it installs over the old one and keeps your settings.
- The link always gives the newest build: every change to the app on `main` rebuilds it, tests it on an Android emulator (including installing it over the previous version) and replaces the file in the release.
- It is signed with a fixed key that is public on purpose ([`gps-maps/android/ci/gps-maps-ci.keystore`](gps-maps/android/ci/gps-maps-ci.keystore), like Android's own debug key), so every build can update the previous one. It proves nothing about who built it; the repository owner can switch to a private key with repository secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`). An app installed before December 2026 was signed with a different key: uninstall it once, then install the new one.

---

## Route links (made by people or AI)

A link can carry a **whole route**, not just a destination. Open it and the app draws exactly that line, with the turn list, distance and time, and **Start** navigates along it. Links are made by the app's **Share** buttons, by hand, or by an AI agent that plans the route on its own computer with the same router the app uses.

| Link | What it opens |
|---|---|
| `#r=1.<data>` | an exact route line (compressed polyline + mode, title, stops) |
| `#via=lat,lon;lat,lon;...&mode=bike&title=...` | the app routes through these points in order (easy to write by hand or by an AI) |
| `#place=lat,lon&name=...` | a pin and its place card (Directions and the coordinates). Tapping the coordinates on a place card copies this link. |
| `#q=Navy Pier&region=chicago` | a search in the city's on-device data |
| `#route=lat,lon;lat,lon;quiet` | the older A→B link, still works |

Examples (each is checked against the city's road data in every CI run):

- Chicago lakefront by bike: https://dovifeldman.github.io/Blackbeard/#via=41.9128,-87.6262;41.8685,-87.6128;41.839,-87.6075&mode=bike&title=Chicago%20lakefront%20by%20bike&names=North%20Avenue%20Beach|Museum%20Campus|31st%20Street%20Beach
- Brooklyn Bridge walk: https://dovifeldman.github.io/Blackbeard/#via=40.7128,-74.006;40.7058,-73.9967;40.6996,-73.99&mode=walk&title=Brooklyn%20Bridge%20walk&names=City%20Hall|Brooklyn%20Bridge|DUMBO
- Ocean Avenue drive, Long Branch to Asbury Park: https://dovifeldman.github.io/Blackbeard/#via=40.2985,-73.983;40.27,-73.986;40.231,-73.9975;40.2235,-73.9995&mode=fastest&title=Ocean%20Avenue%3A%20Long%20Branch%20to%20Asbury%20Park
- A place: https://dovifeldman.github.io/Blackbeard/#place=40.7061,-73.9969&name=Brooklyn%20Bridge

**Following a shared route:** press Start near the line (within 40 m) and navigation joins it at the nearest point ahead. Far from it, the app offers **Go to start** or **Join nearest point**, takes you there, then continues on the shared line. If you leave the route, it guides you back to the shared line instead of making a different route.

**Sharing:** the share icon (right of Start and Hide steps on the route sheet, only shown once there is a route) copies the link of the route on the screen, stops included; opening it shows the same route with the same stops. Tapping the lat, lon on a place card copies a link to the place. The Share button in navigation (your destination), and menu ☰ → *Share my location*, use your phone's share menu (or copy the link). The app never shares anything on its own, and the whole link is in the `#` part of the address, which browsers never send to any server, so even GitHub Pages doesn't see it.

**Any AI chat:** menu ☰ → *Copy AI prompt* copies short instructions to paste into ChatGPT, Claude, Gemini or any other AI. It then knows how to answer with search, place and route links that open here. Nothing is sent anywhere by the app; you paste it yourself.

**For AI agents that run code:** [AI-ROUTES.md](AI-ROUTES.md) explains the formats, how to get the road data locally, and the command line tool [`gps-maps/tools/route-cli.js`](gps-maps/tools/route-cli.js) (search, route, alternatives, compare, check, link, GPX) for planning, testing and outputting a link. Machine-readable spec: [`gps-maps/web/route-link.schema.json`](gps-maps/web/route-link.schema.json).

---

## The 3 parts and how they differ

A map app does three different jobs. Each one works differently here, and each one has a different privacy story.

### 1. Map pictures (tiles): OpenFreeMap

- The map you see is drawn from small squares ("tiles") downloaded from **OpenFreeMap** (`tiles.openfreemap.org`), a free service built on OpenStreetMap data.
- **What they see:** your IP address and which map squares you load, so roughly which area you are looking at. Nothing else: no searches, no routes, no GPS position.
- This is fine for most people. If you want to remove even that, you can host the map tiles yourself (the optional server in `gps-maps/router/` does it with one command), and set the map source in Settings.

### 2. Search: our own search file, 100% on your device

- Most free map sites send every search to a search server. A common free one is **Photon**, run by Komoot (a hiking-app company, bought by Bending Spoons in 2025). We can't check what it logs, so we assume it logs everything with your IP address. We don't want your searches going there.
- **So we built our own search.** Once a week, GitHub Actions downloads the OpenStreetMap data of each city and turns it into one compact search file per city (addresses, streets, intersections, stores, landmarks). Your browser downloads your city's file once and **searches it on your phone**. Nobody sees what you search for.
- **No online search at all.** Earlier versions asked Photon as a backup for words missing from the file. Our own search turned out as good as Photon or better (below), so the backup is **switched off**: the app sends **zero requests to Photon or any other search server**, and the setting is gone. (The code is still in [`app.js`](gps-maps/web/app.js), off, with instructions for turning it back on: `ONLINE_FALLBACK`.) A word that isn't in the city's data gives "No results in … data. Search runs only on your device."
- **Is our search as good? Yes, overall better: 493 of 503 searches right, Photon 480.** Every build runs the same real searches through our file and through Photon (from GitHub's computers, not from your phone). Photon was even given the test location as a hint (the app never did that):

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

  Counted: the right house number on the right street with the right direction (an answer on N Lake Shore Dr for "1400 S Lake Shore Dr" is wrong), the nearest branch of a chain, and the real spot of landmarks, intersections and misspelled names. "Photon didn't answer" means Photon's free server refused or timed out (it limits how fast GitHub's computers may ask); those queries are left out of the comparison (in the run above Photon answered every query). San Francisco is the one place where Photon is one ahead, and not because data is missing: "3601 Lyon St" finds the Palace of Fine Arts, which *is* 3601 Lyon St, but the benchmark only accepts an answer that is itself an address (Photon's "3601 Lyon Avenue", 21 km away, counts), and "Twin Peaks" lands 1 km from the summit point the test expects. Full tables: in each run of the *GPS Maps Pages* workflow (job *Search benchmark*).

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
| Search a word the city file doesn't have | **Nobody** | Nothing. The app says it isn't in the city's data. There is no online search. |
| Get directions or navigate | **Nobody** | Nothing. Start, destination and route stay on your device. |
| Open or share a route/place link | **Nobody** | Nothing. The link is in the `#` part of the address, which the browser never sends. Sharing only happens when you tap Share, through your phone's share menu. |
| Save a place or your parking, look at the history | **Nobody** | Nothing. Kept only in your own browser. Remove single entries or clear the history in the menu. |
| Your GPS position | **Nobody** | Never sent. The last position is kept only in your own browser, for the fast resume. Choosing the city from your position also happens on your device. |

**Also true:**
- No accounts, no cookies used for tracking, no analytics, no ads, no Google anything (no Google Maps, Fonts, location service or Play Services).
- Settings, the chosen city, your last position, saved places, parking and history live only in your browser's storage. Clearing the site's data erases them.
- The site has a **Privacy** screen (menu → Privacy) that lists exactly the above.
- **Automated tests check these rules** on every change, for every city: every network request is recorded, and the tests fail if anything at all goes to Photon or Nominatim (opening the site, moving the map, any search, routing, navigating), if a search sends any location, or if the app downloads another city's files.

**Remaining exposures, and how to remove them:** OpenFreeMap sees your IP and rough area (self-host the tiles); GitHub sees your IP when the site loads and when it downloads a city's files (once installed, the site mostly starts from your device).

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
     "counties": ["25025", "25017"],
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
   | `counties` | Optional, US only: the 5-digit [FIPS codes](https://en.wikipedia.org/wiki/List_of_United_States_FIPS_codes_by_county) of the counties the box touches. Adds the Census house-number ranges for them. |
   | `placeWords` | City, state and town names people add at the end of an address ("…, Boston MA 02108"). Search ignores them there. |
   | `extracts` | One or more download links; the first that works and covers the box is used. Cities with the same first link share one download in the build. |
| `source` | Optional. For areas across state lines: the name of an entry in `sources`, a list of state files that the build merges first, so the roads join at the border. |
   | `overview` | Optional. The `id` of an entry in `overviews`: a main-roads file for long car trips between areas that do not touch. |
   | `apk` | Optional. `false` leaves the area out of the Android app; the app downloads it when first used. |
   | `group` | Optional. The metro name for split areas ("Los Angeles area"). |

5. **How big may the area be?** Aim for about 10 MB per city (search + directions; Chicago with suburbs is 11.9 MB): a city or a metro area is fine, a whole state is too big for phones. The build warns above 15 MB per city and stops above 30 MB. For a big metro, add several overlapping areas (a few km of overlap) with the same `"group"` name, like the Los Angeles area in `regions.json`: the app picks the area you are in, lists the neighbours first in the City menu, and names the group once in messages.
6. **Optional: test searches.** Add `gps-maps/tests/regions/boston.json` (copy [`nyc.json`](gps-maps/tests/regions/nyc.json) and change the places). It holds a few routes and searches that must work, the browser test's positions, and ~20 benchmark searches compared with Photon. Without it the build still works and does a basic route check.
7. **Turn on the website:** in your fork, **Settings → Pages → Source: GitHub Actions**.
8. **Run it:** **Actions → "GPS Maps Pages" → Run workflow** (the first time, press *I understand my workflows, go ahead and enable them*). It builds every city, tests the site, publishes it at `https://<you>.github.io/No-Account-No-App-No-Tracking-Maps/` and checks the live site. It also runs by itself every Monday with fresh map data.

**What it costs:** nothing for a public repository. GitHub Actions minutes are free for public repos, and GitHub Pages is free with soft limits of about 1 GB per site, 100 MB per file and about 100 GB of traffic per month (a city's files are a few MB, so that is thousands of people).

**Give your city back to everyone:** open a **pull request** from your fork to this repository (GitHub shows a *Contribute → Open pull request* button on your fork). The automatic tests run on it; once it is merged, your city is on the main site too.

---

## Limits

- **Search and directions only inside the listed cities.** The map works everywhere. A long trip in the Northeast can pass through places outside the areas on its main roads, but has to start and end inside one.
- **Far trips use main roads in the middle.** Between the start and destination areas only motorways and main roads are known, so "Quiet & straight" is quiet near the ends only.
- **Directions inside one area, or across two neighbouring areas.** A trip into the next area downloads that area's directions file (a few MB) when you ask for the route. A trip through three areas (for example Long Beach to Burbank via LA Central, when start and end are in two areas that don't touch) gets a message; split it at a point in the middle area, or use the optional server.
- **Long trips between cities outside the Northeast** need the optional server (`gps-maps/router/`).
- **Addresses come from OpenStreetMap, and from the US Census where OpenStreetMap has no number.** The Census publishes the first and last house number of every block; the app places the number between them and marks it "Address (approximate)": the right block and side of the street, but it can be some houses off. OpenStreetMap is very complete in Chicago, New York, Miami, Phoenix, Orange County, Portland, Seattle and San Francisco, but thinner elsewhere: parts of Los Angeles (the Valley, Hollywood), Tucson, Broward County and the NJ Shore have many houses without a number there, so more of their results are approximate. A number in neither source shows the street and says the number is missing.
- **No tracking with the screen off.** No website can do this on Android or iPhone. It resumes the moment the screen comes back on, and the screen stays on while navigating.
- **No live traffic** and no turn-restriction signs.
- **First GPS fix outdoors** can take 30 seconds to 2 minutes without Google's assisted location. After that it's fast.

## What's in this repo

| Path | What it is |
|---|---|
| `gps-maps/web/` | The website (PWA): map, on-device search (`search-worker.js`), on-device router (`router-worker.js`), city list (`regions.json`), service worker, manifest. |
| `gps-maps/graph/` | `build_graph.py` (road file) and `build_search.py` (search file), `tiger.py` (US Census house-number ranges), `region_tool.py` (downloads and cuts each city's OpenStreetMap data). They run in GitHub Actions. |
| `gps-maps/tests/` | Browser tests (`e2e.js`, per city, with the network-request privacy checks), the search comparison with Photon run in CI (`search-benchmark.js`) and each city's test data (`regions/`). |
| `gps-maps/android/` | Optional Android app ([download](https://github.com/DoviFeldman/Blackbeard/releases/latest/download/gps-maps.apk)): the same website with most cities built in (works offline), GPS chip only (no Google Play Services), and a home-screen GPS widget. |
| `gps-maps/router/` | Optional self-hosted server: GraphHopper with a quiet-roads profile, plus nginx for the site and offline maps. |
| `gps-maps/README.md` | Technical details. |
| `gps-maps/PROJECT-LOG.md` | The story: what we started with, what testing found, and what was changed. |
| `.github/workflows/gps-maps*.yml` | Build (per city), test (per city and device) and deploy for the website, and the Android app. |

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- Map tiles: [OpenFreeMap](https://openfreemap.org).
- Map engine: [MapLibre GL JS](https://maplibre.org).
- OpenStreetMap downloads: [BBBike](https://extract.bbbike.org) and [Geofabrik](https://www.geofabrik.de).
- Search comparison in CI: [Photon](https://photon.komoot.io) by Komoot (the app itself does not use it).
