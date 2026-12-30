#!/usr/bin/env python3
"""Helpers for the per-region builds (used by .github/workflows/gps-maps-graph.yml).

    python3 region_tool.py ids                      JSON list of region ids (CI matrix)
    python3 region_tool.py fetch ID OUT.osm.pbf     download the region's OSM extract and cut it
    python3 region_tool.py groups                   JSON list of download groups (regions with the same
                                                    extracts, e.g. the 3 Los Angeles areas share SoCal)
    python3 region_tool.py matrix                   JSON list of {region, group} (CI matrix)
    python3 region_tool.py fetch-group GROUP DIR    download the group's extract ONCE and cut every
                                                    region of it to DIR/<id>.osm.pbf
    python3 region_tool.py not-in-apk               areas the Android app downloads when first used
    python3 region_tool.py manifest DATA_DIR        write DATA_DIR/manifest.json (file sizes)

Regions are listed in web/regions.json. `fetch` tries the region's "extracts" URLs in order
and takes the first one that downloads and whose header box covers the region's bbox (a
city extract can be smaller than you think). If the `osmium` command-line tool is
installed, the file is then cut to the region's polygon (or bbox) with
`osmium extract -s smart`, which keeps whole streets and complete multipolygons at the edge;
otherwise the whole file is kept and the builders clip it themselves (slower, same result).
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REGIONS_FILE = os.path.join(HERE, "..", "web", "regions.json")


def load_all(path=REGIONS_FILE):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def with_sources(j, r):
    """"source": "northeast" in an entry = its extracts are the "sources" entry of that name:
    several state files, merged into one (areas that cross state lines, and areas in different
    states whose road graphs are joined, must come from the same data)."""
    if r.get("source"):
        r = dict(r, extracts=j["sources"][r["source"]]["merge"])
    return r


def load_regions(path=REGIONS_FILE):
    j = load_all(path)
    return [with_sources(j, r) for r in j["regions"]]


def load_overviews(path=REGIONS_FILE):
    j = load_all(path)
    return [with_sources(j, r) for r in j.get("overviews", [])]


def is_overview(reg, path=REGIONS_FILE):
    return bool(reg) and any(o["id"] == reg["id"] for o in load_overviews(path))


def cut_boxes(reg, path=REGIONS_FILE):
    """Boxes at whose edges the roads are split (build_graph.py), so that graphs join there even in
    the middle of a long bridge: all areas of an overview, or the neighbours of one of its areas."""
    if not reg:
        return []
    if is_overview(reg, path):
        return [r["bbox"] for r in load_regions(path) if r.get("overview") == reg["id"]]
    b = reg["bbox"]
    return [r["bbox"] for r in load_regions(path) if reg.get("overview") and r.get("overview") == reg["overview"] and r["id"] != reg["id"]
            and r["bbox"][0] < b[2] and b[0] < r["bbox"][2] and r["bbox"][1] < b[3] and b[1] < r["bbox"][3]]


def get_region(rid, path=REGIONS_FILE):
    for r in load_regions(path) + load_overviews(path):
        if r["id"] == rid:
            return r
    raise SystemExit("unknown region %r (see %s)" % (rid, path))


def point_in_polygon(lon, lat, poly):
    """Ray casting; poly = [[lon, lat], ...] (closed or not)."""
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class Area:
    """bbox, optionally narrowed by a polygon (fast bbox test first)."""

    def __init__(self, bbox, polygon=None):
        self.w, self.s, self.e, self.n = bbox
        self.poly = polygon

    def inside(self, lon, lat):
        if not (self.w <= lon <= self.e and self.s <= lat <= self.n):
            return False
        return self.poly is None or point_in_polygon(lon, lat, self.poly)


def area_args(ap):
    """Adds --bbox / --region to a builder's argparse parser."""
    ap.add_argument("--bbox", default=None, help="W,S,E,N (default: the region's, or Chicago)")
    ap.add_argument("--region", default=None, help="region id from web/regions.json (bbox, polygon, place words)")
    ap.add_argument("--regions-file", default=REGIONS_FILE)


