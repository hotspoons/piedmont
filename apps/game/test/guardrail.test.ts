import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { railRuns, type RailEnv } from '../src/world/guardrail'

// a road due east along z = 0, 4 m to each edge; the ground falls away to the south past the shoulder
const road = (highway: string, len = 400) => ({ at: (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) }), len, half: () => 4, off: () => 0, highway, urban: false })
const env = (fall: (x: number, out: number) => number, edge = (_x: number, z: number) => Math.abs(z) - 4): RailEnv => ({ ground: (x, z) => (z > 6 ? -fall(x, z - 6) : 0), edge, city: () => false, railNear: () => false })
const metres = (runs: { coords: number[][] }[]) => runs.reduce((m, r) => m + r.coords.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - r.coords[i][0], p[1] - r.coords[i][1]), 0), 0)

describe('guard rail', () => {
  it('stands along a bank, on the side that falls, clear of the asphalt', () => {
    const runs = railRuns(road('primary'), env((_x, o) => o * 0.6), 0, 400)
    expect(runs).toHaveLength(1)
    expect(metres(runs)).toBeCloseTo(400, 0)
    for (const [, y] of runs[0].coords) expect(y).toBeCloseTo(-4.9, 5)
  })
  it('none on level ground, a shallow slope, or a quiet street', () => {
    expect(railRuns(road('primary'), env(() => 0), 0, 400)).toEqual([])
    expect(railRuns(road('primary'), env((_x, o) => o * 0.15), 0, 400)).toEqual([])
    expect(railRuns(road('residential'), env((_x, o) => o), 0, 400)).toEqual([])
  })
  it('opens for a side road, and does not face another carriageway', () => {
    const mouth = (x: number, z: number) => Math.min(Math.abs(z) - 4, z > 0 ? Math.abs(x - 200) - 5 : 99)
    const runs = railRuns(road('primary'), env((_x, o) => o * 0.6, mouth), 0, 400)
    expect(runs).toHaveLength(2)
    for (const r of runs) for (const [x] of r.coords) expect(Math.abs(x - 200)).toBeGreaterThan(5)
    expect(railRuns(road('primary'), env((_x, o) => o * 0.6, (_x, z) => Math.min(Math.abs(z) - 4, Math.abs(z - 9) - 2)), 0, 400)).toEqual([])
  })
  it('two chunks of one road build one rail, whole over the join', () => {
    const e = env((x, o) => (x > 90 && x < 310 ? o * 0.6 : 0)), whole = metres(railRuns(road('trunk'), e, 0, 400))
    expect(whole).toBeGreaterThan(220)
    expect(metres(railRuns(road('trunk'), e, 0, 200)) + metres(railRuns(road('trunk'), e, 200, 400))).toBeCloseTo(whole, 0)
  })
})

it('leads into a bridge, and leaves off where the parapet starts', () => {
  const at = (s: number) => s > 150 && s < 250
  const runs = railRuns(road('primary'), { ...env(() => 0), skip: at, toBridge: (s) => s > 118 && s < 282 }, 0, 400)
  expect(runs).toHaveLength(4) // before and after it, on both sides
  for (const r of runs) for (const [x] of r.coords) expect(at(x)).toBe(false)
})
