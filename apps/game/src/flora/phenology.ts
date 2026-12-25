// The year of each species: when it leafs out, turns, and stands bare, as a function of the day.
//
// The dates are for the Maryland piedmont and are GENERAL KNOWLEDGE of when these trees turn there,
// not a measurement: neither the bake nor the regional lists carry phenology. What moves them is
// data: the site's own October warmth where the bake has Daymet, its latitude where it does not.
// The catalogue's `autumn` ramps were drawn for 18 October there, so on that day each species wears
// exactly that ramp; before it a tree is on its way from summer, after it on its way to brown.
import { rampFor, type Colours, type Ramp } from './palette'
import type { Season } from '../visuals/season'

/** days of the year: first leaf turns, height of colour, bare; the share of leaves that hang on all winter; leaf-out begins */
export type Year = [turn: number, peak: number, bare: number, keep: number, out: number]
const YEAR: Record<string, Year> = {
  dogwood: [252, 288, 320, 0, 98], redbud: [260, 292, 315, 0, 92], 'red-maple': [260, 294, 318, 0, 90], sweetgum: [268, 302, 326, 0.02, 100],
  'tulip-poplar': [258, 294, 316, 0, 96], hickory: [264, 294, 315, 0, 110], sycamore: [264, 298, 326, 0.02, 106], elm: [268, 300, 320, 0, 98],
  'river-birch': [260, 292, 314, 0, 96], honeylocust: [264, 293, 311, 0, 112], ginkgo: [278, 308, 318, 0, 102], zelkova: [270, 302, 325, 0, 98],
  beech: [272, 306, 345, 0.16, 108], 'white-oak': [276, 310, 338, 0.04, 108], 'red-oak': [278, 312, 341, 0.05, 106], 'willow-oak': [280, 316, 346, 0.05, 102],
  willow: [282, 318, 336, 0, 84], 'crape-myrtle': [272, 304, 322, 0, 118], aspen: [252, 282, 302, 0, 104], larch: [272, 300, 316, 0, 100],
}
const COMMON: Year = [264, 298, 322, 0, 100]
/** the day the catalogue's autumn ramps were drawn for */
const DRAWN = 291
const BROWN = 0x745638

/** the day a season picked by hand stands for */
export const SEASON_DAY: Record<Season, number> = { winter: 20, spring: 112, summer: 220, autumn: 298 }

/** 1 … 366 from a yyyy-mm-dd */
export function dayOfYear(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1
}

/**
 * The day the plants show for a date. A player who opens the game in December should not meet a bare
 * wood: from 25 April (in leaf) to 1 November they follow the date, and through the cold half of the year they
 * hold the look of 22 October. `winter` (the WINTER_TREES knob) follows the true date all year.
 */
export function plantDay(date: string, winter: boolean): number {
  const md = date.slice(5)
  return winter || (md >= '04-25' && md <= '11-01') ? dayOfYear(date) : dayOfYear(`${date.slice(0, 4)}-10-22`)
}

/** days by which this place runs ahead of Maryland in autumn, and behind it in spring */
export function yearShift(lat: number | null, octoberMax: number | null): { autumn: number; spring: number } {
  const clamp = (v: number) => Math.max(-35, Math.min(35, v))
  // about three days a degree Celsius, and about four a degree of latitude: rules of thumb
  if (octoberMax !== null) { const c = 20.6 - octoberMax; return { autumn: clamp(c * 3), spring: clamp(c * 3) } }
  const n = lat === null ? 0 : lat - 39
  return { autumn: clamp(n * 4), spring: clamp(n * 4) }
}

const smooth = (t: number) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u) }
const mixHex = (a: number, b: number, t: number) => [16, 8, 0].reduce((o, s) => o | (Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t) << s), 0)
export const mixRamp = (a: Ramp, b: Ramp, t: number) => (t <= 0 ? a : t >= 1 ? b : (a.map((v, i) => mixHex(v, b[i], t)) as Ramp))

/** what a plant wears on a day: the share of its leaves still on it, and their colours */
export function leavesOn(id: string, c: Colours, evergreen: boolean, day: number, shift = { autumn: 0, spring: 0 }): { share: number; ramp: Ramp } {
  if (evergreen) return { share: 1, ramp: c.leaf }
  const [turn, peak, bare, keep, out] = YEAR[id] ?? COMMON
  const late = day + shift.autumn, early = day - shift.spring
  const winter = rampFor(c, 'winter', false)
  if (late >= bare + 20 || early < out) return { share: keep, ramp: winter }
  if (day < 200) return { share: keep + (1 - keep) * smooth((early - out) / 26), ramp: mixRamp(mixRamp(winter, rampFor(c, 'spring', false), smooth((early - out) / 11)), c.leaf, smooth((early - out - 12) / 26)) }
  const drawn = Math.min(DRAWN, peak + 3), full = rampFor(c, 'autumn', false)
  // past its height the greens are gone and the deepest colour spreads through the crown
  const high: Ramp = [full[1], full[2], full[2], full[3]], brown: Ramp = [full[3], mixHex(full[3], BROWN, 0.4), BROWN, mixHex(BROWN, winter[3], 0.5)]
  let ramp = c.leaf
  if (late > turn) ramp = mixRamp(c.leaf, full, smooth((late - turn) / (drawn - turn)))
  if (late > drawn) ramp = mixRamp(full, high, smooth((late - drawn) / Math.max(6, peak + 4 - drawn)))
  if (late > peak + 4) ramp = mixRamp(ramp, brown, smooth((late - peak - 4) / (bare - peak)))
  if (late > bare) ramp = mixRamp(ramp, winter, (late - bare) / 20)
  return { share: 1 - (1 - keep) * smooth((late - peak + 9) / (bare - peak + 9)), ramp }
}
/** whose year the understorey keeps, by its leaf kind */
export const LIKE: Record<string, string> = { oak: 'red-oak', ash: 'red-maple', aspen: 'hickory', pine: '', live: '' }
