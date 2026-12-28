import { describe, expect, it } from 'vitest'
import { DoorButton } from '../src/game/move/doorbutton'
import { BARE, CarGear, GEAR_HOLD_S, gearRows } from '../src/game/modes/gear'
import { modeIds, modeRow } from '../src/game/modes/registry'

describe('what goes into a car', () => {
  it('is what a person wears or carries, and nothing bulky', () => {
    expect(modeIds().filter((id) => modeRow(id).fits).sort()).toEqual(['scooter', 'skateboard', 'skates', 'winged'])
  })
  it('stays in the car it was taken into, once each', () => {
    const g = new CarGear(), a = {}, b = {}
    g.stow(a, 'skates'); g.stow(a, 'winged'); g.stow(a, 'skates')
    expect(g.of(a)).toEqual(['skates', 'winged'])
    expect(g.of(b)).toEqual([])
    expect(g.of(null)).toEqual([])
  })
  it('knows its own when it lies about', () => {
    const g = new CarGear(), car = {}, board = {}
    g.leftOut(board, car)
    expect(g.isFrom(board, car)).toBe(true)
    expect(g.isFrom({}, car)).toBe(false)
  })
})

describe('the list beside the car', () => {
  const name = (id: string) => id.toUpperCase()
  it('has nothing to say about an empty car', () => { expect(gearRows([], 'skates', name)).toEqual([]) })
  it('offers all of it on foot', () => { expect(gearRows(['skates', 'winged'], null, name).map((r) => r.id)).toEqual(['skates', 'winged']) })
  it('offers the feet to somebody wearing something, and not the same again', () => {
    const r = gearRows(['skates', 'winged'], 'winged', name)
    expect(r[0].id).toBe(BARE)
    expect(r.find((x) => x.id === 'winged')?.off).toBe(true)
  })
})

it('comes up on a hold and not on a press', () => {
  const b = new DoorButton(GEAR_HOLD_S)
  b.press('b4')
  expect(b.step(0.1, true)).toBeNull()
  expect(b.step(0.1, false)).toBe('press')
  b.press('b4')
  expect(b.step(0.3, true)).toBeNull()
  expect(b.step(0.1, true)).toBe('hold')
  expect(b.step(0.1, false)).toBeNull()
})
