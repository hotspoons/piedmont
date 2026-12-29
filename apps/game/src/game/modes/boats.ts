// What a person floats on: jet ski, motor boat, rowing boat, kayak.
//
// Like figures.ts: numbers in, joints out, x forward. The origin is on the water: what is below 0 lies in it. The
// drawn water is a flat sheet, so an open boat's floor is above it (registry.ts `floor`), and the inside never fills.
import * as THREE from 'three'
import { clamp } from './motion'
import { Person, TAU, lerp, seat, type Figure } from './person'
import { from, sat } from './rollers'
import { ball, block, gelOf, glassOf, hull, joint, limb, tube, type Frame } from './shapes'

const steel = 0xb4b9bd, black = 0x17181a, rubber = 0x232528

/** how far each is let down into the water from the height it is drawn at below, m: loaded, a boat lies so deep that its
 *  bottom's edge is under from end to end and its side is low. Higher, it stands ON the water */
const SINK = { jetski: 0.07, motorboat: 0.11, rowboat: 0.09, kayak: 0.04 }

/** a life jacket over whatever they wear */
function vest(p: Person, colour: number): void {
  joint(p.back, [0, 0, 0], [
    tube([[0, 0.05, 0, 0.158, 0.118], [0.005, 0.16, 0, 0.178, 0.135], [0.015, 0.3, 0, 0.19, 0.145], [0.01, 0.38, 0, 0.175, 0.13], [0, 0.44, 0, 0.13, 0.1]], { colour, sides: 14 }),
    tube([[0, 0.14, 0, 0.181, 0.139], [0.004, 0.17, 0, 0.184, 0.142]], { colour: black, sides: 14 }), tube([[0.01, 0.27, 0, 0.191, 0.147], [0.014, 0.3, 0, 0.193, 0.149]], { colour: black, sides: 14 }),
    // the collar
    tube([[-0.05, 0.44, -0.1, 0.035], [-0.09, 0.47, 0, 0.04], [-0.05, 0.44, 0.1, 0.035]], { colour }),
  ])
}

/** frames a hull is lofted over: `line` gives each its half-beam, keel, chine and edge; the rest is the section's own */
interface Line { x: number; beam: number; keel: number; chine: [out: number, up: number]; edge: number }

