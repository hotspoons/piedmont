// The shapes clouds are cut from: two tiling blocks of noise and one tiling map. Made here rather than
// shipped, in a worker (noise.worker.ts), once a page. Everything tiles, so wind can carry it for ever.

/** voxels a side */
export const SHAPE_N = 128
export const DETAIL_N = 32
/** texels a side of the map of where cloud stands */
export const FIELD_N = 512
/** metres a side. Each divides the one before it, so one offset wraps all three together */
export const FIELD_M = 48_000
export const SHAPE_M = 3_200
export const DETAIL_M = 400

const hash = (x: number, y: number, z: number, s: number): number => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ Math.imul(s + 1, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

/** one random point a cell: `cells` cells a side of a unit cube that repeats */
function points(cells: number, seed: number): Float32Array {
  const p = new Float32Array(cells ** 3 * 3)
  for (let z = 0, o = 0; z < cells; z++) for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++, o += 3) {
    p[o] = x + hash(x, y, z, seed)
    p[o + 1] = y + hash(x, y, z, seed + 1)
    p[o + 2] = z + hash(x, y, z, seed + 2)
  }
  return p
}

/** 1 on a cell's point, 0 a cell away: packed round lumps, which is what a cumulus top is made of */
function worley(p: Float32Array, cells: number, x: number, y: number, z: number): number {
  const X = x * cells, Y = y * cells, Z = z * cells
  const ix = Math.floor(X), iy = Math.floor(Y), iz = Math.floor(Z)
  let best = 1
  for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ix + i, cy = iy + j, cz = iz + k
    const wx = (cx + cells) % cells, wy = (cy + cells) % cells, wz = (cz + cells) % cells
    const o = ((wz * cells + wy) * cells + wx) * 3
    const dx = p[o] + cx - wx - X, dy = p[o + 1] + cy - wy - Y, dz = p[o + 2] + cz - wz - Z
    const d = dx * dx + dy * dy + dz * dz
    if (d < best) best = d
  }
  return 1 - Math.sqrt(best)
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
/** smooth noise on a repeating lattice, 0 to 1 */
function value(cells: number, seed: number, x: number, y: number, z: number): number {
  const X = x * cells, Y = y * cells, Z = z * cells
  const ix = Math.floor(X), iy = Math.floor(Y), iz = Math.floor(Z)
  const u = fade(X - ix), v = fade(Y - iy), w = fade(Z - iz)
  const x0 = ix % cells, x1 = (ix + 1) % cells, y0 = iy % cells, y1 = (iy + 1) % cells, z0 = iz % cells, z1 = (iz + 1) % cells
  const row = (yy: number, zz: number) => { const a = hash(x0, yy, zz, seed); return a + (hash(x1, yy, zz, seed) - a) * u }
  const face = (zz: number) => { const a = row(y0, zz); return a + (row(y1, zz) - a) * v }
  const a = face(z0)
  return a + (face(z1) - a) * w
}

/** As bytes, all but the outer three in a hundred stretched over 0 to 1: the few extremes would leave the rest without contrast. */
function bytes(v: Float32Array): Uint8Array {
  const some = Float32Array.from({ length: 4096 }, (_, i) => v[Math.floor(((i + 0.5) / 4096) * v.length)]).sort()
  const lo = some[123], hi = some[3972]
  const out = new Uint8Array(v.length)
  for (let i = 0; i < v.length; i++) out[i] = Math.min(255, Math.max(0, Math.round((255 * (v[i] - lo)) / (hi - lo || 1))))
  return out
}

/**
 * Two bytes a voxel. The big lumps: three sizes of cell, joined up by a smooth noise so they do not read as
 * cells. And rags: smooth noise on five scales, with nothing round in it. Tops are made of the first;
 * undersides and torn edges of the second, or they hang in balloons.
 */
