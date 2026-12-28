// THE GROUND DRAWN FINELY ALONG A STREAM. The finest terrain tile is a lattice of 12 m cells, which cannot hold a
// 6 m stream at all. Along the streams those cells are taken out of the tile and drawn again as a finer grid on the
// true ground (streambed.ts), in blocks of BLOCK × BLOCK cells so that only what is near the eye is made.
//
// No cracks and no second sheet to sink: every corner of the lattice has a share of the true ground, 1 near a stream
// and 0 elsewhere, and a point between is the drawn plane and the true ground mixed by it. An edge between a cell that
// is made fine and one that is not has 0 at both ends, so it lies on the coarse cell's own edge. The share and the
// fineness of an edge go by its two corners alone, so blocks and neighbouring tiles agree without asking.
//
// Pure: arrays in, arrays out. No THREE, no DOM.
import { bedShare, type StreamBeds } from './streambed'

/** coarse cells along the side of a block */
export const BLOCK = 8
/** m from a waterline to a corner that is on the true ground; past the end of a bank (8 m) and one cell's diagonal */
const TRUE_M = 31
/** m from a waterline to a corner whose edges are cut finest */
const FINE_M = 9
const FAR = 1e6

export interface TileLattice { pos: ArrayLike<number>; uv: ArrayLike<number>; cols: number; rows: number }

export interface Marks {
  /** per corner: m to the nearest waterline */
  dist: Float32Array
  /** the blocks with anything in them: column, row, the middle in world x, z, and a number that changes when their streams do */
  blocks: { bc: number; br: number; x: number; z: number; sum: number }[]
}

/** Which cells of a tile the streams reach. */
export function markTile(g: TileLattice, beds: StreamBeds): Marks {
  const { pos, cols, rows } = g, dist = new Float32Array(cols * rows).fill(FAR)
  const x0 = pos[0], z0 = pos[2], e = (cols - 1) * 3, s = (rows - 1) * cols * 3
  const ux = pos[e] - x0, uz = pos[e + 2] - z0, vx = pos[s] - x0, vz = pos[s + 2] - z0, det = ux * vz - uz * vx
  // the box the tile lies in, and what reaches into it
  const tx = [x0, x0 + ux, x0 + vx, x0 + ux + vx], tz = [z0, z0 + uz, z0 + vz, z0 + uz + vz]
  const west = Math.min(...tx) - TRUE_M, east = Math.max(...tx) + TRUE_M, north = Math.min(...tz) - TRUE_M, south = Math.max(...tz) + TRUE_M
  for (const b of beds.beds) for (let i = b.box[0] > east || b.box[2] < west || b.box[1] > south || b.box[3] < north ? b.n : 0; i + 1 < b.n; i++) {
    if (b.under[i] || b.under[i + 1]) continue
    const o = i * 4, ax = b.at[o], az = b.at[o + 1], bx = b.at[o + 4], bz = b.at[o + 5]
    const c = (px: number, pz: number): [number, number] => [(((px - x0) * vz - (pz - z0) * vx) / det) * (cols - 1), (((pz - z0) * ux - (px - x0) * uz) / det) * (rows - 1)]
    const p = c(ax, az), q = c(bx, bz), r = TRUE_M + Math.max(b.at[o + 3], b.at[o + 7])
    const rc = (r / Math.hypot(ux, uz)) * (cols - 1) + 1, rr = (r / Math.hypot(vx, vz)) * (rows - 1) + 1
    const c0 = Math.max(0, Math.floor(Math.min(p[0], q[0]) - rc)), c1 = Math.min(cols - 1, Math.ceil(Math.max(p[0], q[0]) + rc))
    const r0 = Math.max(0, Math.floor(Math.min(p[1], q[1]) - rr)), r1 = Math.min(rows - 1, Math.ceil(Math.max(p[1], q[1]) + rr))
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1
    for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) {
      const k = y * cols + x, wx = pos[k * 3], wz = pos[k * 3 + 2]
      const t = Math.min(1, Math.max(0, ((wx - ax) * dx + (wz - az) * dz) / l2))
      const d = Math.hypot(wx - ax - dx * t, wz - az - dz * t) - b.at[o + 3] - (b.at[o + 7] - b.at[o + 3]) * t
      if (d < dist[k]) dist[k] = d
    }
  }
  const blocks: Marks['blocks'] = []
  for (let br = 0; br * BLOCK < rows - 1; br++) for (let bc = 0; bc * BLOCK < cols - 1; bc++) {
    let any = false, sum = 0
    const c1 = Math.min(cols - 1, (bc + 1) * BLOCK), r1 = Math.min(rows - 1, (br + 1) * BLOCK)
    for (let y = br * BLOCK; y <= r1; y++) for (let x = bc * BLOCK; x <= c1; x++) {
      const d = dist[y * cols + x]
      if (d < TRUE_M) any = true
      sum += Math.min(40, d) * (1 + ((y * 7 + x * 3) % 5))
    }
    if (!any) continue
    const a = (br * BLOCK * cols + bc * BLOCK) * 3, z = (r1 * cols + c1) * 3
    blocks.push({ bc, br, x: (pos[a] + pos[z]) / 2, z: (pos[a + 2] + pos[z + 2]) / 2, sum })
  }
  return { dist, blocks }
}

