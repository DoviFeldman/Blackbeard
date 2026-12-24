/* Draws the depth bands / rings that follow the shore in some themes (themes.js), as map tiles.
 * They are decoration, not measured depths: the distance to the nearest shore in metres.
 *
 * For a tile at zoom z it takes the water shapes of the map tile two zooms up (the same
 * OpenFreeMap tiles as the map; 12 at most, so few files), turns them into a grid of
 * distances to the shore (padded with the neighbour tiles, so rings cross tile edges without
 * a seam), keeps that grid, and colours the requested tile from it.
 * in:  { id, z, x, y, size, bands: [[colour, metres, line width]], contour: [colour, width], tilejson } or { cancel: id }
 * out: { id, size, pixels: ArrayBuffer (RGBA) } or { id, error }
 */
"use strict";
const N = 1024;          // grid cells per map tile side
const MARGIN = 24;       // cells drawn around a tile (tiles carry a small buffer)
const MAX_M = 1250;      // furthest ring
const cancelled = new Set();
let queue = [], busy = false;

self.onmessage = (e) => {
  if (e.data.cancel) { cancelled.add(e.data.cancel); return; }
  queue.push(e.data);
  if (!busy) run();
};
async function run() {
  busy = true;
  while (queue.length) {
    const job = queue.pop(); // newest first: what is on the screen now
    if (cancelled.delete(job.id)) continue;
    try {
      const px = await draw(job);
      self.postMessage({ id: job.id, size: job.size, pixels: px }, [px]);
    } catch (err) { self.postMessage({ id: job.id, error: String(err && err.message || err) }); }
    await new Promise((r) => setTimeout(r, 0)); // let cancels in
  }
  cancelled.clear();
  busy = false;
}

// ---------- water shapes of a vector tile (minimal Mapbox Vector Tile reader) ----------
const templates = {};
function template(url) {
  if (!templates[url]) {
    templates[url] = fetch(url).then((r) => { if (!r.ok) throw new Error("tiles " + r.status); return r.json(); }).then((j) => j.tiles[0]);
    templates[url].catch(() => { delete templates[url]; });
  }
  return templates[url];
}
function reader(b) {
  let p = 0;
  const varint = () => { let r = 0, s = 1, c; do { c = b[p++]; r += (c & 127) * s; s *= 128; } while (c > 127); return r; };
  return {
    // calls f(field, value) for each field; value: number or bytes
    each(f) {
      while (p < b.length) {
        const t = varint(), w = t & 7;
        if (w === 0) f(t >> 3, varint());
        else if (w === 2) { const n = varint(); f(t >> 3, b.subarray(p, p + n)); p += n; }
        else if (w === 5) p += 4;
        else if (w === 1) p += 8;
        else throw new Error("bad tile");
      }
    },
    ints() { const o = []; while (p < b.length) o.push(varint()); return o; }
  };
}
function waterRings(bytes) {
  const rings = [];
  reader(bytes).each((f, layer) => {
    if (f !== 3) return;
    let name = "", extent = 4096; const feats = [];
    reader(layer).each((k, v) => { if (k === 1) name = String.fromCharCode.apply(null, v); else if (k === 5) extent = v; else if (k === 2) feats.push(v); });
    if (name !== "water") return;
    feats.forEach((ft) => {
      let type = 0, geom = null;
      reader(ft).each((k, v) => { if (k === 3) type = v; else if (k === 4) geom = v; });
      if (type !== 3 || !geom) return;
      const g = reader(geom).ints(), s = N / extent;
      let x = 0, y = 0, ring = null;
      for (let i = 0; i < g.length;) {
        const cmd = g[i] & 7, n = g[i++] >> 3;
        if (cmd === 7) { rings.push(ring); continue; }
        for (let k = 0; k < n; k++) {
          const a = g[i++], c = g[i++];
          x += (a % 2 ? -(a + 1) / 2 : a / 2); y += (c % 2 ? -(c + 1) / 2 : c / 2);
          if (cmd === 1) ring = [x * s, y * s]; else ring.push(x * s, y * s);
        }
      }
    });
  });
  return rings;
}

