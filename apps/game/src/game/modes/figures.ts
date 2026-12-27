// What each mode looks like, and how it moves its limbs, wheels, wings and rotors.
//
// Drawn from numbers, nothing borrowed. A builder is one entry of FIGURES, named by a row's `figure`
// in registry.ts; it returns the model standing on y = 0 and facing +x, and a `pose` that reads the
// mode's state (motion.ts) and bends the joints. Builders share the person, so a rider is the walker
// sat down.
import * as THREE from 'three'
import { ANIMALS } from './animals'
import { BOATS } from './boats'
import { clamp } from './motion'
import { HELMET, JACKET, Person, TAU, lerp, seat, type Figure } from './person'
import { ROLLERS } from './rollers'
import { ball, blurOf, block, glassOf, joint, limb, merge, tube, wheel, wing, type Ring } from './shapes'

export { Person, type Figure, type PersonLook, type Pose } from './person'

const person = (): Figure => {
  const p = new Person()
  let mid = 0
  return {
    root: p.root,
    person: p,
    pose(s, dt, t) {
      if (s.wet) return p.swim(t, s.speed)
      if (!s.grounded) return p.air(s.vel.y)
      mid += (Math.min(1, s.speed / 1.2) - mid) * Math.min(1, dt * 10)
      p.walk(s.phase, mid, clamp((s.effort - 0.35) / 0.65, 0, 1), t)
    },
    inside: (on) => { p.root.visible = !on },
  }
}

/* ---- two wheels ----------------------------------------------------------------------------- */

