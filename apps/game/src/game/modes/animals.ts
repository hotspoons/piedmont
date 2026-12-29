// Four legs, and feathers: horse, deer, fox, bird, and a person with wings.
//
// THE FOUR-LEGGED ARE ONE ANIMAL with different measurements (`Beast`), and one set of gaits: a walk
// puts the feet down one at a time, a trot in diagonal pairs, a gallop hind pair then fore pair with
// the back bending between them. The state's `phase` is one round of the legs (motion.ts, `stride`).
import * as THREE from 'three'
import { clamp, type ModeState, type Mouthing } from './motion'
import { JACKET, Person, TAU, lerp, seat, type Figure } from './person'
import { ball, joint, limb, tube, wing } from './shapes'

/** an animal's measurements, m, as it stands */
interface Beast {
  /** height of the back at the shoulder, and from the shoulder joint to the hip joint */
  tall: number
  long: number
  /** how wide and how deep the chest is, half each */
  wide: number
  deep: number
  /** thickness of a leg at the knee */
  leg: number
  /** the neck: its length, its rise from level when standing, how thick at the chest and at the head */
  neck: [len: number, rise: number, from: number, to: number]
  /** the head: its length, its half-width, and how pointed the muzzle is, 0 blunt … 1 sharp */
  head: [len: number, half: number, point: number]
  ears: [len: number, half: number]
  coat: number
  belly: number
  /** the lower legs, the hooves or paws, the muzzle */
  socks: number
  hoof: number
  nose: number
  tail: 'hair' | 'scut' | 'brush'
  tailColour: number
  tip?: number
  mane?: number
  antlers?: boolean
  /** how far the head goes up and down with the walk, rad */
  nod: number
}

/** each foot's place in the round: fore left, fore right, hind left, hind right */
const WALK = [0.25, 0.75, 0, 0.5], TROT = [0, 0.5, 0.5, 0], GALLOP = [0.52, 0.64, 0, 0.12]

/** the legs, the back and the head of any of them */
class Quadruped {
  readonly root = new THREE.Group()
  /** what a rider sits on: it moves with the back */
  readonly trunk: THREE.Group
  private readonly b: Beast
  private readonly rump: THREE.Group
  private readonly neck: THREE.Group
  private readonly head: THREE.Group
  private readonly tail: THREE.Group
  private readonly upper: THREE.Group[] = []
  private readonly lower: THREE.Group[] = []
  private readonly toe: THREE.Group[] = []
  private go = 0
  private fast = 0

