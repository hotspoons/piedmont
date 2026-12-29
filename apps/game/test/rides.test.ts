// Getting in and out: what is within reach, where a person ends up, and what a program may do about it.
import { describe, expect, it, vi } from 'vitest'
import { ModeEvents, programModes, type ModesApi } from '../src/game/modes/api'
import { apart, besideRoom, nearestRide, type Box, type Ride } from '../src/game/modes/rides'
import { MODE_IDS, modeRow } from '../src/game/modes/registry'
import { FIGURES } from '../src/game/modes/figures'
import type { Around } from '../src/game/modes/motion'

/** flat ground, solid boxes and holes in the floor */
function world(walls: { x: [number, number]; z: [number, number] }[] = [], floor: (x: number, z: number) => number = () => 0): Around {
  const hit = (x: number, z: number, r: number) => walls.some((b) => x > b.x[0] - r && x < b.x[1] + r && z > b.z[0] - r && z < b.z[1] + r)
  return {
    support: (x, z) => floor(x, z),
    sweep: (at, d, body) => {
      for (let i = 0; i <= 200; i++) if (hit(at.x + (d.x * i) / 200, at.z + (d.z * i) / 200, body.radius)) return { t: i / 200, nx: 0, ny: 0, nz: 1 }
      return null
    },
    soft: () => 0,
    water: () => null,
  }
}
const nowhere = () => false
// facing north (-z): its left side is to the west (-x)
const car: Box = { at: { x: 0, y: 0, z: 0 }, yaw: 0, halfL: 2.2, halfW: 0.9, height: 1.4 }
const foot = modeRow('walk')

describe('within reach', () => {
  it('is measured from the side of the thing, whichever way it faces', () => {
    expect(apart({ x: 0, y: 0, z: 0 }, car)).toBe(0)
    expect(apart({ x: -1.9, y: 0, z: 0 }, car)).toBeCloseTo(1)
    expect(apart({ x: 0, y: 0, z: -3.2 }, car)).toBeCloseTo(1)
    expect(apart({ x: -3.2, y: 0, z: 0 }, { ...car, yaw: Math.PI / 2 })).toBeCloseTo(1)
  })
  it('does not go through a floor', () => {
    expect(apart({ x: -1, y: 4, z: 0 }, car)).toBeGreaterThan(2.5)
  })
  it('takes the nearest of every source, and nothing further than an arm', () => {
    const at = (d: number, name: string) => (): Ride => ({ d, name, verb: '', board: () => {} })
    expect(nearestRide([at(1.4, 'horse'), () => null, at(0.6, 'car')], car.at)?.name).toBe('car')
    expect(nearestRide([at(3, 'car')], car.at)).toBeNull()
  })
})

