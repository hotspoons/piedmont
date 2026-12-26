// WHICH TREE it is, how it is turned, and how deep in a wood it stands. Asked by the trees near the eye
// (world/trees.ts) and, in a worker, by the far woods (world/farwoods.ts): a card that becomes a tree must
// have been that tree all along.
//
// Pure: no THREE, no tuning.
import { plantHash } from './lodmath'
import { draw, type Mix } from './mix'

/** the site's own species, off its bake (world/flora.ts `table`), as plain data a worker can be sent */
export interface FloraTable {
  /** class index per pixel, 255 none; with the raster's shape and place */
  grid: Uint8Array | null
  size: [number, number]
  res: number
  bbox: [number, number, number, number]
  geo: { n: number; lon: number[]; lat: number[] } | null
  /** per class: its mix as catalogue ids, with each species' measured canopy height here */
  mixes: { id: string; w: number; hm: number | null }[][]
  developed: boolean[]
  siteMix: { id: string; w: number; hm: number | null }[]
}

/** a grown tree the planter may choose */
export interface Kind { id: string; habit: 'open' | 'forest'; height: number }

export interface Chooser {
  kinds: readonly Kind[]
  region: { forest: Mix; street: Mix; small: Mix }
  table: Pick<FloraTable, 'mixes' | 'developed' | 'siteMix'> | null
  /** TREE_SPECIES holds one kind everywhere: no understorey species */
  forced: boolean
}

/** below this a hardwood species is a young tree, and half of them are understorey species instead */
const SMALL_H = 8
/** what an adjustment area's old leaf-kind words mean now */
const OVERRIDE: Record<string, string[]> = { oak: ['white-oak', 'red-oak'], ash: ['red-maple', 'sweetgum'], aspen: ['tulip-poplar', 'aspen'], pine: ['loblolly-pine', 'virginia-pine', 'spruce'] }

/** trees within STAND_R of one that make it a stand */
export const STAND_R = 14
export const STAND_N = 7

/** the row of `kinds` a tree draws. `cls` is the flora class under it (-1: none there), `stand` that others crowd it */
export function chooseKind(t: { x: number; z: number; h: number; kind?: string; species?: string }, stand: boolean, cls: number, c: Chooser): number {
  const u = plantHash(t.x + 31.7, t.z - 12.3), u2 = plantHash(t.z + 5.1, t.x), kinds = c.kinds
  const has = (id: string) => { for (const k of kinds) if (k.id === id) return true; return false }
  let id: string | null = null
  if (t.kind && has(t.kind)) id = t.kind
  if (!id && t.species) id = draw((OVERRIDE[t.species] ?? []).map((k) => [k, 1] as [string, number]), u, has)
  if (!id && !c.forced && t.h < SMALL_H && u2 < 0.6) id = draw(c.region.small, u, has)
  if (!id && c.table) {
    if (cls >= 0 && c.table.developed[cls] && !stand && u2 < 0.6) id = draw(c.region.street, u, has)
    if (!id) {
      const own = cls >= 0 ? c.table.mixes[cls] : null
      id = draw((own?.length ? own : c.table.siteMix).map((s) => [s.id, s.w * heightAffinity(t.h, s.hm)] as [string, number]), u, has)
    }
  }
  id ??= draw(stand ? c.region.forest : c.region.street, u, has) ?? kinds[Math.floor(u * kinds.length)]?.id ?? null
  const want = stand && !t.kind ? 'forest' : 'open'
  let any = -1
  for (let i = 0; i < kinds.length; i++) if (kinds[i].id === id) { if (kinds[i].habit === want) return i; if (any < 0) any = i }
  return Math.max(0, any)
}

/** where a tree faces and how wide it is against its height */
export const yawOf = (x: number, z: number): number => plantHash(x - 7.7, z + 3.9) * Math.PI * 2
export function wideOf(x: number, z: number, h: number, kindHeight: number): number {
  // a tree half its species' height is not half as wide
  const young = Math.pow(Math.min(1.6, Math.max(0.3, h / kindHeight)), -0.3)
  return (0.86 + 0.28 * plantHash(z - 1.3, x + 9.1)) * Math.min(1.35, Math.max(0.85, young))
}

/** how deep in a wood a tree stands rides in the fraction of its row number (flora/impostor.ts) */
export const STAND_PACK = 0.9
const RING = Array.from({ length: 10 }, (_, k) => { const r = k & 1 ? 9 : 15; return [Math.cos(k * 0.628) * r, Math.sin(k * 0.628) * r] as const })
/** 0 in the open .. 1 with crowns all round it. From the measured canopy, so mesh and card agree whenever they ask */
export function standAmong(canopy: (x: number, z: number) => number, x: number, z: number): number {
  let n = 0
  for (const [a, b] of RING) if (canopy(x + a, z + b) > 6) n++
  const u = Math.min(1, Math.max(0, (n - 5) / 5))
  return u * u * (3 - 2 * u)
}

/**
 * How well a measured canopy height matches a species' measured height in this road band. Both are
 * lidar: "a 40 m stem in a redwood mix is a redwood and an 8 m one is a tanoak" is arithmetic over
 * two measurements. A species with no measured height scores 1 and is chosen on its weight alone.
 */
export function heightAffinity(h: number, hm: number | null | undefined): number {
  if (!hm || hm <= 0) return 1
  const d = (h - hm) / Math.max(4, hm * 0.7)
  return Math.exp(-d * d)
}
