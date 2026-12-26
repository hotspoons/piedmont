// A place's ordinary year: twelve months of means. Measured for a map by its bake (web/climate.json,
// bake/piedmont_bake/climate.py, from NASA POWER); worked out from the latitude alone where it has not been.

export interface Climate {
  /** all twelve long. Mean, mean daily highest and lowest, dew point, Celsius */
  t: number[]
  hi: number[]
  lo: number[]
  dew: number[]
  /** hPa at sea level */
  p: number[]
  /** m/s at 10 m */
  wind: number[]
  /** the bearing it mostly comes from */
  from: number[]
  /** mm a day */
  rain: number[]
  /** share of the sky, 0 to 1 */
  cloud: number[]
}

const FIELDS = ['t', 'hi', 'lo', 'dew', 'p', 'wind', 'from', 'rain', 'cloud'] as const

/** the file as it came, or null when it is not one */
export function readClimate(doc: unknown): Climate | null {
  const d = doc as Record<string, unknown> | null
  if (!d || typeof d !== 'object') return null
  for (const f of FIELDS) {
    const v = d[f]
    if (!Array.isArray(v) || v.length !== 12 || !v.every((n) => Number.isFinite(n))) return null
  }
  return d as unknown as Climate
}

/** A lowland place at this latitude, neither coast nor desert. Good to a few degrees; the bake's is better. */
export function guessClimate(lat: number): Climate {
  const far = Math.abs(lat), months = Array.from({ length: 12 }, (_, m) => m)
  const mean = 27.5 - 0.0085 * far * far, swing = Math.min(20, 0.33 * far)
  // warmest a month after midsummer, on either side of the equator
  const warm = months.map((m) => Math.cos(((m - (lat >= 0 ? 6.6 : 0.6)) * Math.PI) / 6))
  const t = warm.map((w) => mean + swing * w)
  const wet = far < 12 ? 6 : far < 30 ? 2.2 : far < 60 ? 2.9 : 1.2
  return {
    t, hi: t.map((v) => v + 5.5), lo: t.map((v) => v - 5.5),
    dew: t.map((v, m) => v - 5.5 - 0.8 * warm[m]),
    p: months.map((m) => 1015 - warm[m]),
    wind: warm.map((w) => 3.6 - 0.8 * w),
    // the trades, the westerlies, the polar easterlies
    from: months.map(() => (far < 28 ? (lat >= 0 ? 60 : 120) : far < 62 ? 250 : 70)),
    rain: warm.map((w) => wet * (1 + 0.25 * w)),
    cloud: warm.map((w) => (far > 30 ? 0.6 - 0.05 * w : 0.5)),
  }
}

/** a month's numbers at a moment of the year, straight between the middles of the months; `of` 0 to 12 */
export function monthly(v: number[], of: number): number {
  const m = (((of - 0.5) % 12) + 12) % 12, i = Math.floor(m), f = m - i
  return v[i] + (v[(i + 1) % 12] - v[i]) * f
}
/** the same for a bearing, the short way round */
export function monthlyBearing(v: number[], of: number): number {
  const rad = v.map((d) => (d * Math.PI) / 180)
  return ((Math.atan2(monthly(rad.map(Math.sin), of), monthly(rad.map(Math.cos), of)) * 180) / Math.PI + 360) % 360
}
