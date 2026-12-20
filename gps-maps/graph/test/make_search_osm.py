#!/usr/bin/env python3
"""Write a small synthetic OSM XML file with real Chicago names (streets, addresses, chain
stores, a park) for offline tests of build_search.py and the in-browser search."""
import sys

out = sys.argv[1] if len(sys.argv) > 1 else "search.osm"
nodes, ways = [], []
nid = [1]


def node(lat, lon, tags=None):
    i = nid[0]
    nid[0] += 1
    nodes.append((i, lat, lon, tags or {}))
    return i


def way(coords, tags, close=False):
    ids = [node(lat, lon) for lat, lon in coords]
    if close:
        ids.append(ids[0])
    ways.append((len(ways) + 1, ids, tags))


way([(41.8700, -87.6363), (41.8890, -87.6363)], {"highway": "secondary", "name": "South Wacker Drive"})
way([(41.9474, -87.6900), (41.9474, -87.6400)], {"highway": "secondary", "name": "West Addison Street"})
# a three-street corner sharing one node (Milwaukee listed first): North x Damen must still be found,
# and "North Ave & Damen" must prefer it over North Wicker Park Avenue x Damen
y = node(41.9100, -87.6772)
w = node(41.9130, -87.6772)
ways.append((len(ways) + 1, [node(41.9080, -87.6740), y, node(41.9120, -87.6810)], {"highway": "secondary", "name": "North Milwaukee Avenue"}))
ways.append((len(ways) + 1, [node(41.9100, -87.7000), y, node(41.9100, -87.6300)], {"highway": "primary", "name": "West North Avenue"}))
ways.append((len(ways) + 1, [node(41.8900, -87.6772), y, w, node(41.9300, -87.6772)], {"highway": "secondary", "name": "North Damen Avenue"}))
ways.append((len(ways) + 1, [node(41.9125, -87.6790), w, node(41.9140, -87.6760)], {"highway": "residential", "name": "North Wicker Park Avenue"}))
# an intersection sharing one node: North Clark Street x West Division Street
x = node(41.9036, -87.6313)
ids_c = [node(41.8960, -87.6311), x, node(41.9110, -87.6330)]
ids_d = [node(41.9036, -87.6400), x, node(41.9036, -87.6250)]
ways.append((len(ways) + 1, ids_c, {"highway": "secondary", "name": "North Clark Street"}))
ways.append((len(ways) + 1, ids_d, {"highway": "secondary", "name": "West Division Street"}))
# chains whose nearby branches are named differently from the far ones
node(41.9090, -87.6760, {"shop": "doityourself", "name": "The Home Depot", "brand": "The Home Depot"})
node(41.7000, -87.7000, {"shop": "doityourself", "name": "Home Depot"})
node(41.9095, -87.6790, {"shop": "supermarket", "name": "Mariano's Fresh Market"})
node(41.7100, -87.7100, {"shop": "supermarket", "name": "Mariano's"})   # no brand tag, as in the real data
node(41.8840, -87.6245, {"building": "yes", "name": "Millennium Park Plaza"})  # nearer than the park, must not win
# Willis Tower, Wrigley Field (addresses on buildings), some house addresses
way([(41.8786, -87.6362), (41.8786, -87.6354), (41.8792, -87.6354), (41.8792, -87.6362)],
    {"building": "yes", "name": "Willis Tower", "addr:housenumber": "233", "addr:street": "South Wacker Drive",
     "addr:postcode": "60606", "tourism": "attraction"}, close=True)
way([(41.9478, -87.6570), (41.9478, -87.6540), (41.9492, -87.6540), (41.9492, -87.6570)],
    {"leisure": "stadium", "name": "Wrigley Field", "addr:housenumber": "1060", "addr:street": "West Addison Street",
     "addr:postcode": "60613"}, close=True)
for k, lon in enumerate([-87.6600, -87.6620, -87.6640]):
    node(41.9473, lon, {"addr:housenumber": str(1100 + 20 * k), "addr:street": "West Addison Street", "addr:postcode": "60613"})
node(41.9101, -87.6705, {"addr:housenumber": "1600", "addr:street": "West North Avenue", "addr:postcode": "60622"})
# Millennium Park as a closed way, plus a building named after it
way([(41.8810, -87.6250), (41.8810, -87.6205), (41.8845, -87.6205), (41.8845, -87.6250)],
    {"leisure": "park", "name": "Millennium Park"}, close=True)
node(41.8836, -87.6262, {"building": "yes", "name": "The Heritage at Millennium Park", "addr:housenumber": "130",
                         "addr:street": "North Garland Court"})
