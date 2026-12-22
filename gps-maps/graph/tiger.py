#!/usr/bin/env python3
"""House-number ranges per street block from the US Census (TIGER/Line ADDRFEAT, public domain).

OpenStreetMap has few house numbers in many places. The Census publishes, for every block of
every US street, the first and last house number on each side; build_search.py stores these
ranges and web/search-worker.js places a number between them ("Address (approximate)").

    python3 tiger.py fetch REGION DIR     download the zips of the region's "counties" (regions.json)

ADDRFEAT is one shapefile per county (5-digit FIPS code). A region without "counties"
(e.g. outside the US) simply has no ranges.
"""
import glob
import json
import math
import os
import re
import sys
import time
import urllib.request

YEARS = (2025, 2024)
URL = "https://www2.census.gov/geo/tiger/TIGER%d/ADDRFEAT/tl_%d_%s_addrfeat.zip"

# short -> full, as the Census abbreviates street names
FULL = {"n": "North", "s": "South", "e": "East", "w": "West", "ne": "Northeast", "nw": "Northwest",
        "se": "Southeast", "sw": "Southwest", "ave": "Avenue", "av": "Avenue", "blvd": "Boulevard", "rd": "Road",
        "dr": "Drive", "pl": "Place", "ct": "Court", "pkwy": "Parkway", "ln": "Lane", "ter": "Terrace",
        "hwy": "Highway", "rte": "Route", "expy": "Expressway", "sq": "Square", "plz": "Plaza", "tpke": "Turnpike",
        "cir": "Circle", "trl": "Trail", "aly": "Alley", "xing": "Crossing", "cres": "Crescent", "cv": "Cove",
        "pt": "Point", "hts": "Heights", "hl": "Hill", "is": "Island", "brg": "Bridge", "mt": "Mount",
        "fwy": "Freeway", "cswy": "Causeway", "byp": "Bypass", "holw": "Hollow", "gdns": "Gardens", "vw": "View",
        "lndg": "Landing", "mnr": "Manor", "ests": "Estates", "vlg": "Village", "walk": "Walk", "co": "County"}
ORD = ("first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth").split()
ORDN = {w: "%d%s" % (i + 1, {1: "st", 2: "nd", 3: "rd"}.get(i + 1, "th")) for i, w in enumerate(ORD)}


def key(name):
    """The same key for "N Clark St" (Census) and "North Clark Street" (OpenStreetMap)."""
    w = re.sub(r"[^a-z0-9]+", " ", re.sub(r"['\u2019.]", "", name.lower())).split()
    out = []
    for x in w:
        x = "street" if x in ("st", "saint") else FULL.get(x, x).lower()
        out.append(ORDN.get(x, "route" if x == "highway" else x))
    # "State Rte 35", "US Hwy 9", "NJ 35" = "Route 35"
    m = re.match(r"^(?:(?:state|us|u s|county|interstate|[a-z]{2}) )?(?:route |road )?(\d{1,3}[a-z]?)$", " ".join(out))
    return "route " + m.group(1) if m else " ".join(out)


def full_name(name):
    """"NW 2nd Ave" -> "Northwest 2nd Avenue", "St James Pl" -> "Saint James Place"."""
    w = name.split()
    out = []
    for i, x in enumerate(w):
        lo = x.lower().rstrip(".")
        if lo == "st":
            out.append("Saint" if i + 1 < len(w) and w[i + 1].lower() not in FULL else "Street")
        else:
            out.append(FULL.get(lo, x))
    return " ".join(out)


def num(h):
    h = str(h or "").strip()
    return int(h) if re.match(r"^\d{1,6}$", h) else 0   # Queens-style "12-34" ranges are left out


