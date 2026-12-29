// The small plants: what each one is drawn with and how its cards are arranged.
//
// Shrubs and saplings are grown by treegen.ts like any tree. Everything with no wood (grass clumps,
// ferns, flowers, weeds, fallen leaves) is a TUFT: a handful of bent cards round one foot, in random
// order like a crown, so the same shader thins them with distance (lodmath.ts).
import * as THREE from 'three'
import { FLOWER, LEAF, rng, shoot, WOOD, type Painter, type TwigSpec } from './leafatlas'
import type { LeafShape } from './leafshapes'
import { BUCKETS } from './lodmath'
import type { Colours } from './palette'
import type { Plant, TreeForm } from './treegen'

type Rnd = () => number

/** `n` blades from the foot of a card, each its own height, width, lean and curl; some carry a head */
function blades(p: Painter, rnd: Rnd, o: { n: number; h: number; w: number; curl: number; heads?: number; head?: 'panicle' | 'spike' }, broad = 0.36) {
  const list = Array.from({ length: o.n }, () => ({ z: rnd(), h: o.h * (0.35 + 0.65 * Math.sqrt(rnd())) }))
  list.sort((a, b) => b.h - a.h)
  list.forEach((l, i) => {
    const x = (rnd() - 0.5) * o.h * broad
    const lean = (x / o.h) * (0.54 / broad) + (rnd() - 0.5) * 0.5
    const curl = Math.sign(lean || 1) * o.curl * (0.2 + rnd() * rnd() * 1.6)
    // back blades are the tall ones and stand in the others' shade
    const shade = 0.38 + 0.5 * (i / list.length) + (rnd() - 0.5) * 0.14
    p.line(shoot(x, 0, lean * 0.6, l.h * 0.95, curl, rnd, 8), o.w * (0.6 + rnd() * 0.8), o.w * 0.12, shade, rnd(), LEAF, 0.6)
  })
  for (let k = 0; k < (o.heads ?? 0); k++) {
    const x = (rnd() - 0.5) * o.h * 0.25
    const s = shoot(x, 0, (x / o.h) * 1.2 + (rnd() - 0.5) * 0.35, o.h * (0.86 + rnd() * 0.12), (rnd() - 0.5) * 0.5, rnd, 12)
    p.line(s, 0.0035, 0.0018, 0.75, 0.9 + rnd() * 0.1, LEAF, 0.2)
    for (let j = 7; j <= 12; j++) {
      const [sx, sy] = s[j], f = (j - 7) / 5
      if (o.head === 'spike') { for (let q = 0; q < 5; q++) p.dot(sx + (rnd() - 0.5) * 0.012, sy - rnd() * o.h * 0.06, 0.004, 0.7 + rnd() * 0.3, 0.95, LEAF); continue }
      for (const sd of [-1, 1]) {
        const b = shoot(sx, sy, sd * (0.55 + rnd() * 0.5), o.h * 0.13 * (1 - f * 0.7), sd * 0.7, rnd, 4)
        p.line(b, 0.0014, 0.001, 0.8, 1, LEAF, 0.3)
        for (const [bx, by] of b.slice(1)) for (let q = 0; q < 2; q++) p.dot(bx + (rnd() - 0.5) * 0.01, by + (rnd() - 0.5) * 0.01, 0.0032, 0.7 + rnd() * 0.3, 0.85 + 0.15 * rnd(), LEAF)
      }
    }
  }
}

