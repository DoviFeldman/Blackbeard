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
* Covered cities: `chicago`, `nyc`, `nj-shore` (boxes in [`gps-maps/web/regions.json`](gps-maps/web/regions.json)).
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
| `g` | string | region id (`chicago`, `nyc`, `nj-shore`); optional, found from the coordinates otherwise |
| `t` | string ≤120 | title shown on the route sheet |
| `d` | string ≤600 | description |
| `w` | `[[lat,lon,"name"], ...]` ≤25 | named stops; shown on the map and as "Pass <name>" in the turn list |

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
one per point) labels the stops. The result depends on the app's graph, so always `check` it.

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
points), `--data DIR`, `--base URL`, `--json`. Exit codes: 0 ok, 1 check failed / no route,
2 bad arguments or missing data.

| command | what it does |
|---------|--------------|
| `regions` | cities, boxes, data present? |
| `search <words> [--near P] [--limit N] --region ID` | on-device search |
| `route --from P --to P [--via "P;P"] [--steps]` | route with the app's router; prints distance, time, turns, road classes, % quiet streets |
| `route --points "P;P;P"` | route through the points in order (what a `#via=` link does) |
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

https://dovifeldman.github.io/Blackbeard/#via=40.2985,-73.983;40.27,-73.986;40.2458,-73.9915;40.231,-73.9975;40.2235,-73.9995&mode=fastest&title=Ocean%20Avenue%3A%20Long%20Branch%20to%20Asbury%20Park

**Place link:** https://dovifeldman.github.io/Blackbeard/#place=40.7061,-73.9969&name=Brooklyn%20Bridge

### The same routes as exact-line links (`#r=`)

Made with `route-cli link` from the via points above (printed by the `route-links` job of the
"GPS Maps Pages" workflow, job summary "Example route links"):

* Chicago lakefront by bike, 9.5 km, 1 turn, 99 % quiet streets:
  https://dovifeldman.github.io/Blackbeard/#r=1.ZZJRc6JYEEb_yq37zKY2mZ1Mxhe-voAiakTDuBpvXEFAUAQCVxKZ0d--5aR2q6bmtev0qdNV_Z0feIcH6T7iGt_yDt8k6cbfFlzjJe_wIjhduk1xOo5rvOKEPYy-lN9Wr_DG3iCgfkzWBZMMdkD6GlaMJ8ew9RhThQBSdp9FSGjJCsyn2Dogs2u6OIVRWWesMUrwzRtLucxwxg5bmm9o7gv7O6Q89bqLaYE1aoR4yR63_UsvtcrRm32xXs35IKMa8dXQb8nyTCk9GznhHcasFxDlNFGGHqCbU4BZNzMtRZMQPtz-O41LLBtxzXf1nAY7UINFS3pgODGmnrdDQFJeMG3hrEkkELEhQgxbzCp4Us6fM1GSlI857JbMNqG3a4vCFjHeME3hROgW0A_GMsJoOaphpdALw65hL2YpZktvIuXINdagGPbKVXiHo4foX4Q1Fa7TtWMoMu2ZU6Ibw5rbju2aUpol2Ykh5VRXGDSwpdRdq4GPhjC0Eiwcw9EzODv87VpD7OCsMcgF1mIQQp-bLfSAJiujhX2h1VzsQKXxihIFKvwDd7xKUdJZPKdYY4OwvxENRQgMn97Ns4hpgxzjkHqZEDtyQvMHSoiZ0WLRWFuaYWrGokWAYSV6iXAS6k0thWX1M7HXYNAiQigKtPBRGSesMQkNXyg6Ykcb_MAeIeh5yDWueIcbH-_IMn8fxVWRKxac2PVdO-yxqFTCqInyY8RE5G8Spgr26bZW7ElVUaQ-hlzjIe_wyTGNlMbqTZSnG1alYcSKnKkkYsP_1V7lpxkr_Vqxsb__xaKxR785MTeNKo31Kj9XzPWrPfPz8KdkdKyj44EZ_qE81jdc42-8s1z-dXvz9fbuQfvj4cvN_d39ncZ_j-Yv2pV7uH_4_MFdF_gvvv-QT18_iD-_fNb474e-vJz_BQ
* Brooklyn Bridge walk, 3.0 km, about 36 min:
  https://dovifeldman.github.io/Blackbeard/#r=1.bc5dT4JQHAbwr3L2XJ8YlWFw019A1CnJcs1NgXkCNOLAMSSZWd-99bJWrfvf83JECQutkAU4NrBQHRJwbGHh2Fatt9o83fnDW0poT4-25yzoZrZMqCBFNJAUr8iNR2E4ly-Uyd52VE7WtnDjjBbzMJytyU-p_-C4DXlyFGzJ7ctB3uvPxsW1IH8yvppO_R44GliYC1kwkdRqt2PNfcbsWqlCHipm13m6ycCRwoJXq5I5eXNgQyElC0RdMLXP6v8irFHMEWkpKhZI8SxYXn0TDRwtrOWyo2vd07NLftLtaLpucPwuR8Q_iH7xTs410zS6HH-_fSLDNI0vxPFzGFH0-gY
* Ocean Avenue drive, Long Branch to Asbury Park, 9.3 km, about 18 min:
  https://dovifeldman.github.io/Blackbeard/#r=1.TY_RUqNAEEV_Zaqfx9RqxARetgdICk1CdGuNW0oQCEMQ2ZnUMGDMkny7hSZbPp_b957-B3_BgiyuNK80UFiDBaI4q3KpOFDYgAXr7V6P1XaTzOwgyIKgcZpxEDRMesUktYubkm09jekkY-EoCLzMLrBATzmLiLnNMypXeAkeNrib7ZwNHmbCydDP7JRpXETz1mlbpiJsWXy3Z9FdakcYpVhcC7dEZfvtdGf7eGCvzB_5P6Pfjeuu0K_wkbNfz_jnPseHzIkxZAq9cLy4ebwNw0WO084EUaOab91oIpzWjZjC9zFQ0GDBfMVjQVjDRc1Jql4abpGpFGtiq1iscqIlYVVSq3dyG6tXoJCCBazsEjrnRH6e61zJep2TUZlwJQUlLo9LSlhZcpHXqtIkFimZylVOmEpkrbpaR4qGC_0iBfHisuwBhTewnp4uf_QuzKFBzwb9njnsU_imA0v6yQdHekXhuHkil8bwi5nnBoXO40T650cwMLrO_y4nftE_bpqmQeH708vl_gM