export interface Patch {
  pos: Float32Array
  uv: Float32Array
  norm: Float32Array
  /** how much of the ground is the stream's own, and what it runs over (streambed.ts BEDS) */
  bed: Float32Array
  idx: Uint32Array
  /** the coarse cells this stands for, row * (cols - 1) + column: they come out of the tile */
  cells: number[]
}

/**
 * One block, drawn fine. `ground` is the true height at a world place. `fine` is how many pieces the side of a cell by
 * the water is cut into; it must divide by 4, which is what the rest get.
 */
export function buildPatch(g: TileLattice, m: Marks, bc: number, br: number, beds: StreamBeds, ground: (x: number, z: number) => number, fine: number): Patch {
  const { pos, uv, cols, rows } = g, N = fine, ROUGH = 4
  const cA = bc * BLOCK, rA = br * BLOCK, nc = Math.min(BLOCK, cols - 1 - cA), nr = Math.min(BLOCK, rows - 1 - rA)
  // one step further on every side, for the slopes at the rim
  const W = nc * N + 3, H = nr * N + 3
  const P = new Float32Array(W * H * 3).fill(NaN), U = new Float32Array(W * H * 2), B = new Float32Array(W * H * 2)
  const share = (k: number) => (m.dist[k] < TRUE_M ? 1 : 0)
  const inTile = (c: number, r: number) => c >= 0 && r >= 0 && c < cols - 1 && r < rows - 1
  const refined = (c: number, r: number) => { const k = r * cols + c; return m.dist[k] < TRUE_M || m.dist[k + 1] < TRUE_M || m.dist[k + cols] < TRUE_M || m.dist[k + cols + 1] < TRUE_M }
  const cutOf = (a: number, b: number) => (Math.min(m.dist[a], m.dist[b]) < FINE_M ? N : ROUGH)

  /** the point `i`, `j` steps into the block (which may be a step outside it), once */
  const point = (i: number, j: number): number => {
    const at = (j + 1) * W + i + 1
    if (!Number.isNaN(P[at * 3])) return at
    // the cell it is in; outside the tile, the last cell's plane goes on
    const c = Math.min(cols - 2, Math.max(0, cA + Math.min(nc, Math.floor(i / N)))), r = Math.min(rows - 2, Math.max(0, rA + Math.min(nr, Math.floor(j / N))))
    const s = i / N - (c - cA), t = j / N - (r - rA)
    const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1
    const plane = (v: ArrayLike<number>, n: number, q: number, s1: number, t1: number) =>
      s1 + t1 <= 1 ? v[a * n + q] + (v[b * n + q] - v[a * n + q]) * s1 + (v[d * n + q] - v[a * n + q]) * t1
        : v[e * n + q] + (v[d * n + q] - v[e * n + q]) * (1 - s1) + (v[b * n + q] - v[e * n + q]) * (1 - t1)
    let x = plane(pos, 3, 0, s, t), z = plane(pos, 3, 2, s, t), du = 0, dv = 0
    const cs = Math.min(1, Math.max(0, s)), ct = Math.min(1, Math.max(0, t))
    const w = (share(a) * (1 - cs) + share(b) * cs) * (1 - ct) + (share(d) * (1 - cs) + share(e) * cs) * ct
    let y = plane(pos, 3, 1, s, t)
    if (w > 0) {
      const near = beds.near(x, z), step = Math.hypot(pos[b * 3] - pos[a * 3], pos[b * 3 + 2] - pos[a * 3 + 2]) / N
      if (near && near.whole > 0) {
        // a point close to the waterline goes on to it, so the edge of the water is a line and not a stair; in a
        // stream too narrow for that the middle is what must not be missed
        const off = near.half > step * 0.8 ? near.d : near.d + near.half
        if (Math.abs(off) < step * 0.45 && w === 1) {
          const mx = -near.ox * off, mz = -near.oz * off
          x += mx; z += mz
          const ax = pos[b * 3] - pos[a * 3], az = pos[b * 3 + 2] - pos[a * 3 + 2], bx = pos[d * 3] - pos[a * 3], bz = pos[d * 3 + 2] - pos[a * 3 + 2], det = ax * bz - az * bx
          du = ((mx * bz - mz * bx) / det) * (uv[b * 2] - uv[a * 2])
          dv = ((mz * ax - mx * az) / det) * (uv[d * 2 + 1] - uv[a * 2 + 1])
        }
        B[at * 2] = bedShare(near) * w
        B[at * 2 + 1] = near.bed
      }
      y += (ground(x, z) - y) * w
    }
    P[at * 3] = x; P[at * 3 + 1] = y; P[at * 3 + 2] = z
    U[at * 2] = plane(uv, 2, 0, s, t) + du
    U[at * 2 + 1] = plane(uv, 2, 1, s, t) + dv
    return at
  }

  const ids = new Int32Array(W * H).fill(-1), order: number[] = [], idx: number[] = [], cells: number[] = []
  const use = (i: number, j: number): number => {
    const at = point(i, j)
    if (ids[at] < 0) ids[at] = order.push(at) - 1
    return ids[at]
  }
  // points on an edge that is cut coarser than the cell beside it lie on the straight line between its own
  const straight = (i0: number, j0: number, di: number, dj: number) => {
    const k = N / ROUGH
    for (let q = 0; q < N; q++) if (q % k) {
      const f = (q % k) / k, a = point(i0 + di * (q - (q % k)), j0 + dj * (q - (q % k))), b = point(i0 + di * (q - (q % k) + k), j0 + dj * (q - (q % k) + k)), at = point(i0 + di * q, j0 + dj * q)
      for (let n = 0; n < 3; n++) P[at * 3 + n] = P[a * 3 + n] + (P[b * 3 + n] - P[a * 3 + n]) * f
      for (let n = 0; n < 2; n++) U[at * 2 + n] = U[a * 2 + n] + (U[b * 2 + n] - U[a * 2 + n]) * f
    }
  }
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    if (!inTile(cA + c, rA + r) || !refined(cA + c, rA + r)) continue
    cells.push((rA + r) * (cols - 1) + cA + c)
    const a = (rA + r) * cols + cA + c, i0 = c * N, j0 = r * N
    const top = cutOf(a, a + 1), bottom = cutOf(a + cols, a + cols + 1), left = cutOf(a, a + cols), right = cutOf(a + 1, a + cols + 1)
    const cut = Math.max(top, bottom, left, right), k = N / cut
    if (cut > ROUGH) {
      if (top < cut) straight(i0, j0, 1, 0)
      if (bottom < cut) straight(i0, j0 + N, 1, 0)
      if (left < cut) straight(i0, j0, 0, 1)
      if (right < cut) straight(i0 + N, j0, 0, 1)
    }
    for (let y = 0; y < N; y += k) for (let x = 0; x < N; x += k) {
      const p = use(i0 + x, j0 + y), q = use(i0 + x + k, j0 + y), u = use(i0 + x, j0 + y + k), v = use(i0 + x + k, j0 + y + k)
      idx.push(p, u, q, q, u, v)
    }
  }
  const n = order.length, out: Patch = { pos: new Float32Array(n * 3), uv: new Float32Array(n * 2), norm: new Float32Array(n * 3), bed: new Float32Array(n * 2), idx: new Uint32Array(idx), cells }
  for (let v = 0; v < n; v++) {
    const at = order[v], i = (at % W) - 1, j = Math.floor(at / W) - 1
    const l = point(i - 1, j) * 3, r = point(i + 1, j) * 3, u = point(i, j - 1) * 3, d = point(i, j + 1) * 3
    const ax = P[d] - P[u], ay = P[d + 1] - P[u + 1], az = P[d + 2] - P[u + 2], bx = P[r] - P[l], by = P[r + 1] - P[l + 1], bz = P[r + 2] - P[l + 2]
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, len = Math.hypot(nx, ny, nz) || 1
    for (let q = 0; q < 3; q++) out.pos[v * 3 + q] = P[at * 3 + q]
    for (let q = 0; q < 2; q++) { out.uv[v * 2 + q] = U[at * 2 + q]; out.bed[v * 2 + q] = B[at * 2 + q] }
    out.norm[v * 3] = nx / len; out.norm[v * 3 + 1] = ny / len; out.norm[v * 3 + 2] = nz / len
  }
  return out
}

