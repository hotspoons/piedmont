// a new vehicle by holding the switch
import { describe, expect, it } from 'vitest'
import { DoorButton } from '../src/game/move/doorbutton'
import { NEW_HOLD_S, SPARES, Spares, newSpot, type Spot } from '../src/game/move/newcar'

/** a road along x at z = 0 */
const road = (x: number, _z: number): Spot => ({ x, z: 0, yaw: 0 })
const clearOf = (...cars: { x: number; z: number }[]) => (x: number, z: number) => cars.every((c) => Math.hypot(c.x - x, c.z - z) >= 6)

describe('where a new one stands', () => {
  it('is on the road beside a field, straight over from the old one', () => {
    expect(newSpot({ x: 5, z: 40, yaw: 1 }, road, clearOf({ x: 5, z: 40 }))).toEqual({ x: 5, z: 0, yaw: 0 })
  })
  it('is further along it when the old one stands there, and past whatever else does', () => {
    expect(newSpot({ x: 0, z: 0, yaw: 0 }, road, clearOf({ x: 0, z: 0 }))).toEqual({ x: 8, z: 0, yaw: 0 })
    expect(newSpot({ x: 0, z: 0, yaw: 0 }, road, clearOf({ x: 0, z: 0 }, { x: 9, z: 1 }))).toEqual({ x: -8, z: 0, yaw: 0 })
  })
  it('faces the way the old one did', () => {
    const s = newSpot({ x: 0, z: 0, yaw: Math.PI }, road, clearOf({ x: 0, z: 0 }))!
    expect(Math.cos(s.yaw)).toBeCloseTo(-1); expect(s.x).toBeCloseTo(-8)
  })
  it('is beside the old one where there is no road, and nowhere where nothing is free', () => {
    const s = newSpot({ x: 0, z: 0, yaw: 0 }, () => null, (x, z) => Math.hypot(x, z) > 4)!
    expect(Math.hypot(s.x, s.z)).toBeCloseTo(5)
    expect(newSpot({ x: 0, z: 0, yaw: 0 }, road, () => false)).toBeNull()
  })
})

it('a tap is the switch alone; half a second is a new one, once', () => {
  const run = (s: number) => { const b = new DoorButton(NEW_HOLD_S), said: string[] = []; b.press('b15'); for (let t = 0; t < 2; t += 0.02) { const w = b.step(0.02, t < s); if (w) said.push(w) } return said }
  expect(run(0.3)).toEqual(['press']); expect(run(0.6)).toEqual(['hold']); expect(run(1.9)).toEqual(['hold'])
})

it('the last six that were left stay, and the oldest goes', () => {
  const s = new Spares(), gone: number[] = []
  for (let i = 0; i < SPARES + 2; i++) s.add(() => gone.push(i))
  expect(SPARES).toBe(6); expect(gone).toEqual([0, 1]); expect(s.count).toBe(6)
})
