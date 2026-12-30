# Making routes as links (a guide for AI agents and people)

GPS Maps opens links that carry a **specific route** — not just a destination. Anyone (a person,
a script, an AI agent) can plan a route on their own computer, check it, and hand over a link.
Opening the link draws exactly that line with its turn list, distance and time, and **Start**
navigates along it.

Nothing is sent anywhere: every link lives in the URL `#fragment`, which browsers never send to
a server, and the app routes, snaps and describes on the device.

* App: <https://dovifeldman.github.io/Blackbeard/> (once GitHub Pages is enabled on the repository)
* Code: [`gps-maps/web/route-link.js`](gps-maps/web/route-link.js) (encode/decode, shared by the app and the CLI)
* Schema of the route payload: [`gps-maps/web/route-link.schema.json`](gps-maps/web/route-link.schema.json)
* Command line tool: [`gps-maps/tools/route-cli.js`](gps-maps/tools/route-cli.js) (Node 18+, no packages to install)
* Covered cities and areas: `chicago`, `nj-shore`, `nyc`, `staten-island`, `nj-south`, `nj-camden`, `nj-central`, `nj-north`, `nj-bergen`, `nj-northwest`, `queens-nassau`, `westchester`, `hudson-valley`, `ct-southwest`, `ct-newhaven`, `ct-hartford`, `ct-east`, `philadelphia`, `philly-west`, `philly-north`, `delaware`, `md-northeast`, `baltimore`, `annapolis`, `lehigh`, `wilkes-barre`, `miami`, `fort-lauderdale`, `tucson`, `phoenix`, `phoenix-east`, `la-central`, `la-north`, `orange-county`, `san-francisco`, `portland`, `seattle` (boxes in [`gps-maps/web/regions.json`](gps-maps/web/regions.json)). Neighbouring areas of a metro overlap by a few km. A route may use one area, or **two neighbouring areas** (the tool, like the app, picks the area that holds all points, the one they are deepest inside; when no single area holds them, the two overlapping areas that do, and joins their road graphs: Kendall to Boca Raton is `miami+fort-lauderdale`). Give `--region` to choose (`--region miami+fort-lauderdale` for two). Two areas that don't overlap work for **cars** when both have the same `"overview"` in `regions.json` (all Northeast areas, Connecticut to Annapolis): the tool and the app add `northeast-roads`, the main roads between them (`--region nj-shore+baltimore+northeast-roads`, or let it choose). Other far pairs, and bike or walk that far, are refused with a message.
  The app only routes inside a covered city; a route link outside one is still drawn, without turns.

---

## 1. Link formats

All forms go after `#` on the app URL. Coordinates are always `lat,lon` (WGS84, decimal degrees).
Text values are URL-encoded (`encodeURIComponent`; `+` is read as a space).

### 1a. Route link — `#r=<version>.<payload>` (an exact line)

```
#r=1.<base64url(deflate-raw(JSON))>     compressed (normal)
#r=0.<base64url(JSON)>                  not compressed (for tools without deflate)
```

base64url = RFC 4648 §5 alphabet (`-`, `_`), no `=` padding. deflate-raw = RFC 1951 without the
zlib header (Node `zlib.deflateRawSync`, browser `CompressionStream("deflate-raw")`, Python
`zlib.compressobj(wbits=-15)`). The JSON:

