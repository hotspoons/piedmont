// The clay a bridge is made of: quads, boxes, bars and sections swept along a deck, in the world's axes, each with
// its colour, into one flat-shaded mesh. No three.js until the end, so that it can be tested without a renderer.
export type V3 = [number, number, number]
export type RGB = readonly [number, number, number]

export class Shape {
  pos: number[] = []
  nor: number[] = []
  col: number[] = []
  get tris(): number { return this.pos.length / 9 }

  tri(a: V3, b: V3, c: V3, k: RGB): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    if (l < 1e-7) return
    nx /= l; ny /= l; nz /= l
    this.pos.push(...a, ...b, ...c)
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
    this.col.push(...k, ...k, ...k)
  }

  /** a, b, c, d go round it anticlockwise, seen from the side it shows */
  quad(a: V3, b: V3, c: V3, d: V3, k: RGB): void { this.tri(a, b, c, k); this.tri(a, c, d, k) }

  /** a box standing on (x, z): `u` is the way its width runs, `v` its length, both level */
  box(x: number, z: number, u: [number, number], v: [number, number], y0: number, y1: number, k: RGB, bottom = false, top = true): void {
    const p = (a: number, b: number, y: number): V3 => [x + u[0] * a + v[0] * b, y, z + u[1] * a + v[1] * b]
    // u × v up or down decides which way round
    const s = u[1] * v[0] - u[0] * v[1] > 0 ? 1 : -1
    const c: [number, number][] = s > 0 ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : [[-1, -1], [-1, 1], [1, 1], [1, -1]]
    for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; this.quad(p(a[0], a[1], y0), p(b[0], b[1], y0), p(b[0], b[1], y1), p(a[0], a[1], y1), k) }
    if (top) this.quad(p(...c[0], y1), p(...c[1], y1), p(...c[2], y1), p(...c[3], y1), k)
    if (bottom) this.quad(p(...c[3], y0), p(...c[2], y0), p(...c[1], y0), p(...c[0], y0), k)
  }

  /** a round column, by its eight sides */
  column(x: number, z: number, r: number, y0: number, y1: number, k: RGB, sides = 10): void {
    let px = x + r, pz = z
    for (let i = 1; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2, qx = x + r * Math.cos(a), qz = z - r * Math.sin(a)
      this.quad([px, y0, pz], [qx, y0, qz], [qx, y1, qz], [px, y1, pz], k)
      px = qx; pz = qz
    }
  }

  /** a bar from a to b, `w` wide and `h` high (its section turned with it) */
  bar(a: V3, b: V3, w: number, h: number, k: RGB): void {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d)
    if (l < 1e-4) return
    const f: V3 = [d[0] / l, d[1] / l, d[2] / l]
    const g = Math.hypot(f[0], f[2]), r: V3 = g > 1e-3 ? [-f[2] / g, 0, f[0] / g] : [1, 0, 0]
    const u: V3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
    const p = (o: V3, i: number, j: number): V3 => [o[0] + (r[0] * i * w + u[0] * j * h) / 2, o[1] + (r[1] * i * w + u[1] * j * h) / 2, o[2] + (r[2] * i * w + u[2] * j * h) / 2]
    // round the section clockwise, looking along it
    const c: [number, number][] = [[-1, 1], [1, 1], [1, -1], [-1, -1]]
    for (let i = 0; i < 4; i++) { const m = c[i], n = c[(i + 1) % 4]; this.quad(p(a, ...m), p(a, ...n), p(b, ...n), p(b, ...m), k) }
    this.quad(p(a, ...c[3]), p(a, ...c[2]), p(a, ...c[1]), p(a, ...c[0]), k)
    this.quad(p(b, ...c[0]), p(b, ...c[1]), p(b, ...c[2]), p(b, ...c[3]), k)
  }

  /**
   * A line of points across, swept from one cut to the next: `near[i]`, `far[i]`. Seen looking along the bridge the
   * points go clockwise round what is solid, so left to right is a top, and right to left an underside.
   */
  strip(near: readonly V3[], far: readonly V3[], k: RGB | ((i: number) => RGB)): void {
    for (let i = 0; i + 1 < near.length; i++) this.quad(near[i], near[i + 1], far[i + 1], far[i], typeof k === 'function' ? k(i) : k)
  }

  /** the end of a swept section, closed; `back` shows it to someone looking along the bridge */
  cap(ring: readonly V3[], back: boolean, k: RGB): void {
    for (let i = 1; i + 1 < ring.length; i++) { if (back) this.tri(ring[0], ring[i + 1], ring[i], k); else this.tri(ring[0], ring[i], ring[i + 1], k) }
  }
}
