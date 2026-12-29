import { describe, expect, it } from 'vitest'
import { guessClimate, monthly, monthlyBearing, readClimate, type Climate } from '../src/weather/climate'
import { PRESETS, preset } from '../src/weather/presets'
import { condensationHeight, humidity, lift, overcast, rainKind, rainUnder, shutOff, sight, tropopause } from '../src/weather/relations'
import { Simulated } from '../src/weather/simulated'
import { cloudNames, mixAir, windAt } from '../src/weather/state'
import { WeatherSystem, WEATHERS } from '../src/weather/system'
import { fallingOf, lookOf, WEATHER } from '../src/visuals/weather'

/** NASA POWER for 39.00, -76.70, as the bake writes it */
const MARYLAND: Climate = {
  t: [0.11, 1.3, 5.83, 12.16, 17.64, 22.84, 25.79, 25.13, 21.31, 14.4, 7.85, 2.75],
  hi: [4.1, 5.8, 11, 17.8, 22.8, 27.8, 30.8, 30.1, 26.5, 19.5, 12.7, 6.8], lo: [-3.9, -3.2, 0.6, 6.6, 12.5, 17.9, 20.8, 20.1, 16.1, 9.3, 3, -1.3],
  dew: [-2.83, -1.97, 2.05, 7.69, 13.33, 17.49, 19.02, 18.46, 15.23, 9.78, 4.1, -0.01], p: [1019, 1019, 1018, 1016, 1016, 1014, 1015, 1015, 1018, 1017, 1020, 1020],
  wind: [4.65, 4.72, 4.76, 4.52, 3.74, 3.34, 2.98, 2.96, 3.49, 4, 4.23, 4.3], from: [288, 289, 303, 274, 236, 257, 244, 223, 64, 288, 284, 282],
  rain: [2.16, 2.49, 2.7, 3.07, 3.53, 3.94, 3.75, 3.53, 3.57, 3.38, 2.67, 3.06], cloud: [0.63, 0.62, 0.61, 0.59, 0.62, 0.56, 0.53, 0.53, 0.51, 0.54, 0.55, 0.63],
}
const HOUR = 3_600_000
const maryland = () => new Simulated({ lat: 39, lon: -76.7, climate: MARYLAND })

/** a month looked at every three hours: means, and the rain of the cells spread over the whole region */
function month(s: Simulated, m: number, step = 3) {
  let n = 0, t = 0, steady = 0, showers = 0, most = 0, frozen = 0, wet = 0
  for (let h = 0; h < 30 * 24; h += step) {
    const ms = Date.UTC(2026, m, 1, h, 10), a = s.at(0, 0, ms), c = s.cells(0, 0, ms)
    n++; t += a.temperature; steady += a.rain; most = Math.max(most, c.length)
    showers += c.reduce((q, k) => q + k.rain * Math.PI * (0.8 * k.radius) ** 2, 0) / 160_000 ** 2
    if (a.rain > 0.1) { wet++; if (a.rainKind !== 'rain') frozen++ }
  }
  return { t: t / n, rain: ((steady + showers) / n) * 24, showers: (showers / n) * 24, most, frozen, wet }
}

describe('what follows from what', () => {
  it('forms cloud lower the damper it is', () => {
    expect(condensationHeight(27, 18)).toBe(1125)
    expect(condensationHeight(10, 11)).toBe(0)
    expect(humidity(20, 20)).toBe(1)
    expect(humidity(27, 18)).toBeCloseTo(0.58, 2)
  })
  it('lifts a damp summer afternoon to the top of the weather, and a winter one nowhere', () => {
    const july = lift(32, 23, 6.8, tropopause(39, 1)), january = lift(3, -3, 6.8, tropopause(39, 0))
    expect(july.cape).toBeGreaterThan(1200)
    expect(july.top).toBeGreaterThan(10_000)
    expect(january.cape).toBeLessThan(100)
  })
  it('sees less far in damp, rain and snow', () => {
    expect(sight(0.4, 0, 'rain')).toBeGreaterThan(25_000)
    expect(sight(0.99, 0, 'rain')).toBeLessThan(6000)
    expect(sight(0.8, 10, 'rain')).toBeLessThan(sight(0.8, 1, 'rain'))
    expect(sight(0.8, 1, 'snow')).toBeLessThan(sight(0.8, 1, 'rain') / 2)
  })
  it('freezes what falls by the ground and by the air above it', () => {
    expect([rainKind(8, 3), rainKind(-3, -5), rainKind(-1, 4), rainKind(-1, 1)]).toEqual(['rain', 'snow', 'ice', 'sleet'])
  })
  it('blends winds across north, and keeps a new deck at its own height', () => {
    const a = { ...PRESETS.clear, winds: [{ height: 10, speed: 5, from: 350 }] }, b = { ...PRESETS.overcast, winds: [{ height: 10, speed: 5, from: 10 }] }
    const m = mixAir(a, b, 0.5)
    expect(windAt(m, 10)[0]).toBeCloseTo(0, 5) // from the north: straight south, +z
    expect(windAt(m, 10)[1]).toBeGreaterThan(4.8)
    expect(m.low.cover).toBeCloseTo(0.5)
    expect(m.low.base).toBe(PRESETS.overcast.low.base)
  })
})

