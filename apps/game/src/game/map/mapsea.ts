// The sea and every tidal river on the map, from the heights a map already has.
//
// The bake's `water` holds streams and ponds; tidal water is in no list (world/waterline.ts). So the map traces
// the waterline in the ground's own heights: the terrain pyramid the world streams, at the level that suits the
// picture, so it is as good on a small map as across a city from far out. Each tile says how low its ground goes,
// and one that stays above the sea is never asked for: an inland map costs nothing. A map without a pyramid has
// one picture of all its heights, and that serves.
import { latticeFor, tileMetres } from '@apex/engine/geo/pyramid'
import { RasterFrame } from '@apex/engine/geo/raster'
import { Anchor } from '@apex/engine/geo/wgs84'
import { readPack } from '../../lod/pack'
import { seaLine } from '../../world/waterline'
import { type Cell, FILL_KINDS, type Mesh } from './mapcells'

type Box = [number, number, number, number]
interface Coded { zmin: number; zscale: number }
interface PyrTile { z: number; x: number; y: number; empty?: boolean; dem?: Coded; bare?: Coded }
/** what of a manifest says where its heights are */
export interface SeaManifest {
  bbox: Box
  frame: { kind?: string; anchor?: { lon: number; lat: number; h?: number } }
  layers?: {
    dem?: { file: string; size: [number, number]; bbox: Box; geo?: { n: number; lon: number[]; lat: number[] }; zmin?: number | null; zscale?: number | null } | null
    pyramid?: { dir: string; zmin: number; zmax: number; list: PyrTile[] } | null
  }
}
export interface Heights { w: number; h: number; /** metres above sea level, row by row from the north */ z: Float32Array }
export type Decode = (png: Uint8Array<ArrayBuffer>, c: Coded) => Promise<Heights>
type Place = (u: number, v: number) => readonly [number, number]
interface Source { key: string; z: number; url: string; low: number; box: Box; at: Place; tile: PyrTile | null }

/** no more tiles than this in one picture: past it, a coarser level */
const MOST = 20
/** a spot of low ground smaller than this many samples is a cellar or a pit, and no sea */
const SPECK = 12
/** the runs of open water are no longer than this, so that a straight edge stays on a curved earth */
const RUN = 32

/**
 * The ground under `line`, as triangles: the shore runs between the samples, where the ground crosses it.
 * `at` takes a share of the picture (from its north-west) to site metres.
 */
export function wetMesh(g: Heights, line: number, at: Place, ox: number, oy: number): Mesh {
  const { w, h, z } = g, n = w * h, wet = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (z[i] < line) wet[i] = 1
  drySpecks(wet, w, h)
  const v: number[] = [], idx: number[] = [], kind = FILL_KINDS.indexOf('water')
  // a tile's outer samples are its very edge, and the ones between are the middles of theirs: tiles meet
  const share = (c: number, m: number): number => { const e = (i: number) => (i <= 0 ? 0 : i >= m - 1 ? 1 : (i + 0.5) / m), i = Math.floor(c), t = c - i; return t ? e(i) * (1 - t) + e(i + 1) * t : e(i) }
  const put = (c: number, r: number): number => { const [x, y] = at(share(c, w), share(r, h)); v.push(x - ox, y - oy, kind); return v.length / 3 - 1 }
  const fan = (p: [number, number][]) => { const k = p.map(([c, r]) => put(c, r)); for (let i = 2; i < k.length; i++) idx.push(k[0], k[i - 1], k[i]) }
  const full = new Uint8Array(n)
  for (let r = 0; r < h - 1; r++) for (let c = 0; c < w - 1; c++) {
    const i = r * w + c, on = wet[i] + wet[i + 1] + wet[i + w] + wet[i + w + 1]
    if (on === 4) { full[i] = 1; continue }
    if (!on) continue
    const corners: [number, number, number][] = [[c, r, i], [c + 1, r, i + 1], [c + 1, r + 1, i + w + 1], [c, r + 1, i + w]], p: [number, number][] = []
    for (let k = 0; k < 4; k++) {
      const a = corners[k], b = corners[(k + 1) % 4]
      if (wet[a[2]]) p.push([a[0], a[1]])
      if (wet[a[2]] !== wet[b[2]]) {
        // where it crosses; about the middle beside a speck that was let go, which is as low as the water
        const d = z[b[2]] - z[a[2]], t = Math.abs(d) > 1e-6 ? (line - z[a[2]]) / d : 0.5, s = t >= 0 && t <= 1 ? t : 0.5
        p.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s])
      }
    }
    fan(p)
  }
  // open water in as few pieces as will do, each a hair into the next
  const lap = 0.02
  for (let r = 0; r < h - 1; r++) for (let c = 0; c < w - 1; c++) {
    if (full[r * w + c] !== 1) continue
    let c1 = c
    while (c1 < w - 1 && c1 - c < RUN && full[r * w + c1] === 1) c1++
    let r1 = r + 1
    while (r1 < h - 1 && r1 - r < RUN) { let all = true; for (let q = c; q < c1 && all; q++) all = full[r1 * w + q] === 1; if (!all) break; r1++ }
    for (let y = r; y < r1; y++) full.fill(2, y * w + c, y * w + c1)
    const e = Math.min(w - 1, c1 + lap), s = Math.min(h - 1, r1 + lap)
    fan([[c, r], [e, r], [e, s], [c, s]])
  }
  return { v: new Float32Array(v), i: new Uint32Array(idx) }
}

