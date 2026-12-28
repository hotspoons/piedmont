import { describe, expect, it } from 'vitest'
import { stepAir } from '../src/game/modes/air'
import { STILL, modeState, type Around, type Intent } from '../src/game/modes/motion'
import { modeRow, type AirSpec } from '../src/game/modes/registry'

/** a wide flat field */
const field = { support: () => 0, water: () => null, sweep: () => null } as unknown as Around
/** a rough one: a slope, with a kerb every few metres */
const rough = { ...field, support: (x: number, z: number) => x * 0.12 + z * 0.08 + (Math.floor(z / 2.5) % 2 ? 0.12 : 0) } as Around
const F = 1 / 60

describe('what has wings, on the ground', () => {
  for (const id of ['ornithopter', 'plane', 'jet']) {
    const row = modeRow(id), m = row.motion as AirSpec
    const run = (s: ReturnType<typeof modeState>, secs: number, c: Partial<Intent> = {}, on = field) => { for (let t = 0; t < secs; t += F) stepAir(m, row.body, s, { ...STILL, ...c }, F, on) }
    const boarded = () => { const s = modeState({ x: 0, y: 0, z: 0 }, 0); s.grounded = true; return s }
    it(`${id}: stays where it is when somebody gets in`, () => {
      const s = boarded()
      run(s, 10)
      expect(s.grounded).toBe(true)
      expect(Math.abs(s.speed)).toBeLessThan(0.5)
      expect(Math.hypot(s.at.x, s.at.z)).toBeLessThan(2)
    })
    it(`${id}: and on rough ground, after a landing`, () => {
      const s = boarded()
      s.vel = { x: 0, y: 0, z: -4 }; s.speed = 4
      run(s, 15, { fwd: -1 }, rough)
      const at = { ...s.at }
      run(s, 10, {}, rough)
      expect(Math.hypot(s.at.x - at.x, s.at.z - at.z)).toBeLessThan(3)
      expect(s.at.y - rough.support(s.at.x, s.at.z, s.at.y)!).toBeLessThan(0.6)
    })
    it(`${id}: takes off when it is asked to`, () => {
      const s = boarded()
      run(s, 25, { fwd: 1 })
      run(s, 5, { fwd: 1, nose: 1, lift: 0 })
      expect(s.at.y).toBeGreaterThan(3)
    })
    it(`${id}: is braked to a stop, and stays stopped with the trigger let go`, () => {
      const s = boarded()
      s.vel = { x: 0, y: 0, z: -(m.craft.stallMs * 0.6) }; s.speed = m.craft.stallMs * 0.6; s.lever = 0.3
      run(s, 40, { fwd: -1 })
      expect(s.grounded).toBe(true)
      expect(Math.abs(s.speed)).toBeLessThan(1)
      run(s, 10)
      expect(s.grounded).toBe(true)
      expect(Math.abs(s.speed)).toBeLessThan(0.5)
    })
  }
})
