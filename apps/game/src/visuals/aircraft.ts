// An aircraft's shape, worked out from the numbers of its kind (flights/kinds.ts). One generator for all of them: a hull,
// wings, tail, engines, gear, and rotors where it has them. Stand-ins: right in size and proportion, plain in detail.
//
// The scene's metres, nose along +x, up +y, right +z. The origin is on the ground between the main wheels.
import type { Kind } from '../flights/kinds'
import { DOES, PAINT, Shape, type Ring, type Section, type V3 } from './aircraftparts'

export type LampSort = 'red' | 'green' | 'white' | 'strobe' | 'beacon' | 'landing'
export interface Lamp { at: V3; sort: LampSort }
export interface Built { shape: Shape; lamps: Lamp[]; /** x of the nose and of the tail */ nose: number; tail: number }

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const DEG = Math.PI / 180

export function build(k: Kind): Built {
  const s = new Shape(), nose = k.length * k.gear, tail = nose - k.length, lamps: Lamp[] = []
  if (k.rotor) helicopter(s, k, nose, lamps)
  else aeroplane(s, k, nose, lamps)
  return { shape: s, lamps, nose, tail }
}

/** half width and half height of the fuselage's middle part */
const halves = (k: Kind): [number, number] => [k.body / 2, (k.tall ?? k.body) / 2]

function fuselage(s: Shape, k: Kind, nose: number): void {
  const [W, H] = halves(k), D = H * 2, big = k.sort === 'airliner' || k.sort === 'regional' || k.sort === 'military', light = k.sort === 'light' || k.sort === 'glider'
  const front = k.sort === 'fighter' ? D * 3 : light ? k.length * 0.2 : D * (big ? 1.35 : 1.9), back = k.sort === 'fighter' ? D * 1.5 : light ? k.length * 0.62 : D * (big ? 2.9 : 2.6)
  const rings: Ring[] = [], L = k.length, single = k.engines.at === 'nose' && light
  // the nose: blunt on an airliner, long on what is fast; its tip hangs under the middle line
  const NOSE = [0, 0.03, 0.1, 0.2, 0.32, 0.45, 0.6, 0.78, 1], power = k.sort === 'fighter' ? 0.8 : big ? 0.52 : 0.62
  for (const t of NOSE) { const r = single ? mix(0.55, 1, Math.min(1, t * 1.3) ** 0.7) * (t === 0 ? 0.3 : 1) : Math.max(0.03, Math.sin((t * Math.PI) / 2) ** (2 * power * 0.72)); rings.push({ x: nose - t * front, w: W * r, h: H * r, y: k.axis - H * 0.2 * (1 - t) ** 2 }) }
  const middle = L - front - back
  if (middle > 0.5) for (let i = 1; i <= 4; i++) rings.push({ x: nose - front - (middle * i) / 4, w: W, h: H, y: k.axis })
  // a freighter with a ramp sweeps up from below; others narrow to a point nearly level with their back
  const ramp = k.sort === 'military' && k.wing.high
  for (const t of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) {
    const r = 1 - (1 - (light ? 0.2 : 0.13)) * t ** (light ? 0.95 : 1.55), w = ramp ? 1 - 0.8 * t ** 2.2 : r
    rings.push({ x: nose - L + back * (1 - t), w: W * w, h: H * r, y: k.axis + (H - H * r) * (light ? 0.35 : 0.72) })
  }
  const sides = light || k.sort === 'fighter' ? 14 : 22
  // the flight deck's glass, by where a patch stands; a light aircraft has a cabin of it
  const glassFrom = nose - front * (light ? 0.75 : k.sort === 'fighter' ? 0.55 : 0.18), glassTo = nose - front * (light ? 1.15 : k.sort === 'fighter' ? 1.05 : 0.5)
  const paintAt = (r: number, side: number): number => {
    const x = (rings[r].x + rings[r + 1].x) / 2, a = ((side + 0.5) / sides) * 360, up = Math.min(a, 360 - a)
    if (light) return x < glassFrom && x > nose - front - L * 0.17 && up > 28 && up < 82 ? PAINT.glass : up > 125 ? PAINT.belly : PAINT.body
    if (k.sort === 'fighter') return PAINT.body
    if (!(k.deck !== undefined && k.deck < 1) && x < glassFrom && x > glassTo && up < 78 && up > (big ? 0 : 12)) return PAINT.glass
    return up > 128 ? PAINT.belly : PAINT.body
  }
  // seat windows: rows in a skin's own measure, drawn by the material
  const pitch = k.sort === 'business' ? 1.1 : 0.53, high = k.sort === 'business' ? 0.42 : 0.36, line = k.axis + H * (k.deck === 1 ? 0.02 : 0.16), from = nose - front * 1.15, seats = k.sort !== 'military' && !light && k.sort !== 'fighter'
  s.hull(rings, sides, paintAt, seats ? (p) => (p[0] > nose - L + back * 0.55 ? [(from - p[0]) / pitch, (p[1] - line) / high] : [0, 99]) : undefined)
  if (k.deck === 1) for (const z of [-1, 1]) { // the upper row of a double-decker
    s.paint = PAINT.glass
    for (let x = from - 1; x > nose - L + back; x -= 1.06) s.box([x, k.axis + H * 0.52, z * W * 0.865], 0.34, 0.4, 0.06)
  } else if (k.deck) { // a hump
    const l = L * k.deck, crown = [[0, 0], [0.04, 0.3], [0.09, 0.62], [0.15, 0.86], [0.24, 1], [0.6, 1], [0.75, 0.9], [0.88, 0.6], [1, 0.2]]
    s.paint = PAINT.body
    s.hull(crown.map(([t, r]) => ({ x: nose - front * 0.3 - l * t, w: W * (0.3 + 0.5 * r), h: H * (0.12 + 0.85 * r), y: k.axis + H * 0.4 })), 20, (r, side) => { const a = ((side + 0.5) / 20) * 360, u = Math.min(a, 360 - a); return r === 2 && u < 72 ? PAINT.glass : PAINT.body })
    s.paint = PAINT.glass
    for (const z of [-1, 1]) for (let x = nose - front * 0.3 - l * 0.26; x > nose - front - l * 0.62; x -= 1.06) s.box([x, k.axis + H * 0.8, z * W * 0.735], 0.32, 0.36, 0.1)
  }
  s.paint = PAINT.body
}

