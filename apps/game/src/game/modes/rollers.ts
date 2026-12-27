// What a person rolls on: bicycle, tricycle, ATV, kick scooter, skateboard, skates.
//
// Like figures.ts: numbers in, joints out, x forward and the origin on the ground. The rider's feet
// and hands are put on the pedals and the bars by `Person.hold`, so a frame can change size and the
// rider still fits it.
import * as THREE from 'three'
import { clamp } from './motion'
import { HELMET, JACKET, Person, TAU, lerp, seat, type Figure } from './person'
import { ball, block, joint, limb, tube, wheel } from './shapes'

const steel = 0x8d9298, black = 0x1a1b1d

/** rider on a saddle at `at`: their root, so that the hips are on it */
export function sat(root: THREE.Object3D, at: [number, number], look: ConstructorParameters<typeof Person>[0]): Person {
  const p = new Person(look)
  p.root.position.set(at[0], at[1] - Person.HIP + 0.08, 0)
  root.add(p.root)
  return p
}
/** a place on the machine as the rider's own frame has it */
export const from = (p: Person, x: number, y: number): [number, number] => [x - p.root.position.x, y - p.root.position.y]

/** front fork and bars about a raked head stock: the group turns with the bars */
function fork(root: THREE.Object3D, stock: [number, number], hub: [number, number], bars: [number, number, number], colour: number): THREE.Group {
  const dx = stock[0] - hub[0], dy = stock[1] - hub[1], tilt = Math.atan2(-dx, dy)
  const rake = joint(root, [stock[0], stock[1], 0])
  rake.rotation.z = tilt
  // bars in the raked frame
  const bx = bars[0] - stock[0], by = bars[1] - stock[1], c = Math.cos(tilt), s = Math.sin(tilt)
  const x = bx * c + by * s, y = -bx * s + by * c, w = bars[2], len = Math.hypot(dx, dy)
  return joint(rake, [0, 0, 0], [
    limb([0, 0.03, 0.055], [0, -len, 0.055], 0.014, 0.011, colour), limb([0, 0.03, -0.055], [0, -len, -0.055], 0.014, 0.011, colour), limb([0, 0.02, -0.06], [0, 0.02, 0.06], 0.016, 0.016, colour),
    limb([0, -0.05, 0], [0, y - 0.01, 0], 0.017, 0.014, steel), limb([0, y, 0], [x, y, 0], 0.014, 0.014, steel),
    limb([x, y, -w], [x, y, w], 0.012, 0.012, steel), limb([x, y, w], [x - 0.02, y, w + 0.11], 0.017, 0.017, black), limb([x, y, -w], [x - 0.02, y, -w - 0.11], 0.017, 0.017, black),
  ])
}