def split(pts, l, r, depth=0):
    """Blocks as straight pieces [(lf, lt, rf, rt, p, q)]: a curved block is halved until the
    straight line between its ends stays close to the street."""
    cos = math.cos(math.radians(pts[0][1]))
    d = [0.0]
    for a, b in zip(pts, pts[1:]):
        d.append(d[-1] + math.hypot((b[0] - a[0]) * cos, b[1] - a[1]) * 111195)
    total = d[-1]
    p, q = pts[0], pts[-1]
    whole = [(l[0], l[1], r[0], r[1], p, q)]
    if depth >= 4 or total < 60 or len(pts) < 3:
        return whole
    off = max(math.hypot((x - p[0] - (q[0] - p[0]) * t / total) * cos, y - p[1] - (q[1] - p[1]) * t / total) * 111195
              for (x, y), t in zip(pts, d))
    if off < 20:
        return whole
    i = 1
    while i < len(pts) - 1 and d[i] < total / 2:
        i += 1
    f = (total / 2 - d[i - 1]) / ((d[i] - d[i - 1]) or 1)
    mid = (pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f)

    def half(side):
        a, b = side
        if not a and not b:
            return (0, 0), (0, 0)
        if abs(b - a) < 4:
            return (a, b), (0, 0)
        m = a + int((b - a) / 4) * 2
        return (a, m), (m + (2 if b > a else -2), b)
    l1, l2 = half(l)
    r1, r2 = half(r)
    return split(pts[:i] + [mid], l1, r1, depth + 1) + split([mid] + pts[i:], l2, r2, depth + 1)


def read(folder, area):
    """{Census street name: [(lf, lt, rf, rt, p, q, zip), ...]} of the blocks inside the area."""
    import shapefile
    res, seen = {}, set()
    for z in sorted(glob.glob(os.path.join(folder, "*.zip"))):
        with shapefile.Reader(z) as sf:
            for sr in sf.iterShapeRecords():
                pts, rec = [tuple(p[:2]) for p in sr.shape.points], sr.record
                name = (rec["FULLNAME"] or "").strip()
                if not name or len(pts) < 2:
                    continue
                m = pts[len(pts) // 2]
                if not area.inside(m[0], m[1]):
                    continue
                l, r = (num(rec["LFROMHN"]), num(rec["LTOHN"])), (num(rec["RFROMHN"]), num(rec["RTOHN"]))
                l, r = (l if l[0] and l[1] else (0, 0)), (r if r[0] and r[1] else (0, 0))
                if not l[0] and not r[0]:
                    continue
                k = (name, l, r, pts[0], pts[-1])
                if k in seen:
                    continue
                seen.add(k)
                pc = (rec["ZIPL"] or rec["ZIPR"] or "").strip()[:5]
                res.setdefault(name, []).extend(x + (pc,) for x in split(pts, l, r))
    return res


def encode(segs, pcs):
    """Flat integers for the index, 9 per block, small differences first (compresses well)."""
    out, plf, prf, px, py = [], 0, 0, 0, 0
    for lf, lt, rf, rt, p, q, pc in sorted(segs, key=lambda s: (s[6], s[0] or s[2], s[4])):
        x1, y1, x2, y2 = (round(v * 1e5) for v in p + q)
        out += [lf - plf, lt - lf, rf - prf, rt - rf, x1 - px, y1 - py, x2 - x1, y2 - y1, pcs.setdefault(pc, len(pcs))]
        plf, prf, px, py = lf, rf, x2, y2
    return out


def fetch(region, folder):
    here = os.path.dirname(os.path.abspath(__file__))
    regs = json.load(open(os.path.join(here, "..", "web", "regions.json"), encoding="utf-8"))["regions"]
    reg = [r for r in regs if r["id"] == region][0]
    os.makedirs(folder, exist_ok=True)
    for fips in reg.get("counties", []):
        if glob.glob(os.path.join(folder, "*_%s_*.zip" % fips)):
            print("cached", fips)
            continue
        ok = False
        for attempt in range(3):
            for y in YEARS:
                url = URL % (y, y, fips)
                out = os.path.join(folder, url.rsplit("/", 1)[1])
                try:
                    with urllib.request.urlopen(url, timeout=120) as f:
                        data = f.read()
                    if data[:2] != b"PK":
                        raise ValueError("not a zip file")
                    with open(out, "wb") as g:
                        g.write(data)
                    print("downloaded %s (%.1f MB)" % (url, len(data) / 1048576.0))
                    ok = True
                    break
                except Exception as e:
                    print("%s: %s" % (url, e))
            if ok:
                break
            time.sleep(20 * (attempt + 1))
        if not ok:
            sys.exit("could not download the house-number ranges of county " + fips)


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] != "fetch":
        sys.exit(__doc__)
    fetch(sys.argv[2], sys.argv[3])