const jetski = (): Figure => {
  const whole = new THREE.Group(), root = joint(whole, [0, -SINK.jetski, 0]), body = 0xf2f3f1, hot = 0xe2521d, deep = 0x15202b
  const line: Line[] = [
    { x: -1.5, beam: 0.5, keel: -0.2, chine: [0.44, -0.06], edge: 0.26 }, { x: -0.9, beam: 0.56, keel: -0.23, chine: [0.49, -0.06], edge: 0.29 },
    { x: -0.1, beam: 0.58, keel: -0.24, chine: [0.5, -0.04], edge: 0.33 }, { x: 0.6, beam: 0.52, keel: -0.2, chine: [0.42, 0.02], edge: 0.41 },
    { x: 1.1, beam: 0.36, keel: -0.08, chine: [0.27, 0.14], edge: 0.5 }, { x: 1.45, beam: 0.15, keel: 0.14, chine: [0.1, 0.3], edge: 0.56 }, { x: 1.6, beam: 0.02, keel: 0.4, chine: [0.015, 0.46], edge: 0.57 },
  ]
  // the hull, a rubber rail, a shoulder, the footwell and its floor
  const frames: Frame[] = line.map((l) => {
    const front = clamp((l.x - 0.35) / 0.6, 0, 1), well = lerp(0.2, l.edge + 0.04, front)
    return { x: l.x, at: [[0, l.keel], [l.chine[0], l.chine[1]], [l.beam, l.edge - 0.07], [l.beam + 0.025, l.edge - 0.03], [l.beam, l.edge], [l.beam * 0.86, l.edge + 0.04], [l.beam * 0.8, well], [0, well]] }
  })
  joint(root, [0, 0, 0], [
    hull(frames, [deep, body, rubber, rubber, hot, hot, rubber], 4),
    // the bow's hood, up to the bars, and its dark vents
    tube([[1.52, 0.55, 0, 0.09, 0.03], [1.25, 0.6, 0, 0.25, 0.09], [0.85, 0.7, 0, 0.33, 0.17], [0.5, 0.79, 0, 0.27, 0.19], [0.2, 0.75, 0, 0.18, 0.2], [0.02, 0.6, 0, 0.12, 0.12]], { colour: body, sides: 18 }),
    tube([[1.3, 0.655, 0, 0.1, 0.035], [0.95, 0.83, 0, 0.13, 0.05], [0.66, 0.965, 0, 0.09, 0.03]], { colour: hot }),
    ...[-1, 1].flatMap((z) => [
      tube([[1.12, 0.66, z * 0.235, 0.05, 0.016], [0.9, 0.74, z * 0.285, 0.07, 0.02], [0.64, 0.78, z * 0.275, 0.03, 0.014]], { colour: black }),
      // mirrors
      limb([0.62, 0.86, z * 0.2], [0.66, 0.97, z * 0.34], 0.018, 0.014, black), tube([[0.72, 0.99, z * 0.38, 0.03, 0.02], [0.66, 1.0, z * 0.38, 0.075, 0.045], [0.61, 1.0, z * 0.38, 0.07, 0.04]], { colour: hot }),
      // the stripe along the side of the engine
      tube([[0.3, 0.47, z * 0.225, 0.02, 0.05], [-0.4, 0.44, z * 0.235, 0.02, 0.055], [-1.15, 0.41, z * 0.22, 0.02, 0.03]], { colour: hot }),
    ]),
    // the engine's housing from under the hood to the deck, up to the seat all the way, and the seat in two steps
    tube([[1.3, 0.5, 0, 0.14, 0.09], [0.95, 0.5, 0, 0.26, 0.2], [0.5, 0.48, 0, 0.25, 0.28], [0.15, 0.44, 0, 0.21, 0.3], [-0.2, 0.41, 0, 0.23, 0.27], [-0.9, 0.41, 0, 0.24, 0.24], [-1.18, 0.37, 0, 0.21, 0.21], [-1.32, 0.31, 0, 0.17, 0.1]], { colour: body, sides: 16 }),
    tube([[0.22, 0.72, 0, 0.1, 0.05], [-0.02, 0.66, 0, 0.15, 0.08], [-0.42, 0.63, 0, 0.19, 0.09], [-0.56, 0.68, 0, 0.18, 0.08], [-0.98, 0.67, 0, 0.18, 0.08], [-1.18, 0.62, 0, 0.12, 0.05]], { colour: black, sides: 16 }),
    // the boarding deck, the grab rail, the jet
    block(0.34, 0.03, 0.8, [-1.35, 0.275, 0], rubber), limb([-1.2, 0.6, -0.12], [-1.27, 0.62, 0.12], 0.018, 0.018, steel), tube([[-1.46, -0.03, 0, 0.1], [-1.68, -0.02, 0, 0.075]], { colour: rubber }),
  ], gelOf)
  joint(root, [0, 0, 0], [tube([[0.74, 0.92, 0, 0.17, 0.012], [0.6, 1.03, 0, 0.13, 0.012], [0.52, 1.1, 0, 0.07, 0.01]], { colour: 0x10161c })], glassOf)
  const bars = joint(root, [0.33, 0.93, 0], [
    limb([0.05, -0.1, 0], [-0.03, 0.06, 0], 0.045, 0.04, black), limb([-0.03, 0.06, -0.24], [-0.03, 0.06, 0.24], 0.017, 0.017, black), tube([[0.05, 0.05, 0, 0.09, 0.03], [-0.05, 0.09, 0, 0.08, 0.02]], { colour: rubber }),
    ...[-1, 1].map((z) => limb([-0.03, 0.06, z * 0.24], [-0.08, 0.06, z * 0.38], 0.021, 0.021, hot)),
  ])
  const p = sat(root, [-0.28, 0.72], { top: 0x1c2733, legs: 0x1a2530 })
  vest(p, 0xd8e021)
  let up = 0
  return {
    root: whole,
    pose(s, dt) {
      bars.rotation.y = -s.steer * 0.8
      // over waves at speed they stand on their feet a little, and lean where it goes
      const want = clamp((s.speed - 6) / 16, 0, 1) * 0.6 + (s.grounded ? 0 : 0.5)
      up += (want - up) * Math.min(1, dt * 5)
      p.root.rotation.x = -s.roll * 0.35
      p.hold({ lean: 0.3 + up * 0.35, hips: up * 0.13, astride: 0.36, out: 0.32, head: 0.05 }, {
        footL: from(p, 0.06, 0.24), footR: from(p, 0.06, 0.24),
        handL: from(p, 0.26 + s.steer * 0.2, 0.99), handR: from(p, 0.26 - s.steer * 0.2, 0.99),
      })
    },
    ...seat(p.root),
  }
}

