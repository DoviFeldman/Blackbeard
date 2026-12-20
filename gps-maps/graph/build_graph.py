#!/usr/bin/env python3
"""Build a compact road graph for in-browser routing from an OSM .pbf extract.

    python3 build_graph.py INPUT.osm.pbf OUTPUT.gmg [--region ID] [--bbox W,S,E,N]

--region takes the bbox (and polygon, if any) of that entry in web/regions.json.
Keeps drivable roads and bike-friendly ways inside the bbox (with a polygon: every way
that has a node inside it, clipped to the bbox), collapses chains of
degree-2 nodes into one edge (with the intermediate points kept as shape), and writes
the little-endian binary format read by web/router-worker.js (see FORMAT below).

FORMAT (all little-endian, then gzip):
  header  : 'GMG1' u32 version, u32 nV, u32 nE, u32 nShape, u32 namesBytes,
            i32 minLon, i32 minLat, i32 maxLon, i32 maxLat          (40 bytes)
  i32 vLat[nV], i32 vLon[nV]                 vertex coords, 1e-6 deg
  u32 eA[nE], u32 eB[nE]                     edge endpoints (vertex ids)
  f32 eLen[nE]                               length in metres
  u32 eName[nE]                              index into names (0 = unnamed)
  u32 eShape[nE+1]                           start index into shape arrays
  i32 sLat[nShape], i32 sLon[nShape]         intermediate points a->b, 1e-6 deg
  u8  eCls[nE]                               road class, see CLASSES
  u8  eFlags[nE]                             bit0 car a->b, bit1 car b->a,
                                             bit2 bike a->b, bit3 bike b->a, bit4 roundabout,
                                             bit5 walk only (named footways, pedestrian streets,
                                             foot bridges; walk mode uses every edge both ways)
  u8  eSpeed[nE]                             car speed km/h
  u8  vFlags[nV]                             bit0 traffic signals
  names                                      UTF-8, '\n'-separated, names[0] = ''
"""
import argparse
import gzip
import math
import re
import struct
import sys
import time
from array import array

import osmium

from region_tool import area_args, area_from_args

# Road classes (index = value stored in eCls). Keep in sync with web/router-worker.js.
CLASSES = [
    "motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
    "residential", "living_street", "service", "cycleway", "path", "track",
]
CLS = {n: i for i, n in enumerate(CLASSES)}
LINK = {"motorway_link": "motorway", "trunk_link": "trunk", "primary_link": "primary",
        "secondary_link": "secondary", "tertiary_link": "tertiary"}
CAR = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
       "residential", "living_street", "service"}
# Default car speeds in km/h for US cities when maxspeed is missing.
DEFAULT_SPEED = {"motorway": 89, "trunk": 64, "primary": 48, "secondary": 48, "tertiary": 40,
                 "unclassified": 40, "residential": 35, "living_street": 15, "service": 15,
                 "cycleway": 0, "path": 0, "track": 0}
SKIP_SERVICE = {"parking_aisle", "driveway", "drive-through", "emergency_access", "alley"}
NO = {"no", "private", "agricultural", "forestry", "delivery"}
BIKE_OK = {"yes", "designated", "permissive", "use_sidepath", "dismount"}


def walk_way(t, hw):
    """A footway/path worth keeping for walking routes."""
    if t.get("foot") in NO or t.get("access") in NO and t.get("foot") not in ("yes", "designated", "permissive"):
        return False
    if t.get("footway") in ("sidewalk", "crossing", "traffic_island", "access_aisle") or t.get("indoor") == "yes":
        return False
    if t.get("area") == "yes" or hw == "corridor":
        return False
    return hw == "pedestrian" or bool(t.get("name")) or t.get("bridge", "no") != "no"


def parse_speed(v):
    if not v:
        return None
    m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*(mph|km/h|kmh)?", v)
    if not m:
        return None
    s = float(m.group(1))
    if m.group(2) == "mph":
        s *= 1.609344
    return s if 3 <= s <= 140 else None


