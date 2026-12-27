// The foliage atlas, drawn in code: one square sheet a species, 2 x 2 different twigs.
//
// A card is a TWIG, not a leaf: a real shoot some half a metre long carrying a dozen or more leaves
// at the size that species grows them, so standing under a branch shows leaves and not posters of
// leaves. Two textures come out of one drawing pass:
//
//   main  R shade (veins, folds, order in the spray)   G this leaf's own random number
//         B what it is: 1 leaf, 0.5 flower or fruit, 0 wood        A coverage
//   aux   RG the leaf's normal in the card's plane     B how much light it lets through
//         A the same twig with its leaves gone: the fine wood of a bare crown
//
// NO COLOUR IS BAKED. Shade and the random number go through the species' palette (palette.ts), so
// a season is a palette rewrite, every leaf can turn on its own, and near leaves and far cards
// cannot disagree about colour.
import * as THREE from 'three'
import { traceLeaf, type LeafShape } from './leafshapes'
import { coverage, foliageMips } from './mips'

export interface TwigSpec {
  kind: 'broad' | 'needles' | 'scales' | 'fan' | 'pinnate' | 'plant'
  shape?: LeafShape
  /** metres across the card */
  card: number
  /** leaf (or needle, or leaflet) length, metres */
  leaf: number
  /** leaves on the card */
  count: number
  /** how far leaves stand off the shoot, degrees */
  spread?: number
  /** opposite pairs (maple, dogwood, ash) rather than alternate */
  opposite?: boolean
  /** leaves hang (oak, tulip) 0 … 1 */
  droop?: number
  /** 'plant' cells draw themselves: one painter a cell */
  paint?: ((p: Painter, rnd: () => number) => void)[]
}

export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const b = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)))
export const LEAF = 1, FLOWER = 0.5, WOOD = 0

/** Draws into both canvases at once, in metres, origin at the foot of the card, y up. */
export class Painter {
  readonly main: CanvasRenderingContext2D
  readonly aux: CanvasRenderingContext2D
  private px = 1
  private ox = 0
  private oy = 0
  constructor(main: CanvasRenderingContext2D, aux: CanvasRenderingContext2D) {
    this.main = main
    this.aux = aux
  }

  cell(x: number, y: number, size: number, metres: number) {
    this.px = size / metres
    this.ox = x + size / 2
    this.oy = y + size - 2
    for (const g of [this.main, this.aux]) {
      g.restore()
      g.save()
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.beginPath()
      g.rect(x + 3, y + 3, size - 6, size - 4)
      g.clip()
    }
  }