/** the main wing's front edge, depth and height at a share of the half span */
function wingAt(k: Kind, nose: number, t: number): { x: number; y: number; z: number; chord: number } {
  const [W, H] = halves(k), z = (t * k.span) / 2, w = k.wing, rootX = nose - w.x * k.length
  const y0 = k.axis + (w.high ? H * (k.sort === 'light' ? 0.98 : 0.86) : -H * 0.62), out = Math.max(0, z - W * 0.5)
  // with a bend, the inner part's back edge runs nearly straight across
  const bend = 0.36, plain = (u: number) => mix(w.kink ? w.root * 0.76 : w.root, w.tip, u), chord = w.kink && t < bend ? mix(w.root, plain(bend), t / bend) : plain(t)
  return { x: rootX - z * Math.tan(w.sweep * DEG), y: y0 + out * Math.tan(w.dihedral * DEG), z, chord }
}

function wings(s: Shape, k: Kind, nose: number, lamps: Lamp[]): void {
  const jet = !k.engines.prop, thick = (t: number) => mix(jet ? 0.135 : 0.16, 0.1, t), light = k.sort === 'light' || k.sort === 'glider'
  const tipped = { none: 1, blended: 0.955, raked: 0.93, fence: 0.985, split: 0.955 }[k.tips]
  for (const side of [1, -1]) {
    s.paint = light ? PAINT.body : PAINT.wing
    const at = (t: number): Section => { const w = wingAt(k, nose, t); return { at: [w.x, w.y, w.z * side], chord: w.chord, thick: thick(t), up: [0, 1, 0] } }
    const parts: Section[] = [0, 0.12, 0.36, 0.62, 0.85, tipped].map(at), end = parts[parts.length - 1], half = k.span / 2, z0 = half * tipped
    if (k.tips === 'blended' || k.tips === 'split') {
      // up in a curve: the share of the way out, how high, how much is left of the depth
      const tall = half * (k.tips === 'split' ? 0.13 : 0.135)
      for (const [o, h, c, lean] of [[0.5, 0.1, 0.86, 0.35], [0.82, 0.36, 0.66, 0.75], [1, 1, 0.34, 0.95]] as const) parts.push({ at: [end.at[0] - end.chord * 0.18 - h * tall * 0.75, end.at[1] + h * tall, side * mix(z0, half, o)], chord: end.chord * c, thick: 0.09, up: [0, 1 - lean, -side * lean] })
    } else if (k.tips === 'raked') parts.push({ at: [end.at[0] - (half - z0) * 0.85, end.at[1] + (half - z0) * 0.12, side * mix(z0, half, 0.6)], chord: end.chord * 0.7, thick: 0.09, up: [0, 1, 0] }, { at: [end.at[0] - (half - z0) * 1.7, end.at[1] + (half - z0) * 0.22, side * half], chord: end.chord * 0.22, thick: 0.08, up: [0, 1, 0] })
    s.wing(parts)
    if (k.tips === 'split') s.wing([{ at: [end.at[0] - end.chord * 0.25, end.at[1], side * mix(z0, half, 0.5)], chord: end.chord * 0.6, thick: 0.08, up: [0, 0.4, side * 0.9] }, { at: [end.at[0] - end.chord * 0.75, end.at[1] - half * 0.055, side * half * 0.995], chord: end.chord * 0.25, thick: 0.08, up: [0, 0.3, side] }])
    if (k.tips === 'fence') { s.paint = PAINT.tail; for (const up of [1, -1]) s.wing([{ at: [end.at[0] - end.chord * 0.1, end.at[1], side * half * 0.99], chord: end.chord * 0.85, thick: 0.05, up: [0, 0, side] }, { at: [end.at[0] - end.chord * 0.75, end.at[1] + up * half * 0.033, side * half], chord: end.chord * 0.35, thick: 0.05, up: [0, 0, side] }]) }
    const tip = parts[parts.length - 1]
    lamps.push({ at: [end.at[0] - 0.1, end.at[1], side * (half - 0.05)], sort: side > 0 ? 'green' : 'red' }, { at: [tip.at[0] - tip.chord, end.at[1], side * half], sort: 'strobe' })
    // flaps: plates in the wing's back edge, which turn down about their own front edge
    s.paint = PAINT.wing; s.does = DOES.flap
    if (!light) for (const [a, b] of [[0.13, 0.34], [0.37, 0.68]]) {
      const [p, q] = [wingAt(k, nose, a), wingAt(k, nose, b)], edge = (w: typeof p, f: number, d: number): V3 => [w.x - w.chord * f, w.y + w.chord * d, w.z * side]
      const c: [typeof p, number, number][] = [[p, 0.74, -0.008], [q, 0.74, -0.008], [q, 0.985, 0], [p, 0.985, 0]]
      for (const flip of [false, true]) {
        const n = s.pos.length / 3
        for (const [w, f, d] of c) { s.about = edge(w, 0.74, -0.008); s.point(edge(w, f, d), [0, flip ? -1 : 1, 0]) }
        s.index.push(...((side > 0) === flip ? [n, n + 1, n + 2, n, n + 2, n + 3] : [n, n + 2, n + 1, n, n + 3, n + 2]))
      }
    }
    s.does = DOES.stay; s.about = [0, 0, 0]
    if (k.wing.strut) { const w = wingAt(k, nose, 0.52); s.paint = PAINT.body; s.rod([w.x - w.chord * 0.35, w.y - 0.05, w.z * side], [w.x - w.chord * 0.35 - 0.1, k.axis - halves(k)[1] * 0.7, side * halves(k)[0] * 0.8], 0.05) }
  }
  // where wing and hull meet, an airliner has a belly under it
  if (jet && !k.wing.high && k.sort !== 'fighter') {
    const [W, H] = halves(k), w = wingAt(k, nose, 0), l = w.chord * 1.35, x = w.x + w.chord * 0.12
    s.paint = PAINT.belly
    s.hull([0, 0.15, 0.4, 0.7, 0.9, 1].map((t) => { const r = Math.sin(Math.max(0.06, t < 0.4 ? t / 0.4 : (1 - t) / 0.6 + 0.01) * 1.57) ** 0.6; return { x: x - l * t, w: W * 0.98 * r, h: H * 0.5 * r, y: k.axis - H * 0.62 } }), 14)
  }
}

