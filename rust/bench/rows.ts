// The clouds' block a row at a time in TypeScript: noise.rs's `Row64` written back. It says how much of the gain is the loop and how
// much is the language. The same bytes as `shapeNoise`.
const hash = (x: number, y: number, z: number, s: number): number => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ Math.imul(s + 1, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
function points(cells: number, seed: number): Float32Array {
  const p = new Float32Array(cells ** 3 * 3)
  for (let z = 0, o = 0; z < cells; z++) for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++, o += 3) { p[o] = x + hash(x, y, z, seed); p[o + 1] = y + hash(x, y, z, seed + 1); p[o + 2] = z + hash(x, y, z, seed + 2) }
  return p
}
function bytes(v: Float32Array): Uint8Array {
  const some = Float32Array.from({ length: 4096 }, (_, i) => v[Math.floor(((i + 0.5) / 4096) * v.length)]).sort(), lo = some[123], hi = some[3972], out = new Uint8Array(v.length)
  for (let i = 0; i < v.length; i++) out[i] = Math.min(255, Math.max(0, Math.round((255 * (v[i] - lo)) / (hi - lo || 1))))
  return out
}
function worleyRow(n: number, cells: number, seed: number) {
  const p = points(cells, seed), near = new Float64Array(81), at = Float64Array.from({ length: n }, (_, x) => ((x + 0.5) / n) * cells)
  return (y: number, z: number, out: Float64Array) => {
    y *= cells; z *= cells
    const iy = Math.floor(y), iz = Math.floor(z)
    for (let x = 0; x < n;) {
      const ix = Math.floor(at[x])
      for (let k = -1, q = 0; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++, q += 3) {
        const cx = ix + i, cy = iy + j, cz = iz + k, wx = (cx + cells) % cells, wy = (cy + cells) % cells, wz = (cz + cells) % cells, o = ((wz * cells + wy) * cells + wx) * 3, dy = p[o + 1] + cy - wy - y, dz = p[o + 2] + cz - wz - z
        near[q] = p[o] + cx - wx; near[q + 1] = dy * dy; near[q + 2] = dz * dz
      }
      for (; x < n && at[x] < ix + 1; x++) {
        const X = at[x]
        let best = 1
        for (let q = 0; q < 81; q += 3) { const dx = near[q] - X, d = dx * dx + near[q + 1] + near[q + 2]; if (d < best) best = d }
        out[x] = 1 - Math.sqrt(best)
      }
    }
  }
}
function valueRow(n: number, cells: number, seed: number) {
  const at = Float64Array.from({ length: n }, (_, x) => ((x + 0.5) / n) * cells), ease = at.map((X) => fade(X - Math.floor(X)))
  return (y: number, z: number, out: Float64Array) => {
    y *= cells; z *= cells
    const iy = Math.floor(y), iz = Math.floor(z), v = fade(y - iy), w = fade(z - iz), y0 = iy % cells, y1 = (iy + 1) % cells, z0 = iz % cells, z1 = (iz + 1) % cells
    for (let x = 0; x < n;) {
      const ix = Math.floor(at[x]), x0 = ix % cells, x1 = (ix + 1) % cells
      const a = hash(x0, y0, z0, seed), b = hash(x0, y1, z0, seed), c = hash(x0, y0, z1, seed), d = hash(x0, y1, z1, seed), A = hash(x1, y0, z0, seed) - a, B = hash(x1, y1, z0, seed) - b, C = hash(x1, y0, z1, seed) - c, D = hash(x1, y1, z1, seed) - d
      for (; x < n && at[x] < ix + 1; x++) {
        const u = ease[x], p = a + A * u, q = c + C * u, f = p + (b + B * u - p) * v, g = q + (d + D * u - q) * v
        out[x] = f + (g - f) * w
      }
    }
  }
}
export function shapeRows(n = 128): Uint8Array {
  const w = [worleyRow(n, 7, 11), worleyRow(n, 15, 23), worleyRow(n, 31, 37)], v = [[4, 5], [9, 7], [5, 41], [10, 42], [20, 43], [39, 44], [63, 45]].map(([c, s]) => valueRow(n, c, s)), t = Array.from({ length: 10 }, () => new Float64Array(n)), lumps = new Float32Array(n ** 3), rags = new Float32Array(n ** 3)
  for (let z = 0, o = 0; z < n; z++) for (let y = 0; y < n; y++, o += n) {
    w.forEach((f, i) => f((y + 0.5) / n, (z + 0.5) / n, t[i]))
    v.forEach((f, i) => f((y + 0.5) / n, (z + 0.5) / n, t[i + 3]))
    const [a, b, c, d, e, f, g, h, i, j] = t
    for (let x = 0; x < n; x++) { lumps[o + x] = 0.5 * a[x] + 0.3 * b[x] + 0.2 * c[x] + 0.2 * d[x] + 0.12 * e[x]; rags[o + x] = 0.4 * f[x] + 0.26 * g[x] + 0.17 * h[x] + 0.1 * i[x] + 0.07 * j[x] }
  }
  const l = bytes(lumps), r = bytes(rags), out = new Uint8Array(n ** 3 * 2)
  for (let o = 0; o < l.length; o++) { out[o * 2] = l[o]; out[o * 2 + 1] = r[o] }
  return out
}
