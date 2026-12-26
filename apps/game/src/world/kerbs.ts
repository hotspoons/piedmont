// The street's edge: a gutter pan, a kerb you can see the face of, and the places it lets you through.
//
// The kerb used to belong to the sidewalk, so it stood where the walk did, a verge's width from the
// asphalt, and a street with no walk had none. It belongs to the ROAD. This sweeps one along both
// pavement edges and asks, just outside each edge, whose ground that is:
//
//   nobody's           a kerb
//   a driveway's       the kerb drops to a lip, and the pan runs on across the apron
//   a walk crossing    the same drop: a ramp
//   another street's   nothing; the kerb turns the corner on a radius to that street's edge
import * as THREE from 'three'
import { FLAG } from '../visuals/flags'
import { hash01 } from '../visuals/pavement'
import { Pour } from './pour'
import type { Budget } from './budget'
import { rollUp, type Climbs } from './climb'
import * as T from '../tuning'

/** what the ground just outside an edge says */
export type KerbSay = 'kerb' | 'drop' | 'none'

/**
 * `d`/`who` come from the pavement field at a point `out` metres outside our edge, so with nothing
 * else about, d is `out`. Something nearer than that is another pavement's: a driveway's (who < 0)
 * or a street's.
 */
export function kerbSay(d: number, who: number, out: number, ramp: boolean): KerbSay {
  if (d < out - 0.15) return who < 0 ? 'drop' : 'none'
  return ramp ? 'drop' : 'kerb'
}

export interface KerbOpts {
  /** the pavement field: signed distance to the nearest edge, and whose */
  probe: (x: number, z: number) => { d: number; who: number; gx?: number; gz?: number }
  /** a walk or a crossing goes over this kerb here */
  ramp: (outX: number, outZ: number, inX: number, inZ: number) => boolean
  /** a stretch with no kerb at all: a bridge deck, a ribbon that is not drawn */
  skip?: (s: number) => boolean
  /** the kerb's height above the gutter */
  height: number
  /** the ground behind is lawn: bank it up to the kerb, whose back otherwise stands bare like a plank */
  lawn: boolean
  /** the one surface roads share where they meet (roadsurface.ts); the road's own height without it */
  surface?: (x: number, z: number, own: number) => number
  /** the drawn ground: a pan never lies under the verge */
  ground?: (x: number, z: number) => number | null
  id: string
  /** which road this is, for the corner two kerbed streets share: the lower of the two pours it */
  who?: number
  /** has this road kerbs of its own? */
  kerbed?: (who: number) => boolean
  /** the radius a corner is turned on, metres; 0 leaves it square and mitres the pans */
  corner?: number
  /** told of every corner poured, so nothing grows through it */
  cover?: CornerCover
  /** where the wheels learn of it (climb.ts) */
  climbs?: Climbs
}

type P2 = [number, number]
/** The concrete that fills the corners, as ground: nothing grows there. */
export class CornerCover {
  private cells = new Map<string, { p: P2; a: P2; b: P2; c: P2; r: number }[]>()
  add(p: P2, a: P2, b: P2, c: P2, r: number) {
    const k = `${Math.floor(p[0] / 16)},${Math.floor(p[1] / 16)}`
    this.cells.set(k, [...(this.cells.get(k) ?? []), { p, a, b, c, r }])
  }
  /** signed distance to the curve's edge where a corner has been turned, positive on the lawn; Infinity elsewhere */
  depth(x: number, z: number): number {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16)
    let best = Infinity
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const f of this.cells.get(`${cx + i},${cz + j}`) ?? []) {
      // inside the kite of the corner, the two places the curve starts, and its centre
      const ring = [f.p, f.a, f.c, f.b]
      let pos = 0, neg = 0
      for (let k = 0; k < 4; k++) {
        const u = ring[k], v = ring[(k + 1) % 4], l = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1
        const d = ((v[0] - u[0]) * (z - u[1]) - (v[1] - u[1]) * (x - u[0])) / l
        if (d > 0.05) pos++
        if (d < -0.05) neg++
      }
      if (pos && neg) continue
      best = Math.min(best, f.r - Math.hypot(x - f.c[0], z - f.c[1]))
    }
    return best
  }
  at(x: number, z: number): boolean { return this.depth(x, z) < 0.35 }
}