export function shapeNoise(n = SHAPE_N): Uint8Array {
  const a = points(7, 11), b = points(15, 23), c = points(31, 37)
  const v = new Float32Array(n ** 3), rags = new Float32Array(n ** 3)
  for (let z = 0, o = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, o++) {
    const X = (x + 0.5) / n, Y = (y + 0.5) / n, Z = (z + 0.5) / n
    const lumps = 0.5 * worley(a, 7, X, Y, Z) + 0.3 * worley(b, 15, X, Y, Z) + 0.2 * worley(c, 31, X, Y, Z)
    v[o] = lumps + 0.2 * value(4, 5, X, Y, Z) + 0.12 * value(9, 7, X, Y, Z)
    rags[o] = 0.4 * value(5, 41, X, Y, Z) + 0.26 * value(10, 42, X, Y, Z) + 0.17 * value(20, 43, X, Y, Z) + 0.1 * value(39, 44, X, Y, Z) + 0.07 * value(63, 45, X, Y, Z)
  }
  const l = bytes(v), t = bytes(rags), out = new Uint8Array(n ** 3 * 2)
  for (let o = 0; o < l.length; o++) { out[o * 2] = l[o]; out[o * 2 + 1] = t[o] }
  return out
}

/**
 * For the edges, four bytes a voxel: small lumps, and a direction to pull them in. The pull is the curl
 * of a smooth noise, so it swirls and never bunches up: what torn cloud does as it dries out.
 */
export function detailNoise(n = DETAIL_N): Uint8Array {
  const a = points(3, 51), b = points(7, 67)
  const lumps = new Float32Array(n ** 3), pull = new Float32Array(n ** 3 * 3), out = new Uint8Array(n ** 3 * 4)
  const e = 1 / n, at = (s: number, x: number, y: number, z: number) => value(4, s, x + 1, y + 1, z + 1)
  for (let z = 0, o = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, o++) {
    const X = (x + 0.5) / n, Y = (y + 0.5) / n, Z = (z + 0.5) / n
    lumps[o] = 0.62 * worley(a, 3, X, Y, Z) + 0.38 * worley(b, 7, X, Y, Z)
    const dx = (s: number) => at(s, X + e, Y, Z) - at(s, X - e, Y, Z)
    const dy = (s: number) => at(s, X, Y + e, Z) - at(s, X, Y - e, Z)
    const dz = (s: number) => at(s, X, Y, Z + e) - at(s, X, Y, Z - e)
    pull[o * 3] = dy(83) - dz(82)
    pull[o * 3 + 1] = dz(81) - dx(83)
    pull[o * 3 + 2] = dx(82) - dy(81)
  }
  const l = bytes(lumps)
  let most = 1e-6
  for (const v of pull) most = Math.max(most, Math.abs(v))
  for (let o = 0; o < l.length; o++) {
    out[o * 4] = l[o]
    for (let c = 0; c < 3; c++) out[o * 4 + 1 + c] = Math.round(127.5 + (127.5 * pull[o * 3 + c]) / most)
  }
  return out
}

/**
 * Each value replaced by its place in the order, 0 to 1. The share of the map above 1 - c is then c
 * exactly, so a cover of three oktas is three oktas whatever the noise under it.
 */
export function ranked(v: Float32Array): Float32Array {
  const order = new Uint32Array(v.length)
  for (let i = 0; i < order.length; i++) order[i] = i
  order.sort((a, b) => v[a] - v[b])
  const out = new Float32Array(v.length)
  for (let i = 0; i < order.length; i++) out[order[i]] = (i + 0.5) / order.length
  return out
}

/**
 * Where cloud stands, four numbers a texel: how far inside a heap (cumulus) it is, metres; the sheets (stratus),
 * ranked; how tall a heap stands here, metres; and the cells of a broken deck, ranked. The metres are what lets
 * the noise eat the same bite out of every side. `levels` says how far inside one must be for a given cover.
 *
 * A heap is a family: a few to thirty domes thrown together, the tallest in the middle, on one patch of rising
 * air. Families come in all sizes, few large and many small as they are counted from satellites, gathered
 * into groups by a slow noise, because a fair sky is crowded here and empty there.
 */
