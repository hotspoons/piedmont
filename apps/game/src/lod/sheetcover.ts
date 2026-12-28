// ONE SHEET OF GROUND AT A TIME. The world holds the same ground at several levels at once: a coarse
// pyramid tile stays while its finer children arrive, the overview lies under all of them and the
// horizon runs on beneath. Only the finest at a spot may be seen.
//
// The coarse one used to be sunk under the fine one, and that cannot be made to work: a coarse
// tile's vertices stand up to 260 m apart, the ones on a seam have to stay where they are, and the
// chord from a vertex that stayed to one that sank crosses the whole first row of the finer ground.
// 5.7 % of the ground within 400 m of a Crofton road had a coarse sheet over it, by up to 15 m.
//
// So it is cut, not sunk. A small texture says, for every finest-level cell of the pyramid, which
// level is held there, and each level's shader drops the fragments where a finer one is. The cells
// ARE the tiles' own quadtree, so a cut falls exactly on a tile's edge. What a cut leaves is a step
// between two levels of the same ground; every tile closes it with a wall round its rim, standing
// from its own edge to the surface next door (`RimWall`).
import * as THREE from 'three'

export interface SheetId { z: number; x: number; y: number }

/** Which level is on top, cell by cell of the finest level. A cell holds z + 1, or 0 for none. */
export class SheetCover {
  readonly zmax: number
  readonly x0: number
  readonly y0: number
  readonly w: number
  readonly h: number
  readonly cells: Uint8Array
  readonly texture: THREE.DataTexture

  constructor(roots: SheetId[], zmax: number) {
    this.zmax = zmax
    let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0
    for (const r of roots) {
      const k = 2 ** (zmax - r.z)
      x0 = Math.min(x0, r.x * k); y0 = Math.min(y0, r.y * k)
      x1 = Math.max(x1, (r.x + 1) * k); y1 = Math.max(y1, (r.y + 1) * k)
    }
    if (!roots.length) x0 = y0 = x1 = y1 = 0
    this.x0 = x0; this.y0 = y0
    this.w = Math.max(1, Math.min(4096, x1 - x0))
    this.h = Math.max(1, Math.min(4096, y1 - y0))
    this.cells = new Uint8Array(this.w * this.h)
    this.texture = new THREE.DataTexture(this.cells, this.w, this.h, THREE.RedFormat, THREE.UnsignedByteType)
    this.texture.unpackAlignment = 1
    this.texture.needsUpdate = true
  }

  /** the tile's own square in cells: west and north corner, and its side */
  square(t: SheetId): [number, number, number] {
    const k = 2 ** (this.zmax - t.z)
    return [t.x * k - this.x0, t.y * k - this.y0, k]
  }

  /** Say it again from what is held: everywhere, or only over the tile that came or went. */
  set(held: Iterable<SheetId>, changed?: SheetId): void {
    const [ax, ay, ak] = changed ? this.square(changed) : [0, 0, Math.max(this.w, this.h)]
    const x0 = Math.max(0, ax), y0 = Math.max(0, ay), x1 = Math.min(this.w, ax + ak), y1 = Math.min(this.h, ay + ak)
    for (let j = y0; j < y1; j++) this.cells.fill(0, j * this.w + x0, j * this.w + x1)
    for (const t of held) {
      const [cx, cy, k] = this.square(t)
      for (let j = Math.max(y0, cy); j < Math.min(y1, cy + k); j++) for (let i = Math.max(x0, cx); i < Math.min(x1, cx + k); i++) {
        const n = j * this.w + i
        if (this.cells[n] < t.z + 1) this.cells[n] = t.z + 1
      }
    }
    this.texture.needsUpdate = true
  }

  /** the level on top at a cell position, or -1 */
  levelAt(cx: number, cy: number): number {
    const i = Math.floor(cx), j = Math.floor(cy)
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : this.cells[j * this.w + i] - 1
  }

  dispose(): void { this.texture.dispose() }
}

/** A regular grid of vertices as `gridArrays` lays them, read back as the surface it draws. */
export interface Lattice { pos: ArrayLike<number>; uv: ArrayLike<number>; cols: number; rows: number }