interface CycleSpec { colour: number; three: boolean; saddle: [number, number]; bars: [number, number, number]; stock: [number, number]; base: [number, number]; r: number; lean: number }
/** a pedal cycle on two wheels or three */
function cycle(o: CycleSpec): Figure {
  const root = new THREE.Group(), [back, front] = o.base, R = o.r, crank = 0.165, bb: [number, number] = [-0.02, 0.29], c = o.colour
  const [sx, sy] = o.saddle, [hx, hy] = o.stock
  // the seat tube leans back from the cranks to under the saddle
  joint(root, [0, 0, 0], [
    limb([bb[0], bb[1], 0], [hx - 0.03, hy - 0.12, 0], 0.021, 0.021, c), limb([bb[0], bb[1], 0], [sx, sy - 0.16, 0], 0.018, 0.018, c),
    limb([sx + 0.02, sy - 0.26, 0], [hx - 0.01, hy - 0.02, 0], 0.017, 0.017, c), limb([hx + 0.015, hy - 0.15, 0], [hx - 0.01, hy + 0.03, 0], 0.022, 0.022, c),
    limb([sx, sy - 0.18, 0], [sx - 0.02, sy - 0.03, 0], 0.013, 0.013, steel),
    tube([[sx - 0.16, sy, 0, 0.075, 0.025], [sx - 0.06, sy, 0, 0.07, 0.028], [sx + 0.05, sy, 0, 0.03, 0.022], [sx + 0.13, sy - 0.01, 0, 0.018, 0.015]], { colour: black }),
    ...(o.three
      ? [
          limb([bb[0], bb[1], 0], [back, R, 0], 0.02, 0.02, c), limb([back, R, -0.3], [back, R, 0.3], 0.016, 0.016, steel), limb([sx, sy - 0.2, 0], [back, R + 0.05, 0], 0.014, 0.014, c),
          // the basket: a floor, four sides
          block(0.42, 0.012, 0.44, [back - 0.02, R + 0.24, 0], 0x6b4d2e), ...[-1, 1].flatMap((z) => [block(0.42, 0.2, 0.012, [back - 0.02, R + 0.34, z * 0.22], 0x8a6a42), block(0.012, 0.2, 0.44, [back - 0.02 + z * 0.21, R + 0.34, 0], 0x8a6a42), limb([back, R, z * 0.12], [back, R + 0.24, z * 0.12], 0.012, 0.012, c)]),
        ]
      : [-1, 1].flatMap((z) => [limb([bb[0], bb[1], z * 0.045], [back, R, z * 0.062], 0.011, 0.009, c), limb([sx + 0.02, sy - 0.26, z * 0.02], [back, R, z * 0.062], 0.009, 0.008, c)])),
    // the lamp behind
    block(0.02, 0.04, 0.05, [o.three ? back - 0.25 : sx - 0.12, o.three ? R + 0.3 : sy - 0.12, 0], 0x8f120d),
  ])
  const w = { spokes: 14, rim: 0xb8bcc0, hub: 0.022 }
  const rear = o.three ? [-1, 1].map((z) => joint(root, [back, R, z * 0.32], [wheel(R, 0.04, w)])) : [joint(root, [back, R, 0], [wheel(R, 0.035, w)])]
  const bars = fork(root, o.stock, [front, R], o.bars, c), stem = Math.hypot(hx - front, hy - R)
  bars.add(joint(bars, [0.05, -0.06, 0], [ball([0, 0, 0], 0.03, 0.035, 0.035, 0xe6eaec)]))
  const steer = joint(bars, [0, -stem, 0], [wheel(R, 0.035, w)])
  const cranks = joint(root, [bb[0], bb[1], 0], [
    tube([[0, 0, 0.034, 0.095], [0, 0, 0.042, 0.095]], { colour: steel, sides: 20 }), limb([0, 0, -0.06], [0, 0, 0.06], 0.02, 0.02, steel),
    limb([0, 0, 0.055], [crank, 0, 0.06], 0.012, 0.01, steel), limb([0, 0, -0.055], [-crank, 0, -0.06], 0.012, 0.01, steel),
  ])
  const pedals = [1, -1].map((z) => joint(cranks, [z * crank, 0, z * 0.115], [block(0.09, 0.02, 0.09, [0, 0, 0], black)]))
  const p = sat(root, o.saddle, { top: o.three ? 0x5a7a4a : 0xc4502a, legs: 0x23272d, helmet: o.three ? null : 0xe9e6dc, open: true })
  let turn = 0, down = 0, was = 0
  return {
    root,
    pose(s, dt) {
      const go = s.phase - was
      was = s.phase
      // it freewheels: the feet go round only while they are pushing
      if (s.effort > 0 && go > 0) turn += go / (R * 2.5)
      for (const r of rear) r.rotation.z = -s.phase / R
      steer.rotation.z = -s.phase / R
      bars.rotation.y = -s.steer * 0.9
      cranks.rotation.z = -turn
      for (const pd of pedals) pd.rotation.z = turn
      down += ((!o.three && Math.abs(s.speed) < 0.6 ? 1 : 0) - down) * Math.min(1, dt * 7)
      const at = (a: number): [number, number] => from(p, bb[0] + Math.cos(a) * crank, bb[1] + Math.sin(a) * crank + 0.03)
      const left = at(-turn + Math.PI), ground = from(p, 0.05, 0.02)
      const hard = clamp(s.speed / 11, 0, 1)
      p.hold({ lean: o.lean + hard * 0.15, astride: 0.06 + down * 0.12, out: 0.2, twist: Math.sin(turn) * 0.03, head: 0.1 }, {
        footL: [lerp(left[0], ground[0], down), lerp(left[1], ground[1], down)], footR: at(-turn),
        handL: from(p, o.bars[0] + s.steer * o.bars[2] * 0.7, o.bars[1]), handR: from(p, o.bars[0] - s.steer * o.bars[2] * 0.7, o.bars[1]),
      })
    },
    ...seat(p.root, p),
  }
}
const bicycle = () => cycle({ colour: 0x1f5e73, three: false, saddle: [-0.2, 0.93], bars: [0.42, 1.0, 0.18], stock: [0.36, 0.84], base: [-0.45, 0.58], r: 0.34, lean: 0.62 })
const tricycle = () => cycle({ colour: 0x8c2f39, three: true, saddle: [-0.24, 0.84], bars: [0.24, 1.08, 0.24], stock: [0.4, 0.78], base: [-0.56, 0.6], r: 0.3, lean: 0.12 })

