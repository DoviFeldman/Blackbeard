#!/usr/bin/env python3
"""Build a compact road graph for in-browser routing from an OSM .pbf extract.

    python3 build_graph.py INPUT.osm.pbf OUTPUT.gmg [--region ID] [--bbox W,S,E,N]

--region takes the bbox (and polygon, if any) of that entry in web/regions.json. The id of one of
its "overviews" builds that region's main-roads graph instead: only motorways, trunk and primary
roads, split wherever they leave the box of an area (there the area's own graph ends), so that
the router can join it to the areas at both ends of a long trip.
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

from region_tool import area_args, area_from_args, cut_boxes, is_overview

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
    """A footway/path worth keeping for walking routes: everything but sidewalks, crossings,
    areas, indoor corridors and private paths (sidewalks run next to a street that is in the
    graph already; connect_walk joins the paths to the streets)."""
    if t.get("foot") in NO or t.get("access") in NO and t.get("foot") not in ("yes", "designated", "permissive"):
        return False
    if t.get("footway") in ("sidewalk", "crossing", "traffic_island", "access_aisle") or t.get("indoor") == "yes":
        return False
    if t.get("area") == "yes" or hw == "corridor":
        return False
    return True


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
    def __init__(self, bbox, area=None, boxes=None, overview=False):
        super().__init__()
        self.boxes = [[int(round(x * 1e6)) for x in b] for b in boxes or []]
        self.overview = overview
        self.cuts = set()       # nodes where a road leaves an area's box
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
                # Walk-only: park paths, pedestrian streets, foot bridges (the Brooklyn Bridge
                # promenade), steps; not sidewalks and crossings (see walk_way).
                if not walk_way(t, hw):
                    return
                walk_only = True
            base = "path"
        if base not in CLS:
            return
        if self.overview and CLS[base] > CLS["primary"]:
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
        if self.boxes:
            last = None
            for nd in w.nodes:
                if not nd.location.valid():
                    continue
                nid, lat, lon = nd.ref, int(round(nd.location.lat * 1e6)), int(round(nd.location.lon * 1e6))
                ins = {i for i, (w0, s0, e0, n0) in enumerate(self.boxes) if w0 <= lon <= e0 and s0 <= lat <= n0}
                if last is not None:
                    if last[1] - ins:
                        self.cuts.add(last[0])
                    if ins - last[1]:
                        self.cuts.add(nid)
                last = (nid, ins)


def seg_len(lat1, lon1, lat2, lon2):
    """Equirectangular distance in metres (inputs 1e-6 deg) - accurate at city scale."""
    k = math.pi / 180e6
    x = (lon2 - lon1) * k * math.cos((lat1 + lat2) * 0.5 * k)
    y = (lat2 - lat1) * k
    return 6371008.8 * math.hypot(x, y)


def build(ways, signals, cuts=()):
    # A node becomes a graph vertex if it is a way endpoint, shared by several ways,
    # or appears twice in one way (loops).
    use = {}
    ends = set(cuts)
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


def connect_walk(g, dead_end_m=40.0, any_m=15.0):
    """Walk-only paths often end at a sidewalk or a crossing (left out of the graph), a few
    metres from the street, so parks and foot bridges would be islands. Join each vertex of
    a piece that is not connected to the main network to the nearest point of a main-network
    road (dead ends within dead_end_m, other vertices within any_m) with a short straight
    walk-only connector, splitting that road where the connector meets it."""
    vlat, vlon, vflags, ea, eb, elen, ename, eshape, slat, slon, ecls, eflags, espeed, names = g
    n, ne = len(vlat), len(ea)
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    deg = [0] * n
    walk_end = [True] * n   # every edge at this vertex is walk-only
    for e, (a, b) in enumerate(zip(ea, eb)):
        deg[a] += 1
        deg[b] += 1
        if eflags[e] & 15:
            walk_end[a] = walk_end[b] = False
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
    count = {}
    for v in range(n):
        r = find(v)
        count[r] = count.get(r, 0) + 1
    if not count:
        return g, 0
    main = max(count, key=count.get)

    def pts(e):
        p = [(vlat[ea[e]], vlon[ea[e]])]
        p.extend(zip(slat[eshape[e]:eshape[e + 1]], slon[eshape[e]:eshape[e + 1]]))
        p.append((vlat[eb[e]], vlon[eb[e]]))
        return p

    # grid of the segments of main-network roads that cars or bikes use
    cell = 500  # 1e-6 deg: 0.0005 deg, about 55 m north-south, 40 m east-west
    grid = {}
    for e in range(ne):
        if not (eflags[e] & 15) or find(ea[e]) != main:
            continue
        p = pts(e)
        for i in range(len(p) - 1):
            y0, y1 = sorted((p[i][0] // cell, p[i + 1][0] // cell))
            x0, x1 = sorted((p[i][1] // cell, p[i + 1][1] // cell))
            if (y1 - y0 + 1) * (x1 - x0 + 1) > 400:
                continue
            for cy in range(y0, y1 + 1):
                for cx in range(x0, x1 + 1):
                    grid.setdefault((cy, cx), []).append((e, i))

    k = math.pi / 180e6
    splits = {}          # edge -> [(seg, t, new vertex)]
    conns = []           # (island vertex, main vertex, length)
    for v in range(n):
        # pieces off the main network, and dead ends of walk-only paths on it (a foot bridge
        # reached from one side whose other end stops at a sidewalk)
        if deg[v] == 0 or find(v) == main and not (deg[v] == 1 and walk_end[v]):
            continue
        lim = dead_end_m if deg[v] == 1 else any_m
        la, lo = vlat[v], vlon[v]
        cosl = math.cos(la * k)
        cy, cx = la // cell, lo // cell
        best = None
        seen = set()
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for e, i in grid.get((cy + dy, cx + dx), ()):
                    if (e, i) in seen:
                        continue
                    seen.add((e, i))
                    p = pts(e)
                    (y0, x0), (y1, x1) = p[i], p[i + 1]
                    ax, ay = (x0 - lo) * cosl, y0 - la
                    bx, by = (x1 - lo) * cosl, y1 - la
                    dx2, dy2 = bx - ax, by - ay
                    L2 = dx2 * dx2 + dy2 * dy2
                    t = 0.0 if L2 == 0 else max(0.0, min(1.0, -(ax * dx2 + ay * dy2) / L2))
                    px, py = ax + t * dx2, ay + t * dy2
                    d = math.hypot(px, py) * k * 6371008.8
                    if d < lim and (best is None or d < best[0]):
                        best = (d, e, i, t, int(round(y0 + t * (y1 - y0))), int(round(x0 + t * (x1 - x0))))
        if best is None:
            continue
        d, e, i, t, py, px = best
        p = pts(e)
        if seg_len(py, px, *p[0]) < 3 and i == 0:
            conns.append((v, ea[e], d))
        elif seg_len(py, px, *p[-1]) < 3 and i == len(p) - 2:
            conns.append((v, eb[e], d))
        else:
            nv = len(vlat)
            vlat.append(py)
            vlon.append(px)
            vflags.append(0)
            splits.setdefault(e, []).append((i, t, nv))
            conns.append((v, nv, d))
    if not conns:
        return g, 0

    # rebuild the edge arrays with the split roads, then add the connectors
    na, nb, nlen, nname, nshape = array("I"), array("I"), array("f"), array("I"), array("I")
    ncls, nflags, nspeed = array("B"), array("B"), array("B")
    nslat, nslon = array("i"), array("i")

    def add(a, b, shape, length, e):
        na.append(a)
        nb.append(b)
        nlen.append(max(length, 0.1))
        nname.append(ename[e] if e is not None else 0)
        nshape.append(len(nslat))
        for la, lo in shape:
            nslat.append(la)
            nslon.append(lo)
        ncls.append(ecls[e] if e is not None else CLS["path"])
        nflags.append(eflags[e] if e is not None else 32)
        nspeed.append(espeed[e] if e is not None else 0)

    for e in range(ne):
        if e not in splits:
            add(ea[e], eb[e], list(zip(slat[eshape[e]:eshape[e + 1]], slon[eshape[e]:eshape[e + 1]])), elen[e], e)
            continue
        p = pts(e)
        cuts = sorted(splits[e])
        cur_v, cur_pts, last_i = ea[e], [p[0]], 0
        for i, t, nv in cuts:
            cur_pts.extend(p[last_i + 1:i + 1])
            mid = (vlat[nv], vlon[nv])
            piece = cur_pts + [mid]
            add(cur_v, nv, piece[1:-1], sum(seg_len(*piece[j], *piece[j + 1]) for j in range(len(piece) - 1)), e)
            cur_v, cur_pts, last_i = nv, [mid], i
        cur_pts.extend(p[last_i + 1:])
        add(cur_v, eb[e], cur_pts[1:-1], sum(seg_len(*cur_pts[j], *cur_pts[j + 1]) for j in range(len(cur_pts) - 1)), e)
    for v, m, d in conns:
        add(v, m, [], d, None)
    nshape.append(len(nslat))
    return (vlat, vlon, vflags, na, nb, nlen, nname, nshape, nslat, nslon, ncls, nflags, nspeed, names), len(conns)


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


def thin_shapes(g, tol=4.0):
    """Drop shape points that lie within tol metres of the line without them (Douglas-Peucker);
    lengths stay those of the full shape. For the main-roads graph of a whole region."""
    vlat, vlon, vflags, ea, eb, elen, ename, eshape, slat, slon, *rest = g
    k = math.pi / 180e6 * 6371008.8
    nshape, nlat, nlon = array("I"), array("i"), array("i")
    for e in range(len(ea)):
        s0, s1 = eshape[e], eshape[e + 1]
        nshape.append(len(nlat))
        if s1 == s0:
            continue
        cos = math.cos(vlat[ea[e]] * math.pi / 180e6)
        ys = [vlat[ea[e]], *slat[s0:s1], vlat[eb[e]]]
        xs = [vlon[ea[e]], *slon[s0:s1], vlon[eb[e]]]
        keep, todo = set(), [(0, len(ys) - 1)]
        while todo:
            a, b = todo.pop()
            if b - a < 2:
                continue
            dx, dy = (xs[b] - xs[a]) * cos * k, (ys[b] - ys[a]) * k
            l2, far, fi = dx * dx + dy * dy, -1.0, a
            for i in range(a + 1, b):
                px, py = (xs[i] - xs[a]) * cos * k, (ys[i] - ys[a]) * k
                t = 0 if l2 == 0 else max(0.0, min(1.0, (px * dx + py * dy) / l2))
                d = math.hypot(px - t * dx, py - t * dy)
                if d > far:
                    far, fi = d, i
            if far > tol:
                keep.add(fi)
                todo += [(a, fi), (fi, b)]
        for i in sorted(keep):
            nlat.append(ys[i])
            nlon.append(xs[i])
    nshape.append(len(nlat))
    return (vlat, vlon, vflags, ea, eb, elen, ename, nshape, nlat, nlon, *rest)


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
    reg, bbox, area = area_from_args(args)
    boxes, overview = cut_boxes(reg, args.regions_file), is_overview(reg, args.regions_file)
    t0 = time.time()
    h = Collector(bbox, area, boxes, overview)
    h.apply_file(args.input, locations=True, idx="flex_mem")
    print(f"read {len(h.ways)} way pieces, {len(h.signals)} signals in {time.time() - t0:.1f}s")
    g, joined = connect_walk(build(h.ways, h.signals, h.cuts))
    print(f"joined walk-only paths to the street network with {joined} short connectors")
    g = compact(g)
    if overview:
        g = thin_shapes(g)
    print(f"graph: {len(g[0])} vertices, {len(g[3])} edges, {len(g[8])} shape points, "
          f"{len(g[13])} names")
    write(args.output, g, bbox)
    import os
    print(f"wrote {args.output}: {os.path.getsize(args.output) / 1e6:.2f} MB in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