function tailplane(s: Shape, k: Kind, nose: number, lamps: Lamp[]): void {
  const [, H] = halves(k), end = nose - k.length, jet = !k.engines.prop && k.sort !== 'glider', light = k.sort === 'light' || k.sort === 'glider', small = light || k.sort === 'fighter'
  const base = k.axis + H * (light ? 0.35 : 0.72), tall = k.height - base, sweep = jet ? 38 : light ? 28 : 30, T = k.tail === 'T'
  // the fin: about as deep at the root as it is high
  const root = Math.min(k.length * 0.2, tall * (T ? 0.76 : 0.78)), tipC = root * (T ? 0.74 : 0.38), back = end + (jet && !small ? k.length * 0.035 : 0)
  // nothing of it stands out behind the length the maker gives
  const x0 = Math.max(back + root * (T ? 1.12 : 1.02), end + tall * Math.tan(sweep * DEG) + tipC * (T ? 1.35 : 1))
  const fin = (z: number, lean: number, h: number) => {
    s.paint = PAINT.tail
    const top = x0 - h * Math.tan(sweep * DEG)
    s.wing([{ at: [x0 + root * 0.28, base - H * 0.35, z], chord: root * 1.24, thick: 0.09, up: [0, 0, 1] }, { at: [x0, base + h * 0.1, z], chord: root, thick: 0.1, up: [0, 0, 1] }, { at: [top, base + h, z + lean], chord: tipC, thick: 0.1, up: [0, 0, 1] }])
    return top
  }
  let top = 0
  if (k.tail === 'twin') { fin(k.body * 0.55, tall * 0.35, tall); top = fin(-k.body * 0.55, -tall * 0.35, tall) } else top = fin(0, 0, tall)
  const span = k.span * (light ? 0.32 : k.sort === 'fighter' ? 0.55 : T ? 0.33 : jet ? 0.36 : 0.36), chord = T ? tipC * 0.95 : Math.min(root * 0.9, span * (light ? 0.3 : 0.34))
  const y = T ? k.height - 0.1 : k.tail === 'cross' ? base + tall * 0.42 : k.axis + H * (light ? 0.4 : 0.55), x = T ? top + chord * 0.12 : k.tail === 'cross' ? x0 - tall * 0.42 * Math.tan(sweep * DEG) - root * 0.05 : end + chord * (jet ? 1.45 : 1.15), lean = jet ? 33 : light ? 6 : 12
  s.paint = light ? PAINT.body : PAINT.wing
  for (const side of [1, -1]) s.wing([{ at: [x, y, 0], chord, thick: 0.1, up: [0, 1, 0] }, { at: [x - (span / 2) * Math.tan(lean * DEG), y + (T || light ? 0 : span * 0.05), (side * span) / 2], chord: chord * (light ? 0.75 : 0.42), thick: 0.09, up: [0, 1, 0] }])
  lamps.push({ at: [end - 0.05, k.axis + H * 0.6, 0], sort: 'white' }, { at: [nose - k.length * 0.45, k.axis + H * 1.02, 0], sort: 'beacon' }, { at: [nose - k.length * 0.47, k.axis - H * 1.02, 0], sort: 'beacon' })
}

