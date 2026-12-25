import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildRoadside, lampPlan, type RoadsideEnv, type RoadsideRoad } from '../src/world/roadside'
import { routeRefs, signName, speedLimit } from '../src/world/streetfacts'

const road = (o: Partial<RoadsideRoad> = {}): RoadsideRoad => ({
  id: 'r1', len: 400, at: (s) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) }), half: () => 5, off: () => 0,
  highway: 'secondary', urban: false, kerbed: true, junctions: [], ...o,
})
const env = (o: Partial<RoadsideEnv> = {}): RoadsideEnv => {
  const lamps: [number, number][] = []
  return { ground: () => 0, edge: (_x, z) => Math.abs(z) - 5, town: () => true, city: () => false, lampNear: (x, z, r) => lamps.some((l) => Math.hypot(l[0] - x, l[1] - z) < r), addLamp: (x, z) => { lamps.push([x, z]) }, poleNear: () => false, ...o }
}

describe('what stands along a road', () => {
  it('lights a city street every twenty metres, clear of the asphalt, the light at the head', () => {
    const r = buildRoadside(road({ urban: true }), env(), 0, 400)
    expect(r.counts.lamps).toBeGreaterThanOrEqual(12)
    for (const l of r.lamps) { expect(Math.abs(l.z)).toBeGreaterThan(5.4); expect(l.y).toBeGreaterThan(4) }
  })
  it('hangs an arterial lamp over the road from a pole that is off it', () => {
    const r = buildRoadside(road(), env(), 0, 400)
    expect(r.counts.poles).toBeGreaterThan(6)
    expect(r.lamps.length).toBeGreaterThan(2)
    for (const l of r.lamps) { expect(Math.abs(l.z)).toBeLessThan(5); expect(l.dy).toBe(-1) }
    r.group.traverse((o) => {
      const im = o as THREE.InstancedMesh
      if (!im.isInstancedMesh || o.name !== 'furniture:utility') return
      const m = new THREE.Matrix4()
      for (let i = 0; i < im.count; i++) { im.getMatrixAt(i, m); expect(Math.abs(m.elements[14])).toBeGreaterThan(6) }
    })
  })
  it('two chunks of one road stand the same lamps as one', () => {
    const e = env()
    const n = buildRoadside(road({ urban: true }), e, 0, 200).counts.lamps + buildRoadside(road({ urban: true }), e, 200, 400).counts.lamps
    expect(n).toBe(buildRoadside(road({ urban: true }), env(), 0, 400).counts.lamps)
  })
  it('leaves open country, a tagged dark street and a ramp dark', () => {
    expect(buildRoadside(road(), env({ town: () => false }), 0, 400).lamps).toHaveLength(0)
    expect(lampPlan({ highway: 'secondary', urban: true, fact: { lit: false } }, 5)).toBeNull()
    expect(lampPlan({ highway: 'trunk_link', urban: false }, 5)).toBeNull()
    expect(lampPlan({ highway: 'residential', urban: false }, 4)).toBe('corners')
  })
})

describe('what a sign says', () => {
  it('spells a street as its blade does', () => {
    expect(signName('Good Hope Drive')).toBe('Good Hope Dr')
    expect(signName('14th Street Northwest')).toBe('14th St NW')
    expect(signName('North Capitol Street')).toBe('N Capitol St')
    expect(signName('Avenue Road')).toBe('Avenue Rd')
  })
  it('reads routes and limits, the tag first', () => {
    expect(routeRefs('MD 3;MD 450').map((r) => r.num)).toEqual(['3', '450'])
    expect(routeRefs('US 50')[0].kind).toBe('us')
    expect(routeRefs('I 97')[0].kind).toBe('interstate')
    expect(speedLimit({ mph: 35 }, 'residential', false)).toBe(35)
    expect(speedLimit(undefined, 'residential', false)).toBe(25)
    expect(speedLimit(undefined, 'primary', true)).toBe(25)
  })
})

describe('a letter box at a drive', () => {
  it('stands one beside each drive of a subdivision street, off the asphalt, and none at a side street', () => {
    // a 4 m drive at s = 100 on +z, a 12 m street at s = 200
    const edge = (x: number, z: number) => Math.min(Math.abs(z) - 4, z > 0 ? Math.abs(x - 100) - 2 : 99, z > 0 ? Math.abs(x - 200) - 6 : 99)
    const boxes = [1, 2, 3, 4, 5, 6].map((k) => buildRoadside(road({ id: `r${k}`, highway: 'residential', half: () => 4 }), env({ edge }), 0, 400).counts.boxes)
    expect(Math.max(...boxes)).toBe(1)
    expect(boxes.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(3)
  })
})
