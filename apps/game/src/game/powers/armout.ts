// A gun held out of a vehicle: out of the driver's window, or in a rider's left hand.
//
// Rich, 2026-12-27: a vehicle with no weapons of its own has "the driver ... stick a gun with their arm out
// the window and the left [shoulder] button should shoot". The gun is whatever weapon is in the player's
// hand (powers.ts), under its own rules; this is the arm, and where the round leaves from.
//
// A car's driver is not drawn, so the arm is this file's own. A rider is, and moves their own. Seen through
// the rider's eyes, when they are not drawn either, it is this one again.
import * as THREE from 'three'
import { weaponPresetDoc } from '../combat/weaponpresets'
import type { Person } from '../modes/figures'
import { ball, joint, limb } from '../modes/shapes'
import { heldShape } from '../npc/crowdmesh'
import { HELD, type Held } from '../npc/held'

/** what may be lent to a driver with nothing in hand, in the order of the DRIVER_GUN knob: 1 is the first */
export const SIDEARMS = ['pistol', 'rifle', 'shotgun'] as const

/** what a world's definition says about guns (tuning.json `look.arms`) */
export interface WorldArms { /** what a driver has with nothing in hand; absent, nothing */ hand?: string; /** false: aircraft carry no guns */ aircraft?: boolean }

/** The weapon a driver with nothing in hand is lent: the program's word, then this browser's knob, then the world's. Null: none. */
export function sidearm(program: string | null | undefined, knob: number, world: WorldArms | null | undefined): string | null {
  const pick = program !== undefined ? program : knob < 0 ? null : knob > 0 ? SIDEARMS[Math.round(knob) - 1] : world?.hand
  const doc = pick ? weaponPresetDoc(pick) : null
  return doc && doc.kind !== 'melee' ? pick! : null
}

/** where a car's window is, in the car's own frame: x forward, y up, z right */
export interface Window { x: number; sill: number; roof: number; half: number }

const FORE = 0.29
/** m from the hand to the end of the barrel */
const BARREL: Record<Held, number> = { short: 0.18, long: 0.68, tube: 0.62, club: 0, lump: 0.05 }

/** The shoulder and the elbow for a way of aiming, in the car's frame: out of the driver's window, and over the roof for what is on the other side. */
export function reach(w: Window, way: { x: number; y: number; z: number }, k: number): { shoulder: THREE.Vector3; elbow: THREE.Vector3 } {
  const over = THREE.MathUtils.smoothstep(way.z, 0.05, 0.45)
  const shoulder = new THREE.Vector3(w.x, w.sill - 0.02 + over * 0.2, -w.half + 0.2)
  const out = new THREE.Vector3(w.x + 0.1, THREE.MathUtils.lerp(w.sill + 0.1, w.roof + 0.1, over), -w.half - 0.12 + over * 0.05)
  return { shoulder, elbow: shoulder.clone().lerp(out, k) }
}

export class ArmOut {
  readonly group = new THREE.Group()
  /** 0…1: how far out it is */
  k = 0
  /** where the next round leaves from, and which way it is held; world */
  readonly muzzle = new THREE.Vector3()
  readonly way = new THREE.Vector3(1, 0, 0)
  private kick = 0
  private readonly upper: THREE.Group
  private readonly fore = new THREE.Group()
  private readonly sleeve: THREE.Group
  private readonly guns = {} as Record<Held, THREE.Mesh>

  constructor() {
    this.group.name = 'arm out'
    const cloth = 0x2f5d8c, skin = 0xb98463
    this.upper = joint(this.group, [0, 0, 0], [limb([0, 0, 0], [0, -1, 0], 0.056, 0.046, cloth), ball([0, -1, 0], 0.047, 0.05, 0.047, cloth)])
    this.group.add(this.fore)
    this.sleeve = joint(this.fore, [0, 0, 0], [limb([0, 0.02, 0], [0, -0.13, 0], 0.046, 0.04, cloth), limb([0, -0.12, 0], [0, -0.25, 0], 0.036, 0.029, skin), ball([0.005, -FORE, 0], 0.035, 0.05, 0.028, skin)])
    const steel = new THREE.MeshStandardMaterial({ name: 'held', color: 0x33363b, roughness: 0.45, metalness: 0.55 })
    for (const h of HELD) {
      const m = (this.guns[h] = new THREE.Mesh(heldShape(h), steel))
      m.visible = false
      m.castShadow = true
      this.fore.add(m)
    }
    this.group.visible = false
    this.group.traverse((o) => { o.frustumCulled = false })
  }