const atv = (): Figure => {
  const root = new THREE.Group(), R = 0.29, green = 0x3f5a34, dark = 0x202224
  joint(root, [0, 0, 0], [
    block(1.1, 0.12, 0.3, [0, 0.38, 0], dark), block(0.42, 0.26, 0.34, [0, 0.5, 0], 0x4a4e53),
    // the tank, the seat, the wings over the wheels and the racks
    tube([[-0.05, 0.75, 0, 0.13, 0.08], [0.15, 0.8, 0, 0.2, 0.12], [0.42, 0.78, 0, 0.22, 0.13], [0.72, 0.68, 0, 0.2, 0.09], [0.82, 0.62, 0, 0.12, 0.05]], { colour: green }),
    tube([[-0.68, 0.74, 0, 0.12, 0.05], [-0.4, 0.76, 0, 0.16, 0.08], [-0.05, 0.75, 0, 0.12, 0.07]], { colour: dark }),
    ...[-1, 1].flatMap((z) => [
      tube([[0.2, 0.52, z * 0.36, 0.14, 0.03], [0.38, 0.68, z * 0.4, 0.17, 0.035], [0.62, 0.7, z * 0.4, 0.17, 0.035], [0.88, 0.56, z * 0.38, 0.13, 0.03]], { colour: green }),
      tube([[-0.25, 0.54, z * 0.36, 0.13, 0.03], [-0.42, 0.7, z * 0.4, 0.18, 0.035], [-0.68, 0.71, z * 0.4, 0.18, 0.035], [-0.92, 0.58, z * 0.38, 0.13, 0.03]], { colour: green }),
      limb([0.35, 0.36, z * 0.12], [0.6, R, z * 0.4], 0.025, 0.025, dark), limb([-0.35, 0.36, z * 0.12], [-0.6, R, z * 0.4], 0.03, 0.03, dark),
      block(0.36, 0.03, 0.12, [0, 0.32, z * 0.28], dark),
      ball([0.86, 0.63, z * 0.17], 0.04, 0.05, 0.06, 0xe8ecee), block(0.02, 0.05, 0.1, [-0.94, 0.66, z * 0.2], 0x8f120d),
    ]),
    ...[-0.18, 0, 0.18].flatMap((z) => [limb([-0.45, 0.83, z], [-0.95, 0.83, z], 0.011, 0.011, dark), limb([0.6, 0.79, z], [0.92, 0.77, z], 0.011, 0.011, dark)]),
    limb([-0.45, 0.83, -0.28], [-0.45, 0.83, 0.28], 0.012, 0.012, dark), limb([-0.95, 0.83, -0.28], [-0.95, 0.83, 0.28], 0.012, 0.012, dark), limb([0.92, 0.77, -0.26], [0.92, 0.77, 0.26], 0.012, 0.012, dark),
  ])
  const back = [-1, 1].map((z) => joint(root, [-0.6, R, z * 0.46], [wheel(R, 0.24, { hub: 0.09, rim: 0x3a3d40 })]))
  const front = [-1, 1].map((z) => { const k = joint(root, [0.6, R, z * 0.46]); return { k, w: joint(k, [0, 0, 0], [wheel(R, 0.2, { hub: 0.09, rim: 0x3a3d40 })]) } })
  const bars = joint(root, [0.32, 0.86, 0], [limb([0, 0, 0], [-0.06, 0.16, 0], 0.025, 0.02, dark), limb([-0.06, 0.16, -0.26], [-0.06, 0.16, 0.26], 0.014, 0.014, steel), ...[-1, 1].map((z) => limb([-0.06, 0.16, z * 0.26], [-0.1, 0.16, z * 0.39], 0.02, 0.02, dark))])
  const p = sat(root, [-0.3, 0.8], { top: JACKET, legs: 0x39413a, helmet: HELMET })
  return {
    root,
    pose(s) {
      for (const w of back) w.rotation.z = -s.phase / R
      for (const { k, w } of front) { k.rotation.y = -s.steer; w.rotation.z = -s.phase / R }
      bars.rotation.y = -s.steer * 0.9
      p.hold({ lean: 0.24 + clamp(s.speed / 40, 0, 0.3), astride: 0.36, out: 0.4 }, {
        footL: from(p, 0.02, 0.35), footR: from(p, 0.02, 0.35), handL: from(p, 0.25 + s.steer * 0.3, 1.02), handR: from(p, 0.25 - s.steer * 0.3, 1.02),
      })
    },
    ...seat(p.root, p),
  }
}