/** one engine, its front's middle at (x, y, z) */
function engine(s: Shape, k: Kind, x: number, y: number, z: number): void {
  const e = k.engines, r = e.d / 2, l = e.l, ring = (t: number, f: number): Ring => ({ x: x - l * t, w: r * f, h: r * f, y, z })
  if (e.prop) {
    s.paint = k.sort === 'military' ? PAINT.body : PAINT.engine
    s.hull([ring(0, 0.45), ring(0.04, 0.8), ring(0.2, 1), ring(0.55, 1), ring(0.85, 0.6), ring(1, 0.12)], 12)
    s.paint = PAINT.metal
    s.hull([ring(-0.13, 0.04), ring(-0.08, 0.28), ring(0.01, 0.46)], 10)
    s.blades([x + l * 0.03, y, z], e.prop, e.blades ?? 3, e.prop * 0.085, 'x')
    return
  }
  s.paint = PAINT.metal
  s.hull([ring(0.07, 0.8), ring(0, 0.88), ring(0, 0.94), ring(0.05, 0.99)], 18)
  s.paint = PAINT.engine
  s.hull([ring(0.05, 0.99), ring(0.2, 1), ring(0.45, 0.98), ring(0.72, 0.83)], 18)
  s.paint = PAINT.metal
  s.hull([ring(0.68, 0.6), ring(0.85, 0.5), ring(1, 0.36)], 14)
  s.hull([ring(0.95, 0.24), ring(1.12, 0.03)], 10)
  s.paint = PAINT.dark
  s.disc([x - l * 0.07, y, z], r * 0.82, 'x', 18)
  s.disc([x - l * 0.72, y, z], r * 0.82, 'x', 18)
  s.disc([x - l * 0.98, y, z], r * 0.34, 'x', 12)
  s.paint = PAINT.metal
  s.hull([ring(-0.0, 0.03), ring(0.07, 0.26)], 10)
}