const motorcycle = (): Figure => {
  const root = new THREE.Group(), R = 0.31, steel = 0x8d9298, black = 0x1a1b1d, red = 0x9c1c14
  joint(root, [0, 0, 0], [
    tube([[-0.12, 0.8, 0, 0.09, 0.05], [0.02, 0.87, 0, 0.135, 0.1], [0.22, 0.9, 0, 0.15, 0.12], [0.38, 0.86, 0, 0.09, 0.08]], { colour: red }),
    tube([[-0.86, 0.86, 0, 0.05, 0.02], [-0.7, 0.83, 0, 0.1, 0.045], [-0.35, 0.78, 0, 0.14, 0.05], [-0.08, 0.8, 0, 0.1, 0.05]], { colour: black }),
    tube([[-0.92, 0.79, 0, 0.03, 0.02], [-0.7, 0.72, 0, 0.1, 0.06], [-0.3, 0.68, 0, 0.11, 0.07]], { colour: red }),
    // the engine, its fins and its pipes
    block(0.4, 0.3, 0.27, [0.05, 0.47, 0], 0x4a4e53),
    ...[0, 1, 2, 3].map((i) => block(0.21, 0.018, 0.31, [0.15, 0.58 + i * 0.04, 0], steel)),
    limb([0.24, 0.55, 0.13], [0.2, 0.27, 0.16], 0.025, 0.025, steel), limb([0.2, 0.27, 0.16], [-0.35, 0.3, 0.17], 0.027, 0.035, steel), limb([-0.35, 0.3, 0.17], [-0.92, 0.42, 0.2], 0.05, 0.045, steel),
    // the frame and the swing arm
    limb([0.42, 0.88, 0], [0.24, 0.3, 0], 0.028, 0.028, black), limb([-0.18, 0.72, 0], [-0.14, 0.36, 0], 0.03, 0.035, black),
    limb([-0.14, 0.4, 0.1], [-0.71, R, 0.1], 0.03, 0.025, steel), limb([-0.14, 0.4, -0.1], [-0.71, R, -0.1], 0.03, 0.025, steel),
    limb([-0.45, 0.72, 0.12], [-0.64, 0.36, 0.12], 0.024, 0.024, steel), limb([-0.45, 0.72, -0.12], [-0.64, 0.36, -0.12], 0.024, 0.024, steel),
    block(0.05, 0.05, 0.13, [-0.94, 0.8, 0], 0x7a0f0c), limb([0.0, 0.33, -0.3], [0.0, 0.33, 0.3], 0.018, 0.018, black),
  ])
  const back = joint(root, [-0.71, R, 0], [wheel(R, 0.15, { spokes: 5 })])
  // the fork turns about the head stock, raked back
  const rake = joint(root, [0.44, 0.88, 0])
  rake.rotation.z = 0.44
  const fork = joint(rake, [0, 0, 0], [
    limb([0, 0.1, 0.095], [0, -0.63, 0.095], 0.026, 0.022, steel), limb([0, 0.1, -0.095], [0, -0.63, -0.095], 0.026, 0.022, steel),
    limb([-0.03, 0.16, -0.36], [0.0, 0.13, 0], 0.014, 0.014, black), limb([-0.03, 0.16, 0.36], [0.0, 0.13, 0], 0.014, 0.014, black),
    limb([-0.03, 0.16, 0.24], [-0.05, 0.16, 0.38], 0.02, 0.02, black), limb([-0.03, 0.16, -0.24], [-0.05, 0.16, -0.38], 0.02, 0.02, black),
    ball([0.1, 0.02, 0], 0.08, 0.095, 0.095, 0xdfe4e8), tube([[-0.02, 0.02, 0, 0.09], [0.09, 0.02, 0, 0.1]], { colour: black }),
  ])
  const front = joint(fork, [0.02, -0.65, 0], [wheel(R, 0.12, { spokes: 5 })])
  const rider = new Person({ top: JACKET, legs: 0x1f2227, helmet: HELMET })
  rider.root.position.set(-0.26, -0.03, 0)
  root.add(rider.root)
  let foot = 0
  return {
    root,
    pose(s, dt) {
      back.rotation.z = -s.phase / R
      front.rotation.z = -s.phase / R
      fork.rotation.y = -s.steer * 0.8
      // stood still, a foot goes down
      foot += ((Math.abs(s.speed) < 1.2 ? 1 : 0) - foot) * Math.min(1, dt * 6)
      rider.set({
        lean: 0.42 + clamp(s.speed / 60, 0, 1) * 0.2, astride: 0.3,
        legL: [lerp(1.12, 0.35, foot), lerp(1.6, 0.35, foot)], legR: [1.12, 1.6],
        armL: [0.98 + s.steer * 0.25, 0.42], armR: [0.98 - s.steer * 0.25, 0.42], out: 0.28, head: 0.12,
      })
    },
    ...seat(rider.root, rider),
  }
}

/* ---- what flies ----------------------------------------------------------------------------- */

/** a pilot in a seat, the seat's cushion at `at` */
function pilot(root: THREE.Object3D, at: [number, number, number]): Person {
  const p = new Person({ top: 0x4b5340, legs: 0x3d4336, helmet: 0xd8d5cc })
  p.root.position.set(at[0], at[1] - Person.HIP + 0.1, at[2])
  p.set({ legL: [1.45, 1.2], legR: [1.45, 1.2], armL: [0.75, 0.7], armR: [0.75, 0.7], lean: -0.05 })
  root.add(p.root)
  return p
}

/** blades standing still and the disc they make when they do not */
function spinner(parent: THREE.Object3D, at: [number, number, number], radius: number, blades: number, chord: number, axis: 'x' | 'y' | 'z', colour = 0x2a2c30): { turn(rate: number, dt: number): void } {
  const hub = joint(parent, at)
  if (axis === 'x') hub.rotation.z = -Math.PI / 2
  if (axis === 'z') hub.rotation.x = Math.PI / 2
  const arms = joint(hub, [0, 0, 0], Array.from({ length: blades }, (_, i) => {
    const g = tube([[0.05, 0, 0, chord * 0.35, chord * 0.12], [radius * 0.2, 0, 0, chord / 2, chord * 0.09], [radius * 0.97, 0, 0, chord / 2, chord * 0.05], [radius, 0, 0, chord * 0.3, chord * 0.02]], { colour, sides: 8 })
    g.rotateY((i / blades) * TAU)
    return g
  }))
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 40).rotateX(-Math.PI / 2), blurOf())
  hub.add(disc)
  let a = 0, v = 0
  return {
    turn(rate, dt) {
      v += (rate - v) * Math.min(1, dt * 1.5)
      a = (a + v * dt) % TAU
      arms.rotation.y = a
      // past a few turns a second the eye sees the disc
      disc.visible = v > 14
      arms.visible = v < 45
    },
  }
}

