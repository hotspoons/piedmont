// What the weather IS, before anything draws it. Metres, degrees Celsius, hPa, metres a second.
//
// No three.js in src/weather: a provider (simulated or real) can run in a worker or a test, and what draws it
// (visuals/clouds.ts, visuals/weather.ts) takes whatever it says. docs/dev/specs/WEATHER.md has the whole plan.

/** One deck of cloud. Four of them, always there, so one hour can turn into the next without a step. */
export interface CloudLayer {
  /** share of the sky it covers seen from above, 0 to 1 (eight oktas) */
  cover: number
  /** metres above the ground */
  base: number
  /** the tallest of it, metres above the ground */
  top: number
  /** light lost a metre inside it, 1/m: 0.02 a thin stratus, 0.04 the heart of a cumulus */
  extinction: number
  /** 0 an even sheet (stratus, altostratus, cirrostratus), 1 separate pieces (stratocumulus, altocumulus, cirrus) */
  broken: number
}

export interface Wind {
  /** metres above the ground */
  height: number
  speed: number
  /** the compass bearing it blows FROM */
  from: number
}

export type RainKind = 'rain' | 'sleet' | 'snow' | 'ice'

/** the air over one place at one time */
export interface Air {
  /** at the ground */
  temperature: number
  dewPoint: number
  /** at sea level */
  pressure: number
  /** lowest first */
  winds: Wind[]
  /** steady rain, mm of water an hour; the showers are the cells' */
  rain: number
  rainKind: RainKind
  /** metres */
  visibility: number
  /** energy for storms, J/kg */
  cape: number
  /** cumulus: separate heaps that sun on the ground sends up */
  heaps: CloudLayer
  /** stratus, stratocumulus, and the grey deck it rains from */
  low: CloudLayer
  /** altocumulus and altostratus */
  mid: CloudLayer
  /** cirrus and cirrostratus */
  high: CloudLayer
}

/** one towering cloud: a shower, or a thunderstorm */
export interface Cell {
  /** the scene's metres, x east, z south */
  x: number
  z: number
  /** of the tower */
  radius: number
  /** metres above the ground */
  base: number
  top: number
  /** 0 to 1: how much of the tower stands, and how much anvil has spread */
  tower: number
  anvil: number
  /** at its middle, mm an hour */
  rain: number
  /** flashes a minute */
  flashes: number
}

/** Where weather comes from. Always answers, at once, from what it holds. */
export interface WeatherProvider {
  /** over a point of the scene, ms since the epoch; without the cells */
  at(x: number, z: number, ms: number): Air
  /** every cell within a map-sized region of the point */
  cells(x: number, z: number, ms: number): Cell[]
}

const mixN = (a: number, b: number, t: number) => a + (b - a) * t

/** the wind at a height, blended as a vector so that 350 and 10 degrees make north */
export function windAt(air: Air, height: number): [x: number, z: number] {
  const w = air.winds
  let i = 0
  while (i < w.length - 2 && w[i + 1].height < height) i++
  const a = w[i], b = w[Math.min(i + 1, w.length - 1)]
  const t = b.height > a.height ? Math.min(1, Math.max(0, (height - a.height) / (b.height - a.height))) : 0
  const go = (v: Wind): [number, number] => {
    const to = ((v.from + 180) * Math.PI) / 180
    return [Math.sin(to) * v.speed, -Math.cos(to) * v.speed]
  }
  const p = go(a), q = go(b)
  return [mixN(p[0], q[0], t), mixN(p[1], q[1], t)]
}

function mixLayer(a: CloudLayer, b: CloudLayer, t: number): CloudLayer {
  // a deck that is not there has no height: the one that is keeps its own
  const h = a.cover < 0.01 ? 1 : b.cover < 0.01 ? 0 : t
  return {
    cover: mixN(a.cover, b.cover, t),
    base: mixN(a.base, b.base, h),
    top: mixN(a.top, b.top, h),
    extinction: mixN(a.extinction, b.extinction, h),
    broken: mixN(a.broken, b.broken, h),
  }
}

export function mixAir(a: Air, b: Air, t: number): Air {
  if (t <= 0) return a
  if (t >= 1) return b
  return {
    temperature: mixN(a.temperature, b.temperature, t),
    dewPoint: mixN(a.dewPoint, b.dewPoint, t),
    pressure: mixN(a.pressure, b.pressure, t),
    winds: b.winds.map((w) => {
      const p = windAt(a, w.height), q = windAt(b, w.height)
      const x = mixN(p[0], q[0], t), z = mixN(p[1], q[1], t)
      return { height: w.height, speed: Math.hypot(x, z), from: ((Math.atan2(-x, z) * 180) / Math.PI + 360) % 360 }
    }),
    rain: mixN(a.rain, b.rain, t),
    rainKind: (b.rain > 0.05 && (t > 0.5 || a.rain <= 0.05) ? b : a).rainKind,
    visibility: 1 / mixN(1 / a.visibility, 1 / b.visibility, t),
    cape: mixN(a.cape, b.cape, t),
    heaps: mixLayer(a.heaps, b.heaps, t),
    low: mixLayer(a.low, b.low, t),
    mid: mixLayer(a.mid, b.mid, t),
    high: mixLayer(a.high, b.high, t),
  }
}

/** what somebody looking up would call it, the lowest first */
export function cloudNames(air: Air, cells: Cell[] = []): string[] {
  const out: string[] = []
  const { heaps, low, mid, high } = air
  if (low.cover > 0.1) out.push(air.rain > 0.3 && low.top - low.base > 1200 ? 'nimbostratus' : low.broken > 0.5 ? 'stratocumulus' : 'stratus')
  if (heaps.cover > 0.05) out.push(heaps.top - heaps.base < 900 ? 'cumulus humilis' : 'cumulus mediocris')
  if (cells.some((c) => c.tower > 0.3)) out.push(cells.some((c) => c.anvil > 0.3) ? 'cumulonimbus' : 'cumulus congestus')
  if (mid.cover > 0.1) out.push(mid.broken > 0.5 ? 'altocumulus' : 'altostratus')
  if (high.cover > 0.1) out.push(high.broken > 0.5 ? 'cirrus' : 'cirrostratus')
  return out
}