/** low spots of a few samples, unless they run off the edge into the next tile */
function drySpecks(wet: Uint8Array, w: number, h: number): void {
  const seen = new Uint8Array(wet.length), stack: number[] = []
  for (let s = 0; s < wet.length; s++) {
    if (!wet[s] || seen[s]) continue
    const few: number[] = []
    let count = 0, edge = false
    stack.push(s)
    seen[s] = 1
    while (stack.length) {
      const i = stack.pop()!, c = i % w, r = (i - c) / w
      if (++count <= SPECK) few.push(i)
      if (!c || !r || c === w - 1 || r === h - 1) edge = true
      if (c && wet[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1) }
      if (c < w - 1 && wet[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1) }
      if (r && wet[i - w] && !seen[i - w]) { seen[i - w] = 1; stack.push(i - w) }
      if (r < h - 1 && wet[i + w] && !seen[i + w]) { seen[i + w] = 1; stack.push(i + w) }
    }
    if (count < SPECK && !edge) for (const i of few) wet[i] = 0
  }
}

/** the PNG the bake writes: the high byte in red, the low one in green */
export const decodePng: Decode = async (png, c) => {
  const bmp = await createImageBitmap(new Blob([png], { type: 'image/png' })), w = bmp.width, h = bmp.height
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
  const ctx = cv.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  const px = ctx.getImageData(0, 0, w, h).data, z = new Float32Array(w * h)
  for (let i = 0; i < z.length; i++) z[i] = (px[i * 4] * 256 + px[i * 4 + 1]) * c.zscale + c.zmin
  return { w, h, z }
}

export class MapSea {
  private readonly bbox: Box
  private readonly lat: number
  private readonly levels = new Map<number, Source[]>()