class Collector(osmium.SimpleHandler):
    def __init__(self, bbox, area=None):
        super().__init__()
        self.w, self.s, self.e, self.n = bbox
        self.clip = area if area is not None and area.poly else None
        self.ways = []          # (cls, flags, speed, name, [(nid, lat_e6, lon_e6), ...])
        self.signals = set()

    def node(self, n):
        if n.tags.get("highway") == "traffic_signals":
            self.signals.add(n.id)

    def way(self, w):
        t = w.tags
        hw = t.get("highway")
        if not hw or t.get("area") == "yes":
            return
        link = hw in LINK
        base = LINK.get(hw, hw)
        access = t.get("access")
        bicycle = t.get("bicycle")
        walk_only = False
        if base in ("footway", "pedestrian", "bridleway", "steps", "corridor"):
            if bicycle not in ("yes", "designated", "permissive"):
                # Walk-only: keep the footways a walking route needs (named paths, pedestrian
                # streets, foot bridges such as the Brooklyn Bridge promenade), not every
                # sidewalk and crossing (the street next to them is in the graph already).
                if not walk_way(t, hw):
                    return
                walk_only = True
            base = "path"
        if base not in CLS:
            return
        if base == "service" and t.get("service") in SKIP_SERVICE:
            return
        if base == "track" and bicycle not in BIKE_OK:
            return

        car = base in CAR and access not in NO and t.get("motor_vehicle") not in NO \
            and t.get("motorcar") not in NO and t.get("vehicle") not in NO
        bike = base not in ("motorway", "trunk") and bicycle != "no" \
            and (access not in NO or bicycle in BIKE_OK)
        if base == "path":
            bike = bicycle in BIKE_OK or hw == "cycleway"
            if not bike and not walk_only and walk_way(t, hw):
                walk_only = True
        if walk_only:
            car = bike = False
        if not car and not bike and not walk_only:
            return

        ow = t.get("oneway")
        roundabout = t.get("junction") in ("roundabout", "circular")
        fwd, bwd = True, True
        if ow in ("yes", "true", "1") or roundabout or (base == "motorway" and ow != "no"):
            bwd = False
        elif ow == "-1":
            fwd = False
        bfwd, bbwd = fwd, bwd
        if t.get("oneway:bicycle") == "no" or str(t.get("cycleway", "")).startswith("opposite") \
                or base in ("cycleway", "path"):
            bfwd, bbwd = True, True
        if base in ("cycleway", "path") and ow == "yes":
            bbwd = False

        flags = 0
        if car:
            flags |= (1 if fwd else 0) | (2 if bwd else 0)
        if bike:
            flags |= (4 if bfwd else 0) | (8 if bbwd else 0)
        if roundabout:
            flags |= 16
        if walk_only:
            flags = 32
        if not flags & 47:
            return

        speed = parse_speed(t.get("maxspeed")) or DEFAULT_SPEED[base]
        if link:
            speed = min(speed, 56)
        if car:
            # Effective city speed: intersections, traffic.
            speed = max(5, min(speed * (0.9 if base in ("motorway", "trunk") else 0.8), 120))
        name = t.get("name") or t.get("ref") or ""
        if not name and link and t.get("destination"):
            name = "the ramp to " + t.get("destination").replace(";", " / ")
        name = name.replace(";", " / ")

        # With a polygon (e.g. two boroughs, not the other side of the river): keep the
        # whole way if any node is inside, so streets along the edge are not cut.
        if self.clip is not None and not any(nd.location.valid() and self.clip.inside(nd.location.lon, nd.location.lat)
                                             for nd in w.nodes):
            return
        # Clip to bbox: split the way into runs of consecutive inside nodes.
        run = []
        for nd in w.nodes:
            loc = nd.location
            if not loc.valid():
                ok = False
            else:
                lon, lat = loc.lon, loc.lat
                ok = self.w <= lon <= self.e and self.s <= lat <= self.n
            if ok:
                run.append((nd.ref, int(round(lat * 1e6)), int(round(lon * 1e6))))
            else:
                if len(run) > 1:
                    self.ways.append((CLS[base], flags, int(round(speed)), name, run))
                run = []
        if len(run) > 1:
            self.ways.append((CLS[base], flags, int(round(speed)), name, run))


def seg_len(lat1, lon1, lat2, lon2):
    """Equirectangular distance in metres (inputs 1e-6 deg) - accurate at city scale."""
    k = math.pi / 180e6
    x = (lon2 - lon1) * k * math.cos((lat1 + lat2) * 0.5 * k)
    y = (lat2 - lat1) * k
    return 6371008.8 * math.hypot(x, y)


