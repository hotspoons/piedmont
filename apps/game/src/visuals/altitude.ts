// The sky from high up: less and less of the air is left above the eye.
//
// The same air that makes the blue day (atmosphere.ts) is looked at from where the eye is. Half of it is below
// at 18,000 ft, nine tenths at 60,000: the blue overhead goes to indigo and then to black, what is left of the
// day lies along the horizon, and the horizon itself sinks, because the earth is round. Nothing here is a
// picture of space; it is the sky's own integral, from another place.
//
// The integral is too slow for every metre climbed, so it is taken at a few heights as they are reached and
// mixed between. Row 0 of a table is always the horizon, wherever that has sunk to (`dipAt`), so two of them mix.
import { airAbove, computeSky, dipAt, type RGB, type SkyModel } from './atmosphere'

/** the heights the sky is worked out for, km; the first is the one the ground's own sky has */
const LEVELS = [0.1, 2, 4, 6, 8.5, 11, 14, 17, 20, 24, 30, 38, 50, 80]

export interface HighSky {
  table: Float32Array
  zenith: RGB
  horizonSun: RGB
  horizonAway: RGB
}

/** One sun and one haze, from as many heights as anybody has been at under them. */
export class SkyByHeight {
  private readonly seen = new Map<number, SkyModel>()
  private of: SkyModel | null = null

  /** `ground` is the sky for this sun and haze from the ground; a new one starts over */
  at(km: number, ground: SkyModel, sunElevationDeg: number, mie: number): HighSky {
    if (this.of !== ground) { this.of = ground; this.seen.clear(); this.seen.set(0, ground) }
    if (km <= LEVELS[0]) return ground
    const h = Math.min(km, LEVELS[LEVELS.length - 1])
    let i = 0
    while (i < LEVELS.length - 2 && LEVELS[i + 1] < h) i++
    const level = (k: number): SkyModel => {
      let m = this.seen.get(k)
      if (!m) this.seen.set(k, (m = computeSky(sunElevationDeg, mie, 0.15, LEVELS[k])))
      return m
    }
    const a = level(i), b = level(i + 1)
    // by the air left above and not by metres: that is what the light goes by
    const f = (airAbove(LEVELS[i]) - airAbove(h)) / (airAbove(LEVELS[i]) - airAbove(LEVELS[i + 1]))
    const mix = (x: ArrayLike<number>, y: ArrayLike<number>) => [0, 1, 2].map((c) => x[c] + (y[c] - x[c]) * f) as RGB
    const table = new Float32Array(a.table.length)
    for (let n = 0; n < table.length; n++) table[n] = a.table[n] + (b.table[n] - a.table[n]) * f
    return { table, zenith: mix(a.zenith, b.zenith), horizonSun: mix(a.horizonSun, b.horizonSun), horizonAway: mix(a.horizonAway, b.horizonAway) }
  }
}

/**
 * How much of the night's sky shows by day, 0 to 1: none where airliners fly, the bright stars at 50,000 ft, all of it
 * by 75,000. An eye shaded from the sun sees them about there; a camera set for sunlit ground never would.
 */
export function starsByDay(km: number): number {
  const t = Math.min(1, Math.max(0, (0.16 - airAbove(km)) / (0.16 - 0.055)))
  return t * t * (3 - 2 * t)
}

/** has the eye climbed or sunk far enough since the sky was last made for it to show? */
export const skyMoved = (from: number, to: number): boolean => Math.abs(airAbove(from) - airAbove(to)) > 0.008 || Math.abs(dipAt(from) - dipAt(to)) > 0.002