  constructor(b: Beast) {
    this.b = b
    const H = b.tall, fore = b.long * 0.5, hind = -b.long * 0.5, mid = H - b.deep, c = b.coat
    // hung at the middle of the back, so that it pitches about there
    this.trunk = joint(this.root, [0, mid, 0], [
      tube([
        [hind - 0.16 * H, 0.1 * b.deep, 0, b.wide * 0.35, b.deep * 0.35], [hind - 0.1 * H, 0.14 * b.deep, 0, b.wide * 0.8, b.deep * 0.68], [hind, 0.1 * b.deep, 0, b.wide * 0.98, b.deep * 0.84],
        [-0.02 * H, 0, 0, b.wide * 0.98, b.deep * 0.8], [fore * 0.55, -0.08 * b.deep, 0, b.wide, b.deep * 0.94], [fore, -0.02 * b.deep, 0, b.wide * 0.88, b.deep * 0.96], [fore + 0.09 * H, 0.0, 0, b.wide * 0.6, b.deep * 0.62], [fore + 0.13 * H, 0.02, 0, b.wide * 0.28, b.deep * 0.3],
      ], { colour: c, belly: b.belly, sides: 16 }),
    ])
    this.rump = joint(this.trunk, [hind - 0.12 * H, b.deep * 0.55, 0])
    const [nl, , nf, nt] = b.neck, [hl, hw, pt] = b.head
    this.neck = joint(this.trunk, [fore + 0.03 * H, b.deep * 0.28, 0], [
      tube([[-0.06 * H, -0.02 * H, 0, b.wide * 0.6, nf], [nl * 0.3, 0.01 * H, 0, b.wide * 0.46, lerp(nf, nt, 0.4)], [nl * 0.75, 0.01 * H, 0, nt * 0.62, lerp(nf, nt, 0.85)], [nl, 0, 0, nt * 0.58, nt]], { colour: c, belly: b.belly, sides: 14 }),
      ...(b.mane === undefined ? [] : [tube([[-0.02 * H, nf * 0.85, 0.02, 0.022, 0.05], [nl * 0.4, lerp(nf, nt, 0.45) * 0.98 + 0.01, 0.025, 0.026, 0.065], [nl * 0.85, nt * 0.95, 0.02, 0.022, 0.055], [nl * 1.03, nt * 0.85, 0, 0.018, 0.035]], { colour: b.mane, sides: 8 })]),
    ])
    const [el, ew] = b.ears
    this.head = joint(this.neck, [nl, nt * 0.12, 0], [
      tube([[-hl * 0.22, 0.02 * H * (1 - pt), 0, hw * 0.6, nt * 0.62], [0, 0, 0, hw, nt * 0.92], [hl * 0.3, -hl * 0.05, 0, hw * 0.92, nt * 0.82], [hl * 0.6, -hl * 0.1, 0, hw * lerp(0.62, 0.36, pt), nt * lerp(0.56, 0.36, pt)], [hl * 0.88, -hl * 0.14, 0, hw * lerp(0.56, 0.22, pt), nt * lerp(0.48, 0.24, pt)]], { colour: c, belly: b.belly, sides: 14 }),
      tube([[hl * 0.84, -hl * 0.135, 0, hw * lerp(0.57, 0.23, pt), nt * lerp(0.49, 0.25, pt)], [hl * 0.97, -hl * 0.15, 0, hw * lerp(0.48, 0.15, pt), nt * lerp(0.4, 0.16, pt)], [hl, -hl * 0.15, 0, hw * 0.12, nt * 0.1]], { colour: b.nose, sides: 12 }),
      ...[-1, 1].flatMap((z) => [
        ball([hl * 0.24, nt * 0.28, z * hw * 0.82], hw * 0.2, hw * 0.2, hw * 0.12, 0x0c0a09),
        tube([[-hl * 0.12, nt * 0.62, z * hw * 0.62, ew * 0.7, ew * 0.4], [-hl * 0.14, nt * 0.62 + el * 0.45, z * (hw * 0.62 + el * 0.16), ew, ew * 0.42], [-hl * 0.15, nt * 0.62 + el, z * (hw * 0.62 + el * 0.26), ew * 0.15, ew * 0.12]], { colour: c, sides: 8, up: [1, 0, 0] }),
      ]),
      ...(b.antlers ? antlers(hl, hw, nt) : []),
    ])
    for (const [i, x] of [fore, fore, hind, hind].entries()) {
      const z = (i % 2 ? 1 : -1) * b.wide * 0.6, back = i > 1, r = b.leg
      const top = back ? 0.05 * b.deep : -0.25 * b.deep, hip = mid + top, knee = H * (back ? 0.36 : 0.34), up = hip - knee
      // a hind leg goes forward to the stifle and back to the hock; a foreleg is nearly straight
      const u = joint(this.trunk, [x, top, z], [back
        ? tube([[-0.02 * H, 0.06 * H, 0, b.wide * 0.3, 0.1 * H], [0.03 * H, -up * 0.3, 0, r * 2.1, 0.085 * H], [0.02 * H, -up * 0.62, 0, r * 1.5, r * 2.1], [-0.045 * H, -up, 0, r * 1.05, r * 1.2]], { colour: c, up: [1, 0, 0] })
        : tube([[-0.01 * H, 0.1 * H, 0, b.wide * 0.22, 0.075 * H], [0, -up * 0.25, 0, r * 1.7, r * 2.6], [0, -up * 0.6, 0, r * 1.25, r * 1.5], [0, -up, 0, r * 1.12, r * 1.15]], { colour: c, up: [1, 0, 0] })])
      const l = joint(u, [back ? -0.045 * H : 0, -up, 0], [tube([[0, 0.02 * H, 0, r * 0.95, r * 1.1], [back ? 0.004 * H : 0, -knee * 0.45, 0, r * 0.62, r * 0.75], [back ? 0.01 * H : 0, -knee * 0.78, 0, r * 0.75, r * 0.85]], { colour: b.socks, up: [1, 0, 0] })])
      const t = joint(l, [back ? 0.01 * H : 0, -knee * 0.78, 0], [tube([[0, 0, 0, r * 0.72, r * 0.8], [0.018 * H, -knee * 0.15, 0, r * 0.95, r * 1.1], [0.026 * H, -knee * 0.22, 0, r * 1.05, r * 1.35]], { colour: b.hoof, up: [1, 0, 0] })])
      this.upper.push(u); this.lower.push(l); this.toe.push(t)
    }
    const T = H * 0.5
    this.tail = joint(this.rump, [0, 0, 0], b.tail === 'hair'
      ? [tube([[0.02, 0, 0, 0.035, 0.035], [-0.06, -0.06, 0, 0.05, 0.05], [-0.1, -T * 0.5, 0, 0.06, 0.055], [-0.1, -T * 0.95, 0, 0.045, 0.04], [-0.08, -T * 1.15, 0, 0.01, 0.01]], { colour: b.tailColour })]
      : b.tail === 'scut'
        ? [tube([[0.02, 0, 0, 0.03, 0.02], [-0.06, -0.03, 0, 0.045, 0.028], [-0.13, -0.12, 0, 0.04, 0.022], [-0.16, -0.19, 0, 0.012, 0.01]], { colour: b.tailColour, belly: b.tip })]
        : [tube([[0.02, 0, 0, H * 0.05], [-H * 0.2, -H * 0.07, 0, H * 0.1], [-H * 0.55, -H * 0.17, 0, H * 0.15], [-H * 0.8, -H * 0.2, 0, H * 0.12]], { colour: b.tailColour }), tube([[-H * 0.78, -H * 0.2, 0, H * 0.122], [-H * 0.95, -H * 0.2, 0, H * 0.08], [-H * 1.08, -H * 0.18, 0, H * 0.01]], { colour: b.tip ?? b.tailColour })])
  }

