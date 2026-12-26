import { describe, expect, it } from 'vitest'
import { Budget } from '../src/world/budget'
import { easeIdle, isRoadUnit, rankOf, sliceFor } from '../src/world/buildqueue'

describe('what the world builder does next', () => {
  it('knows a road from what stands beside it', () => {
    for (const k of ['spine-window', 'spine:250', 'branch:13:0', 'branch-arrive:r1', 'branch-cell:1,2']) expect(isRoadUnit(k)).toBe(true)
    for (const k of ['street:1,2', 'buildings:1,2', 'houses:1,2', 'mast:7', 'bulb-kerb:3']) expect(isRoadUnit(k)).toBe(false)
  })
  it('lays the road before the furniture that covers the car, and a near house before a far road', () => {
    expect(rankOf('branch:1:0', 20)).toBeLessThan(rankOf('street:0,0', -100))
    expect(rankOf('buildings:0,0', 0)).toBeLessThan(rankOf('branch:1:0', 300))
  })
})

describe('how long it may take', () => {
  it('uses what a slow frame leaves idle, and keeps its floor on a full one', () => {
    expect(sliceFor(1.8, 17, false)).toBe(14)
    expect(sliceFor(1.8, 0, false)).toBe(1.8)
    expect(sliceFor(1.8, 80, false)).toBe(16)
  })
  it('gets its time when a road is missing, however full the frame', () => {
    expect(sliceFor(1.8, 0, true)).toBe(12)
  })
  it('does not feed on itself: a frame the builder made longer is not a frame with room', () => {
    let idle = 10
    // a machine whose frame is all processor: 12 ms of game, and the gap is that plus the slice
    for (let i = 0; i < 200; i++) idle = easeIdle(idle, 12 + sliceFor(1.8, idle, false), 12)
    expect(sliceFor(1.8, idle, false)).toBe(1.8)
  })
})

describe('a road that is due', () => {
  it('gets in at the next yield of what is being built', async () => {
    const b = new Budget(() => 0), seen: string[] = []
    let due = true
    b.between = async () => { if (due) { due = false; seen.push('road') } }
    for (let i = 0; i < 3; i++) { await b.tick(); seen.push(`post ${i}`) }
    expect(seen).toEqual(['road', 'post 0', 'post 1', 'post 2'])
  })
})
