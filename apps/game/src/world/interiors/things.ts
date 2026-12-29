// THE FURNITURE, each piece as a handful of boxes. One recipe a kind, sized to the place it was given and
// coloured by its own number. A new piece is a new row here and a rule in furnish.ts that asks for it.
//
// Pure. A box is in the piece's own frame: `u` across its front from the middle, `v` out from its back,
// `z` up from the floor, metres.
type RGB = readonly [number, number, number]
export interface Part { u0: number; u1: number; v0: number; v1: number; z0: number; z1: number; colour: RGB }
interface Make { w: number; d: number; h: number; /** 0…1, a number for each thing that varies */ r: (k: number) => number }

const WOODS: RGB[] = [[0.47, 0.32, 0.20], [0.62, 0.46, 0.30], [0.33, 0.22, 0.15], [0.72, 0.60, 0.44], [0.86, 0.85, 0.82]]
const CLOTHS: RGB[] = [[0.40, 0.44, 0.50], [0.55, 0.50, 0.43], [0.30, 0.38, 0.34], [0.52, 0.31, 0.26], [0.24, 0.29, 0.40], [0.68, 0.64, 0.57]]
/** what stands on shelves, and hangs on rails */
const GOODS: RGB[] = [[0.72, 0.18, 0.14], [0.88, 0.66, 0.16], [0.18, 0.42, 0.66], [0.22, 0.50, 0.28], [0.86, 0.84, 0.78], [0.80, 0.42, 0.14], [0.42, 0.24, 0.46], [0.14, 0.16, 0.20]]
const BOOKS: RGB[] = [[0.42, 0.16, 0.13], [0.16, 0.24, 0.36], [0.20, 0.32, 0.22], [0.70, 0.64, 0.52], [0.18, 0.17, 0.17], [0.62, 0.44, 0.18]]
const WHITE: RGB = [0.88, 0.88, 0.86], STEEL: RGB = [0.62, 0.63, 0.65], DARK: RGB = [0.13, 0.13, 0.14], STONE: RGB = [0.36, 0.35, 0.35], CARD: RGB = [0.66, 0.51, 0.34], LEAF: RGB = [0.18, 0.35, 0.15], POT: RGB = [0.62, 0.38, 0.27], LINEN: RGB = [0.90, 0.89, 0.86], CHROME: RGB = [0.75, 0.76, 0.78]
const pick = (l: RGB[], r: number): RGB => l[Math.min(l.length - 1, Math.floor(r * l.length))]
const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k]

/** boxes, from corners; everything is added through here */
class Bits {
  readonly out: Part[] = []
  box(u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, colour: RGB): this {
    if (u1 - u0 > 1e-3 && v1 - v0 > 1e-3 && z1 - z0 > 1e-3) this.out.push({ u0, u1, v0, v1, z0, z1, colour })
    return this
  }
  legs(w: number, v0: number, v1: number, top: number, t: number, c: RGB): this {
    for (const u of [-w / 2, w / 2 - t]) for (const v of [v0, v1 - t]) this.box(u, u + t, v, v + t, 0, top, c)
    return this
  }
  chair(u: number, v: number, back: 'u-' | 'u+' | 'v-' | 'v+', c: RGB): this {
    const s = 0.21
    this.box(u - s, u + s, v - s, v + s, 0.42, 0.47, c)
    for (const a of [-s, s - 0.04]) for (const b of [-s, s - 0.04]) this.box(u + a, u + a + 0.04, v + b, v + b + 0.04, 0, 0.42, shade(c, 0.8))
    if (back === 'v-') this.box(u - s, u + s, v - s, v - s + 0.04, 0.5, 0.9, c)
    else if (back === 'v+') this.box(u - s, u + s, v + s - 0.04, v + s, 0.5, 0.9, c)
    else if (back === 'u-') this.box(u - s, u - s + 0.04, v - s, v + s, 0.5, 0.9, c)
    else this.box(u + s - 0.04, u + s, v - s, v + s, 0.5, 0.9, c)
    return this
  }
  /** things side by side on a shelf, of uneven heights and with a gap here and there */
  stock(u0: number, u1: number, v0: number, v1: number, z: number, room: number, list: RGB[], r: (k: number) => number, k: number, wide: number, full = 0.9): this {
    let n = 0
    for (let u = u0; u < u1 - wide * 0.6 && n < 40; n++) {
      const w = Math.min(u1 - u, wide * (0.6 + 0.8 * r(k + n)))
      if (r(k + n + 50) < full) this.box(u + 0.005, u + w - 0.005, v0, v1, z, z + room * (0.55 + 0.4 * r(k + n + 100)), pick(list, r(k + n + 150)))
      u += w
    }
    return this
  }
}