def area_from_args(a):
    """-> (region dict or None, bbox list, Area)."""
    reg = get_region(a.region, a.regions_file) if a.region else None
    if a.bbox:
        bbox = [float(x) for x in a.bbox.split(",")]
    elif reg:
        bbox = [float(x) for x in reg["bbox"]]
    else:
        bbox = [-87.96, 41.62, -87.50, 42.08]
    return reg, bbox, Area(bbox, reg.get("polygon") if reg else None)


def header_box(path):
    try:
        import osmium
        r = osmium.io.Reader(path, osmium.osm.osm_entity_bits.NOTHING)
        try:
            b = r.header().box()
            if b.valid():
                return [b.bottom_left.lon, b.bottom_left.lat, b.top_right.lon, b.top_right.lat]
        finally:
            r.close()
    except Exception as e:  # noqa: BLE001 - informational only
        print("  (could not read header box: %s)" % e)
    return None


def download(url, dest):
    """curl (retries, IPv4/IPv6 fallback); False if the file cannot be had."""
    t0 = time.time()
    if os.path.exists(dest):
        os.remove(dest)
    # -C - resumes a big download after a dropped connection instead of starting again
    r = subprocess.run(["curl", "-fL", "-C", "-", "--retry", "5", "--retry-delay", "10", "--retry-all-errors", "--connect-timeout", "30",
                        "--speed-limit", "20000", "--speed-time", "90",
                        "-A", "gps-maps-ci (github actions)", "-o", dest, url])
    if r.returncode != 0 or not os.path.exists(dest) or os.path.getsize(dest) < 1000:
        print("  giving up on %s (curl exit %d)" % (url, r.returncode))
        return False
    print("  downloaded %.1f MB in %.0f s" % (os.path.getsize(dest) / 1e6, time.time() - t0))
    return True


def group_key(reg):
    """Regions with the same extract list share one download; the key is the first file's name."""
    if reg.get("source"):
        return reg["source"]
    first = reg["extracts"][0].rstrip("/").split("/")[-1].split("?")[0]
    key = first.replace("-latest.osm.pbf", "").replace(".osm.pbf", "").lower()
    return "".join(c if c.isalnum() or c == "-" else "-" for c in key) or "x"


def groups():
    out = {}
    for r in load_regions() + load_overviews():
        k = group_key(r)
        g = out.setdefault(k, {"group": k, "regions": [], "entries": []})
        g["regions"].append(r["id"])
        g["entries"].append(r)
    res = []
    for k, g in out.items():
        # only what changes the cut extract (names, place words etc. do not need a new download)
        cut_keys = [{k: e.get(k) for k in ("id", "bbox", "polygon", "extracts")} for e in g["entries"]]
        h = hashlib.sha1(json.dumps(cut_keys, sort_keys=True).encode()).hexdigest()[:12]
        res.append({"group": k, "hash": h, "regions": " ".join(g["regions"])})
    return res


def cut(reg, src, out):
    w, s, e, n = reg["bbox"]
    with tempfile.TemporaryDirectory() as td:
        cmd = ["osmium", "extract", "-s", "smart", "--overwrite", "-o", out]
        if reg.get("polygon"):
            poly = os.path.join(td, "area.geojson")
            ring = reg["polygon"] if reg["polygon"][0] == reg["polygon"][-1] else reg["polygon"] + [reg["polygon"][0]]
            with open(poly, "w") as f:
                json.dump({"type": "Feature", "properties": {}, "geometry": {"type": "Polygon", "coordinates": [ring]}}, f)
            cmd += ["-p", poly]
        else:
            cmd += ["-b", "%s,%s,%s,%s" % (w, s, e, n)]
        cmd.append(src)
        print(" ".join(cmd))
        subprocess.check_call(cmd)
    print("%s: cut to the region: %.1f MB" % (reg["id"], os.path.getsize(out) / 1e6))