const helicopter = (): Figure => {
  const root = new THREE.Group(), white = 0xd9dcdb, blue = 0x1d3f6e, dark = 0x2b2e33
  const hull = joint(root, [0, 0, 0], [
    tube([[-1.35, 1.75, 0, 0.12, 0.14], [-1.0, 1.62, 0, 0.42, 0.42], [-0.45, 1.42, 0, 0.62, 0.66], [0.25, 1.28, 0, 0.64, 0.56], [0.95, 1.1, 0, 0.58, 0.36], [1.6, 0.98, 0, 0.36, 0.2], [1.85, 0.96, 0, 0.1, 0.08]], { colour: white, belly: blue, sides: 18 }),
    tube([[-1.1, 1.78, 0, 0.2, 0.2], [-2.5, 1.86, 0, 0.13, 0.13], [-5.2, 1.98, 0, 0.075, 0.075]], { colour: white }),
    tube([[0.15, 2.0, 0, 0.12, 0.1], [-0.2, 2.1, 0, 0.26, 0.2], [-0.8, 2.02, 0, 0.24, 0.2], [-1.25, 1.88, 0, 0.1, 0.1]], { colour: blue }),
    tube([[-0.25, 2.15, 0, 0.09], [-0.25, 2.62, 0, 0.055]], { colour: dark }),
    tube([[-4.85, 1.95, 0, 0.32, 0.03], [-5.2, 2.5, 0, 0.24, 0.025], [-5.4, 2.85, 0, 0.14, 0.02]], { colour: blue, up: [0, 0, 1] }),
    tube([[-4.95, 1.9, 0, 0.2, 0.025], [-5.2, 1.35, 0, 0.12, 0.02]], { colour: blue, up: [0, 0, 1] }),
    wing([-4.4, 1.93, 0], 0.75, 0.36, 0.28, 0.02, 0.05, 0, blue), wing([-4.4, 1.93, 0], -0.75, 0.36, 0.28, 0.02, 0.05, 0, blue),
    ...[-1, 1].flatMap((z) => [
      tube([[-1.35, 0.05, z * 0.98, 0.04], [1.3, 0.05, z * 0.98, 0.04], [1.62, 0.13, z * 0.98, 0.035], [1.78, 0.28, z * 0.98, 0.02]], { colour: dark }),
      limb([0.75, 0.82, z * 0.3], [0.8, 0.06, z * 0.98], 0.035, 0.032, dark), limb([-0.7, 0.9, z * 0.3], [-0.75, 0.06, z * 0.98], 0.035, 0.032, dark),
    ]),
  ])
  const canopy = joint(root, [0, 0, 0], [tube([[-0.28, 1.68, 0, 0.55, 0.4], [0.25, 1.6, 0, 0.61, 0.46], [0.85, 1.38, 0, 0.55, 0.42], [1.35, 1.17, 0, 0.42, 0.28], [1.66, 1.05, 0, 0.24, 0.14]], { colour: 0x10181f, sides: 18 })], glassOf)
  const main = spinner(root, [-0.25, 2.64, 0], 5, 2, 0.24, 'y')
  const tail = spinner(root, [-5.05, 2.0, 0.16], 0.72, 2, 0.12, 'z')
  return {
    root,
    pose(s, dt) {
      const v = s.grounded && s.effort < 0.2 ? 9 : 42 + s.effort * 12
      main.turn(v, dt)
      tail.turn(v * 1.6, dt)
    },
    inside: (on) => { hull.visible = canopy.visible = !on },
  }
}