/** a leafy stem with a flower head on top */
function stem(p: Painter, rnd: Rnd, h: number, shape: LeafShape, leaf: number, bloom: 'plume' | 'daisy' | 'umbel' | 'none') {
  const s = shoot((rnd() - 0.5) * h * 0.2, 0, (rnd() - 0.5) * 0.35, h * (bloom === 'none' ? 0.8 : 0.72), (rnd() - 0.5) * 0.4, rnd, 14)
  p.line(s, 0.007, 0.003, 0.5, 0.3, LEAF, 0.1)
  for (let j = 1; j < 14; j++) for (const sd of rnd() < 0.6 ? [-1, 1] : [rnd() < 0.5 ? -1 : 1]) {
    p.leaf(shape, s[j][0], s[j][1], sd * (0.85 + rnd() * 0.6), leaf * (1.15 - j / 18) * (0.7 + rnd() * 0.5), rnd() * 0.6, 0.45 + rnd() * 0.4, rnd(), sd * 0.1)
  }
  const [tx, ty] = s[14]
  if (bloom === 'plume') for (let k = 0; k < 9; k++) {
    const b = shoot(tx, ty - k * h * 0.012, (k % 2 ? 1 : -1) * (0.4 + rnd() * 0.7), h * 0.17 * (1 - k / 14), (k % 2 ? 1 : -1) * 0.9, rnd, 9)
    p.line(b, 0.002, 0.001, 0.6, 0.3, LEAF)
    for (const [x, y] of b) for (let q = 0; q < 3; q++) p.dot(x + (rnd() - 0.5) * 0.014, y + rnd() * 0.014, 0.0038, 0.35 + rnd() * 0.65, rnd(), FLOWER)
  }
  if (bloom === 'daisy') for (let k = 0; k < 7; k++) {
    const x = tx + (rnd() - 0.5) * h * 0.24, y = ty + rnd() * h * 0.18
    p.line([[tx, ty - 0.03], [x, y]], 0.002, 0.0015, 0.5, 0.3, LEAF)
    for (let q = 0; q < 12; q++) { const a = (q / 12) * 6.28; p.leaf('elliptic', x, y, a, 0.017, 0, 0.75 + rnd() * 0.25, rnd(), 0, FLOWER, false) }
    p.dot(x, y, 0.0055, 0.2, 0.9, FLOWER)
  }
  if (bloom === 'umbel') for (let k = 0; k < 24; k++) {
    const a = -1.1 + (k / 23) * 2.2, x = tx + Math.sin(a) * h * 0.13, y = ty + h * 0.06 + Math.cos(a) * h * 0.06
    p.line([[tx, ty], [x, y]], 0.0016, 0.001, 0.6, 0.3, LEAF)
    for (let q = 0; q < 6; q++) p.dot(x + (rnd() - 0.5) * 0.022, y + (rnd() - 0.5) * 0.012, 0.005, 0.7 + rnd() * 0.3, rnd(), FLOWER)
  }
}

/** leaves lying on the ground, seen from above */
function fallen(p: Painter, rnd: Rnd, shapes: LeafShape[], C: number, n: number, len: number) {
  for (let k = 0; k < 5; k++) p.line(shoot((rnd() - 0.5) * C * 0.8, C * (0.1 + 0.7 * rnd()), rnd() * 6.28, C * (0.1 + 0.2 * rnd()), rnd() - 0.5, rnd, 5), 0.008, 0.003, 0.3 + rnd() * 0.3, 0.5, WOOD)
  for (let i = 0; i < n; i++) {
    // thinner toward the rim, so patches run into one another
    const r = Math.sqrt(rnd()) * 0.46 * C * (0.55 + 0.45 * rnd()), a = rnd() * 6.28
    p.leaf(shapes[Math.floor(rnd() * shapes.length)], Math.cos(a) * r, C * 0.5 + Math.sin(a) * r, rnd() * 6.28, len * (0.6 + rnd() * 0.6), rnd() * rnd() * 0.9, 0.3 + 0.55 * (i / n) + (rnd() - 0.5) * 0.2, rnd(), (rnd() - 0.5) * 0.5)
  }
}

const four = (f: (p: Painter, rnd: Rnd, k: number) => void) => [0, 1, 2, 3].map((k) => (p: Painter, rnd: Rnd) => f(p, rnd, k))

