// WHERE THE WATER IS, for whatever wants to stand there: the streams, the ponds and rivers, and the sea.
//
// The water comes with its vector tiles and is drawn by water.ts. Nothing that plants asked about it, so grass,
// saplings and grown trees stood in the middle of a twelve-metre creek; and when the streams were asked about, a
// tidal creek at Annapolis was still a field of dead tufts from bank to bank, because it is no stream but the sea
// (2026-12-27). Everything that plants asks here: scene.ts for the ground near the eye, keepout.ts for the far woods.
//
// Pure: no THREE, no tuning, no DOM.
import { inRing } from './footprintmask'
import type { WaterArea, WaterLine } from './water'

const CELL = 32

const EARTH_M = 6_371_000
/**
 * How far still water lies under the level of the map's middle, `x`, `z` metres from it: 2 m at 5 km, 12 m at the
 * edge of a 25 km one. The ground and the roads are in a frame that touches the earth at its anchor and so fall away
 * with it (site.ts); water drawn flat stood 12 m deep over the parks along the Potomac.
 */
export const earthFall = (x: number, z: number): number => -(x * x + z * z) / (2 * EARTH_M)
/** the sea is drawn this much over its level, or it and the flat ground it lies on show through each other (water.ts placeSea) */
export const SEA_DRAW_LIFT = 0.35
/** ground this little under the drawn sea is still its shore */
export const SEA_SHORE = 0.1
/** ground lower than this, in metres above sea level, is under a sea that stands at `level`: the water, the planting and the map all ask this */
export const seaLine = (level: number): number => level + SEA_DRAW_LIFT - SEA_SHORE
/** the sea as the planting asks about it: its level, and whether this world's ground falls away with the earth */
export interface SeaRule { level: number; round: boolean }
/**
 * Does the sea stand over ground of this height? There is no survey of its bed: open water comes flat at about the tide it
 * was flown at, so ground much lower is a quarry or a dry dock far from any coast, and grows things unless the sea is `shown`
 * there. A level somebody chose is a flood, and covers everything under it.
 */
export function seaOver(ground: number, x: number, z: number, sea: SeaRule, shown = false): boolean {
  const over = seaLine(sea.level) + (sea.round ? earthFall(x, z) : 0) - ground
  return over > 0 && (shown || sea.level !== 0 || over < 2)
}

interface Area { ring: [number, number][]; x0: number; y0: number; x1: number; y1: number }

/** how far past a cell its banks are looked for */
const BANK = 4

export class Channels {
  /** cell → ax, az, bx, bz, half width, ... */
  private readonly cells = new Map<string, number[]>()
  private readonly areas: Area[] = []
  private readonly seen = new Set<string>()
  /** cell → all water, or the areas whose bank runs through it; worked out when it is first asked about */
  private readonly open = new Map<string, true | Area[]>()

  /** Take a tile's water; returns the box it lies in ([x0, z0, x1, z1], world), or null if there is none. */
  add(lines: readonly WaterLine[] | null | undefined, areas?: readonly Pick<WaterArea, 'id' | 'ring'>[] | null): [number, number, number, number] | null {
    let box: [number, number, number, number] | null = null
    for (const l of lines ?? []) {
      if (l.culvert) continue
      for (let i = 1; i < l.pts.length; i++) {
        const half = Math.max(0.6, ((l.pts[i - 1][3] ?? l.width_m) + (l.pts[i][3] ?? l.width_m)) / 2) / 2
        const ax = l.pts[i - 1][0], az = -l.pts[i - 1][1], bx = l.pts[i][0], bz = -l.pts[i][1]
        const x0 = Math.min(ax, bx) - half, x1 = Math.max(ax, bx) + half, z0 = Math.min(az, bz) - half, z1 = Math.max(az, bz) + half
        box = box ? [Math.min(box[0], x0), Math.min(box[1], z0), Math.max(box[2], x1), Math.max(box[3], z1)] : [x0, z0, x1, z1]
        for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let b = Math.floor(z0 / CELL); b <= Math.floor(z1 / CELL); b++) {
          const k = `${a},${b}`, had = this.cells.get(k)
          if (had) had.push(ax, az, bx, bz, half); else this.cells.set(k, [ax, az, bx, bz, half])
        }
      }
    }
    for (const a of areas ?? []) {
      const id = `${a.id}:${a.ring?.[0]}`
      if (!(a.ring?.length >= 3) || this.seen.has(id)) continue
      this.seen.add(id)
      const e: Area = { ring: a.ring, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
      for (const [x, y] of a.ring) { e.x0 = Math.min(e.x0, x); e.y0 = Math.min(e.y0, y); e.x1 = Math.max(e.x1, x); e.y1 = Math.max(e.y1, y) }
      this.areas.push(e)
      this.open.clear()
      box = box ? [Math.min(box[0], e.x0), Math.min(box[1], -e.y1), Math.max(box[2], e.x1), Math.max(box[3], -e.y0)] : [e.x0, -e.y1, e.x1, -e.y0]
    }
    return box
  }

