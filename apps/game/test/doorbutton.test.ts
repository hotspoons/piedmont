// The pad's one button that is a door, a reset and a blow (game/move/doorbutton.ts).
import { describe, expect, it } from 'vitest'
import { DoorButton, HOLD_S, doorOrBlow, inFight } from '../src/game/move/doorbutton'

const run = (held: number, dt = 1 / 60): (string | null)[] => {
  const b = new DoorButton(), out: (string | null)[] = []
  b.press('b3')
  for (let t = 0; t < 2; t += dt) out.push(b.step(dt, t < held))
  return out.filter(Boolean)
}

describe('press for the door, hold for the reset', () => {
  it('is one or the other, once', () => {
    expect(run(0.05)).toEqual(['press'])
    expect(run(HOLD_S - 0.1)).toEqual(['press'])
    expect(run(HOLD_S + 0.1)).toEqual(['hold'])
    expect(run(1.9)).toEqual(['hold'])
    // a slow machine: a frame longer than the press
    expect(run(0.05, 0.25)).toEqual(['press'])
  })
  it('shows the count only once it is plainly a hold, and not after', () => {
    const b = new DoorButton()
    b.press('b3')
    b.step(0.1, true)
    expect(b.progress).toBe(0)
    b.step(0.3, true)
    expect(b.progress).toBeGreaterThan(0.2)
    expect(b.step(0.4, true)).toBe('hold')
    expect(b.progress).toBe(0)
    expect(b.step(0.1, false)).toBeNull()
  })
  it('says nothing when a menu came over it', () => {
    const b = new DoorButton()
    b.press('b3')
    b.drop()
    expect(b.step(0.1, false)).toBeNull()
  })
})

describe('on foot: the door or the blow', () => {
  const foe = { gap: 2, foe: true, out: false }, walker = { gap: 1.5, foe: false, out: false }
  it('is the blow in a fight, whatever stands beside', () => {
    expect(doorOrBlow({ fight: inFight([foe], 99), door: true, hands: true })).toBe('blow')
    // somebody just hit the player, and is not marked as after them
    expect(doorOrBlow({ fight: inFight([walker], 0.5), door: true, hands: true })).toBe('blow')
  })
  it('is the door beside a car with only passers-by about, or a foe a street away, or one lying down', () => {
    for (const near of [[walker], [{ ...foe, gap: 9 }], [{ ...foe, out: true }], []]) expect(doorOrBlow({ fight: inFight(near, 99), door: true, hands: near.length > 0 })).toBe('door')
  })
  it('is the blow with no car and somebody there, and the door with nobody', () => {
    expect(doorOrBlow({ fight: false, door: false, hands: true })).toBe('blow')
    expect(doorOrBlow({ fight: false, door: false, hands: false })).toBe('door')
  })
})