| key | type | meaning |
|-----|------|---------|
| `p` | string, required | the line, as a [Google encoded polyline](https://developers.google.com/maps/documentation/utilities/polylinealgorithm) (latitude first), start to end in travel order |
| `q` | 5 or 6 | polyline precision, default 5 (≈1 m) |
| `m` | `quiet` \| `fastest` \| `bike` \| `walk` | mode, default `quiet` (car avoiding big roads); `fastest` is car |
| `g` | string | region id (`chicago`, `nyc`, `la-central`, ... see `regions.json`); optional, found from the coordinates otherwise |
| `t` | string ≤120 | title shown on the route sheet |
| `d` | string ≤600 | description |
| `w` | `[[lat,lon,"name"], ...]` ≤25 | waypoints, first = start, last = end. A **named** waypoint between them is a **stop**: shown as a numbered marker and a stop row in the directions panel, "Arrive at <name> (stop k)" in the turn list, and navigation announces arriving there and continues. An unnamed one only shapes the line ("Pass stop k") |

The app draws `p` exactly (it is never recomputed), then snaps it to its road graph to derive the
turn list, distance and time. Limits: ≤20000 points, ≤200000 characters; links over ~4000
characters still work but some chat apps cut them, so simplify (the CLI does Douglas–Peucker at
1 m by default, and picks the shorter of `0.` and `1.`). A 30 km curvy route is about 700
characters.

Minimal example payload: `{"m":"bike","p":"_byiF~nyuOzsGwrA","t":"demo"}` →
`#r=0.eyJtIjoiYmlrZSIsInAiOiJfYnl-RnZueXVPenNHd3JBIiwidCI6ImRlbW8ifQ`

### 1b. Via link — `#via=` (the app routes through your points)

```
#via=lat,lon;lat,lon;lat,lon&mode=quiet&title=...&desc=...&names=A|B|C
```

The app runs its own router from point to point **in order** and joins the legs. This is the
easiest way for an AI to force a particular route without encoding geometry: choose via points
on the streets you want (put one in the middle of each road you need, and one just past each
place where the router would otherwise turn off). 2–25 points. `names` (optional, `|`-separated,
one per point) labels the stops: the middle points are stops ("Arrive at <name> (stop k)" in the turn
list; navigation announces each and continues). The result depends on the app's graph, so always `check` it.

### Stops (more destinations)

A route with stops is a route through several points in order. In the app: the **+** under the swap
arrows in directions (the destination becomes a stop), drag the ≡ handle to reorder, × to remove;
The route sheet's share icon copies a `#r=` link whose `w` holds the start, each stop (named) and the end. To make
one yourself: `route-cli.js link --points "A;S1;S2;B" --names "Start|Bakery|Library|Home"` (a `#r=`
link with the stops in `w`), or the same with `--form via` (a `#via=` link with `names`). Both forms
open with the stops in the directions panel, on the map and in the turn list.

### Trips into the next area

Links may run from one area into its neighbour (for example Miami → Fort Lauderdale, LA Central →
LA Valley, Phoenix → Phoenix East). The app downloads the second area's road graph when the trip
needs it and joins it to the first, so the turn list and navigation cover the whole line.
`check` does the same (`info.areas` lists the two areas).

In the Northeast a car link may also run between areas that do not touch (Deal → Baltimore). The data needed
is the graph of each end (and stop, up to four areas) and `northeast-roads-graph.gmg`; put them all in `--data`.
Between the areas only motorways and main roads (primary and up) exist, so keep any `via` point there on such a road
or choose a point inside an area.

### 1c. Place link — `#place=lat,lon&name=...` and search link — `#q=...`

```
#place=40.7061,-73.9969&name=Brooklyn%20Bridge      pin + place card (Directions, Share)
#q=Navy%20Pier&region=chicago                       first result of the on-device search
```

### 1d. Older A→B link (still works)

```
#route=fromLat,fromLon;toLat,toLon;mode            routed by the app (mode quiet|fastest|bike|walk)
```

### Errors

A damaged, cut-off or foreign link never breaks the app: it shows a short message ("This link is
damaged…", "…cut off…", "…too many points…") and keeps the normal map.

---

## 2. Getting the data locally

The CLI reads the same files the app uses: `<city>-graph.gmg` (road graph) and
`<city>-search.gms` (search), by default from `gps-maps/web/data/`.

**Download them from the site** (fastest):

```sh
mkdir -p gps-maps/web/data && cd gps-maps/web/data
for c in chicago nyc nj-shore; do
  curl -fLO https://dovifeldman.github.io/Blackbeard/data/$c-graph.gmg
  curl -fLO https://dovifeldman.github.io/Blackbeard/data/$c-search.gms
done
```

**Or from a CI run** (works even when Pages is off): the "GPS Maps Pages" workflow uploads an
artifact `region-<city>` with both files: `gh run download <run-id> -n region-chicago -D gps-maps/web/data`.

**Or build them** from OpenStreetMap (Python 3 + `pip install osmium`, `osmium-tool` for the cut):

```sh
cd gps-maps
python3 graph/region_tool.py fetch chicago chicago.osm.pbf
python3 graph/build_graph.py  chicago.osm.pbf web/data/chicago-graph.gmg  --region chicago
python3 graph/build_search.py chicago.osm.pbf web/data/chicago-search.gms --region chicago
```

Check: `node gps-maps/tools/route-cli.js regions` lists each city and whether its files are present.

---

## 3. The command line tool

```
node gps-maps/tools/route-cli.js <command> [args] [options]
```

Points (`P`) are `lat,lon` or `@words` (first hit of the city's search, e.g. `"@Navy Pier"`);
lists use `;`. Options: `--mode quiet|fastest|bike|walk`, `--region ID` (otherwise found from the
points; two neighbouring areas as `ID+ID`, whose road graphs are then joined, and `@words` is
searched in each), `--data DIR` (holds both areas' files for a trip into the next area), `--base URL`,
`--json`, `--verbose` (prints the join). Exit codes: 0 ok, 1 check failed / no route,
2 bad arguments or missing data.

| command | what it does |
|---------|--------------|
| `regions` | cities, boxes, data present? |
| `search <words> [--near P] [--limit N] --region ID` | on-device search |
| `route --from P --to P [--via "P;P"] [--steps]` | route with the app's router; prints distance, time, turns, road classes, % quiet streets |
| `route --points "P;P;P"` | route through the points in order, the middle ones as stops ("Arrive at … (stop k)"; what a `#via=` link and the app's stops do) |
| `alternatives --from P --to P [--modes ...] [--spread 0.15,0.3] [--prefer quiet\|fast\|short\|turns] [--top N] [--links]` | candidates: every mode, plus detours through via points left/right of the straight line; scored and ranked |
| `compare <link\|spec> ...` | score several links or specs (`"bike:41.91,-87.63;41.87,-87.61"`) side by side |
| `check <link>` | validate: decodes, inside a city, on roads (no gaps ≥60 m, ≥90 % matched), no wrong way on one-ways in car/bike modes, no roads the mode may not use |
| `link --from P --to P \| --points "..." [--form route\|via] [--title] [--desc] [--names "A\|B"] [--simplify M] [--precision 5\|6]` | make the shareable URL |
| `link --gpx FILE` | turn a GPX track into a route link |
| `gpx <link> [--out FILE]` | export as GPX |
| `decode <link>` | print the link's content as JSON |

The CLI uses exactly the app's code (`router-worker.js` and `route-link.js` are loaded as
modules), so a route that is good here is drawn and described the same way in the app.

---

## 4. Workflow: find → plan → choose → iterate → test → link

1. **Understand the ask.** Mode (car → `quiet` or `fastest`, bike, walk), must-see places, roads
   to use or avoid, length/time budget, loop or A→B.
2. **Find the places.** `search "Navy Pier" --region chicago` (or use known coordinates).
3. **Generate candidates.**
   `alternatives --from @A --to @B --modes bike,quiet --top 6` prints a table: distance, time,
   turns, `% quiet`, main road classes and roads.
4. **Score** against the ask (`--prefer quiet|fast|short|turns`, or read the columns). Prefer
   fewer turns and more quiet streets for scenic routes; check the named roads are the ones wanted.
5. **Tweak via points.** To force a road, put a via point on it (`route --points "A;X;B" --steps`);
   to avoid one, put a via point on a parallel street. Re-run `compare` on the variants.
   `--steps` shows the turn list the app will show.
6. **Validate.** `check '<link>'` must exit 0. Fix any "off the road network", "wrong way" or
   "may not use" error (move or add via points) — never hand out a link that fails `check`.
7. **Output the link.** `link --points "A;X;B" --mode bike --title "..." --desc "..." --names "A|X|B"`.
   Use the default `--form route` (exact line, stable even if the map data changes) unless the
   person wants the app to re-route (`--form via`, shorter and editable by hand). Give the link,
   with distance/time and a one-line description.

```sh
CLI="node gps-maps/tools/route-cli.js"
$CLI search "North Avenue Beach" --region chicago --limit 3
$CLI alternatives --from 41.9128,-87.6262 --to 41.8390,-87.6075 --modes bike --top 5
$CLI route --points "41.9128,-87.6262;41.8685,-87.6128;41.8390,-87.6075" --mode bike --steps
$CLI link  --points "41.9128,-87.6262;41.8685,-87.6128;41.8390,-87.6075" --mode bike \
     --title "Chicago lakefront by bike" --names "North Avenue Beach|Museum Campus|31st Street Beach" > link.txt
$CLI check "$(cat link.txt)" && $CLI gpx "$(cat link.txt)" --out lakefront.gpx
```

### What the app does with a route link

* Draws the shared line, the stops, the title/description, the turn list, distance and time.
* **Start** near the line (within 40 m): navigation joins at the nearest point ahead and follows
  the shared line.
* **Start** far from it: offers **Go to start** (route to the first point, then the shared line)
  and **Join nearest point** (route to the closest point of the line, then the rest of it).
* Off the route while navigating: re-routes back **to the shared line** (not a new A→B route).
* Share buttons (place card, route sheet, navigation, "Share my location" in the menu) make these
  same links; the app never shares anything by itself.

---

## 5. Example prompts

For an AI chat that can't run code, the app's menu has **Copy AI prompt**: a short version of section 1
to paste before the request (`buildAiPrompt` in `web/route-link.js`).

* "Make me a quiet, scenic bike ride along the Chicago lakefront from North Avenue Beach to
  31st Street Beach, give me a link."
* "A walking route from NYC City Hall over the Brooklyn Bridge to DUMBO, as a GPS Maps link."
* "Drive along Ocean Avenue from Long Branch to Asbury Park, staying on the ocean road the whole
  way; check it has no wrong-way one-ways and output the link."
* "Three candidate car routes from Midtown to the Village that avoid avenues; compare them and
  give me the one with the fewest turns."
* "Turn this GPX file into a link and tell me if any part is off the road network."

---

## 6. Example links (checked in CI)

These are checked by `route-cli check` against each city's graph in every CI run
(`gps-maps/tests/route-cli-test.js`), and opened in a browser by the end-to-end tests.

**Chicago — lakefront by bike** (North Avenue Beach → Museum Campus → 31st Street Beach, Lakefront Trail):

https://dovifeldman.github.io/Blackbeard/#via=41.9128,-87.6262;41.8685,-87.6128;41.839,-87.6075&mode=bike&title=Chicago%20lakefront%20by%20bike&names=North%20Avenue%20Beach|Museum%20Campus|31st%20Street%20Beach

**NYC — Brooklyn Bridge walk** (City Hall → Brooklyn Bridge → DUMBO):

https://dovifeldman.github.io/Blackbeard/#via=40.7128,-74.006;40.7058,-73.9967;40.6996,-73.99&mode=walk&title=Brooklyn%20Bridge%20walk&names=City%20Hall|Brooklyn%20Bridge|DUMBO

**NJ shore — Ocean Avenue drive** (Long Branch → Asbury Park):

https://dovifeldman.github.io/Blackbeard/#via=40.2985,-73.983;40.27,-73.986;40.231,-73.9975;40.2235,-73.9995&mode=fastest&title=Ocean%20Avenue%3A%20Long%20Branch%20to%20Asbury%20Park

**Place link:** https://dovifeldman.github.io/Blackbeard/#place=40.7061,-73.9969&name=Brooklyn%20Bridge

### The same routes as exact-line links (`#r=`)

Made with `route-cli link` from the via points above (printed by the `route-links` job of the
"GPS Maps Pages" workflow, job summary "Example route links"):

* Chicago lakefront by bike, 9.5 km, 1 turn, 99 % quiet streets:
  https://dovifeldman.github.io/Blackbeard/#r=1.ZZJRc6JIFEb_Slc_s6lNZieT8YXvdoMiakTjuBo7riAgKAECLYnMxN--5aR2q6bm9da5p86tut_5M-_wID1E3OA73uHbJN36u4IbvOQdXgSnc7cpTsdxjReccIDsK_Vt_YLZeDYIqB-TfcYkgxOQuYEd48GVjhljqhFAqe6jCAkt2YH1ENvPyJyazm4hK_sdG4wSfJuNlVpleMceO1psaeEL5zuUOvW6y2mBDWqEeMrud_1zL7XL0atztl-sxSCjGvHF0G_JnllKzRzkhDfIeS8gymmipRmgm1OAeTezbE2TED68_huNS6waccn3zJwGe1CDZUtmIN0Y09lsj4CUOmPawt2QSCBiKUIMW8wrzJRaPGaiJKXuczgtWW1Cr5cWjR1ivGKawo3QLWA-y1WE0WpUw05hFtKp4SznKear2USpkSc3oBjO2tN4g2uG6J-FPRWe23ViaLKcuVuiG8NeOK7jWUpZJTmJVGpqagwaOEqZnt3AR0MY2gmWrnTNDO4ef3v2EHu4GwxygY0YhDAXVgszoMlatnDOtF6IPaiULyhRoMI_8MbrFJoiOfexwRZhfysaihBIn96sdxHTFjnGIfUyIfbkhtYPlBBz2WLZ2DuaY2rFokWAYSV6iXAT6k1tjVX1M7HXYNAiQigKtPBRyRM2mITSF5qO2NMWP3BACHoccoNr3uHy4x1Z5h-iuCpyzYITu7xrh90XlU4YNVF-jJiI_G3CdME-XdeaPegqivTHkBs85B0-OaaRNli9jfJ0y6o0jFiRM51EbPi_elb5acZKv9Zs7B9-sRjs3m9OzEujymC9ys818_zqwPw8_CkZHevo-Myk_1we6ytu8FfeWa3-ur76en1zZ_xx9-Xq9ub2xuC_R_Mn48Ld3d59_uAuC_wX33_Ip68fxJ9fPhv890Ofnt7_BQ
* Brooklyn Bridge walk, 3.0 km, about 36 min:
  https://dovifeldman.github.io/Blackbeard/#r=1.bc5bU4JAGAbgv7LzXW8MlWFw48eugEfEQ1kwigsoOSAkHkgb_e1Nh2mq6f55D6-wAg1KkSZAIQYNskMIFJ5Bg7zMSjOKd0G3aZl9DHGPa2ZyFwdDs9bgMx7WXR87w3NL2Gf9xBbNXfteIOuPvI5e2LvBUd-x-nDwaBsvPTGKMEe7G7CYB8yvuwKnXoTDBytAY-FMHb3WMmvGzLJ0y9VTXTCDty3La5dGb-zjWuch2gKNOxbiqDvykbd8tB-BwhY0GIs0ISIs8s2GbJ_mhBV5nqSHjLBiGcVzoBCBBmaRrwhfbg-kIdKUOKJISL6fF_9FyDYnXEQrkREnFUdBltk3kYBCCZrnVWSpenl1Sy-qFUmWFQq_y2FCP4h8806uJVVVqhT-fvtEiqoqX4jCz2GYTE5v
* Ocean Avenue drive, Long Branch to Asbury Park, 8.8 km, about 18 min:
  https://dovifeldman.github.io/Blackbeard/#r=1.TY9dU9pAFIb_ys65XplWpJjceDZZmIxAcKjFjoaYhGxYY7qb2WxSpMhvd7DoeP28n__gD7hQpI0VjQUKG3BBlWeN1EYAhRpc2Gxf7dhs62zmRVERRZ3fjaOoYzooJ7lXXldsG1jMJwWLR1EUFF6JJQbGXyaMd49ouAoyPNS4m-38Gg8z5RcYFl7OLC6T-d7P90wmWONCLmqe_ay54hUaL9xPd16IB_bMwlF4ldx2nK8xbPBesMUj_v4l8a7wU4yZwSAeL6_vb-J4KXF63IBo0cy3PJkof88TZvBlDBQsuDBfi1QR1gnVCpKbp064ZKrVhngmVWtJrCasyVrzQm5S8wwUcnCBVUeFlYLod7uVRrcbSUZVJoxWlHCRVpSwqhJKtqaxJFU5meq1JMxkujXHWF-rTij7pBUJ0qrqAYW_4D48XHzrnTuXA3o27Pecyz6FL3NgRd_58ER_UDh1fpD-9__IGQ6Ozs_GD37ePyU7zoDC12ur1esb
