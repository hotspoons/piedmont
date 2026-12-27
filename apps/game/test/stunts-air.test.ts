// Rolls, loops, the rudder and the pedals: the hands of air.ts on the flight models, as a player holds them.
import { describe, expect, it } from 'vitest'
import { STILL, modeState, stepMode, wrap, type Around, type Intent, type ModeState } from '../src/game/modes/motion'
import { modeRow, type ModeId } from '../src/game/modes/registry'
import { axes, turned } from '../src/game/move/transport'

const open: Around = { support: () => 0, sweep: () => null, soft: () => 0, water: () => null }
const start = (id: ModeId, v: number, y = 300): ModeState => {
  const s = modeState({ x: 0, y, z: 0 }, 0)
  s.vel = { x: 0, y: 0, z: -v }
  s.lever = 1
  void id
  return s
}
/** fly so long; the roll and the pitch counted right round, and the lowest it got */
function run(id: ModeId, s: ModeState, c: (t: number, s: ModeState) => Partial<Intent>, secs: number) {
  let rolled = 0, looped = 0, most = 0, low = s.at.y
  for (let t = 0; t < secs; t += 1 / 60) {
    const was = s.roll, a = axes(s.yaw, s.pitch, s.roll)
    stepMode(modeRow(id), s, { ...STILL, ...c(t, s) }, 1 / 60, open)
    const b = axes(s.yaw, s.pitch, s.roll)
    rolled += wrap(s.roll - was)
    looped += Math.atan2(b.fwd.x * a.up.x + b.fwd.y * a.up.y + b.fwd.z * a.up.z, b.fwd.x * a.fwd.x + b.fwd.y * a.fwd.y + b.fwd.z * a.fwd.z)
    most = Math.max(most, Math.abs(s.roll))
    low = Math.min(low, s.at.y)
  }
  return { rolled, looped, most, low }
}
const SPEED = { plane: 50, jet: 150 } as const

describe('stunts', () => {
  for (const id of ['plane', 'jet'] as const) {
    for (const way of [1, -1]) it(`${id}: rolls right round, ${way > 0 ? 'right' : 'left'}, for as long as it is held`, () => {
      const s = start(id, SPEED[id]), r = run(id, s, (t) => ({ side: way, stunt: t < 0.2 }), 8)
      expect(r.rolled * way).toBeGreaterThan(Math.PI * 4)
      expect(r.low).toBeGreaterThan(200)
      expect(s.stalled).toBe(false)
    })

    it(`${id}: a stick hard over with nothing asked is a turn, and never passes the bank`, () => {
      for (const side of [0.3, 1]) expect(run(id, start(id, SPEED[id]), () => ({ side, turn: side }), 8).most).toBeLessThan(modeRow(id).motion!.model === 'air' ? (id === 'jet' ? 1.25 : 1) + 0.12 : 0)
    })

    it(`${id}: let go anywhere in a roll it comes level by the short way, and keeps its height`, () => {
      for (let hold = 0.3; hold < 3; hold += 0.3) {
        const s = start(id, SPEED[id])
        run(id, s, () => ({ side: 1, stunt: true }), hold)
        const from = wrap(s.roll), y = s.at.y
        const r = run(id, s, () => ({}), 5)
        expect(Math.abs(wrap(s.roll)), `${hold}`).toBeLessThan(0.1)
        // no further round than from there to level, and a little
        expect(Math.abs(r.rolled), `${hold}`).toBeLessThan(Math.abs(from) + 0.7)
        expect(y - r.low, `${hold}`).toBeLessThan(45)
        expect(s.stunt).toBeNull()
      }
    })

    it(`${id}: loops`, () => {
      const s = start(id, SPEED[id]), r = run(id, s, (t) => ({ nose: t < 1 || s.stunt ? 1 : 0, stunt: t < 0.2, fwd: 1 }), id === 'jet' ? 14 : 9)
      expect(r.looped).toBeGreaterThan(Math.PI * 2)
      run(id, s, () => ({}), 7)
      expect(Math.abs(s.roll)).toBeLessThan(0.15)
      expect(s.at.y).toBeGreaterThan(150)
    })
  }

  it('is only for what opts in', () => {
    for (const id of ['ornithopter', 'bird', 'winged'] as const) {
      const r = run(id, start(id, 12), () => ({ side: 1, stunt: true }), 6)
      expect(r.most, id).toBeLessThan(1.3)
    }
    expect(run('helicopter', start('helicopter', 10), () => ({ strafe: 1, stunt: true }), 6).most).toBeLessThan(0.8)
  })

  it('turns an attitude about its own axes and back', () => {
    let a = { yaw: 0.4, pitch: 0.2, roll: -0.6 }
    for (let i = 0; i < 100; i++) a = turned(a.yaw, a.pitch, a.roll, (Math.PI * 2) / 100, 0)
    expect(a.yaw).toBeCloseTo(0.4, 4); expect(a.pitch).toBeCloseTo(0.2, 4); expect(a.roll).toBeCloseTo(-0.6, 4)
    expect(turned(0, 0, 0, 0, 0.5).roll).toBeCloseTo(0.5, 6)
    expect(turned(0, 0, 0, 0.5, 0).pitch).toBeCloseTo(0.5, 6)
  })
})

describe('the shoulder buttons in the air', () => {
  it('turn a helicopter about its mast where it stands, and the stick slides it', () => {
    const s = start('helicopter', 0, 40)
    run('helicopter', s, () => ({ turn: 1 }), 2)
    expect(s.yaw).toBeGreaterThan(1.5)
    expect(Math.hypot(s.at.x, s.at.z)).toBeLessThan(6)
    const t = start('helicopter', 0, 40)
    run('helicopter', t, () => ({ strafe: 1 }), 3)
    expect(t.at.x).toBeGreaterThan(8)
    expect(Math.abs(t.yaw)).toBeLessThan(0.35)
  })
  it('slide the drone, which used only to turn', () => {
    const s = start('omnicopter', 0, 40)
    run('omnicopter', s, () => ({ strafe: 1 }), 2)
    expect(s.at.x).toBeGreaterThan(4)
  })
  it('are a rudder that can be told from none, and that the bank still beats', () => {
    for (const id of ['plane', 'jet'] as const) {
      const r = start(id, SPEED[id]), b = start(id, SPEED[id])
      run(id, r, () => ({ turn: 1 }), 4)
      run(id, b, () => ({ side: 1 }), 4)
      expect(r.yaw, id).toBeGreaterThan(0.3)
      // the path goes with the nose
      expect(Math.atan2(r.vel.x, -r.vel.z), id).toBeGreaterThan(0.15)
      expect(b.yaw, id).toBeGreaterThan(id === 'plane' ? r.yaw : 0.3)
    }
  })
})
