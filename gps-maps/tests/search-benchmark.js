// Search quality benchmark for one city: runs realistic queries (tests/regions/REGION.json,
// "benchmark") through the LOCAL index (web/search-worker.js + data/REGION-search.gms) and
// through Photon (photon.komoot.io), then prints a summary table and writes a Markdown report.
//
//   node search-benchmark.js INDEX.gms [REPORT.md] [REGION]     (set NO_PHOTON=1 to skip Photon)
//
// Photon is queried from the CI runner only (never from users' phones) with the city's box
// and the benchmark position as a location bias, i.e. Photon at its best. The app itself
// sends Photon no location at all.
// An address counts as found when the top result has the house number (or the nearest one
// within 60) on a street with the expected word AND the direction the query asked for:
// "1400 S Lake Shore Dr" answered with 1400 N Lake Shore Dr is wrong.
"use strict";
const fs = require("fs");
const path = require("path");
const web = path.join(__dirname, "..", "web");
global.self = global;
global.fflate = require(path.join(web, "vendor", "fflate.min.js"));
require(path.join(web, "search-worker.js"));
const S = global.GPSSearch;

const REGION = process.argv[4] || process.env.REGION || "chicago";
const REG = JSON.parse(fs.readFileSync(path.join(web, "regions.json"), "utf8")).regions.filter((r) => r.id === REGION)[0];
const BM = JSON.parse(fs.readFileSync(path.join(__dirname, "regions", REGION + ".json"), "utf8")).benchmark;
const AREA = REG.bbox; // same box the app uses
const POS = {};
Object.keys(BM.positions).forEach((k) => { const p = BM.positions[k]; POS[k] = { lat: p[0], lon: p[1], label: p[2] }; });
// [query, expected street word, house number]
const ADDRESSES = BM.addresses;
// [query, position, regexp a result name/brand must match]
const CHAINS = BM.chains.map((c) => [c[0], c[1], new RegExp(c[2], "i")]);
// [query, lat, lon, tolerance m]
const PLACES = BM.places;

function dist(a, b) {
  const x = (b.lon - a.lon) * Math.cos((a.lat + b.lat) / 2 * Math.PI / 180), y = b.lat - a.lat;
  return Math.sqrt(x * x + y * y) * 111195;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// time budget for Photon (minutes): after it, the remaining queries are local only ("n/a")
const PHOTON_UNTIL = Date.now() + 60000 * +(process.env.PHOTON_BUDGET_MIN || 20);
async function photon(q, o) {
  if (process.env.NO_PHOTON === "1") return { items: null, ms: 0 };
  if (Date.now() > PHOTON_UNTIL) return { items: null, ms: 0, error: "time budget used up" };
  const url = "https://photon.komoot.io/api/?limit=15&lang=en&bbox=" + AREA.join(",") +
    "&lat=" + o.lat + "&lon=" + o.lon + "&q=" + encodeURIComponent(q);
  const t0 = Date.now();
  // Photon (a free public server) sometimes rate-limits or times out: retry with growing pauses;
  // a query it still does not answer is "n/a" and left out of the fair comparison below
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "gps-maps-search-benchmark (CI)" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      const items = (j.features || []).map((f) => {
        const p = f.properties || {};
        return { name: p.name || [p.housenumber, p.street].filter(Boolean).join(" "), hn: p.housenumber || "",
          street: p.street || "", lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
          brand: "", osm: (p.osm_key || "") + "=" + (p.osm_value || "") };
      });
      items.forEach((it) => { it.dist = dist(o, it); });
      return { items, ms: Date.now() - t0 };
    } catch (e) {
      if (attempt === 4) { console.log("photon: no answer for \"" + q + "\": " + (e.message || e)); return { items: null, ms: Date.now() - t0, error: String(e.message || e) }; }
      await sleep(2000 * (attempt + 1) * (attempt + 1));
    }
  }
}

function local(q, o) {
  const t0 = process.hrtime.bigint();
  const r = S.search(q, o, 20);
  return { items: r.items, ms: Number(process.hrtime.bigint() - t0) / 1e6, addressLike: r.addressLike };
}

