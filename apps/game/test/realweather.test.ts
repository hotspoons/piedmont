import { describe, expect, it } from 'vitest'
import { join, rateOf, readEcho, tilesFor, towers } from '../src/weather/radar'
import { Real } from '../src/weather/real'
import { airOf, depthOf, looksHigh, readGrid, readSpan, readStations, readWx, skyFrom } from '../src/weather/reports'
import { overcast } from '../src/weather/relations'
import { Simulated } from '../src/weather/simulated'
import { WeatherSystem } from '../src/weather/system'
import type { Ask } from '../src/weather/quiet'

const HEAD = 'station,valid,tmpf,dwpf,drct,sknt,mslp,vsby,skyc1,skyc2,skyc3,skyc4,skyl1,skyl2,skyl3,skyl4,wxcodes'
const NOW = Date.UTC(2026, 11, 27, 2, 0), HOUR = 3_600_000, PLACE = { lat: 39.0123, lon: -76.6987 }
const day = (date: string, station: string, rows: (h: number) => string) => Array.from({ length: 24 }, (_, h) => `${station},${date} ${String(h).padStart(2, '0')}:54,${rows(h)}`).join('\n')

const GRID = JSON.stringify({ properties: {
  temperature: { values: [{ validTime: '2026-12-27T00:00:00+00:00/PT12H', value: 2 }, { validTime: '2026-12-27T12:00:00+00:00/P1D', value: 8 }] },
  dewpoint: { values: [{ validTime: '2026-12-27T00:00:00+00:00/P2D', value: 1 }] },
  skyCover: { values: [{ validTime: '2026-12-27T00:00:00+00:00/PT12H', value: 3 }, { validTime: '2026-12-27T12:00:00+00:00/P1D', value: 100 }] },
  ceilingHeight: { values: [{ validTime: '2026-12-27T12:00:00+00:00/P1D', value: 600 }] },
  quantitativePrecipitation: { values: [{ validTime: '2026-12-27T12:00:00+00:00/PT6H', value: 12 }] },
  weather: { values: [{ validTime: '2026-12-27T12:00:00+00:00/PT6H', value: [{ coverage: 'definite', weather: 'rain', intensity: 'moderate' }] }] },
} })

/** the services, as far as the game asks them; `asked` keeps every address */
function services(answers: { csv?: string; status?: number } = {}) {
  const asked: string[] = []
  const ask = (async (url: string, kind: string) => {
    asked.push(url)
    if (answers.status) return { status: answers.status, body: '' }
    if (kind === 'bytes') return { status: 200, body: new ArrayBuffer(8) }
    if (url.includes('/points/')) return { status: 200, body: JSON.stringify({ properties: { forecastGridData: 'https://api.weather.gov/gridpoints/LWX/1,2', observationStations: 'https://api.weather.gov/gridpoints/LWX/1,2/stations' } }) }
    if (url.endsWith('/stations')) return { status: 200, body: JSON.stringify({ features: ['KNAK', 'KBWI', 'PRIV99'].map((stationIdentifier) => ({ properties: { stationIdentifier } })) }) }
    if (url.includes('/gridpoints/')) return { status: 200, body: GRID }
    return { status: 200, body: answers.csv ?? HEAD }
  }) as Ask
  return { ask, asked }
}
const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve() }