  /** one stroke through points, tapering from w0 to w1 metres */
  line(pts: [number, number][], w0: number, w1: number, shade: number, rand: number, kind: number, thin = 0) {
    const m = this.main, a = this.aux
    const n = pts.length - 1
    for (const g of [m, a]) { g.setTransform(1, 0, 0, 1, this.ox, this.oy); g.lineCap = 'round' }
    m.strokeStyle = `rgb(${b(shade)},${b(rand)},${b(kind)})`
    for (let i = 0; i < n; i++) {
      const w = Math.max(1.3, (w0 + ((w1 - w0) * i) / n) * this.px)
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]
      const l = Math.hypot(x1 - x0, y1 - y0) || 1
      for (const g of [m, a]) {
        // round across the stroke: a lit and a dark side in the normal map
        if (g === a) g.strokeStyle = `rgb(${b(0.5 + (0.1 * (y1 - y0)) / l)},${b(0.5 - (0.1 * (x1 - x0)) / l)},${b(thin)})`
        g.lineWidth = w
        g.beginPath()
        g.moveTo(x0 * this.px, -y0 * this.px)
        g.lineTo(x1 * this.px, -y1 * this.px)
        g.stroke()
      }
    }
  }

  /** a leaf: foot at (x, y), pointing `ang` from straight up (clockwise), `turn` 0 face-on … 1 edge-on */
  leaf(shape: LeafShape, x: number, y: number, ang: number, len: number, turn: number, shade: number, rand: number, bend = 0, kind = LEAF, veins = true) {
    const L = len * this.px
    const sx = Math.max(0.28, 1 - turn * 0.75)
    const ca = Math.cos(ang), sa = Math.sin(ang)
    for (const g of [this.main, this.aux]) {
      g.setTransform(ca * sx, sa * sx, -sa, ca, this.ox + x * this.px, this.oy - y * this.px)
    }
    for (const side of [-1, 1] as const) {
      // the two halves of a blade fold up from the midrib, so one catches light the other misses
      const s = shade * (side < 0 ? 0.93 : 1.05)
      const g0 = this.main.createLinearGradient(0, 0, 0, -L)
      g0.addColorStop(0, `rgb(${b(s * 0.86)},${b(rand)},${b(kind)})`)
      g0.addColorStop(0.55, `rgb(${b(s)},${b(rand)},${b(kind)})`)
      g0.addColorStop(1, `rgb(${b(s * 0.95)},${b(rand)},${b(kind)})`)
      traceLeaf(this.main, shape, L, side, bend)
      this.main.fillStyle = g0
      this.main.fill()
      this.main.strokeStyle = this.main.fillStyle
      this.main.lineWidth = 0.7
      this.main.stroke()
      // leaf-local tilt, turned into the card's axes
      const tx = -side * 0.34 + turn * 0.3, ty = 0.12
      const nx = tx * ca + ty * sa, ny = -tx * sa + ty * ca
      traceLeaf(this.aux, shape, L, side, bend)
      this.aux.fillStyle = `rgb(${b(0.5 + nx * 0.5)},${b(0.5 + ny * 0.5)},${b(0.86 - turn * 0.2)})`
      this.aux.fill()
    }
    if (!veins || L < 14) return
    const m = this.main, a = this.aux
    m.strokeStyle = `rgba(${b(shade * 1.22)},${b(rand)},${b(kind)},0.75)`
    a.strokeStyle = `rgba(128,140,${b(0.42)},0.8)`
    const palmate = shape === 'maple' || shape === 'sweetgum' || shape === 'sycamore' || shape === 'fan' || shape === 'heart'
    for (const g of [m, a]) {
      g.lineWidth = Math.max(0.8, L * 0.013)
      g.beginPath()
      g.moveTo(0, 0)
      g.quadraticCurveTo(0, -L * 0.5, bend * L * 0.86, -L * 0.93)
      if (palmate) {
        for (const s of [-1, 1]) {
          g.moveTo(0, -L * 0.03); g.lineTo(s * L * 0.38, -L * 0.43)
          g.moveTo(0, -L * 0.03); g.lineTo(s * L * 0.26, -L * 0.07)
        }
      }
      g.stroke()
      g.lineWidth = Math.max(0.6, L * 0.006)
      g.beginPath()
      const nv = palmate ? 3 : 7
      for (let i = 1; i <= nv; i++) {
        const t = palmate ? 0.3 + i * 0.13 : 0.08 + (i / (nv + 1)) * 0.82
        for (const s of [-1, 1]) {
          const r = 0.2 * Math.sin(Math.PI * Math.min(0.95, t + 0.1))
          g.moveTo(bend * t * t * L, -t * L)
          g.lineTo((s * r + bend * t * t) * L, -(t + 0.11) * L)
        }
      }
      g.stroke()
    }
  }

  /** a filled dot: berries, florets, seeds */
  dot(x: number, y: number, r: number, shade: number, rand: number, kind: number, thin = 0.3) {
    for (const g of [this.main, this.aux]) {
      g.setTransform(1, 0, 0, 1, this.ox + x * this.px, this.oy - y * this.px)
      g.beginPath()
      g.arc(0, 0, Math.max(0.9, r * this.px), 0, 6.2832)
    }
    this.main.fillStyle = `rgb(${b(shade)},${b(rand)},${b(kind)})`
    this.main.fill()
    this.aux.fillStyle = `rgb(128,150,${b(thin)})`
    this.aux.fill()
  }
}