const plane = (): Figure => {
  const root = new THREE.Group(), white = 0xe2e0d8, red = 0x9e2a1f, dark = 0x2c2e32
  const hull = joint(root, [0, 0, 0], [
    tube([[2.3, 1.22, 0, 0.3, 0.3], [2.05, 1.24, 0, 0.44, 0.42], [1.2, 1.3, 0, 0.52, 0.5], [0.4, 1.4, 0, 0.56, 0.62], [-0.7, 1.42, 0, 0.54, 0.6], [-1.8, 1.42, 0, 0.36, 0.38], [-3.6, 1.5, 0, 0.16, 0.2], [-4.9, 1.58, 0, 0.05, 0.1]], { colour: white, belly: red, sides: 18 }),
    tube([[-3.7, 1.62, 0, 0.6, 0.05], [-4.5, 2.3, 0, 0.42, 0.045], [-4.85, 2.85, 0, 0.28, 0.03]], { colour: red, up: [0, 0, 1] }),
    wing([-4.45, 1.68, 0], 1.7, 0.85, 0.6, 0.045, 0.15, 0, white), wing([-4.45, 1.68, 0], -1.7, 0.85, 0.6, 0.045, 0.15, 0, white),
    ...[-1, 1].flatMap((z) => [
      wing([0.35, 2.06, 0], z * 5.4, 1.6, 1.1, 0.1, 0.12, 0.16, white),
      tube([[0.22, 2.2, z * 5.0, 0.54, 0.07], [0.21, 2.22, z * 5.42, 0.44, 0.05]], { colour: red }),
      limb([0.35, 1.0, z * 0.46], [0.4, 2.09, z * 2.5], 0.035, 0.03, white),
      limb([0.0, 0.95, z * 0.4], [-0.15, 0.3, z * 1.1], 0.05, 0.03, white),
      tube([[0.28, 0.3, z * 1.12, 0.03, 0.05], [0.05, 0.32, z * 1.12, 0.09, 0.15], [-0.25, 0.32, z * 1.12, 0.09, 0.14], [-0.55, 0.38, z * 1.12, 0.02, 0.04]], { colour: red }),
    ]),
    limb([1.75, 0.95, 0], [1.8, 0.28, 0], 0.045, 0.035, dark),
  ])
  const canopy = joint(root, [0, 0, 0], [tube([[1.05, 1.62, 0, 0.36, 0.1], [0.72, 1.74, 0, 0.47, 0.28], [0.2, 1.8, 0, 0.515, 0.3], [-0.6, 1.78, 0, 0.5, 0.28], [-1.25, 1.7, 0, 0.34, 0.16]], { colour: 0x121a20, sides: 18 })], glassOf)
  const wheels = [joint(root, [1.8, 0.2, 0], [wheel(0.2, 0.13)]), joint(root, [-0.15, 0.22, -1.12], [wheel(0.22, 0.15)]), joint(root, [-0.15, 0.22, 1.12], [wheel(0.22, 0.15)])]
  joint(root, [2.3, 1.22, 0], [tube([[0, 0, 0, 0.2], [0.18, 0, 0, 0.15], [0.32, 0, 0, 0.03]], { colour: red })])
  const prop = spinner(root, [2.44, 1.22, 0], 0.98, 2, 0.16, 'x')
  let rolled = 0
  return {
    root,
    pose(s, dt) {
      prop.turn(14 + s.lever * 60, dt)
      if (s.grounded) rolled += s.speed * dt
      for (const w of wheels) w.rotation.z = -rolled / 0.21
    },
    inside: (on) => { canopy.visible = !on; hull.visible = !on },
  }
}