def build(ways, signals):
    # A node becomes a graph vertex if it is a way endpoint, shared by several ways,
    # or appears twice in one way (loops).
    use = {}
    ends = set()
    for _, _, _, _, nodes in ways:
        ends.add(nodes[0][0])
        ends.add(nodes[-1][0])
        for nid, _, _ in nodes:
            use[nid] = use.get(nid, 0) + 1
    vid = {}
    vlat, vlon, vflags = array("i"), array("i"), array("B")

    def vertex(nid, lat, lon):
        v = vid.get(nid)
        if v is None:
            v = vid[nid] = len(vlat)
            vlat.append(lat)
            vlon.append(lon)
            vflags.append(1 if nid in signals else 0)
        return v

    names = {"": 0}
    name_list = [""]
    ea, eb, elen, ename, eshape = array("I"), array("I"), array("f"), array("I"), array("I")
    ecls, eflags, espeed = array("B"), array("B"), array("B")
    slat, slon = array("i"), array("i")

    for cls, flags, speed, name, nodes in ways:
        ni = names.get(name)
        if ni is None:
            ni = names[name] = len(name_list)
            name_list.append(name)
        start = 0
        for i in range(1, len(nodes)):
            nid = nodes[i][0]
            if i == len(nodes) - 1 or use[nid] > 1 or nid in ends:
                seg = nodes[start:i + 1]
                a = vertex(*seg[0])
                b = vertex(*seg[-1])
                length = sum(seg_len(seg[j][1], seg[j][2], seg[j + 1][1], seg[j + 1][2])
                             for j in range(len(seg) - 1))
                if a != b or len(seg) > 2:
                    ea.append(a)
                    eb.append(b)
                    elen.append(max(length, 0.1))
                    ename.append(ni)
                    eshape.append(len(slat))
                    for _, la, lo in seg[1:-1]:
                        slat.append(la)
                        slon.append(lo)
                    ecls.append(cls)
                    eflags.append(flags)
                    espeed.append(min(speed, 255))
                start = i
    eshape.append(len(slat))
    return vlat, vlon, vflags, ea, eb, elen, ename, eshape, slat, slon, ecls, eflags, espeed, name_list


def largest_component(vlat, ea, eb):
    """Mark vertices in the largest connected component (undirected) to drop islands."""
    n = len(vlat)
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b in zip(ea, eb):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
    count = {}
    for v in range(n):
        r = find(v)
        count[r] = count.get(r, 0) + 1
    best = max(count, key=count.get) if count else 0
    return [find(v) == best for v in range(n)]


def compact(g):
    vlat, vlon, vflags, ea, eb, elen, ename, eshape, slat, slon, ecls, eflags, espeed, names = g
    keep = largest_component(vlat, ea, eb)
    remap = array("i", [-1]) * len(vlat)
    nv = array("i"), array("i"), array("B")
    for v in range(len(vlat)):
        if keep[v]:
            remap[v] = len(nv[0])
            nv[0].append(vlat[v])
            nv[1].append(vlon[v])
            nv[2].append(vflags[v])
    out = [array("I"), array("I"), array("f"), array("I"), array("I"), array("i"), array("i"),
           array("B"), array("B"), array("B")]
    oa, ob, olen, oname, oshape, oslat, oslon, ocls, oflags, ospeed = out
    for e in range(len(ea)):
        if not keep[ea[e]]:
            continue
        oa.append(remap[ea[e]])
        ob.append(remap[eb[e]])
        olen.append(elen[e])
        oname.append(ename[e])
        oshape.append(len(oslat))
        oslat.extend(slat[eshape[e]:eshape[e + 1]])
        oslon.extend(slon[eshape[e]:eshape[e + 1]])
        ocls.append(ecls[e])
        oflags.append(eflags[e])
        ospeed.append(espeed[e])
    oshape.append(len(oslat))
    return nv[0], nv[1], nv[2], oa, ob, olen, oname, oshape, oslat, oslon, ocls, oflags, ospeed, names


def write(path, g, bbox):
    vlat, vlon, vflags, ea, eb, elen, ename, eshape, slat, slon, ecls, eflags, espeed, names = g
    if sys.byteorder != "little":
        for a in (vlat, vlon, ea, eb, elen, ename, eshape, slat, slon):
            a.byteswap()
    names_b = "\n".join(n.replace("\n", " ") for n in names).encode("utf-8")
    hdr = b"GMG1" + struct.pack("<IIIII4i", 1, len(vlat), len(ea), len(slat), len(names_b),
                                *[int(round(x * 1e6)) for x in bbox])
    assert len(hdr) == 40
    with gzip.open(path, "wb", compresslevel=9) as f:
        f.write(hdr)
        for a in (vlat, vlon, ea, eb, elen, ename, eshape, slat, slon, ecls, eflags, espeed, vflags):
            f.write(a.tobytes())
        f.write(names_b)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("output")
    # Default (no --region/--bbox): Chicago plus a margin (Evanston, Oak Park, Cicero ...).
    area_args(ap)
    args = ap.parse_args()
    _, bbox, area = area_from_args(args)
    t0 = time.time()
    h = Collector(bbox, area)
    h.apply_file(args.input, locations=True, idx="flex_mem")
    print(f"read {len(h.ways)} way pieces, {len(h.signals)} signals in {time.time() - t0:.1f}s")
    g = compact(build(h.ways, h.signals))
    print(f"graph: {len(g[0])} vertices, {len(g[3])} edges, {len(g[8])} shape points, "
          f"{len(g[13])} names")
    write(args.output, g, bbox)
    import os
    print(f"wrote {args.output}: {os.path.getsize(args.output) / 1e6:.2f} MB in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
