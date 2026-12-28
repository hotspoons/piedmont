// "Some cars are invincible to rocket blasts like ones I drove, my ATV, my horse ... Horses also don't react to being run
// into with cars. All of these things should be physical" (Rich, 2026-12-28)
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { attitude, blown, gapTo, lying, reaches, turnOf } from '../src/game/modes/knock'
import { modeState, type Around } from '../src/game/modes/motion'
import { LeftVehicles, type Left } from '../src/game/modes/rides'
import { modeRow, type ModeId } from '../src/game/modes/registry'
import type { WorldPhysics } from '../src/game/world/physics'

/** bodies that fly as they are kicked, land on the flat and lie where they come down, on their side if they were tumbled */
function fake(ground: number | null = 0) {
  const bodies: { p: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3; loose: boolean; tumbled: boolean; kg: number; step(dt: number): void }[] = []
  const physics = {
    groundUnder: () => ground,
    spawnKinematic: (half: { z: number }) => {
      const b = { p: new THREE.Vector3(), q: new THREE.Quaternion(), v: new THREE.Vector3(), loose: false, tumbled: false, kg: 0, step(dt: number) {
        if (!b.loose) return
        b.v.y -= 9.81 * dt; b.p.addScaledVector(b.v, dt)
        if (b.p.y <= (b.tumbled ? half.z : 0) && b.v.y < 0) { b.p.y = 0; b.v.set(0, 0, 0); if (b.tumbled) b.p.y = half.z
          if (b.tumbled) b.q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2) }
      } }
      bodies.push(b)
      return {
        colliderHandle: bodies.length, loose: false, put: (x: number, y: number, z: number, q: THREE.Quaternion) => { b.p.set(x, y, z); b.q.set(q.x, q.y, q.z, q.w) },
        wake: (kg: number) => { b.loose = true; b.kg = kg }, rest: () => { b.loose = false; b.v.set(0, 0, 0) }, tumble: () => { b.tumbled = true },
        kick: (x: number, y: number, z: number) => { b.v.add(new THREE.Vector3(x, y, z)) }, state: () => ({ vx: b.v.x, vy: b.v.y, vz: b.v.z }),
        pose: () => ({ x: b.p.x, y: b.p.y, z: b.p.z, qx: b.q.x, qy: b.q.y, qz: b.q.z, qw: b.q.w }), free: () => { b.loose = false },
      }
    },
  } as unknown as WorldPhysics
  return { physics, bodies }
}
const land: Around = { support: () => 0, sweep: () => null, soft: () => 0, water: () => null }
const sea: Around = { ...land, support: () => -5, water: () => ({ y: 0, depth: 5 }) }
const eye = { x: 0, y: 2, z: 0 }
function stand(id: ModeId, world = land, ground: number | null = 0) {
  const f = fake(ground), left = new LeftVehicles(() => f.physics)
  const s = left.add({ id, state: modeState({ x: 10, y: 0, z: 0 }, 0), figure: { root: new THREE.Group(), pose() {} } as unknown as Left['figure'] })
  const go = (secs: number, movers: Parameters<LeftVehicles['tick']>[4] = []) => { for (let t = 0; t < secs; t += 1 / 60) { left.tick(1 / 60, eye, () => {}, world, movers); for (const b of f.bodies) b.step(1 / 60) } }
  go(0.05)
  return { f, left, s, go, b: f.bodies[0] }
}

