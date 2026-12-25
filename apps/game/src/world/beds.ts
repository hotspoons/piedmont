// The shrubs along the foot of a house.
//
// Nobody maps them and nobody leaves them out: a row of evergreens under the front windows, something
// taller at the corners, a gap at the door and at the garage. Which house has which comes from where it
// stands, so every world has them and every load has the same ones. The beds are planned from the same
// dressing plan that hung the doors (dressing.ts), and only for the houses near the eye; the plants are
// the undergrowth's (flora/undergrowth.ts).
import { classify, houseHash, normalOf, planDressing, walls, type DressingPart, type Footprint } from './dressing'

export interface Bed { id: string; /** world x, z */ x: number; z: number; tall: number }
export interface Dressed { bd: Footprint; base: number; street: [number, number] | null }

const CELL = 48
const between = (h: number, k: number) => {
  let v = Math.imul(h ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b)
  v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35)
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296
}

/** one house's shrubs */
export function bedsOf(d: Dressed, kit: DressingPart[]): Bed[] {
  const { bd } = d, cls = classify(bd)
  if (cls === 'shed' || cls === 'block') return []
  const h = houseHash(bd.ring), w = walls(bd.ring)
  if (between(h, 1) > (cls === 'house' ? 0.88 : 0.45)) return []
  const plan = planDressing(bd, kit, { street: d.street, base: d.base, windowWalls: 1 })
  const front = plan.find((s) => s.front && s.wall >= 0)?.wall ?? -1
  if (front < 0) return []
  const out: Bed[] = []
  // one gardener to a house: one low evergreen for the row, one tall thing for the corners
  const row = between(h, 2) < 0.6 ? 'boxwood' : 'azalea', corner = between(h, 3) < 0.5 ? 'viburnum' : 'laurel'
  const clipped = 0.6 + 0.5 * between(h, 4), gap = (row === 'boxwood' ? 0.95 : 1.25) * (0.9 + 0.3 * between(h, 5))
  const line = (i: number, from: number, to: number, share: number) => {
    const a = w[i], n = normalOf(a.yaw), ux = (a.b[0] - a.a[0]) / a.len, uy = (a.b[1] - a.a[1]) / a.len
    // clear of a door, its porch and steps, and of the garage
    const shut = plan.filter((s) => s.wall === i && (s.part.startsWith('door-') || s.part === 'porch-floor' || s.part === 'ac-condenser-unit'))
      .map((s) => { const t = (s.at[0] - a.a[0]) * ux + (s.at[1] - a.a[1]) * uy, half = s.width / 2 + (s.part === 'door-front-panelled' ? 0.7 : 0.45); return [t - half, t + half] })
    let k = 0
    for (let t = from; t <= to; t += gap, k++) {
      const end = i === front && (t - from < gap * 0.5 || to - t < gap)
      const r = between(h, 40 + i * 97 + k * 3)
      if (r > share) continue
      if (shut.some(([p, q]) => t > p - 0.35 && t < q + 0.35)) continue
      const off = (end ? 1.25 : 1.0) + 0.12 * (between(h, 41 + i * 97 + k * 3) - 0.5)
      const x = a.a[0] + ux * t + n[0] * off, y = a.a[1] + uy * t + n[1] * off
      out.push({ id: end ? corner : row, x, z: -y, tall: end ? 1.3 + 0.7 * r : clipped * (0.92 + 0.16 * r) })
    }
  }
  line(front, 0.5, w[front].len - 0.5, cls === 'house' ? 0.93 : 0.85)
  // down the sides it is whatever was left over
  if (cls === 'house') for (let i = 0; i < w.length; i++) if (i !== front && w[i].len > 5) line(i, 1.2, w[i].len - 1.2, between(h, 6 + i) < 0.4 ? 0.45 : 0)
  return out
}

/** Every dressed building of the world, by where it stands; planned when somebody comes near. */
export class Beds {
  private readonly cells = new Map<string, { d: Dressed; beds: Bed[] | null }[]>()
  private readonly kit: DressingPart[]
  constructor(kit: DressingPart[]) { this.kit = kit }
  /** returns the world box that changed */
  add(list: Dressed[]): [number, number, number, number] | null {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const d of list) {
      const [x, y] = d.bd.ring[0], k = `${Math.floor(x / CELL)},${Math.floor(-y / CELL)}`, e = { d, beds: null }
      const at = this.cells.get(k)
      if (at) at.push(e)
      else this.cells.set(k, [e])
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, -y); z1 = Math.max(z1, -y)
    }
    return x0 <= x1 ? [x0 - CELL, z0 - CELL, x1 + CELL, z1 + CELL] : null
  }
  within(x0: number, z0: number, x1: number, z1: number): Bed[] {
    const out: Bed[] = []
    // a house is filed under its first corner: look a house's length further
    for (let a = Math.floor(x0 / CELL) - 1; a <= Math.floor(x1 / CELL) + 1; a++) for (let b = Math.floor(z0 / CELL) - 1; b <= Math.floor(z1 / CELL) + 1; b++) {
      for (const e of this.cells.get(`${a},${b}`) ?? []) {
        e.beds ??= bedsOf(e.d, this.kit)
        for (const p of e.beds) if (p.x >= x0 && p.x < x1 && p.z >= z0 && p.z < z1) out.push(p)
      }
    }
    return out
  }
}
