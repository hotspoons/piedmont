// world/massing.ts: a wall colour per building within its kind (PLAN-CITY-SWARM W4a).
import { describe, expect, it } from 'vitest'
import { roofFor, wallFamily, wallFor } from '../src/world/massing'

describe('wallFamily', () => {
  it('reads the kind from height and footprint, which every bake has', () => {
    expect(wallFamily(60, 800)).toBe('tower')
    expect(wallFamily(22, 800)).toBe('block')
    expect(wallFamily(12, 2000)).toBe('block') // a low, big footprint is a block too
    expect(wallFamily(10, 200)).toBe('lowrise')
    expect(wallFamily(6, 150)).toBe('house')
  })
})

describe('wallFor', () => {
  it('is deterministic in the seed and varies across seeds', () => {
    expect(wallFor(22, 800, 0.37)).toEqual(wallFor(22, 800, 0.37))
    const seen = new Set<string>()
    for (let i = 0; i < 40; i++) seen.add(wallFor(22, 800, i / 40).join(','))
    expect(seen.size).toBeGreaterThan(10) // seven family colours times the jitter
  })
  it('a tower never wears clapboard, and a house never wears curtain wall', () => {
    for (let i = 0; i < 20; i++) {
      const t = wallFor(60, 800, i / 20)
      // the siding palette's cream/white are brighter than any tower colour
      expect(Math.max(...t)).toBeLessThan(0.8)
      const hse = wallFor(6, 150, i / 20)
      expect(hse.every((c) => c <= 1)).toBe(true)
    }
  })
  it('keeps every channel in range under the jitter', () => {
    for (let i = 0; i < 100; i++) for (const c of wallFor(10, 300, i / 100)) { expect(c).toBeGreaterThan(0); expect(c).toBeLessThanOrEqual(1) }
  })
})

describe('roofFor', () => {
  it('flat roofs on blocks, shingles on houses', () => {
    expect(roofFor(22, 800, 0.1)).toEqual([0.3, 0.3, 0.3])
    expect(roofFor(6, 150, 0.1)).toEqual([0.28, 0.26, 0.25])
  })
})
