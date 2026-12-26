// What the weather IS, before anything draws it. Metres, degrees Celsius, hPa, metres a second.
//
// No three.js in src/weather: a provider (simulated or real) can run in a worker or a test, and the
// renderer (visuals/clouds.ts) takes whatever it says. docs/dev/specs/WEATHER.md has the whole plan.

/** the kinds the renderer has a shape for; the rest of the plan's list joins as it is drawn */
export type CloudKind = 'cumulus' | 'stratus'

export interface CloudLayer {
  kind: CloudKind
  /** share of the sky it covers seen from above, 0 to 1 (eight oktas) */
  cover: number
  /** metres above the ground */
  base: number
  /** the tallest of it, metres above the ground */
  top: number
  /** light lost a metre inside it, 1/m: 0.02 a thin stratus, 0.04 the heart of a cumulus */
  extinction: number
}

/** the air over one place at one time */
export interface Air {
  /** at the ground */
  temperature: number
  dewPoint: number
  /** at sea level */
  pressure: number
  /** the wind that carries the cloud: m/s, and the compass bearing it blows FROM */
  windSpeed: number
  windFrom: number
  layers: CloudLayer[]
}

/**
 * Height above the ground where air lifted off it turns to cloud: 125 m for each degree between the
 * temperature and the dew point (Espy; good to a few per cent in a well mixed afternoon).
 */
export function condensationHeight(temperature: number, dewPoint: number): number {
  return Math.max(0, 125 * (temperature - dewPoint))
}

/** where the cloud goes, m/s in the scene's frame: x east, z south */
export function drift(air: Air): [number, number] {
  const to = ((air.windFrom + 180) * Math.PI) / 180
  return [Math.sin(to) * air.windSpeed, -Math.cos(to) * air.windSpeed]
}

const fair = { temperature: 27, dewPoint: 18 }
const grey = { temperature: 12, dewPoint: 10 }

/** hand-written skies, until the providers are here: the CLOUD_SKY knob picks one */
export const TRIAL_SKIES: Air[] = [
  {
    ...fair, pressure: 1018, windSpeed: 7, windFrom: 270,
    layers: [{ kind: 'cumulus', cover: 0.34, base: condensationHeight(fair.temperature, fair.dewPoint), top: 2500, extinction: 0.034 }],
  },
  {
    ...grey, pressure: 1009, windSpeed: 6, windFrom: 80,
    layers: [{ kind: 'stratus', cover: 1, base: condensationHeight(grey.temperature, grey.dewPoint) + 150, top: 850, extinction: 0.025 }],
  },
  {
    ...fair, pressure: 1014, windSpeed: 7, windFrom: 230,
    layers: [
      { kind: 'cumulus', cover: 0.3, base: condensationHeight(fair.temperature, fair.dewPoint), top: 2300, extinction: 0.034 },
      { kind: 'stratus', cover: 0.45, base: 2700, top: 3000, extinction: 0.02 },
    ],
  },
]
