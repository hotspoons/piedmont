// Where the streams run, for whatever wants to stand there.
//
// The channels come with their vector tiles and are drawn by water.ts. Nothing that plants asked
// about them, so grass, saplings and grown trees stood in the middle of a twelve-metre creek.
import type { WaterLine } from './water'

const CELL = 32

export class Channels {
  /** cell → ax, az, bx, bz, half width, ... */
  private readonly cells = new Map<string, number[]>()

  /** Take a tile's streams; returns the box they lie in ([x0, z0, x1, z1], world), or null if there are none. */
  add(lines: readonly WaterLine[] | null | undefined): [number, number, number, number] | null {
    let box: [number, number, number, number] | null = null
    for (const l of lines ?? []) {
      if (l.culvert) continue
      const half = Math.max(0.6, l.width_m) / 2
      for (let i = 1; i < l.pts.length; i++) {
        const ax = l.pts[i - 1][0], az = -l.pts[i - 1][1], bx = l.pts[i][0], bz = -l.pts[i][1]
        const x0 = Math.min(ax, bx) - half, x1 = Math.max(ax, bx) + half, z0 = Math.min(az, bz) - half, z1 = Math.max(az, bz) + half
        box = box ? [Math.min(box[0], x0), Math.min(box[1], z0), Math.max(box[2], x1), Math.max(box[3], z1)] : [x0, z0, x1, z1]
        for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let b = Math.floor(z0 / CELL); b <= Math.floor(z1 / CELL); b++) {
          const k = `${a},${b}`, had = this.cells.get(k)
          if (had) had.push(ax, az, bx, bz, half); else this.cells.set(k, [ax, az, bx, bz, half])
        }
      }
    }
    return box
  }

  /** Is this in the water? `bank` metres of its edge do not count: rushes stand in the shallows. */
  at(x: number, z: number, bank = 0): boolean {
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