  /**
   * The muzzle to a height over the feet, over whatever the walk was doing. One rule for all of them: the head hangs
   * steeper the lower it goes, the neck does the rest, and where neck and head together are too short the shoulders
   * come down and the forelegs go apart, as a deer's do.
   */
  private reach({ k, y, yaw, chew }: Mouthing): void {
    const b = this.b, [nl] = b.neck, [hl] = b.head, off = b.neck[3] * 0.12, half = b.long * 0.5 + 0.03 * b.tall
    const low = clamp(1 - y / (b.tall * 0.8), 0, 1), nod = lerp(-0.1, -1.3, low) + chew * 0.07 * low
    // the muzzle hangs a little below the head's own line
    const drop = Math.hypot(1, 0.15) * hl * Math.sin(nod - 0.149), want = y + 0.015 * b.tall, base = this.trunk.position.y
    const least = base + b.deep * 0.28 - nl * Math.sin(1.3) + drop, bow = Math.asin(clamp((least - want) / half, 0, 0.42))
    const from = base + b.deep * 0.28 * Math.cos(bow) - half * Math.sin(bow), up = Math.asin(clamp((want - from - drop - off * Math.cos(nod)) / nl, -0.965, 0.98))
    const mix = (o: THREE.Group, z: number, x: number) => { o.rotation.y = lerp(o.rotation.y, x, k); o.rotation.z = lerp(o.rotation.z, z, k) }
    this.trunk.rotation.z = lerp(this.trunk.rotation.z, -bow, k)
    mix(this.neck, up + bow, -yaw * 0.7)
    mix(this.head, nod - up, -yaw * 0.3)
    if (bow < 0.01) return
    // the hind legs stay upright under it; the fore feet stay on the ground
    const leg = b.tall - b.deep * 1.25, spread = Math.acos(clamp(1 - (half * Math.sin(bow)) / leg, 0.6, 1))
    for (let i = 0; i < 4; i++) this.upper[i].rotation.z += (bow + (i > 1 ? 0 : i ? -spread : spread)) * k
  }