  constructor(m: SeaManifest, base: string) {
    this.bbox = m.bbox
    this.lat = m.frame.anchor?.lat ?? 0
    const a = m.frame.kind === 'enu' && m.frame.anchor ? new Anchor(m.frame.anchor.lon, m.frame.anchor.lat, m.frame.anchor.h ?? 0) : null
    const L = m.layers, pyr = a ? L?.pyramid : null, dem = L?.dem
    const framed = (geo: { n: number; lon: number[]; lat: number[] }, size: [number, number]): Place => { const rf = new RasterFrame({ size, geo }, a!); return (u, v) => { const p = rf.toEnu(u, v, 0); return [p[0], p[1]] } }
    const add = (s: Omit<Source, 'box'>) => {
      const p = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => s.at(u, v)), xs = p.map((q) => q[0]), ys = p.map((q) => q[1])
      const list = this.levels.get(s.z) ?? []
      list.push({ ...s, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] })
      this.levels.set(s.z, list)
    }
    if (pyr?.list?.length) {
      for (const t of pyr.list) {
        if (t.empty || !t.dem) continue
        let at: Place | null = null
        // the frame of a tile is made when it is asked for: a city has two thousand, and most stay dry
        const place: Place = (u, v) => (at ??= framed(latticeFor(t.z, t.x, t.y), [512, 512]))(u, v)
        const low = Math.min(t.dem.zmin, t.bare?.zmin ?? Infinity)
        this.pending.push(() => add({ key: `sea/${t.z}/${t.x}_${t.y}`, z: t.z, url: `${base}/${pyr.dir}/${t.z}/${t.x}_${t.y}.pack`, low, at: place, tile: t }))
        this.lows.push(low)
      }
    } else if (dem?.file && typeof dem.zmin === 'number' && typeof dem.zscale === 'number') {
      const [x0, y0, x1, y1] = dem.bbox
      const at: Place = a && dem.geo ? framed(dem.geo, dem.size) : (u, v) => [x0 + (x1 - x0) * u, y1 - (y1 - y0) * v]
      this.whole = { zmin: dem.zmin, zscale: dem.zscale }
      this.pending.push(() => add({ key: 'sea/whole', z: 0, url: `${base}/${dem.file}`, low: dem.zmin!, at, tile: null }))
      this.lows.push(dem.zmin)
    }
  }
  private whole: Coded | null = null
  private pending: (() => void)[] = []
  private lows: number[] = []

  /** the tiles for a picture of `box` at `scale` px a metre whose ground goes under the sea at `level` */
  want(box: Box, scale: number, level: number): string[] {
    const line = seaLine(level)
    // the low ones find their place now; the rest wait for a flood that reaches them
    for (let i = this.pending.length - 1; i >= 0; i--) if (this.lows[i] < line) { this.pending[i](); this.pending.splice(i, 1); this.lows.splice(i, 1) }
    const b: Box = [Math.max(box[0], this.bbox[0]), Math.max(box[1], this.bbox[1]), Math.min(box[2], this.bbox[2]), Math.min(box[3], this.bbox[3])]
    if (!this.levels.size || b[0] >= b[2] || b[1] >= b[3]) return []
    const zs = [...this.levels.keys()].sort((p, q) => p - q)
    // the coarsest whose sample is no more than two pixels, and coarser still if that is too many
    let k = zs.findIndex((z) => z === 0 || (tileMetres(z, this.lat).ns / 512) * scale <= 2)
    if (k < 0) k = zs.length - 1
    for (; ; k--) {
      const got = this.levels.get(zs[k])!.filter((s) => s.low < line && s.box[0] < b[2] && s.box[2] > b[0] && s.box[1] < b[3] && s.box[3] > b[1])
      if (got.length <= MOST || k === 0) return got.map((s) => s.key)
    }
  }

  async load(key: string, level: number, decode: Decode = decodePng, get: (url: string) => Promise<ArrayBuffer> = fetchBytes): Promise<Cell> {
    let s: Source | undefined
    for (const l of this.levels.values()) s ??= l.find((q) => q.key === key)
    if (!s) throw new Error(`no such tile: ${key}`)
    const buf = await get(s.url), line = seaLine(level)
    let g: Heights
    if (s.tile) {
      // the earth and not what was graded over it: water goes on under a bridge and a causeway
      const files = readPack(buf), bare = s.tile.bare ? files.get('bare.png') : undefined, png = bare ?? files.get('dem.png')
      if (!png) throw new Error(`no heights in ${key}`)
      g = await decode(png as Uint8Array<ArrayBuffer>, bare ? s.tile.bare! : s.tile.dem!)
    } else g = await decode(new Uint8Array(buf), this.whole!)
    this.clip(g, s, line)
    const ox = (s.box[0] + s.box[2]) / 2, oy = (s.box[1] + s.box[3]) / 2, none: Mesh = { v: new Float32Array(0), i: new Uint32Array(0) }
    return { ox, oy, fills: wetMesh(g, line, s.at, ox, oy), blocks: none, under: none, roads: none, decks: none, runs: [], names: [], places: [], box: s.box, reach: s.box }
  }

  /** outside the map its last heights are drawn out for ever, and would be a sea with square corners */
  private clip(g: Heights, s: Source, line: number) {
    const [x0, y0, x1, y1] = this.bbox, b = s.box
    if (b[0] >= x0 && b[1] >= y0 && b[2] <= x1 && b[3] <= y1) return
    for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) {
      const i = r * g.w + c
      if (g.z[i] >= line) continue
      const [x, y] = s.at((c + 0.5) / g.w, (r + 0.5) / g.h)
      if (x < x0 || x > x1 || y < y0 || y > y1) g.z[i] = 2 * line - g.z[i] + 0.01
    }
  }
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.arrayBuffer()
}
