// The far world, made off the main thread: woods by the tile (farwoods.ts) and buildings by the cell
// (buildingsites.ts, massing.ts), on ground it reads for itself (farland.ts). This file is only the messages.
import { FAR_LEVELS, woodsTile, levelSize, type WoodsEnv } from './farwoods'
import { classSampler, FarLand, type LandSpec, type LandTile } from './farland'
import type { Chooser, FloraTable } from '../flora/choose'
import type { LatticeRule } from '../flora/lattice'
import { CellKeep, KeepOut, REACH_M, stationsOf } from './keepout'
import { branchLine, roadRibbon, type BranchFacts, type RoadLine, type RoadRule } from './farroads'
import { RoadIndex } from './dressing'
import { guessedHeight } from './househeight'
import { reliefManifest, setRelief } from '../visuals/relief'
import type { Manifest } from './site'
import { seaOver, type SeaRule } from './channels'
import type { WaterArea, WaterLine } from './water'
import { StreetTrees, type TreePoint } from './streettrees'
import { readPack } from '../lod/pack'
import { factsOf, planSites, type SiteFacts, type SiteRule } from './buildingsites'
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
export interface FarRule { kind: 'rule'; rule: LatticeRule; chooser: Chooser; /** metres a trunk stays off the pavement and off a wall */ clear: [road: number, wall: number]; sea: SeaRule }
/** where nothing grows, as it is laid: road stations (keepout.ts STATION_N), footprints, car parks, streams */
export interface FarKeep { kind: 'keep'; roads?: Float32Array; fresh?: boolean; homes?: { ring: [number, number][] }[]; lots?: { ring: [number, number][] }[]; water?: WaterLine[]; areas?: Pick<WaterArea, 'id' | 'ring'>[] }
export interface FarTrees { kind: 'mapped'; list: TreePoint[] }
export interface FarWoodsJob { kind: 'woods'; id: number; level: number; x: number; y: number }
/** how this world's cells are read: their size, and where they are fetched from if the world is streamed (`<vt>/<x>_<y>.json`) */
export interface FarTown { kind: 'town'; size: number; vt: string | null; sites: SiteRule; roads: RoadRule; /** a world that is not streamed: every street line, for which way a shop faces */ streets?: [number, number][][] }
/** a cell's plain buildings (unless its finished ones stand) and roads. `list` and `lines`: what the page has of it, as it was baked */
export interface FarCellJob { kind: 'cell'; id: number; x: number; y: number; list: SiteFacts[]; lines: RoadLine[]; pool: MassPool | null; houses: boolean }
/** left behind: what was kept of these cells goes */
export interface FarForget { kind: 'forget'; keys: string[] }
export type FarJob = FarStart | FarRule | FarKeep | FarTrees | FarWoodsJob | FarTown | FarCellJob | FarForget

let land: FarLand | null = null
let env: WoodsEnv | null = null
const mapped = new StreetTrees()
const keep = new KeepOut()
let town: FarTown | null = null
let streets: RoadIndex | null = null
let cellKeep: CellKeep | null = null
let sea: SeaRule = { level: 0, round: false }
/** cells on their way: a wood that asks about ground they lie on waits for them */
const coming = new Map<string, Promise<void>>()

/** a streamed cell's file: its buildings and roads as facts, and where nothing grows in it */
async function readCell(x: number, y: number, t: FarTown): Promise<{ list: SiteFacts[]; lines: RoadLine[] }> {
  const res = await fetch(`${t.vt}/${x}_${y}.json`, { cache: 'no-cache' })
  if (!res.ok) { if (res.status === 404) return { list: [], lines: [] }; throw new Error(`HTTP ${res.status}`) }
  const m = (await res.json()) as Manifest, s = t.size
  reliefManifest(m)
  const lines = (m.branches ?? []).map((b) => branchLine(b as BranchFacts, t.roads)).filter((l) => l !== null)
  const near = new RoadIndex([...lines.map((l) => l.pts.map(([a, b]) => [a, b] as [number, number])), ...(m.siblings ?? []) as [number, number][][]])
  for (const d of [...(m.driveways ?? []), ...(m.stubs ?? [])]) near.addLine(d.coords)
  const homes = (m.buildings ?? []) as unknown as SiteFacts[]
  for (const b of homes) b.height_m = guessedHeight(b)
  const k = new KeepOut(), st: number[] = [], box = [x * s - REACH_M, y * s - REACH_M, (x + 1) * s + REACH_M, (y + 1) * s + REACH_M] as const
  for (const l of lines) stationsOf(l.pts, l.half, l.off, box, st)
  for (const d of m.driveways ?? []) stationsOf(d.coords ?? [], Math.max(1.2, (d.width_m ?? 3.6) / 2) + 0.4, 0, box, st)
  for (const d of m.stubs ?? []) stationsOf(d.coords ?? [], t.roads.lane + 0.5, 0, box, st)
  k.addRoads(Float32Array.from(st))
  k.addHomes(homes)
  k.addLots((m.parking ?? []).filter((l) => l.ring?.length >= 3 && !/^(multi-storey|underground|rooftop)$/.test(l.kind)))
  k.addWater(m.water?.lines ?? [], m.water?.areas ?? [])
  cellKeep?.set(x, y, k)
  return { list: factsOf(homes, t.sites, (a, b) => near.nearest(a, b)), lines }
}