/** one push of a foot: 0…1 round, and where the foot is, forward and up, with the ground at 0 */
function push(k: number): { x: number; y: number } {
  // down in front, back along the ground, up and forward again
  if (k < 0.45) return { x: lerp(0.22, -0.42, k / 0.45), y: 0 }
  const u = (k - 0.45) / 0.55
  return { x: lerp(-0.42, 0.22, u), y: Math.sin(u * Math.PI) * 0.2 }
}

const scooter = (): Figure => {
  const root = new THREE.Group(), R = 0.1
  joint(root, [0, 0, 0], [
    block(0.56, 0.025, 0.13, [-0.02, 0.115, 0], 0x2b2e31), block(0.5, 0.004, 0.11, [-0.02, 0.13, 0], 0x55595d),
    limb([0.25, 0.115, 0], [0.4, 0.2, 0], 0.022, 0.022, steel), limb([-0.28, 0.115, 0.03], [-0.42, R, 0.03], 0.012, 0.012, steel), limb([-0.28, 0.115, -0.03], [-0.42, R, -0.03], 0.012, 0.012, steel),
    tube([[-0.5, 0.2, 0, 0.03, 0.006], [-0.42, 0.225, 0, 0.032, 0.006], [-0.32, 0.2, 0, 0.03, 0.006]], { colour: black }), block(0.012, 0.025, 0.03, [-0.51, 0.19, 0], 0x8f120d),
  ])
  const back = joint(root, [-0.42, R, 0], [wheel(R, 0.03, { rim: 0xd8dbdd, hub: 0.02 })])
  const bars = joint(root, [0.4, 0.2, 0], [
    limb([0, -0.02, 0], [-0.06, 0.82, 0], 0.018, 0.014, steel), limb([-0.06, 0.82, -0.17], [-0.06, 0.82, 0.17], 0.012, 0.012, steel), ...[-1, 1].map((z) => limb([-0.06, 0.82, z * 0.17], [-0.07, 0.82, z * 0.27], 0.017, 0.017, 0x1f7a5c)),
    limb([0, 0, 0.03], [0.03, -0.1, 0.03], 0.01, 0.01, steel), limb([0, 0, -0.03], [0.03, -0.1, -0.03], 0.01, 0.01, steel), ball([0.0, 0.72, 0], 0.02, 0.025, 0.025, 0xe6eaec),
  ])
  const front = joint(bars, [0.03, -0.1, 0], [wheel(R, 0.03, { rim: 0xd8dbdd, hub: 0.02 })])
  const p = new Person({ top: 0x7a4b9c, legs: 0x2b3444, helmet: 0x1d6fa5, open: true })
  p.root.position.set(-0.06, 0.13, 0)
  root.add(p.root)
  let kick = 0, on = 0
  return {
    root,
    pose(s, dt) {
      back.rotation.z = front.rotation.z = -s.phase / R
      bars.rotation.y = -s.steer * 0.9
      const pushing = s.effort > 0 && s.speed < 7 && s.grounded
      on += ((pushing ? 1 : 0) - on) * Math.min(1, dt * 8)
      if (on > 0.05) kick = (kick + dt * 1.25) % 1
      const f = push(kick), rest: [number, number] = [-0.13, 0.01]
      p.hold({ lean: 0.16 + on * 0.12, hips: -0.05 - on * 0.06, out: 0.18, astride: 0.03, twist: 0.05 }, {
        footL: [0.1, 0.01], footR: [lerp(rest[0], f.x, on), lerp(rest[1], f.y - 0.12, on)],
        handL: from(p, 0.33 + s.steer * 0.15, 1.02), handR: from(p, 0.33 - s.steer * 0.15, 1.02),
      })
    },
    ...seat(p.root, p),
  }
}

