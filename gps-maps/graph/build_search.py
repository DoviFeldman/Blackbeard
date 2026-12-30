#!/usr/bin/env python3
"""Build the local search index used by web/search-worker.js (search in the browser,
nothing sent to a geocoder for addresses or known places).

    python3 build_search.py INPUT.osm.pbf OUTPUT.gms [--region ID] [--bbox W,S,E,N] [--tiger DIR]

--region takes the bbox, polygon and place words (city/state names that are ignored at the
end of a query, "..., Brooklyn NY 11201") of that entry in web/regions.json.

Output: gzip-compressed JSON (named .gms, not .gz, because the Android build would
silently gunzip a .gz asset):

    {"v": 1, "region": id, "bbox": [W, S, E, N], "drop": [place word, ...],
     "cats": [label, ...], "pc": [postcode, ...],
     "streets": [[name, samples, numbers, dlat, dlon, postcodes(, ranges)], ...],
     "pois": [[name, cat, lon, lat, brand, addr], ...],
     "x": [street a, street b, lon, lat, ...]}   (intersections of two named streets)

Coordinates are integers in 1e-5 degrees (~1 m). Per street: `samples` = flattened
delta-encoded [lon, lat] points about every 300 m along the street (for "nearest part of
this street"), `numbers` = comma-joined house numbers sorted numerically with `dlat` /
`dlon` their delta-encoded positions and `postcodes` indices into "pc".
`ranges` (--tiger, US only) = house-number ranges per block from the US Census, see tiger.py
encode(); a street known only to the Census has ranges but no samples.
POIs: shops, amenities, parks, stations, landmarks, named buildings and neighbourhoods
with a category label index, the brand (1 when it equals the name), and a short
address ("233 S Wacker Dr") when tagged.
"""
import argparse
import gzip
import json
import math
import re
import sys

import osmium

import tiger
from region_tool import area_args, area_from_args

STREET_HW = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
             "living_street", "pedestrian", "service", "road", "busway",
             # named paths: "Hudson River Greenway", "Asbury Park Boardwalk", "Lakefront Trail"
             "footway", "path", "cycleway",
             "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}

LABELS = {
    "fast_food": "Fast food", "cafe": "Café", "restaurant": "Restaurant", "bar": "Bar", "pub": "Pub",
    "pharmacy": "Pharmacy", "chemist": "Pharmacy", "supermarket": "Supermarket", "convenience": "Convenience store",
    "department_store": "Department store", "bank": "Bank", "atm": "ATM", "fuel": "Gas station",
    "hospital": "Hospital", "clinic": "Clinic", "doctors": "Doctor", "dentist": "Dentist",
    "school": "School", "university": "University", "college": "College", "kindergarten": "Kindergarten",
    "library": "Library", "post_office": "Post office", "police": "Police", "fire_station": "Fire station",
    "place_of_worship": "Place of worship", "cinema": "Cinema", "theatre": "Theater", "arts_centre": "Arts center",
    "townhall": "City hall", "courthouse": "Courthouse", "community_centre": "Community center",
    "marketplace": "Market", "ice_cream": "Ice cream", "parking": "Parking", "bicycle_rental": "Bike share",
    "park": "Park", "garden": "Garden", "stadium": "Stadium", "sports_centre": "Sports center",
    "fitness_centre": "Gym", "playground": "Playground", "pitch": "Sports field", "beach_resort": "Beach",
    "nature_reserve": "Nature reserve", "golf_course": "Golf course", "marina": "Marina", "swimming_pool": "Pool",
    "attraction": "Attraction", "museum": "Museum", "hotel": "Hotel", "motel": "Motel", "hostel": "Hostel",
    "viewpoint": "Viewpoint", "zoo": "Zoo", "aquarium": "Aquarium", "gallery": "Gallery", "artwork": "Artwork",
    "station": "Station", "halt": "Station", "subway_entrance": "Subway entrance", "tram_stop": "Tram stop",
    "aerodrome": "Airport", "terminal": "Airport terminal", "neighbourhood": "Neighborhood", "suburb": "Neighborhood",
    "quarter": "Neighborhood", "city": "City", "town": "Town", "village": "Village", "beach": "Beach",
    "memorial": "Memorial", "monument": "Monument", "building": "Building", "clothes": "Clothing store",
    "hardware": "Hardware store", "doityourself": "Home improvement", "electronics": "Electronics store",
    "bakery": "Bakery", "books": "Bookstore", "mall": "Shopping mall", "car_repair": "Car repair",
    "hairdresser": "Hair salon", "laundry": "Laundry", "dry_cleaning": "Dry cleaner", "alcohol": "Liquor store",
    "variety_store": "Variety store", "mobile_phone": "Phone store", "optician": "Optician",
    "veterinary": "Veterinarian", "pet": "Pet store", "florist": "Florist", "furniture": "Furniture store",
    "beauty": "Beauty salon", "deli": "Deli", "butcher": "Butcher", "greengrocer": "Greengrocer",
    "car_rental": "Car rental", "charging_station": "EV charging", "nightclub": "Nightclub", "food_court": "Food court",
}
PLACE_KEYS = ("amenity", "shop", "leisure", "tourism", "railway", "public_transport", "aeroway", "historic",
              "office", "craft", "healthcare", "place", "natural", "man_made", "building", "landuse")
