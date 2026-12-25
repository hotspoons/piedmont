import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildPower, towerHeight } from '../src/world/power'
import type { Manifest } from '../src/world/site'

const tower = (x: number, y: number) => ({ kind: 'tower', x, y, z: 0, height_m: 26 })
const manifest = (coords: [number, number, number][], voltage = '230000'): Manifest =>
  ({ power: { supports: coords.map((c) => tower(c[0], c[1])), lines: [{ kind: 'line', voltage, coords }] } }) as unknown as Manifest

describe('a transmission line', () => {
  it('turns each tower to its line and stands it as tall as the voltage asks', () => {
    const r = buildPower(manifest([[0, 0, 0], [200, 0, 0], [400, 0, 0]]), () => 0)
    expect(r.spans).toBe(2)
    const m = new THREE.Matrix4(), z = new THREE.Vector3()
    r.group.traverse((o) => {
      const im = o as THREE.InstancedMesh
      if (!im.isInstancedMesh) return
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, m)
        z.set(0, 0, 1).transformDirection(m)
        expect(Math.abs(z.x)).toBeCloseTo(1, 5) // the line runs along world x
        expect(m.elements[5]).toBeGreaterThan(30)
      }
    })
    expect(towerHeight(26, 500000)).toBe(42)
    expect(towerHeight(31, 500000)).toBe(31)
  })
  it('keeps every wire on its own side of the line, whichever way it was mapped', () => {
    const r = buildPower(manifest([[0, 0, 0], [200, 0, 0], [400, 0, 0]]), () => 0)
    r.group.traverse((o) => {
      if (o.name !== 'power:wires') return
      const p = (o as THREE.LineSegments).geometry.getAttribute('position')
      for (let i = 0; i < p.count; i += 2) expect(Math.abs(p.getZ(i) - p.getZ(i + 1))).toBeLessThan(0.05)
    })
  })
})
