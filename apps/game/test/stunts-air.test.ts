// Rolls, loops, the rudder and the pedals: the hands of air.ts on the flight models, as a player holds them.
import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ModePlayer } from '../src/game/modes/player'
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
// right round, to within the few degrees a wing flies nose up by
const ROUND = Math.PI * 2 * 0.97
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
      for (const side of [0.3, 1]) expect(run(id, start(id, SPEED[id]), () => ({ side, turn: side }), 8).most).toBeLessThan(modeRow(id).motion!.model === 'air' ? (id === 'jet' ? Math.acos(1 / 7) : 1) + 0.1 : 0)
    })

    it(`${id}: let go anywhere in a roll it goes on round to level, and keeps its height`, () => {
      for (let hold = 0.1; hold < 3; hold += 0.3) {
        const s = start(id, SPEED[id])
        run(id, s, () => ({ side: 1, stunt: true }), hold)
        const y = s.at.y, { turned, to } = s.stunt!
        const r = run(id, s, () => ({}), 6)
        expect(Math.abs(wrap(s.roll)), `${hold}`).toBeLessThan(0.1)
        // right round at least once, and never a turn more than the one it was in
        const all = (turned + r.rolled) / (Math.PI * 2)
        expect(Math.abs(all - Math.round(all)), `${hold}`).toBeLessThan(0.08)
        expect(Math.round(all), `${hold}`).toBe(Math.round(to / (Math.PI * 2)))
        expect(y - r.low, `${hold}`).toBeLessThan(45)
        expect(s.stunt).toBeNull()
      }
    })

    it(`${id}: one flick is one roll, the click before the stick or after it`, () => {
      for (const way of [1, -1]) for (const ask of [
        (t: number) => ({ side: t < 0.25 ? way : 0, stunt: t > 0.1 && t < 0.2 }),
        (t: number) => ({ side: t > 0.3 && t < 0.5 ? way : 0, stunt: t < 0.1 }),
        (t: number) => ({ side: t > 1 && t < 3 ? way : 0, stunt: t > 2.8 && t < 2.9 }),
      ]) {
        const s = start(id, SPEED[id]), r = run(id, s, ask, 12)
        expect(r.rolled * way).toBeGreaterThan(ROUND * 0.98); expect(r.rolled * way).toBeLessThan(Math.PI * 2 * 1.05)
        expect(s.stunt).toBeNull(); expect(300 - r.low).toBeLessThan(45)
      }
    })

    it(`${id}: a click by itself does nothing`, () => {
      expect(run(id, start(id, SPEED[id]), (t) => ({ stunt: t < 0.1, side: t > 1.5 && t < 2 ? 1 : 0 }), 5).most).toBeLessThan(1.5)
    })

    it(`${id}: loops`, () => {
      const s = start(id, SPEED[id]), r = run(id, s, (t) => ({ nose: t < 1 || s.stunt ? 1 : 0, stunt: t < 0.2, fwd: 1 }), id === 'jet' ? 14 : 9)
      expect(r.looped).toBeGreaterThan(ROUND)
      expect(r.most).toBeGreaterThan(3)
      run(id, s, () => ({}), 7)
      expect(Math.abs(s.roll)).toBeLessThan(0.15)
      expect(s.at.y).toBeGreaterThan(150)
    })
  }

  it('loops again and again while the stick is held back', () => {
    for (const id of ['plane', 'jet'] as const) {
      const r = run(id, start(id, SPEED[id], 600), (t) => ({ nose: 1, stunt: t < 0.2 }), id === 'jet' ? 60 : 40)
      expect(r.looped, id).toBeGreaterThan(ROUND * 3)
      // the jet's are half a kilometre across, one after another for a minute
      expect(600 - r.low, id).toBeLessThan(id === 'jet' ? 130 : 60)
    }
  })

  it('loops from hardly more than a stall by gathering speed first, and does not fall out of it', () => {
    for (const [id, v] of [['plane', 30], ['plane', 35], ['jet', 72], ['jet', 90]] as const) {
      const s = start(id, v, 600), r = run(id, s, (t) => ({ nose: 1, stunt: t < 0.2 }), id === 'jet' ? 24 : 14)
      expect(r.looped, `${id} ${v}`).toBeGreaterThan(ROUND)
      expect(600 - r.low, `${id} ${v}`).toBeLessThan(50)
    }
  })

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