describe('getting out', () => {
  it('is to the left, clear of the car', () => {
    const p = besideRoom(foot, car, world(), nowhere)!
    expect(p.x).toBeLessThan(-1.1)
    expect(Math.abs(p.z)).toBeLessThan(1)
  })
  it('is on the other side when there is a wall on that one', () => {
    expect(besideRoom(foot, car, world([{ x: [-3, -1.1], z: [-9, 9] }]), nowhere)!.x).toBeGreaterThan(1.1)
  })
  it('is behind when both doors are blocked', () => {
    const p = besideRoom(foot, car, world([{ x: [-3, -1.1], z: [-9, 9] }, { x: [1.1, 3], z: [-9, 9] }]), nowhere)!
    expect(Math.abs(p.x)).toBeLessThan(0.1)
    expect(p.z).toBeGreaterThan(2.4)
  })
  it('is never over the rail of a bridge, nor under the deck', () => {
    // the deck ends a hand past the left wheels, and the river bank is nine metres down
    const p = besideRoom(foot, car, world([], (x) => (x < -1 ? -9 : 0)), nowhere)!
    expect(p.x).toBeGreaterThan(0)
    expect(p.y).toBe(0)
  })
  it('is not to be had in a box', () => {
    const w = world([{ x: [-9, -1], z: [-9, 9] }, { x: [1, 9], z: [-9, 9] }, { x: [-9, 9], z: [-9, -2.3] }, { x: [-9, 9], z: [2.3, 9] }])
    expect(besideRoom(foot, car, w, nowhere)).toBeNull()
  })
  it('is not into ground that is drawn over the place', () => {
    // the hillside's coarse triangle stands a metre over the left side of the car
    const w = { ...world(), hides: (x: number) => (x < 0 ? 1.1 : 0) }
    expect(besideRoom(foot, car, w, nowhere)!.x).toBeGreaterThan(0)
    expect(besideRoom(foot, car, { ...world(), hides: () => 1.1 }, nowhere)).not.toBeNull()
  })
  it('is into the water, standing in it, for a car that stands in a stream', () => {
    // half a metre of water over a bed at the height of its wheels
    const w: Around = { ...world(), water: () => ({ y: 0.5, depth: 0.5 }) }
    const p = besideRoom(foot, car, w, nowhere)!
    expect(p.y).toBeCloseTo(0)
    // and swimming where it is deep: the head over the surface, the feet nowhere near the bottom
    const deep = besideRoom(foot, car, { ...world([], () => -3), water: () => ({ y: 0.3, depth: 3 }) }, nowhere)!
    expect(deep.y).toBeCloseTo(0.3 - foot.body.height * 0.72)
  })
  it('is on to the bank, when there is one, and not into the water', () => {
    const w: Around = { ...world([], (x) => (x < 0 ? -1 : 0)), water: (x) => (x < 0 ? { y: -0.1, depth: 0.9 } : null) }
    expect(besideRoom(foot, car, w, nowhere)!.x).toBeGreaterThan(0)
  })
  it('is not in the middle of a house', () => {
    expect(besideRoom(foot, car, world(), (x) => x < -1)!.x).toBeGreaterThan(0)
  })
})

describe('what can be left standing', () => {
  it('has a size, a verb, and nobody on it when it has a rider', () => {
    for (const id of MODE_IDS) {
      const { board, boards, figure } = modeRow(id)
      expect(!!board && !!boards, id).toBe(false)
      if (!board) continue
      expect(board.verb.length, id).toBeGreaterThan(3)
      for (const n of board.size) expect(n, id).toBeGreaterThan(0.05)
      if (figure) expect(FIGURES[figure], id).toBeTypeOf('function')
    }
  })
})

describe('a program', () => {
  const api = () => {
    const events = new ModeEvents()
    const m = { current: () => 'walk-third', offered: () => ['walk-third'], set: vi.fn(() => true), offer: vi.fn(), lock: vi.fn(), keys: vi.fn(), enter: () => true, exit: () => true, place: vi.fn(() => 7), remove: vi.fn(), on: (k, f) => events.on(k, f) } as unknown as ModesApi
    return { m, events }
  }
  it('gives back what it took, puts away what it put down, and stops listening', () => {
    const { m, events } = api(), undo: (() => void)[] = [], heard = vi.fn()
    const p = programModes(m, undo, (fn) => fn())
    p.offer(['walk', 'nonsense' as never])
    // written before first person was a view: it hears the name it knows
    expect([p.current(), p.offered()]).toEqual(['walk', ['walk']])
    p.lock(true)
    p.place('motorcycle', { x: 1, y: 2 })
    p.on('enter', heard)
    expect(m.offer).toHaveBeenLastCalledWith(['walk'])
    const e = { mode: 'drive' as const, was: 'walk' as const, x: 0, y: 0 }
    events.tell('enter', e)
    for (const f of undo) f()
    events.tell('enter', e)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(m.offer).toHaveBeenLastCalledWith(null)
    expect(m.lock).toHaveBeenLastCalledWith(false)
    expect(m.remove).toHaveBeenCalledWith(7)
  })
  it('is not let through with nonsense, nor stopped by a host without modes', () => {
    const { m } = api(), p = programModes(m, [], (fn) => fn())
    expect(p.set('tank' as never)).toBe(false)
    expect(p.place('motorcycle', { x: NaN, y: 0 })).toBe(0)
    expect(m.place).not.toHaveBeenCalled()
    expect(programModes(undefined, [], (fn) => fn()).offered()).toEqual([])
  })
})
