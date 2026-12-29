import { describe, expect, it } from 'vitest'
import { Channels, earthFall, seaOver } from '../src/world/channels'
import { WaterIndex } from '../src/world/waterindex'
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
  it('is as wide at each point as the banks are there', () => {
    const c = new Channels()
    c.add([{ ...line([[0, 0, 5], [100, 0, 5], [200, 0, 5]]), pts: [[0, 0, 5, 10], [100, 0, 5, 10], [200, 0, 5, 50]] }])
    expect(c.at(50, 8)).toBe(false)
    expect(c.at(190, 12)).toBe(true)
    const w = new WaterIndex()
    w.add({ lines: [{ ...line([]), pts: [[0, 0, 5, 10], [100, 0, 5, 50]] }], areas: [] })
    expect(w.at(10, 12)).toBeNull()
    expect(w.at(90, 18)).not.toBeNull()
  })
  it('leaves the ground over a culvert alone', () => {
    const c = new Channels()
    expect(c.add([line([[0, 0, 5], [50, 0, 5]], 4, true)])).toBeNull()
    expect(c.at(25, 0)).toBe(false)
  })
  const box = (id: string, x0: number, y0: number, x1: number, y1: number) => ({ id, ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][] })
  it('knows a pond and a river from the bank, however wide', () => {
    const c = new Channels()
    expect(c.add([], [box('r', 0, 0, 2000, 300)])).toEqual([0, -300, 2000, -0])
    expect(c.at(1000, -150, 0.8)).toBe(true) // the middle, far from any bank
    expect(c.at(1000, -0.5)).toBe(true)
    expect(c.at(1000, -0.5, 0.8)).toBe(false) // the shallows
    expect(c.at(1000, -1, 0.8)).toBe(true)
    expect(c.at(1000, 1)).toBe(false)
    expect(c.at(-5, -150)).toBe(false)
  })
  it('learns of water that comes later, over ground it was asked about', () => {
    const c = new Channels()
    c.add([], [box('a', 0, 0, 100, 100)])
    expect(c.at(150, -50)).toBe(false)
    c.add([], [box('b', 100, 0, 200, 100)])
    expect(c.at(150, -50)).toBe(true)
  })
  it('takes the line a river is cut along for more river, not for a bank', () => {
    const c = new Channels()
    c.add([], [box('a', 0, 0, 100, 100), box('b', 100, 0, 200, 100)])
    for (const x of [99, 99.7, 100.3, 101]) expect(c.at(x, -50, 0.8)).toBe(true)
  })
  it('knows the sea by the ground under it', () => {
    const sea = { level: 0, round: false }
    expect(seaOver(-0.06, 0, 0, sea)).toBe(true) // the creek at Annapolis, as it was flown
    expect(seaOver(0.3, 0, 0, sea)).toBe(false) // the shore
    expect(seaOver(-7, 0, 0, sea)).toBe(false) // a gravel pit
    expect(seaOver(-7, 0, 0, sea, true)).toBe(true) // with the sea in sight of it
    expect(seaOver(5, 0, 0, { level: 20, round: false })).toBe(true) // a flood
    expect(seaOver(-1.9, 5000, 0, { level: 0, round: true })).toBe(true)
    expect(seaOver(earthFall(5000, 0) + 0.5, 5000, 0, { level: 0, round: true })).toBe(false)
  })
})
