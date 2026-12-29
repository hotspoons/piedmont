// What follows from what, in air. Textbook relations, so no map needs numbers of its own.
import type { Air, Cell, RainKind } from './state'

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (lo: number, hi: number, v: number) => { const t = clamp((v - lo) / (hi - lo)); return t * t * (3 - 2 * t) }
/** 1 at the middle, falling away over `width` */
export const bump = (v: number, middle: number, width: number) => Math.exp(-(((v - middle) / width) ** 2))

/**
 * Height above the ground where air lifted off it turns to cloud: 125 m for each degree between the
 * temperature and the dew point (Espy; good to a few per cent in a well mixed afternoon).
 */
export function condensationHeight(temperature: number, dewPoint: number): number {
  return Math.max(0, 125 * (temperature - dewPoint))
}

/** hPa of water vapour that air at this temperature can hold (Bolton 1980) */
export const vapour = (t: number) => 6.112 * Math.exp((17.67 * t) / (t + 243.5))
/** relative humidity, 0 to 1 */
export const humidity = (temperature: number, dewPoint: number) => clamp(vapour(dewPoint) / vapour(temperature))

/** where the troposphere ends and anvils spread: 17 km at the equator, 9 at the poles, higher in summer */
export function tropopause(lat: number, summer: number): number {
  return 8300 + 8300 * Math.cos((lat * Math.PI) / 180) ** 2 + (summer - 0.5) * 1800 * Math.sin((Math.abs(lat) * Math.PI) / 180)
}

/**
 * Lift air off the ground and see how far it goes: dry to its cloud base, then warmed by its own rain. `lapse` is
 * how fast the air around it cools with height above that base, K a km. Returns the energy it gains (J/kg, four
 * tenths taken off for the dry air it drags in) and the height where it stops.
 */
export function lift(temperature: number, dewPoint: number, lapse: number, ceiling: number): { cape: number; top: number } {
  const base = condensationHeight(temperature, dewPoint), step = 250
  let parcel = temperature - 0.0098 * base, around = parcel, cape = 0, top = base
  for (let z = base; z < ceiling + 1500; z += step) {
    const K = parcel + 273.15, p = 1013 * Math.exp(-z / 8000)
    const e = Math.min(vapour(parcel), p * 0.4), w = (0.622 * e) / (p - e)
    const wet = (9.81 * (1 + (2.5e6 * w) / (287 * K))) / (1005 + (2.5e6 ** 2 * w * 0.622) / (287 * K * K))
    parcel -= wet * step
    around -= z < ceiling ? (lapse / 1000) * step : 0
    const push = (9.81 * (parcel - around)) / (around + 273.15)
    if (push <= 0) { if (cape > 0) break; continue }
    cape += push * step
    top = z + step
  }
  return { cape: cape * 0.6, top }
}

/**
 * How far one can see, metres. Damp swells the haze (the last few per cent of humidity do most of it), and
 * rain and snow are counted by how much light they stop (Atlas 1953 for rain; snow stops ten times as much).
 */
export function sight(rh: number, rain: number, kind: RainKind): number {
  const haze = 0.1 * (1 - clamp(rh, 0, 0.995)) ** -0.55
  const falling = rain > 0 ? (kind === 'snow' ? 1.6 * rain ** 0.8 : (kind === 'sleet' ? 0.5 : 0.24) * rain ** 0.63) : 0
  return (3912 / (haze + falling))
}

/** What reaches the ground, from the temperature there and of the warmest air on the way down. */
export function rainKind(ground: number, aloft: number): RainKind {
  if (ground > 2) return 'rain'
  if (aloft < 0) return ground < 1 ? 'snow' : 'sleet'
  return ground > 0.5 ? 'rain' : aloft > 2 ? 'ice' : 'sleet'
}

/** rain at a point under the cells, mm an hour */
export function rainUnder(cells: Cell[], x: number, z: number): number {
  let sum = 0
  for (const c of cells) if (c.rain > 0) sum += c.rain * Math.exp(-(((x - c.x) ** 2 + (z - c.z) ** 2) / (0.8 * c.radius) ** 2))
  return sum
}

/**
 * How much of the clear sky is shut off on a day so grey, looking `up` degrees over the horizon. Straight up there
 * is a gap here and there; along the horizon one looks under miles of cloud, and through every gap at the side of
 * the next. So the rim closes first, and a shut day has no bright edge.
 */
export function shutOff(grey: number, up: number): number {
  const over = grey ** 2.5
  return over + (Math.max(over, smooth(0.25, 0.85, grey)) - over) * Math.exp(-Math.max(0, up) / 9)
}

/**
 * How much of a grey day it is, 0 to 1: the share of the sky's own light that comes through cloud. A third of
 * the sky in heaps is a fine day; it is the sheets that shut it. For an eye `h` metres up, only what is over it.
 */
export function overcast(air: Air, cells: Cell[] = [], x = 0, z = 0, h = 0): number {
  const deep = (l: { base: number; top: number }) => Math.max(0, l.top - Math.max(l.base, h))
  const shut = (cover: number, depth: number, from: number) => smooth(from, 1, cover) * (1 - Math.exp(-0.25 * depth))
  let open = 1 - shut(air.heaps.cover, deep(air.heaps) * air.heaps.extinction, 0.45)
  open *= 1 - shut(air.low.cover, deep(air.low) * air.low.extinction, 0.35)
  open *= 1 - 0.8 * shut(air.mid.cover, deep(air.mid) * air.mid.extinction * 2, 0.35)
  // ice is a veil the sun comes through; what is as thick as altostratus up there shuts the sky as that does
  const veil = deep(air.high) * air.high.extinction
  open *= 1 - (0.3 + 0.6 * smooth(1, 3, veil)) * shut(air.high.cover, veil * 2, 0.5)
  for (const c of cells) {
    if (h > c.top) continue
    const d = Math.hypot(x - c.x, z - c.z)
    open *= 1 - 0.95 * c.tower * (1 - smooth(c.radius * 0.7, c.radius * 2, d))
    open *= 1 - 0.45 * c.anvil * (1 - smooth(c.radius * 2, c.radius * 4.5, d))
  }
  return 0.95 * (1 - open)
}

/** a deck this thin in the sky is not the one it rains out of */
const RAINS_FROM = 0.2
/**
 * How much of what falls on the ground falls past an eye `h` metres above it, 0 to 1. Rain is made inside a cloud: all of it
 * is there under the base, less and less up through the cloud, and none over its top. The steady rain is the lowest
 * sheet's (nimbostratus), a shower its own tower's.
 */
export function fallingAt(air: Air, cells: Cell[], x: number, z: number, h: number): number {
  const through = (base: number, top: number) => 1 - smooth(base + (top - base) * 0.35, top, h)
  const shower = rainUnder(cells, x, z), steady = Math.max(0, air.rain - shower)
  if (steady + shower <= 0) return 1
  const deck = [air.low, air.mid, air.heaps, air.high].find((l) => l.cover > RAINS_FROM)
  let sum = steady * (deck ? through(deck.base, deck.top) : 1 - smooth(1500, 3000, h))
  for (const c of cells) if (c.rain > 0) sum += rainUnder([c], x, z) * through(c.base, c.top)
  return clamp(sum / (steady + shower))
}