describe('climate', () => {
  it('reads the bake’s file and nothing else', () => {
    expect(readClimate({ v: 1, ...MARYLAND })?.t[6]).toBe(25.79)
    expect(readClimate({ ...MARYLAND, rain: [1, 2] })).toBeNull()
    expect(readClimate('<!doctype html>')).toBeNull()
  })
  it('goes round the year without a step, and a bearing the short way', () => {
    expect(monthly(MARYLAND.t, 0)).toBeCloseTo(monthly(MARYLAND.t, 12))
    expect(monthlyBearing([350, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 350], 1)).toBeCloseTo(0, 3)
  })
  it('without a file is warm in the right half of the year', () => {
    const north = guessClimate(45), south = guessClimate(-45)
    expect(north.t[6]).toBeGreaterThan(north.t[0] + 15)
    expect(south.t[0]).toBeGreaterThan(south.t[6] + 15)
  })
})

describe('the simulation', () => {
  it('says the same of the same place and moment, whatever was asked before', () => {
    const ms = Date.UTC(2026, 6, 18, 19), a = maryland(), b = maryland()
    b.cells(9000, 0, ms - 9 * HOUR)
    expect(b.at(100, 200, ms)).toEqual(a.at(100, 200, ms))
    expect(b.cells(0, 0, ms)).toEqual(a.cells(0, 0, ms))
    expect(new Simulated({ lat: 39, lon: -76.7, climate: MARYLAND, seed: 5 }).at(0, 0, ms)).not.toEqual(a.at(0, 0, ms))
  })
  it('has the climate it was given', () => {
    const july = month(maryland(), 6), january = month(maryland(), 0)
    expect(Math.abs(july.t - MARYLAND.t[6])).toBeLessThan(3)
    expect(Math.abs(january.t - MARYLAND.t[0])).toBeLessThan(3)
    for (const [got, asked] of [[july.rain, MARYLAND.rain[6]], [january.rain, MARYLAND.rain[0]]]) {
      expect(got).toBeGreaterThan(asked * 0.4)
      expect(got).toBeLessThan(asked * 2.2)
    }
    // storms are a summer thing, and snow a winter one
    expect(july.showers).toBeGreaterThan(0.3)
    expect(january.most).toBe(0)
    expect(july.frozen).toBe(0)
    expect(january.frozen).toBeGreaterThan(0)
  }, 20_000)
  it('never steps: a minute changes little', () => {
    const s = maryland(), t0 = Date.UTC(2026, 6, 18)
    let a = s.at(0, 0, t0)
    for (let i = 1; i < 24 * 60; i++) {
      const b = s.at(0, 0, t0 + i * 60_000)
      expect(Math.abs(b.temperature - a.temperature)).toBeLessThan(0.15)
      expect(Math.abs(b.low.cover - a.low.cover)).toBeLessThan(0.02)
      expect(Math.abs(b.heaps.top - a.heaps.top)).toBeLessThan(60)
      expect(Math.abs(b.rain - a.rain)).toBeLessThan(0.1)
      a = b
    }
  })
  it('moves its cells with the wind, and they grow and go', () => {
    const s = maryland()
    let ms = Date.UTC(2026, 6, 1, 18)
    while (!s.cells(0, 0, ms).length) ms += 24 * HOUR
    const at = (m: number) => s.cells(0, 0, ms + m * 60_000)
    let most = 0
    for (let m = 0; m < 60; m++) {
      const was = at(m), is = at(m + 1)
      // whatever stands well up is there a minute later, less than 2 km on
      for (const c of was) if (c.tower > 0.2 && Math.abs(c.x) < 70_000 && Math.abs(c.z) < 70_000) expect(is.some((d) => Math.hypot(d.x - c.x, d.z - c.z) < 2000)).toBe(true)
      most = Math.max(most, ...was.map((c) => c.top))
    }
    expect(most).toBeGreaterThan(5000)
  })
})