let burn: THREE.MeshBasicMaterial | null = null
const flame = () => (burn ??= new THREE.MeshBasicMaterial({ color: 0xffa24a, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }))

let coreMat: THREE.MeshBasicMaterial | null = null
const flameCore = () => (coreMat ??= new THREE.MeshBasicMaterial({ color: 0xbcd6ff, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }))

const jet = (): Figure => {
  const root = new THREE.Group(), grey = 0x7d858c, pale = 0xaab1b6, dark = 0x2a2d31
  const hull = joint(root, [0, 0, 0], [
    tube([[8, 1.95, 0, 0.03, 0.03], [7.2, 1.97, 0, 0.2, 0.2], [5.6, 2.02, 0, 0.45, 0.45], [3.8, 2.12, 0, 0.62, 0.68], [1.4, 2.12, 0, 0.8, 0.72], [-2.5, 2.1, 0, 0.95, 0.62], [-5.6, 2.1, 0, 0.8, 0.52], [-6.6, 2.1, 0, 0.55, 0.42]], { colour: grey, belly: pale, sides: 20 }),
    ...[-1, 1].flatMap((z) => [
      tube([[2.9, 1.85, z * 0.95, 0.32, 0.42], [1.5, 1.86, z * 1.0, 0.38, 0.45], [-2.6, 1.95, z * 0.9, 0.42, 0.46], [-6.2, 2.05, z * 0.62, 0.46, 0.46]], { colour: grey, belly: pale }),
      tube([[2.95, 1.85, z * 0.95, 0.26, 0.36], [2.98, 1.85, z * 0.95, 0.25, 0.35]], { colour: 0x0a0b0c }),
      tube([[-6.1, 2.05, z * 0.6, 0.46], [-7.2, 2.05, z * 0.6, 0.36], [-7.3, 2.05, z * 0.6, 0.3]], { colour: dark }),
      wing([-1.3, 2.05, z * 0.9], z * 4.2, 5.6, 1.4, 0.13, 2.4, -0.05, grey, pale),
      wing([-5.6, 2.05, z * 0.8], z * 2.3, 2.3, 0.9, 0.07, 1.3, 0, grey, pale),
      tube([[-4.4, 2.4, z * 0.95, 1.25, 0.07], [-5.6, 3.7, z * 1.3, 0.75, 0.05], [-6.1, 4.35, z * 1.48, 0.4, 0.035]], { colour: grey, up: [0, 0, 1] }),
    ]),
  ])
  const gear = joint(root, [0, 1.6, 0], [limb([4.6, 0, 0], [4.7, -1.25, 0], 0.07, 0.05, pale), ...[-1, 1].map((z) => limb([-1.6, 0, z * 1.0], [-1.6, -1.2, z * 1.35], 0.08, 0.06, pale))])
  for (const at of [[4.7, 0.3, 0], [-1.6, 0.38, -1.4], [-1.6, 0.38, 1.4]] as [number, number, number][]) joint(gear, [at[0], at[1] - 1.6, at[2]], [wheel(at[1], 0.2)])
  const canopy = joint(root, [0, 0, 0], [tube([[5.4, 2.42, 0, 0.12, 0.06], [4.8, 2.58, 0, 0.34, 0.24], [3.9, 2.72, 0, 0.42, 0.36], [2.9, 2.72, 0, 0.38, 0.28], [1.9, 2.68, 0, 0.12, 0.08]], { colour: 0x1a1408, sides: 16 })], glassOf)
  const flames = [-0.6, 0.6].map((z) => {
    const g = joint(root, [-7.2, 2.05, z])
    g.add(new THREE.Mesh(new THREE.ConeGeometry(0.3, 3.2, 14, 1, true).rotateZ(Math.PI / 2).translate(-1.6, 0, 0), flame()))
    // the burner's own: a white-blue core inside it, there only while it is lit
    const core = new THREE.Mesh(new THREE.ConeGeometry(0.2, 2.1, 12, 1, true).rotateZ(Math.PI / 2).translate(-1.05, 0, 0), flameCore())
    core.name = 'core'
    g.add(core)
    return g
  })
  let hot = 0, down = 1
  return {
    root,
    pose(s, dt, t) {
      // the wheels go up behind it as it leaves the ground
      down = s.grounded ? 1 : Math.max(0, down - dt * 0.6)
      gear.scale.y = Math.max(0.01, down)
      gear.visible = down > 0
      hot += ((s.lit ? 1.7 : 0.12 + s.lever * 0.22) - hot) * Math.min(1, dt * (s.lit ? 7 : 3))
      for (const f of flames) {
        f.scale.set(hot * (0.9 + 0.1 * Math.sin(t * 60)), 0.5 + Math.min(1, hot) * 0.5, 0.5 + Math.min(1, hot) * 0.5)
        f.getObjectByName('core')!.visible = hot > 0.6
      }
    },
    inside: (on) => { hull.visible = canopy.visible = !on },
  }
}