/** The drawn height at (u east, v south), 0..1: the two triangles of the cell, not a bilinear patch. */
export function latticeHeight(g: Lattice, u: number, v: number): number {
  const { cols, rows, uv, pos } = g
  const seek = (n: number, at: (i: number) => number, q: number) => {
    let lo = 0, hi = n - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (at(m) <= q) lo = m; else hi = m }
    const a = at(lo), b = at(hi)
    return [lo, b > a ? Math.min(1, Math.max(0, (q - a) / (b - a))) : 0]
  }
  const [c, fu] = seek(cols, (i) => uv[i * 2], u)
  const [r, fv] = seek(rows, (i) => 1 - uv[i * cols * 2 + 1], v)
  const a = r * cols + c, y = (i: number) => pos[i * 3 + 1]
  const A = y(a), B = y(a + 1), D = y(a + cols), E = y(a + cols + 1)
  return fu + fv <= 1 ? A + (B - A) * fu + (D - A) * fv : E + (D - E) * (1 - fu) + (B - E) * (1 - fv)
}

/** the rim's vertices in order round the grid, closed */
export function rimOf(cols: number, rows: number): number[] {
  const out: number[] = []
  for (let c = 0; c < cols - 1; c++) out.push(c)
  for (let r = 0; r < rows - 1; r++) out.push(r * cols + cols - 1)
  for (let c = cols - 1; c > 0; c--) out.push((rows - 1) * cols + c)
  for (let r = rows - 1; r > 0; r--) out.push(r * cols)
  out.push(0)
  return out
}

/** a wall reaches this far past the surface it meets, so rounding opens no slit */
const LAP = 0.3

/**
 * Give a grid geometry a wall round its rim. The wall's top stays on the grid's own edge; `seat`
 * puts its foot on whatever `beside` says the surface next door does there, above or below.
 */
export class RimWall {
  readonly rim: number[]
  private readonly base: number
  private readonly geo: THREE.BufferGeometry
  /** where to ask next door: just outside the edge, in the tile's own u, v */
  private readonly ask: Float32Array

  constructor(geo: THREE.BufferGeometry, cols: number, rows: number) {
    this.geo = geo
    this.rim = rimOf(cols, rows)
    const n = cols * rows, m = this.rim.length
    this.base = n
    // the Rust core hangs it itself (rust/crates/core/src/terrain.rs)
    if (geo.getAttribute('position').count === n) this.hang(n, m)
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute
    this.ask = new Float32Array(m * 2)
    for (let k = 0; k < m; k++) {
      const u = uv.getX(this.rim[k]), v = 1 - uv.getY(this.rim[k])
      this.ask[k * 2] = u
      this.ask[k * 2 + 1] = v
    }
  }

  private hang(n: number, m: number) {
    const geo = this.geo
    const grow = (name: string, size: number) => {
      const a = geo.getAttribute(name) as THREE.BufferAttribute | undefined
      if (!a) return
      const out = new Float32Array((n + 2 * m) * size)
      out.set((a.array as Float32Array).subarray(0, n * size))
      for (let k = 0; k < m; k++) for (let q = 0; q < size; q++) out[(n + k) * size + q] = out[(n + m + k) * size + q] = out[this.rim[k] * size + q]
      geo.setAttribute(name, new THREE.BufferAttribute(out, size))
    }
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['uv1', 2]] as const) grow(name, size)
    const src = geo.getIndex()!, idx = new Uint32Array(src.count + (m - 1) * 12)
    idx.set(src.array as Uint32Array)
    let q = src.count
    for (let k = 0; k + 1 < m; k++) {
      const a = n + k, b = a + 1, c = a + m, d = b + m
      // both faces: the step is seen from whichever side is lower
      for (const i of [a, c, b, b, c, d, a, b, c, b, d, c]) idx[q++] = i
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1))
  }

  /** `beside(u, v)` is the height of the surface that meets this edge there, or null to hang `drop` m */
  seat(beside: (u: number, v: number) => number | null, drop = 40): void {
    const pos = this.geo.getAttribute('position') as THREE.BufferAttribute
    const p = pos.array as Float32Array, m = this.rim.length
    for (let k = 0; k < m; k++) {
      const y = p[(this.base + k) * 3 + 1]
      const h = beside(this.ask[k * 2], this.ask[k * 2 + 1])
      p[(this.base + m + k) * 3 + 1] = h === null ? y - drop : h > y ? h : h - LAP
    }
    pos.needsUpdate = true
  }
}

/** Declares the cut. `vSheet` is the fragment's place in cells; `uSheetMine` its own level + 1. */
export const SHEET_PARS = /* glsl */ `
uniform sampler2D uSheetTex;
uniform float uSheetMine;
varying vec2 vSheet;
void sheetCut() {
  if (uSheetMine < 0.0) return;
  ivec2 c = ivec2(floor(vSheet));
  ivec2 n = textureSize(uSheetTex, 0);
  if (c.x < 0 || c.y < 0 || c.x >= n.x || c.y >= n.y) return;
  if (texelFetch(uSheetTex, c, 0).r * 255.0 > uSheetMine + 0.5) discard;
}
`
