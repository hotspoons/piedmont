// The weathers with a name. The first five are the game's old choices, and their numbers in levels, missions and
// saved knobs stay what they were; the last is no preset but the simulation (simulated.ts).
import { condensationHeight, sight } from './relations'
import type { Air, Cell, CloudLayer, RainKind, WeatherProvider } from './state'

export type PresetName = 'clear' | 'rain' | 'sleet' | 'snow' | 'ice' | 'cloudy' | 'overcast' | 'storm'

/** no cloud in this deck; its height is where it would be */
const none = (base: number, top: number): CloudLayer => ({ cover: 0, base, top, extinction: 0.02, broken: 1 })

function air(o: Partial<Air> & { temperature: number; dewPoint: number; wind: number; from: number }): Air {
  const { wind, from, ...rest } = o
  const rain = rest.rain ?? 0, kind: RainKind = rest.rainKind ?? 'rain'
  return {
    pressure: 1015, rain, rainKind: kind, cape: 0,
    visibility: sight(0.5, rain, kind),
    winds: [{ height: 10, speed: wind, from }, { height: 1500, speed: wind * 1.8, from: from + 15 }, { height: 5500, speed: wind * 2.6 + 4, from: from + 30 }, { height: 11000, speed: wind * 3 + 12, from: from + 35 }],
    heaps: none(1200, 2200), low: none(500, 900), mid: none(3600, 4000), high: none(8500, 9500),
    ...rest,
  }
}

const rainDeck = (base: number, top: number): CloudLayer => ({ cover: 1, base, top, extinction: 0.03, broken: 0.15 })

export const PRESETS: Record<PresetName, Air> = {
  // a fine day has some cumulus in it, and a few streaks of ice far up
  clear: air({
    temperature: 27, dewPoint: 18, wind: 4, from: 255, pressure: 1019, visibility: 24_000,
    heaps: { cover: 0.32, base: condensationHeight(27, 18), top: 2450, extinction: 0.034, broken: 1 },
    high: { cover: 0.3, base: 8800, top: 9600, extinction: 0.0008, broken: 1 },
  }),
  rain: air({ temperature: 14, dewPoint: 12.5, wind: 6, from: 120, pressure: 1003, rain: 5, visibility: 7500, low: rainDeck(420, 1500), mid: { cover: 1, base: 3000, top: 4500, extinction: 0.008, broken: 0 } }),
  sleet: air({ temperature: 1, dewPoint: 0, wind: 7, from: 50, pressure: 1004, rain: 3, rainKind: 'sleet', visibility: 6300, low: rainDeck(380, 1600), mid: { cover: 1, base: 3000, top: 4500, extinction: 0.008, broken: 0 } }),
  snow: air({ temperature: -3, dewPoint: -4, wind: 4.5, from: 40, pressure: 1006, rain: 1.5, rainKind: 'snow', visibility: 5300, low: rainDeck(350, 1700), mid: { cover: 1, base: 3000, top: 5000, extinction: 0.008, broken: 0 } }),
  ice: air({ temperature: -1, dewPoint: -2, wind: 4, from: 60, pressure: 1010, rain: 1.5, rainKind: 'ice', visibility: 10_000, low: { ...rainDeck(450, 1000), extinction: 0.02 } }),
  cloudy: air({
    temperature: 18, dewPoint: 11.5, wind: 5, from: 280, pressure: 1014, visibility: 26_000,
    low: { cover: 0.72, base: 1150, top: 1650, extinction: 0.03, broken: 1 },
    mid: { cover: 0.35, base: 3800, top: 4100, extinction: 0.008, broken: 1 },
  }),
  overcast: air({ temperature: 11, dewPoint: 9, wind: 4.5, from: 70, pressure: 1010, visibility: 14_000, low: { cover: 1, base: 480, top: 950, extinction: 0.028, broken: 0.1 } }),
  storm: air({
    temperature: 30, dewPoint: 23, wind: 5, from: 215, pressure: 1006, cape: 2800, visibility: 15_000,
    heaps: { cover: 0.42, base: condensationHeight(30, 23), top: 2900, extinction: 0.036, broken: 1 },
    mid: { cover: 0.3, base: 4200, top: 4500, extinction: 0.008, broken: 1 },
    high: { cover: 0.35, base: 10_500, top: 11_800, extinction: 0.0008, broken: 0.6 },
  }),
}

/** the storm's towers: one all but overhead, the rest of the line coming up behind it */
const STORM: Cell[] = [[1500, 1000, 6200, 1, 45], [-15_000, 9000, 5200, 0.8, 30], [-8000, -16_000, 5600, 0.9, 35], [-34_000, 26_000, 6000, 1, 45], [24_000, -21_000, 4600, 0.5, 12]]
  .map(([x, z, radius, anvil, rain]) => ({ x, z, radius, base: PRESETS.storm.heaps.base, top: 12_600, tower: 1, anvil, rain, flashes: rain / 8 }))

export function preset(name: PresetName): WeatherProvider {
  return { at: () => PRESETS[name], cells: () => (name === 'storm' ? STORM : []) }
}