  /** the round of the legs: `s.phase` 0…1, and how hard it goes from the speed against its size */
  pose(s: ModeState, dt: number, t: number): void {
    const b = this.b, H = b.tall, k = Math.min(1, dt * 7)
    // the gait goes with the speed for its size, as it does in all of them (Froude)
    const pace = s.speed / Math.sqrt(9.81 * H * 0.8)
    this.go += (clamp(s.speed / (0.5 * Math.sqrt(H)), 0, 1) - this.go) * k
    const trot = clamp((pace - 0.75) / 0.3, 0, 1), run = clamp((pace - 1.35) / 0.45, 0, 1)
    this.fast += (run - this.fast) * k
    const g = this.fast, a = s.phase * TAU, air = !s.grounded && !s.wet, still = 1 - this.go
    const swing = lerp(lerp(0.36, 0.46, trot), 0.78, g) * this.go, lift = lerp(lerp(0.55, 0.95, trot), 1.35, g) * this.go
    for (let i = 0; i < 4; i++) {
      const back = i > 1
      let off = lerp(WALK[i], TROT[i], trot)
      // the way round that is shorter: a foot must not run a whole turn to change its gait
      off += (((GALLOP[i] - off + 1.5) % 1) - 0.5) * g
      const p = a + off * TAU
      let u = Math.sin(p) * swing + (back ? 0.04 : -0.03) * g, bend = Math.max(0, Math.cos(p)) ** 1.4 * lift
      if (s.wet) { u = Math.sin(t * 5 + i * 1.7) * 0.5; bend = 0.5 + Math.cos(t * 5 + i * 1.7) * 0.4 }
      // off the ground: tucked in front going up, reaching for it coming down
      if (air) { const up = clamp(s.vel.y / 3, -1, 1); u = back ? lerp(-0.1, -0.75, (up + 1) / 2) : lerp(0.75, 0.55, (up + 1) / 2); bend = back ? 0.35 : lerp(0.25, 1.35, (up + 1) / 2) }
      this.upper[i].rotation.z = u
      // a knee folds the foot back under; a hock folds it forward under the belly
      this.lower[i].rotation.z = back ? -bend * 0.55 + Math.min(0, -u) * 0.35 : -bend
      if (back) this.upper[i].rotation.z += bend * 0.42
      this.toe[i].rotation.z = -bend * 0.55 + Math.max(0, -Math.sin(p)) * 0.5 * this.go
    }
    // the back: it rocks at a gallop, bounces at a trot, sways at a walk
    const rock = Math.sin(a + 1.1)
    this.trunk.rotation.z = rock * 0.09 * g + (air ? clamp(s.vel.y * 0.05, -0.2, 0.22) : 0)
    this.trunk.rotation.x = Math.sin(a) * 0.022 * this.go * (1 - g)
    this.trunk.position.y = H - b.deep + (Math.abs(Math.sin(a)) * 0.022 * trot * (1 - g) + (Math.sin(a - 0.4) * 0.5 + 0.2) * 0.075 * g) * H - this.go * swing * 0.02 * H
    const graze = Math.max(0, Math.sin(t * 0.21)) ** 6 * still
    const look = Math.sin(t * 0.37) * Math.sin(t * 0.13) * still
    this.neck.rotation.set(0, look * 0.5 - s.steer * 0.3, lerp(b.neck[1], b.neck[1] * 0.42, g) + Math.sin(a * 2) * b.nod * this.go * (1 - g) - rock * 0.12 * g - graze * 0.55)
    this.head.rotation.set(0, look * 0.4, -this.neck.rotation.z - 0.42 * (1 - b.head[2] * 0.7) + g * 0.18 - graze * 0.25)
    if (s.mouth?.k) this.reach(s.mouth)
    const flow = b.tail === 'hair' ? -0.9 : b.tail === 'brush' ? 0.32 : 0
    this.tail.rotation.set(0, Math.sin(t * 1.7) * 0.14 * still + Math.sin(a) * 0.16 * this.go, flow * g + (b.tail === 'scut' ? -1.7 * g : 0) + Math.sin(a * 2) * 0.05 * this.go)
  }
}