def fetch_group(key, out_dir):
    """Download the group's extract once (first source that covers every region of the group)
    and cut each region from it (needs the osmium tool)."""
    regs = [r for r in load_regions() + load_overviews() if group_key(r) == key]
    if not regs:
        raise SystemExit("unknown group " + key)
    if regs[0].get("source"):
        return fetch_merged(key, regs, out_dir)
    union = {"id": key, "extracts": regs[0]["extracts"],
             "bbox": [min(r["bbox"][0] for r in regs), min(r["bbox"][1] for r in regs),
                      max(r["bbox"][2] for r in regs), max(r["bbox"][3] for r in regs)]}
    os.makedirs(out_dir, exist_ok=True)
    whole = os.path.join(out_dir, "_group.osm.pbf")
    src = fetch(None, whole, reg=union, keep_whole=True)
    for r in regs:
        out = os.path.join(out_dir, r["id"] + ".osm.pbf")
        if shutil.which("osmium"):
            cut(r, src[1], out)
        else:
            shutil.copy(src[1], out)
        with open(out + ".source", "w") as f:
            f.write(src[0] + "\n")
    os.remove(src[1])
    for f in os.listdir(out_dir):
        if f.startswith("_group"):
            os.remove(os.path.join(out_dir, f))


# What the two builders read (build_graph.py, build_search.py); the rest (buildings without an
# address, land use ...) is left out before the areas are cut, which makes everything faster.
KEEP_TAGS = ["nwr/highway", "nwr/addr:housenumber", "nwr/name"]
MAIN_ROADS = "w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link"


def fetch_merged(key, regs, out_dir):
    """Several state files -> one, reduced to KEEP_TAGS and cut into the areas in one pass."""
    from concurrent.futures import ThreadPoolExecutor
    os.makedirs(out_dir, exist_ok=True)
    run = lambda *c: (print(" ".join(c), flush=True), subprocess.check_call(c))  # noqa: E731
    box = ",".join(str(x) for x in (min(r["bbox"][0] for r in regs), min(r["bbox"][1] for r in regs),
                                    max(r["bbox"][2] for r in regs), max(r["bbox"][3] for r in regs)))
    with tempfile.TemporaryDirectory(dir=".") as td:
        def one(u):
            name = u.rstrip("/").split("/")[-1].replace("-latest.osm.pbf", "")
            raw = os.path.join(td, name + ".osm.pbf")
            for rnd in range(3):
                if rnd:
                    time.sleep(120)
                if any(download(x, raw) for x in [u] + mirror_urls(u)):
                    break
            else:
                raise SystemExit("could not download " + u)
            stamp = subprocess.run(["osmium", "fileinfo", "-g", "header.option.osmosis_replication_timestamp", raw],
                                   capture_output=True, text=True).stdout.strip()
            slim, cutf = os.path.join(td, name + ".slim.osm.pbf"), os.path.join(td, name + ".cut.osm.pbf")
            run("osmium", "tags-filter", "--overwrite", "-o", slim, raw, *KEEP_TAGS)
            os.remove(raw)
            run("osmium", "extract", "-s", "smart", "-S", "types=multipolygon,boundary", "--overwrite", "-b", box, "-o", cutf, slim)
            os.remove(slim)
            print("%s: data of %s, %.0f MB" % (name, stamp or "?", os.path.getsize(cutf) / 1e6), flush=True)
            return cutf, stamp
        with ThreadPoolExecutor(3) as pool:
            parts = list(pool.map(one, regs[0]["extracts"]))
        whole = os.path.join(td, "whole.osm.pbf")
        run("osmium", "merge", "--overwrite", "-o", whole, *[p[0] for p in parts])
        if len({p[1] for p in parts}) > 1:
            # states from different days: an object on a border can be there in two versions; keep the newest
            print("states of different days: keeping the newest version of every object")
            newest = os.path.join(td, "newest.osm.pbf")
            run("osmium", "time-filter", "--overwrite", "-F", "pbf,history=true", "-f", "pbf,history=false", "-o", newest, whole)
            whole = newest
        for p in parts:
            os.remove(p[0])
        # Small consecutive ids: "extract" keeps a bitmap per area up to the highest id, gigabytes
        # with OpenStreetMap's own ids. Nothing reads the ids (areas are joined by position).
        small = os.path.join(td, "small.osm.pbf")
        run("osmium", "renumber", "--overwrite", "-o", small, whole)
        os.remove(whole)
        whole = small
        over = {o["id"] for o in load_overviews()}
        areas = [r for r in regs if r["id"] not in over]
        for i in range(0, len(areas), 12):     # a dozen areas per pass
            conf = os.path.join(td, "extracts.json")
            with open(conf, "w") as f:
                json.dump({"directory": out_dir, "extracts": [{"output": r["id"] + ".osm.pbf", "bbox": r["bbox"]} for r in areas[i:i + 12]]}, f)
            run("osmium", "extract", "-s", "smart", "-S", "types=multipolygon,boundary", "--overwrite", "-c", conf, whole)
        for r in regs:
            out = os.path.join(out_dir, r["id"] + ".osm.pbf")
            if r["id"] in over:
                run("osmium", "tags-filter", "--overwrite", "-o", out, whole, MAIN_ROADS)
            with open(out + ".source", "w") as f:
                f.write(" + ".join(u.split("/")[-1] for u in r["extracts"]) + " (Geofabrik)\n")
            print("%s: %.1f MB" % (r["id"], os.path.getsize(out) / 1e6), flush=True)


