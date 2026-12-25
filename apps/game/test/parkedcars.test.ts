import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildParkedCars, kerbSpots, tickParkedCars, type KerbRoad } from '../src/world/parkedcars'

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
  it('leaves a subdivision street mostly clear', () => {
    expect(kerbSpots(road({ urban: false, highway: 'residential' }), env, 0, 300).length).toBeLessThan(12)
  })
  it('draws the far bodies until someone comes near', () => {
    const g = buildParkedCars(kerbSpots(road(), env, 0, 100))!
    new THREE.Group().add(g)
    const seen = (near: boolean) => g.children.filter((o) => o.name.includes('near') === near && o.visible).length
    tickParkedCars(500, 0)
    expect(seen(true)).toBe(0)
    expect(seen(false)).toBeGreaterThan(0)
    tickParkedCars(5000, 0)
    expect(seen(false)).toBe(0)
    tickParkedCars(50, 0)
    expect(seen(true)).toBeGreaterThan(0)
    expect(seen(false)).toBe(0)
  })
})