/** eight points, the spread of a grown whitetail */
function antlers(hl: number, hw: number, nt: number): THREE.BufferGeometry[] {
  const bone = 0xb79f7d, y0 = nt * 0.7
  return [-1, 1].flatMap((z) => {
    const p: [number, number, number][] = [[-hl * 0.02, y0, z * hw * 0.4], [-0.07, y0 + 0.12, z * 0.13], [0.0, y0 + 0.21, z * 0.23], [0.14, y0 + 0.24, z * 0.24], [0.24, y0 + 0.25, z * 0.17]]
    return [
      ...p.slice(1).map((q, i) => limb(p[i], q, 0.014 - i * 0.002, 0.013 - i * 0.002, bone, 6)),
      limb([-0.02, y0 + 0.05, z * 0.07], [0.05, y0 + 0.13, z * 0.07], 0.008, 0.003, bone, 5),
      ...[1, 2, 3].map((i) => limb(p[i], [p[i][0] + 0.03, p[i][1] + 0.17 - i * 0.025, p[i][2] * 0.97], 0.009, 0.003, bone, 5)),
    ]
  })
}

const DEER: Beast = {
  tall: 1.0, long: 0.78, wide: 0.17, deep: 0.2, leg: 0.028, neck: [0.46, 0.95, 0.15, 0.085], head: [0.3, 0.072, 0.55], ears: [0.15, 0.042],
  coat: 0x6e4c30, belly: 0xc9bba4, socks: 0x5e4129, hoof: 0x231d19, nose: 0x1d1917, tail: 'scut', tailColour: 0x5f4128, tip: 0xf3efe6, antlers: true, nod: 0.1,
}
const FOX: Beast = {
  tall: 0.4, long: 0.36, wide: 0.075, deep: 0.085, leg: 0.014, neck: [0.13, 0.75, 0.075, 0.055], head: [0.19, 0.055, 1], ears: [0.09, 0.032],
  coat: 0x9c4315, belly: 0xe9e1d3, socks: 0x1f1a18, hoof: 0x141110, nose: 0x15110f, tail: 'brush', tailColour: 0x914015, tip: 0xf2ece0, nod: 0.05,
}
const HORSE: Beast = {
  tall: 1.55, long: 1.12, wide: 0.27, deep: 0.33, leg: 0.05, neck: [0.78, 0.85, 0.27, 0.125], head: [0.56, 0.115, 0.12], ears: [0.15, 0.036],
  coat: 0x4c2a17, belly: 0x4a2916, socks: 0x2a1a13, hoof: 0x2b2724, nose: 0x2e2220, tail: 'hair', tailColour: 0x17110e, mane: 0x17110e, nod: 0.09,
}

const beast = (b: Beast) => (): Figure => {
  const q = new Quadruped(b)
  return { root: q.root, pose: (s, dt, t) => q.pose(s, dt, t), inside: (on) => { q.root.visible = !on } }
}