describe('what is knocked', () => {
  it('keeps its attitude on the way into a body and out of it', () => {
    for (const a of [{ yaw: 0.4, pitch: 0.2, roll: -0.6 }, { yaw: -2.8, pitch: -1.1, roll: 2.9 }, { yaw: 1.6, pitch: 0, roll: Math.PI / 2 }, { yaw: 3, pitch: 0.9, roll: -1.8 }]) {
      const q = turnOf(a), b = attitude({ qx: q.x, qy: q.y, qz: q.z, qw: q.w })
      expect(b.yaw).toBeCloseTo(a.yaw, 5); expect(b.pitch).toBeCloseTo(a.pitch, 5); expect(b.roll).toBeCloseTo(a.roll, 5)
    }
    // north is -z: its nose, the body's +x, points there
    const q = turnOf({ yaw: 0, pitch: 0, roll: 0 }), n = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w))
    expect(n.z).toBeCloseTo(-1)
  })
  it('lies on the ground on its side, its middle where it was', () => {
    const at = lying({ x: 0, y: 0.3, z: 0 }, { yaw: 0, pitch: 0, roll: Math.PI / 2 }, { halfL: 1.2, halfW: 0.3, height: 1.6 })
    expect(at.x).toBeCloseTo(0.8); expect(at.y).toBeCloseTo(0)
  })
  it('knows what is about to be reached', () => {
    const b = { at: { x: 0, y: 0, z: 0 }, yaw: 0, halfL: 1.2, halfW: 0.3, height: 1.6 }
    expect(gapTo({ x: 1.3, y: 1, z: 0 }, b)).toBeCloseTo(1)
    expect(reaches({ x: -6, y: 0.6, z: 0, vx: 25, vz: 0, r: 1 }, b, 0.12)).toBe(true)
    expect(reaches({ x: -30, y: 0.6, z: 0, vx: 25, vz: 0, r: 1 }, b, 0.12)).toBe(false)
    expect(reaches({ x: -6, y: 0.6, z: 4, vx: 25, vz: 0, r: 1 }, b, 0.12)).toBe(false)
    expect(reaches({ x: -6, y: 9, z: 0, vx: 25, vz: 0, r: 1 }, b, 0.12)).toBe(false)
    expect(blown({ x: 20, y: 0, z: 0 }, b, 11, 30, 0.5)).toBeNull()
    expect(blown({ x: 2, y: 0, z: 0 }, b, 11, 30, 0.5)!.v.x).toBeLessThan(-5)
  })
  for (const id of ['atv', 'motorcycle', 'horse', 'helicopter', 'plane'] as const) it(`${id}: a rocket throws it, and it lies where it came down`, () => {
    const { left, s, go, b } = stand(id)
    expect(left.blast({ x: 7, y: 0, z: 0 }, 11, 30)).toBe(1)
    expect(b.loose).toBe(true); expect(b.kg).toBe(modeRow(id).mass)
    go(0.3)
    expect(s.state.at.y).toBeGreaterThan(1); expect(s.state.at.x).toBeGreaterThan(10.5)
    go(id === 'horse' ? 12 : 8)
    expect(b.loose).toBe(false); expect(s.fall).toBeNull()
    expect(s.box.at.x).toBeGreaterThan(11); expect(Math.abs(s.box.at.y)).toBeLessThan(0.1)
    // an animal is on its feet again; a machine is as it fell, until somebody gets on
    expect(Math.abs(s.state.roll)).toBeCloseTo(id === 'horse' ? 0 : Math.PI / 2, 1)
    const back = left.take(s)
    expect(back.state.roll).toBe(0); expect(back.state.at.x).toBeCloseTo(s.box.at.x); expect(left.list).toHaveLength(0)
  })
  it('has a body before the bumper arrives, and is nailed down again when it was missed', () => {
    const { s, go, b } = stand('horse')
    go(0.05, [{ x: 5, y: 0.6, z: 6, vx: 25, vz: 0, r: 1 }])
    expect(b.loose).toBe(false)
    go(0.05, [{ x: 5, y: 0.6, z: 0, vx: 25, vz: 0, r: 1 }])
    expect(b.loose).toBe(true)
    b.loose = false // nobody touched it
    go(1.2)
    expect(s.fall).toBeNull(); expect(s.box.at).toEqual({ x: 10, y: 0, z: 0 })
  })
  it('is given its share by a rider, who is not the solver\'s, once', () => {
    const { go, b, s } = stand('horse')
    go(0.05, [{ x: 7, y: 0.6, z: 0, vx: 15, vz: 0, r: 0.5, long: 1, carried: 350 }])
    expect(b.v.x).toBeGreaterThan(3); expect(b.v.x).toBeLessThan(15); expect(s.fall).not.toBeNull()
  })
  it('a round rocks it and a burst knocks it down', () => {
    const { left, b } = stand('atv')
    expect(left.shoot({ x: 30, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 7)).toBe(false)
    expect(left.shoot({ x: 10, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 7)).toBe(true)
    const one = b.v.x
    for (let i = 0; i < 6; i++) left.shoot({ x: 10, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 7)
    expect(b.v.x).toBeGreaterThan(one * 8)
  })
  it('a boat is blown out of the water, falls back into it and slides to a stop upright', () => {
    const { left, s, go } = stand('motorboat', sea, null)
    left.blast({ x: 7, y: 0, z: 0 }, 11, 30)
    go(0.3)
    expect(s.state.at.y).toBeGreaterThan(1)
    go(12)
    expect(s.fall).toBeNull(); expect(Math.abs(s.state.roll)).toBeLessThan(0.1); expect(Math.abs(s.state.at.y)).toBeLessThan(1); expect(s.state.at.x).toBeGreaterThan(11)
  })
  it('stays put where there is no ground under it to fall on', () => {
    const { left, b } = stand('atv', land, null)
    left.blast({ x: 7, y: 0, z: 0 }, 11, 30)
    expect(b.loose).toBe(false)
  })
})