const skateboard = (): Figure => {
  const root = new THREE.Group(), R = 0.028
  const deck = joint(root, [0, 0, 0], [
    tube([[-0.42, 0.155, 0, 0.05, 0.006], [-0.38, 0.13, 0, 0.09, 0.008], [-0.29, 0.105, 0, 0.102, 0.008], [0.29, 0.105, 0, 0.102, 0.008], [0.38, 0.13, 0, 0.09, 0.008], [0.42, 0.155, 0, 0.05, 0.006]], { colour: 0x232323, belly: 0xc9782b }),
    ...[-0.22, 0.22].flatMap((x) => [block(0.07, 0.03, 0.05, [x, 0.075, 0], steel), limb([x, 0.05, -0.1], [x, 0.05, 0.1], 0.01, 0.01, steel)]),
  ])
  const wheels = [-0.22, 0.22].flatMap((x) => [-1, 1].map((z) => joint(deck, [x, R, z * 0.09], [tube([[0, 0, -0.018, R], [0, 0, 0.018, R]], { colour: 0xe9e2cf, sides: 14 })])))
  // sideways on it, the left shoulder forward
  const side = joint(root, [0, 0.112, 0])
  const p = new Person({ top: 0x9a3b2e, legs: 0x2e3a4d })
  side.add(p.root)
  let kick = 0, on = 0, crouch = 0
  return {
    root,
    pose(s, dt) {
      for (const w of wheels) w.rotation.z = -s.phase / R
      deck.rotation.x = -s.steer * 0.25
      // the tail goes down and the nose comes up with it
      deck.rotation.z = s.grounded ? 0 : clamp(s.vel.y * 0.12, -0.15, 0.45)
      deck.position.y = s.grounded ? 0 : 0.05
      const pushing = s.effort > 0 && s.speed < 6.5 && s.grounded
      on += ((pushing ? 1 : 0) - on) * Math.min(1, dt * 6)
      if (on > 0.05) kick = (kick + dt * 1.05) % 1
      crouch += ((s.grounded ? 0.1 + Math.abs(s.steer) * 0.35 + clamp(s.speed / 40, 0, 0.12) : 0.32) - crouch) * Math.min(1, dt * 7)
      // pushing he faces the way he goes; riding he stands across it
      side.rotation.y = lerp(-Math.PI / 2, -0.15, on)
      const f = push(kick)
      if (on > 0.5) {
        p.hold({ hips: -0.1, lean: 0.22, out: 0.35, armL: [0.3 - f.x, 0.5], armR: [-0.2 + f.x, 0.5] }, { footL: [0.12, 0], footR: [f.x, f.y - 0.1] })
      } else {
        // feet over the trucks, which are to his left and right now
        const k = 1 - crouch
        p.set({ hips: -(1 - Math.cos(Math.acos(clamp(k, 0.3, 1)))) * 0.86 - 0.02, astride: 0.24, legL: [Math.acos(clamp(k, 0.3, 1)), 2 * Math.acos(clamp(k, 0.3, 1))], legR: [Math.acos(clamp(k, 0.3, 1)), 2 * Math.acos(clamp(k, 0.3, 1))], lean: crouch * 1.1, out: 0.75 + crouch, armL: [0.15, 0.35], armR: [0.05, 0.4], twist: -0.3 })
      }
    },
    ...seat(p.root, p),
  }
}