// ---------- share of water in each cell (exact areas, holes included) ----------
function coverage(rings) {
  const W = N + 2 * MARGIN, acc = new Float32Array(W * W + W);
  const edge = (x0, y0, x1, y1) => {
    if (y0 === y1) return;
    let dir = 1;
    if (y0 > y1) { dir = -1; let t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; }
    if (y1 <= 0 || y0 >= W) return;
    const dxdy = (x1 - x0) / (y1 - y0);
    let x = x0;
    if (y0 < 0) { x -= y0 * dxdy; y0 = 0; }
    const yEnd = Math.min(W, Math.ceil(y1));
    for (let y = Math.floor(y0); y < yEnd; y++) {
      const row = y * W, dy = Math.min(y + 1, y1) - Math.max(y, y0), xn = x + dxdy * dy, d = dy * dir;
      let a = Math.min(x, xn), b = Math.max(x, xn);
      x = xn;
      a = Math.max(0, Math.min(W - 0.001, a)); b = Math.max(0, Math.min(W - 0.001, b));
      const a0 = Math.floor(a), b1 = Math.ceil(b);
      if (b1 <= a0 + 1) {
        const xm = 0.5 * (a + b) - a0;
        acc[row + a0] += d - d * xm; acc[row + a0 + 1] += d * xm;
      } else {
        const s = 1 / (b - a), xf = a - a0, am0 = 0.5 * s * (1 - xf) * (1 - xf), xf1 = b - b1 + 1, am = 0.5 * s * xf1 * xf1;
        acc[row + a0] += d * am0;
        if (b1 === a0 + 2) acc[row + a0 + 1] += d * (1 - am0 - am);
        else {
          const a1 = s * (1.5 - xf);
          acc[row + a0 + 1] += d * (a1 - am0);
          for (let xi = a0 + 2; xi < b1 - 1; xi++) acc[row + xi] += d * s;
          acc[row + b1 - 1] += d * (1 - (a1 + (b1 - a0 - 3) * s) - am);
        }
        acc[row + b1] += d * am;
      }
    }
  };
  rings.forEach((r) => {
    const n = r.length;
    for (let i = 0; i < n; i += 2) { const j = (i + 2) % n; edge(r[i] + MARGIN, r[i + 1] + MARGIN, r[j] + MARGIN, r[j + 1] + MARGIN); }
  });
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    let s = 0;
    const row = (y + MARGIN) * W;
    for (let x = 0; x < MARGIN; x++) s += acc[row + x];
    for (let x = 0; x < N; x++) { s += acc[row + MARGIN + x]; out[y * N + x] = Math.min(1, Math.abs(s)); }
  }
  return out;
}

// ---------- caches ----------
function lru(max) {
  const m = new Map();
  return (key, make) => {
    let v = m.get(key);
    if (v) m.delete(key);
    else { v = make(); v.catch(() => m.delete(key)); }
    m.set(key, v);
    if (m.size > max) m.delete(m.keys().next().value);
    return v;
  };
}
const covers = lru(12), fields = lru(6);

// null: no water in the tile
function cover(tpl, z, x, y) {
  const n = Math.pow(2, z);
  if (y < 0 || y >= n) return Promise.resolve(null);
  x = (x + n) % n;
  return covers(z + "/" + x + "/" + y, async () => {
    const r = await fetch(tpl.replace("{z}", z).replace("{x}", x).replace("{y}", y));
    if (r.status === 404 || r.status === 204) return null;
    if (!r.ok) throw new Error("tile " + r.status);
    const rings = waterRings(new Uint8Array(await r.arrayBuffer()));
    return rings.length ? coverage(rings) : null;
  });
}

// ---------- distance to the shore ----------
function edt1d(grid, offset, stride, n, f, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -1e20; z[1] = 1e20; f[0] = grid[offset];
  for (let q = 1; q < n; q++) {
    f[q] = grid[offset + q * stride];
    const q2 = q * q;
    let s;
    do { const r = v[k]; s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k], qr = q - r;
    grid[offset + q * stride] = f[r] + qr * qr;
  }
}
const metresPerTile = (z, y) => {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / Math.pow(2, z))));
  return 40075016.686 * Math.cos(lat) / Math.pow(2, z);
};
// { pad, W, d: metres to the shore per cell (N + 2 pad square) } or null when the tile has no water
function field(tpl, z, x, y) {
  return fields(z + "/" + x + "/" + y, async () => {
    const mid = await cover(tpl, z, x, y);
    if (!mid) return null;
    const cell = metresPerTile(z, y) / N, pad = Math.min(N, Math.ceil(MAX_M / cell) + 2), W = N + 2 * pad;
    const g = new Float32Array(W * W).fill(1e10);
    const jobs = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      // a neighbour that cannot be loaded (offline) counts as open water
      jobs.push((dx || dy ? cover(tpl, z, x + dx, y + dy).catch(() => undefined) : Promise.resolve(mid)).then((c) => {
        if (c === undefined) return;
        const x0 = Math.max(0, pad + dx * N), x1 = Math.min(W, pad + (dx + 1) * N), y0 = Math.max(0, pad + dy * N), y1 = Math.min(W, pad + (dy + 1) * N);
        for (let gy = y0; gy < y1; gy++) for (let gx = x0; gx < x1; gx++) {
          const a = c ? c[(gy - pad - dy * N) * N + gx - pad - dx * N] : 0;
          if (a < 0.999) g[gy * W + gx] = a > 0.5 ? (a - 0.5) * (a - 0.5) : 0;
        }
      }));
    }
    await Promise.all(jobs);
    const f = new Float64Array(W), v = new Uint16Array(W), zz = new Float64Array(W + 1);
    for (let i = 0; i < W; i++) edt1d(g, i, W, W, f, v, zz);
    for (let i = 0; i < W; i++) edt1d(g, i * W, 1, W, f, v, zz);
    for (let i = 0; i < g.length; i++) g[i] = Math.sqrt(g[i]) * cell;
    return { pad, W, d: g };
  });
}