/** the height drawn at a place in a tile whose blocks are fine: `true` ground and `coarse` plane, mixed as in the mesh */
export function mixedHeight(g: TileLattice, m: Marks, u: number, v: number, coarse: number, ground: () => number): number {
  const c = Math.min(g.cols - 2, Math.max(0, cellAt((k) => g.uv[k * 2], g.cols, u))), r = Math.min(g.rows - 2, Math.max(0, cellAt((k) => 1 - g.uv[k * g.cols * 2 + 1], g.rows, v)))
  const a = r * g.cols + c, s0 = g.uv[a * 2], t0 = 1 - g.uv[a * 2 + 1]
  const s = Math.min(1, Math.max(0, (u - s0) / (g.uv[(a + 1) * 2] - s0))), t = Math.min(1, Math.max(0, (v - t0) / (1 - g.uv[(a + g.cols) * 2 + 1] - t0)))
  const w = (k: number) => (m.dist[k] < TRUE_M ? 1 : 0)
  const f = (w(a) * (1 - s) + w(a + 1) * s) * (1 - t) + (w(a + g.cols) * (1 - s) + w(a + g.cols + 1) * s) * t
  return f > 0 ? coarse + (ground() - coarse) * f : coarse
}

/** the last of `n` rising stations that is not past `x` */
function cellAt(at: (k: number) => number, n: number, x: number): number {
  let lo = 0, hi = n - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at(mid) <= x) lo = mid; else hi = mid }
  return lo
}