describe('what the weather services write', () => {
  it('reads what falls, how hard, and whether it thunders', () => {
    expect(readWx('')).toEqual({ rain: 0, showers: false, thunder: null })
    expect(readWx('-SN BR')).toMatchObject({ kind: 'snow', showers: false })
    expect(readWx('+TSRA')).toMatchObject({ rain: 12, kind: 'rain', showers: true, thunder: 'here' })
    expect(readWx('VCTS')).toMatchObject({ rain: 0, thunder: 'near' })
    expect(readWx('VCSH').rain).toBe(0)
    expect(readWx('FZDZ').kind).toBe('ice')
    expect(readWx('RASN').kind).toBe('sleet')
    expect(readWx('BLSN').rain).toBe(0)
    // falling, and the machine cannot tell what
    expect(readWx('UP')).toMatchObject({ rain: 1, kind: undefined })
    const about = new Simulated(PLACE).at(0, 0, NOW), kindAt = (temperature: number) => airOf({ ms: NOW, temperature, rain: 1, showers: false, thunder: null }, about).rainKind
    expect([kindAt(8), kindAt(-3)]).toEqual(['rain', 'snow'])
  })
  it('reads a station: units, decks, a sky nobody looked at and a clear one', () => {
    const r = readStations(`${HEAD}\nBWI,2024-07-10 21:54,91.00,77.00,160.00,13.00,1006.40,10.00,FEW,SCT,,,3600.00,25000.00,,,\nBWI,2024-07-10 22:54,50.00,50.00,,0.00,,0.25,VV,,,,,,,,FG\nBWI,2024-07-10 23:54,50.00,50.00,,0.00,,10.00,,,,,,,,,\nBWI,2024-07-11 00:54,50.00,50.00,,0.00,,10.00,CLR,,,,,,,,`).get('BWI')!
    expect(r[0].temperature).toBeCloseTo(32.8, 1)
    expect(r[0].decks!.map((d) => Math.round(d.base))).toEqual([1097, 7620])
    expect(r[1].decks).toEqual([{ cover: 1, base: 30.48 }])
    expect(r[2].decks).toBeUndefined()
    expect(r[3].decks).toEqual([])
    expect(readStations('Too many requests from your IP address, slow down.').size).toBe(0)
  })
  it('spreads a forecast amount over its hours, and stands in no weather that is only possible', () => {
    expect(readSpan('2026-12-26T17:00:00+00:00/P1DT6H')[1] - readSpan('2026-12-26T17:00:00+00:00/P1DT6H')[0]).toBe(30 * HOUR)
    const g = readGrid(GRID)
    expect(g).toHaveLength(36)
    expect(g[13]).toMatchObject({ rain: 2, kind: 'rain', temperature: 8, decks: [{ cover: 1, base: 600 }] })
    expect(g[2]).toMatchObject({ rain: 0, decks: [] })
    expect(readGrid(GRID.replace('definite', 'slight_chance').replace('"value":12', '"value":0.5'))[13].rain).toBe(0)
    expect(readGrid('<html>')).toEqual([])
  })
  it('makes the decks of a report, and leaves the winds aloft to the simulation', () => {
    const about = new Simulated(PLACE).at(0, 0, NOW), air = airOf({ ms: NOW, temperature: 3, dewPoint: 2, wind: 6, from: 40, visibility: 3000, decks: [{ cover: 0.44, base: 200 }, { cover: 1, base: 500 }], rain: 1, kind: 'snow', showers: false, thunder: null }, about)
    expect(air.low).toMatchObject({ cover: 1, base: 500 })
    expect(air.heaps.cover).toBe(0)
    expect(air.visibility).toBe(3000)
    expect(air.winds[0]).toMatchObject({ speed: 6, from: 40 })
    expect(air.winds.slice(1)).toEqual(about.winds.slice(1))
  })
})

describe('storms from the radar', () => {
  it('reads the colours, and stands one tower on a core, where it is', () => {
    expect([...readEcho([255, 226, 0, 255, 213, 0, 0, 255, 0, 0, 0, 0, 69, 104, 166, 255])]).toEqual([40, 52.5, 0, 0].map(Math.floor))
    const where = tilesFor(39, -76.7, 80_000), tiles = where.paths.map(() => new Uint8Array(65536)), e = join(tiles, where, 39, -76.7)
    // a core 20 km east and 30 km north
    for (let i = 0; i < e.dbz.length; i++) { const [x, z] = e.at(i % e.width, Math.floor(i / e.width)); if (Math.hypot(x - 20_000, z + 30_000) < 4000) e.dbz[i] = 55 }
    const t = towers(e, 80_000, 1000)
    expect(t).toHaveLength(1)
    expect(Math.hypot(t[0].x - 20_000, t[0].z + 30_000)).toBeLessThan(700)
    expect(t[0].radius).toBeGreaterThan(3500)
    expect(t[0].top).toBeGreaterThan(11_000)
    expect(rateOf(40)).toBeCloseTo(12.2, 0)
  })
})