/** the roadside sward's four clumps (world/grass.ts), in a unit card */
export const SWARD: TwigSpec = { kind: 'plant', card: 1, leaf: 0, count: 0, paint: four((p, r, k) => blades(p, r, k === 0 ? { n: 90, h: 0.8, w: 0.012, curl: 1.4 } : { n: 80, h: 0.95, w: 0.012, curl: 0.7 + 0.35 * k, heads: k, head: k === 2 ? 'spike' : 'panicle' }, 0.8)) }

export interface Tuft { kind: 'tuft'; cards: number; lean: [number, number]; spread: number; segs: number; bow: number; flat?: boolean }
export interface Small {
  id: string
  twig: TwigSpec
  build: Tuft | { kind: 'grown'; form: TreeForm }
  colours: Colours
  evergreen: boolean
  leaf: 'oak' | 'ash' | 'aspen' | 'pine' | 'live'
  /** height range of an instance, metres */
  tall: [number, number]
  /** pixels a metre where it begins to melt into the ground, and where it is gone */
  gone: [number, number]
  shadow: 'near' | 'far' | 'none'
}

const shrub = (f: Partial<TreeForm>): TreeForm => ({ height: 1.9, trunk: 0.022, base: 0.12, crown: 1.05, profile: 'dome', fork: 0.3, limbs: 15, angle: [48, 16], lift: 0.1, gnarl: 1.2, subs: 4, subLength: 0.5, cards: 900, hang: 0.1, flare: 0.1, buttress: 0, stems: 5, twigs: 3, ...f })
const STRAW: Colours['leaf'] = [0x55702f, 0x74823f, 0x9a9350, 0xb9a568]