const skates = (): Figure => {
  const root = new THREE.Group()
  const p = new Person({ top: 0xd9a21b, legs: 0x1f2329, helmet: 0xe9e6dc, open: true })
  p.root.position.y = 0.085
  root.add(p.root)
  const wheels: THREE.Group[] = []
  for (const f of p.feet) {
    joint(f, [0, 0, 0], [
      tube([[-0.06, 0.12, 0, 0.05, 0.055], [-0.04, 0.0, 0, 0.055, 0.06], [0.08, -0.03, 0, 0.052, 0.04], [0.18, -0.045, 0, 0.035, 0.022]], { colour: 0x2b2e33 }), block(0.24, 0.035, 0.03, [0.05, -0.075, 0], 0xc9ccce),
    ])
    for (const x of [-0.055, 0.015, 0.085, 0.155]) wheels.push(joint(f, [x, -0.1, 0], [tube([[0, 0, -0.012, 0.037], [0, 0, 0.012, 0.037]], { colour: 0x7fd0c0, sides: 12 })]))
  }
  let stroke = 0, on = 0
  return {
    root,
    pose(s, dt) {
      for (const w of wheels) w.rotation.z = -s.phase / 0.037
      if (!s.grounded) return p.air(s.vel.y)
      on += ((s.effort > 0 ? 1 : 0) - on) * Math.min(1, dt * 4)
      if (on > 0.02) stroke = (stroke + dt * (0.55 + clamp(s.speed / 12, 0, 0.45))) % 1
      // one leg glides bent under the body while the other pushes out to the side and comes back
      const a = stroke * TAU, bend = 0.32 + 0.25 * on
      const leg = (k: number): { fwd: [number, number]; out: number } => ({ fwd: [bend - 0.28 * k * on, 2 * bend - 0.5 * k * on], out: 0.06 + 0.42 * k * on })
      const l = leg(Math.max(0, Math.sin(a))), r = leg(Math.max(0, -Math.sin(a)))
      p.set({ hips: -(1 - Math.cos(bend)) * 0.86, lean: 0.25 + 0.35 * on, twist: Math.sin(a) * 0.18 * on, legL: l.fwd, legR: r.fwd, armL: [-Math.sin(a) * 0.7 * on - 0.1, 0.5], armR: [Math.sin(a) * 0.7 * on - 0.1, 0.5], out: 0.2 })
      p.splay(l.out, r.out)
      p.root.rotation.x = Math.sin(a) * 0.07 * on
    },
    ...seat(p.root, p),
  }
}

export const ROLLERS: Record<string, () => Figure> = { bicycle, tricycle, atv, scooter, skateboard, skates }
