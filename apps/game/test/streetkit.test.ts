// world/streetkit.ts: the street's OSM objects stood up as instanced kit (PLAN-CITY-SWARM W2).
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildStreetKit } from '../src/world/streetkit'
import type { Manifest } from '../src/world/site'

const street: NonNullable<Manifest['street']> = [
  { kind: 'lamp', id: 'node/1', x: 10, y: 20, z: 5 },
  { kind: 'lamp', id: 'node/2', x: 12, y: 20, z: 5, h_m: 9.52 },
  { kind: 'bench', id: 'node/3', x: 30, y: 40, z: 6, tags: { direction: '90' } },
  { kind: 'subway_entrance', id: 'node/4', x: 50, y: 60, z: 7, tags: { name: 'Metro Center' } },
  { kind: 'hydrant', id: 'node/5', x: 70, y: 80, z: 8 },
  { kind: 'tree', id: 'node/6', x: 90, y: 100, z: 9 },
  { kind: 'kerb', id: 'node/7', x: 90, y: 100, z: 9 },
]
const manifest = { street } as unknown as Manifest

describe('buildStreetKit', () => {
  it('stands every kind with a shape, counts the rest as skipped', () => {
    const r = buildStreetKit(manifest, () => 3)
    expect(r.counts).toEqual({ lamp: 2, bench: 1, subway_entrance: 1, hydrant: 1 })
    expect(r.skipped).toEqual({ tree: 1, kerb: 1 })
    const names = r.group.children.map((c) => c.name).sort()
    // a lamp and a Metro entrance each have a glowing part on the emissive material
    expect(names).toEqual(['furniture:kit:bench', 'furniture:kit:hydrant', 'furniture:kit:lamp', 'furniture:kit:lamp:face', 'furniture:kit:subway_entrance:face', 'furniture:kit:subway_entrance:face'])
  })

  it('stands on the ground the world gives it, in three’s frame (site y is −z)', () => {
    const r = buildStreetKit(manifest, (x, z) => (x === 30 && z === -40 ? 11 : null))
    const bench = r.group.children.find((c) => c.name === 'furniture:kit:bench') as THREE.InstancedMesh
    const m = new THREE.Matrix4()
    bench.getMatrixAt(0, m)
    const p = new THREE.Vector3().setFromMatrixPosition(m)
    expect([p.x, p.y, p.z]).toEqual([30, 11, -40])
    const lamp = r.group.children.find((c) => c.name === 'furniture:kit:lamp') as THREE.InstancedMesh
    lamp.getMatrixAt(0, m)
    expect(new THREE.Vector3().setFromMatrixPosition(m).y).toBe(5) // no ground yet: the bake's z
  })

  it('a tagged height scales a pole; a direction tag turns the object', () => {
    const r = buildStreetKit(manifest, () => 0)
    const lamp = r.group.children.find((c) => c.name === 'furniture:kit:lamp') as THREE.InstancedMesh
    const m = new THREE.Matrix4()
    const s = new THREE.Vector3()
    lamp.getMatrixAt(1, m)
    m.decompose(new THREE.Vector3(), new THREE.Quaternion(), s)
    expect(s.y).toBeCloseTo(2)
    const bench = r.group.children.find((c) => c.name === 'furniture:kit:bench') as THREE.InstancedMesh
    bench.getMatrixAt(0, m)
    const q = new THREE.Quaternion()
    m.decompose(new THREE.Vector3(), q, s)
    const e = new THREE.Euler().setFromQuaternion(q)
    expect(Math.abs(e.y)).toBeCloseTo(Math.PI / 2)
  })

  it('an empty street is an empty group', () => {
    const r = buildStreetKit({ street: [] } as unknown as Manifest, () => 0)
    expect(r.group.children.length).toBe(0)
  })
})