const motorboat = (): Figure => {
  const whole = new THREE.Group(), root = joint(whole, [0, -SINK.motorboat, 0]), white = 0xf1f0ea, navy = 0x17324d, teak = 0x9a7046, hide = 0xe6dcc6, red = 0x7b1f1b
  const line: Line[] = [
    { x: -2.75, beam: 1.0, keel: -0.3, chine: [0.9, -0.12], edge: 0.72 }, { x: -1.6, beam: 1.06, keel: -0.34, chine: [0.94, -0.12], edge: 0.74 },
    { x: -0.2, beam: 1.07, keel: -0.34, chine: [0.92, -0.08], edge: 0.79 }, { x: 0.9, beam: 1.0, keel: -0.3, chine: [0.78, 0.02], edge: 0.86 },
    { x: 1.8, beam: 0.75, keel: -0.16, chine: [0.5, 0.2], edge: 0.93 }, { x: 2.45, beam: 0.4, keel: 0.12, chine: [0.22, 0.42], edge: 0.98 }, { x: 2.85, beam: 0.05, keel: 0.62, chine: [0.03, 0.76], edge: 1.0 },
  ]
  // an open cockpit up to the screen, and forward of it a deck
  const FLOOR = 0.25, BREAK = 0.95
  const at = (x: number): Line => {
    const i = Math.max(0, line.findIndex((l) => l.x >= x) - 1), a = line[i], b = line[i + 1], k = (x - a.x) / (b.x - a.x)
    return { x, beam: lerp(a.beam, b.beam, k), keel: lerp(a.keel, b.keel, k), chine: [lerp(a.chine[0], b.chine[0], k), lerp(a.chine[1], b.chine[1], k)], edge: lerp(a.edge, b.edge, k) }
  }
  const frame = (l: Line, open: boolean): Frame => {
    // the boot stripe follows the side a hand above the chine
    const s = 0.3, stripe: [number, number] = [lerp(l.chine[0], l.beam, 0.55), lerp(l.chine[1], l.edge, s)], o = l.beam
    return { x: l.x, at: [[0, l.keel], [l.chine[0], l.chine[1]], stripe, [o, l.edge - 0.08], [o + 0.03, l.edge - 0.04], [o, l.edge], ...(open ? [[o - 0.13, l.edge + 0.01], [o - 0.17, FLOOR], [0, FLOOR]] : [[o * 0.8, l.edge + 0.05], [o * 0.4, l.edge + 0.085], [0, l.edge + 0.1]]) as [number, number][]] }
  }
  const cockpit = [line[0], line[1], line[2], at(BREAK)].map((l) => frame(l, true)), deck = [at(BREAK), line[4], line[5], line[6]].map((l) => frame(l, false))
  const brk = at(BREAK)
  joint(root, [0, 0, 0], [
    hull(cockpit, [red, navy, navy, steel, steel, white, white, teak], 5), hull(deck, [red, navy, navy, steel, steel, white, white, white], 5),
    // the bulkhead under the screen
    block(0.05, brk.edge - 0.35, (brk.beam - 0.14) * 2, [BREAK, (brk.edge + 0.41) / 2, 0], white), block(0.05, 0.4 - FLOOR, brk.chine[0] * 1.84, [BREAK, (0.4 + FLOOR) / 2, 0], white),
    // planks of the floor, the two seats, the bench across the stern
    ...[-0.6, -0.36, -0.12, 0.12, 0.36, 0.6].map((z) => block(3.5, 0.006, 0.012, [-0.85, FLOOR + 0.002, z], 0x4d361f)),
    ...[-0.46, 0.46].flatMap((z) => [
      tube([[-0.12, FLOOR, z, 0.12], [-0.12, 0.44, z, 0.09]], { colour: steel }),
      tube([[-0.4, 0.52, z, 0.2, 0.07], [-0.1, 0.53, z, 0.25, 0.08], [0.14, 0.54, z, 0.23, 0.07]], { colour: hide }),
      tube([[-0.36, 0.52, z, 0.22, 0.06], [-0.45, 0.8, z, 0.25, 0.07], [-0.5, 1.02, z, 0.2, 0.05]], { colour: hide, up: [1, 0, 0] }),
      tube([[-0.42, 0.52, z, 0.23, 0.05], [-0.5, 0.8, z, 0.255, 0.05], [-0.55, 1.01, z, 0.2, 0.04]], { colour: navy, up: [1, 0, 0] }),
    ]),
    block(0.52, 0.26, 1.66, [-2.2, 0.36, 0], white), tube([[-2.2, 0.53, -0.82, 0.25, 0.06], [-2.2, 0.53, 0.82, 0.25, 0.06]], { colour: hide }), tube([[-2.49, 0.72, -0.8, 0.05, 0.14], [-2.49, 0.72, 0.8, 0.05, 0.14]], { colour: hide }),
    // the console before the helm, its dials, the throttle
    tube([[0.95, 0.8, 0.46, 0.34, 0.12], [0.72, 0.82, 0.46, 0.32, 0.1], [0.6, 0.78, 0.46, 0.28, 0.06]], { colour: navy }), ...[0.32, 0.46, 0.6].map((z) => tube([[0.62, 0.855, z, 0.045], [0.6, 0.865, z, 0.045]], { colour: 0xdfe3e4 })),
    limb([0.32, 0.72, 0.87], [0.4, 0.9, 0.85], 0.014, 0.014, steel), ball([0.4, 0.92, 0.85], 0.03, 0.03, 0.03, black),
    // rails along the bow, cleats, the lamps
    ...[-1, 1].flatMap((z) => [
      limb([1.25, 1.18, z * 0.86], [2.1, 1.25, z * 0.5], 0.014, 0.014, steel), limb([2.1, 1.25, z * 0.5], [2.68, 1.25, 0.0], 0.014, 0.014, steel), limb([1.25, 0.92, z * 0.9], [1.25, 1.18, z * 0.86], 0.012, 0.012, steel), limb([2.1, 0.97, z * 0.52], [2.1, 1.25, z * 0.5], 0.012, 0.012, steel),
      limb([-2.45, 0.76, z * 0.96], [-2.25, 0.76, z * 0.97], 0.018, 0.018, steel), ball([2.55, 1.05, z * 0.15], 0.05, 0.03, 0.04, z > 0 ? 0x1c7a3c : 0x9c1512),
    ]),
    limb([-2.6, 0.74, 0.8], [-2.6, 1.5, 0.8], 0.012, 0.01, steel), ball([-2.6, 1.53, 0.8], 0.035, 0.045, 0.035, 0xf4f3e6),
  ], gelOf)
  // the screen: two raked panes and their frame
  const W = brk.beam - 0.1
  const screen = joint(root, [0, 0, 0], [-1, 1].flatMap((z) => [tube([[1.02, 0.96, z * 0.03, 0.01, 0.01], [1.02, 0.96, z * W, 0.01, 0.01], [0.72, 1.3, z * (W - 0.1), 0.01, 0.01], [0.74, 1.32, z * 0.03, 0.01, 0.01]], { colour: 0x1a2a33, sides: 4 })]), glassOf)
  const pane = new THREE.BufferGeometry()
  pane.setAttribute('position', new THREE.Float32BufferAttribute([1.02, 0.93, -W, 1.02, 0.93, W, 0.74, 1.31, -(W - 0.1), 0.74, 1.31, W - 0.1], 3))
  pane.setIndex([0, 2, 1, 1, 2, 3])
  pane.computeVertexNormals()
  screen.add(new THREE.Mesh(pane, paneOf()))
  joint(screen, [0, 0, 0], [limb([0.735, 1.31, -(W - 0.1)], [0.735, 1.31, W - 0.1], 0.016, 0.016, steel), ...[-1, 0, 1].map((z) => limb([1.02, 0.93, z * W], [0.735, 1.31, z * (W - 0.1)], 0.014, 0.014, steel))])
  // the wheel, and the engine that turns with it
  const helm = joint(root, [0.56, 0.86, 0.46])
  helm.rotation.z = 0.45
  const rimmed = joint(helm, [0, 0, 0], [...Array.from({ length: 18 }, (_, i) => { const a = (i / 18) * TAU, b = ((i + 1) / 18) * TAU; return limb([0, Math.cos(a) * 0.17, Math.sin(a) * 0.17], [0, Math.cos(b) * 0.17, Math.sin(b) * 0.17], 0.014, 0.014, black, 6) }), ...[0, 1, 2].map((i) => limb([0, 0, 0], [0, Math.cos((i / 3) * TAU) * 0.17, Math.sin((i / 3) * TAU) * 0.17], 0.012, 0.01, steel, 6))])
  const motor = joint(root, [-2.88, 0.7, 0], [
    tube([[0.05, 0.42, 0, 0.12, 0.12], [-0.05, 0.4, 0, 0.19, 0.24], [-0.3, 0.36, 0, 0.21, 0.27], [-0.52, 0.32, 0, 0.16, 0.2], [-0.58, 0.3, 0, 0.08, 0.1]], { colour: 0x1b1d20, sides: 16 }), tube([[-0.05, 0.4, 0, 0.2, 0.025], [-0.3, 0.36, 0, 0.221, 0.025], [-0.52, 0.32, 0, 0.17, 0.02]], { colour: 0xb9bdc0, sides: 16 }),
    tube([[-0.2, 0.15, 0, 0.09, 0.17], [-0.2, -0.75, 0, 0.055, 0.14], [-0.18, -1.15, 0, 0.03, 0.09]], { colour: 0x24272a, up: [1, 0, 0] }), block(0.42, 0.02, 0.24, [-0.28, -0.74, 0], 0x24272a), tube([[0.02, -0.98, 0, 0.02], [-0.12, -0.98, 0, 0.07], [-0.38, -0.98, 0, 0.055]], { colour: 0x24272a }),
    block(0.14, 0.42, 0.3, [0.06, -0.08, 0], 0x55595e),
  ], gelOf)
  const prop = joint(motor, [-0.42, -0.98, 0], [0, 1, 2].map((i) => { const g = tube([[0, 0.03, 0, 0.035, 0.01], [0, 0.13, 0, 0.07, 0.008], [0, 0.18, 0, 0.04, 0.005]], { colour: steel, up: [0.6, 0, 0.8] }); g.rotateX((i / 3) * TAU); return g }))
  const p = sat(root, [-0.16, 0.6], { top: 0xd6d9da, legs: 0x4c5a68 })
  p.root.position.z = 0.46
  vest(p, 0xc23b22)
  joint(p.back, [0, 0.55, 0], [ball([-0.01, 0.17, 0], 0.115, 0.075, 0.1, navy), tube([[0.07, 0.155, 0, 0.08, 0.01], [0.17, 0.14, 0, 0.055, 0.008]], { colour: navy })])
  return {
    root: whole,
    pose(s, dt) {
      motor.rotation.y = s.steer * 0.8
      // the leg trims out a little as she planes
      motor.rotation.z = -0.02 - clamp(s.speed / 20, 0, 1) * 0.06
      rimmed.rotation.x = s.steer * 3.2
      prop.rotation.x += (s.effort * 60 + 4) * dt * Math.sign(s.speed || 1)
      p.hold({ lean: -0.02, astride: 0.12, out: 0.16, twist: s.steer * 0.08 }, {
        footL: from(p, 0.42, 0.29), footR: from(p, 0.42, 0.29),
        handL: from(p, 0.52, 0.9 - s.steer * 0.14), handR: s.speed > 0.5 || s.effort > 0 ? from(p, 0.38, 0.9) : from(p, 0.52, 0.9 + s.steer * 0.14),
      })
    },
    ...seat(p.root),
  }
}

