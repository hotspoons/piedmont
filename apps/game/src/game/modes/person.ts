// The person every mode is built round, and what a figure is.
import * as THREE from 'three'
import { clamp, type ModeState } from './motion'
import { ball, joint, limb, tube } from './shapes'

export interface Figure {
  root: THREE.Group
  /** once a frame; `turn` is the way the bars or the stick are pushed, `t` the clock */
  pose(s: ModeState, dt: number, t: number): void
  /** the first-person view: what would be in front of the eye goes */
  inside(on: boolean): void
  /** somebody is on it; only for what can be left standing with nobody there */
  rider?(on: boolean): void
  /** the person, where the figure is nothing but one: what a fight poses (game/npc) */
  person?: Person
  /** whoever is on it, for a gun in their hand (powers/armout.ts) */
  aboard?: Person
}

/** the rider of a figure: seen when there is one and the eye is not theirs */
export const seat = (o: THREE.Object3D, aboard?: Person) => {
  let on = true, eye = false
  const show = () => { o.visible = on && !eye }
  return { aboard, inside: (v: boolean) => { eye = v; show() }, rider: (v: boolean) => { on = v; show() } }
}

export const TAU = Math.PI * 2
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k

/* ---- a person ------------------------------------------------------------------------------- */

const SKIN = 0xb98463, HAIR = 0x2a1d15, SHIRT = 0x2f5d8c, JEANS = 0x2b3444, SHOE = 0x23211f
export const JACKET = 0x26282c, HELMET = 0xb3261e

export interface PersonLook { top?: number; legs?: number; helmet?: number | null; /** a shell on the head and not over the face, in shirt sleeves */ open?: boolean }
export interface Pose {
  /** how far the hips are off their standing height, m, and how far the back leans forward, rad */
  hips?: number
  lean?: number
  /** each leg and arm: the swing forward from hanging, and the bend at the knee or elbow */
  legL?: [number, number]
  legR?: [number, number]
  armL?: [number, number]
  armR?: [number, number]
  /** arms away from the body */
  out?: number
  /** knees apart */
  astride?: number
  twist?: number
  head?: number
}

export class Person {
  readonly root = new THREE.Group()
  private readonly hips: THREE.Group
  private readonly spine: THREE.Group
  private readonly head: THREE.Group
  private readonly thigh: THREE.Group[] = []
  private readonly shin: THREE.Group[] = []
  private readonly foot: THREE.Group[] = []
  /** the ankles, for what is worn on them: left, right */
  get feet(): readonly THREE.Group[] { return this.foot }
  private readonly arm: THREE.Group[] = []
  private readonly fore: THREE.Group[] = []
  /** the forearms, for what is held: left, right. A hand is `FORE` down one */
  get hands(): readonly THREE.Group[] { return this.fore }
  static readonly HIP = 0.92
  private static readonly THIGH = 0.43
  private static readonly SHIN = 0.45
  private static readonly ARM = 0.28
  static readonly FORE = 0.29