async function pixels(bytes: Uint8Array): Promise<{ w: number; h: number; px: Uint8ClampedArray }> {
  const bmp = await createImageBitmap(new Blob([bytes as unknown as BlobPart], { type: 'image/png' })), { width: w, height: h } = bmp
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return { w, h, px: ctx.getImageData(0, 0, w, h).data }
}

function start(m: FarStart): void {
  const code = new Map(m.land.tiles.map((t, i) => [`${t.z}/${t.x}/${t.y}`, m.codes[i]])), [k, z0] = m.relief
  setRelief(k, z0)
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
  env = { rule: { cellM: 6, minH: 3, density: 1, heightScale: 1 }, chooser: m.chooser, classAt: classSampler(m.flora, m.land.anchor), mapped, keptOut: (x, y) => keep.at(x, y) || !!cellKeep?.at(x, y), wet: (x, y) => keep.wet(x, y) || !!cellKeep?.wet(x, y) || seaOver(land!.heightAt(x, y), x, -y, sea), land }
}

self.onmessage = async (ev: MessageEvent<FarJob>) => {
  const job = ev.data
  if (job.kind === 'start') { start(job); return }
  if (job.kind === 'rule') { if (env) { env.rule = job.rule; env.chooser = job.chooser } sea = job.sea; [keep.roadM, keep.wallM] = job.clear; if (cellKeep) [cellKeep.roadM, cellKeep.wallM] = job.clear; return }
  if (job.kind === 'town') { town = job; streets = job.streets ? new RoadIndex(job.streets) : null; if (job.vt) { cellKeep = new CellKeep(job.size); cellKeep.roadM = keep.roadM; cellKeep.wallM = keep.wallM } return }
  if (job.kind === 'forget') { for (const k of job.keys) cellKeep?.forget(k); return }
  if (job.kind === 'keep') {
    if (job.roads) keep.addRoads(job.roads, job.fresh)
    if (job.homes) keep.addHomes(job.homes)
    if (job.lots) keep.addLots(job.lots)
    if (job.water || job.areas) keep.addWater(job.water ?? [], job.areas)
    return
  }
  if (job.kind === 'mapped') { mapped.add(job.list); return }
  // before anything is waited for: a tile asked for after these houses must know them
  if (job.kind === 'cell') keep.addHomes(job.list)
  try {
    if (job.kind === 'woods') {
      const L = FAR_LEVELS[job.level], s = levelSize(L, env!.rule.cellM)
      await land!.ready(job.x * s - 40, job.y * s - 40, (job.x + 1) * s + 40, (job.y + 1) * s + 40)
      if (town?.vt && job.level === 0) {
        const c = town.size
        for (let y = Math.floor((job.y * s - REACH_M) / c); y <= Math.floor(((job.y + 1) * s + REACH_M) / c); y++) for (let x = Math.floor((job.x * s - REACH_M) / c); x <= Math.floor(((job.x + 1) * s + REACH_M) / c); x++) await coming.get(`${x},${y}`)
      }
      const t0 = performance.now(), t = woodsTile(job.x, job.y, L, env!)
      self.postMessage({ id: job.id, ms: performance.now() - t0, ...t }, { transfer: [t.at.buffer, t.inst.buffer] })
      return
    }
    const t = town!, s = t.size, key = `${job.x},${job.y}`, box = [job.x * s, job.y * s, (job.x + 1) * s, (job.y + 1) * s] as [number, number, number, number]
    let list = job.list, lines = job.lines
    if (t.vt) {
      const read = readCell(job.x, job.y, t)
      const wait = read.then(() => {}, () => {})
      coming.set(key, wait)
      void wait.then(() => { if (coming.get(key) === wait) coming.delete(key) })
      const got = await read
      list = got.list
      lines = [...lines, ...got.lines]
    } else if (job.houses) list = factsOf(list, t.sites, streets ? (x, y) => streets!.nearest(x, y) : null)
    const roads = roadRibbon(lines, box, t.roads.lift), parts: ArrayBufferLike[] = [roads.pos, roads.road, roads.idx, roads.span].map((a) => a.buffer)
    let mass = null, ms = 0
    if (job.houses && list.length) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const b of list) for (const [x, y] of b.ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
      await land!.ready(x0, y0, x1, y1)
      const t0 = performance.now(), plan = planSites(list, land!.heightAt)
      // the ground drawn far off is a coarse one: what stands on it goes deeper, or its foot would show
      mass = await buildMassing(plan.sites.map((q) => ({ ...q, foot: (q.foot ?? q.base) - 2.5 })), job.pool)
      parts.push(...[mass.pos, mass.col, mass.pal, mass.lay, mass.idx, mass.norm, mass.fw, mass.fs, mass.fg].map((a) => a.buffer))
      ms = performance.now() - t0
    }
    self.postMessage({ id: job.id, ms, mass, roads }, { transfer: parts as ArrayBuffer[] })
  } catch (err) {
    self.postMessage({ id: job.id, error: String((err as Error)?.message ?? err) })
  }
}