function engines(s: Shape, k: Kind, nose: number): void {
  const e = k.engines, [W, H] = halves(k), light = k.sort === 'light'
  if (e.at === 'nose') {
    if (!e.prop) return
    s.paint = PAINT.metal
    s.hull([0.22, 0.12, 0].map((t, i) => ({ x: nose + t * k.body, w: W * [0.03, 0.2, 0.3][i], h: H * [0.03, 0.2, 0.3][i], y: k.axis - H * 0.18 })), 10)
    s.blades([nose + 0.05 * k.body, k.axis - H * 0.18, 0], e.prop, e.blades ?? 2, e.prop * 0.08, 'x')
    return
  }
  if (k.sort === 'fighter') {
    s.paint = PAINT.dark
    s.hull([{ x: nose - k.length + 0.9, w: 0.62, h: 0.62, y: k.axis }, { x: nose - k.length - 0.1, w: 0.46, h: 0.46, y: k.axis }], 14)
    for (const z of [1, -1]) s.box([nose - k.length * 0.36, k.axis - 0.1, z * W * 1.05], 0.12, 0.9, 0.7)
    s.paint = PAINT.body
    for (const z of [1, -1]) s.box([nose - k.length * 0.52, k.axis - 0.1, z * W * 1.02], k.length * 0.31, 0.86, 0.66)
    return
  }
  if (e.at === 'tail') {
    const out = W * 0.86 + e.d * 0.68, y = k.axis + H * 0.42, x = nose - k.length * (k.sort === 'business' ? 0.63 : 0.72)
    for (const z of [1, -1]) {
      engine(s, k, x, y, z * out)
      s.paint = PAINT.body
      s.wing([{ at: [x - e.l * 0.3, y - 0.05, z * W * 0.5], chord: e.l * 0.5, thick: 0.12, up: [0, 1, 0] }, { at: [x - e.l * 0.28, y, z * (out - e.d * 0.4)], chord: e.l * 0.46, thick: 0.12, up: [0, 1, 0] }])
    }
    return
  }
  for (const out of e.out ?? [0.33]) for (const side of [1, -1]) {
    const w = wingAt(k, nose, out), z = w.z * side
    if (e.at === 'over') {
      const y = w.y + e.d * 0.95
      engine(s, k, w.x - w.chord * 0.35, y, z)
      s.paint = PAINT.body
      s.wing([{ at: [w.x - w.chord * 0.3, w.y, z], chord: w.chord * 0.6, thick: 0.1, up: [0, 0, 1] }, { at: [w.x - w.chord * 0.45, y - e.d * 0.4, z], chord: e.l * 0.5, thick: 0.1, up: [0, 0, 1] }])
    } else if (e.at === 'inside') engine(s, k, w.x + e.l * 0.42, w.y + (k.wing.high ? -e.d * 0.18 : e.d * 0.08) - (light ? 0.02 : 0), z)
    else {
      // hung in front of and under the wing; never lower than a hand over the ground
      const x = w.x + e.l * (k.id.startsWith('b7') || k.id.startsWith('b3') ? 0.68 : 0.62), low = e.d / 2 + (k.length < 45 ? 0.45 : 0.75), y = Math.max(low, w.y - e.d * (k.wing.high ? 0.72 : 0.6))
      engine(s, k, x, y, z)
      s.paint = PAINT.wing
      s.wing([{ at: [x - e.l * 0.22, y + e.d * 0.42, z], chord: e.l * 0.75, thick: 0.08, up: [0, 0, 1] }, { at: [w.x + e.l * 0.05, w.y - w.chord * 0.01, z], chord: w.chord * 0.55, thick: 0.06, up: [0, 0, 1] }])
    }
  }
  if (e.n === 3) { // the third in the fin's foot
    const y = k.axis + H + e.d * 0.75, x = nose - k.length * 0.79
    engine(s, k, x, y, 0)
    s.paint = PAINT.tail
    s.hull([{ x: x - e.l * 0.6, w: e.d * 0.42, h: e.d * 0.42, y }, { x: x - e.l * 1.7, w: e.d * 0.3, h: e.d * 0.3, y: y - 0.2 }], 14)
    s.paint = PAINT.body
    s.box([x - e.l * 0.6, k.axis + H * 0.98, 0], e.l * 1.1, e.d * 0.6, 0.6)
  }
}