  constructor(look: PersonLook = {}) {
    const top = look.top ?? SHIRT, legs = look.legs ?? JEANS
    this.hips = joint(this.root, [0, Person.HIP, 0], [tube([[0, -0.1, 0, 0.1, 0.08], [0, -0.03, 0, 0.165, 0.115], [0, 0.08, 0, 0.16, 0.11], [0, 0.14, 0, 0.14, 0.1]], { colour: legs })])
    this.spine = joint(this.hips, [0, 0.1, 0], [
      tube([[0, 0, 0, 0.14, 0.1], [0, 0.12, 0, 0.15, 0.1], [0.015, 0.3, 0, 0.172, 0.118], [0.01, 0.39, 0, 0.178, 0.105], [0, 0.45, 0, 0.14, 0.08], [0, 0.485, 0, 0.085, 0.066], [0, 0.505, 0, 0.055, 0.055]], { colour: top, sides: 14 }),
      tube([[0, 0.47, 0, 0.055], [0.01, 0.58, 0, 0.05]], { colour: SKIN }),
    ])
    const helmet = look.helmet ?? null, bare = look.helmet === undefined || !!look.open
    this.head = joint(this.spine, [0.01, 0.55, 0], helmet === null || look.open
      ? [
          ball([0.015, 0.1, 0], 0.098, 0.125, 0.08, SKIN),
          ball([-0.012, 0.135, 0], 0.1, 0.105, 0.088, HAIR),
          ball([0.11, 0.085, 0], 0.018, 0.024, 0.015, SKIN),
          ...[-1, 1].flatMap((z) => [ball([0.098, 0.115, z * 0.033], 0.01, 0.009, 0.013, 0x15110f), ball([0.012, 0.09, z * 0.082], 0.02, 0.03, 0.01, SKIN)]),
          ball([0.1, 0.035, 0], 0.01, 0.006, 0.024, 0x8a5446),
          ...(helmet === null ? [] : [ball([-0.01, 0.175, 0], 0.13, 0.085, 0.105, helmet), limb([0.02, 0.15, -0.09], [0.02, -0.01, 0], 0.006, 0.006, 0x15110f, 5), limb([0.02, 0.15, 0.09], [0.02, -0.01, 0], 0.006, 0.006, 0x15110f, 5)]),
        ]
      : [ball([0.005, 0.105, 0], 0.142, 0.145, 0.125, helmet), tube([[0.085, 0.1, 0, 0.1, 0.055], [0.15, 0.1, 0, 0.06, 0.035]], { colour: 0x0b0d10 }), ball([0.06, 0.02, 0], 0.09, 0.06, 0.09, helmet)])
    for (const z of [-1, 1]) {
      const t = joint(this.hips, [0, -0.02, z * 0.09], [limb([0, 0.03, 0], [0, -0.43, 0], 0.082, 0.055, legs)])
      const k = joint(t, [0, -0.43, 0], [limb([0, 0.03, 0], [0, -0.41, 0], 0.056, 0.038, legs)])
      const f = joint(k, [0, -0.41, 0], [tube([[-0.07, -0.02, 0, 0.028, 0.03], [-0.04, -0.02, 0, 0.042, 0.042], [0.06, -0.03, 0, 0.046, 0.032], [0.15, -0.038, 0, 0.04, 0.022], [0.19, -0.042, 0, 0.018, 0.012]], { colour: SHOE })])
      this.thigh.push(t); this.shin.push(k); this.foot.push(f)
      const a = joint(this.spine, [0, 0.4, z * 0.182], [ball([0, 0, 0], 0.06, 0.062, 0.056, top), tube([[0, 0.02, 0, 0.05], [0, -0.1, 0, 0.052], [0, -0.2, 0, 0.049], [0, bare ? -0.2 : -0.29, 0, 0.044]], { colour: top }), limb([0, -0.15, 0], [0, -0.3, 0], 0.042, 0.037, bare ? SKIN : top)])
      const e = joint(a, [0, -0.28, 0], [limb([0, 0.02, 0], [0, -0.24, 0], 0.04, 0.03, bare ? SKIN : top), ball([0.005, -0.29, 0], 0.035, 0.055, 0.025, bare ? SKIN : 0x1a1a1c)])
      this.arm.push(a); this.fore.push(e)
    }
  }

  set(p: Pose): void {
    const lean = p.lean ?? 0
    this.hips.position.y = Person.HIP + (p.hips ?? 0)
    this.hips.rotation.y = -(p.twist ?? 0)
    this.spine.rotation.set(0, (p.twist ?? 0) * 1.6, -lean)
    this.head.rotation.z = lean * 0.75 + (p.head ?? 0)
    const legs = [p.legL ?? [0, 0], p.legR ?? [0, 0]], arms = [p.armL ?? [0, 0], p.armR ?? [0, 0]]
    for (let i = 0; i < 2; i++) {
      const z = i ? 1 : -1
      this.thigh[i].rotation.set(-z * (p.astride ?? 0.02), 0, legs[i][0], 'ZXY')
      this.shin[i].rotation.z = -legs[i][1]
      this.foot[i].rotation.z = clamp(legs[i][1] - legs[i][0], -0.5, 0.6)
      this.arm[i].rotation.set(-z * (p.out ?? 0.08), 0, arms[i][0] + lean, 'ZXY')
      this.fore[i].rotation.z = arms[i][1]
    }
  }

  /** what the back carries goes here: it leans and turns with it */
  get back(): THREE.Group { return this.spine }

  /** each leg out to its own side, over a pose already set */
  splay(left: number, right: number): void {
    this.thigh[0].rotation.x = left
    this.thigh[1].rotation.x = -right
  }

