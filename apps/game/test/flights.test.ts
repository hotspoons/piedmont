import { describe, expect, it } from 'vitest'
import { Anchor } from '@apex/engine/geo/wgs84'
import { metres, readAirports, type Airport } from '../src/flights/airports'
import { KINDS, kindOf } from '../src/flights/kinds'
import { Live, type Answer, type AskFlights } from '../src/flights/live'
import { Simulated } from '../src/flights/simulated'
import { FlightSystem } from '../src/flights/system'
import { Track, type Report } from '../src/flights/track'

const DEG = Math.PI / 180, NOW = Date.UTC(2026, 11, 28, 18), PLACE = { lat: 39.004, lon: -76.683 }
const BWI: Airport = { id: 'KBWI', name: 'Baltimore', size: 'large', lon: -76.668, lat: 39.175, elev: 44.5, airline: true, military: false, country: 'US', runways: [
  { a: [-76.6896, 39.1747, 43, 168], b: [-76.6527, 39.1726, 39.3, 0], name: ['10', '28'], length: 3201, width: 46 },
  { a: [-76.682, 39.1854, 42.4, 0], b: [-76.6624, 39.1642, 39.3, 0], name: ['15R', '33L'], length: 2896, width: 46 },
] }
const rep = (s: number, o: Partial<Report> = {}): Report => ({ ms: NOW + s * 1000, lon: -76.7, lat: 39, alt: 1000, speed: 100, track: 90 * DEG, climb: 0, ground: false, ...o })
const wait = () => new Promise((r) => setTimeout(r, 0))

describe('the way between reports', () => {
  it('goes through both, and does not jump when a late one comes', () => {
    const k = 111_200 * Math.cos(39 * DEG), b = rep(20, { lon: -76.7 + 2000 / k })
    const t = new Track([rep(0), b])
    expect(t.at(NOW).lon).toBeCloseTo(-76.7, 6)
    expect((t.at(NOW + 10_000).lon + 76.7) * k).toBeCloseTo(1000, -1)
    const before = t.at(NOW + 40_000)
    t.add(rep(38, { lon: -76.7 + 3500 / k, lat: 39.002 }), NOW + 40_000)
    expect(metres(before.lon, before.lat, t.at(NOW + 40_000).lon, t.at(NOW + 40_000).lat)).toBeLessThan(2)
    expect(metres(-76.7 + 3700 / k, 39.002, t.at(NOW + 60_000).lon, t.at(NOW + 60_000).lat)).toBeLessThan(2100)
  })
  it('turns the way a right turn goes, and leans into it', () => {
    // a quarter circle of 3 degrees a second to the right, from east to south
    const v = 100, w = 3 * DEG, r = v / w, k = 111_200 * Math.cos(39 * DEG)
    const t = new Track([rep(0), rep(30, { track: Math.PI, lon: -76.7 + r / k, lat: 39 - r / 111_200 })])
    const mid = t.at(NOW + 15_000)
    expect(mid.track / DEG).toBeCloseTo(135, 0)
    expect(mid.turn).toBeGreaterThan(w * 0.7)
    expect(mid.turn).toBeLessThan(w * 1.4)
  })
})

describe('which shape stands for a type', () => {
  it('knows the common ones and has a catch-all for the rest', () => {
    for (const [t, id] of [['B38M', 'b38m'], ['A21N', 'a321n'], ['BCS3', 'a223'], ['E75L', 'e75'], ['C172', 'c172'], ['H60', 'h60'], ['A388', 'a388']]) expect(kindOf(t, 'A3')).toMatchObject({ sure: true, kind: { id } })
    expect(kindOf('ZZZZ', 'A5')).toMatchObject({ sure: false, kind: { id: 'b772' } })
    expect(kindOf('', 'A7')!.kind.rotor).toBeTruthy()
    expect(kindOf('', 'B2')).toBeNull()
    expect(kindOf('', 'C1')).toBeNull()
  })
  it('has every id once', () => { expect(new Set(KINDS.map((k) => k.id)).size).toBe(KINDS.length) })
})

describe('simulated traffic', () => {
  const sim = () => new Simulated(PLACE, [BWI], 40, () => 280 * DEG)
  it('is the same for the same moment, and different at night', () => {
    const a = sim(), b = sim()
    a.tick(NOW); b.tick(NOW - 3_600_000); b.tick(NOW)
    expect([...a.crafts.keys()].sort()).toEqual([...b.crafts.keys()].sort())
    const night = sim()
    night.tick(NOW - 10 * 3_600_000)
    expect(a.crafts.size).toBeGreaterThan(night.crafts.size * 2)
    expect(a.crafts.size).toBeLessThan(250)
  })
  it('lands on the threshold against the wind, and comes down three degrees', () => {
    const s = sim()
    s.tick(NOW)
    const down = [...s.crafts.values()].filter((c) => c.track.last.ground && c.track.reports[0].alt > 1000)
    expect(down.length).toBeGreaterThan(5)
    for (const c of down) {
      const i = c.track.reports.findIndex((r) => r.ground), over = c.track.reports[i - 1], back = c.track.reports[i - 13]
      expect(Math.cos(over.track - 280 * DEG)).toBeGreaterThan(0.5)
      const d = metres(back.lon, back.lat, over.lon, over.lat)
      expect(Math.atan2(back.alt - over.alt, d) / DEG).toBeCloseTo(3, 0)
      expect(Math.min(metres(over.lon, over.lat, -76.6527, 39.1726), metres(over.lon, over.lat, -76.6624, 39.1642))).toBeLessThan(60)
      const speeds = c.track.reports.map((r) => r.speed)
      expect(Math.max(...speeds)).toBeLessThan(260)
    }
  })
})