const ornithopter = (): Figure => {
  const root = new THREE.Group(), wood = 0x7a5532, cloth = 0xd8c9a3, dark = 0x33302c
  joint(root, [0, 0, 0], [
    limb([1.7, 0.75, 0], [-2.4, 1.05, 0], 0.045, 0.03, wood), limb([0.9, 0.6, 0], [0.25, 1.75, 0], 0.035, 0.03, wood), limb([-0.7, 0.75, 0], [0.25, 1.75, 0], 0.035, 0.03, wood),
    block(0.42, 0.05, 0.4, [-0.12, 0.72, 0], dark), block(0.05, 0.45, 0.38, [-0.36, 0.95, 0], dark, [0, 0, 0.18]),
    ...[-1, 1].flatMap((z) => [limb([0.7, 0.62, 0], [0.75, 0.14, z * 0.75], 0.03, 0.025, wood), limb([-0.7, 0.75, 0], [-0.7, 0.14, z * 0.75], 0.03, 0.025, wood), tube([[1.15, 0.12, z * 0.75, 0.03], [0.95, 0.05, z * 0.75, 0.035], [-1, 0.05, z * 0.75, 0.035]], { colour: wood })]),
  ])
  const tail = joint(root, [-2.2, 1.04, 0], [wing([-0.35, 0, 0], 0.95, 1.2, 0.7, 0.02, 0.55, 0.05, cloth), wing([-0.35, 0, 0], -0.95, 1.2, 0.7, 0.02, 0.55, 0.05, cloth)])
  const inner: THREE.Group[] = [], outer: THREE.Group[] = []
  for (const z of [-1, 1]) {
    const a = joint(root, [0.2, 1.72, z * 0.12], [wing([-0.35, 0, 0], z * 2.3, 1.5, 1.45, 0.025, 0, 0, cloth), limb([0.38, 0.02, 0], [0.36, 0.02, z * 2.3], 0.035, 0.028, wood)])
    const b = joint(a, [0, 0, z * 2.3], [wing([-0.35, 0, 0], z * 2.7, 1.45, 0.35, 0.02, 0.55, 0, cloth), limb([0.36, 0.02, 0], [-0.25, 0.02, z * 2.7], 0.028, 0.012, wood)])
    inner.push(a); outer.push(b)
  }
  const p = pilot(root, [-0.12, 0.76, 0])
  let work = 0, beat = 0
  return {
    root,
    pose(s, dt) {
      work += ((s.grounded && s.speed < 0.5 ? 0 : 0.18 + s.effort * 0.82) - work) * Math.min(1, dt * 4)
      // the drawn beat runs with the flight model's own, whose downstroke is its first half
      beat = s.phase
      const up = Math.cos(beat * TAU), lag = Math.cos(beat * TAU - 0.9)
      for (const [i, z] of [-1, 1].entries()) {
        inner[i].rotation.x = -z * (0.12 + up * 0.55 * work)
        outer[i].rotation.x = -z * (-0.1 + lag * 0.5 * work)
        outer[i].rotation.z = Math.sin(beat * TAU) * 0.22 * work
      }
      tail.rotation.z = -s.pitch * 0.4
      tail.rotation.x = s.roll * 0.5
    },
    ...seat(p.root, p),
  }
}