let see: THREE.MeshStandardMaterial | null = null
/** glass that is looked through */
const paneOf = () => (see ??= new THREE.MeshStandardMaterial({ color: 0x9fc4cf, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false }))

/* ---- by hand -------------------------------------------------------------------------------- */

const rowboat = (): Figure => {
  const whole = new THREE.Group(), root = joint(whole, [0, -SINK.rowboat, 0]), paint = 0x2f6b5e, strake = 0x3a7f70, rail = 0xa8794a, inner = 0xb98d5c, floor = 0x8a6238
  const line: Line[] = [
    { x: -1.8, beam: 0.42, keel: -0.06, chine: [0.33, 0.03], edge: 0.52 }, { x: -1.2, beam: 0.56, keel: -0.13, chine: [0.45, -0.05], edge: 0.47 }, { x: -0.3, beam: 0.67, keel: -0.16, chine: [0.54, -0.08], edge: 0.44 },
    { x: 0.6, beam: 0.63, keel: -0.14, chine: [0.48, -0.05], edge: 0.47 }, { x: 1.3, beam: 0.42, keel: -0.06, chine: [0.27, 0.06], edge: 0.55 }, { x: 1.72, beam: 0.17, keel: 0.08, chine: [0.08, 0.24], edge: 0.63 }, { x: 1.88, beam: 0.02, keel: 0.36, chine: [0.012, 0.45], edge: 0.67 },
  ]
  const FLOOR = 0.16
  // three strakes a side, each a finger proud of the one below it
  const frames: Frame[] = line.map((l) => {
    const side = (k: number, off: number): [number, number] => [lerp(l.chine[0], l.beam, k ** 0.8) + off * clamp(l.beam / 0.3, 0, 1), lerp(l.chine[1], l.edge, k)]
    const low = Math.max(FLOOR, l.keel + 0.05, l.chine[1] + 0.02)
    return { x: l.x, at: [[0, l.keel], [l.chine[0], l.chine[1]], side(0.33, -0.004), side(0.34, 0.012), side(0.66, 0.004), side(0.67, 0.018), side(0.93, 0.01), side(0.93, 0.035), [l.beam + 0.035, l.edge], [Math.max(0, l.beam - 0.035), l.edge], [Math.max(0, side(0.5, -0.05)[0]), lerp(low, l.edge, 0.5)], [Math.max(0, l.chine[0] * 0.95), low], [0, low]] }
  })
  joint(root, [0, 0, 0], [
    hull(frames, [paint, paint, strake, strake, paint, paint, rail, rail, rail, inner, inner, floor], 8),
    // thwarts, ribs, a keel, the bow's little deck
    block(0.24, 0.028, 1.2, [0.12, 0.31, 0], rail), block(0.24, 0.028, 0.98, [-1.18, 0.31, 0], rail), block(0.2, 0.028, 0.72, [1.1, 0.34, 0], rail),
    ...[[-0.9, 0.86], [-0.5, 0.94], [-0.1, 0.98], [0.5, 0.88], [0.85, 0.7]].map(([x, w]) => block(0.03, 0.02, w, [x, FLOOR + 0.01, 0], floor)), limb([-1.8, -0.02, 0], [-1.82, 0.5, 0], 0.02, 0.02, rail), block(0.05, 0.06, 0.3, [-0.62, FLOOR + 0.03, 0], rail),
    ...[-1, 1].flatMap((z) => [limb([-0.3, 0.44, z * 0.68], [-0.3, 0.52, z * 0.68], 0.014, 0.012, steel), limb([-0.33, 0.53, z * 0.68], [-0.27, 0.53, z * 0.68], 0.012, 0.012, steel)]),
    // a rope in the bow
    ...[0, 1, 2].map((i) => tube(Array.from({ length: 9 }, (_, k) => { const a = (k / 8) * TAU; return [1.36 + Math.cos(a) * (0.1 - i * 0.02), 0.25 + i * 0.022, Math.sin(a) * (0.1 - i * 0.02), 0.013] as [number, number, number, number] }), { colour: 0xcfc3a4, sides: 6 })),
  ])
  const L = 1.62, IN = 0.58
  const oars = [-1, 1].map((z) => {
    const g = joint(root, [-0.3, 0.55, z * 0.68], [
      limb([0, 0, -z * IN], [0, 0, z * L * 0.72], 0.021, 0.019, 0xc99a5e), limb([0, 0, -z * IN], [0, 0, -z * (IN - 0.13)], 0.018, 0.018, black), limb([0, 0, -z * 0.05], [0, 0, z * 0.06], 0.027, 0.027, black),
      tube([[0, 0, z * L * 0.7, 0.018, 0.018], [0, 0, z * L * 0.8, 0.055, 0.012], [0, 0, z * L * 0.95, 0.07, 0.008], [0, 0, z * L, 0.06, 0.006]], { colour: 0xf0ece0, up: [1, 0, 0] }),
    ])
    g.rotation.order = 'YXZ'
    return g
  })
  // facing aft, feet against the stretcher
  const back = joint(root, [0.12, 0, 0])
  back.rotation.y = Math.PI
  const p = sat(back, [0, 0.32], { top: 0xe9e4d6, legs: 0x3b4a5c })
  vest(p, 0xe07b1a)
  let on = 0
  return {
    root: whole,
    pose(s, dt) {
      on += ((s.effort > 0 ? 1 : 0) - on) * Math.min(1, dt * 5)
      const a = s.phase * TAU, pull = Math.sin(a) > 0
      // aft to fore of the blade: caught ahead, drawn back through the water, and back again over it
      const sweep = lerp(0.12, Math.cos(a) * 0.52, on), dip = lerp(0.2, pull ? 0.36 + 0.05 * Math.sin(a) : 0.36 - 0.24 * -Math.sin(a), on)
      const turn = s.steer / 0.6
      for (const [i, z] of [-1, 1].entries()) {
        const k = 1 - clamp(turn * z, 0, 1) * 0.8
        oars[i].rotation.y = z * sweep * k
        oars[i].rotation.x = z * dip
        // feathered on the way back
        oars[i].rotation.z += ((pull ? 0 : 1.2 * on) - oars[i].rotation.z) * Math.min(1, dt * 12)
      }
      // the handles, as the rower has them: towards the feet is forward
      const hx = 0.42 + Math.sin(sweep) * IN, hy = 0.55 + Math.sin(dip) * IN * 0.85
      const reach = (z: number): [number, number] => { const k = 1 - clamp(turn * z, 0, 1) * 0.8; return [0.42 + Math.sin(sweep * k) * IN - p.root.position.x, hy - p.root.position.y] }
      p.hold({ lean: (hx - 0.42) * 0.85, out: 0.14, astride: 0.1 }, { footL: from(p, 0.7, 0.23), footR: from(p, 0.7, 0.23), handL: reach(1), handR: reach(-1) })
    },
    ...seat(p.root),
  }
}