const OUT = 0.4
export const KERB_STEP = 1
const PAN = () => T.KERB_GUTTER + 0.1

interface Station { s: number; x: number; y: number; z: number; rx: number; rz: number }
/** Where one of our edges runs into another street's: the corner itself, the way that street's edge leaves it, and what to do there. */
interface Corner { p: P2; t: P2; n: P2; u: P2; m: P2; half: number; who: number }

/** the corner's shape from both edges' normals; both streets work out the same one, each from its own side */
export function cornerOf(e: P2, t: P2, n: P2, dB: number, m: P2): Omit<Corner, 'who'> | null {
  const close = -(m[0] * t[0] + m[1] * t[1])
  if (close < 0.35) return null // it runs beside us: two streets merging have no corner
  const p: P2 = [e[0] + (t[0] * dB) / close, e[1] + (t[1] * dB) / close]
  let u: P2 = [-m[1], m[0]]
  if (u[0] * n[0] + u[1] * n[1] < 0) u = [-u[0], -u[1]]
  return { p, t, n, u, m, half: Math.acos(Math.max(-1, Math.min(1, -(t[0] * u[0] + t[1] * u[1])))) / 2 }
}

/** `at(s)` gives the centreline; `half` (a function where a leg draws in) and `off` place the edges as the pavement's do. */
export async function kerbRun(pour: Pour, at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }, s0: number, s1: number, half: number | ((s: number) => number), off: number, o: KerbOpts, budget?: Budget): Promise<void> {
  const n = Math.max(1, Math.round((s1 - s0) / KERB_STEP))
  const station = (s: number): Station => {
    const { pos, dir } = at(s)
    const l = Math.hypot(dir.x, dir.z) || 1
    return { s, x: pos.x, y: pos.y, z: pos.z, rx: -dir.z / l, rz: dir.x / l }
  }
  const rows = Array.from({ length: n + 1 }, (_, i) => station(s0 + ((s1 - s0) * i) / n))
  /** the kerb's section at an edge point, `m` pointing off the pavement; `slide` moves the pan's foot along (dx, dz) to meet its neighbour's */
  const lie = (x: number, z: number, own: number) => {
    const y = o.surface ? o.surface(x, z, own) : own
    // no more than a few centimetres: past that the ground is another level, not a rough edge
    const g = o.ground?.(x, z)
    return g !== null && g !== undefined && g > y && g < y + 0.12 ? g : y
  }
  const cut = (x: number, z: number, mx: number, mz: number, own: number, say: KerbSay, slide?: P2, inset = PAN(), rise = 1) => {
    const y0 = lie(x, z, own)
    const p = (out: number, y: number) => [x + mx * out, y0 + y, z + mz * out]
    const h = Math.max(0.042, (say === 'drop' ? 0.035 : o.height) * rise)
    const foot = [x - mx * inset + (slide?.[0] ?? 0), 0, z - mz * inset + (slide?.[1] ?? 0)]
    // the pan's foot lies on the asphalt THERE: where two roads blend it is not the edge's height
    foot[1] = lie(foot[0], foot[2], own) + 0.042
    return [foot, p(0, 0.038), p(0.02, h), p(0.17, h), p(0.2, h - 0.012), p(0.75, -0.03)]
  }
  /** the same section as a wheel rides it: up round the lip from the pan, over, and down the lawn behind */
  const climb = (row: number[][]): number[][] => {
    const lip = row[2], back = row[4], l = Math.hypot(back[0] - lip[0], back[2] - lip[2]) || 1, mx = (back[0] - lip[0]) / l, mz = (back[2] - lip[2]) / l
    const base = row[1][1] - 0.038, end = row[5]
    return [...rollUp(Math.max(0.02, lip[1] - base)).map(([d, up]) => [lip[0] - mx * d, base + up, lip[2] - mz * d]), row[3], end, [end[0] + mx * 0.4, end[1] - 0.12, end[2] + mz * 0.4]]
  }
  /** drawn clear of the ground, where two roads' heights disagree: nothing for a wheel to meet */
  const hangs = (row: number[][]): boolean => { const g = o.ground?.(row[2][0], row[2][2]); return g !== null && g !== undefined && row[1][1] - g > 0.25 }
  const sweep = (a: number[][], b: number[][], sa: number, sb: number, say: KerbSay) => {
    const h = say === 'drop' ? 0.035 : o.height
    const w = [0, PAN(), PAN() + h, PAN() + h + 0.15, PAN() + h + 0.18, PAN() + h + 0.75]
    for (let k = 0; k < (o.lawn && say === 'kerb' ? 5 : 4); k++) {
      const f = k === 4 ? FLAG.turf : FLAG.kerb
      pour.face([a[k], b[k], b[k + 1], a[k + 1]], [[w[k], sa, f], [w[k], sb, f], [w[k + 1], sb, f], [w[k + 1], sa, f]])
    }
    if (o.climbs && say === 'kerb' && !hangs(a) && !hangs(b)) o.climbs.strip(o.id, climb(a), climb(b))
  }
  for (const side of [-1, 1]) {
    const halfAt = typeof half === 'number' ? () => half : half
    const outAt = (r: Station, out: number): P2 => { const e = side * (halfAt(r.s) + out) + off; return [r.x + r.rx * e, r.z + r.rz * e] }
    const sayAt = (r: Station): KerbSay => {
      if (o.skip?.(r.s)) return 'none'
      const q = outAt(r, OUT), inn = outAt(r, -1)
      const e = o.probe(q[0], q[1])
      // our own pavement bulges a few centimetres past its edge at a kink: that is not another street
      const d = e.who === o.who && e.d > -0.5 ? OUT : e.d
      return kerbSay(d, e.who, OUT, o.ramp(q[0], q[1], inn[0], inn[1]))
    }
    /** what stops the kerb at `r`, whose run carries on along `dirSign` into somebody else's pavement */
    const cornerAt = (r: Station, dirSign: number): Corner | null => {
      const beyond = station(r.s + dirSign * 0.3)
      const q = outAt(beyond, OUT)
      const e = o.probe(q[0], q[1])
      if (e.who < 0 || e.gx === undefined || e.gz === undefined || e.d > OUT || o.skip?.(beyond.s)) return null
      const p = outAt(r, 0)
      const m: P2 = [e.gx, e.gz]
      const c = cornerOf(p, [r.rz * dirSign, -r.rx * dirSign], [r.rx * side, r.rz * side], e.d + m[0] * (p[0] - q[0]) + m[1] * (p[1] - q[1]), m)
      return c && Math.hypot(c.p[0] - p[0], c.p[1] - p[1]) < 2.5 ? { ...c, who: e.who } : null
    }

    // --- the stretches that have a kerb, and what ends each -------------------------------------
    interface Run { a: number; b: number; ca: Corner | null; cb: Corner | null }
    const runs: Run[] = []
    const says = rows.map(sayAt)
    const bisect = (lo: number, hi: number, inLo: boolean) => {
      // THE RUN ENDS WHERE THE OTHER PAVEMENT BEGINS, not at the nearest metre and a half
      for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2; if ((sayAt(station(m)) !== 'none') === inLo) lo = m; else hi = m }
      return inLo ? lo : hi
    }
    for (let i = 0; i <= n; i++) {
      if (says[i] === 'none') continue
      const first = i === 0 || says[i - 1] === 'none', last = i === n || says[i + 1] === 'none'
      if (first) {
        const a = i === 0 ? rows[0].s : bisect(rows[i - 1].s, rows[i].s, false)
        runs.push({ a, b: a, ca: i === 0 ? null : cornerAt(station(a), -1), cb: null })
      }
      if (last) {
        const run = runs[runs.length - 1]
        run.b = i === n ? rows[n].s : bisect(rows[i].s, rows[i + 1].s, true)
        run.cb = i === n ? null : cornerAt(station(run.b), 1)
      }
      if (budget && i % 4 === 0) await budget.tick()
    }

    for (const run of runs) {
      const len = run.b - run.a
      /** how far back from the corner the curve starts; 0 is a square corner */
      const back = (c: Corner | null) => {
        const R = o.corner ?? 0
        if (!c || R <= 0 || c.half < 0.35 || c.half > 1.25) return 0
        const L = Math.min(R / Math.tan(c.half), 6, len * 0.42)
        return L * Math.tan(c.half) < 1.1 ? 0 : L
      }
      const la = back(run.ca), lb = back(run.cb)
      // the arc starts `back` from the corner itself, which is a few centimetres from where the kerb stopped
      const sOfP = (c: Corner, s: number, dirSign: number) => { const p = outAt(station(s), 0); return s + dirSign * ((c.p[0] - p[0]) * c.t[0] + (c.p[1] - p[1]) * c.t[1]) }
      const a = run.ca ? sOfP(run.ca, run.a, -1) + la : run.a
      const b = run.cb ? sOfP(run.cb, run.b, 1) - lb : run.b
      if (b - a < 0.05) continue
      /** a square corner: the foot of the pan goes on to meet the other street's pan, or its asphalt */
      const slide = (c: Corner | null, l: number): P2 | undefined => {
        if (!c || l > 0) return undefined
        const on = o.kerbed?.(c.who) ? PAN() / Math.tan(c.half) : PAN() / Math.tan(2 * c.half)
        const k = Math.max(-0.8, Math.min(0.8, on))
        return [c.t[0] * k, c.t[1] * k]
      }
      const list = [station(a), ...rows.filter((r) => r.s > a + 0.1 && r.s < b - 0.1), station(b)]
      let prev: { r: Station; row: number[][] } | null = null
      for (let i = 0; i < list.length; i++) {
        const r = list[i]
        const say: KerbSay = sayAt(r) === 'drop' ? 'drop' : 'kerb'
        const [ex, ez] = outAt(r, 0)
        const row = cut(ex, ez, r.rx * side, r.rz * side, r.y, say, i === 0 ? slide(run.ca, la) : i === list.length - 1 ? slide(run.cb, lb) : undefined)
        if (prev) {
          const pr = prev.row, sa = prev.r.s
          sweep(pr, row, sa, r.s, say)
          // a storm drain now and then on a full kerb: a grate in the pan and a throat in the face
          const cell = Math.floor(r.s / 58)
          if (say === 'kerb' && r.s - sa > KERB_STEP * 0.8 && Math.floor(sa / 58) !== cell && hash01(`${o.id}:${side}:${cell}`) < 0.55) {
            pour.pad([pr[0], row[0], row[1], pr[1]], KERB_STEP, PAN(), FLAG.grate)
            const lift = (v: number[], f: number[], t: number) => [v[0] + (f[0] - v[0]) * t - r.rx * side * 0.006, v[1] + (f[1] - v[1]) * t, v[2] + (f[2] - v[2]) * t - r.rz * side * 0.006]
            pour.face([lift(pr[1], pr[2], 0.1), lift(row[1], row[2], 0.1), lift(row[1], row[2], 0.85), lift(pr[1], pr[2], 0.85)], Array(4).fill([0, 0, FLAG.throat]))
          }
        }
        prev = { r, row }
        if (budget) await budget.tick()
      }
      if (run.ca && la) turn(run.ca, la, station(a))
      if (run.cb && lb) turn(run.cb, lb, station(b))
    }

    /** the kerb round the corner, and the concrete between it and the two streets */
    function turn(c: Corner, L: number, from: Station) {
      const R = L * Math.tan(c.half)
      const theirs = o.kerbed?.(c.who) ?? false
      const t1 = outAt(from, 0)
      // their edge may bend on the way: the curve lands on the edge there, along it there
      let t2: P2 = [c.p[0] + c.u[0] * L, c.p[1] + c.u[1] * L], u = c.u
      const e = o.probe(t2[0], t2[1])
      if (e.who === c.who && e.gx !== undefined && e.gz !== undefined && Math.abs(e.d) < 2) {
        t2 = [t2[0] - e.gx * e.d, t2[1] - e.gz * e.d]
        u = [-e.gz, e.gx]
        if (u[0] * c.u[0] + u[1] * c.u[1] < 0) u = [-u[0], -u[1]]
      }
      o.cover?.add(c.p, t1, t2, [t1[0] + c.n[0] * R, t1[1] + c.n[1] * R], R)
      if (theirs && (o.who ?? 0) >= c.who) return
      const round = Math.PI - 2 * c.half
      const k = (4 / 3) * Math.tan(round / 4) * R
      const q1: P2 = [t1[0] + c.t[0] * k, t1[1] + c.t[1] * k], q2: P2 = [t2[0] - u[0] * k, t2[1] - u[1] * k]
      const N = Math.max(4, Math.round((round * R) / 0.6))
      const own = from.y
      const inn = theirs ? PAN() / Math.tan(c.half) : PAN() / Math.tan(2 * c.half)
      const hx = c.p[0] - c.n[0] * PAN() + c.t[0] * inn, hz = c.p[1] - c.n[1] * PAN() + c.t[1] * inn
      const hub = [hx, lie(hx, hz, own) + 0.042, hz]
      const bez = (i: 0 | 1, w: number) => { const v = 1 - w; return v * v * v * t1[i] + 3 * v * v * w * q1[i] + 3 * v * w * w * q2[i] + w * w * w * t2[i] }
      const slope = (i: 0 | 1, w: number) => { const v = 1 - w; return v * v * (q1[i] - t1[i]) + 2 * v * w * (q2[i] - q1[i]) + w * w * (t2[i] - q2[i]) }
      // which way the lawn lies from the direction of travel; the same all the way round
      const hand = Math.sign(-c.t[1] * c.n[0] + c.t[0] * c.n[1]) || 1
      let prev: number[][] | null = null
      for (let i = 0; i <= N; i++) {
        const w = i / N, x = bez(0, w), z = bez(1, w), dx = slope(0, w), dz = slope(1, w), l = Math.hypot(dx, dz) || 1
        const mx = (-dz / l) * hand, mz = (dx / l) * hand
        const say: KerbSay = o.ramp(x + mx * OUT, z + mz * OUT, x - mx, z - mz) ? 'drop' : 'kerb'
        // a street with no kerb of its own: ours runs out into its edge instead of ending in a stump
        const row = theirs ? cut(x, z, mx, mz, own, say) : cut(x, z, mx, mz, own, say, undefined, PAN() * (1 - w), Math.min(1, (1 - w) * 4))
        if (prev) {
          const s = (j: number) => (j * round * R) / N
          sweep(prev, row, s(i - 1), s(i), say)
          pour.face([prev[0], row[0], hub, hub], [[0, s(i - 1), FLAG.kerb], [0, s(i), FLAG.kerb], [0.3, s(i), FLAG.kerb], [0.3, s(i - 1), FLAG.kerb]])
        }
        prev = row
      }
    }
  }
}

/** the kerb round a cul-de-sac's bulb: the same run, along a circle, broken where the street comes in */
export async function kerbRing(pour: Pour, x: number, y: number, z: number, radius: number, o: KerbOpts, budget?: Budget): Promise<void> {
  // the centreline is a circle of radius/2 with its outer edge on the bulb's rim; the inner side is
  // well inside the pavement, so the probe says "not mine" there and nothing is drawn
  const at = (s: number) => {
    const a = s / radius
    return { pos: new THREE.Vector3(x + (Math.cos(a) * radius) / 2, y, z + (Math.sin(a) * radius) / 2), dir: new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)) }
  }
  await kerbRun(pour, at, 0, Math.PI * 2 * radius, radius / 2, 0, { ...o, corner: 0 }, budget)
}
