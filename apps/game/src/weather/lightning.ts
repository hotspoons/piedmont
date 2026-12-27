// When and where lightning strikes, from nothing but the weather's cells: as often as each says, in the cloud or to
// the ground. No three.js: what draws it is visuals/lightning.ts.
import { clamp } from './relations'
import type { Cell } from './state'

export interface Strike {
  x: number
  z: number
  /** metres above the ground: where in the tower the light is, and the floor the bolt leaves from */
  height: number
  base: number
  /** to the ground, with a bolt to be seen; or inside the cloud */
  ground: boolean
  seed: number
  /** 0 to 1 */
  power: number
}

/** Seconds between two flashes, at the least. More than three a second can bring on a seizure, whatever a real storm does. */
export const REST = 0.7
/** nobody is struck: a bolt keeps this far from the eye, metres */
const SAFE = 250

export class Lightning {
  private since = REST

  /** the strike that begins in these `dt` seconds, if one does. `rnd` gives 0 to 1 */
  tick(dt: number, cells: Cell[], eyeX: number, eyeZ: number, rnd: () => number = Math.random): Strike | null {
    this.since += dt
    let all = 0
    for (const c of cells) all += c.flashes
    if (all <= 0 || this.since < REST || rnd() > 1 - Math.exp((-all * dt) / 60)) return null
    let pick = rnd() * all
    const c = cells.find((v) => (pick -= v.flashes) <= 0) ?? cells[cells.length - 1]
    this.since = 0
    const way = rnd() * 2 * Math.PI, off = c.radius * Math.sqrt(rnd()), ground = rnd() < 0.3
    let x = c.x + Math.cos(way) * off, z = c.z + Math.sin(way) * off
    const d = Math.hypot(x - eyeX, z - eyeZ)
    if (ground && d < SAFE) { x = eyeX + ((x - eyeX) / (d || 1)) * SAFE + (d ? 0 : SAFE); z = eyeZ + ((z - eyeZ) / (d || 1)) * SAFE }
    return { x, z, base: c.base, height: ground ? c.base + 500 : c.base + (c.top - c.base) * (0.15 + 0.5 * rnd()), ground, seed: Math.floor(rnd() * 1e9), power: 0.55 + 0.45 * rnd() }
  }
}

/** How bright, `age` seconds after it began: up at once, one weaker stroke down the same path, gone in under a second. */
export function glow(age: number): number {
  if (age < 0 || age > 0.9) return 0
  return Math.exp(-age / 0.09) + (age > 0.17 ? 0.55 * Math.exp(-(age - 0.17) / 0.14) : 0)
}

export type Point = [x: number, y: number, z: number]
/** The bolt from the cloud's floor to the ground, metres from its foot: a jagged stem (`w` 1) and side branches that stop on the way. */
export function boltPath(base: number, seed: number): { from: Point; to: Point; w: number }[] {
  let s = (seed | 0) || 1
  const rnd = () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296 }
  const jag = (a: Point, b: Point, splits: number): Point[] => {
    let line = [a, b]
    let sway = 0.17 * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    for (let k = 0; k < splits; k++) {
      line = line.flatMap((p, i) => (i ? [[(line[i - 1][0] + p[0]) / 2 + (rnd() - 0.5) * sway, (line[i - 1][1] + p[1]) / 2 + (rnd() - 0.5) * sway * 0.4, (line[i - 1][2] + p[2]) / 2 + (rnd() - 0.5) * sway] as Point, p] : [p]))
      sway *= 0.55
    }
    return line
  }
  const out: { from: Point; to: Point; w: number }[] = [], lay = (line: Point[], w: (t: number) => number) => { for (let i = 1; i < line.length; i++) out.push({ from: line[i - 1], to: line[i], w: w(i / line.length) }) }
  const stem = jag([(rnd() - 0.5) * base * 0.5, base + 150, (rnd() - 0.5) * base * 0.5], [0, 0, 0], 6)
  lay(stem, () => 1)
  for (let k = 0; k < 5; k++) {
    const at = stem[Math.floor(stem.length * (0.12 + 0.6 * rnd()))], long = at[1] * (0.25 + 0.4 * rnd()), way = rnd() * 2 * Math.PI
    lay(jag(at, [at[0] + Math.cos(way) * long * 0.75, Math.max(20, at[1] - long), at[2] + Math.sin(way) * long * 0.75], 4), (t) => 0.5 * (1 - 0.8 * t))
  }
  return out
}

/** metres a second */
export const SOUND = 340
/** past this nobody hears it, metres: the sound is bent up and away */
export const HEARD = 18_000

/** Thunder `d` metres off, as samples: a crack when it is near, and the rest of the bolt arriving later and duller the further it is. */
export function thunder(d: number, seed: number, rate: number): Float32Array<ArrayBuffer> {
  let s = (seed | 0) || 1
  const rnd = () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296 }
  const near = Math.exp(-d / 1100), long = 4.5 + 3 * rnd() + 2.5 * clamp(d / 6000), out = new Float32Array(Math.round(rate * long))
  // the parts of the channel, each its own clap: close by, its foot comes first and drowns the rest
  const claps = Array.from({ length: 9 }, (_, i) => ({ at: i ? 0.1 + rnd() ** 1.4 * long * 0.6 : 0.01 + 0.25 * (1 - near) * rnd(), loud: i ? 0.25 + 0.6 * rnd() : 0.6 + 3 * near, fade: 0.3 + 0.9 * rnd() }))
  const cut = 1 - Math.exp((-2 * Math.PI * (70 + 900 * near + 260 * Math.exp(-d / 5000))) / rate)
  let a = 0, b = 0, c = 0, top = 1e-6
  for (let i = 0; i < out.length; i++) {
    const t = i / rate
    let e = 0
    for (const k of claps) if (t > k.at) { const u = t - k.at, rise = 0.004 + 0.09 * (1 - near); e += k.loud * Math.min(1, u / rise) * Math.exp(-u / k.fade) }
    const white = 2 * rnd() - 1
    a += (white - a) * cut
    b += (a - b) * cut
    // no direct current, and the crack over it all
    c += (b - c) * 0.002
    const v = (b - c) * e + white * near * near * 0.05 * Math.exp(-t / 0.07)
    out[i] = v * Math.min(1, (long - t) / 0.8)
    top = Math.max(top, Math.abs(out[i]))
  }
  for (let i = 0; i < out.length; i++) out[i] *= 0.9 / top
  return out
}
/** how loud, 0 to 1 */
export const loudness = (d: number) => clamp((1 / (1 + (d / 1800) ** 1.3)) * (1 - clamp((d - HEARD * 0.6) / (HEARD * 0.4))))
