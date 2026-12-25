import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CornerCover, kerbRun, kerbSay } from '../src/world/kerbs'
import { Pour } from '../src/world/pour'
import { walkKind } from '../src/world/furniture'
import { FLAG } from '../src/visuals/flags'

describe('kerbSay', () => {
  it('stands a kerb on open ground, drops it for a driveway or a ramp, and yields to a street', () => {
    expect(kerbSay(0.4, 7, 0.4, false)).toBe('kerb')
    expect(kerbSay(0.4, 7, 0.4, true)).toBe('drop')
    expect(kerbSay(-1.2, -2, 0.4, false)).toBe('drop')
    expect(kerbSay(-1.2, 9, 0.4, true)).toBe('none')
  })
})

describe('kerbRun', () => {
  const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
  const run = async (probe: (x: number, z: number) => { d: number; who: number }) => {
    const p = new Pour(1e6)
    await kerbRun(p, at, 0, 30, 4, 0, { id: 'x', height: 0.12, lawn: false, probe, ramp: () => false })
    const pos = p.meshes('k')[0].geometry.getAttribute('position')
    return Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)])
  }
  it('keeps the asphalt between its pans clear and stands no taller than its kerb', async () => {
    const v = await run((_x, z) => ({ d: Math.abs(z) - 4, who: 3 }))
    expect(Math.min(...v.map((p) => Math.abs(p[2])))).toBeGreaterThan(3.5)
    expect(Math.max(...v.map((p) => p[1]))).toBeCloseTo(0.12, 5)
  })
  it('is a lip across a driveway', async () => {
    const v = await run((x, z) => (z > 0 && x > 10 && x < 16 ? { d: -1, who: -2 } : { d: Math.abs(z) - 4, who: 3 }))
    expect(Math.max(...v.filter((p) => p[2] > 0 && p[0] > 11 && p[0] < 15).map((p) => p[1]))).toBeLessThan(0.04)
  })
})

describe('walkKind', () => {
  it('reads the tag and falls back to concrete', () => {
    expect([walkKind('brick'), walkKind('paving_stones'), walkKind('concrete:plates'), walkKind('asphalt'), walkKind(null)]).toEqual([FLAG.brick, FLAG.brick, FLAG.city, FLAG.walk, FLAG.walk])
  })
})

describe('a corner', () => {
  // our street runs along x, 4 m half; theirs along z at x = 30, 5 m half
  const at = (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) })
  const probe = (x: number, z: number) => {
    const a = Math.abs(z) - 4, b = Math.abs(x - 30) - 5
    return a < b ? { d: a, who: 1, gx: 0, gz: Math.sign(z) || 1 } : { d: b, who: 2, gx: Math.sign(x - 30) || 1, gz: 0 }
  }
  const run = async (corner: number, who = 1) => {
    const p = new Pour(1e6), cover = new CornerCover()
    await kerbRun(p, at, 0, 30, 4, 0, { id: 'x', who, height: 0.12, lawn: false, probe, ramp: () => false, corner, cover, kerbed: () => true })
    const pos = p.meshes('k')[0].geometry.getAttribute('position')
    return { cover, v: Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]) }
  }
  it('turns on its radius and leaves the lawn behind it, not across the other street', async () => {
    const { v, cover } = await run(4)
    const top = v.filter((p) => p[1] > 0.119)
    expect(Math.max(...top.map((p) => p[0]))).toBeLessThan(25.01)
    expect(Math.max(...top.map((p) => Math.abs(p[2])))).toBeGreaterThan(7.5) // round to their edge
    for (const p of top) if (p[0] > 21.2) expect(Math.hypot(p[0] - 21, Math.abs(p[2]) - 8)).toBeLessThan(4.01)
    expect(cover.at(24.7, 4.3)).toBe(true)
    expect(cover.at(21.5, 7.5)).toBe(false)
  })
  it('is poured by one of the two streets', async () => {
    expect(Math.max(...(await run(4, 3)).v.map((p) => p[0]))).toBeLessThan(21.01)
  })
  it('meets the other pan in a mitre when it is square', async () => {
    const { v } = await run(0)
    expect(Math.max(...v.map((p) => p[0]))).toBeCloseTo(25.4, 1)
  })
})