export const SMALL: Small[] = [
  { id: 'tall-grass', evergreen: false, leaf: 'oak', tall: [0.55, 1.15], gone: [46, 15], shadow: 'near',
    twig: { kind: 'plant', card: 1, leaf: 0, count: 0, paint: four((p, r, k) => blades(p, r, { n: 46, h: 0.96, w: 0.0085, curl: 0.9, heads: k < 2 ? 3 : k === 2 ? 1 : 0, head: k ? 'panicle' : 'spike' })) },
    build: { kind: 'tuft', cards: 9, lean: [0.05, 0.5], spread: 0.16, segs: 2, bow: 0.25 },
    colours: { leaf: [0x4b6a2a, 0x638037, 0x7f9047, 0xa89a58], autumn: STRAW, wood: [0x4a4030, 0x8a7a58, 0x9a8a66] } },
  { id: 'short-grass', evergreen: false, leaf: 'oak', tall: [0.16, 0.42], gone: [60, 24], shadow: 'none',
    twig: { kind: 'plant', card: 0.42, leaf: 0, count: 0, paint: four((p, r) => blades(p, r, { n: 44, h: 0.4, w: 0.0062, curl: 1.5 })) },
    build: { kind: 'tuft', cards: 7, lean: [0.1, 0.8], spread: 0.17, segs: 2, bow: 0.3 },
    colours: { leaf: [0x42652a, 0x547a35, 0x6b8c42, 0x8f9a54], autumn: [0x4b6a2e, 0x64803a, 0x868c48, 0xa89a5c], wood: [0x4a4030, 0x8a7a58, 0x9a8a66] } },
  { id: 'goldenrod', evergreen: false, leaf: 'oak', tall: [0.6, 1.2], gone: [50, 18], shadow: 'near',
    twig: { kind: 'plant', card: 1, leaf: 0, count: 0, paint: four((p, r) => { for (let i = 0; i < 3; i++) stem(p, r, 0.92, 'lanceolate', 0.13, 'plume') }) },
    build: { kind: 'tuft', cards: 5, lean: [0, 0.3], spread: 0.16, segs: 2, bow: 0.1 },
    colours: { leaf: [0x3f5f2b, 0x4f7034, 0x67823f, 0x8a8f4c], autumn: [0x52682e, 0x6c7a38, 0x8a8542, 0x8a6f3c], flower: 0xc9a22a, wood: [0x4a4030, 0x8a7a58, 0x9a8a66] } },
  { id: 'aster', evergreen: false, leaf: 'oak', tall: [0.4, 0.8], gone: [56, 22], shadow: 'near',
    twig: { kind: 'plant', card: 0.8, leaf: 0, count: 0, paint: four((p, r, k) => { for (let i = 0; i < 4; i++) stem(p, r, 0.72, 'lanceolate', 0.07, k === 3 ? 'umbel' : 'daisy') }) },
    build: { kind: 'tuft', cards: 5, lean: [0, 0.45], spread: 0.18, segs: 2, bow: 0.12 },
    colours: { leaf: [0x41602c, 0x537336, 0x6c8644, 0x8f9452], autumn: [0x526a30, 0x6f7e3a, 0x8c8846, 0x94783f], flower: 0xb9b0d2, wood: [0x4a4030, 0x8a7a58, 0x9a8a66] } },
  { id: 'weed', evergreen: false, leaf: 'ash', tall: [0.3, 0.75], gone: [56, 22], shadow: 'near',
    twig: { kind: 'plant', card: 0.7, leaf: 0, count: 0, paint: four((p, r, k) => { for (let i = 0; i < 4; i++) stem(p, r, 0.66, k % 2 ? 'ovate' : 'heart', 0.12, 'none') }) },
    build: { kind: 'tuft', cards: 7, lean: [0.05, 0.7], spread: 0.16, segs: 2, bow: 0.2 },
    colours: { leaf: [0x35582a, 0x456a33, 0x5b7f3f, 0x7c9a50], autumn: [0x4c6a30, 0x68803a, 0x90873f, 0x8a5c34], wood: [0x4a4030, 0x8a7a58, 0x9a8a66] } },
  { id: 'fern', evergreen: false, leaf: 'oak', tall: [0.35, 0.75], gone: [50, 20], shadow: 'near',
    twig: { kind: 'pinnate', shape: 'round', card: 0.85, leaf: 0.17, count: 24 },
    build: { kind: 'tuft', cards: 13, lean: [0.35, 1.15], spread: 0.03, segs: 4, bow: 0.95 },
    colours: { leaf: [0x3d6a2c, 0x4d7d35, 0x639341, 0x82aa54], autumn: [0x5f7d34, 0x88913d, 0xa98d42, 0x94683a], wood: [0x4a3a28, 0x7a6244, 0x8a7050] } },
  { id: 'spicebush', evergreen: false, leaf: 'aspen', tall: [1.1, 2.6], gone: [34, 13], shadow: 'far',
    twig: { kind: 'broad', shape: 'elliptic', card: 0.46, leaf: 0.085, count: 17, spread: 55, droop: 0.2 },
    build: { kind: 'grown', form: shrub({}) },
    colours: { leaf: [0x3f652b, 0x507735, 0x688c43, 0x86a355], autumn: [0x647f35, 0x8b8f3a, 0xb09e3c, 0xa0803a], wood: [0x3a332b, 0x7d7264, 0x8e8272] } },
  { id: 'viburnum', evergreen: false, leaf: 'ash', tall: [1, 2.2], gone: [34, 13], shadow: 'far',
    twig: { kind: 'broad', shape: 'ovate', card: 0.42, leaf: 0.07, count: 20, spread: 52, opposite: true, droop: 0.15 },
    build: { kind: 'grown', form: shrub({ height: 1.6, crown: 1.15, stems: 7, limbs: 18 }) },
    colours: { leaf: [0x34562a, 0x446833, 0x597c3f, 0x769250], autumn: [0x5b6c33, 0x7a6a37, 0x8f4b35, 0x6e3038], flower: 0x3b3a5c, wood: [0x3a342e, 0x82786c, 0x938878] } },
  { id: 'laurel', evergreen: true, leaf: 'live', tall: [1, 2.4], gone: [34, 13], shadow: 'far',
    twig: { kind: 'broad', shape: 'elliptic', card: 0.42, leaf: 0.075, count: 26, spread: 62, droop: 0.05 },
    build: { kind: 'grown', form: shrub({ height: 1.8, crown: 1.2, gnarl: 1.8, stems: 4 }) },
    colours: { leaf: [0x2a4522, 0x36532a, 0x476635, 0x638046], wood: [0x3a2c22, 0x7c6654, 0x8d7663] } },
  { id: 'sapling', evergreen: false, leaf: 'ash', tall: [1.8, 4.2], gone: [28, 11], shadow: 'far',
    twig: { kind: 'broad', shape: 'maple', card: 0.5, leaf: 0.095, count: 13, spread: 60, opposite: true, droop: 0.2 },
    build: { kind: 'grown', form: shrub({ height: 3.4, trunk: 0.024, crown: 0.95, profile: 'column', base: 0.22, fork: 0.95, limbs: 16, stems: 1, angle: [66, 34], subs: 3, cards: 650 }) },
    colours: { leaf: [0x3c5c26, 0x4b6d2f, 0x62833d, 0x809a50], autumn: [0x54712f, 0x74803a, 0x9c853c, 0xa3603a], wood: [0x3a3630, 0x8a8278, 0x9b9388] } },
  { id: 'fallen-leaves', evergreen: true, leaf: 'oak', tall: [1.5, 2.5], gone: [40, 13], shadow: 'none',
    twig: { kind: 'plant', card: 1.5, leaf: 0, count: 0, paint: four((p, r, k) => fallen(p, r, k < 2 ? ['whiteoak', 'redoak', 'ovate'] : ['maple', 'tulip', 'ovate', 'redoak'], 1.5, 300, 0.085)) },
    build: { kind: 'tuft', cards: 1, lean: [0, 0], spread: 0, segs: 1, bow: 0, flat: true },
    colours: { leaf: [0x6b5136, 0x8d6c48, 0xa98a5e, 0xb8954f], wood: [0x2c241c, 0x6a5a48, 0x7a6a56] } },
  // what is planted round houses (world/beds.ts); nothing below grows wild
  { id: 'boxwood', evergreen: true, leaf: 'live', tall: [0.6, 1.2], gone: [26, 9], shadow: 'far',
    twig: { kind: 'broad', shape: 'elliptic', card: 0.24, leaf: 0.03, count: 44, spread: 58, droop: 0 },
    build: { kind: 'grown', form: shrub({ height: 1, trunk: 0.014, base: 0.04, crown: 1.1, stems: 7, limbs: 22, subs: 5, cards: 1500, gnarl: 0.8, hang: 0 }) },
    colours: { leaf: [0x24401f, 0x305228, 0x446a33, 0x6b8a48], wood: [0x3a3026, 0x7a6a56, 0x8b7b66] } },
  { id: 'azalea', evergreen: true, leaf: 'live', tall: [0.7, 1.3], gone: [28, 10], shadow: 'far',
    twig: { kind: 'broad', shape: 'elliptic', card: 0.3, leaf: 0.045, count: 30, spread: 64, droop: 0.05 },
    build: { kind: 'grown', form: shrub({ height: 1.1, trunk: 0.016, base: 0.05, crown: 1.25, stems: 6, limbs: 18, subs: 4, cards: 1200, gnarl: 1.5, hang: 0 }) },
    colours: { leaf: [0x2c4a22, 0x3b5d2c, 0x587038, 0x7d5a38], wood: [0x3a2c22, 0x7c6654, 0x8d7663] } },
]