export const MAKE = {
  sofa: ({ w, d, h, r }) => {
    const c = pick(CLOTHS, r(1)), b = new Bits(), n = w > 2 ? 3 : 2, in0 = -w / 2 + 0.18, seat = (w - 0.36) / n
    b.box(-w / 2 + 0.02, w / 2 - 0.02, 0.04, d - 0.03, 0.09, 0.27, shade(c, 0.85)).legs(w - 0.1, 0.06, d - 0.06, 0.09, 0.06, DARK)
    b.box(-w / 2 + 0.05, w / 2 - 0.05, 0, 0.2, 0.2, h, c)
    for (const s of [-w / 2, w / 2 - 0.17]) b.box(s, s + 0.17, 0, d - 0.02, 0.12, 0.6, c)
    for (let i = 0; i < n; i++) {
      b.box(in0 + i * seat + 0.01, in0 + (i + 1) * seat - 0.01, 0.2, d, 0.27, 0.44, shade(c, 1.08))
      b.box(in0 + i * seat + 0.02, in0 + (i + 1) * seat - 0.02, 0.18, 0.34, 0.44, h - 0.05, shade(c, 1.04))
    }
    const p = pick(GOODS, r(2))
    return b.box(in0 + 0.02, in0 + 0.42, 0.34, 0.46, 0.45, 0.8, p)
  },
  armchair: ({ w, d, h, r }) => {
    const c = pick(CLOTHS, r(1))
    return new Bits().box(-w / 2, w / 2, 0.02, d - 0.04, 0.1, 0.3, shade(c, 0.85)).box(-w / 2 + 0.1, w / 2 - 0.1, 0, 0.2, 0.3, h, c)
      .box(-w / 2, -w / 2 + 0.14, 0, d - 0.03, 0.12, 0.6, c).box(w / 2 - 0.14, w / 2, 0, d - 0.03, 0.12, 0.6, c).box(-w / 2 + 0.15, w / 2 - 0.15, 0.2, d, 0.3, 0.45, shade(c, 1.08)).legs(w - 0.1, 0.05, d - 0.08, 0.1, 0.05, DARK)
  },
  rug: ({ w, d, h, r }) => {
    const c = pick(CLOTHS, r(1))
    return new Bits().box(-w / 2, w / 2, 0, d, 0.003, h, shade(c, 0.8)).box(-w / 2 + 0.12, w / 2 - 0.12, 0.12, d - 0.12, h, h + 0.003, c)
  },
  lowtable: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1))
    return new Bits().box(-w / 2, w / 2, 0, d, h - 0.04, h, c).legs(w - 0.08, 0.04, d - 0.04, h - 0.04, 0.05, shade(c, 0.8)).box(-w / 2 + 0.06, w / 2 - 0.06, 0.06, d - 0.06, 0.12, 0.14, c)
      .box(-0.2, 0.06, 0.14, 0.34, h, h + 0.03, pick(BOOKS, r(2))).box(-0.18, 0.04, 0.16, 0.33, h + 0.03, h + 0.055, pick(BOOKS, r(3)))
  },
  telly: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), b = new Bits().box(-w / 2, w / 2, 0, d, 0.1, 0.48, c).legs(w - 0.1, 0.03, d - 0.03, 0.1, 0.05, DARK)
    for (const s of [-1, 0, 1]) b.box((s * w) / 3 - w / 6 + 0.01, (s * w) / 3 + w / 6 - 0.01, d, d + 0.012, 0.13, 0.45, shade(c, 1.1))
    return b.box(-0.18, 0.18, d * 0.3, d * 0.7, 0.48, 0.5, DARK).box(-0.03, 0.03, d * 0.45, d * 0.55, 0.5, 0.56, DARK).box(-w * 0.42, w * 0.42, d * 0.45, d * 0.55, 0.54, h, [0.04, 0.045, 0.05])
  },
  kitchen: ({ w, d, h, r }) => {
    const c = pick([WHITE, [0.42, 0.50, 0.46], [0.30, 0.36, 0.44], WOODS[1], [0.70, 0.68, 0.63]], r(1)), top = r(2) < 0.5 ? STONE : WOODS[3], b = new Bits()
    b.box(-w / 2, w / 2, 0, d - 0.09, 0, 0.1, DARK).box(-w / 2, w / 2, 0, d - 0.04, 0.1, h - 0.04, shade(c, 0.92)).box(-w / 2, w / 2, 0, d, h - 0.04, h, top)
    const n = Math.max(3, Math.round(w / 0.6)), s = w / n, hob = 1 + Math.floor(r(3) * (n - 2))
    for (let i = 0; i < n; i++) {
      const u = -w / 2 + i * s
      if (i === hob) {
        b.box(u + 0.01, u + s - 0.01, d - 0.04, d - 0.015, 0.14, h - 0.07, STEEL).box(u + 0.06, u + s - 0.06, d - 0.015, d, 0.68, 0.71, CHROME).box(u + 0.04, u + s - 0.04, 0.08, d - 0.08, h, h + 0.012, DARK)
      } else b.box(u + 0.01, u + s - 0.01, d - 0.04, d - 0.02, 0.12, h - 0.06, c).box(u + s * 0.3, u + s * 0.7, d - 0.02, d - 0.005, h - 0.13, h - 0.115, CHROME)
    }
    // the sink is at the other end from the hob
    const u = hob > n / 2 ? -w / 2 + 0.1 : w / 2 - 0.65
    return b.box(u, u + 0.55, 0.1, d - 0.12, h - 0.002, h + 0.006, CHROME).box(u + 0.26, u + 0.29, 0.06, 0.09, h, h + 0.26, CHROME).box(u + 0.26, u + 0.29, 0.06, 0.24, h + 0.24, h + 0.27, CHROME)
  },
  fridge: ({ w, d, h, r }) => {
    const c = r(1) < 0.5 ? WHITE : STEEL
    return new Bits().box(-w / 2, w / 2, 0, d - 0.05, 0.03, h, shade(c, 0.92)).box(-w / 2, w / 2, d - 0.05, d, 0.05, h * 0.36, c).box(-w / 2, w / 2, d - 0.05, d, h * 0.37, h, c).box(w / 2 - 0.1, w / 2 - 0.07, d, d + 0.03, h * 0.45, h * 0.8, CHROME)
  },
  dining: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), b = new Bits().box(-w / 2, w / 2, 0, d, h - 0.04, h, c).legs(w - 0.1, 0.05, d - 0.05, h - 0.04, 0.06, shade(c, 0.85)), s = r(2) < 0.6 ? c : pick(CLOTHS, r(3))
    for (const u of [-w / 4, w / 4]) b.chair(u, -0.1, 'v-', s).chair(u, d + 0.1, 'v+', s)
    return b.box(-0.1, 0.1, d / 2 - 0.1, d / 2 + 0.1, h, h + 0.09, pick(GOODS, r(4)))
  },
  bath: ({ w, d, h }) => new Bits().box(-w / 2, w / 2, 0, d, 0, h - 0.04, shade(WHITE, 0.96)).box(-w / 2, w / 2, 0, 0.07, h - 0.04, h, WHITE).box(-w / 2, w / 2, d - 0.07, d, h - 0.04, h, WHITE)
    .box(-w / 2, -w / 2 + 0.09, 0.07, d - 0.07, h - 0.04, h, WHITE).box(w / 2 - 0.09, w / 2, 0.07, d - 0.07, h - 0.04, h, WHITE).box(-w / 2 + 0.09, w / 2 - 0.09, 0.07, d - 0.07, h - 0.04, h - 0.035, shade(WHITE, 0.72))
    .box(-w / 2 + 0.03, -w / 2 + 0.07, d / 2 - 0.02, d / 2 + 0.02, h, h + 0.12, CHROME).box(-w / 2 + 0.03, -w / 2 + 0.17, d / 2 - 0.015, d / 2 + 0.015, h + 0.1, h + 0.13, CHROME),
  toilet: ({ w, d, h }) => new Bits().box(-w / 2, w / 2, 0, 0.17, 0.38, h, WHITE).box(-w / 2 - 0.01, w / 2 + 0.01, 0, 0.18, h, h + 0.02, shade(WHITE, 0.95)).box(-0.1, 0.1, 0.05, d - 0.18, 0, 0.3, shade(WHITE, 0.94))
    .box(-w / 2 + 0.02, w / 2 - 0.02, 0.14, d, 0.28, 0.4, WHITE).box(-w / 2 + 0.01, w / 2 - 0.01, 0.16, d, 0.4, 0.43, shade(WHITE, 0.9)).box(-0.03, 0.03, 0.17, 0.18, h - 0.1, h - 0.07, CHROME),
  washstand: ({ w, d, r }) => {
    const c = pick(WOODS, r(1))
    return new Bits().box(-w / 2 + 0.02, w / 2 - 0.02, 0, d - 0.03, 0.08, 0.78, c).box(-w / 2, w / 2, 0, d, 0.78, 0.84, WHITE).box(-0.2, 0.2, 0.1, d - 0.08, 0.84, 0.845, shade(WHITE, 0.72)).box(-0.015, 0.015, 0.05, 0.08, 0.84, 1, CHROME).box(-0.012, 0.012, 0.05, 0.18, 0.98, 1, CHROME)
      .box(-0.006, 0.006, d - 0.035, d - 0.025, 0.12, 0.74, shade(c, 0.6)).box(-w / 2 + 0.05, w / 2 - 0.05, 0, 0.03, 1.1, 1.85, shade(STEEL, 0.9)).box(-w / 2 + 0.07, w / 2 - 0.07, 0.03, 0.032, 1.12, 1.83, [0.7, 0.75, 0.78])
  },
  bed: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), k = pick(CLOTHS, r(2))
    return new Bits().box(-w / 2 - 0.04, w / 2 + 0.04, 0, 0.06, 0, h, c).box(-w / 2, w / 2, 0.06, d, 0.12, 0.3, c).legs(w, 0.1, d, 0.12, 0.07, c).box(-w / 2 + 0.02, w / 2 - 0.02, 0.07, d - 0.02, 0.3, 0.5, LINEN)
      .box(-w / 2 - 0.02, w / 2 + 0.02, 0.62, d + 0.01, 0.32, 0.55, k).box(-w / 2 + 0.1, -0.05, 0.1, 0.5, 0.5, 0.62, WHITE).box(0.05, w / 2 - 0.1, 0.1, 0.5, 0.5, 0.62, WHITE)
  },
  wardrobe: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1))
    return new Bits().box(-w / 2, w / 2, 0, d - 0.02, 0.05, h, shade(c, 0.9)).box(-w / 2 + 0.01, -0.005, d - 0.02, d, 0.08, h - 0.03, c).box(0.005, w / 2 - 0.01, d - 0.02, d, 0.08, h - 0.03, c).box(-0.05, -0.03, d, d + 0.02, 0.9, 1.1, CHROME).box(0.03, 0.05, d, d + 0.02, 0.9, 1.1, CHROME)
  },
  bookcase: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), b = shelves(w, d, h, 5, c)
    for (let i = 0; i < 5; i++) b.stock(-w / 2 + 0.04, w / 2 - 0.04, 0.03, d - 0.06, 0.06 + (i * (h - 0.06)) / 5 + 0.02, (h - 0.06) / 5 - 0.03, BOOKS, r, 10 + i * 200, 0.06, 0.85)
    return b
  },
  chest: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), b = new Bits().box(-w / 2, w / 2, 0, d - 0.02, 0.08, h, shade(c, 0.9)).legs(w, 0, d - 0.02, 0.08, 0.05, shade(c, 0.7))
    for (let i = 0; i < 3; i++) { const z = 0.11 + (i * (h - 0.14)) / 3; b.box(-w / 2 + 0.02, w / 2 - 0.02, d - 0.02, d, z, z + (h - 0.14) / 3 - 0.02, c).box(-0.08, 0.08, d, d + 0.015, z + 0.1, z + 0.115, CHROME) }
    // a lamp on it
    return b.box(-w / 2 + 0.14, -w / 2 + 0.26, d / 2 - 0.06, d / 2 + 0.06, h, h + 0.24, pick(GOODS, r(2))).box(-w / 2 + 0.05, -w / 2 + 0.35, d / 2 - 0.15, d / 2 + 0.15, h + 0.24, h + 0.45, LINEN)
  },
  plant: ({ w, h, r }) => {
    const b = new Bits().box(-0.15, 0.15, w / 2 - 0.15, w / 2 + 0.15, 0, 0.3, r(1) < 0.5 ? POT : WHITE).box(-0.02, 0.02, w / 2 - 0.02, w / 2 + 0.02, 0.3, h * 0.7, WOODS[2])
    for (let i = 0; i < 9; i++) { const u = (r(2 + i) - 0.5) * (w - 0.1), v = w / 2 + (r(12 + i) - 0.5) * (w - 0.1), z = h * (0.4 + 0.5 * r(22 + i)), s = 0.05 + 0.06 * r(32 + i); b.box(u - s, u + s, v - s, v + s, z, z + 0.04 + s, shade(LEAF, 0.8 + 0.5 * r(42 + i))) }
    return b
  },
  floorlamp: ({ w, h }) => new Bits().box(-0.13, 0.13, w / 2 - 0.13, w / 2 + 0.13, 0, 0.03, DARK).box(-0.012, 0.012, w / 2 - 0.012, w / 2 + 0.012, 0.03, h - 0.28, DARK).box(-0.17, 0.17, w / 2 - 0.17, w / 2 + 0.17, h - 0.3, h, LINEN),
  picture: ({ w, d, h, r }) => {
    const a = pick(GOODS, r(1)), c = pick(CLOTHS, r(2))
    return new Bits().box(-w / 2, w / 2, 0, d, 0, h, r(3) < 0.5 ? DARK : WOODS[0]).box(-w / 2 + 0.04, w / 2 - 0.04, d, d + 0.004, 0.04, h - 0.04, LINEN).box(-w / 2 + 0.09, w / 2 - 0.09, d + 0.004, d + 0.006, 0.09, h * (0.35 + 0.2 * r(4)), c).box(-w * 0.15, w * (0.1 + 0.2 * r(5)), d + 0.006, d + 0.008, h * 0.4, h - 0.12, a)
  },
  shelving: ({ w, d, h, r }) => {
    const b = shelves(w, d, h, 4, STEEL)
    for (let i = 0; i < 4; i++) if (r(5 + i) < 0.7) b.stock(-w / 2 + 0.05, w / 2 - 0.05, 0.03, d - 0.04, 0.08 + (i * (h - 0.06)) / 4, (h - 0.06) / 4 - 0.06, [CARD, CARD, GOODS[2], DARK, GOODS[4]], r, 20 + i * 200, 0.32, 0.6)
    return b
  },
  bench: ({ w, d, h, r }) => {
    const c = WOODS[1]
    return new Bits().box(-w / 2, w / 2, 0, d, h - 0.06, h, c).legs(w, 0, d, h - 0.06, 0.08, shade(c, 0.8)).box(-w / 2 + 0.05, w / 2 - 0.05, 0.04, d - 0.04, 0.2, 0.23, c)
      .box(-w / 2 + 0.1, -w / 2 + 0.55, 0.1, 0.34, h, h + 0.24, GOODS[0]).box(w * 0.15, w * 0.15 + 0.16, d - 0.2, d + 0.02, h, h + 0.14, STEEL).stock(-w / 2 + 0.1, w / 2 - 0.1, 0.08, 0.36, 0.23, 0.35, [CARD, GOODS[2], DARK], r, 10, 0.34, 0.6)
  },
  bin: ({ w, d, h, r }) => {
    const c: RGB = pick([[0.15, 0.24, 0.17], [0.14, 0.20, 0.34], [0.20, 0.20, 0.21]], r(1))
    return new Bits().box(-w / 2 + 0.04, w / 2 - 0.04, 0.05, d - 0.06, 0.05, h - 0.06, c).box(-w / 2, w / 2, 0, d, h - 0.08, h, shade(c, 1.2)).box(-w / 2, -w / 2 + 0.05, 0, 0.18, 0, 0.18, DARK).box(w / 2 - 0.05, w / 2, 0, 0.18, 0, 0.18, DARK)
  },
  boxes: ({ w, d, h, r }) => new Bits().box(-w / 2, w / 2, 0, d, 0, h * 0.5, CARD).box(-w / 2 + 0.05, w * 0.35, 0.03, d - 0.05, h * 0.5, h * (0.8 + 0.2 * r(1)), shade(CARD, 1.1)).box(-w / 2, w / 2, d * 0.45, d * 0.55, h * 0.5, h * 0.5 + 0.004, [0.78, 0.72, 0.58]),
  rack: ({ w, d, h, r }) => {
    const b = new Bits(), blue: RGB = [0.13, 0.25, 0.48], beam: RGB = [0.85, 0.40, 0.10]
    b.legs(w, 0, d, h, 0.09, blue)
    for (let i = 0; i < 3; i++) {
      const z = 0.12 + (i * (h - 0.2)) / 3
      for (const v of [0, d - 0.05]) b.box(-w / 2, w / 2, v, v + 0.05, z, z + 0.1, beam)
      b.box(-w / 2 + 0.05, w / 2 - 0.05, 0.04, d - 0.04, z + 0.1, z + 0.12, WOODS[3])
      for (const s of [-1, 1]) if (r(i * 2 + s + 5) < 0.75) b.box(s * w * 0.24 - 0.5, s * w * 0.24 + 0.5, 0.08, d - 0.08, z + 0.12, z + 0.12 + 0.35 + 0.35 * r(i * 2 + s + 20), pick([CARD, CARD, shade(CARD, 0.85), GOODS[4], GOODS[2]], r(i * 2 + s + 40)))
    }
    return b
  },
  pallet: ({ w, d, h, r }) => {
    const b = new Bits().box(-w / 2, w / 2, 0, d, 0.1, 0.14, WOODS[3])
    for (const u of [-w / 2, -0.05, w / 2 - 0.1]) b.box(u, u + 0.1, 0, d, 0, 0.1, WOODS[1])
    const top = h * (0.5 + 0.5 * r(1))
    return b.box(-w / 2 + 0.04, -0.01, 0.04, d - 0.04, 0.14, top, CARD).box(0.01, w / 2 - 0.04, 0.04, d - 0.04, 0.14, top - 0.15 * r(2), shade(CARD, 0.92))
  },
  counter: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), b = new Bits().box(-w / 2, w / 2, 0.08, d - 0.05, 0, h - 0.05, c).box(-w / 2 - 0.03, w / 2 + 0.03, 0, d, h - 0.05, h, r(2) < 0.5 ? STONE : shade(c, 0.7))
    // the till looks at whoever is behind it
    return b.box(-0.17, 0.17, d * 0.5, d * 0.5 + 0.03, h + 0.06, h + 0.32, DARK).box(-0.05, 0.05, d * 0.42, d * 0.6, h, h + 0.06, DARK).box(w * 0.28, w * 0.28 + 0.2, d * 0.55, d * 0.55 + 0.2, h, h + 0.12, pick(GOODS, r(3)))
  },
  cooler: ({ w, d, h, r }) => {
    const b = new Bits().box(-w / 2, w / 2, 0, 0.08, 0, h, WHITE).box(-w / 2, -w / 2 + 0.05, 0, d, 0, h, STEEL).box(w / 2 - 0.05, w / 2, 0, d, 0, h, STEEL).box(-w / 2, w / 2, 0, d, h - 0.14, h, STEEL).box(-w / 2, w / 2, 0, d, 0, 0.22, STEEL).box(-w / 2 + 0.05, w / 2 - 0.05, d - 0.12, d - 0.08, h - 0.17, h - 0.14, WHITE)
    for (let i = 0; i < 4; i++) { const z = 0.24 + i * 0.4; b.box(-w / 2 + 0.05, w / 2 - 0.05, 0.08, d - 0.12, z, z + 0.02, WHITE).stock(-w / 2 + 0.07, w / 2 - 0.07, 0.12, d - 0.16, z + 0.02, 0.32, GOODS, r, 10 + i * 200, 0.17, 0.95) }
    return b
  },
  gondola: ({ w, d, h, r }) => {
    const b = new Bits().box(-w / 2, w / 2, d / 2 - 0.02, d / 2 + 0.02, 0, h, WHITE).box(-w / 2, w / 2, 0, d, 0, 0.14, STEEL), n = Math.round((h - 0.14) / 0.36), list = [pick(GOODS, r(1)), pick(GOODS, r(2)), pick(GOODS, r(3))]
    for (let i = 0; i < n; i++) {
      const z = 0.14 + (i * (h - 0.14)) / n
      for (const [v0, v1, k] of [[0.02, d / 2 - 0.03, 0], [d / 2 + 0.03, d - 0.02, 1]]) {
        if (i) b.box(-w / 2, w / 2, v0, v1, z, z + 0.02, WHITE)
        b.stock(-w / 2 + 0.02, w / 2 - 0.02, v0 + 0.02, v1 - 0.02, z + 0.02, (h - 0.14) / n - 0.05, list, r, 10 + i * 200 + k * 1000, 0.2, 0.93)
      }
    }
    return b
  },
  shelfwall: ({ w, d, h, r }) => {
    const b = shelves(w, d, h, 5, WHITE)
    for (let i = 0; i < 5; i++) b.stock(-w / 2 + 0.05, w / 2 - 0.05, 0.04, d - 0.05, 0.08 + (i * (h - 0.06)) / 5, (h - 0.06) / 5 - 0.06, GOODS, r, 10 + i * 200, 0.19, 0.88)
    return b
  },
  rail: ({ w, d, h, r }) => {
    const b = new Bits().legs(w, d / 2 - 0.02, d / 2 + 0.02, h, 0.035, CHROME).box(-w / 2, w / 2, d / 2 - 0.015, d / 2 + 0.015, h - 0.03, h, CHROME)
    for (let i = 0, u = -w / 2 + 0.08; u < w / 2 - 0.1; i++) { const t = 0.05 + 0.05 * r(10 + i); b.box(u, u + t, 0.06, d - 0.06, h - 0.75 - 0.35 * r(60 + i), h - 0.06, pick([...CLOTHS, ...GOODS], r(110 + i))); u += t + 0.012 }
    return b
  },
  railround: ({ w, d, h, r }) => {
    const b = new Bits().box(-0.03, 0.03, d / 2 - 0.03, d / 2 + 0.03, 0, h, CHROME).box(-w / 2, w / 2, d / 2 - 0.02, d / 2 + 0.02, h - 0.03, h, CHROME).box(-0.02, 0.02, 0, d, h - 0.03, h, CHROME).box(-0.3, 0.3, d / 2 - 0.3, d / 2 + 0.3, 0, 0.03, CHROME)
    for (let i = 0; i < 28; i++) {
      const a = (i % 4) * (Math.PI / 2), t = 0.1 + Math.floor(i / 4) * 0.075, cu = Math.round(Math.cos(a)), cv = Math.round(Math.sin(a)), u = cu * t, v = d / 2 + cv * t, long = cu ? [0.028, 0.2] : [0.2, 0.028]
      b.box(u - long[0], u + long[0], v - long[1], v + long[1], h - 0.72 - 0.25 * r(40 + i), h - 0.05, pick([...CLOTHS, ...GOODS], r(10 + i)))
    }
    return b
  },
  tableset: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), s = r(2) < 0.5 ? DARK : c, b = new Bits(), t = 0.42
    b.box(-t, t, d / 2 - t, d / 2 + t, h - 0.035, h, c).box(-0.04, 0.04, d / 2 - 0.04, d / 2 + 0.04, 0.03, h - 0.035, DARK).box(-0.25, 0.25, d / 2 - 0.25, d / 2 + 0.25, 0, 0.03, DARK)
    b.chair(0, 0.24, 'v-', s).chair(0, d - 0.24, 'v+', s)
    if (w > 1.3) b.chair(-w / 2 + 0.21, d / 2, 'u-', s).chair(w / 2 - 0.21, d / 2, 'u+', s)
    return b.box(-0.05, 0.05, d / 2 - 0.05, d / 2 + 0.05, h, h + 0.13, pick(GOODS, r(3)))
  },
  barcounter: ({ w, d, h, r }) => {
    const c = pick(WOODS, r(1)), b = new Bits(), back = 0.4
    b.box(-w / 2, w / 2, 0, back, 0, 0.95, shade(c, 0.8)).box(-w / 2, w / 2, 0, 0.03, 0.95, 2.1, shade(c, 0.6))
    for (const z of [1.25, 1.6]) b.box(-w / 2, w / 2, 0.03, 0.24, z, z + 0.03, c)
    b.stock(-w / 2 + 0.05, w / 2 - 0.05, 0.06, 0.16, 1.28, 0.28, [GOODS[3], GOODS[1], GOODS[5], [0.75, 0.80, 0.78], GOODS[0]], r, 10, 0.11, 0.85).stock(-w / 2 + 0.05, w / 2 - 0.05, 0.06, 0.16, 1.63, 0.28, [GOODS[3], GOODS[1], GOODS[4], GOODS[7]], r, 300, 0.11, 0.85)
    b.box(-w / 2, w / 2 - 0.7, d - 0.62, d - 0.1, 0, h - 0.05, c).box(-w / 2 - 0.03, w / 2 - 0.67, d - 0.68, d, h - 0.05, h, STONE)
    for (let u = -w / 2 + 0.4; u < w / 2 - 0.9; u += 0.75) b.box(u - 0.17, u + 0.17, d + 0.1, d + 0.44, 0.7, 0.75, DARK).box(u - 0.03, u + 0.03, d + 0.24, d + 0.3, 0.03, 0.7, CHROME).box(u - 0.18, u + 0.18, d + 0.09, d + 0.45, 0, 0.03, CHROME)
    return b
  },
  mirrorchair: ({ w, d, h }) => new Bits().box(-0.42, 0.42, 0, 0.03, 0.85, h, DARK).box(-0.38, 0.38, 0.03, 0.035, 0.89, h - 0.04, [0.74, 0.79, 0.82]).box(-w / 2 + 0.05, w / 2 - 0.05, 0, 0.34, 0.72, 0.77, WHITE)
    .box(-0.28, 0.28, d - 0.72, d - 0.18, 0.44, 0.56, DARK).box(-0.26, 0.26, d - 0.16, d - 0.06, 0.56, 1.05, DARK).box(-0.05, 0.05, d - 0.5, d - 0.4, 0.03, 0.44, CHROME).box(-0.27, 0.27, d - 0.72, d - 0.18, 0, 0.03, CHROME).box(-0.33, -0.28, d - 0.66, d - 0.2, 0.56, 0.72, DARK).box(0.28, 0.33, d - 0.66, d - 0.2, 0.56, 0.72, DARK),
  seat: ({ w, d, h, r }) => {
    const c = pick(CLOTHS, r(1))
    return new Bits().box(-w / 2 + 0.05, w / 2 - 0.05, 0.05, d, 0.32, 0.45, c).box(-w / 2 + 0.05, w / 2 - 0.05, 0.02, 0.12, 0.45, h, c).legs(w - 0.08, 0.05, d - 0.02, 0.32, 0.04, DARK)
  },
  desk: ({ w, d, h, r }) => {
    const c = pick([WOODS[3], WHITE, WOODS[1]], r(1)), b = new Bits(), v = d - 0.72
    b.box(-w / 2, w / 2, v, d, 0.7, 0.735, c).legs(w - 0.04, v + 0.03, d - 0.03, 0.7, 0.05, STEEL).box(-w / 2, w / 2, d - 0.03, d, 0.35, h, pick(CLOTHS, r(2))).box(w / 2 - 0.45, w / 2 - 0.05, v + 0.05, d - 0.08, 0.05, 0.62, STEEL)
    return b.box(-0.28, 0.28, d - 0.26, d - 0.23, 0.84, 1.16, DARK).box(-0.1, 0.1, d - 0.32, d - 0.16, 0.735, 0.75, DARK).box(-0.02, 0.02, d - 0.25, d - 0.22, 0.75, 0.86, DARK).box(-0.22, 0.2, v + 0.14, v + 0.27, 0.735, 0.755, DARK)
      .box(-0.24, 0.24, v - 0.5, v - 0.04, 0.42, 0.5, DARK).box(-0.22, 0.22, v - 0.56, v - 0.5, 0.52, 1.0, DARK).box(-0.03, 0.03, v - 0.3, v - 0.24, 0.08, 0.42, STEEL).box(-0.26, 0.26, v - 0.3, v - 0.24, 0.03, 0.08, STEEL).box(-0.03, 0.03, v - 0.53, v - 0.01, 0.03, 0.08, STEEL)
  },
  cabinet: ({ w, d, h, r }) => {
    const c = r(1) < 0.5 ? STEEL : WHITE, b = new Bits().box(-w / 2, w / 2, 0, d - 0.02, 0, h, shade(c, 0.9))
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const z = 0.04 + (i * (h - 0.06)) / 4, u = s < 0 ? -w / 2 + 0.01 : 0.005; b.box(u, u + w / 2 - 0.015, d - 0.02, d, z, z + (h - 0.06) / 4 - 0.015, c).box(u + w / 4 - 0.07, u + w / 4 + 0.05, d, d + 0.012, z + 0.16, z + 0.175, DARK) }
    return b
  },
} satisfies Record<string, (m: Make) => Bits>

export type ThingKind = keyof typeof MAKE

function shelves(w: number, d: number, h: number, n: number, c: RGB): Bits {
  const b = new Bits().box(-w / 2, -w / 2 + 0.03, 0, d, 0, h, c).box(w / 2 - 0.03, w / 2, 0, d, 0, h, c).box(-w / 2, w / 2, 0, 0.012, 0, h, shade(c, 0.85))
  for (let i = 0; i <= n; i++) { const z = 0.04 + (i * (h - 0.06)) / n; b.box(-w / 2 + 0.03, w / 2 - 0.03, 0.012, d - 0.01, z, z + 0.02, c) }
  return b
}

export function partsOf(what: ThingKind, w: number, d: number, h: number, seed: number): readonly Part[] {
  const r = (k: number) => { const s = Math.sin(seed * 9127.1 + k * 78.233) * 43758.5453; return s - Math.floor(s) }
  return MAKE[what]({ w, d, h, r }).out
}