// ---------- colours ----------
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));
// colour for each distance, in steps of a quarter pixel
function palette(job, mpp) {
  const step = mpp / 4, n = Math.ceil(MAX_M / step) + 2, out = new Uint32Array(n), dv = new DataView(out.buffer), scale = job.size / 512;
  let list = [], last = 0;
  // rings that would run together at this zoom are left out
  job.bands.slice(1).forEach((b) => { const gap = job.contour ? 3.2 * scale * mpp : 0; if (b[1] - last >= gap) { list.push(b); last = b[1]; } });
  const cols = [rgb(job.bands[0][0])].concat(list.map((b) => rgb(b[0]))), line = job.contour && rgb(job.contour[0]);
  for (let i = 0; i < n; i++) {
    const d = i * step;
    let c = cols[0], a = 0;
    for (let k = 0; k < list.length; k++) {
      const t = Math.max(0, Math.min(1, (d - list[k][1]) / mpp + 0.5));
      if (t <= 0) break;
      c = k === 0 ? cols[1] : [0, 1, 2].map((j) => c[j] + (cols[k + 1][j] - c[j]) * t);
      a = k === 0 ? t : 1;
    }
    if (line) for (let k = 0; k < list.length; k++) {
      const w = (list[k][2] || job.contour[1]) * scale, t = Math.min(1, w) * Math.max(0, Math.min(1, Math.max(1, w) / 2 + 0.5 - Math.abs(d - list[k][1]) / mpp));
      if (t > 0) { const na = t + a * (1 - t); c = [0, 1, 2].map((j) => (line[j] * t + c[j] * a * (1 - t)) / na); a = na; }
    }
    dv.setUint8(i * 4, c[0]); dv.setUint8(i * 4 + 1, c[1]); dv.setUint8(i * 4 + 2, c[2]); dv.setUint8(i * 4 + 3, a * 255);
  }
  return { out, step, n };
}

async function draw(job) {
  const S = job.size, px = new Uint32Array(S * S);
  const pz = Math.min(12, job.z - 2), k = Math.pow(2, job.z - pz), tx = Math.floor(job.x / k), ty = Math.floor(job.y / k);
  const fl = await field(await template(job.tilejson), pz, tx, ty);
  if (!fl) return px.buffer;
  const p = palette(job, metresPerTile(job.z, job.y) / S), lut = p.out, max = p.n - 1, inv = 1 / p.step;
  const d = fl.d, W = fl.W, s = N / k / S, ox = fl.pad + (job.x - tx * k) * N / k + s / 2 - 0.5, oy = fl.pad + (job.y - ty * k) * N / k + s / 2 - 0.5;
  for (let y = 0; y < S; y++) {
    const gy = oy + y * s, y0 = Math.floor(gy), fy = gy - y0, row = y0 * W;
    for (let x = 0; x < S; x++) {
      const gx = ox + x * s, x0 = Math.floor(gx), i = row + x0, a = d[i], b = d[i + 1], c = d[i + W], e = d[i + W + 1];
      if (a === 0 && b === 0 && c === 0 && e === 0) continue;
      const fx = gx - x0, v = (a + (b - a) * fx) * (1 - fy) + (c + (e - c) * fx) * fy, q = v * inv;
      px[y * S + x] = lut[q < max ? q | 0 : max];
    }
  }
  return px.buffer;
}
