// Node test for web/search-worker.js:  node test_search.js INDEX.gms [REGION]
// Loads a region's search index and checks that its addresses, chains and places
// (tests/regions/REGION.json, "search") resolve locally.
"use strict";
const fs = require("fs");
const path = require("path");
const web = path.join(__dirname, "..", "..", "web");
global.self = global;
global.fflate = require(path.join(web, "vendor", "fflate.min.js"));
require(path.join(web, "search-worker.js"));
const S = global.GPSSearch;
const buf = fs.readFileSync(process.argv[2]);
console.log("index", (buf.length / 1048576).toFixed(2), "MB", JSON.stringify(S.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))));
// checks per region: tests/regions/<region>.json "search"
const region = process.argv[3] || "chicago";
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "tests", "regions", region + ".json"), "utf8")).search;
const here = { lon: fx.from[0], lat: fx.from[1] };
let fail = 0;
function t(q, re, opts) {
  const t0 = Date.now();
  const r = S.search(q, here);
  const ms = Date.now() - t0;
  const top = r.items[0];
  const sorted = r.items.every((x, i) => !i || x.tier > r.items[i - 1].tier || x.dist * (x.w || 1) >= r.items[i - 1].dist * (r.items[i - 1].w || 1));
  const ok = top && re.test(top.name) && sorted && (!opts || opts.addr === undefined || r.addressLike === opts.addr) &&
    (!opts || !opts.sub || opts.sub.test(top.sub)) && (!opts || !opts.minN || r.items.filter((x) => re.test(x.name)).length >= opts.minN);
  console.log((ok ? "PASS " : "FAIL ") + JSON.stringify(q) + " (" + ms + " ms, addressLike=" + r.addressLike + "): " +
    r.items.slice(0, 5).map((x) => x.name + " [" + x.sub + "] " + Math.round(x.dist) + "m").join(" | "));
  if (!ok) fail++;
}
for (const [q, re, o] of fx.checks) {
  const opts = o ? Object.assign({}, o, o.sub ? { sub: new RegExp(o.sub) } : {}) : undefined;
  t(q, new RegExp(re), opts);
}
// Informational (never fails): what the index answers for the browser test's and the
// benchmark's queries, to write and check tests/regions/REGION.json
const all = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "tests", "regions", region + ".json"), "utf8"));
const probes = [].concat((all.e2e && [all.e2e.place[0], all.e2e.chain[0]]) || [], ((all.e2e && all.e2e.addresses) || []).map((x) => x[0]),
  ((all.e2e && all.e2e.landmarks) || []).map((x) => x[0]), ((all.benchmark && all.benchmark.places) || []).map((x) => x[0]),
  ((all.benchmark && all.benchmark.addresses) || []).map((x) => x[0]), all.probe || []);
for (const q of Array.from(new Set(probes))) {
  const r = S.search(q, here);
  console.log("PROBE " + JSON.stringify(q) + ": " + r.items.slice(0, 4).map((x) => x.name + " [" + x.sub + "] " + (x.lat != null ? x.lat.toFixed(5) + "," + x.lon.toFixed(5) : "") + " " + Math.round(x.dist) + "m").join(" | "));
}
const none = S.search("99999 Nowhere Blvd", here);
console.log((none.items.length === 0 && none.addressLike ? "PASS" : "FAIL") + " unknown address -> no results, addressLike: " + JSON.stringify(none).slice(0, 120));
if (!(none.items.length === 0 && none.addressLike)) fail++;
const junk = S.search("xqzzyv", here);
console.log((junk.items.length === 0 && !junk.addressLike ? "PASS" : "FAIL") + " nonsense word -> nothing local");
if (!(junk.items.length === 0 && !junk.addressLike)) fail++;
if (fail) { console.error(fail + " search check(s) failed"); process.exit(1); }
console.log("search OK");
