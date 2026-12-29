import { describe, expect, it } from 'vitest'
import { Budget, Turn } from '../src/world/budget'
import { easeIdle, isRoadUnit, landingSlice, landingTurn, rankOf, roadLead, sliceFor, toBox, type Box } from '../src/world/buildqueue'

describe('what the world builder does next', () => {
  it('knows a road from what stands beside it', () => {
    for (const k of ['spine-window', 'spine:250', 'branch:13:0', 'branch-arrive:r1', 'branch-cell:1,2']) expect(isRoadUnit(k)).toBe(true)
    for (const k of ['street:1,2', 'buildings:1,2', 'houses:1,2', 'mast:7', 'bulb-kerb:3']) expect(isRoadUnit(k)).toBe(false)
  })
  it('lays the road before the furniture that covers the car, and a near house before a far road', () => {
    expect(rankOf('branch:1:0', 20)).toBeLessThan(rankOf('street:0,0', -100))
    expect(rankOf('buildings:0,0', 0)).toBeLessThan(rankOf('branch:1:0', 300))
  })
  it('does not take a square kilometre that covers the car for nearer than the car', () => {
    expect(rankOf('street:0,0:1', -500)).toBeGreaterThan(rankOf('branch:1:0', 140))
  })
  it('builds the lots and signals of a quarter before a square kilometre of houses, which stand there as plain ones', () => {
    expect(rankOf('street:0,0:1', -500)).toBeLessThan(rankOf('buildings:0,0', -700))
  })
  it('gives a road the seconds it takes to get there, and what stands here goes before one further off', () => {
    for (const v of [0, 30, 45, 150]) {
      expect(rankOf('branch:1:0', roadLead(v) - 1, v)).toBeLessThan(rankOf('street:0,0:1', 0, v))
      expect(rankOf('street:0,0:1', 0, v)).toBeLessThan(rankOf('branch:1:0', roadLead(v) + 1, v))
    }
    expect([roadLead(0), roadLead(45), roadLead(150)]).toEqual([150, 360, 1200])
  })
  it('measures to the near edge of a tile', () => {
    const b: Box = [0, 0, 1000, 1000]
    expect([toBox(b, 500, 500).map(Math.abs), toBox(b, -30, 500), toBox(b, 1040, 1010)]).toEqual([[0, 0], [30, 0], [-40, -10]])
  })
  it('lays the road one lands on first, then where one looks, then the one that crosses under', () => {
    const eye = { x: 0, y: 12, z: 0 }, look = { x: 1, z: 0 }
    const run = (...p: number[][]) => landingTurn(p.flat(), eye, look)
    const own = run([-100, 10, 0], [0, 10, 2], [100, 10, 0]), on = run([100, 10, 5], [200, 10, 5]), under = run([0, 0, -50], [0, 0, 2], [0, 0, 50]), back = run([-100, 10, 0], [-200, 10, 0])
    expect(own).toBeLessThan(under)
    expect(under).toBeLessThan(on)
    expect(on).toBeLessThan(back)
  })
  it('gives the road the most of a frame after a jump', () => {
    expect(landingSlice(true, 100)).toBeGreaterThan(landingSlice(false, 100))
    expect(landingSlice(true, 5000)).toBeGreaterThan(landingSlice(false, 5000))
  })
  it('lets one look round once the road stands and two seconds are over', () => {
    for (const due of [true, false]) expect(landingSlice(due, 2500)).toBeLessThan(landingSlice(due, 500))
    expect(landingSlice(false, 2500)).toBeGreaterThan(sliceFor(0, 100, false))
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

describe('one frame for all pieces', () => {
  const work = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms); }
  it('is not given to each of them again', async () => {
    const turn = new Turn(), a = new Budget(() => 12, turn), b = new Budget(() => 12, turn)
    work(8); await a.tick(); a.finish()
    expect(a.stats.yields).toBe(0)
    const c = new Budget(() => 12, turn)
    work(6); await c.tick()
    expect(c.stats.yields).toBe(1) // 8 + 6: over
    work(6); await c.tick()
    expect(c.stats.yields).toBe(1) // a new frame
    void b
  })
  it('is whole again after a while without work', () => {
    const turn = new Turn()
    turn.add(40, 1000)
    expect([turn.spent(1010), turn.spent(1100)]).toEqual([40, 0])
  })
})
