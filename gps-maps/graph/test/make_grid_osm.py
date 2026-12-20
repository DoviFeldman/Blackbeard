#!/usr/bin/env python3
"""Write a small synthetic OSM XML street grid near downtown Chicago (for offline tests
of build_graph.py and the browser router when the real OSM extract is unreachable)."""
import sys

out = sys.argv[1] if len(sys.argv) > 1 else "grid.osm"
W, E, S, N = -87.70, -87.60, 41.85, 41.92
if len(sys.argv) > 2:   # another place: W,S,E,N
    W, S, E, N = [float(x) for x in sys.argv[2].split(",")]
NX, NY = 41, 29               # ~210 m x ~280 m blocks
nodes, ways = {}, []


def nid(i, j):
    return 1 + i * 1000 + j


for i in range(NX):
    for j in range(NY):
        nodes[nid(i, j)] = (S + (N - S) * j / (NY - 1), W + (E - W) * i / (NX - 1))

wid = 1
for i in range(NX):           # north-south streets
    hw = "primary" if i % 8 == 0 else ("secondary" if i % 4 == 0 else "residential")
    tags = {"highway": hw, "name": f"{i * 100} W St"}
    if hw == "residential" and i % 2 == 1:
        tags["oneway"] = "yes" if i % 4 == 1 else "-1"
    ways.append((wid, [nid(i, j) for j in range(NY)], tags)); wid += 1
for j in range(NY):           # east-west streets
    hw = "primary" if j % 8 == 0 else ("tertiary" if j % 4 == 0 else "residential")
    tags = {"highway": hw, "name": f"{j * 100} N Ave"}
    ways.append((wid, [nid(i, j) for i in range(NX)], tags)); wid += 1
# a lakefront-ish bike path along the east edge
ways.append((wid, [nid(NX - 1, j) for j in range(NY)], {"highway": "cycleway", "name": "Trail"})); wid += 1

with open(out, "w") as f:
    f.write('<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="grid">\n')
    for k, (lat, lon) in sorted(nodes.items()):
        if k == nid(8, 8):
            f.write(f' <node id="{k}" version="1" lat="{lat:.7f}" lon="{lon:.7f}"><tag k="highway" v="traffic_signals"/></node>\n')
        else:
            f.write(f' <node id="{k}" version="1" lat="{lat:.7f}" lon="{lon:.7f}"/>\n')
    for w, nds, tags in ways:
        f.write(f' <way id="{w}" version="1">\n')
        for n in nds:
            f.write(f'  <nd ref="{n}"/>\n')
        for k, v in tags.items():
            f.write(f'  <tag k="{k}" v="{v}"/>\n')
        f.write(" </way>\n")
    f.write("</osm>\n")
print("wrote", out)
