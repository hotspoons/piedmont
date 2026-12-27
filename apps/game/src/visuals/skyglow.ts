// What city light and haze leave of the night sky.
//
// The bake measures both over a map (bake/piedmont_bake/nightsky.py, `web/nightsky.json`): `alr`, how many
// times the sky's own light the cities round about add to it, and the haze of each month. From those:
//
//   the faintest star   the naked eye's limit against a sky that bright, less what the air soaks up
//   the stars left      each loses the brightness of the faintest one, so they thin out toward the limit
//                       instead of stopping at it, and the air dims them all
//   the Milky Way       it is a glow and not a point, so it goes by contrast: at a tenth of the sky behind it
//                       nobody sees it, and it has gone long before the bright stars
//
// SKY_MILKYWAY and SKY_STARS are the sky of the darkest place there is; this takes away from them.

export interface NightSkyDoc { v: number; alr: number; aod: number[] }

/** the sky's brightness in magnitudes a square arcsecond, for each step of the Bortle scale (1 to 9) */
const BORTLE = [22, 21.9, 21.7, 21.1, 20, 19.2, 18.6, 18, 17.2]

export interface SkyView {
  /** sky brightness, magnitudes a square arcsecond: 22 is as dark as it gets */
  sqm: number
  /** faintest star to be seen overhead */
  limit: number
  /** share of the stars' and of the Milky Way's light left, 0 to 1 */
  stars: number
  milkyWay: number
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** magnitudes the air overhead takes: its own scatter and ozone, and the haze */
export const airLoss = (aod: number): number => 0.12 + 1.086 * Math.max(0, aod)
/** very clear mountain air, which is what the knobs were set against */
const CLEAR = airLoss(0.05)

/** the haze at a date, running from the middle of one month to the middle of the next */
export function hazeAt(aod: number[] | undefined, ms: number): number {
  if (aod?.length !== 12) return 0.05
  const d = new Date(ms), at = d.getUTCMonth() + (d.getUTCDate() - 15) / 30.4 + 12, i = Math.floor(at), f = at - i
  return aod[i % 12] * (1 - f) + aod[(i + 1) % 12] * f
}

/**
 * `bortle` 1 to 9 overrides the map's measured city light, 0 leaves it. `onStars` / `onMilkyWay` scale what
 * all this does to each: 0 not at all, 1 as it is, 2 twice over. `air` is the share of the air above the eye: the
 * town's glow and the haze are left behind with the rest.
 */
export function skyView(doc: NightSkyDoc | null | undefined, ms: number, bortle = 0, onStars = 1, onMilkyWay = 1, air = 1): SkyView {
  const step = clamp(bortle, 1, 9) - 1, i = Math.min(7, Math.floor(step))
  const sqm = bortle >= 1 ? BORTLE[i] + (BORTLE[i + 1] - BORTLE[i]) * (step - i) : 22 - 2.5 * Math.log10(1 + Math.max(0, doc?.alr ?? 0) * air)
  const lost = Math.max(0, airLoss(hazeAt(doc?.aod, ms)) - CLEAR) * air
  // the naked eye's limit under a sky of this brightness (Schaefer 1990, as the sky-quality meters use it)
  const eye = (m: number) => 7.93 - 5 * Math.log10(10 ** (4.316 - m / 5) + 1), dark = eye(22)
  const contrast = 10 ** (0.4 * (sqm - 22)), seen = clamp((contrast - 0.12) / 0.88, 0, 1) ** 1.5 * 10 ** (-0.4 * lost)
  return {
    sqm,
    limit: dark - (dark - eye(sqm) + lost) * onStars,
    stars: 10 ** (-0.4 * lost * onStars),
    milkyWay: clamp(1 - (1 - seen) * onMilkyWay, 0, 1),
  }
}