const horse = (): Figure => {
  const q = new Quadruped(HORSE), leather = 0x4a2a17, up = HORSE.deep
  joint(q.trunk, [0, up, 0], [
    tube([[-0.34, 0.0, 0, 0.2, 0.05], [-0.05, -0.03, 0, 0.26, 0.05], [0.24, 0.0, 0, 0.19, 0.05]], { colour: 0x24354f }),
    tube([[-0.27, 0.11, 0, 0.13, 0.035], [-0.2, 0.06, 0, 0.17, 0.04], [0.0, 0.03, 0, 0.14, 0.04], [0.14, 0.07, 0, 0.11, 0.045], [0.2, 0.16, 0, 0.03, 0.03]], { colour: leather }),
    ...[-1, 1].flatMap((z) => [
      tube([[-0.03, 0.02, z * 0.17, 0.1, 0.015], [0.0, -0.18, z * 0.29, 0.12, 0.012], [0.02, -0.38, z * 0.3, 0.08, 0.01]], { colour: leather, up: [0, 0, 1] }),
      limb([0.03, -0.3, z * 0.31], [0.05, -0.66, z * 0.32], 0.008, 0.008, 0x231710), tube([[0.0, -0.68, z * 0.32, 0.045, 0.012], [0.1, -0.68, z * 0.32, 0.045, 0.012]], { colour: 0x9a9ea3 }),
    ]),
  ])
  const p = new Person({ top: 0x3e5d3a, legs: 0x4b4438, helmet: JACKET })
  // the seat of the saddle under him, a leg down either side
  p.root.position.set(-0.05, up - Person.HIP + 0.17, 0)
  q.trunk.add(p.root)
  return {
    root: q.root,
    pose(s, dt, t) {
      q.pose(s, dt, t)
      const hard = clamp((s.speed - 5) / 7, 0, 1), post = Math.sin(s.phase * TAU * 2) * clamp(s.speed / 4, 0, 1)
      // up out of the saddle at a gallop, up and down with a trot
      p.hold({ hips: 0.02 + hard * 0.07 + Math.max(0, post) * 0.05 * (1 - hard), lean: 0.05 + hard * 0.5, astride: 0.42, out: 0.12, head: hard * 0.1 }, {
        footL: [0.14, 0.13], footR: [0.14, 0.13], hands: [0.42 + hard * 0.12, 1.12 - hard * 0.02],
      })
    },
    ...seat(p.root, p),
  }
}

/* ---- feathers -------------------------------------------------------------------------------- */

interface Plumage { span: number; chord: number; top: number; under: number; tips: number; /** put away: how far back along the body and how far down, rad */ away: [back: number, down: number] }
/** a pair of wings that beat, twist and fold: `span` is one of them, from the shoulder */
class Wings {
  private readonly inner: THREE.Group[] = []
  private readonly outer: THREE.Group[] = []
  private fold = 1
  private readonly away: [number, number]
  constructor(parent: THREE.Object3D, at: [number, number, number], o: Plumage) {
    this.away = o.away
    const a = o.span * 0.45, b = o.span * 0.55, c = o.chord, th = c * 0.07
    for (const z of [-1, 1]) {
      const i = joint(parent, [at[0], at[1], at[2] * z], [
        wing([-c * 0.32, 0, 0], z * a * 1.05, c * 0.95, c, th, 0, 0, o.top, o.under), limb([c * 0.1, 0, 0], [c * 0.16, 0, z * a], th * 1.2, th * 0.8, o.top),
        // the row that covers the flight feathers
        wing([-c * 0.12, th * 0.6, 0], z * a, c * 0.5, c * 0.5, th * 0.7, 0, 0, o.top, o.under),
      ])
      const w = joint(i, [0, 0, z * a], [
        wing([-c * 0.32, 0, -z * a * 0.05], z * (b * 0.62 + a * 0.05), c * 1.04, c * 0.72, th * 1.05, c * 0.05, 0, o.top, o.under), limb([c * 0.16, 0, 0], [c * 0.02, 0, z * b * 0.62], th * 0.9, th * 0.4, o.top),
        // the fingers
        ...[0, 1, 2, 3, 4].map((k) => {
          const spread = -0.1 + k * 0.23, len = b * (0.62 - k * 0.055), x = c * (0.02 - k * 0.155), r = c * 0.075
          return tube([[x, 0, z * b * 0.45, r, th * 0.5], [x - Math.sin(spread) * len * 0.5, 0, z * (b * 0.45 + Math.cos(spread) * len * 0.5), r * 1.15, th * 0.35], [x - Math.sin(spread) * len, 0.02 * b, z * (b * 0.45 + Math.cos(spread) * len), r * 0.35, th * 0.2]], { colour: o.tips, belly: o.under, sides: 8 })
        }),
      ])
      this.inner.push(i); this.outer.push(w)
    }
  }
  /** `beat` 0…1 with the downstroke first, how hard, and whether they are put away */
  set(beat: number, work: number, folded: boolean, dt: number, spread = 0): void {
    this.fold += ((folded ? 1 : 0) - this.fold) * Math.min(1, dt * 5)
    const f = this.fold, open = 1 - f, up = Math.cos(beat * TAU), lag = Math.cos(beat * TAU - 0.9)
    for (const [i, z] of [-1, 1].entries()) {
      // back along the body, the hand folded forward over the arm
      this.inner[i].rotation.set(-z * ((0.14 + up * 0.75 * work + spread * 0.2) * open - this.away[1] * f), z * -this.away[0] * f, Math.sin(beat * TAU) * 0.18 * work * open, 'YXZ')
      this.outer[i].rotation.set(-z * (-0.1 + lag * 0.65 * work) * open, z * (0.05 * open - 0.28 * f), Math.sin(beat * TAU) * 0.25 * work * open)
      this.outer[i].scale.setScalar(1 - 0.35 * f)
      this.inner[i].scale.x = 1 - 0.4 * f
    }
  }
}

