import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { catalogue, newSeen } from '../src/game/world/worldbodies'
import type { Site } from '../src/world/site'

const posts = (xs: number[], name = 'furniture:sign:stop') => {
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 2, 0.1), new THREE.MeshBasicMaterial(), xs.length)
  im.name = name
  xs.forEach((x, i) => im.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 1, 0)))
  return im
}
const site = () => {
  const furniture = new THREE.Group()
  furniture.add(posts([10, 20, 30]))
  const ring = [[0, 0], [10, 0], [10, 8], [0, 8]]
  return { layers: { furniture }, manifest: { buildings: [{ ring, height_m: 6 }] }, groundAt: () => 0 } as unknown as Site
}

describe('the catalogue of what a car can hit', () => {
  it('reads the world once, and after that only what has arrived', () => {
    const s = site(), seen = newSeen()
    const first = catalogue(s, { seen })
    expect(first.filter((p) => p.kind === 'building').length).toBeGreaterThan(0)
    expect(first.filter((p) => p.kind.startsWith('furniture'))).toHaveLength(3)
    expect(catalogue(s, { seen })).toHaveLength(0)
    ;(s.layers as unknown as { furniture: THREE.Group }).furniture.add(posts([40, 50]))
    expect(catalogue(s, { seen }).map((p) => p.x)).toEqual([40, 50])
  })
  it('comes back for a building whose ground had not arrived', () => {
    const s = site(), seen = newSeen()
    const ground = s.groundAt
    ;(s as { groundAt: unknown }).groundAt = () => null
    expect(catalogue(s, { seen }).some((p) => p.kind === 'building')).toBe(false)
    ;(s as { groundAt: unknown }).groundAt = ground
    expect(catalogue(s, { seen }).some((p) => p.kind === 'building')).toBe(true)
  })
  it('does not stand a post at the origin for one that was knocked off', () => {
    const s = site()
    const im = (s.layers as unknown as { furniture: THREE.Group }).furniture.children[0] as THREE.InstancedMesh
    im.setMatrixAt(1, new THREE.Matrix4().makeScale(0, 0, 0))
    const got = catalogue(s).filter((p) => p.kind.startsWith('furniture'))
    expect(got.map((p) => [p.x, p.instance])).toEqual([[10, 0], [30, 2]])
  })
})
