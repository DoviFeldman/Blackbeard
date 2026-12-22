"""House-number ranges, start to end without a download: a made-up Census file and OpenStreetMap
file -> build_search.py -> search-worker.js.   python3 gps-maps/tests/unit/tiger_test.py"""
import json, os, subprocess, sys, tempfile, zipfile
import shapefile
HERE = os.path.dirname(os.path.abspath(__file__))
G = os.path.join(HERE, "..", "..", "graph")
sys.path.insert(0, G)
import tiger

for a, b in [("Norwood Ave", "Norwood Avenue"), ("N Clark St", "North Clark Street"), ("State Rte 35", "Route 35"), ("NW 2nd Ave", "Northwest 2nd Avenue"),
             ("St James Pl", "Saint James Place"), ("US Hwy 9", "Route 9"), ("Fifth Ave", "5th Avenue")]:
    assert tiger.key(a) == tiger.key(b), (a, b, tiger.key(a), tiger.key(b))
assert tiger.key("N Clark St") != tiger.key("S Clark St")
assert tiger.full_name("St James Pl") == "Saint James Place" and tiger.full_name("NW 2nd St") == "Northwest 2nd Street"

d = tempfile.mkdtemp()
base = os.path.join(d, "tl_2025_00000_addrfeat")
with shapefile.Writer(base, shapeType=3) as w:
    for f in ("FULLNAME", "LFROMHN", "LTOHN", "RFROMHN", "RTOHN", "ZIPL", "ZIPR"):
        w.field(f, "C", 60)
    def block(name, lf, lt, rf, rt, z, pts):
        w.line([pts]); w.record(name, lf, lt, rf, rt, z, z)
    block("Norwood Ave", "101", "199", "100", "198", "07755", [(-74.02, 40.26), (-74.02, 40.264)])       # north
    block("Norwood Ave", "201", "299", "200", "298", "07755", [(-74.02, 40.264), (-74.02, 40.268)])
    block("Norwood Ave", "101", "199", "100", "198", "07740", [(-73.99, 40.30), (-73.99, 40.304)])        # another town
    block("Hidden Cir", "1", "99", "", "", "07755", [(-74.03, 40.25), (-74.03, 40.252), (-74.028, 40.252)])  # an L, not in OSM
    block("Queens St", "10-01", "10-99", "", "", "07755", [(-74.03, 40.25), (-74.03, 40.252)])
    block("Far St", "1", "99", "", "", "07755", [(-75, 41), (-75, 41.1)])
with zipfile.ZipFile(base + ".zip", "w") as z:
    for e in ("shp", "shx", "dbf"):
        z.write(base + "." + e, os.path.basename(base) + "." + e)
osm = os.path.join(d, "x.osm")
open(osm, "w").write("""<osm version="0.6"><node id="1" version="1" lat="40.26" lon="-74.02"/><node id="2" version="1" lat="40.268" lon="-74.02"/>
<node id="3" version="1" lat="40.2621" lon="-74.0202"><tag k="addr:housenumber" v="151"/><tag k="addr:street" v="Norwood Avenue"/><tag k="addr:postcode" v="07755"/></node>
<way id="1" version="1"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/><tag k="name" v="Norwood Avenue"/></way></osm>""")
out = os.path.join(d, "x.gms")
subprocess.check_call([sys.executable, os.path.join(G, "build_search.py"), osm, out, "--region", "nj-shore", "--tiger", d])
js = """
global.self = global; const W = %s;
global.fflate = require(W + "/vendor/fflate.min.js"); require(W + "/search-worker.js");
const b = require("fs").readFileSync(%s); console.error(JSON.stringify(GPSSearch.load(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))));
const h = { lon: -74.0185, lat: 40.2626 };
console.log(JSON.stringify(%s.map((q) => GPSSearch.search(q, h))));
""" % (json.dumps(os.path.abspath(os.path.join(HERE, "..", "..", "web"))), json.dumps(out),
       json.dumps(["250 Norwood Ave", "150 Norwood Avenue, Oakhurst NJ", "151 Norwood Ave", "150 Norwood Ave 07740", "99 Hidden Circle", "5 Far St", "Hidden Circle", "900 Norwood Ave", "07740"]))
r = json.loads(subprocess.check_output(["node", "-e", js]))
def show(x): return [(i["name"], i["sub"], round(i["lat"], 5), round(i["lon"], 5)) for i in x["items"]]
for x in r:
    print(show(x))
def near(it, lat, lon, m=25): return abs(it["lat"] - lat) * 111195 < m and abs(it["lon"] - lon) * 85000 < m
a = r[0]["items"][0]
assert a["name"] == "250 Norwood Ave" and a["sub"] == "Address (approximate), 07755" and near(a, 40.266, -74.0199) and a["lon"] > -74.02, "even = right = east side"
assert len(r[0]["items"]) == 1
assert len(r[1]["items"]) == 2 and near(r[1]["items"][0], 40.262, -74.02) and near(r[1]["items"][1], 40.302, -73.99), "both towns, nearest first"
assert r[2]["items"][0]["sub"] == "Address, 07755" and len(r[2]["items"]) == 2, "the mapped number wins over the estimate next to it"
assert near(r[3]["items"][0], 40.302, -73.99), "the ZIP code picks the town"
assert near(r[4]["items"][0], 40.252, -74.028), "curved block: the number is at its end"
assert not r[5]["items"] and r[5]["addressLike"], "outside the area"
assert r[7]["items"][0]["kind"] == "street", "no such number: the street"
assert near(r[8]["items"][0], 40.3, -73.99, 600), "ZIP code known only from the Census"
print("tiger OK")