const bird = (): Figure => {
  const root = new THREE.Group(), brown = 0x5a4030, cream = 0xe8dcc6, rust = 0xa6552b
  // a red-tailed hawk: half a metre from beak to tail
  const body = joint(root, [0, 0.21, 0], [
    tube([[-0.17, 0.02, 0, 0.025, 0.022], [-0.09, 0.0, 0, 0.055, 0.055], [0.02, 0, 0, 0.075, 0.078], [0.1, 0.02, 0, 0.06, 0.06], [0.15, 0.045, 0, 0.042, 0.042]], { colour: brown, belly: cream, sides: 14 }),
  ])
  const head = joint(body, [0.16, 0.06, 0], [
    ball([0.02, 0.012, 0], 0.046, 0.04, 0.036, brown, cream), tube([[0.055, 0.008, 0, 0.014, 0.016], [0.08, 0.0, 0, 0.009, 0.012], [0.09, -0.016, 0, 0.003, 0.004]], { colour: 0x24211f }),
    tube([[0.052, 0.008, 0, 0.016, 0.018], [0.06, 0.007, 0, 0.0145, 0.016]], { colour: 0xd9a92e }), ...[-1, 1].map((z) => ball([0.038, 0.02, z * 0.03], 0.008, 0.008, 0.005, 0x120d08)),
  ])
  const tail = joint(body, [-0.15, 0.02, 0], [-2, -1, 0, 1, 2].map((k) => tube([[0.02, 0, 0, 0.014, 0.005], [-0.1, 0, k * 0.022, 0.022, 0.004], [-0.19, 0, k * 0.036, 0.021, 0.003], [-0.2, 0, k * 0.038, 0.01, 0.002]], { colour: rust, belly: cream, sides: 8 })))
  const legs = [-1, 1].map((z) => joint(body, [-0.02, -0.05, z * 0.035], [
    tube([[0, 0.02, 0, 0.026, 0.032], [0, -0.05, 0, 0.018, 0.022], [0, -0.085, 0, 0.008, 0.01]], { colour: cream }), limb([0, -0.08, 0], [0.005, -0.15, 0], 0.006, 0.005, 0xd2a436, 6),
    ...[-0.35, 0, 0.35].map((a) => limb([0.005, -0.152, 0], [0.005 + Math.cos(a) * 0.045, -0.157, Math.sin(a) * 0.045], 0.005, 0.003, 0xd2a436, 5)), limb([0.005, -0.152, 0], [-0.025, -0.157, 0], 0.005, 0.003, 0xd2a436, 5),
  ]))
  const wings = new Wings(body, [0.05, 0.045, 0.045], { span: 0.6, chord: 0.21, top: brown, under: cream, tips: 0x35271e, away: [1.3, 0.35] })
  let work = 0, fly = 0
  return {
    root,
    pose(s, dt, t) {
      const down = s.grounded
      fly += ((down ? 0 : 1) - fly) * Math.min(1, dt * 6)
      work += ((down ? 0 : 0.12 + s.effort * 0.88) - work) * Math.min(1, dt * 5)
      wings.set(down ? 0 : s.phase, work, down, dt, 1 - s.effort)
      // it stands up on its feet and lies along the air
      const step = s.phase * TAU, go = down ? clamp(s.speed / 0.6, 0, 1) : 0
      body.rotation.z = lerp(0.5, 0.05, fly)
      body.position.y = lerp(0.21, 0.19, fly) + Math.abs(Math.sin(step)) * 0.012 * go
      for (const [i, l] of legs.entries()) l.rotation.z = lerp(-0.5 + Math.sin(step + i * Math.PI) * 0.55 * go, -1.5, fly)
      // the head keeps level, and still between the steps
      head.rotation.set(0, down ? Math.sin(t * 0.7) * Math.sin(t * 2.3) * 0.7 * (1 - go) : s.roll * 0.3, -body.rotation.z - (down ? 0 : s.pitch * 0.5))
      head.position.x = 0.16 + Math.sin(step * 2) * 0.014 * go
      const m = s.mouth
      if (m?.k && down) {
        // it tips over its feet until its beak is there
        let a = 0.5
        const beak = (q: number) => 0.157 + 0.02 * Math.sin(q) + 0.05 * Math.cos(q) + 0.25 * Math.sin(q) + 0.06 * Math.cos(q)
        while (a > -1.2 && beak(a) > m.y + 0.02) a -= 0.02
        body.rotation.z = lerp(body.rotation.z, a + m.chew * 0.05, m.k)
        body.position.y = lerp(body.position.y, 0.157 + 0.02 * Math.sin(a) + 0.05 * Math.cos(a), m.k)
        for (const l of legs) l.rotation.z = lerp(l.rotation.z, -a, m.k)
        head.rotation.y = lerp(head.rotation.y, -m.yaw, m.k)
        head.rotation.z = lerp(head.rotation.z, 0, m.k)
      } else if (m?.k) head.rotation.z -= m.k * 0.5
      tail.rotation.set(down ? 0 : s.roll * 0.4, 0, (down ? -0.25 : -s.pitch * 0.3 - 0.05))
      tail.scale.z = 0.6 + fly * (0.7 + (1 - s.effort) * 0.5)
    },
    inside: (on) => { root.visible = !on },
  }
}