/** a bending shoot, `n` points from (x, y) in direction `a` (radians from up) */
export function shoot(x: number, y: number, a: number, len: number, curl: number, rnd: () => number, n = 9): [number, number][] {
  const out: [number, number][] = [[x, y]]
  for (let i = 1; i <= n; i++) {
    x += (Math.sin(a) * len) / n
    y += (Math.cos(a) * len) / n
    a += (curl + (rnd() - 0.5) * 0.35) / n
    out.push([x, y])
  }
  return out
}

/** One line of a bare twig, metres on its card; `rank` 0 the stem, 1 a side shoot, 2 every other one, 3 a spur. */
interface Stroke { pts: [number, number][]; w: number; rank: number }

/** What the leaves hid: the shoots, and the short spurs on them. */
function bareTwig(C: number, shoots: { pts: [number, number][]; w: number }[], r: () => number): Stroke[] {
  const out: Stroke[] = []
  shoots.forEach((t, i) => {
    out.push({ ...t, rank: i === 0 ? 0 : i % 2 ? 1 : 2 })
    const n = t.pts.length - 1, spurs = i === 0 ? 5 : 4
    for (let k = 0; k < spurs; k++) {
      const j = Math.min(n - 1, 1 + Math.floor(((k + r()) / spurs) * (n - 1))), [x, y] = t.pts[j], dir = Math.atan2(t.pts[j + 1][0] - x, t.pts[j + 1][1] - y), sd = k % 2 ? 1 : -1
      out.push({ pts: shoot(x, y, dir + sd * (0.55 + 0.4 * r()), C * (0.09 + 0.12 * r()), -sd * 0.4, r, 4), w: 0.0018, rank: 3 })
    }
  })
  return out
}

/** Trees whose leaves are fronds (hickory, ash, locust) have few and stout shoots under them. */
function stoutTwig(C: number, r: () => number): Stroke[] {
  const main = shoot(0, 0, (r() - 0.5) * 0.25, C * 0.7, (r() - 0.5) * 0.6, r)
  const shoots = [{ pts: main, w: 0.006 }]
  for (let k = 0; k < 5; k++) { const at = main[2 + k], side = k % 2 ? 1 : -1; shoots.push({ pts: shoot(at[0], at[1], side * (0.95 - k * 0.08 + r() * 0.2), C * (0.4 - k * 0.04), -side * 0.5, r, 6), w: 0.0036 }) }
  return bareTwig(C, shoots, r)
}

/**
 * The bare twigs in the alpha of every level of the sheet, each level DRAWN AT ITS OWN SIZE. A line two pixels
 * wide does not survive being shrunk: scaled to keep its area it came out as dots, and a winter crown thirty
 * metres off was a scatter of specks about four thick limbs. A line is never thinner than a pixel here, and as
 * the level gets smaller the finest go first.
 */
function drawBare(twigs: Stroke[][], card: number, chain: { data: Uint8Array; width: number }[]) {
  const c = document.createElement('canvas')
  for (const { data, width: size } of chain) {
    const half = size / 2, px = half / card
    c.width = c.height = Math.max(1, size)
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.lineCap = g.lineJoin = 'round'
    const upTo = half >= 200 ? 3 : half >= 40 ? 2 : half >= 14 ? 1 : 0
    twigs.forEach((twig, k) => {
      const x0 = (k % 2) * half, y0 = k < 2 ? half : 0, edge = Math.min(3, half * 0.05)
      g.save()
      g.beginPath()
      g.rect(x0 + edge, y0 + edge, half - 2 * edge, half - edge)
      g.clip()
      for (const t of twig) {
        if (t.rank > upTo) continue
        const n = t.pts.length - 1
        for (let i = 0; i < n; i++) {
          g.lineWidth = Math.max(1.35, t.w * (1 - (0.55 * i) / n) * px)
          g.beginPath()
          g.moveTo(x0 + half / 2 + t.pts[i][0] * px, y0 + half - t.pts[i][1] * px)
          g.lineTo(x0 + half / 2 + t.pts[i + 1][0] * px, y0 + half - t.pts[i + 1][1] * px)
          g.stroke()
        }
      }
      g.restore()
    })
    const drawn = rows(g, size)
    for (let i = 3; i < drawn.length; i += 4) data[i] = drawn[i]
  }
}