function gear(s: Shape, k: Kind, nose: number, lamps: Lamp[]): void {
  const [W, H] = halves(k), light = k.sort === 'light' || k.sort === 'glider', heavy = k.length > 46 && k.span > 40, fixed = k.id === 'c172' || k.id === 'p28a' || k.id === 'c208'
  const r = light ? 0.22 : heavy ? 0.66 : k.length > 28 ? 0.55 : 0.34, wide = light ? 0.14 : r * 0.62
  const front = nose - (light ? k.length * 0.13 : Math.max(k.length * 0.09, H * 2 * 0.9)), track = k.sort === 'glider' ? 0 : k.wing.high && !light ? W * 0.95 : light ? k.span * 0.11 : Math.max(W * 1.05, k.span * (heavy ? 0.085 : 0.098))
  s.does = fixed ? DOES.stay : DOES.gear
  const leg = (x: number, z: number, top: V3, rows: number, size: number, twin: boolean) => {
    s.about = top
    s.paint = PAINT.metal
    s.rod(top, [x, size, z], light ? 0.05 : size * 0.24)
    if (rows > 1) s.box([x, size, z], size * 2.3 * (rows - 1), size * 0.3, size * 0.3)
    s.paint = PAINT.dark
    for (let i = 0; i < rows; i++) for (const o of twin ? [-1, 1] : [0]) s.wheel([x + (i - (rows - 1) / 2) * size * 2.25, size, z + o * wide * 0.85], size, wide)
  }
  leg(front, 0, [front - 0.1, k.axis - H * 0.75, 0], 1, r * 0.72, !light && k.length > 18)
  for (const side of track ? [1, -1] : [1]) leg(0, side * track, [light ? 0.1 : 0.25, light && k.wing.high ? k.axis - H * 0.7 : k.axis - H * 0.55, side * (light && k.wing.high ? W * 0.6 : track)], heavy || k.id === 'b752' || k.id === 'b753' || k.id === 'c130' ? (k.id.startsWith('b77') || k.id === 'a35k' ? 3 : 2) : 1, r, !light && k.length > 18)
  if (k.span > 63 && k.engines.n === 4) for (const side of [1, -1]) leg(-r * 2.4, side * W * 0.5, [-r * 2, k.axis - H * 0.7, side * W * 0.5], 2, r, true)
  s.does = DOES.stay; s.about = [0, 0, 0]
  lamps.push({ at: light ? [nose, k.axis - H * 0.4, 0] : [front + 0.3, k.axis - H * 1.15, 0], sort: 'landing' })
  if (!light) for (const side of [1, -1]) { const w = wingAt(k, nose, 0.13); lamps.push({ at: [w.x + 0.1, w.y, side * w.z], sort: 'landing' }) }
}