describe('the sky behind the clouds', () => {
  it('is open to whoever has climbed over the cloud', () => {
    const at = (h: number) => overcast(PRESETS.overcast, [], 0, 0, h)
    expect(at(0)).toBeCloseTo(overcast(PRESETS.overcast))
    expect(at(700)).toBeLessThan(at(0))
    expect(at(700)).toBeGreaterThan(0.3)
    expect(at(1000)).toBe(0)
    // nobody climbs over a storm that easily
    expect(overcast(PRESETS.storm, preset('storm').cells(0), 0, 0, 3000)).toBeGreaterThan(0.85)
  })
  it('has no bright edge on a shut day, and all of itself on a clear one', () => {
    for (const k of ['overcast', 'storm', 'rain', 'snow'] as const) expect(shutOff(overcast(PRESETS[k], preset(k).cells(0)), 0), k).toBeGreaterThan(0.97)
    for (const up of [0, 5, 90]) expect(shutOff(overcast(PRESETS.clear), up)).toBe(0)
    // on a day of broken cloud it closes toward the rim, and never opens
    let last = 1
    for (let up = 0; up <= 90; up += 3) { const s = shutOff(0.56, up); expect(s).toBeLessThanOrEqual(last); last = s }
    expect(shutOff(0.56, 0)).toBeGreaterThan(2 * shutOff(0.56, 90))
  })
})

describe('the choices', () => {
  it('keeps the numbers old levels and worlds hold', () => {
    expect(WEATHERS.slice(0, 5)).toEqual(['clear', 'rain', 'sleet', 'snow', 'ice'])
  })
  it('leaves the five old looks as they were', () => {
    for (const k of ['clear', 'rain', 'sleet', 'snow', 'ice'] as const) {
      const a = PRESETS[k], grey = overcast(a), look = lookOf(a, grey), was = WEATHER[k]
      expect(fallingOf(a)).toBe(k)
      for (const f of ['density', 'drift', 'opacity', 'wet', 'accum', 'grip', 'fall'] as const) expect(look[f], `${k} ${f}`).toBeCloseTo(was[f], 5)
      expect(Math.abs(look.fogScale - was.fogScale), `${k} haze`).toBeLessThan(0.35)
      expect(Math.abs(look.skyMix - was.skyMix), `${k} grey`).toBeLessThan(0.36)
    }
  })
  it('names what is up there', () => {
    expect(cloudNames(PRESETS.clear)).toEqual(['cumulus mediocris', 'cirrus'])
    expect(cloudNames(PRESETS.overcast)).toEqual(['stratus'])
    expect(cloudNames(PRESETS.cloudy)).toEqual(['stratocumulus', 'altocumulus'])
  })
  it('turns one weather into another over some seconds, from where it was', () => {
    const w = new WeatherSystem()
    const run = (from: number, to: number) => { for (let t = from; t < to; t += 0.25) w.tick(0, 0.25, 0, 0, t) }
    run(0, 2)
    expect(w.grey).toBe(0)
    w.choose('storm')
    run(2, 5)
    expect(w.turning).toBe(true)
    expect(w.grey).toBeGreaterThan(0.05)
    expect(w.grey).toBeLessThan(0.9)
    run(5, 12)
    expect(w.grey).toBeGreaterThan(0.85)
    expect(w.air.rain).toBeGreaterThan(20) // the cell's, for whoever stands under it
    expect(rainUnder(w.cells, 60_000, 60_000)).toBeLessThan(0.1)
  })
})
