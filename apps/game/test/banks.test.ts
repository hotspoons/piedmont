import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { bankGeometry } from '../src/world/banks'

const slab = () => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 4, 0, 0, 0, 0, 4, 4, 0, 4], 3))
  g.setIndex([0, 2, 1, 1, 2, 3])
  return g
}

describe('bankGeometry', () => {
  it('runs from every open edge out to the ground, facing up', () => {
    const b = bankGeometry([slab()], () => 0.4, () => false)!
    const p = b.getAttribute('position'), n = b.getAttribute('normal')
    expect(p.count).toBe(16) // four edges, and none along the diagonal the two triangles share
    for (let i = 0; i < p.count; i++) {
      expect(n.getY(i)).toBeGreaterThan(0.5)
      const out = p.getX(i) < 0 || p.getX(i) > 4 || p.getZ(i) < 0 || p.getZ(i) > 4
      expect(p.getY(i)).toBeCloseTo(out ? 0.36 : -0.02, 5)
    }
  })
  it('leaves out an edge that meets other asphalt', () => {
    expect(bankGeometry([slab()], () => 0.4, (x) => x > 4)!.getAttribute('position').count).toBe(12)
    expect(bankGeometry([slab()], () => 0.4, () => true)).toBeNull()
  })
})

it('leaves out the edges it is told run across', async () => {
  const { bankGeometrySteps } = await import('../src/world/banks')
  const { drain } = await import('../src/world/budget')
  const THREE = await import('three')
  const g = new THREE.PlaneGeometry(3, 10)
  g.rotateX(-Math.PI / 2)
  const p = g.getAttribute('position')
  const count = (across?: (q: unknown, a: number, b: number) => boolean) => drain(bankGeometrySteps([g], () => 0.3, () => false, across))!.getIndex()!.count / 6
  expect(count()).toBe(4)
  expect(count((_, a, b) => Math.abs(p.getZ(a) - p.getZ(b)) < 0.02)).toBe(2)
})