/** a person with an eagle's wings on their back */
const winged = (): Figure => {
  const root = new THREE.Group(), tilt = joint(root, [0, 0.95, 0]), p = new Person({ top: 0x3a3f46, legs: 0x2a2d33 })
  p.root.position.y = -0.95
  tilt.add(p.root)
  // the wings lie along the air whichever way the body hangs from them
  const mount = joint(p.back, [-0.12, 0.34, 0])
  const wings = new Wings(mount, [0, 0, 0.07], { span: 2.7, chord: 0.85, top: 0x6b4c34, under: 0xcdb898, tips: 0x33251b, away: [0.75, 1.15] })
  let fly = 0, work = 0, mid = 0
  return {
    root,
    pose(s, dt, t) {
      const down = s.grounded, k = Math.min(1, dt * 4.5)
      fly += ((down ? 0 : clamp((s.speed - 2) / 7, 0.25, 1)) - fly) * k
      work += ((down ? 0 : 0.1 + s.effort * 0.9) - work) * k
      mid += ((down ? Math.min(1, s.speed / 1.2) : 0) - mid) * Math.min(1, dt * 10)
      if (down && !s.wet) p.walk(s.phase, mid, clamp((s.effort - 0.35) / 0.65, 0, 1), t)
      else {
        const b = Math.sin(s.phase * TAU) * work
        p.set({ legL: [-0.05 + b * 0.05, 0.12 + (1 - fly) * 0.5], legR: [-0.12 - b * 0.05, 0.2 + (1 - fly) * 0.5], armL: [-0.15, 0.25], armR: [-0.15, 0.25], out: 0.22, lean: -0.08, head: 0.75 * fly })
      }
      // along the air at speed, upright as it lands
      tilt.rotation.z = -1.25 * fly
      mount.rotation.z = 1.25 * fly
      wings.set(s.phase, work, down, dt, 1 - s.effort)
    },
    inside: (on) => { root.visible = !on },
  }
}

export const ANIMALS: Record<string, () => Figure> = { horse, deer: beast(DEER), fox: beast(FOX), bird, winged }