# openstreetmap.fr groups US states by census region (us-west, us-south, ...); not checked from
# every runner, so a wrong guess just costs a quick 404 and the next source is tried
US_REGION = {"california": "us-west", "oregon": "us-west", "washington": "us-west", "arizona": "us-west",
             "florida": "us-south", "illinois": "us-midwest", "new-jersey": "us-northeast", "new-york": "us-northeast",
             "pennsylvania": "us-northeast", "connecticut": "us-northeast", "delaware": "us-south", "maryland": "us-south"}


def mirror_urls(u):
    rest = u.replace("https://download.geofabrik.de/", "")
    out = ["https://download.openstreetmap.fr/extracts/" + rest]
    m = re.match(r"north-america/us/([a-z-]+)-latest\.osm\.pbf$", rest)
    if m and m.group(1) in US_REGION:
        out.append("https://download.openstreetmap.fr/extracts/north-america/%s/%s-latest.osm.pbf" % (US_REGION[m.group(1)], m.group(1)))
    return out


def fetch(rid, out, reg=None, keep_whole=False):
    reg = reg or get_region(rid)
    rid = rid or reg["id"]
    w, s, e, n = reg["bbox"]
    src = tmp = None
    # Each Geofabrik file is also tried on the openstreetmap.fr mirror (same path), and there are
    # three rounds: download hosts are sometimes unreachable from CI runners for a few minutes.
    urls = []
    for u in reg["extracts"]:
        urls.append(u)
    for u in reg["extracts"]:
        if u.startswith("https://download.geofabrik.de/"):
            urls += mirror_urls(u)
    for rnd in range(3):
        if rnd:
            print("no extract yet; waiting 120 s and trying all sources again")
            time.sleep(120)
        for url in urls:
            # osmium and pyosmium detect the format from the file name (Overpass answers OSM XML)
            xml = "overpass" in url or url.endswith(".osm")
            tmp = out + (".download.osm" if xml else ".download.osm.pbf")
            print("trying " + url)
            if not download(url, tmp):
                continue
            box = header_box(tmp)
            print("  header box: %s" % box)
            if box and not (box[0] <= w + 0.002 and box[1] <= s + 0.002 and box[2] >= e - 0.002 and box[3] >= n - 0.002):
                print("  extract does not cover the region bbox %s, trying the next one" % reg["bbox"])
                continue
            src = url
            break
        if src:
            break
    if not src:
        raise SystemExit("no extract could be downloaded for " + rid)
    if keep_whole:
        return src, tmp
    if shutil.which("osmium"):
        with tempfile.TemporaryDirectory() as td:
            cmd = ["osmium", "extract", "-s", "smart", "--overwrite", "-o", out]
            if reg.get("polygon"):
                poly = os.path.join(td, "area.geojson")
                ring = reg["polygon"] if reg["polygon"][0] == reg["polygon"][-1] else reg["polygon"] + [reg["polygon"][0]]
                with open(poly, "w") as f:
                    json.dump({"type": "Feature", "properties": {}, "geometry": {"type": "Polygon", "coordinates": [ring]}}, f)
                cmd += ["-p", poly]
            else:
                cmd += ["-b", "%s,%s,%s,%s" % (w, s, e, n)]
            cmd.append(tmp)
            print(" ".join(cmd))
            subprocess.check_call(cmd)
        os.remove(tmp)
        print("cut to the region: %.1f MB" % (os.path.getsize(out) / 1e6))
    elif tmp.endswith(".osm.pbf"):
        os.replace(tmp, out)
        print("osmium tool not installed: keeping the whole extract, the builders clip it")
    else:  # OSM XML from Overpass, no osmium tool: convert to PBF with pyosmium
        import osmium
        wr = osmium.SimpleWriter(out, overwrite=True)
        for obj in osmium.FileProcessor(tmp):
            wr.add(obj)
        wr.close()
        os.remove(tmp)
        print("converted to PBF: %.1f MB" % (os.path.getsize(out) / 1e6))
    with open(out + ".source", "w") as f:
        f.write(src + "\n")
    print("source=" + src)


