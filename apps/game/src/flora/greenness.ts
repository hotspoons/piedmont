// When it is green HERE: the map's `web/greenness.json` (bake/piedmont_bake/greenness.py), if it was measured.
//
// The palettes and the species' dates in this folder were drawn for one place, Crofton in Maryland. Nothing
// else is a table: a satellite watched the grass and the trees of both places through the same years, and what
// is moved here is only the DIFFERENCE between the two. A Californian hill comes out straw in July and green
// in February because it was, and Crofton comes out exactly as it was drawn.
import { DATA_BASE } from '../world/site'

/** greenness (NDVI) of each cover through the year, one number a composite; `days` is the day each one starts */
export interface GreennessDoc { v: 1; days: number[]; grass?: number[]; trees?: number[]; shrub?: number[]; crop?: number[]; source?: string }

/** where the palettes were drawn, measured the same way (38.99 N 76.68 W, 2019–2023: the numbers `piedmont_bake greenness` writes there) */
export const HOME = {
  grass: [0.485, 0.457, 0.44, 0.447, 0.495, 0.57, 0.64, 0.686, 0.704, 0.712, 0.726, 0.745, 0.749, 0.748, 0.756, 0.75, 0.728, 0.699, 0.664, 0.631, 0.595, 0.557, 0.52],
  trees: [0.476, 0.465, 0.459, 0.458, 0.469, 0.506, 0.606, 0.749, 0.834, 0.857, 0.863, 0.865, 0.862, 0.858, 0.856, 0.85, 0.835, 0.797, 0.723, 0.623, 0.539, 0.502, 0.488],
}
const EVERY = 16, YEAR = 365

export async function loadGreenness(slug: string): Promise<GreennessDoc | null> {
  try {
    const r = await fetch(`${DATA_BASE}/sites/${slug}/web/greenness.json`, { cache: 'no-cache', signal: AbortSignal.timeout(8000) })
    // a static host may answer a missing file with its front page
    if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) return null
    const d = (await r.json()) as GreennessDoc
    const whole = (c?: number[]) => !c || (c.length === 23 && c.every(Number.isFinite))
    return d.v === 1 && (d.grass || d.trees) && whole(d.grass) && whole(d.trees) ? d : null
  } catch {
    return null
  }
}

/** a curve on a day: a composite is the best of its sixteen days, so it stands for the middle of them */
export function greenOn(curve: number[], day: number): number {
  const u = ((((day - 1 - EVERY / 2) % YEAR) + YEAR) % YEAR) / EVERY, i = Math.min(22, Math.floor(u))
  // the last composite of a year is cut short by the new one
  const f = i === 22 ? (u - 22) / (YEAR / EVERY - 22) : u - i
  return curve[i] + (curve[(i + 1) % 23] - curve[i]) * f
}

/** The days a wood comes into leaf and drops it: where its curve goes through the middle. `turn`: half a year added below the equator. */
export function leafDays(curve: number[], turn = 0): { out: number | null; off: number | null } {
  const lo = Math.min(...curve), hi = Math.max(...curve), mid = (lo + hi) / 2
  // hardly a season at all: evergreens, or no wood to speak of
  if (hi - lo < 0.15) return { out: null, off: null }
  let out: number | null = null, off: number | null = null
  for (let d = 1; d <= YEAR; d++) {
    const a = greenOn(curve, d - turn), b = greenOn(curve, d + 1 - turn)
    // Out in spring and off in autumn, or it is not the leaves that are being watched: under open oaks the
    // grass dries in June, and that is not a fall.
    if (a < mid && b >= mid && d > 45 && d < 175) out ??= d
    if (a >= mid && b < mid && d > 255 && d < 350) off = d
  }
  return { out, off }
}

export interface PlaceYear {
  /** days to add to the date for the season it is here: half a year south of the equator */
  turn: number
  /** days by which the trees run ahead of Maryland's in autumn and behind in spring; null where nothing says */
  autumn: number | null
  spring: number | null
}
const home = leafDays(HOME.trees)
export function placeYear(doc: GreennessDoc | null, lat: number | null): PlaceYear {
  const turn = lat !== null && lat < 0 ? 182 : 0
  const here = doc?.trees ? leafDays(doc.trees, turn) : { out: null, off: null }
  return { turn, autumn: here.off === null ? null : home.off! - here.off, spring: here.out === null ? null : here.out - home.out! }
}
/** the day of the year whose season this is, in the north */
export const localDay = (day: number, turn: number) => (turn ? ((day - 1 + turn) % YEAR) + 1 : day)

/** how much of a sward is growing, from its greenness: bare earth and straw are 0.2, a meadow in May 0.7 */
const growing = (ndvi: number) => Math.min(1, Math.max(0, (ndvi - 0.2) / 0.5))
/**
 * How the grass here differs from home's on a day of the local year: −1 as green as grass gets where home's is
 * dormant, 0 the same, +1 dead where home's is growing.
 */
export function grassShift(doc: GreennessDoc | null, turn: number, day: number): number | null {
  if (!doc?.grass) return null
  const here = growing(greenOn(doc.grass, day - turn)), there = growing(greenOn(HOME.grass, day))
  const d = there - here
  return Math.abs(d) < 0.02 ? 0 : d > 0 ? d / Math.max(0.25, there) : d / Math.max(0.25, 1 - there)
}
