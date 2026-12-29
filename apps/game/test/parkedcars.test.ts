import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildParkedCars, kerbSpots, parkedWithin, returnParked, takeParked, tickParkedCars, type KerbRoad, type ParkedCar } from '../src/world/parkedcars'

/** a street running east for 300 m, 12 m wide */
const road = (over: Partial<KerbRoad> = {}): KerbRoad => ({
  id: 'way-1', at: (s) => ({ pos: new THREE.Vector3(s, 5, 0), dir: new THREE.Vector3(1, 0, 0) }), len: 300, half: () => 6, off: () => 0,
  highway: 'tertiary', urban: true, kerbed: true, junctions: [150], ...over,
})
const env = { ground: () => 5, edge: () => 3 }

describe('cars at the kerb', () => {
  it('fills a downtown kerb lane, inside the kerb, nose the way that side drives', () => {
    const cars = kerbSpots(road(), env, 0, 300)
    expect(cars.length).toBeGreaterThan(35)
    for (const c of cars) {
      expect(Math.abs(c.z)).toBeGreaterThan(4.4)
      expect(Math.abs(c.z) + 0.95).toBeLessThan(6)
      // +z is the right of an eastbound driver
      expect(Math.sign(Math.cos(c.yaw))).toBe(Math.sign(c.z))
      expect(c.y).toBeCloseTo(5.01, 5)
    }
    for (const a of cars) for (const b of cars) if (a !== b && Math.sign(a.z) === Math.sign(b.z)) expect(Math.abs(a.x - b.x)).toBeGreaterThan(4.9)
  })
  it('keeps off corners, drives, narrow lanes, highways and signed kerbs', () => {
    for (const c of kerbSpots(road(), env, 0, 300)) expect(Math.abs(c.x - 150)).toBeGreaterThan(14)
    expect(kerbSpots(road(), { ...env, edge: () => -1 }, 0, 300)).toHaveLength(0)
    expect(kerbSpots(road({ half: () => 3 }), env, 0, 300)).toHaveLength(0)
    expect(kerbSpots(road({ highway: 'motorway' }), env, 0, 300)).toHaveLength(0)
    expect(kerbSpots(road({ urban: false }), env, 0, 300)).toHaveLength(0)
    expect(kerbSpots(road({ fact: { noParking: ['both'] } }), env, 0, 300)).toHaveLength(0)
    for (const c of kerbSpots(road({ fact: { noParking: ['left'] } }), env, 0, 300)) expect(c.z).toBeGreaterThan(0)
  })
  it('leaves a kerb that is kept clear empty, and nobody else moves', () => {
    const hydrant = { x: 60, z: 7 }
    const keepClear = (x: number, z: number) => Math.hypot(x - hydrant.x, z - hydrant.z) < 6
    const all = kerbSpots(road(), env, 0, 300), kept = kerbSpots(road(), { ...env, keepClear }, 0, 300)
    for (const c of kept) if (c.z > 0) expect(Math.abs(c.x - 60)).toBeGreaterThan(5)
    expect(kept.length).toBeLessThan(all.length)
    expect(kept.filter((c) => c.z < 0)).toEqual(all.filter((c) => c.z < 0))
  })
  it('leaves a subdivision street mostly clear, and a through road empty', () => {
    const through = { urban: false, highway: 'residential', len: 2318, name: 'Patuxent River Road' }
    expect(kerbSpots(road(through), env, 0, 2318)).toHaveLength(0)
    expect(kerbSpots(road({ ...through, len: 800 }), env, 0, 800)).toHaveLength(0)
    expect(kerbSpots(road({ ...through, len: 800, name: 'Eton Way' }), env, 0, 800).length).toBeGreaterThan(0)
    expect(kerbSpots(road({ urban: false, highway: 'residential' }), env, 0, 300).length).toBeLessThan(12)
  })
  it('draws one level at a time, coarser with distance, and none out of sight', () => {
    const g = buildParkedCars(kerbSpots(road(), env, 0, 100))!
    const world = new THREE.Group().add(g)
    const seen = () => { const l: THREE.InstancedMesh[] = []; world.traverseVisible((o) => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh && m.count && !o.name.includes('shade')) l.push(m) }); return { names: new Set(l.map((o) => o.name.split(':').slice(0, 2).join(':'))), tris: Math.max(0, ...l.map((o) => o.geometry.index!.count / 3)) } }
    const at = (x: number) => { tickParkedCars(x, 0); return seen() }
    expect(at(5000).names.size).toBe(0)
    const speck = at(400), mid = at(170), near = at(50)
    expect([...speck.names]).toEqual(['parked-car:speck'])
    expect([...mid.names]).toEqual(['furniture:car'])
    expect([...near.names]).toEqual(['parked-car:near'])
    expect(speck.tris).toBeLessThan(600)
    expect(mid.tris).toBeLessThan(2600)
    expect(near.tris).toBeLessThan(7000)
  })
  it('draws the far ones of all groups together, without who has left and without a street that is gone', () => {
    const all = kerbSpots(road(), env, 0, 200), half = all.length >> 1, world = new THREE.Group()
    const a = buildParkedCars(all.slice(0, half))!, b = buildParkedCars(all.slice(half))!
    world.add(a, b)
    const count = (what: string) => { let n = 0; world.traverseVisible((o) => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh && m.name.includes(what)) n += m.count }); return n }
    tickParkedCars(500, 0)
    expect(count('speck')).toBe(all.length)
    expect(count('shade')).toBe(all.length)
    let car: ParkedCar | null = null
    parkedWithin(all[0].x, all[0].z, 0.1, (c) => { car = c })
    takeParked(car!)
    expect(count('speck')).toBe(all.length - 1)
    returnParked(all[0])
    expect(count('speck')).toBe(all.length)
    world.remove(b)
    tickParkedCars(500, 0)
    expect(count('speck')).toBe(half)
    expect(count('shade')).toBe(half)
    a.visible = false
    tickParkedCars(500, 0)
    expect(count('shade')).toBe(0)
    a.visible = true
    tickParkedCars(0, 0)
    expect(count('speck')).toBe(0)
    expect(count('shade')).toBe(half)
  })
})
