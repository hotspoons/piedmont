// A gun out of the window (game/powers/armout.ts) and how far up the view goes (game/move/chaselook.ts).
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { FIGURES } from '../src/game/modes/figures'
import { modeState } from '../src/game/modes/motion'
import { LOWEST, chaseLook, tiltUp } from '../src/game/move/chaselook'
import { ArmOut, sidearm } from '../src/game/powers/armout'

describe('what a driver has in hand', () => {
  it('is nothing unless somebody says so, and the game says it over the panel over the world', () => {
    expect(sidearm(undefined, 0, null)).toBeNull()
    expect(sidearm(undefined, 0, { aircraft: false })).toBeNull()
    expect(sidearm(undefined, 0, { hand: 'pistol' })).toBe('pistol')
    expect(sidearm(undefined, 2, { hand: 'pistol' })).toBe('rifle')
    expect(sidearm(undefined, -1, { hand: 'pistol' })).toBeNull()
    expect(sidearm(null, 1, { hand: 'pistol' })).toBeNull()
    expect(sidearm('shotgun', -1, null)).toBe('shotgun')
    // not a gun
    expect(sidearm('crowbar', 0, null)).toBeNull()
    expect(sidearm('no such thing', 0, null)).toBeNull()
  })
})

describe('the arm', () => {
  const w = { x: 0.1, sill: 1, roof: 1.45, half: 0.9 }
  it('is out of the left window, pointing where it is told, whichever way the car stands', () => {
    for (const yaw of [0, 1.2, -2.5]) {
      const car = new THREE.Object3D()
      car.rotation.y = yaw
      car.position.set(50, 3, -20)
      const arm = new ArmOut()
      for (let i = 0; i < 30; i++) arm.step(1 / 60, true)
      for (const way of [new THREE.Vector3(1, 0.05, 0), new THREE.Vector3(0.2, 0, -1), new THREE.Vector3(-1, 0, -0.2), new THREE.Vector3(0.3, 0.1, 1)]) {
        const world = way.clone().normalize().applyQuaternion(car.quaternion)
        arm.car(car, w, world, 'short')
        const m = car.worldToLocal(arm.muzzle.clone())
        // clear of the car: beside it, or over the roof
        expect(m.z < -w.half || m.y > w.roof).toBe(true)
        expect(m.length()).toBeLessThan(2.6)
        expect(arm.way.angleTo(world)).toBeLessThan(1e-6)
      }
    }
  })
  it('goes back in, and is not there at all until it is asked for', () => {
    const arm = new ArmOut()
    expect(arm.group.visible).toBe(false)
    for (let i = 0; i < 30; i++) arm.step(1 / 60, true)
    arm.car(new THREE.Object3D(), w, new THREE.Vector3(1, 0, 0), 'short')
    expect(arm.group.visible).toBe(true)
    for (let i = 0; i < 30; i++) arm.step(1 / 60, false)
    expect(arm.group.visible).toBe(false)
  })
  it('is a motorcyclist\'s own left arm', () => {
    const f = FIGURES.motorcycle(), s = modeState({ x: 0, y: 0, z: 0 }, 0)
    f.pose(s, 1 / 60, 0)
    const arm = new ArmOut(), way = new THREE.Vector3(1, 0.1, -0.6).normalize()
    for (let i = 0; i < 30; i++) arm.step(1 / 60, true)
    arm.rider(f.aboard!, way, 'short')
    const hand = f.aboard!.hands[0], down = new THREE.Vector3(0, -1, 0).applyQuaternion(hand.getWorldQuaternion(new THREE.Quaternion()))
    expect(down.angleTo(way)).toBeLessThan(0.02)
  })
})

describe('looking up from behind the car', () => {
  const limit = Math.PI / 4
  it('stops at the limit, never goes under, and does not jump on the way', () => {
    let was = chaseLook(0.8, 2.6, limit)
    for (let p = 0.8; p > -3; p -= 0.01) {
      const now = chaseLook(p, 2.6, limit)
      expect(now.height).toBeGreaterThanOrEqual(LOWEST)
      expect(now.tilt).toBeLessThanOrEqual(limit + 1e-9)
      expect(Math.abs(now.height - was.height)).toBeLessThan(0.1)
      expect(Math.abs(now.tilt - was.tilt)).toBeLessThan(0.05)
      was = now
    }
    expect(was.tilt).toBeCloseTo(limit)
    expect(chaseLook(0, 2.6, limit)).toEqual({ height: 2.6, tilt: 0 })
  })
  it('stops at the limit from below something that is already a little up', () => {
    const eye = new THREE.Vector3(0, 0.6, 0), up = new THREE.Vector3(0, 1, 0)
    for (const tilt of [0.2, limit]) {
      const at = new THREE.Vector3(3, 1, 7), flat = Math.hypot(3, 7), was = Math.atan2(0.4, flat)
      tiltUp(eye, at, up, tilt, limit)
      expect(Math.atan2(at.y - 0.6, Math.hypot(at.x, at.z))).toBeCloseTo(Math.min(limit, was + tilt), 6)
      expect(Math.atan2(at.x, at.z)).toBeCloseTo(Math.atan2(3, 7), 6)
    }
  })
})
