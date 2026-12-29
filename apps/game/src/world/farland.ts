// THE GROUND A FAR WORKER STANDS ITS THINGS ON: the finest pyramid tiles, held for itself, over the site's overview.
//
// Not the main thread's tiles: those follow the eye, coarse where it is not, so a tree a mile off would be
// planted from a coarse canopy and again, elsewhere, from the fine one. Fixed at one level, a thing gets its
// place once. The files are the ones the terrain loads anyway a little later, so the browser has them by then.
//
// Pure but for the loader it is given.
import { latticeFor } from '@apex/engine/geo/pyramid'
import { RasterFrame, type LatticeSpec } from '@apex/engine/geo/raster'
import { Anchor } from '@apex/engine/geo/wgs84'
import type { Land } from './farwoods'

/** a raster over the whole site, as the main thread already decoded it */
export interface Sheet { data: Float32Array; size: [number, number]; res: number; bbox: [number, number, number, number]; geo: LatticeSpec | null }
export interface LandSpec {
  anchor: [lon: number, lat: number, h: number] | null
  dem: Sheet
  chm: Sheet | null
  /** the finest level's tiles, or none: a site that is one raster */
  tiles: { z: number; x: number; y: number }[]
}
export interface LandTile { dem: Float32Array; demSize: [number, number]; chm: Float32Array | null; chmSize: [number, number] }

interface Held { rf: RasterFrame; box: [number, number, number, number]; id: { z: number; x: number; y: number }; tile: LandTile | null; asked: Promise<void> | null; used: number }

export function blend(d: Float32Array, w: number, h: number, u: number, v: number): number {
  const gx = Math.min(w - 1, Math.max(0, u * w - 0.5)), gy = Math.min(h - 1, Math.max(0, v * h - 0.5))
  const c0 = Math.floor(gx), r0 = Math.floor(gy), c1 = Math.min(w - 1, c0 + 1), r1 = Math.min(h - 1, r0 + 1), fx = gx - c0, fy = gy - r0
  return (d[r0 * w + c0] * (1 - fx) + d[r0 * w + c1] * fx) * (1 - fy) + (d[r1 * w + c0] * (1 - fx) + d[r1 * w + c1] * fx) * fy
}

/** how many decoded tiles are kept: some 2 MB each */
const KEEP = 40
const GRID_M = 2000

export class FarLand implements Land {
  private readonly held: Held[]
  /** the tiles over each two-kilometre square, so that a large world's list is not walked for each question */
  private readonly over = new Map<string, Held[]>()
  private readonly full = new Set<Held>()
  private readonly dem: (x: number, y: number) => number
  private readonly chm: (x: number, y: number) => number
  private last: Held | null = null
  private clock = 0
  private readonly load: (id: { z: number; x: number; y: number }) => Promise<LandTile | null>

  constructor(spec: LandSpec, load: (id: { z: number; x: number; y: number }) => Promise<LandTile | null>) {
    this.load = load
    const anchor = spec.anchor ? new Anchor(...spec.anchor) : null
    this.dem = sheetAt(spec.dem, anchor, true)
    this.chm = spec.chm ? sheetAt(spec.chm, anchor, false) : () => 0
    this.held = anchor ? spec.tiles.map((id) => {
      // the shape does not matter to where it lies: u and v are shares of the whole
      const rf = new RasterFrame({ size: [512, 512], geo: latticeFor(id.z, id.x, id.y) }, anchor), box: Held['box'] = [Infinity, Infinity, -Infinity, -Infinity], e = [0, 0, 0]
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { rf.toEnu(u, v, 0, e); box[0] = Math.min(box[0], e[0]); box[1] = Math.min(box[1], e[1]); box[2] = Math.max(box[2], e[0]); box[3] = Math.max(box[3], e[1]) }
      return { rf, box, id, tile: null, asked: null, used: 0 }
    }) : []
    for (const t of this.held) for (let b = Math.floor(t.box[1] / GRID_M); b <= Math.floor(t.box[3] / GRID_M); b++) for (let a = Math.floor(t.box[0] / GRID_M); a <= Math.floor(t.box[2] / GRID_M); a++) {
      const k = `${a},${b}`, had = this.over.get(k)
      if (had) had.push(t); else this.over.set(k, [t])
    }
  }

