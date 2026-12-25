import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { kerbRun, kerbSay } from '../src/world/kerbs'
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
