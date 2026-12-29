import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { pavedWidth, roadMesh, stations } from '../src/world/props'

/** the lateral offsets of the paint of a straight one-way road, with the share of its length each covers */
const lines = (lanes: number, kerbed: boolean) => {
  const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
  const g = roadMesh(stations(at, 120, 6), () => lanes, () => 'x', {}, 0.02, () => false, null, () => kerbed)
  const p = (g.getObjectByName('road:markings') as THREE.Mesh | undefined)?.geometry.getAttribute('position')
  const out = new Map<number, number>()
  for (let i = 0; p && i < p.count; i += 4) {
    const z = +((p.getZ(i) + p.getZ(i + 1)) / 2).toFixed(2)
    out.set(z, (out.get(z) ?? 0) + (p.getX(i + 2) - p.getX(i)) / 120)
  }
  return [...out].sort((a, b) => a[0] - b[0])
}

describe('paint on a one-way street', () => {
  it('kerbed: one dashed line between two lanes, in the middle, and no edge lines', () => {
    const l = lines(2, true)
    expect(l).toHaveLength(1)
    expect(Math.abs(l[0][0])).toBeLessThan(0.01)
    expect(l[0][1]).toBeCloseTo(0.25, 2)
  })
  it('with shoulders: an edge line each side and the lanes between them', () => {
    const l = lines(3, false)
    expect(l).toHaveLength(4)
    expect(l[0][1]).toBeCloseTo(1, 2)
    expect(l[3][1]).toBeCloseTo(1, 2)
    expect(l[3][0] - l[0][0]).toBeCloseTo(3 * 3.66, 1)
    expect(l[3][0]).toBeLessThan(pavedWidth(3) / 2)
  })
})