def manifest(data_dir):
    out = {"built": time.strftime("%Y-%m-%d", time.gmtime()), "regions": {}}
    for reg in load_regions() + load_overviews():
        rid = reg["id"]
        ent = {}
        for kind, ext in (("graph", "gmg"), ("search", "gms")):
            p = os.path.join(data_dir, "%s-%s.%s" % (rid, kind, ext))
            if os.path.exists(p):
                ent[kind + "Bytes"] = os.path.getsize(p)
        info = os.path.join(data_dir, rid + "-info.json")
        if os.path.exists(info):
            with open(info) as f:
                ent.update(json.load(f))
        if ent:
            out["regions"][rid] = ent
    with open(os.path.join(data_dir, "manifest.json"), "w") as f:
        json.dump(out, f, indent=1)
    for rid, ent in out["regions"].items():
        print("%-10s graph %6.2f MB  search %6.2f MB" % (rid, ent.get("graphBytes", 0) / 1e6, ent.get("searchBytes", 0) / 1e6))


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    cmd = sys.argv[1]
    if cmd == "ids":
        print(json.dumps([r["id"] for r in load_regions()]))
    elif cmd == "fetch":
        fetch(sys.argv[2], sys.argv[3])
    elif cmd == "groups":
        print(json.dumps(groups()))
    elif cmd == "matrix":
        print(json.dumps([{"region": r["id"], "group": group_key(r)} for r in load_regions()] +
                         [{"region": o["id"], "group": group_key(o), "overview": True} for o in load_overviews()]))
    elif cmd == "fetch-group":
        fetch_group(sys.argv[2], sys.argv[3])
    elif cmd == "not-in-apk":
        print(" ".join(r["id"] for r in load_regions() + load_overviews() if r.get("apk") is False))
    elif cmd == "manifest":
        manifest(sys.argv[2])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