function broad(p: Painter, s: TwigSpec, rnd: () => number, bare?: Stroke[]) {
  const C = s.card
  const main = shoot(0, 0, (rnd() - 0.5) * 0.25, C * 0.74, (rnd() - 0.5) * 0.7, rnd)
  const shoots: { pts: [number, number][]; w: number }[] = [{ pts: main, w: 0.0045 }]
  const NS = 8
  for (let k = 0; k < NS; k++) {
    const at = main[Math.min(8, 1 + Math.floor((k * 8) / NS + rnd()))]
    const side = k % 2 ? 1 : -1
    shoots.push({ pts: shoot(at[0], at[1], side * (1.15 - k * 0.07 + rnd() * 0.3), C * (0.44 - k * 0.028), -side * 0.55, rnd, 6), w: 0.0028 })
  }
  for (const t of shoots) p.line(t.pts, t.w, t.w * 0.5, 0.42, rnd(), WOOD)
  // its own dice, so the leaves stay as they were
  if (bare) bare.push(...bareTwig(C, shoots, rng(Math.round(C * 1000) + s.count)))
  type L = { x: number; y: number; a: number; len: number; turn: number; z: number }
  const leaves: L[] = []
  const spread = ((s.spread ?? 55) * Math.PI) / 180
  const total = Math.round(s.count * 2.6)
  for (let i = 0; i < total; i++) {
    const t = shoots[i % (NS + 1)]
    const n = t.pts.length - 1
    const f = 0.16 + 0.84 * ((Math.floor(i / (NS + 1)) + rnd()) / Math.max(1, total / (NS + 1)))
    const j = Math.min(n - 1, Math.floor(f * n))
    const [x, y] = t.pts[j]
    const dir = Math.atan2(t.pts[j + 1][0] - x, t.pts[j + 1][1] - y)
    const sides = s.opposite && f < 0.9 ? [-1, 1] : [rnd() < 0.5 ? -1 : 1]
    for (const sd of sides) {
      let a = dir + (f > 0.93 ? (rnd() - 0.5) * 0.5 : sd * spread * (0.7 + rnd() * 0.6))
      // a hanging leaf turns its tip toward the ground
      const d = (s.droop ?? 0.2) * (0.4 + rnd())
      a += Math.sign(Math.sin(a) || sd) * d
      leaves.push({ x, y, a, len: s.leaf * (0.7 + rnd() * 0.45), turn: rnd() * rnd(), z: rnd() })
    }
  }
  leaves.sort((q, r) => q.z - r.z)
  leaves.forEach((l, i) => {
    const pet = l.len * 0.16
    const lx = l.x + Math.sin(l.a) * pet, ly = l.y + Math.cos(l.a) * pet
    // keep the blade on the card: one that would cross the rim is turned back toward the middle
    let a = l.a
    for (let k = 0; k < 4; k++) {
      const tx = lx + Math.sin(a) * l.len, ty = ly + Math.cos(a) * l.len
      if (Math.abs(tx) < C * 0.48 && ty > 0.01 && ty < C * 0.98) break
      a *= 0.6
    }
    const len = Math.min(l.len, Math.max(0.02, C * 0.97 - ly))
    p.line([[l.x, l.y], [lx, ly]], 0.0015, 0.0012, 0.5, rnd(), WOOD, 0.2)
    p.leaf(s.shape ?? 'ovate', lx, ly, a, len, l.turn, 0.52 + 0.4 * (i / leaves.length) + (rnd() - 0.5) * 0.1, rnd(), (rnd() - 0.5) * 0.16)
  })
}

