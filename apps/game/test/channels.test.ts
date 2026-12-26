import { describe, expect, it } from 'vitest'
import { Channels } from '../src/world/channels'
import type { WaterLine } from '../src/world/water'

const line = (pts: [number, number, number][], width_m = 12, culvert = false): WaterLine => ({ id: 'a', kind: 'stream', name: 'a', width_m, culvert, length_m: 100, fall_m: 0, pts, falls: [] })

describe('channels', () => {
  it('knows the water from the bank, in world axes (z is minus north)', () => {
    const c = new Channels()
    expect(c.add([line([[0, 0, 5], [100, 100, 5]])])).not.toBeNull()
    expect(c.at(50, -50)).toBe(true)
    expect(c.at(50, 50)).toBe(false)
    expect(c.at(50, -42)).toBe(true) // 5.7 m off the middle of a 12 m creek
    expect(c.at(50, -42, 1)).toBe(false) // the shallows
    expect(c.at(50, -40)).toBe(false)
  })
  it('leaves the ground over a culvert alone', () => {
    const c = new Channels()
    expect(c.add([line([[0, 0, 5], [50, 0, 5]], 4, true)])).toBeNull()
    expect(c.at(25, 0)).toBe(false)
  })
})