# Walgreens branches (unsorted), a Starbucks, a CTA station
for lat, lon, hn, st in [(41.8968, -87.6244, "757", "North Michigan Avenue"), (41.9067, -87.6702, "1372", "North Milwaukee Avenue"),
                         (41.9104, -87.6680, "1601", "West North Avenue"), (41.9099, -87.6675, "1554", "North Ashland Avenue")]:
    node(lat, lon, {"shop": "chemist", "amenity": "pharmacy", "name": "Walgreens", "brand": "Walgreens",
                    "addr:housenumber": hn, "addr:street": st})
node(41.9092, -87.6773, {"amenity": "cafe", "name": "Starbucks", "brand": "Starbucks"})
node(41.9097, -87.6777, {"railway": "station", "public_transport": "station", "name": "Damen"})
node(41.9088, -87.6796, {"place": "neighbourhood", "name": "Wicker Park"})
# N/S pairs: "1400 S Lake Shore Dr" must not give 1400 N Lake Shore Dr (which is nearer here)
way([(41.9000, -87.6260), (41.9200, -87.6300)], {"highway": "trunk", "name": "North Lake Shore Drive"})
way([(41.8500, -87.6150), (41.8700, -87.6170)], {"highway": "trunk", "name": "South Lake Shore Drive"})
node(41.9080, -87.6265, {"addr:housenumber": "1400", "addr:street": "North Lake Shore Drive", "addr:postcode": "60610"})
node(41.8640, -87.6160, {"addr:housenumber": "1400", "addr:street": "South Lake Shore Drive", "addr:postcode": "60605"})
# New York and New Jersey style streets (placed in the test box; only the names matter)
way([(41.9300, -87.7000), (41.9400, -87.7000)], {"highway": "primary", "name": "5th Avenue"})
node(41.9350, -87.7001, {"addr:housenumber": "350", "addr:street": "5th Avenue", "addr:postcode": "10118"})
way([(41.9300, -87.7100), (41.9300, -87.6900)], {"highway": "residential", "name": "East 14th Street"})
way([(41.9310, -87.7100), (41.9310, -87.7200)], {"highway": "residential", "name": "West 14th Street"})
node(41.9300, -87.6950, {"addr:housenumber": "120", "addr:street": "East 14th Street"})
node(41.9310, -87.7150, {"addr:housenumber": "120", "addr:street": "West 14th Street"})
way([(41.9200, -87.7000), (41.9200, -87.7100)], {"highway": "residential", "name": "Wall Street"})
node(41.9201, -87.7050, {"addr:housenumber": "1", "addr:street": "Wall Street"})
way([(41.9250, -87.7000), (41.9250, -87.7100)], {"highway": "residential", "name": "Avenue S"})
node(41.9251, -87.7050, {"addr:housenumber": "1500", "addr:street": "Avenue S"})
way([(41.9150, -87.7300), (41.9300, -87.7300)], {"highway": "primary", "name": "Flatbush Avenue"})
# a state route known by its ref only, and addresses that say "Highway 35"
j35 = node(41.9600, -87.7300)
ways.append((len(ways) + 1, [node(41.9500, -87.7300), j35, node(41.9700, -87.7300)], {"highway": "primary", "ref": "NJ 35"}))
ways.append((len(ways) + 1, [node(41.9600, -87.7400), j35, node(41.9600, -87.7200)], {"highway": "secondary", "name": "Deal Road"}))
node(41.9610, -87.7301, {"addr:housenumber": "180", "addr:street": "Highway 35"})
way([(41.9550, -87.7400), (41.9550, -87.7350)], {"highway": "residential", "name": "Norwood Avenue"})
way([(41.9520, -87.7400), (41.9520, -87.7350)], {"highway": "secondary", "name": "Monmouth Road"})
node(41.9521, -87.7380, {"addr:housenumber": "399", "addr:street": "Monmouth Road"})


def esc(s):
    return s.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


with open(out, "w") as f:
    f.write('<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="search-test">\n')
    for i, lat, lon, tags in nodes:
        if tags:
            f.write(f' <node id="{i}" version="1" lat="{lat:.7f}" lon="{lon:.7f}">\n')
            for k, v in tags.items():
                f.write(f'  <tag k="{k}" v="{esc(v)}"/>\n')
            f.write(" </node>\n")
        else:
            f.write(f' <node id="{i}" version="1" lat="{lat:.7f}" lon="{lon:.7f}"/>\n')
    for i, ids, tags in ways:
        f.write(f' <way id="{i}" version="1">\n')
        for n in ids:
            f.write(f'  <nd ref="{n}"/>\n')
        for k, v in tags.items():
            f.write(f'  <tag k="{k}" v="{esc(v)}"/>\n')
        f.write(" </way>\n")
    f.write("</osm>\n")