  /** resolves when the tiles under this box (site metres) are in hand, or will not come */
  async ready(x0: number, y0: number, x1: number, y1: number): Promise<void> {
    const need = new Set<Held>()
    for (let b = Math.floor(y0 / GRID_M); b <= Math.floor(y1 / GRID_M); b++) for (let a = Math.floor(x0 / GRID_M); a <= Math.floor(x1 / GRID_M); a++) for (const t of this.over.get(`${a},${b}`) ?? []) if (t.box[0] <= x1 && t.box[2] >= x0 && t.box[1] <= y1 && t.box[3] >= y0) need.add(t)
    const now = ++this.clock
    await Promise.all([...need].map((t) => {
      t.used = now
      if (t.tile) return undefined
      return (t.asked ??= this.load(t.id).then((v) => { t.tile = v }, () => {}).then(() => {
        // one that failed is asked for again by the next that needs it; one that is empty is not there
        if (!t.tile) t.asked = null
        else this.full.add(t)
      }))
    }))
    if (this.full.size > KEEP) for (const t of [...this.full].sort((a, b) => a.used - b.used).slice(0, this.full.size - KEEP)) if (t.used < now) { t.tile = null; t.asked = null; this.full.delete(t); if (this.last === t) this.last = null }
  }

  private at(x: number, y: number): Held | null {
    const l = this.last
    if (l && inBox(l.box, x, y) && l.rf.contains(x, y, 1)) return l
    for (const t of this.over.get(`${Math.floor(x / GRID_M)},${Math.floor(y / GRID_M)}`) ?? []) if (t.tile && inBox(t.box, x, y) && t.rf.contains(x, y, 1)) return (this.last = t)
    return null
  }

  heightAt = (x: number, y: number): number => {
    const t = this.at(x, y)
    if (!t) return this.dem(x, y)
    const g = t.rf.toGrid(x, y), u = g[0], v = g[1]
    return t.rf.toEnuUp(u, v, blend(t.tile!.dem, t.tile!.demSize[0], t.tile!.demSize[1], u, v))
  }

  canopyAt = (x: number, y: number): number => {
    const t = this.at(x, y)
    if (!t?.tile!.chm) return this.chm(x, y)
    const g = t.rf.toGrid(x, y), [w, h] = t.tile!.chmSize
    return t.tile!.chm[Math.min(h - 1, Math.max(0, Math.floor(g[1] * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(g[0] * w)))]
  }
}
const inBox = (b: Held['box'], x: number, y: number): boolean => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]

/** the same reading of a whole-site raster as scene.ts `sampler` */
function sheetAt(s: Sheet, anchor: Anchor | null, up: boolean): (x: number, y: number) => number {
  const [w, h] = s.size
  if (anchor && s.geo) {
    const rf = new RasterFrame({ size: s.size, geo: s.geo }, anchor)
    return (x, y) => { if (!up && !rf.contains(x, y)) return 0; const g = rf.toGrid(x, y), u = g[0], v = g[1], d = blend(s.data, w, h, u, v); return up ? rf.toEnuUp(u, v, d) : d }
  }
  return (x, y) => blend(s.data, w, h, (x - s.bbox[0]) / (w * s.res), (s.bbox[3] - y) / (h * s.res))
}

/** the flora class under a point (world/flora.ts `at`), from plain data */
export function classSampler(t: { grid: Uint8Array | null; size: [number, number]; res: number; bbox: [number, number, number, number]; geo: LatticeSpec | null; mixes: unknown[] } | null, anchor: [number, number, number] | null): (x: number, y: number) => number {
  if (!t?.grid) return () => -1
  const [w, h] = t.size, grid = t.grid, rf = t.geo && anchor ? new RasterFrame({ size: t.size, geo: t.geo }, new Anchor(...anchor)) : null
  return (x, y) => {
    let u: number, v: number
    if (rf) {
      if (!rf.contains(x, y, t.res)) return -1
      const g = rf.toGrid(x, y)
      u = g[0]; v = g[1]
    } else {
      u = (x - t.bbox[0]) / (t.bbox[2] - t.bbox[0]); v = (t.bbox[3] - y) / (t.bbox[3] - t.bbox[1])
      if (u < 0 || u >= 1 || v < 0 || v >= 1) return -1
    }
    const k = grid[Math.min(h - 1, Math.max(0, Math.floor(v * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(u * w)))]
    return k === 255 || k >= t.mixes.length ? -1 : k
  }
}