  /** what a cell is to the ponds and rivers */
  private look(i: number, j: number): true | Area[] {
    const x0 = i * CELL, y0 = j * CELL, x1 = x0 + CELL, y1 = y0 + CELL, banks: Area[] = []
    for (const a of this.areas) {
      if (a.x0 > x1 + BANK || a.x1 < x0 - BANK || a.y0 > y1 + BANK || a.y1 < y0 - BANK) continue
      const r = a.ring
      let cut = false
      for (let k = 0, p = r.length - 1; k < r.length && !cut; p = k++) cut = !(Math.max(r[p][0], r[k][0]) < x0 - BANK || Math.min(r[p][0], r[k][0]) > x1 + BANK || Math.max(r[p][1], r[k][1]) < y0 - BANK || Math.min(r[p][1], r[k][1]) > y1 + BANK)
      if (cut) banks.push(a)
      else if (inRing(r, x0 + CELL / 2, y0 + CELL / 2)) return true
    }
    return banks
  }

  private inArea(x: number, y: number, bank: number): boolean {
    if (!this.areas.length) return false
    const i = Math.floor(x / CELL), j = Math.floor(y / CELL), k = `${i},${j}`
    let c = this.open.get(k)
    if (!c) this.open.set(k, (c = this.look(i, j)))
    if (c === true) return true
    for (const a of c) {
      if (!inRing(a.ring, x, y)) continue
      if (bank <= 0) return true
      let d = Infinity, ex = 0, ey = 0
      for (let n = 0, p = a.ring.length - 1; n < a.ring.length; p = n++) {
        const [ax, ay] = a.ring[p], dx = a.ring[n][0] - ax, dy = a.ring[n][1] - ay, l2 = dx * dx + dy * dy
        const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0, qx = ax + dx * t, qy = ay + dy * t, q = Math.hypot(x - qx, y - qy)
        if (q < d) { d = q; ex = qx; ey = qy }
      }
      if (d >= bank) return true
      // a river cut in two has an edge down its middle, which is no bank: there is more water just past it
      const s = 0.2 / Math.max(d, 1e-6), px = ex + (ex - x) * s, py = ey + (ey - y) * s
      if (c.some((o) => o !== a && inRing(o.ring, px, py))) return true
    }
    return false
  }

  /** Is this in the water? `bank` metres of its edge (up to 4) do not count: rushes stand in the shallows. */
  at(x: number, z: number, bank = 0): boolean {
    if (this.inArea(x, -z, bank)) return true
    const c = this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`)
    if (!c) return false
    for (let i = 0; i < c.length; i += 5) {
      const dx = c[i + 2] - c[i], dz = c[i + 3] - c[i + 1], l2 = dx * dx + dz * dz
      const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - c[i]) * dx + (z - c[i + 1]) * dz) / l2)) : 0
      const ex = x - c[i] - dx * t, ez = z - c[i + 1] - dz * t, r = c[i + 4] - bank
      if (r > 0 && ex * ex + ez * ez < r * r) return true
    }
    return false
  }
}
