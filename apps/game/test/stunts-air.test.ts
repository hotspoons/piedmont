// Rolls, loops, the rudder and the pedals: the hands of air.ts on the flight models, as a player holds them.
import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ModePlayer } from '../src/game/modes/player'
import { STILL, modeState, stepMode, wrap, type Around, type Intent, type ModeState } from '../src/game/modes/motion'
import { modeRow, type AirSpec, type ModeId } from '../src/game/modes/registry'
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

const G = 9.81
const speedOf = (s: ModeState) => Math.hypot(s.vel.x, s.vel.y, s.vel.z)

describe('the stick of a plane and a jet', () => {
  for (const id of ['plane', 'jet'] as const) {
    for (const way of [1, -1]) it(`${id}: held over it rolls, ${way > 0 ? 'right' : 'left'}, round and round, with no button, and keeps its height`, () => {
      const s = start(id, SPEED[id]), r = run(id, s, () => ({ side: way }), 10)
      expect(r.rolled * way).toBeGreaterThan(Math.PI * 6)
      expect(300 - r.low).toBeLessThan(60)
      expect(s.stalled).toBe(false)
    })

    it(`${id}: let go, it stays at the bank it has got to, whichever way up`, () => {
      for (const bank of [0.4, 1, 1.6, 2.6]) {
        const s = start(id, SPEED[id], 900)
        run(id, s, (_, s) => ({ side: s.roll < bank ? 1 : 0 }), 2.5)
        const at = s.roll; expect(at).toBeGreaterThan(bank - 0.1); expect(at).toBeLessThan(bank + 0.6)
        run(id, s, () => ({}), 1.5)
        expect(Math.abs(wrap(s.roll - at)), `${bank}`).toBeLessThan(0.35)
      }
    })

    it(`${id}: a little stick is a slow roll`, () => {
      const a = run(id, start(id, SPEED[id]), () => ({ side: 0.3 }), 1).rolled, b = run(id, start(id, SPEED[id]), () => ({ side: 1 }), 1).rolled
      expect(a).toBeGreaterThan(0.1); expect(a).toBeLessThan(b * 0.3)
    })

    it(`${id}: banked it comes round, and pulled it comes round much faster`, () => {
      const turn = (nose: number) => { const s = start(id, SPEED[id], 900); run(id, s, (_, s) => ({ side: s.roll < 1.1 ? 1 : 0 }), 1); const was = Math.atan2(s.vel.x, -s.vel.z); run(id, s, () => ({ nose, fwd: 1 }), 2.5); return wrap(Math.atan2(s.vel.x, -s.vel.z) - was) }
      expect(turn(0)).toBeGreaterThan(id === 'jet' ? 0.08 : 0.25)
      expect(turn(0.6)).toBeGreaterThan(turn(0) * 1.8)
    })

    it(`${id}: hands off and level it flies on, level, and on a slope it keeps to the slope`, () => {
      const s = start(id, SPEED[id]); run(id, s, () => ({}), 20)
      expect(Math.abs(s.at.y - 300)).toBeLessThan(25); expect(Math.abs(s.roll)).toBeLessThan(0.02)
      const c = start(id, SPEED[id]); run(id, c, () => ({ nose: 1, fwd: 1 }), id === 'jet' ? 0.6 : 0.4); run(id, c, () => ({ fwd: 1 }), 0.5)
      const path = Math.asin(c.vel.y / speedOf(c)); expect(path).toBeGreaterThan(0.05)
      run(id, c, () => ({ fwd: 1 }), 3); expect(Math.asin(c.vel.y / speedOf(c))).toBeCloseTo(path, 1)
    })

    it(`${id}: held back it loops, and no harder than it can bear`, () => {
      const s = start(id, SPEED[id] * 1.2, 600); let most = 0, was = { ...s.vel }
      const r = run(id, s, (_, s) => { const a = Math.hypot(s.vel.x - was.x, s.vel.y - was.y + G / 60, s.vel.z - was.z) * 60 / G; most = Math.max(most, a); was = { ...s.vel }; return { nose: 1, fwd: 1 } }, id === 'jet' ? 24 : 12)
      expect(r.looped).toBeGreaterThan(ROUND); expect(r.low).toBeGreaterThan(400)
      expect(most).toBeLessThan((modeRow(id).motion as AirSpec).turnG! + 1.5 || 6.5)
    })

    it(`${id}: pushed, it goes down and under`, () => {
      const s = start(id, SPEED[id], 900); run(id, s, () => ({ nose: -1 }), 2)
      expect(s.vel.y).toBeLessThan(-10); expect(s.roll).toBeCloseTo(0, 1)
    })

    it(`${id}: run out of speed it falls off, nose first, and flies again`, () => {
      const s = start(id, SPEED[id] * 0.8, 1500); let stalled = false
      run(id, s, (_, s) => { stalled ||= s.stalled; return { nose: 1, fwd: -1 } }, 14); expect(stalled).toBe(true)
      run(id, s, (_, s) => ({ fwd: 1, nose: speedOf(s) > SPEED[id] * 0.7 && s.vel.y < -5 ? 1 : 0 }), 16)
      expect(s.stalled).toBe(false); expect(speedOf(s)).toBeGreaterThan((modeRow(id).motion as AirSpec).craft.stallMs * 1.2); expect(s.at.y).toBeGreaterThan(300)
    })
  }

  it('takes off and climbs away', () => {
    for (const id of ['plane', 'jet'] as const) {
      const s = start(id, 0, 0); s.lever = 0; s.grounded = true
      run(id, s, (_, s) => ({ fwd: 1, nose: speedOf(s) > (modeRow(id).motion as AirSpec).craft.stallMs * 1.15 && s.pitch < 0.2 ? 0.5 : 0 }), 45)
      expect(s.at.y, id).toBeGreaterThan(50); expect(Math.abs(s.roll), id).toBeLessThan(0.05)
    }
  })

  it('is only for what opts in', () => {
    for (const id of ['ornithopter', 'bird', 'winged'] as const) {
      const r = run(id, start(id, 12), () => ({ side: 1 }), 6)
      expect(r.most, id).toBeLessThan(1.3)
    }
    expect(run('helicopter', start('helicopter', 10), () => ({ strafe: 1 }), 6).most).toBeLessThan(0.8)
  })

  it('turns an attitude about its own axes and back', () => {
    let a = { yaw: 0.4, pitch: 0.2, roll: -0.6 }
    for (let i = 0; i < 100; i++) a = turned(a.yaw, a.pitch, a.roll, (Math.PI * 2) / 100, 0)
    expect(a.yaw).toBeCloseTo(0.4, 4); expect(a.pitch).toBeCloseTo(0.2, 4); expect(a.roll).toBeCloseTo(-0.6, 4)
    expect(turned(0, 0, 0, 0, 0.5).roll).toBeCloseTo(0.5, 6)
    expect(turned(0, 0, 0, 0.5, 0).pitch).toBeCloseTo(0.5, 6)
    expect(turned(0, 0, 0, 0, 0, 0.5).yaw).toBeCloseTo(0.5, 6)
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
    while (p.seenFrom !== 'behind') p.nextView()
    const from = new THREE.Vector3(), to = new THREE.Vector3(), up = new THREE.Vector3(), q = new THREE.Quaternion()
    let inverted = false
    for (let i = 0; i < 60 * 14; i++) {
      const t = i / 60, held = t > 1 && t < 9
      q.copy(camera.quaternion)
      p.update(1 / 60, { ...STILL, ...(held ? ask : {}) })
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
  it('is what anything that flies starts with, one of three, and is not there for what does not', () => {
    for (const id of ['plane', 'jet', 'helicopter'] as const) { const { p } = seat(id, 50); expect([p.nextView(), p.nextView(), p.nextView()]).toEqual(['first', 'behind', 'locked']) }
    const { p } = seat('motorcycle', 0); expect([p.nextView(), p.nextView()]).toEqual(['first', 'behind'])
  })
  for (const id of ['plane', 'jet'] as const) for (const [what, ask] of [['roll', { side: 1 }], ['loop', { nose: 1, fwd: 1 }]] as const) it(`${id}, ${what}: goes right over with it, close behind, and never jumps`, () => {
    const { p, camera } = seat(id, SPEED[id])
    const up = new THREE.Vector3(), to = new THREE.Vector3(), from = new THREE.Vector3(), q = new THREE.Quaternion()
    let over = false
    for (let i = 0; i < 60 * 12; i++) {
      const t = i / 60
      q.copy(camera.quaternion)
      p.update(1 / 60, { ...STILL, ...(t > 1 && t < 8 ? ask : {}) })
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
      run(id, b, (_, s) => ({ side: s.roll < 1 ? 1 : 0, nose: 0.6 }), 4)
      expect(r.yaw, id).toBeGreaterThan(0.3)
      // the path goes with the nose
      expect(Math.atan2(r.vel.x, -r.vel.z), id).toBeGreaterThan(0.15)
      expect(b.yaw, id).toBeGreaterThan(id === 'plane' ? r.yaw : 0.3)
    }
  })
})
