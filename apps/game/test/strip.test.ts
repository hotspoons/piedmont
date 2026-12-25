import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildStrip } from '../src/world/strip'

describe('buildStrip', () => {
  it('reaches the end of its road, so two chunks meet with no slot between them', async () => {
    for (const length of [10, 82.3, 119.9]) {
      const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
      const edge = (_x: number, z: number) => ({ d: Math.abs(z) - 4, y: 0 })
      const st = await buildStrip(at, length, 12, 12, edge as never, () => 0, null as never, [-200, -200, 200, 200], null as never, null as never, 3, 2)
      const xs = st.mesh.geometry.getAttribute('position').array.filter((_, i) => i % 3 === 0)
      expect(Math.min(...xs)).toBeCloseTo(0, 3)
      expect(Math.max(...xs)).toBeCloseTo(length, 3)
      expect(st.heightAt(length - 0.1, 9)).not.toBeNull()
    }
  })
})