const kayak = (): Figure => {
  const whole = new THREE.Group(), root = joint(whole, [0, -SINK.kayak, 0]), top = 0xe8a013, low = 0xf0ede2, seam = 0x1c1d1f
  const line: Line[] = [
    { x: -1.82, beam: 0.012, keel: 0.1, chine: [0.008, 0.15], edge: 0.29 }, { x: -1.5, beam: 0.13, keel: -0.03, chine: [0.09, 0.05], edge: 0.215 }, { x: -0.8, beam: 0.31, keel: -0.1, chine: [0.23, -0.04], edge: 0.165 },
    { x: 0, beam: 0.36, keel: -0.115, chine: [0.27, -0.05], edge: 0.16 }, { x: 0.8, beam: 0.29, keel: -0.1, chine: [0.21, -0.035], edge: 0.175 }, { x: 1.5, beam: 0.115, keel: -0.02, chine: [0.07, 0.07], edge: 0.25 }, { x: 1.82, beam: 0.012, keel: 0.13, chine: [0.008, 0.2], edge: 0.34 },
  ]
  const crown = (x: number) => 0.05 + 0.075 * Math.exp(-(((x - 0.5) / 0.6) ** 2))
  const frames: Frame[] = line.map((l) => { const k = crown(l.x) * clamp(l.beam / 0.25, 0, 1); return { x: l.x, at: [[0, l.keel], [l.chine[0], l.chine[1]], [l.beam, l.edge - 0.02], [l.beam + 0.006, l.edge - 0.008], [l.beam, l.edge + 0.004], [l.beam * 0.62, l.edge + k * 0.75], [0, l.edge + k]] } })
  const ring = (rx: number, rz: number, y: number, r: number, colour: number) => tube(Array.from({ length: 21 }, (_, i) => { const a = (i / 20) * TAU; return [-0.06 + Math.cos(a) * rx, y + Math.cos(a) * 0.022, Math.sin(a) * rz, r] as [number, number, number, number] }), { colour, sides: 6 })
  joint(root, [0, 0, 0], [
    hull(frames, [low, low, seam, seam, top, top], 4),
    ring(0.42, 0.235, 0.255, 0.018, seam),
    // the cockpit's dark inside, and the back of the seat in it
    tube([[-0.06, 0.225, 0, 0.225, 0.4], [-0.06, 0.258, 0, 0.215, 0.385]], { colour: 0x0b0c0d, sides: 20, up: [1, 0, 0] }), tube([[-0.36, 0.25, -0.13, 0.03, 0.05], [-0.37, 0.27, 0, 0.03, 0.075], [-0.36, 0.25, 0.13, 0.03, 0.05]], { colour: 0x33363b }),
    // hatches, deck lines, the loops at the ends
    ...[-1.08, 1.0].map((x) => tube([[x, 0.2, 0, 0.12, 0.17], [x, 0.243, 0, 0.115, 0.165]], { colour: seam, sides: 18, up: [1, 0, 0] })),
    ...[-1, 1].flatMap((z) => [limb([0.62, 0.272, z * 0.16], [1.28, 0.262, z * 0.09], 0.005, 0.005, seam, 5), limb([-0.62, 0.225, z * 0.17], [-0.85, 0.215, -z * 0.12], 0.005, 0.005, seam, 5)]),
    ...[1.74, -1.74].map((x) => limb([x, 0.3, 0], [x * 1.03, 0.36, 0], 0.012, 0.012, seam)),
  ], gelOf)
  // the skirt over it, up to the waist: whoever wears it takes it along
  const skirt = joint(root, [0, 0, 0], [tube([[-0.06, 0.235, 0, 0.235, 0.41], [-0.06, 0.268, 0, 0.225, 0.395], [-0.06, 0.3, 0, 0.18, 0.24], [-0.06, 0.4, 0, 0.17, 0.2]], { colour: 0x2a2c30, sides: 20, up: [1, 0, 0] })])
  const HALF = 1.08
  const paddle = joint(root, [0.3, 0.6, 0], [
    limb([0, 0, -HALF * 0.78], [0, 0, HALF * 0.78], 0.015, 0.015, 0x24272b),
    ...[-1, 1].map((z) => tube([[0, 0, z * HALF * 0.74, 0.016, 0.014], [0, 0, z * HALF * 0.84, 0.075, 0.01], [0, 0, z * HALF * 0.95, 0.085, 0.008], [0, 0, z * HALF, 0.05, 0.006]], { colour: 0xf3f1e8, up: [1, 0, 0] })),
  ])
  paddle.rotation.order = 'YXZ'
  const p = sat(root, [-0.12, 0.07], { top: 0x274d6b, legs: 0x22262b, helmet: 0xd9dcdc, open: true })
  vest(p, 0xc9281f)
  const sits = seat(p.root)
  let on = 0, left = false
  /** with nobody in it the paddle lies across the deck behind the cockpit */
  const lay = () => { paddle.position.set(-0.62, 0.262, 0.1); paddle.rotation.set(0, 0.22, 0) }
  return {
    root: whole,
    pose(s, dt) {
      if (left) return lay()
      paddle.position.x = 0.3; paddle.position.z = 0
      on += ((s.effort > 0 ? 1 : 0) - on) * Math.min(1, dt * 5)
      const a = s.phase * TAU, turn = s.steer / 0.6
      // the right blade in the first half, the left in the second; turning, the one on the outside reaches further
      const dip = Math.sin(a), side = Math.sign(dip || 1), k = 1 - 0.55 * clamp(turn * side, 0, 1)
      paddle.rotation.y = lerp(0.1, Math.cos(a) * 0.5 * k, on)
      paddle.rotation.x = lerp(0.12, dip * 0.72, on)
      paddle.position.y = 0.6 - on * 0.04 * Math.abs(dip)
      const grip = 0.42, sy = Math.sin(paddle.rotation.y) * grip, sx = Math.sin(paddle.rotation.x) * grip
      const hand = (z: number): [number, number] => [paddle.position.x + sy * z - p.root.position.x, paddle.position.y - sx * z - p.root.position.y]
      p.hold({ lean: 0.1 + on * 0.06, out: 0.42, astride: 0, twist: -Math.cos(a) * 0.12 * on, legL: [1.43, 0.03], legR: [1.43, 0.03] }, { handL: hand(-1), handR: hand(1) })
      p.root.rotation.x = -s.roll * 0.5
    },
    ...sits,
    rider: (v: boolean) => { sits.rider(v); left = !v; skirt.visible = v; if (left) lay() },
  }
}

export const BOATS: Record<string, () => Figure> = { jetski, motorboat, rowboat, kayak }