describe('the view from behind, upside down', () => {
  const g = globalThis as { addEventListener?: unknown }, had = g.addEventListener
  beforeAll(() => { g.addEventListener = () => {} })
  afterAll(() => { g.addEventListener = had })
  for (const id of ['plane', 'jet'] as const) for (const [what, ask] of [['roll', { side: 1 }], ['roll left', { side: -1 }], ['loop', { nose: 1, fwd: 1 }]] as const) it(`${id}, ${what}: stays behind, the right way up, and never jumps`, () => {
    const camera = new THREE.PerspectiveCamera(), orbit = { target: new THREE.Vector3() }
    const p = new ModePlayer({ camera, orbit: orbit as never, canvas: { addEventListener() {} } as never, scene: new THREE.Scene(), physics: () => null, ground: () => ({ groundAt: () => 0, waterAt: () => null, insideBuilding: () => false }) as never })
    p.enter(id, { at: { x: 0, y: 400, z: 0 }, yaw: 0, vel: { x: 0, y: 0, z: -SPEED[id] } })
    p.state.at.y = 400
    const from = new THREE.Vector3(), to = new THREE.Vector3(), up = new THREE.Vector3(), q = new THREE.Quaternion()
    let inverted = false
    for (let i = 0; i < 60 * 14; i++) {
      const t = i / 60, held = t > 1 && t < 9
      q.copy(camera.quaternion)
      p.update(1 / 60, { ...STILL, ...(held ? { ...ask, stunt: t < 1.2 } : {}) })
      camera.updateMatrixWorld()
      inverted ||= axes(p.state.yaw, p.state.pitch, p.state.roll).up.y < -0.9
      // a level horizon, and the craft before the lens
      expect(up.set(0, 1, 0).applyQuaternion(camera.quaternion).y, `${t}`).toBeGreaterThan(0.6)
      camera.getWorldDirection(to)
      expect(from.copy(p.pos).sub(camera.position).normalize().dot(to), `${t}`).toBeGreaterThan(0.85)
      expect(from.copy(p.pos).sub(camera.position).length(), `${t}`).toBeLessThan(modeRow(id).camera.back * 1.6)
      if (i) expect(q.angleTo(camera.quaternion), `${t}`).toBeLessThan(0.3)
    }
    expect(inverted).toBe(true)
  })
})

describe('the view locked to the aircraft', () => {
  const g = globalThis as { addEventListener?: unknown }, had = g.addEventListener
  beforeAll(() => { g.addEventListener = () => {} })
  afterAll(() => { g.addEventListener = had })
  const seat = (id: ModeId, v: number) => {
    const camera = new THREE.PerspectiveCamera(), orbit = { target: new THREE.Vector3() }
    const p = new ModePlayer({ camera, orbit: orbit as never, canvas: { addEventListener() {} } as never, scene: new THREE.Scene(), physics: () => null, ground: () => ({ groundAt: () => 0, waterAt: () => null, insideBuilding: () => false }) as never })
    p.enter(id, { at: { x: 0, y: 400, z: 0 }, yaw: 0, vel: { x: 0, y: 0, z: -v } }); p.state.at.y = 400
    return { p, camera }
  }
  it('is the second of three for what flies, and is not there for what does not', () => {
    for (const id of ['plane', 'jet', 'helicopter'] as const) { const { p } = seat(id, 50); expect([p.nextView(), p.nextView(), p.nextView()]).toEqual(['locked', 'first', 'behind']) }
    const { p } = seat('motorcycle', 0); expect([p.nextView(), p.nextView()]).toEqual(['first', 'behind'])
  })
  for (const id of ['plane', 'jet'] as const) for (const [what, ask] of [['roll', { side: 1 }], ['loop', { nose: 1, fwd: 1 }]] as const) it(`${id}, ${what}: goes right over with it, close behind, and never jumps`, () => {
    const { p, camera } = seat(id, SPEED[id]); p.nextView()
    const up = new THREE.Vector3(), to = new THREE.Vector3(), from = new THREE.Vector3(), q = new THREE.Quaternion()
    let over = false
    for (let i = 0; i < 60 * 12; i++) {
      const t = i / 60
      q.copy(camera.quaternion)
      p.update(1 / 60, { ...STILL, ...(t > 1 && t < 8 ? { ...ask, stunt: t < 1.2 } : {}) })
      camera.updateMatrixWorld()
      const a = axes(p.state.yaw, p.state.pitch, p.state.roll)
      up.set(0, 1, 0).applyQuaternion(camera.quaternion); over ||= up.y < -0.8
      expect(up.x * a.up.x + up.y * a.up.y + up.z * a.up.z, `${t}`).toBeGreaterThan(0.75)
      camera.getWorldDirection(to)
      expect(from.copy(p.pos).sub(camera.position).normalize().dot(to), `${t}`).toBeGreaterThan(0.8)
      if (i) expect(q.angleTo(camera.quaternion), `${t}`).toBeLessThan(0.3)
    }
    expect(over).toBe(true)
  })
})

describe('the left trigger in the air', () => {
  it('takes the throttle off, and is then the brake', () => {
    for (const id of ['plane', 'jet'] as const) {
      const held = start(id, SPEED[id] * 1.3, 900), off = start(id, SPEED[id] * 1.3, 900)
      off.lever = 0
      run(id, held, () => ({ fwd: -1 }), 6)
      expect(held.lever, id).toBe(0)
      held.vel = { x: 0, y: 0, z: -SPEED[id] * 1.3 }; held.pitch = off.pitch
      run(id, held, () => ({ fwd: -1 }), 3); run(id, off, () => ({}), 3)
      expect(Math.hypot(held.vel.x, held.vel.y, held.vel.z), id).toBeLessThan(Math.hypot(off.vel.x, off.vel.y, off.vel.z) - 1)
    }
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