  /**
   * A pose whose feet and hands are ON something: pedals, a footboard, the bars. The places are in the
   * figure's own frame, x forward and y up from the ground under the hips; the joints follow.
   */
  hold(p: Pose, on: { footL?: [number, number]; footR?: [number, number]; hands?: [number, number]; handL?: [number, number]; handR?: [number, number] }): void {
    const hip = Person.HIP + (p.hips ?? 0) - 0.02, lean = p.lean ?? 0
    const foot = (at?: [number, number]) => (at ? two(at[0], at[1] + 0.05 - hip, Person.THIGH, Person.SHIN, 1) : undefined)
    const sx = Math.sin(lean) * 0.4, sy = hip + 0.12 + Math.cos(lean) * 0.4
    const hand = (at?: [number, number]) => (at ? two(at[0] - sx, at[1] - sy, Person.ARM, Person.FORE, -1) : undefined)
    this.set({ ...p, legL: foot(on.footL) ?? p.legL, legR: foot(on.footR) ?? p.legR, armL: hand(on.handL ?? on.hands) ?? p.armL, armR: hand(on.handR ?? on.hands) ?? p.armR })
  }

  /** An arm straight out along a way in the world, thumb up, by `k` from the pose it is in: over a pose already set. */
  point(side: 0 | 1, way: THREE.Vector3, k: number): void {
    this.spine.updateWorldMatrix(true, false)
    this.spine.getWorldQuaternion(SPINE)
    const y = way.clone().negate(), x = new THREE.Vector3(0, 1, 0).applyQuaternion(SPINE)
    x.addScaledVector(way, -x.dot(way))
    if (x.lengthSq() < 1e-4) x.set(1, 0, 0).addScaledVector(way, -way.x)
    x.normalize()
    AIMED.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y))).premultiply(SPINE.invert())
    this.arm[side].quaternion.slerp(AIMED, k)
    this.fore[side].quaternion.slerp(STRAIGHT, k)
  }

  /** walking and running: `phase` 0…1 through a stride, `run` 0…1 */
  walk(phase: number, amount: number, run: number, t: number): void {
    const a = phase * TAU, swing = lerp(0.42, 0.85, run) * amount
    // the knee folds as the leg comes through and is straight as the heel lands
    const leg = (p: number): [number, number] => {
      const s = Math.sin(p), lift = Math.max(0, Math.cos(p))
      return [s * swing + 0.1 * run * amount, (0.08 + lift * lerp(0.75, 1.55, run) + Math.max(0, -s) * 0.25 * run) * amount]
    }
    const breathe = Math.sin(t * 1.6) * 0.012 * (1 - amount)
    const arm = (p: number): [number, number] => [Math.sin(p) * swing * 0.8 + breathe, lerp(0.18, 1.35, run) * amount + 0.12]
    this.set({
      legL: leg(a), legR: leg(a + Math.PI), armL: arm(a + Math.PI), armR: arm(a),
      lean: (0.03 + run * 0.16) * amount, twist: Math.sin(a) * 0.08 * amount,
      hips: (Math.abs(Math.sin(a)) * lerp(-0.035, -0.02, run) + Math.abs(Math.cos(a)) * run * 0.05) * amount + breathe * 0.3,
    })
  }

  air(vy: number): void {
    const k = clamp(vy / 4, -1, 1)
    this.set({ legL: [0.7 - k * 0.2, 1.0], legR: [-0.1 + k * 0.2, 0.8], armL: [0.5, 0.7], armR: [-0.2, 0.7], out: 0.5, lean: 0.12 })
  }

  /** treading water */
  swim(t: number, speed: number): void {
    const a = t * (3 + speed)
    this.set({ legL: [0.3 + Math.sin(a) * 0.4, 0.6], legR: [0.3 - Math.sin(a) * 0.4, 0.6], armL: [1.3 + Math.sin(a) * 0.4, 0.5], armR: [1.3 - Math.sin(a) * 0.4, 0.5], out: 0.7, lean: 0.25 })
  }
}

const SPINE = new THREE.Quaternion(), AIMED = new THREE.Quaternion(), STRAIGHT = new THREE.Quaternion()

/** two bones hung at the origin, reaching for x, y: the swing of the first and the bend between them. `knee` 1 bends forward, -1 back */
function two(x: number, y: number, a: number, b: number, knee: 1 | -1): [number, number] {
  const d = clamp(Math.hypot(x, y), Math.abs(a - b) + 0.02, a + b - 0.005)
  const bend = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1))
  const off = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1))
  return [Math.atan2(x, -y) + knee * off, bend]
}