const drone = (): Figure => {
  const root = new THREE.Group(), dark = 0x26282c
  joint(root, [0, 0, 0], [
    tube([[0.24, 0.2, 0, 0.05, 0.03], [0.16, 0.21, 0, 0.1, 0.055], [-0.14, 0.21, 0, 0.1, 0.05], [-0.22, 0.21, 0, 0.05, 0.03]], { colour: 0xc9ccce }),
    ball([0.2, 0.13, 0], 0.045, 0.045, 0.045, dark),
    ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].flatMap(([x, z]) => [limb([x * 0.08, 0.21, z * 0.06], [x * 0.3, 0.23, z * 0.3], 0.02, 0.016, dark), tube([[x * 0.3, 0.2, z * 0.3, 0.028], [x * 0.3, 0.27, z * 0.3, 0.026]], { colour: dark }), limb([x * 0.12, 0.19, z * 0.08], [x * 0.15, 0.01, z * 0.17], 0.011, 0.011, dark)]),
  ])
  const props = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => spinner(root, [x * 0.3, 0.28, z * 0.3], 0.19, 2, 0.035, 'y'))
  return { root, pose: (s, dt) => { for (const p of props) p.turn(s.grounded && s.effort < 0.2 ? 0 : 60, dt) }, inside: (on) => { root.visible = !on } }
}

const ufo = (): Figure => {
  const root = new THREE.Group(), steel = 0x9da4aa
  const disc = (r: Ring[]) => tube(r, { colour: steel, sides: 40 })
  const hull = joint(root, [0, 0, 0], [
    disc([[0, 0.75, 0, 0.7], [0, 0.85, 0, 1.6], [0, 1.15, 0, 3.4], [0, 1.27, 0, 3.6], [0, 1.4, 0, 3.35], [0, 1.75, 0, 1.7], [0, 1.85, 0, 1.3]]),
    ...[0, 1, 2].flatMap((i) => { const a = (i / 3) * TAU, x = Math.cos(a), z = Math.sin(a); return [limb([x * 1.3, 0.9, z * 1.3], [x * 1.8, 0.08, z * 1.8], 0.07, 0.05, 0x4a4e53), tube([[x * 1.8, 0, z * 1.8, 0.24], [x * 1.8, 0.09, z * 1.8, 0.18]], { colour: 0x4a4e53 })] }),
  ])
  const dome = joint(root, [0, 0, 0], [tube([[0, 1.8, 0, 1.28], [0, 2.2, 0, 1.12], [0, 2.55, 0, 0.72], [0, 2.7, 0, 0.2]], { colour: 0x14303a, sides: 28 })], glassOf)
  const lamps = joint(root, [0, 1.12, 0])
  lamps.add(new THREE.Mesh(merge(Array.from({ length: 12 }, (_, i) => ball([Math.cos((i / 12) * TAU) * 3.1, 0, Math.sin((i / 12) * TAU) * 3.1], 0.13, 0.08, 0.13, 0xffffff))), new THREE.MeshBasicMaterial({ color: 0x8affc8 })))
  return { root, pose: (_s, dt) => { lamps.rotation.y += dt * 1.4 }, inside: (on) => { hull.visible = dome.visible = lamps.visible = !on } }
}

export const FIGURES: Record<string, () => Figure> = { person, motorcycle, helicopter, plane, jet, ornithopter, drone, ufo, ...ROLLERS, ...BOATS, ...ANIMALS }