const words = (s) => String(s || "").toLowerCase().replace(/['’.]/g, "");
const DIRS = { n: 1, s: 1, e: 1, w: 1, ne: 1, nw: 1, se: 1, sw: 1 };
// the direction the query asks for: "1400 S Lake Shore Dr" -> "s" (the word after the number)
function queryDir(q) {
  const t = S.tokens(q);
  return t.length > 2 && /^\d/.test(t[0]) && DIRS[t[1]] ? t[1] : null;
}
function addrOk(it, word, hn, dir) {
  if (!it) return false;
  const m = /^(\d+)/.exec(it.name) || (it.hn ? [0, it.hn] : null);
  const streetName = it.hn ? it.street : it.name;
  const street = words(streetName);
  if (!m || Math.abs(+m[1] - hn) > 60 || street.indexOf(word) < 0) return false;
  if (!dir) return true;
  // the street's own direction (first direction word of its name) must be the one asked for
  const st = S.tokens(String(streetName).replace(/^\s*\d+[a-z]?\s+/i, ""));
  const d = st.filter((x) => DIRS[x])[0];
  return d === dir;
}

(async () => {
  const buf = fs.readFileSync(process.argv[2]);
  const st = S.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const rows = [];
  const tally = { addr: { n: 0, l: 0, p: 0, agree: 0, both: 0 }, chain: { n: 0, l: 0, p: 0, near: 0, cmp: 0 },
    place: { n: 0, l: 0, p: 0 }, lms: [], pms: [], fair: { n: 0, l: 0, p: 0 }, na: 0 };
  // queries Photon answered: both sides counted on the same queries
  const fair = (P, lok, pok) => { if (process.env.NO_PHOTON === "1") return; if (!P.items) { tally.na++; return; } tally.fair.n++; if (lok) tally.fair.l++; if (pok) tally.fair.p++; };
  const fmt = (m) => (m == null || !isFinite(m) ? "-" : Math.round(m) + " m");

  const aFrom = POS[BM.addressFrom], pFrom = POS[BM.placeFrom];
  for (const [q, word, hn] of ADDRESSES) {
    const o = aFrom, L = local(q, o), P = await photon(q, o), dir = queryDir(q);
    const lt = L.items[0], pt = P.items && P.items.find((x) => x.hn);
    const lok = addrOk(lt, word, hn, dir), pok = addrOk(pt, word, hn, dir);
    const agree = lt && pt ? dist(lt, pt) : null;
    tally.addr.n++; if (lok) tally.addr.l++; if (pok) tally.addr.p++; fair(P, lok, pok);
    if (lok && pok) { tally.addr.both++; if (agree < 150) tally.addr.agree++; }
    tally.lms.push(L.ms); if (P.items) tally.pms.push(P.ms);
    rows.push(["address", q, aFrom.label, lok ? "yes" : "NO", lt ? lt.name : "-", P.items ? (pok ? "yes" : "NO") : "n/a",
      pt ? pt.name : "-", fmt(agree), L.ms.toFixed(1), P.items ? P.ms : "-"]);
    if (process.env.NO_PHOTON !== "1") await sleep(1100);
  }
  for (const [q, pos, re] of CHAINS) {
    const o = POS[pos], L = local(q, o), P = await photon(q, o);
    const lm = L.items.filter((x) => re.test(x.name) || re.test(x.sub || ""));
    const pm = P.items ? P.items.filter((x) => re.test(x.name)) : null;
    const lok = !!L.items[0] && (re.test(L.items[0].name) || re.test(L.items[0].sub || ""));
    const pok = !!(P.items && P.items[0] && re.test(P.items[0].name));
    const ld = lm.length ? lm[0].dist : null, pd = pm && pm.length ? Math.min(...pm.map((x) => x.dist)) : null;
    tally.chain.n++; if (lok) tally.chain.l++; if (pok) tally.chain.p++; fair(P, lok, pok);
    if (lok && pd != null) { tally.chain.cmp++; if (ld <= pd + 100) tally.chain.near++; }
    tally.lms.push(L.ms); if (P.items) tally.pms.push(P.ms);
    rows.push(["chain", q, POS[pos].label, lok ? "yes (" + lm.length + ")" : "NO", "nearest " + fmt(ld),
      P.items ? (pok ? "yes (" + pm.length + ")" : "NO") : "n/a", "nearest " + fmt(pd),
      ld != null && pd != null ? (ld <= pd + 100 ? "local nearer/equal" : "Photon nearer") : "-",
      L.ms.toFixed(1), P.items ? P.ms : "-"]);
    if (process.env.NO_PHOTON !== "1") await sleep(1100);
  }
  for (const [q, lat, lon, tol] of PLACES) {
    const o = pFrom, L = local(q, o), P = await photon(q, o), truth = { lat, lon };
    const lt = L.items[0], pt = P.items && P.items[0];
    const le = lt ? dist(lt, truth) : null, pe = pt ? dist(pt, truth) : null;
    const lok = le != null && le <= tol, pok = pe != null && pe <= tol;
    tally.place.n++; if (lok) tally.place.l++; if (pok) tally.place.p++; fair(P, lok, pok);
    tally.lms.push(L.ms); if (P.items) tally.pms.push(P.ms);
    rows.push(["place", q, pFrom.label, lok ? "yes" : "NO", lt ? lt.name + " (" + fmt(le) + " off)" : "-",
      P.items ? (pok ? "yes" : "NO") : "n/a", pt ? pt.name + " (" + fmt(pe) + " off)" : "-",
      lt && pt ? fmt(dist(lt, pt)) : "-", L.ms.toFixed(1), P.items ? P.ms : "-"]);
    if (!lok && lt) console.log("::notice::" + REGION + " place \"" + q + "\": local top " + lt.name + " at " +
      lt.lat.toFixed(5) + "," + lt.lon.toFixed(5) + (pt ? ", Photon top " + pt.name + " at " + pt.lat.toFixed(5) + "," + pt.lon.toFixed(5) : "") +
      " (expected " + lat + "," + lon + ")");
    if (process.env.NO_PHOTON !== "1") await sleep(1100);
  }

  const med = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const pct = (a, n) => n ? a + "/" + n + " (" + Math.round(100 * a / n) + "%)" : "-";
  const t = tally, noP = !t.pms.length;
  const summary = [
    ["Addresses (right number, street and N/S/E/W)", pct(t.addr.l, t.addr.n), noP ? "n/a" : pct(t.addr.p, t.addr.n),
      noP ? "-" : t.addr.agree + "/" + t.addr.both + " within 150 m of Photon"],
    ["Chains (top result is the chain)", pct(t.chain.l, t.chain.n), noP ? "n/a" : pct(t.chain.p, t.chain.n),
      noP ? "-" : "local nearest branch as near as Photon's nearest (±100 m): " + t.chain.near + "/" + t.chain.cmp],
    ["Places, landmarks, intersections, typos (top result at the real spot)", pct(t.place.l, t.place.n),
      noP ? "n/a" : pct(t.place.p, t.place.n), ""],
    ["Total", pct(t.addr.l + t.chain.l + t.place.l, t.addr.n + t.chain.n + t.place.n),
      noP ? "n/a" : pct(t.addr.p + t.chain.p + t.place.p, t.addr.n + t.chain.n + t.place.n), ""],
    ["Only the queries Photon answered", pct(t.fair.l, t.fair.n), noP ? "n/a" : pct(t.fair.p, t.fair.n),
      t.na ? t.na + " queries Photon did not answer (rate limit or error)" : "Photon answered every query"],
    ["Median latency", med(t.lms).toFixed(1) + " ms (on device, no network)", noP ? "n/a" : med(t.pms) + " ms (network round trip)", ""],
  ];

  console.log("Index: " + (buf.length / 1048576).toFixed(2) + " MB " + JSON.stringify(st));
  console.log("\n=== SEARCH BENCHMARK SUMMARY " + REGION + " (local index vs Photon) ===");
  for (const r of summary) console.log(r[0].padEnd(70) + " local " + String(r[1]).padEnd(34) + " photon " + String(r[2]).padEnd(16) + " " + r[3]);
  console.log("\n=== PER QUERY ===");
  for (const r of rows) console.log(r.map((c) => String(c)).join(" | "));

  if (process.argv[3]) {
    const esc = (s) => String(s).replace(/\|/g, "\\|");
    let md = "# Search benchmark " + REG.name + ": local index vs Photon\n\n";
    md += "Generated by `gps-maps/tests/search-benchmark.js` in CI (" + new Date().toISOString().slice(0, 10) + ").\n\n";
    md += "* **Local**: the in-browser index (`data/" + REGION + "-search.gms`, " + (buf.length / 1048576).toFixed(2) + " MB gzip: " +
      st.streets + " streets, " + st.addresses + " addresses, " + st.places + " places, " + st.intersections + " intersections), " +
      "searched exactly as the app does it, with the user position used only on the device.\n";
    md += "* **Photon**: photon.komoot.io queried from the CI runner with the " + REG.name + " box *and* the test position as a " +
      "location bias (Photon at its best; the app itself never sends Photon a location).\n";
    md += "* Addresses are searched from " + aFrom.label + ", places from " + pFrom.label + ", chains from the position listed. " +
      "An address only counts with the right number, street and direction (N/S/E/W).\n\n";
    md += "## Summary\n\n| Category | Local | Photon | Notes |\n|---|---|---|---|\n";
    for (const r of summary) md += "| " + r.map(esc).join(" | ") + " |\n";
    md += "\n## Per query\n\n| Type | Query | From | Local found | Local top | Photon found | Photon top | Local↔Photon | Local ms | Photon ms |\n";
    md += "|---|---|---|---|---|---|---|---|---|---|\n";
    for (const r of rows) md += "| " + r.map(esc).join(" | ") + " |\n";
    fs.writeFileSync(process.argv[3], md);
    console.log("\nwrote " + process.argv[3]);
  }
})();
