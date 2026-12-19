// Write a JSCAD geometry as a binary STL here and a copy in ~/Downloads.
//
// JSCAD's booleans can leave "T-junctions": a corner of one triangle sitting
// in the middle of a neighbour's edge. The shape is fine, but slicers see
// those edges as open and report errors. Before writing, every triangle edge
// that has another vertex lying on it is split at that vertex, which makes
// the mesh watertight.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { geometries, modifiers } = require("@jscad/modeling");

const EPS = 1e-3;     // points closer than this are the same point
const T_TOL = EPS;    // a point this close to an edge counts as lying on it

function triangles(geom) {
  const tris = [];
  // Same first step as JSCAD's own STL writer: snap and triangulate.
  const g = modifiers.generalize({ snap: true, triangulate: true }, geom);
  for (const poly of geometries.geom3.toPolygons(g)) {
    const v = poly.vertices;
    for (let i = 1; i + 1 < v.length; i++) tris.push([v[0], v[i], v[i + 1]]);
  }
  return tris;
}

// Merge points closer than EPS into one, so seams computed slightly
// differently on each side line up exactly.
function weld(tris) {
  const grid = new Map();
  const cellOf = (p) => p.map((c) => Math.floor(c / EPS));
  function rep(p) {
    const c = cellOf(p);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const q of grid.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`) || []) {
        if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < EPS) return q;
      }
    }
    const k = c.join(",");
    if (!grid.has(k)) grid.set(k, []);
    const q = [p[0], p[1], p[2]];
    grid.get(k).push(q);
    return q;
  }
  return tris.map((t) => t.map(rep)).filter(([a, b, c]) => a !== b && b !== c && a !== c);
}

// Drop zero-area slivers (all three points in a line). Their neighbours get
// split at the middle point by fixTJunctions, so no gap is left behind.
function area2(a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
}
const noSlivers = (tris) => tris.filter(([a, b, c]) => {
  const longest = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]), Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]));
  return area2(a, b, c) / longest > EPS / 10;   // height of the triangle above its longest edge
});

// Split edges at vertices that lie on them (repeat until nothing changes).
function fixTJunctions(tris) {
  const cell = 2;
  const grid = new Map();
  const seen = new Set();
  for (const t of tris) for (const p of t) {
    if (seen.has(p)) continue;
    seen.add(p);
    const g = p.map((c) => Math.floor(c / cell)).join(",");
    if (!grid.has(g)) grid.set(g, []);
    grid.get(g).push(p);
  }

  function onEdge(a, b) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...d);
    if (len < 2 * EPS) return [];
    const lo = [0, 1, 2].map((i) => Math.floor((Math.min(a[i], b[i]) - EPS) / cell));
    const hi = [0, 1, 2].map((i) => Math.floor((Math.max(a[i], b[i]) + EPS) / cell));
    const hits = [];
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      for (const p of grid.get(`${x},${y},${z}`) || []) {
        if (p === a || p === b) continue;
        const along = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / len;
        if (along <= EPS || along >= len - EPS) continue;
        const t = along / len;
        const off = Math.hypot(a[0] + d[0] * t - p[0], a[1] + d[1] * t - p[1], a[2] + d[2] * t - p[2]);
        if (off < T_TOL) hits.push([t, p]);
      }
    }
    return hits.sort((m, n) => m[0] - n[0]).map((h) => h[1]);
  }

  let work = tris, changed = true, rounds = 0;
  while (changed && rounds++ < 20) {
    changed = false;
    const out = [];
    for (const t of work) {
      let split = null;
      for (let e = 0; e < 3 && !split; e++) {
        const a = t[e], b = t[(e + 1) % 3], c = t[(e + 2) % 3];
        const mids = onEdge(a, b);
        if (mids.length) {
          const chain = [a, ...mids, b];
          split = [];
          for (let i = 0; i + 1 < chain.length; i++) split.push([chain[i], chain[i + 1], c]);
        }
      }
      if (split) { out.push(...split); changed = true; } else out.push(t);
    }
    work = out;
  }
  return work;
}

function toBinaryStl(tris) {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write("JSCAD, T-junctions fixed", 0);
  buf.writeUInt32LE(tris.length, 80);
  let o = 84;
  for (const [a, b, c] of tris) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    for (const x of [n[0] / l, n[1] / l, n[2] / l, ...a, ...b, ...c]) { buf.writeFloatLE(x, o); o += 4; }
    o += 2;
  }
  return buf;
}

function writeStl(name, geom) {
  const data = toBinaryStl(noSlivers(fixTJunctions(noSlivers(weld(triangles(geom))))));
  const here = path.join(__dirname, name);
  fs.writeFileSync(here, data);
  const dl = path.join(os.homedir(), "Downloads");
  const copies = [here];
  if (fs.existsSync(dl)) {
    fs.writeFileSync(path.join(dl, name), data);
    copies.push(path.join(dl, name));
  }
  console.log(`Wrote ${copies.join("\n  and ")}`);
}

module.exports = { writeStl };
