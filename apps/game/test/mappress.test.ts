// Short and long on the opened map: a tap marks and unmarks, a hold goes there, with every hand.
import { isPlace } from '../src/game/map/route'
import { describe, expect, it, vi } from 'vitest'
import { GameMap, MAP_HOLD_S } from '../src/game/map/gamemap'
import { DoorButton } from '../src/game/move/doorbutton'
import { GameInput } from '../src/game/move/gameinput'

/** the map without its page: only what a press goes through */
function map(may = true) {
  const m = Object.create(GameMap.prototype), input = new GameInput({}, {})
  const down = new Set<string>(), fresh = new Set<string>()
  input.isDown = (c) => down.has(c)
  input.wentDown = (c) => fresh.has(c)
  const went = vi.fn(), ring: number[] = []
  Object.assign(m, {
    full: true, press: new DoorButton(MAP_HOLD_S), pressAt: { x: 0, y: 0 }, touching: false, waypoint: null, bbox: [-1000, -1000, 1000, 1000], player: { x: 0, y: 0 },
    view: { x: 300, y: 200, yaw: Math.PI / 2, pitch: 0, scale: 1, ax: 0.5, ay: 0.5, w: 800, h: 600 },
    teleportAllowed: () => may, onTeleport: () => {}, onHold: (k: number) => ring.push(k), goTo: went, setWaypoint: (at: unknown) => { m.waypoint = at },
  })
  const step = (s: number) => { for (let t = 0; t < s; t += 1 / 60) { m.pressed(input, 1 / 60); fresh.clear() } }
  const hold = (code: string, s: number) => { down.add(code); fresh.add(code); step(s); down.delete(code); step(0.05) }
  return { m, hold, step, went, ring }
}

describe('a press on the opened map', () => {
  for (const code of ['b0', 'b2', 'Enter']) {
    it(`marks the middle with a tap of ${code}, and takes the mark away with the next`, () => {
      const { m, hold, went } = map()
      hold(code, 0.1)
      expect(m.waypoint).toEqual({ x: 300, y: 200 })
      hold(code, 0.1)
      expect(m.waypoint).toBeNull()
      expect(went).not.toHaveBeenCalled()
    })
    it(`goes there when ${code} is held, with a ring that fills, and marks nothing`, () => {
      const { m, hold, went, ring } = map()
      hold(code, 1.2)
      expect(went).toHaveBeenCalledTimes(1)
      expect(went.mock.calls[0][0]).toMatchObject({ x: 300, y: 200 })
      expect(m.waypoint).toBeNull()
      expect(Math.max(...ring)).toBeGreaterThan(0.9)
      expect(ring.at(-1)).toBe(0)
    })
  }
  it('goes to where the mouse is, and not to the middle', () => {
    const { m, step, went } = map()
    m.press.press('touch'); m.touching = true; m.pressAt = { x: 500, y: 300 }
    step(1)
    expect(went.mock.calls[0][0].x).toBeCloseTo(400)
  })
  it('only marks where a game or the player has switched the jump off', () => {
    const { m, hold, went, ring } = map(false)
    hold('b2', 1.2)
    expect(went).not.toHaveBeenCalled()
    expect(m.waypoint).not.toBeNull()
    expect(Math.max(0, ...ring)).toBe(0)
  })
})

it('knows a place from what is none', () => {
  expect([{ x: 1, y: -2 }, { x: NaN, y: 0 }, { x: 1 }, { x: '1', y: 2 }, {}, null, undefined, { x: Infinity, y: 0 }].map(isPlace)).toEqual([true, false, false, false, false, false, false, false])
})