/** Cards round one foot. Same buffers as a crown, no wood. `flat`: one card lying on the ground, 1 m across. */
export function growTuft(t: Tuft, card: number, seed: number): Plant {
  const rnd = rng(seed)
  const N = t.segs
  const nv = t.cards * (N + 1) * 2
  const P = new Float32Array(nv * 3), Q = new Float32Array(nv * 3), O = new Float32Array(nv * 3), U = new Float32Array(nv * 2), A = new Float32Array(nv * 4)
  const I = new Uint32Array(t.cards * N * 6)
  let v = 0, top = 0, rad = 0
  const up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), side = new THREE.Vector3(), p = new THREE.Vector3(), n = new THREE.Vector3()
  for (let c = 0; c < t.cards; c++) {
    const az = c * 2.39996 + rnd() * 0.8
    const out = new THREE.Vector3(Math.cos(az), 0, Math.sin(az))
    let lean = t.lean[0] + (t.lean[1] - t.lean[0]) * ((c + rnd()) / t.cards)
    p.copy(out).multiplyScalar(t.spread * Math.sqrt(rnd()))
    side.set(-out.z, 0, out.x)
    const size = card * (0.75 + 0.35 * rnd())
    const base = v, u0 = (c % 2) * 0.5, v0 = ((c >> 1) % 2) * 0.5, flip = rnd() < 0.5 ? 1 : -1, r = rnd()
    const pts: THREE.Vector3[] = []
    if (t.flat) { p.set(0, 0, 0.5); d.set(0, 0, -1); side.set(1, 0, 0) }
    for (let k = 0; k <= N; k++) {
      if (!t.flat) d.copy(up).multiplyScalar(Math.cos(lean)).addScaledVector(out, Math.sin(lean))
      const h = k / N, w = t.flat ? 0.5 : size * 0.5
      for (const s of [-1, 1]) {
        const x = p.x + side.x * s * w, y = p.y, z = p.z + side.z * s * w
        P.set([x, y, z], v * 3)
        // grass is lit as the turf it stands in: mostly up, a little outward
        n.copy(up).addScaledVector(out, t.flat ? 0 : 0.35 + 0.3 * h).normalize()
        Q.set([n.x, n.y, n.z], v * 3)
        U.set([u0 + (s * flip * 0.5 + 0.5) * 0.5, v0 + h * 0.5], v * 2)
        // the foot of a clump stands in its own shade
        A.set([(c + 0.5) / t.cards, t.flat ? 0.75 : 0.22 + 0.78 * h, t.flat ? 0 : h * 0.8, r], v * 4)
        pts.push(new THREE.Vector3(x, y, z))
        rad = Math.max(rad, Math.hypot(x, z)); top = Math.max(top, y)
        v++
      }
      p.addScaledVector(d, (t.flat ? 1 : size) / N)
      lean += t.bow / N
    }
    // a card shrinks toward its foot, so a thinning clump gets lower and never floats
    const foot = pts[0].clone().add(pts[1]).multiplyScalar(0.5)
    if (t.flat) foot.set(0, 0, 0)
    pts.forEach((q, k) => { q.sub(foot); O.set([q.x, q.y, q.z], (base + k) * 3) })
    for (let k = 0; k < N; k++) I.set([base + k * 2, base + k * 2 + 1, base + k * 2 + 3, base + k * 2, base + k * 2 + 3, base + k * 2 + 2], (c * N + k) * 6)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(P, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(Q, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2))
  g.setAttribute('aOff', new THREE.BufferAttribute(O, 3))
  g.setAttribute('aPlant', new THREE.BufferAttribute(A, 4))
  g.setIndex(new THREE.BufferAttribute(I, 1))
  return { wood: new THREE.BufferGeometry(), leaves: g, woodStart: BUCKETS.map(() => 0), woodPrefix: BUCKETS.map(() => 0), castPrefix: BUCKETS.map(() => 0), castStart: 0, leafPrefix: BUCKETS.map((b) => Math.ceil(t.cards * b) * N * 6), height: Math.max(0.01, t.flat ? 1 : top), radius: rad, cards: t.cards }
}
