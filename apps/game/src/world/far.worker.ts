// The far world, made off the main thread: woods by the tile (farwoods.ts) and buildings by the cell
// (buildingsites.ts, massing.ts), on ground it reads for itself (farland.ts). This file is only the messages.
import { FAR_LEVELS, woodsTile, levelSize, type WoodsEnv } from './farwoods'
import { classSampler, FarLand, type LandSpec, type LandTile } from './farland'
import type { Chooser, FloraTable } from '../flora/choose'
import type { LatticeRule } from '../flora/lattice'
import { KeepOut } from './keepout'
import type { WaterLine } from './water'
import { StreetTrees, type TreePoint } from './streettrees'
import { readPack } from '../lod/pack'
import { planSites, type SiteFacts } from './buildingsites'
import { buildMassing, type MassPool } from './massing'

export interface FarStart {
  kind: 'start'
  land: LandSpec
  /** where a tile's pack is: `<base>/<z>/<x>_<y>.pack` */
  base: string
  /** per tile of `land.tiles`, how its heights are coded */
  codes: { zmin: number; zscale: number }[]
  chmScale: number
  relief: [k: number, z0: number]
  chooser: Chooser
  flora: FloraTable | null
}
export interface FarRule { kind: 'rule'; rule: LatticeRule; chooser: Chooser; /** metres a trunk stays off the pavement and off a wall */ clear: [road: number, wall: number] }
/** where nothing grows, as it is laid: road stations (keepout.ts STATION_N), footprints, car parks, streams */
export interface FarKeep { kind: 'keep'; roads?: Float32Array; fresh?: boolean; homes?: { ring: [number, number][] }[]; lots?: { ring: [number, number][] }[]; water?: WaterLine[] }
export interface FarTrees { kind: 'mapped'; list: TreePoint[] }
export interface FarWoodsJob { kind: 'woods'; id: number; level: number; x: number; y: number }
export interface FarHousesJob { kind: 'houses'; id: number; list: SiteFacts[]; pool: MassPool | null }
export type FarJob = FarStart | FarRule | FarKeep | FarTrees | FarWoodsJob | FarHousesJob

let land: FarLand | null = null
let env: WoodsEnv | null = null
const mapped = new StreetTrees()
const keep = new KeepOut()

async function pixels(bytes: Uint8Array): Promise<{ w: number; h: number; px: Uint8ClampedArray }> {
  const bmp = await createImageBitmap(new Blob([bytes as unknown as BlobPart], { type: 'image/png' })), { width: w, height: h } = bmp
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return { w, h, px: ctx.getImageData(0, 0, w, h).data }
}

function start(m: FarStart): void {
  const code = new Map(m.land.tiles.map((t, i) => [`${t.z}/${t.x}/${t.y}`, m.codes[i]])), [k, z0] = m.relief
  land = new FarLand(m.land, async (id): Promise<LandTile | null> => {
    const res = await fetch(`${m.base}/${id.z}/${id.x}_${id.y}.pack`, { cache: 'no-cache' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const files = readPack(await res.arrayBuffer()), c = code.get(`${id.z}/${id.x}/${id.y}`)!, dem = files.get('dem.png'), chm = files.get('chm.png')
    if (!dem) return null
    const d = await pixels(dem), out = new Float32Array(d.w * d.h)
    for (let i = 0; i < out.length; i++) { const z = c.zmin + ((d.px[i * 4] << 8) | d.px[i * 4 + 1]) * c.zscale; out[i] = k === 1 ? z : z0 + k * (z - z0) }
    let can: Float32Array | null = null, size: [number, number] = [0, 0]
    if (chm) {
      const p = await pixels(chm)
      can = new Float32Array(p.w * p.h)
      for (let i = 0; i < can.length; i++) can[i] = p.px[i * 4] * m.chmScale
      size = [p.w, p.h]
    }
    return { dem: out, demSize: [d.w, d.h], chm: can, chmSize: size }
  })
  env = { rule: { cellM: 6, minH: 3, density: 1, heightScale: 1 }, chooser: m.chooser, classAt: classSampler(m.flora, m.land.anchor), mapped, keptOut: (x, y) => keep.at(x, y), land }
}

self.onmessage = async (ev: MessageEvent<FarJob>) => {
  const job = ev.data
  if (job.kind === 'start') { start(job); return }
  if (job.kind === 'rule') { if (env) { env.rule = job.rule; env.chooser = job.chooser } [keep.roadM, keep.wallM] = job.clear; return }
  if (job.kind === 'keep') {
    if (job.roads) keep.addRoads(job.roads, job.fresh)
    if (job.homes) keep.addHomes(job.homes)
    if (job.lots) keep.addLots(job.lots)
    if (job.water) keep.addWater(job.water)
    return
  }
  if (job.kind === 'mapped') { mapped.add(job.list); return }
  // before anything is waited for: a tile asked for after these houses must know them
  if (job.kind === 'houses') keep.addHomes(job.list)
  try {
    if (job.kind === 'woods') {
      const L = FAR_LEVELS[job.level], s = levelSize(L, env!.rule.cellM)
      await land!.ready(job.x * s - 40, job.y * s - 40, (job.x + 1) * s + 40, (job.y + 1) * s + 40)
      const t0 = performance.now(), t = woodsTile(job.x, job.y, L, env!)
      self.postMessage({ id: job.id, ms: performance.now() - t0, ...t }, { transfer: [t.at.buffer, t.inst.buffer] })
      return
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const b of job.list) for (const [x, y] of b.ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    await land!.ready(x0, y0, x1, y1)
    const t0 = performance.now(), plan = planSites(job.list, land!.heightAt)
    // the ground drawn far off is a coarse one: what stands on it goes deeper, or its foot would show
    const mass = await buildMassing(plan.sites.map((s) => ({ ...s, foot: (s.foot ?? s.base) - 2.5 })), job.pool)
    self.postMessage({ id: job.id, ms: performance.now() - t0, mass }, { transfer: [mass.pos, mass.col, mass.pal, mass.lay, mass.idx, mass.norm, mass.fw, mass.fs, mass.fg].map((a) => a.buffer) })
  } catch (err) {
    self.postMessage({ id: job.id, error: String((err as Error)?.message ?? err) })
  }
}
