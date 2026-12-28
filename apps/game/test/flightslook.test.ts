import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { FLIGHTS, FlightSystem, type Shown } from '../src/flights/system'
import { flightLabel } from '../src/flights/traffic'
import { kindOf } from '../src/flights/kinds'
import { Track } from '../src/flights/track'
import { craftGeometry, FlightsDraw, type FlightView } from '../src/visuals/flights'
import { PRESETS } from '../src/weather/presets'

const craft = (type: string, category = 'A3') => { const k = kindOf(type, category)!; return { id: 'a', callsign: 'TST12', type, kind: k.kind, sure: k.sure, airline: '', military: false, track: new Track([]) } }
const shown = (id: string, z: number, over: Partial<Shown> = {}): Shown => ({ id, craft: craft('B738'), x: 0, y: 500, z, vx: 100, vy: 0, vz: 0, nose: [1, 0, 0], back: [0, 1, 0], speed: 100, climb: 0, above: 500, ground: false, bank: 0, pitch: 0, gear: 1, flaps: 1, show: 1, live: false, age: 0, ...over })
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 120_000)
camera.position.set(0, 500, 0); camera.updateMatrixWorld(true)
const view = (o: Partial<FlightView> = {}): FlightView => ({ camera, width: 1280, height: 720, night: 0, air: PRESETS.clear, ground: 0, clouds: null, veil: false, contrails: 1, clock: 1, ...o })

describe('what is drawn of an aircraft', () => {
  it('has no more buffers to a draw than WebGPU takes, which is eight', () => {
    const buffers = new Set(Object.values(craftGeometry(kindOf('B738', 'A3')!.kind, 4).geo.attributes).map((a) => ('data' in a ? a.data : a)))
    expect(buffers.size).toBeLessThanOrEqual(8)
  })
  it('is a shape when near, strokes when far, and nothing behind the eye', () => {
    const d = new FlightsDraw()
    d.update([shown('near', -300)], view())
    expect(d.stats.shapes).toBe(1)
    expect(d.stats.strokes).toBe(0)
    d.update([shown('far', -30_000)], view())
    expect(d.stats.shapes).toBe(0)
    expect(d.stats.strokes).toBeGreaterThan(2)
    d.update([shown('behind', 30_000)], view())
    expect(d.stats.shapes + d.stats.strokes + d.stats.lamps).toBe(0)
  })
  it('builds one new shape a frame', () => {
    const d = new FlightsDraw(), two = [shown('a', -300), shown('b', -400, { craft: craft('A388', 'A5') })]
    d.update(two, view())
    expect(d.stats.shapes).toBe(1)
    d.update(two, view())
    expect(d.stats.shapes).toBe(2)
  })
  it('leaves a trail high up in the cold only', () => {
    const d = new FlightsDraw(), high = shown('h', -9000, { y: 11_000, above: 11_000 })
    d.update([high], view({ contrails: 0 }))
    const without = d.stats.strokes
    d.update([high], view())
    expect(d.stats.strokes).toBe(without + 4)
  })
})

describe('its name', () => {
  it('is the type where that is known, and the designator where a stand-in is drawn', () => {
    expect(flightLabel(shown('a', 0))).toMatch(/^TST12 Boeing 737-800/)
    expect(flightLabel(shown('a', 0, { craft: craft('ZZZ9') }))).toBe('TST12 ZZZ9')
  })
})

it('a world clock that stands still holds simulated aircraft where they are', () => {
  const s = new FlightSystem(), eye = { x: 0, y: 0, z: 0 }, now = Date.UTC(2026, 11, 28, 18)
  s.setPlace({ lat: 39, lon: -76.7 }, 0, [])
  s.choose(FLIGHTS[1])
  s.tick(now, now, 0.016, eye)
  const far = [...s.shown.values()].filter((q) => Math.hypot(q.x, q.z) > 40_000), was = far.map((q) => q.x)
  expect(far.length).toBeGreaterThan(5)
  for (let i = 0; i < 25; i++) s.tick(now + i * 1000, now, 0.5, eye)
  expect(far.map((q) => q.x)).toEqual(was)
})
