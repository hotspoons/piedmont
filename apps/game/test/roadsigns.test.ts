import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildRoadSigns, cardinal, planSigns, type SignedRoad } from '../src/world/roadsigns'
import { SignArt } from '../src/visuals/signface'
import { drawShield, drawSpeed, drawStop, drawYield } from '../src/world/signs'
import type { RoadsideEnv } from '../src/world/roadside'

const road = (o: Partial<SignedRoad> = {}): SignedRoad => ({
  id: 'r1', len: 1000, at: (s) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) }), half: () => 5, off: () => 0,
  highway: 'secondary', urban: false, kerbed: false, junctions: [], name: 'Davidsonville Road', ref: 'MD 424', twoWay: true, signals: [{ s: 500, cross: 'Riedel Road' }], ...o,
})
const env: RoadsideEnv = { ground: () => 0, edge: (_x, z) => Math.abs(z) - 5, town: () => true, city: () => false, lampNear: () => false, addLamp: () => {}, poleNear: () => false }
const taken = () => { const p: number[][] = []; return { near: (x: number, z: number, r: number) => p.some((q) => Math.hypot(q[0] - x, q[1] - z) < r), add: (x: number, z: number) => { p.push([x, z]) } } }

describe('road signs', () => {
  it('posts the tag, both ways on a two-way road and one on a one-way', () => {
    const speeds = (r: SignedRoad) => planSigns(r).filter((p) => p.spec.kind === 'speed')
    expect(new Set(speeds(road()).map((p) => p.way))).toEqual(new Set([1, -1]))
    expect(speeds(road({ twoWay: false })).every((p) => p.way === 1)).toBe(true)
    const s = speeds(road({ fact: { mph: 50 } }))[0].spec
    expect(s.kind === 'speed' && s.mph).toBe(50)
  })
  it('names the next signal before it, on each approach', () => {
    const g = planSigns(road()).filter((p) => p.spec.kind === 'guide')
    expect(g.map((p) => p.way * (500 - p.s)).every((d) => d > 100)).toBe(true)
    expect(g).toHaveLength(2)
  })
  it('stands off the asphalt on the right of its reader, and faces them', () => {
    const { group, count } = buildRoadSigns(road(), env, 0, 1000, taken())
    expect(count).toBeGreaterThan(5)
    const im = group.children.find((o) => o.name === 'furniture:sign:post') as THREE.InstancedMesh
    const m = new THREE.Matrix4()
    for (let i = 0; i < im.count; i++) { im.getMatrixAt(i, m); expect(Math.abs(m.elements[14])).toBeGreaterThan(5.5) }
    // traffic running to +x reads on +z, a face whose normal is −x; the other way about for the rest
    const f = (group.children.find((o) => o.name === 'roadsigns:face') as THREE.Mesh).geometry
    const P = f.getAttribute('position'), N = f.getAttribute('normal')
    for (let i = 0; i < P.count; i++) expect(Math.sign(N.getX(i))).toBe(-Math.sign(P.getZ(i)))
  })
  it('signs a route by the way its traffic runs', () => {
    expect(cardinal(0, -1)).toBe('NORTH')
    expect(cardinal(1, 0)).toBe('EAST')
    expect(cardinal(0.1, 1)).toBe('SOUTH')
    expect(cardinal(-1, 0.1)).toBe('WEST')
  })
  it('winds every plate toward its reader', () => {
    const a = new SignArt()
    drawStop(a, 2, 1); drawYield(a, 2, 1); drawSpeed(a, 2, 35, 1)
    for (const kind of ['us', 'interstate', 'state'] as const) drawShield(a, 2, { kind, state: 'MD', num: '50' }, 1)
    const g = a.faceGeometry(), P = g.getAttribute('position'), ix = g.index!
    const v = [0, 1, 2].map(() => new THREE.Vector3())
    for (let i = 0; i < ix.count; i += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(P, ix.getX(i + k))
      expect(v[1].sub(v[0]).cross(v[2].sub(v[0])).z).toBeLessThanOrEqual(1e-9)
    }
  })
})