function needles(p: Painter, s: TwigSpec, rnd: () => number) {
  const C = s.card
  const shoots = [shoot(0, 0, (rnd() - 0.5) * 0.2, C * 0.7, (rnd() - 0.5) * 0.4, rnd, 12)]
  // short needles clothe the shoot like a brush, so it takes many shoots to fill the spray
  const short = s.leaf < 0.05
  const side = short ? 18 : 9
  for (let k = 0; k < side; k++) {
    const at = shoots[0][1 + Math.floor((k * 10) / side)]
    const sd = k % 2 ? 1 : -1
    shoots.push(shoot(at[0], at[1], sd * (0.75 + rnd() * 0.35), C * (0.46 - (0.3 * k) / side), -sd * 0.6, rnd, 9))
  }
  for (const t of shoots) p.line(t, 0.008, 0.005, 0.45, rnd(), WOOD)
  const per = Math.max(1, Math.round((s.count * (short ? 5.5 : 2.6)) / shoots.length))
  const spread = ((s.spread ?? 40) * Math.PI) / 180
  for (let layer = 0; layer < 3; layer++) {
    for (const t of shoots) {
      const tuft = rnd()
      for (let i = 0; i < per / 3; i++) {
        const f = 0.12 + 0.88 * Math.sqrt(rnd())
        const j = Math.min(t.length - 2, Math.floor(f * (t.length - 1)))
        const u = f * (t.length - 1) - j
        const x = t[j][0] + (t[j + 1][0] - t[j][0]) * u, y = t[j][1] + (t[j + 1][1] - t[j][1]) * u
        const dir = Math.atan2(t[j + 1][0] - t[j][0], t[j + 1][1] - t[j][1])
        const a = dir + (rnd() - 0.5) * 2 * spread
        const len = s.leaf * (0.65 + rnd() * 0.45)
        const pts = shoot(x, y, a, len, (dir - a) * 0.35, rnd, 3)
        p.line(pts, short ? 0.0062 : 0.0036, short ? 0.0036 : 0.0018, 0.38 + layer * 0.2 + rnd() * 0.18, (tuft * 2 + rnd()) / 3, LEAF, 0.4)
      }
    }
  }
}

/** Scale-leaved sprays: red cedar, white-cedar, juniper. */
function scales(p: Painter, s: TwigSpec, rnd: () => number) {
  const C = s.card
  const spray = (x: number, y: number, a: number, len: number, w: number, depth: number, r: number) => {
    const pts = shoot(x, y, a, len, (rnd() - 0.5) * 0.5, rnd, 6)
    p.line(pts, w, w * 0.6, 0.42 + rnd() * 0.4 + (3 - depth) * 0.05, (r * 2 + rnd()) / 3, depth === 0 ? WOOD : LEAF, 0.25)
    if (depth >= 3) return
    const n = depth === 0 ? 13 : 7
    for (let k = 0; k < n; k++) {
      const f = 0.12 + (0.86 * k) / n
      const j = Math.min(5, Math.floor(f * 6))
      const sd = k % 2 ? 1 : -1
      spray(pts[j][0], pts[j][1], a + sd * (0.5 + rnd() * 0.45), len * (0.42 - 0.16 * f) * (0.8 + rnd() * 0.4), Math.max(0.0032, w * 0.8), depth + 1, r)
    }
  }
  for (let k = 0; k < 3; k++) spray((rnd() - 0.5) * 0.04, 0, (k - 1) * 0.42 + (rnd() - 0.5) * 0.2, C * 0.86, 0.005, 0, rnd())
}

/** A fan-palm leaf seen face on: petiole, then forty-odd pleated segments, split and drooping at the tips. */
function fan(p: Painter, s: TwigSpec, rnd: () => number) {
  const C = s.card
  p.line([[0, 0], [0, C * 0.4]], 0.022, 0.016, 0.6, 0.5, LEAF, 0.1)
  const n = s.count
  const order = [...Array(n).keys()].sort(() => rnd() - 0.5)
  for (const i of order) {
    const f = i / (n - 1) - 0.5
    const a = f * 4.1
    const len = C * (0.57 - 0.32 * Math.abs(f)) * (0.9 + rnd() * 0.15)
    const pts = shoot(0, C * 0.38, a, len, f * 1.1 + (rnd() - 0.5) * 0.3, rnd, 6)
    const r = rnd()
    p.line(pts, 0.03, 0.006, 0.5 + 0.35 * rnd(), r, LEAF, 0.55)
    p.line(pts, 0.004, 0.002, 0.95, r, LEAF, 0.3)
  }
}