describe('real weather', () => {
  const snowy = `${HEAD}\n${day('2024-01-15', 'NAK', () => ',,,,,,,,,,,,,,')}\n${day('2024-01-15', 'BWI', () => '28.40,26.60,40.00,8.00,1012.00,1.00,OVC,,,,900.00,,,,SN')}`
  it('answers at once from the simulation, then turns to the nearest station that looks at the sky', async () => {
    const { ask, asked } = services({ csv: snowy }), then = Date.UTC(2024, 0, 15, 12)
    let changed = 0
    const real = new Real(PLACE, { ask, changed: () => changed++, pixels: async () => null, now: () => NOW, wait: async () => {} })
    expect(real.at(0, 0, then)).toEqual(new Simulated(PLACE).at(0, 0, then))
    await settle()
    expect(changed).toBe(1)
    const air = real.at(0, 0, then)
    expect(air).toMatchObject({ rainKind: 'snow' })
    expect(air.temperature).toBeCloseTo(-2)
    expect(air.low.base).toBeCloseTo(274, 0)
    expect(real.status).toBe('station BWI')
    // the place goes out rounded, and a day held is not asked for again
    expect(asked[0]).toBe('https://api.weather.gov/points/39,-76.7')
    expect(asked[2]).toContain('station=NAK&station=BWI&')
    await settle()
    expect(asked).toHaveLength(3)
  })
  it('takes the days to come from the forecast', async () => {
    const { ask, asked } = services(), real = new Real(PLACE, { ask, changed() {}, pixels: async () => null, now: () => NOW, wait: async () => {} })
    real.at(0, 0, NOW + 13 * HOUR)
    await settle()
    expect(real.at(0, 0, NOW + 13 * HOUR)).toMatchObject({ rain: 2, low: { cover: 1, base: 600 } })
    expect(asked.some((u) => u.includes('mesonet'))).toBe(false)
  })
  it('stays with the simulation when it is turned away, and does not go on knocking', async () => {
    const { ask, asked } = services({ status: 429 }), real = new Real(PLACE, { ask, changed() { throw new Error('nothing came') }, pixels: async () => null, now: () => NOW, wait: async () => {} })
    for (let i = 0; i < 5; i++) { real.at(0, 0, NOW - 30 * HOUR); await settle() }
    expect(asked).toHaveLength(1)
    expect(real.at(0, 0, NOW - 30 * HOUR)).toEqual(new Simulated(PLACE).at(0, 0, NOW - 30 * HOUR))
    expect(real.status).toMatch(/simulated/)
  })
  it('puts one storm where the station heard it when no picture says where', async () => {
    const csv = `${HEAD}\n${day('2012-06-29', 'BWI', (h) => `88.00,75.00,300.00,20.00,1004.00,4.00,BKN,,,,3000.00,,,,${h === 12 ? '+TSRA' : ''}`)}`
    const real = new Real(PLACE, { ask: services({ csv }).ask, changed() {}, pixels: async () => null, now: () => NOW, wait: async () => {} }), then = Date.UTC(2012, 5, 29, 13, 15)
    real.at(0, 0, then)
    await settle()
    const c = real.cells(0, 0, then)
    expect(c).toHaveLength(1)
    expect(Math.hypot(c[0].x, c[0].z)).toBeLessThan(12_000)
  })
  it('has the high cloud from whoever sees it, when the nearest station is a machine', async () => {
    // 2026-12-27, 17:54: Annapolis and Baltimore, 17 and 18 km from the map
    const csv = `${HEAD}\n${day('2026-12-26', 'NAK', () => '45.00,37.00,120.00,4.00,1025.00,10.00,SCT,,,,9500.00,,,,')}\n${day('2026-12-26', 'BWI', () => '44.00,35.00,110.00,5.00,1024.00,10.00,FEW,BKN,BKN,OVC,7500.00,9500.00,13000.00,19000.00,')}`
    const real = new Real(PLACE, { ask: services({ csv }).ask, changed() {}, pixels: async () => null, now: () => NOW, wait: async () => {} }), then = Date.UTC(2026, 11, 26, 18)
    real.at(0, 0, then)
    await settle()
    const air = real.at(0, 0, then)
    expect(real.status).toBe('station NAK, the high cloud from BWI')
    expect(air.temperature).toBeCloseTo(7.2, 1)
    expect(air.mid).toMatchObject({ cover: 0.75, base: 9500 * 0.3048 })
    expect(air.high).toMatchObject({ cover: 1, base: 19_000 * 0.3048 })
    expect(overcast(air)).toBeGreaterThan(0.75)
  })
  it('leaves low cloud to the nearest station, and a sky nobody saw into alone', () => {
    const r = (decks: { cover: number; base: number }[], ms = NOW) => ({ ms, decks, rain: 0, showers: false, thunder: null }), fog = { cover: 1, base: 60 }, ice = { cover: 0.75, base: 7000 }, far = { cover: 0.44, base: 900 }
    expect(looksHigh([r([fog])])).toBe(false)
    expect(skyFrom([r([fog])], [r([far, ice])])[0].decks).toEqual([fog, ice])
    expect(skyFrom([r([fog])], [r([far, ice], NOW - 3 * HOUR)])[0].decks).toEqual([fog])
  })
  it('gives a deck a depth nobody reported: more for a whole one, damp air and rain, never into the next', () => {
    const at = (cover: number, base: number, rh = 0.7, wet = 0, next = Infinity) => depthOf({ cover, base }, NOW, rh, wet, next)
    expect(at(0.44, 3000)).toBeLessThan(700)
    expect(at(1, 3000)).toBeGreaterThan(2 * at(0.44, 3000))
    expect(at(1, 3000, 0.95)).toBeGreaterThan(at(1, 3000, 0.5))
    expect(at(1, 500, 0.95, 4)).toBeGreaterThanOrEqual(1500)
    expect(at(1, 3000, 0.95, 0, 4000)).toBeLessThanOrEqual(850)
    // an hour changes it by little
    for (let h = 0; h < 48; h++) { const f = (k: number) => depthOf({ cover: 1, base: 3000 }, NOW + (h + k) * HOUR, 0.8, 0); expect(Math.abs(f(1) / f(0) - 1)).toBeLessThan(0.45) }
  })
  it('asks nobody until it is chosen', async () => {
    const { ask, asked } = services(), w = new WeatherSystem({ ask, pixels: async () => null, wait: async () => {} })
    w.setPlace(PLACE)
    w.choose('simulated')
    w.tick(NOW, 0.1, 0, 0, 1)
    await settle()
    expect(asked).toEqual([])
    w.choose('real')
    w.tick(NOW - 20 * HOUR, 0.1, 0, 0, 2)
    await settle()
    expect(asked.length).toBeGreaterThan(0)
  })
})