  /** out, or back in: a fifth of a second either way */
  step(dt: number, out: boolean): void {
    this.k = THREE.MathUtils.clamp(this.k + (out ? dt : -dt) * 5.5, 0, 1)
    this.kick *= Math.exp(-14 * dt)
    if (this.k === 0) this.group.visible = false
  }
  fired(recoil: number): void { this.kick = Math.min(0.09, this.kick + 0.02 + recoil * 0.05) }
  /** nobody holds it any more */
  drop(): void { this.k = 0; this.group.visible = false }

  private show(held: Held, arm: boolean): void {
    this.group.visible = this.k > 0.02
    for (const h of HELD) this.guns[h].visible = h === held
    this.upper.visible = this.sleeve.visible = arm
  }

  /** the arm from a shoulder to an elbow, and the forearm and the barrel along `way`; world */
  place(shoulder: THREE.Vector3, elbow: THREE.Vector3, way: THREE.Vector3, up: THREE.Vector3, held: Held): void {
    this.show(held, true)
    this.way.copy(way).normalize()
    A.subVectors(elbow, shoulder)
    this.upper.position.copy(shoulder)
    this.upper.quaternion.setFromUnitVectors(DOWN, B.copy(A).normalize())
    this.upper.scale.set(1, Math.max(0.01, A.length()), 1)
    aimed(Q, this.way, up)
    this.fore.position.copy(elbow).addScaledVector(this.way, -this.kick)
    this.fore.quaternion.copy(Q)
    this.muzzle.copy(elbow).addScaledVector(this.way, FORE + BARREL[held]).addScaledVector(up, 0.045)
  }

  /** out of a car's window. `car` is the body it is in, x forward */
  car(car: THREE.Object3D, w: Window, way: THREE.Vector3, held: Held): void {
    car.updateWorldMatrix(true, false)
    car.getWorldQuaternion(Q)
    const local = A.copy(way).normalize().applyQuaternion(P.copy(Q).invert())
    const r = reach(w, local, this.k), up = UP.set(0, 1, 0).applyQuaternion(Q).clone()
    this.place(car.localToWorld(r.shoulder), car.localToWorld(r.elbow), way, up, held)
  }

  /** in a rider's left hand: their own arm goes out, by `k` of the way from where it was */
  rider(p: Person, way: THREE.Vector3, held: Held): void {
    this.way.copy(way).normalize()
    p.point(0, this.way, this.k)
    const hand = p.hands[0]
    hand.updateWorldMatrix(true, false)
    this.show(held, false)
    hand.matrixWorld.decompose(this.fore.position, this.fore.quaternion, S)
    B.set(0, -1, 0).applyQuaternion(this.fore.quaternion)
    this.fore.position.addScaledVector(B, -this.kick)
    this.muzzle.copy(this.fore.position).addScaledVector(B, FORE + BARREL[held])
  }

  /** what whoever holds it sees, where there is no figure to hold it */
  eye(camera: THREE.Camera, way: THREE.Vector3, held: Held): void {
    camera.getWorldQuaternion(Q)
    const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(Q).add(camera.position)
    this.place(at(-0.28, -0.36 - (1 - this.k) * 0.3, 0), at(-0.24, -0.24 - (1 - this.k) * 0.4, -0.24), way, UP.set(0, 1, 0).applyQuaternion(Q).clone(), held)
  }
}

/** the turn that lays a hanging arm (-y) along a way, with its thumb (+x) up */
export function aimed(out: THREE.Quaternion, way: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion {
  const y = new THREE.Vector3().copy(way).negate(), x = new THREE.Vector3().copy(up).addScaledVector(way, -up.dot(way))
  if (x.lengthSq() < 1e-4) x.set(1, 0, 0).addScaledVector(way, -way.x)
  x.normalize()
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)))
}

const A = new THREE.Vector3(), B = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(), DOWN = new THREE.Vector3(0, -1, 0)
const Q = new THREE.Quaternion(), P = new THREE.Quaternion()