/** A pinnate frond: fern, feather palm. `leaf` is the longest leaflet. */
function pinnate(p: Painter, s: TwigSpec, rnd: () => number) {
  const C = s.card
  const pts = shoot(0, 0, 0, C * 0.96, 0.1 * (rnd() - 0.5), rnd, 24)
  const n = s.count
  for (let i = 0; i < n; i++) {
    const f = 0.12 + (0.87 * i) / n
    const [x, y] = pts[Math.min(23, Math.floor(f * 24))]
    const len = s.leaf * Math.pow(Math.sin(Math.PI * Math.min(1, 0.16 + f * 0.84)), 0.8)
    const r = rnd()
    for (const sd of [-1, 1]) {
      const a = sd * (1.25 - f * 0.55)
      const m = shoot(x, y, a, len, -sd * 0.25, rnd, 8)
      if (s.shape === 'round') {
        // twice-cut: each leaflet is itself a row of small teeth
        for (let k = 1; k < 8; k++) for (const q of [-1, 1]) {
          p.leaf('elliptic', m[k][0], m[k][1], a + q * 1.0, len * 0.21 * (1.12 - k / 9), 0, 0.55 + 0.35 * rnd(), (r * 2 + rnd()) / 3, 0, LEAF, false)
        }
        p.line(m, 0.002, 0.001, 0.7, r, LEAF, 0.4)
      } else p.leaf('lanceolate', x, y, a, len, 0, 0.55 + 0.35 * rnd(), r, -sd * 0.12)
    }
  }
  p.line(pts, 0.005, 0.002, 0.6, 0.6, LEAF, 0.2)
}

export interface LeafSheet { map: THREE.DataTexture; aux: THREE.DataTexture; size: number; /** share of a card that is leaf */ cover: number; /** it has a bare twig to show when the leaves are off */ bare: boolean }

function texture(levels: { data: Uint8Array; width: number; height: number }[]): THREE.DataTexture {
  const l0 = levels[0]
  const t = new THREE.DataTexture(l0.data as Uint8Array<ArrayBuffer>, l0.width, l0.height, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.mipmaps = levels as unknown as THREE.DataTexture['mipmaps']
  t.generateMipmaps = false
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.anisotropy = 4
  t.colorSpace = THREE.NoColorSpace // data, not a picture
  t.needsUpdate = true
  return t
}

/** canvas pixels, bottom row first, so v runs up the twig */
function rows(g: CanvasRenderingContext2D, size: number): Uint8Array {
  const src = g.getImageData(0, 0, size, size).data
  const out = new Uint8Array(src.length)
  const w = size * 4
  for (let y = 0; y < size; y++) out.set(src.subarray((size - 1 - y) * w, (size - y) * w), y * w)
  return out
}

/** Draw one species' sheet. ~40 ms at 1024 on a desktop. */
export function leafSheet(s: TwigSpec, size = 1024, seed = 1): LeafSheet {
  const make = () => {
    const c = document.createElement('canvas')
    c.width = c.height = size
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.save()
    return g
  }
  const p = new Painter(make(), make())
  const twigs: Stroke[][] | null = s.kind === 'broad' || s.kind === 'pinnate' ? [[], [], [], []] : null
  const half = size / 2
  for (let k = 0; k < 4; k++) {
    const rnd = rng(seed * 7919 + k * 104729)
    p.cell((k % 2) * half, k < 2 ? half : 0, half, s.card)
    if (s.kind === 'broad') broad(p, s, rnd, twigs?.[k])
    else if (s.kind === 'needles') needles(p, s, rnd)
    else if (s.kind === 'scales') scales(p, s, rnd)
    else if (s.kind === 'fan') fan(p, s, rnd)
    else if (s.kind === 'pinnate') {
      pinnate(p, s, rnd)
      twigs![k].push(...stoutTwig(s.card, rng(Math.round(s.card * 1000) + k * 31)))
    }
    else s.paint?.[k]?.(p, rnd)
  }
  const { main, aux } = foliageMips(rows(p.main, size), rows(p.aux, size), size)
  if (twigs) drawBare(twigs, s.card, aux)
  return { map: texture(main), aux: texture(aux), size, bare: !!twigs, cover: coverage(main[0].data, 128) }
}
