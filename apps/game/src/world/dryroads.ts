/**
 * ROADS BELOW THE SEA, AND DRY. The sea is one plane under the whole map, and the ground hides it. A road that dives into a
 * tunnel goes deeper than the sea stands (3rd Street in Washington: 12 m), and there the plane lay across it. So the
 * stretches of road that lie lower than the sea are kept, and the sea is left out along the nearest of them.
 *
 * Plain numbers, no renderer. World metres: x east, z south.
 */

/** how many stretches the sea leaves out at once: the nearest */
export const DRY_MOST = 24
/** past the pavement: the walls, or the foot of the bank */
const BESIDE_M = 5
/** a stretch is one straight piece, this long at most, and no further than this off the road's own line */
const PIECE_M = 60, OFF_M = 0.5

export interface LowStation { s: number; x: number; z: number; y: number; half: number; off: number; dx: number; dz: number }
interface Stretch { ax: number; az: number; bx: number; bz: number; half: number }

export const DRY_PARS = /* glsl */ `
uniform vec4 uDry[${DRY_MOST * 2}];
void dryCut(vec3 w) {
  for (int i = 0; i < ${DRY_MOST}; i++) {
    float wide = uDry[i * 2 + 1].x;
    if (wide <= 0.0) break;
    vec2 a = uDry[i * 2].xy, d = uDry[i * 2].zw - a, q = w.xz - a;
    float t = clamp(dot(q, d) / max(dot(d, d), 0.01), 0.0, 1.0);
    if (length(q - d * t) < wide) discard;
  }
}
`

export class DryRoads {
  private readonly list: Stretch[] = []
  private readonly who = new Set<number>()
  private at = { x: Infinity, z: Infinity, n: -1 }
  readonly uniforms = { uDry: { value: new Float32Array(DRY_MOST * 8) } }

  /** the stations of a road that are lower than the sea and on no bridge, in order; the same road twice counts once */
  add(who: number, low: readonly LowStation[]): void {
    if (!low.length || this.who.has(who)) return
    this.who.add(who)
    const mid = (q: LowStation): [number, number] => [q.x - q.dz * q.off, q.z + q.dx * q.off]
    for (let i = 0; i < low.length;) {
      const [ax, az] = mid(low[i])
      let k = i + 1, half = low[i].half
      while (k < low.length && low[k].s - low[k - 1].s < 8 && low[k].s - low[i].s < PIECE_M) {
        const [bx, bz] = mid(low[k]), l = Math.hypot(bx - ax, bz - az) || 1
        let off = 0
        for (let j = i + 1; j < k; j++) { const [x, z] = mid(low[j]); off = Math.max(off, Math.abs((x - ax) * (bz - az) - (z - az) * (bx - ax)) / l) }
        if (off > OFF_M) break
        half = Math.max(half, low[k].half)
        k++
      }
      const [bx, bz] = mid(low[k - 1])
      this.list.push({ ax, az, bx, bz, half: half + BESIDE_M })
      // the next piece starts where this one ends, so that nothing lies between
      i = k < low.length && low[k].s - low[k - 1].s < 8 && k - 1 > i ? k - 1 : k
    }
  }
  private off(q: Stretch, x: number, z: number): number {
    const dx = q.bx - q.ax, dz = q.bz - q.az, t = Math.min(1, Math.max(0, ((x - q.ax) * dx + (z - q.az) * dz) / Math.max(0.01, dx * dx + dz * dz)))
    return Math.hypot(x - q.ax - dx * t, z - q.az - dz * t) - q.half
  }
  /** is this the bed of such a road? */
  dry(x: number, z: number): boolean { return this.list.some((q) => this.off(q, x, z) < 0) }
  /** the nearest ones for the sea's material, as the eye moves */
  follow(x: number, z: number): void {
    if (this.list.length === this.at.n && Math.hypot(x - this.at.x, z - this.at.z) < 20) return
    this.at = { x, z, n: this.list.length }
    const near = this.list.map((q) => ({ q, d: this.off(q, x, z) })).filter((v) => v.d < 3000).sort((a, b) => a.d - b.d).slice(0, DRY_MOST)
    // two vec4 a stretch: its two ends; how wide. A width of 0 ends the list
    this.uniforms.uDry.value.fill(0)
    near.forEach(({ q }, i) => this.uniforms.uDry.value.set([q.ax, q.az, q.bx, q.bz, q.half], i * 8))
  }
}