function aeroplane(s: Shape, k: Kind, nose: number, lamps: Lamp[]): void {
  fuselage(s, k, nose)
  wings(s, k, nose, lamps)
  tailplane(s, k, nose, lamps)
  engines(s, k, nose)
  gear(s, k, nose, lamps)
}

function helicopter(s: Shape, k: Kind, nose: number, lamps: Lamp[]): void {
  const rotor = k.rotor!, L = k.length, W = k.body / 2, y = k.axis, H = Math.min(k.height * 0.27, W * 1.15), end = nose - L, wheels = k.id === 'h60' || k.id === 'h47' || k.id === 'a139'
  const cabin = rotor.tandem ? L : L * (wheels ? 0.6 : 0.46), hub = rotor.tandem ? nose - L * 0.1 : nose - cabin * 0.62, top = k.height - 0.15
  const paintAt = (n: number) => (r: number, side: number) => { const a = ((side + 0.5) / n) * 360, up = Math.min(a, 360 - a); return r >= 1 && r <= (wheels ? 2 : 3) && up > 14 && up < (wheels ? 88 : 112) ? PAINT.glass : up > 130 ? PAINT.belly : PAINT.body }
  if (rotor.tandem) {
    s.hull([[0, 0.05], [0.02, 0.5], [0.07, 0.85], [0.13, 1], [0.8, 1], [0.92, 0.85], [1, 0.6]].map(([t, r]) => ({ x: nose - L * t, w: W * r, h: H * r, y: y - H * 0.15 * (1 - r) })), 16, paintAt(16))
    s.paint = PAINT.body
    for (const [x, h, l] of [[hub, top - 0.9, 2.4], [end + L * 0.1, top, 3.4]]) s.box([x, (y + H * 0.6 + h) / 2, 0], l, h - y - H * 0.6, 1.1)
    s.blades([hub, top - 0.7, 0], rotor.d, rotor.blades, 0.75, 'y'); s.blades([end + L * 0.1, top + 0.2, 0], rotor.d, rotor.blades, 0.75, 'y')
  } else {
    const boom = y + H * 0.45, th = 0.16 * H
    s.hull([...[[0, 0.04], [0.05, 0.42], [0.16, 0.74], [0.32, 0.96], [0.5, 1], [0.72, 0.95], [0.88, 0.66], [1, 0.34]].map(([t, r]) => ({ x: nose - cabin * t, w: W * r, h: H * r, y: mix(y - H * 0.3 * (1 - Math.min(1, t * 3)), boom, Math.max(0, (t - 0.6) / 0.4)) })), { x: mix(nose - cabin, end, 0.5), w: th * 1.5, h: th * 1.7, y: boom + 0.05 }, { x: end + 0.3, w: th, h: th * 1.1, y: boom + 0.15 }], 16, paintAt(16))
    // engine deck and mast
    s.paint = PAINT.body
    s.hull([[0, 0.1], [0.12, 0.75], [0.5, 1], [0.85, 0.8], [1, 0.2]].map(([t, r]) => ({ x: hub + cabin * 0.24 - cabin * 0.56 * t, w: W * 0.62 * r, h: H * 0.36 * r, y: y + H * 1.05 })), 12)
    s.paint = PAINT.metal
    s.rod([hub, y + H, 0], [hub, top, 0], 0.1 + W * 0.05)
    s.blades([hub, top, 0], rotor.d, rotor.blades, rotor.d * 0.038, 'y', 0.05)
    // fin, little wings, tail rotor
    const fin = wheels ? 1.9 : 1.1, foot = boom + 0.1
    s.paint = PAINT.tail
    s.wing([{ at: [end + fin * 0.95, foot - (rotor.shrouded ? fin * 0.8 : fin * 0.45), 0], chord: fin * 0.65, thick: rotor.shrouded ? 0.35 : 0.12, up: [0, 0, 1] }, { at: [end + fin * 0.95, foot, 0], chord: fin * 0.9, thick: rotor.shrouded ? 0.3 : 0.14, up: [0, 0, 1] }, { at: [end + fin * 0.2, foot + fin, 0], chord: fin * 0.55, thick: 0.12, up: [0, 0, 1] }])
    s.paint = PAINT.body
    for (const z of [1, -1]) s.wing([{ at: [end + fin * 1.5, foot, 0], chord: 0.6, thick: 0.1, up: [0, 1, 0] }, { at: [end + fin * 1.5, foot, z * W * 1.1], chord: 0.5, thick: 0.1, up: [0, 1, 0] }])
    const spin = rotor.d * (rotor.shrouded ? 0.1 : 0.19), at: V3 = [end + fin * 0.35, foot + (rotor.shrouded ? -fin * 0.1 : fin * 0.75), rotor.shrouded ? 0.14 : 0.22]
    s.blades(at, spin, rotor.shrouded ? 8 : wheels ? 4 : 2, spin * 0.1, 'z')
  }
  s.paint = PAINT.metal
  if (wheels) for (const [x, z] of [[L * 0.17, W * 1.05], [L * 0.17, -W * 1.05], [rotor.tandem ? -L * 0.3 : -L * 0.42, W * 0.5], [rotor.tandem ? -L * 0.3 : -L * 0.42, -W * 0.5]]) { s.paint = PAINT.metal; s.rod([x, x > 0 || rotor.tandem ? y - H * 0.4 : y + H * 0.42, z * (x > 0 || rotor.tandem ? 0.8 : 0.1)], [x, 0.3, z], 0.08); s.paint = PAINT.dark; s.wheel([x, 0.32, z], 0.32, 0.24) } else for (const z of [1, -1]) {
    const o = W * 1.25 * z, a = nose - cabin * 0.12, b = nose - cabin * 1.02
    s.rod([a, 0.06, o], [b, 0.06, o], 0.05); s.rod([a + 0.3, 0.3, o], [a, 0.06, o], 0.05)
    for (const x of [nose - cabin * 0.38, nose - cabin * 0.78]) s.rod([x, y - H * 0.7, o * 0.45], [x, 0.06, o], 0.05)
  }
  lamps.push({ at: [hub, y, W * 1.1], sort: 'green' }, { at: [hub, y, -W * 1.1], sort: 'red' }, { at: [end, y + H * 0.5, 0], sort: 'white' }, { at: [end + 0.4, k.height * 0.95, 0], sort: 'beacon' }, { at: [nose - 0.5, y - H, 0], sort: 'landing' })
}