MAN_MADE = {"bridge": "Bridge", "pier": "Pier", "lighthouse": "Lighthouse", "tower": "Tower", "obelisk": "Monument"}
# "NJ 35", "US 9", "CR 16" -> also searchable as "Route 35" (the worker treats Route/Rte/Highway/NJ 35 alike)
REF_RE = re.compile(r"^(?:US|CR|SR|[A-Z]{2})[ -]?(\d{1,3}[A-Z]?)$")
SKIP = {"amenity": {"bench", "waste_basket", "parking_space", "parking_entrance", "vending_machine", "toilets",
                    "bicycle_parking", "recycling", "drinking_water", "shelter", "post_box", "telephone",
                    "loading_dock", "grit_bin", "clock", "waste_disposal"},
        "railway": {"rail", "abandoned", "disused", "platform", "level_crossing", "crossing", "switch",
                    "signal", "buffer_stop", "subway", "light_rail", "tram", "construction", "razed",
                    "narrow_gauge", "preserved", "turntable", "railway_crossing", "milestone", "stop"},
        "public_transport": {"platform", "stop_position", "stop_area"},
        "natural": {"tree", "tree_row", "scrub", "wood", "grassland", "wetland", "water", "coastline", "cliff"},
        "place": {"house", "plot", "locality", "square", "island", "islet", "farm", "isolated_dwelling"},
        "historic": {"yes"}, "aeroway": {"runway", "taxiway", "apron", "gate", "holding_position", "windsock",
                                         "parking_position", "navigationaid"}}

ABBR = [("North", "N"), ("South", "S"), ("East", "E"), ("West", "W"), ("Street", "St"), ("Avenue", "Ave"),
        ("Drive", "Dr"), ("Boulevard", "Blvd"), ("Road", "Rd"), ("Place", "Pl"), ("Court", "Ct"),
        ("Parkway", "Pkwy"), ("Lane", "Ln"), ("Terrace", "Ter"), ("Highway", "Hwy"), ("Expressway", "Expy")]


DIRS = {"North": "N", "South": "S", "East": "E", "West": "W"}
TYPES = {a: b for a, b in ABBR if a not in DIRS}


def short_street(s):
    """"West North Avenue" -> "W North Ave" (direction first, street type last only)."""
    w = s.split()
    if len(w) >= 3 and w[0] in DIRS:
        w[0] = DIRS[w[0]]
    if len(w) >= 2 and w[-1] in TYPES:
        w[-1] = TYPES[w[-1]]
    return " ".join(w)


def hn_key(h):
    m = re.match(r"\s*(\d+)", h)
    return (int(m.group(1)) if m else 10 ** 9, h)


