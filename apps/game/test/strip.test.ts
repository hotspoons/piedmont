import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildStrip } from '../src/world/strip'

describe('buildStrip', () => {
  it('reaches the end of its road, so two chunks meet with no slot between them', async () => {
    for (const length of [10, 82.3, 119.9]) {
      const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
      const edge = (_x: number, z: number) => ({ d: Math.abs(z) - 4, y: 0 })
      const st = await buildStrip(at, length, 12, 12, edge as never, () => 0, null as never, [-200, -200, 200, 200], 3, 2)
      const xs = st.mesh.geometry.getAttribute('position').array.filter((_, i) => i % 3 === 0)
      expect(Math.min(...xs)).toBeCloseTo(0, 3)
      expect(Math.max(...xs)).toBeCloseTo(length, 3)
      expect(st.heightAt(length - 0.1, 9)).not.toBeNull()
    }
  })

  it('cuts city paving at the kerb: none of it lies over the asphalt, and a median narrower than a cell is there', async () => {
    const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
    // a road 4.3 m each side of a 0.8 m median that stands off the centreline
    const edge = (_x: number, z: number) => ({ d: Math.abs(z - 1.1) < 0.4 ? 0.4 - Math.abs(z - 1.1) : Math.max(Math.abs(z) - 4.3, -Math.abs(Math.abs(z - 1.1) - 0.4)), y: 0 })
    const st = await buildStrip(at, 30, 12, 12, edge as never, () => 0, null as never, [-200, -200, 200, 200], 3, 2, null, null, null, undefined, null, () => 1)
    let median = 0
    st.mesh.traverse((o) => {
      const g = (o as THREE.Mesh).geometry, a = g.getAttribute('position'), ix = g.index!
      for (let t = 0; t < ix.count; t += 3) {
        const v = [0, 1, 2].map((q) => ix.getX(t + q))
        const x = v.reduce((q, w) => q + a.getZ(w) / 3, 0), y = v.reduce((q, w) => q + a.getY(w) / 3, 0)
        if (y > 0.1 && Math.abs(x - 1.1) < 0.4) median++
        if (edge(0, x).d < -0.25) expect(y).toBeLessThan(0.005)
      }
    })
    expect(median).toBeGreaterThan(0)
  })

  it('lifts its rim to land drawn higher than it lies, and leaves the road and lower land alone', async () => {
    const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
    const edge = (_x: number, z: number) => ({ d: Math.abs(z) - 4, y: 0 })
    const st = await buildStrip(at, 30, 14, 14, edge as never, () => 0, null as never, [-200, -200, 200, 200], 3, 2,
      null, null, null, undefined, null, null, null, { lo: 0.6, hi: 7 }, (_x, z) => (z > 0 ? 1.5 : -1.5))
    expect(st.heightAt(15, 14)).toBeCloseTo(1.55, 2)
    expect(st.heightAt(15, 5)).toBeLessThan(0.2)
    expect(st.heightAt(15, -13.9)).toBeLessThan(0.2)
  })

  it('leaves a channel to the stream, and drops steeply to it where it comes up to the road', async () => {
    const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
    const edge = (_x: number, z: number) => ({ d: Math.abs(z) - 4, y: 0 })
    // from x = 12 to 21 the ground right of the road is a channel, 4 m deep
    const channel = (x: number, z: number) => (x > 11.9 && x < 21.1 && z > 4 ? -4 : null)
    const st = await buildStrip(at, 30, 12, 12, edge as never, () => 0, null as never, [-200, -200, 200, 200], 3, 2,
      null, null, null, undefined, (x, z) => channel(x, z) ?? 0, null, null, { lo: 0.6, hi: 7 }, null, channel)
    let drop = 0
    st.mesh.traverse((o) => {
      const g = (o as THREE.Mesh).geometry, a = g.getAttribute('position'), ix = g.index!
      for (let t = 0; t < ix.count; t += 3) {
        const v = [0, 1, 2].map((q) => ix.getX(t + q)), x = v.reduce((q, w) => q + a.getX(w) / 3, 0)
        if (x < 12.1 || x > 20.9) continue
        for (const w of v) expect(a.getZ(w)).toBeLessThan(4.6)
        if (v.some((w) => a.getY(w) < -3.9)) drop++
      }
    })
    expect(drop).toBeGreaterThan(4)
    expect(st.heightAt(16, 8)).toBeNull()
    expect(st.heightAt(16, -8)).not.toBeNull()
  })
})