export function cloudField(n = FIELD_N, metres = FIELD_M): { field: Float32Array; levels: Float32Array } {
  const heap = new Float32Array(n * n), sheet = new Float32Array(n * n), tall = new Float32Array(n * n), cells = new Float32Array(n * n)
  const big = points(19, 131), small = points(47, 137)
  for (let y = 0, o = 0; y < n; y++) for (let x = 0; x < n; x++, o++) {
    const X = (x + 0.5) / n, Y = (y + 0.5) / n
    let s = 0, a = 0.5
    for (let k = 0, c = 6; k < 5; k++, c *= 2, a *= 0.55) s += a * value(c, 101 + k, X, Y, 0)
    sheet[o] = s
    heap[o] = -900 + 300 * s
    // the cells of a broken deck, a mile or two across, bent out of round, smaller ones among them
    const bx = X + 0.03 * (value(17, 141, X, Y, 0) - 0.5) + 0.012 * (value(53, 142, X, Y, 0) - 0.5), by = Y + 0.03 * (value(17, 143, X, Y, 0) - 0.5) + 0.012 * (value(53, 144, X, Y, 0) - 0.5)
    const wx = bx - Math.floor(bx), wy = by - Math.floor(by)
    cells[o] = 0.42 * worley(big, 19, wx, wy, 0.4) + 0.26 * worley(small, 47, wx, wy, 0.4) + 0.25 * s
  }
  const px = metres / n, count = Math.round((metres / 1000) ** 2 * 0.62)
  for (let i = 0; i < count; i++) {
    const h = (k: number) => hash(i, k, 0, 7)
    const cx = h(1), cy = h(2)
    const crowd = 0.6 * value(5, 201, cx, cy, 0) + 0.4 * value(13, 203, cx, cy, 0)
    if (h(3) > (crowd - 0.3) * 3.2) continue
    // 200 m to 1.6 km from the middle of a family to its edge, falling off as a power of the size
    const R = 200 * (1 - h(4) * 0.965) ** -0.62
    const long = 1 + 1.1 * h(5), turn = Math.PI * h(6), c = Math.cos(turn), s = Math.sin(turn)
    const vigour = 0.55 + 0.75 * h(7)
    const kids = Math.min(34, 2 + Math.round(2.4 * (R / 200) ** 1.35))
    for (let j = 0; j < kids; j++) {
      const g = (k: number) => hash(i, j, k, 9)
      const off = Math.sqrt(g(1)) * 0.95, way = 2 * Math.PI * g(2)
      const u0 = Math.cos(way) * off * R * long, w0 = Math.sin(way) * off * R
      const r = R * (0.24 + 0.4 * g(3) ** 1.5) * (1.15 - 0.55 * off)
      // no taller than it is wide, all told: a small one is a flat scrap, a big one a hill with turrets
      const top = Math.min(1500, (r + R * 0.4 * (1 - off * off)) * vigour * (0.7 + 0.6 * g(4)))
      const kx = cx * n + (u0 * c - w0 * s) / px, ky = cy * n + (u0 * s + w0 * c) / px, K = Math.ceil((r + 500) / px)
      const ox = Math.floor(kx), oy = Math.floor(ky)
      for (let b = -K; b <= K; b++) for (let a = -K; a <= K; a++) {
        const d = (Math.hypot(ox + a + 0.5 - kx, oy + b + 0.5 - ky) * px) / r
        const o = ((oy + b + 4 * n) % n) * n + ((ox + a + 4 * n) % n)
        heap[o] = Math.max(heap[o], r * (1 - d))
        if (d < 1) tall[o] = Math.max(tall[o], top * Math.sqrt(1 - d * d))
      }
    }
  }
  const f = ranked(sheet), k = ranked(cells), field = new Float32Array(n * n * 4)
  for (let i = 0; i < f.length; i++) { field[i * 4] = heap[i]; field[i * 4 + 1] = f[i]; field[i * 4 + 2] = tall[i]; field[i * 4 + 3] = k[i] }
  const order = heap.sort()
  const levels = Float32Array.from({ length: 65 }, (_, i) => order[Math.min(order.length - 1, Math.floor((1 - i / 64) * order.length))])
  return { field, levels }
}