def label_for(tags):
    for k in PLACE_KEYS:
        v = tags.get(k)
        if not v or v in SKIP.get(k, ()):
            continue
        if k == "man_made":
            if v in MAN_MADE:
                return MAN_MADE[v]
            continue
        if k == "landuse":     # outlets and shopping centers are often mapped only as this
            if v == "retail" and not tags.get("building"):
                return "Shopping center"
            continue
        if k == "building":
            return "Building"
        if k == "public_transport" and v == "station":
            return "Station"
        if k == "office":
            return "Office"
        if k == "craft":
            return v.replace("_", " ").capitalize()
        if k == "historic":
            return LABELS.get(v, "Historic site")
        return LABELS.get(v, v.replace("_", " ").replace(";", ", ").capitalize())
    return None


class Collector(osmium.SimpleHandler):
    def __init__(self, bbox, area):
        super().__init__()
        self.w, self.s, self.e, self.n = bbox
        self.clip = area
        self.streets = {}   # name -> {"pts": set of 300 m cells, "addr": {hn: (lat, lon, pc)}}
        self.pois = []
        self.cats = {}
        self.pcs = {}
        self.pc_city = {}       # postcode index -> {addr:city: count}
        self.towns = {}         # name -> [(rank, lon, lat), ...]
        self.seen_poi = set()
        self.node_street = {}   # node id -> street name, or a tuple of names where streets meet
        self.cross = {}         # (name a, name b, 200 m cell) -> (lon, lat) where two named streets meet
        self.alias_ways = []    # ("Route 35", [(lon, lat), ...]) from ref tags

    def inside(self, lon, lat):
        return self.clip.inside(lon, lat)

    def street(self, name):
        s = self.streets.get(name)
        if s is None:
            s = self.streets[name] = {"pts": {}, "addr": {}}
        return s

    def town(self, name, tags, lon, lat):
        """Towns and their middle, for "100 Main St Freehold": place nodes, and townships and
        boroughs that have only a boundary."""
        rank = TOWNS.get(tags.get("place"))
        if rank is None and tags.get("boundary") == "administrative" and tags.get("admin_level") in ("7", "8"):
            rank = 3
        if rank is not None:
            name = re.sub(r"^(City|Town|Township|Borough|Village) of | (Township|Borough|City|Town)$", "", name) if rank == 3 else name
            self.towns.setdefault(name, []).append((rank, round(lon * 1e5), round(lat * 1e5)))

    def handle(self, tags, lon, lat):
        if not self.inside(lon, lat):
            return
        hn, st = tags.get("addr:housenumber"), tags.get("addr:street")
        if hn and st:
            pc = (tags.get("addr:postcode") or "")[:5]
            pci = self.pcs.setdefault(pc, len(self.pcs))
            city = (tags.get("addr:city") or "").strip()
            if city and pc:
                c = self.pc_city.setdefault(pci, {})
                c[city] = c.get(city, 0) + 1
            for h in re.split(r"[;,]", hn)[:4]:
                h = h.strip()
                if h and len(h) <= 10:
                    # the same number on a street of the same name in another town is kept too
                    same = self.street(st)["addr"].setdefault(h, [])
                    if not any(abs(a[0] - lat) < 0.012 and abs(a[1] - lon) < 0.015 for a in same):
                        same.append((lat, lon, pci))
        name = tags.get("name")
        if not name:
            return
        self.town(name, tags, lon, lat)
        label = label_for(tags)
        if not label:
            return
        if label == "Building" and not hn and tags.get("building") in ("house", "garage", "shed", "residential", "apartments"):
            return
        key = (name, round(lon, 3), round(lat, 3))
        if key in self.seen_poi:
            return
        self.seen_poi.add(key)
        ci = self.cats.setdefault(label, len(self.cats))
        brand = tags.get("brand") or ""
        if brand == name:
            brand = 1   # "brand = name": marks a chain branch without repeating the name
        addr = (hn + " " + short_street(st)) if hn and st else ""
        self.pois.append([name, ci, round(lon * 1e5), round(lat * 1e5), brand or 0, addr or 0])

    def node(self, n):
        if len(n.tags) == 0 or not n.location.valid():
            return
        self.handle(n.tags, n.location.lon, n.location.lat)

    def way(self, w):
        t = w.tags
        hw, name = t.get("highway"), t.get("name")
        if not hw or hw not in STREET_HW:
            return
        aliases = []
        for ref in (t.get("ref") or "").split(";"):
            m = REF_RE.match(ref.strip())
            if m:
                aliases.append("Route " + m.group(1))
        if not name:
            if not aliases:
                return
            name = aliases.pop(0)
        elif hw in ("footway", "path", "cycleway") and name.lower() in ("sidewalk", "crosswalk", "path"):
            return
        for al in aliases:   # sampled points only (the junction list stays per name)
            self.alias_ways.append((al, [(nd.location.lon, nd.location.lat) for nd in w.nodes
                                           if nd.location.valid() and self.inside(nd.location.lon, nd.location.lat)]))
        pts = self.street(name)["pts"]
        prev = None
        for nd in w.nodes:
            if not nd.location.valid():
                continue
            lon, lat = nd.location.lon, nd.location.lat
            seen = self.node_street.get(nd.ref)
            if seen is None:
                self.node_street[nd.ref] = name
            else:   # every pair of streets through the node (6-way corners like Halsted/Fullerton/Lincoln)
                names = (seen,) if isinstance(seen, str) else seen
                if name not in names:
                    self.node_street[nd.ref] = names + (name,)
                    if self.inside(lon, lat):
                        for other in names:
                            a, b = (other, name) if other < name else (name, other)
                            self.cross.setdefault((a, b, round(lon / 0.0024), round(lat / 0.0018)), (lon, lat))
            seq = [(lon, lat)]
            if prev:   # long straight segments: a point every ~150 m
                k = int(max(abs(lon - prev[0]) / 0.0018, abs(lat - prev[1]) / 0.00135))
                seq = [(prev[0] + (lon - prev[0]) * j / (k + 1), prev[1] + (lat - prev[1]) * j / (k + 1))
                       for j in range(1, k + 1)] + seq
            prev = (lon, lat)
            for x, y in seq:
                if self.inside(x, y):
                    pts.setdefault((round(x / 0.0036), round(y / 0.0027)), (x, y))

    def area(self, a):
        t = a.tags
        if not (t.get("name") or t.get("addr:housenumber")):
            return
        # the middle of the largest outer ring: a campus or airport mapped as several pieces is
        # found at its main part, not at a small detached parcel that happens to come first
        best = None
        try:
            for ring in a.outer_rings():
                pts = [(nd.lon, nd.lat) for nd in ring]
                if not pts:
                    continue
                ar = abs(sum(pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1] for i in range(len(pts))))
                if best is None or ar > best[0]:
                    best = (ar, sum(x for x, _ in pts) / len(pts), sum(y for _, y in pts) / len(pts))
        except Exception:
            return
        if best:
            self.handle(t, best[1], best[2])