const answer = (now: number, lon: number): Answer => ({ v: 1, now, next: 30, source: 'adsb.lol', qnh: 1020, list: [['a1', 'SWA1', 'B738', 'A3', 39.1, lon, 10_000, 300, 90, 0, 1, 0], ['g', '', '', 'C1', 39.1, -76.6, 'g', 5, 0, 0, 1, 0]] })

describe('live traffic', () => {
  it('asks one question at a time, only as often as the server says, and only roughly where', async () => {
    const asked: [number, number][] = []
    let t = NOW
    const ask: AskFlights = async (lat, lon) => { asked.push([lat, lon]); return { status: 200, body: answer(t, -76.6) } }
    const l = new Live(PLACE, () => 40, ask)
    l.tick(t); l.tick(t)
    expect(asked).toEqual([[39, -76.75]])
    await wait()
    expect(l.crafts.size).toBe(1) // the service vehicle is not drawn
    for (let s = 0; s < 29; s++) l.tick((t += 1000))
    expect(asked.length).toBe(1)
    l.tick((t += 2000))
    expect(asked.length).toBe(2)
    // 10,000 ft by standard air, on a day of high pressure
    expect(l.crafts.get('a1')!.track.last.alt).toBeCloseTo(3048 + 6.75 * 8.3, 0)
  })
  it('backs off when it is refused, and the simulation flies', async () => {
    let asked = 0
    const f = new FlightSystem(async () => { asked++; return { status: 429, body: null } }), eye = { x: 0, y: 50, z: 0 }
    f.setPlace(PLACE, 40, [BWI]); f.choose('live')
    f.tick(NOW, NOW, 0.016, eye)
    await wait()
    for (let s = 1; s < 100; s++) { f.tick(NOW + s * 1000, NOW + s * 1000, 1, eye); await wait() }
    expect(asked).toBe(2)
    expect(f.source).toMatch(/^simulated: the source has no more/)
    expect(f.shown.size).toBeGreaterThan(20)
    expect(f.credit).toBe('')
  })
  it('is not asked for another date, nor when it was not chosen', async () => {
    let asked = 0
    const f = new FlightSystem(async () => { asked++; return { status: 200, body: answer(NOW, -76.6) } }), eye = { x: 0, y: 50, z: 0 }
    f.setPlace(PLACE, 40, [BWI]); f.choose('simulated')
    f.tick(NOW, NOW, 0.016, eye)
    f.choose('live')
    f.tick(NOW, NOW - 86_400_000, 0.016, eye)
    expect(asked).toBe(0)
    f.tick(NOW, NOW, 0.016, eye)
    await wait()
    expect(asked).toBe(1)
    f.tick(NOW + 100, NOW + 100, 0.1, eye)
    expect([...f.shown.values()].filter((s) => s.live).length).toBe(1)
    expect(f.credit).toBe('adsb.lol')
  })
})

describe('where it is in the scene', () => {
  it('is on the round earth, upright there, with its nose the way it goes', async () => {
    const f = new FlightSystem(async () => ({ status: 200, body: { ...answer(NOW, -73.0), list: [['a1', 'SWA1', 'B738', 'A3', 39.004, -73.0, 35_000, 450, 90, 0, 0, 0]] } as Answer })), eye = { x: 0, y: 50, z: 0 }
    f.setPlace(PLACE, 40, []); f.choose('live')
    f.tick(NOW, NOW, 0.016, eye); await wait(); f.tick(NOW + 34_000, NOW, 0.016, eye)
    const s = [...f.shown.values()].find((v) => v.live)!, o = [0, 0, 0]
    const p = s.craft.track.at(NOW)
    new Anchor(PLACE.lon, PLACE.lat, 0).toLocal(p.lon, p.lat, p.alt, o)
    expect(s.x).toBeCloseTo(o[0], 0)
    // 318 km off, the ground is eight kilometres below the flat
    expect(s.y).toBeGreaterThan(2200); expect(s.y).toBeLessThan(3400)
    expect(s.nose[0]).toBeGreaterThan(0.98)
    expect(s.back[0]).toBeGreaterThan(0.01) // it leans away with the ground
    expect(s.nose[0] * s.back[0] + s.nose[1] * s.back[1] + s.nose[2] * s.back[2]).toBeCloseTo(0, 6)
  })
})

it('reads the airports file and leaves out what makes no sense', () => {
  expect(readAirports({ v: 1, airports: [BWI, { id: 'x' }, { ...BWI, runways: [{ a: [1], b: [] }] }] }).map((a) => a.runways.length)).toEqual([2, 0])
  expect(readAirports('<!doctype')).toEqual([])
})
