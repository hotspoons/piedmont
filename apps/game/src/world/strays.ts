// What grows where nobody mows: along the foot of a wall, under a fence and a guard rail, round the edge of a car
// park, at the foot of a pole.
//
// Nobody maps a weed. The lines a mower and a broom cannot follow are all on the map already, and the plants are the
// undergrowth's (flora/undergrowth.ts), so this is only a list of places: no mesh, no draw call of its own. How many
// come up is the upkeep of the spot (world/upkeep.ts); at 0 the list is empty and costs nothing.
import { slowNoise } from './upkeep'

export type StrayKind = 'wall' | 'fence' | 'rail' | 'lot' | 'pole'
export interface Stray { id: string; /** world x, z */ x: number; z: number; tall: number }
interface Run { ax: number; az: number; bx: number; bz: number; kind: StrayKind; /** to the side the plants stand on; 0 either */ side: number }

const CELL = 16
/** metres between the places one may come up, and how many of them do where nobody cares at all */
const RULE: Record<StrayKind, { step: number; share: number; off: [number, number]; tall: [number, number]; ids: [string, number][] }> = {
  wall: { step: 0.6, share: 0.42, off: [0.08, 0.3], tall: [0.16, 0.6], ids: [['short-grass', 0.42], ['weed', 0.8], ['tall-grass', 0.96], ['goldenrod', 1]] },
  fence: { step: 0.42, share: 0.72, off: [0.02, 0.24], tall: [0.28, 0.95], ids: [['tall-grass', 0.5], ['weed', 0.78], ['short-grass', 0.93], ['goldenrod', 1]] },
  rail: { step: 0.38, share: 0.8, off: [-0.2, 0.35], tall: [0.25, 0.8], ids: [['tall-grass', 0.55], ['short-grass', 0.75], ['weed', 0.94], ['aster', 1]] },
  lot: { step: 0.5, share: 0.6, off: [0.05, 0.4], tall: [0.18, 0.75], ids: [['short-grass', 0.4], ['tall-grass', 0.7], ['weed', 0.97], ['goldenrod', 1]] },
  pole: { step: 0.13, share: 0.75, off: [0.05, 0.22], tall: [0.2, 0.7], ids: [['short-grass', 0.4], ['tall-grass', 0.75], ['weed', 1]] },
}
const h32 = (a: number, b: number, k: number) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(k, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export class Strays {
  private readonly cells = new Map<number, Run[]>()
  runs = 0
  private static key(i: number, j: number) { return (i + 32768) * 65536 + j + 32768 }

  /** a line in site metres (x east, y north); answers the world box that changed */
  add(line: readonly (readonly number[])[], kind: StrayKind, closed = false): [number, number, number, number] | null {
    let twice = 0
    if (closed) line.forEach((p, i) => { const q = line[(i + 1) % line.length]; twice += p[0] * q[1] - q[0] * p[1] })
    // out of a ring that runs anticlockwise is to the right of the way it runs
    const side = closed ? (twice > 0 ? 1 : -1) : 0
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < line.length - (closed ? 0 : 1); i++) {
      const p = line[i], q = line[(i + 1) % line.length], r: Run = { ax: p[0], az: -p[1], bx: q[0], bz: -q[1], kind, side }
      if (!Number.isFinite(r.ax + r.az + r.bx + r.bz) || Math.hypot(r.bx - r.ax, r.bz - r.az) < 0.1) continue
      const x0 = Math.min(r.ax, r.bx) - 0.5, x1 = Math.max(r.ax, r.bx) + 0.5, z0 = Math.min(r.az, r.bz) - 0.5, z1 = Math.max(r.az, r.bz) + 0.5
      // only the cells the line itself comes to, or a mile of rail across the grid would be in a square mile of them
      const n = Math.max(1, Math.ceil(Math.hypot(r.bx - r.ax, r.bz - r.az) / 6)), seen = new Set<number>()
      for (let k = 0; k <= n; k++) for (const [ex, ez] of [[0, 0], [0.5, 0.5], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]]) {
        const key = Strays.key(Math.floor((r.ax + ((r.bx - r.ax) * k) / n + ex) / CELL), Math.floor((r.az + ((r.bz - r.az) * k) / n + ez) / CELL))
        if (seen.has(key)) continue
        seen.add(key)
        const at = this.cells.get(key)
        if (at) at.push(r)
        else this.cells.set(key, [r])
      }
      this.runs++
      box[0] = Math.min(box[0], x0); box[1] = Math.min(box[1], z0); box[2] = Math.max(box[2], x1); box[3] = Math.max(box[3], z1)
    }
    return box[0] <= box[2] ? box : null
  }
  /** something that stands on one foot */
  addPole(x: number, y: number) { return this.add([[x - 0.2, y], [x + 0.2, y]], 'pole') }

  /**
   * What has come up in a world box. `amount`: 0 to 1, how far gone a spot is; `free`: may anything stand there.
   */
  within(x0: number, z0: number, x1: number, z1: number, amount: (x: number, z: number) => number, free: (x: number, z: number) => boolean, density = 1): Stray[] {
    const out: Stray[] = [], seen = new Set<Run>()
    for (let i = Math.floor(x0 / CELL); i <= Math.floor((x1 - 1e-6) / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor((z1 - 1e-6) / CELL); j++) {
      for (const r of this.cells.get(Strays.key(i, j)) ?? []) {
        if (seen.has(r)) continue
        seen.add(r)
        const rule = RULE[r.kind], dx = r.bx - r.ax, dz = r.bz - r.az, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len
        const a = Math.round(r.ax * 10), b = Math.round(r.az * 10)
        let near = -1, amt = 0
        for (let t = rule.step * 0.5, k = 0; t < len; t += rule.step, k++) {
          const along = t + (h32(a, b, k * 7 + 1) - 0.5) * rule.step
          const off = rule.off[0] + (rule.off[1] - rule.off[0]) * h32(a, b, k * 7 + 2), s = r.side || (h32(a, b, k * 7 + 3) < 0.5 ? -1 : 1)
          // to the right of the way it runs, in x and z: (-uz, ux)
          const x = r.ax + ux * along - uz * off * s, z = r.az + uz * along + ux * off * s
          if (x < x0 || x >= x1 || z < z0 || z >= z1) continue
          if (near < 0 || t - near > 5) { near = t; amt = amount(x, z) }
          if (amt <= 0.02) continue
          // in company: a thick yard of it, and then none
          const crowd = slowNoise(x + 200, z, 2.6) * 0.7 + slowNoise(x, z + 90, 9) * 0.6
          if (h32(a, b, k * 7 + 4) > rule.share * density * Math.pow(amt, 1.15) * crowd * 1.75) continue
          if (!free(x, z)) continue
          const pick = h32(a, b, k * 7 + 5), u = h32(a, b, k * 7 + 6)
          out.push({ id: rule.ids.find(([, to]) => pick <= to)![0], x, z, tall: (rule.tall[0] + (rule.tall[1] - rule.tall[0]) * u * u) * (0.55 + 0.6 * amt) })
        }
      }
    }
    return out
  }
}