def delta(vals):
    out, prev = [], 0
    for v in vals:
        out.append(v - prev)
        prev = v
    return out


TOWNS = {"city": 0, "borough": 1, "town": 1, "village": 1, "hamlet": 2, "suburb": 4, "neighbourhood": 4}


def postcode_towns(pc_city, pcs, streets, towns):
    """The town name shown with each postcode: the most used addr:city, else the nearest town."""
    mid = {}
    for s in streets:
        x = y = 0
        for i in range(0, len(s[6]) if len(s) > 6 else 0, 9):
            x, y = x + s[6][i + 4], y + s[6][i + 5]
            m = mid.setdefault(s[6][i + 8], [0, 0, 0])
            m[0] += x
            m[1] += y
            m[2] += 1
            x, y = x + s[6][i + 6], y + s[6][i + 7]
    near = [t for t in towns if t[3] in (0, 1, 3)] or towns
    out = []
    for i, pc in enumerate(pcs):
        c = pc_city.get(i)
        if not pc or not (c or mid.get(i)):
            out.append("")
        elif c and max(c.values()) >= 5 or not near or not mid.get(i):
            out.append(max(c, key=c.get) if c else "")
        else:
            x, y = mid[i][0] / mid[i][2], mid[i][1] / mid[i][2]
            out.append(min(near, key=lambda t: math.hypot((t[1] - x) * 0.76, t[2] - y))[0])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("output")
    ap.add_argument("--tiger", help="folder with Census ADDRFEAT zips (tiger.py fetch)")
    area_args(ap)
    a = ap.parse_args()
    reg, bbox, area = area_from_args(a)
    h = Collector(bbox, area)
    h.apply_file(a.input, locations=True, idx="flex_mem")
    for al, nodes in h.alias_ways:
        pts = h.street(al)["pts"]
        for x, y in nodes:
            pts.setdefault((round(x / 0.0036), round(y / 0.0027)), (x, y))
    ranges, nrange = {}, 0
    if a.tiger:
        # the OpenStreetMap street with the same name (the longest one if there are two spellings)
        bykey = {}
        for name in sorted(h.streets, key=lambda x: -len(h.streets[x]["pts"])):
            bykey.setdefault(tiger.key(name), name)
        added = 0
        for tname, segs in sorted(tiger.read(a.tiger, area).items()):
            k = tiger.key(tname)
            if k not in bykey:
                bykey[k] = tiger.full_name(tname)
                h.street(bykey[k])
                added += 1
            ranges.setdefault(bykey[k], []).extend(segs)
            nrange += len(segs)
        print("census: %d blocks with house numbers on %d streets (%d streets not in OpenStreetMap)" % (nrange, len(ranges), added))
    streets = []
    naddr = 0
    for name in sorted(h.streets):
        s = h.streets[name]
        pts = sorted(s["pts"].values())
        if not pts and s["addr"]:   # street known only from addresses: sample its addresses
            cells = {}
            for (lat, lon, _) in (a for l in s["addr"].values() for a in l):
                cells.setdefault((round(lon / 0.0036), round(lat / 0.0027)), (lon, lat))
            pts = sorted(cells.values())
        flat = []
        for lon, lat in pts:
            flat += [round(lon * 1e5), round(lat * 1e5)]
        samples = delta(flat[0::2]), delta(flat[1::2])
        samples = [v for pair in zip(*samples) for v in pair]
        hns = [(h, a) for h in sorted(s["addr"], key=hn_key) for a in s["addr"][h]]
        naddr += len(hns)
        streets.append([name, samples, ",".join(h_ for h_, _ in hns),
                        delta([round(a[0] * 1e5) for _, a in hns]),
                        delta([round(a[1] * 1e5) for _, a in hns]),
                        [a[2] for _, a in hns]])
        if name in ranges:
            streets[-1].append(tiger.encode(ranges[name], h.pcs))
    sidx = {name: i for i, name in enumerate(sorted(h.streets))}
    cross = []
    for (na, nb, _, _), (lon, lat) in sorted(h.cross.items()):
        cross += [sidx[na], sidx[nb], round(lon * 1e5), round(lat * 1e5)]
    cats = [c for c, _ in sorted(h.cats.items(), key=lambda kv: kv[1])]
    pcs = [p for p, _ in sorted(h.pcs.items(), key=lambda kv: kv[1])]
    drop = sorted(set(w.lower() for w in (reg.get("placeWords") if reg else ["chicago", "il", "illinois"])))
    towns = []
    for name, l in h.towns.items():
        used = []
        for rank, x, y in sorted(l):    # a place node before the boundary of the same town
            if not any(abs(x - u) < 6000 and abs(y - v) < 5000 for u, v in used):
                used.append((x, y))
                towns.append([name, x, y, rank])
    data = {"towns": towns, "pcn": postcode_towns(h.pc_city, pcs, streets, towns), "v": 1, "region": reg["id"] if reg else "", "bbox": bbox, "drop": drop, "cats": cats, "pc": pcs, "streets": streets, "pois": h.pois, "x": cross}
    raw = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    with open(a.output, "wb") as f:
        f.write(gzip.compress(raw, 9, mtime=0))
    print("search index: %d streets, %d addresses, %d places, %d intersections, %d categories, %d postcodes; %.1f MB json, %.2f MB gzip"
          % (len(streets), naddr, len(h.pois), len(cross) // 4, len(cats), len(pcs), len(raw) / 1048576.0,
             len(gzip.compress(raw, 9)) / 1048576.0))


if __name__ == "__main__":
    sys.exit(main())
