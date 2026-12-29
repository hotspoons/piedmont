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
  // the field runs 0.4 m past a drive's own edge, to keep grass off it: the drive itself is what the kerb drops for
  if (who < 0) return d < -0.3 || ramp ? 'drop' : 'kerb'
  if (d < out - 0.15) return 'none'
  return ramp ? 'drop' : 'kerb'
}

/** what is left standing of a dropped kerb: a low rounded lip above the gutter, metres */
export const KERB_LIP = 0.06
/** a kerb goes down to its lip, and up again, over this length */
export const KERB_TAPER = 1
/** how tall the kerb stands at `s`, given the stretches it is dropped for */
export function kerbTall(s: number, drops: readonly (readonly [number, number])[], full: number): number {
  let away = KERB_TAPER
  for (const [a, b] of drops) away = Math.min(away, s < a ? a - s : s > b ? s - b : 0)
  const lip = Math.min(KERB_LIP, full)
  return lip + ((full - lip) * away) / KERB_TAPER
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
  /** that surface where our own street may be out of reach: round a corner, on the way to the other street's edge */
  meet?: (x: number, z: number, own: number) => number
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
  /** how far the road goes either way of the piece asked for: a corner just past the end of a piece shapes this one too */
  reach?: [number, number]
  /** where the wheels learn of it (climb.ts) */
  climbs?: Climbs
  /** whose the climbs are, to take them away again; the road's, unless said */
  owner?: string
}

type P2 = [number, number]
/** The concrete that fills the corners, as ground: nothing grows there. */
export class CornerCover {
  private cells = new Map<string, { p: P2; a: P2; b: P2; c: P2; r: number }[]>()
  add(p: P2, a: P2, b: P2, c: P2, r: number) {
    const k = `${Math.floor(p[0] / 16)},${Math.floor(p[1] / 16)}`
    // a stretch that is built again turns the same corners again
    const had = (this.cells.get(k) ?? []).filter((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) > 0.01 || Math.hypot(q.a[0] - a[0], q.a[1] - a[1]) > 0.01)
    this.cells.set(k, [...had, { p, a, b, c, r }])
  }
  private pads = new Map<string, P2[][]>()
  /** a flat piece of concrete, its corners in order: the wing beside a driveway's mouth. No grass, but a walk goes over it */
  pad(ring: P2[]) {
    const k = `${Math.floor(ring[0][0] / 16)},${Math.floor(ring[0][1] / 16)}`
    const at = this.pads.get(k)
    if (at?.some((q) => q.length === ring.length && q.every((v, i) => Math.hypot(v[0] - ring[i][0], v[1] - ring[i][1]) < 0.01))) return
    if (at) at.push(ring)
    else this.pads.set(k, [ring])
  }
  /** signed distance to the curve's edge where a corner has been turned, positive on the lawn; Infinity elsewhere */
  depth(x: number, z: number): number { return this.reach(x, z, false) }
  private reach(x: number, z: number, pads: boolean): number {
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
    if (pads) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const ring of this.pads.get(`${cx + i},${cz + j}`) ?? []) {
      let lo = Infinity, hi = -Infinity
      for (let k = 0; k < ring.length; k++) {
        const u = ring[k], v = ring[(k + 1) % ring.length], l = Math.hypot(v[0] - u[0], v[1] - u[1])
        if (l < 1e-6) continue
        const d = ((v[0] - u[0]) * (z - u[1]) - (v[1] - u[1]) * (x - u[0])) / l
        lo = Math.min(lo, d); hi = Math.max(hi, d)
      }
      // inside, every side has the point on the same hand
      const d = Math.min(-lo, hi)
      if (d < 0.6) best = Math.min(best, d)
    }
    return best
  }
  at(x: number, z: number): boolean { return this.reach(x, z, true) < 0.35 }
}

const OUT = 0.4
export const KERB_STEP = 1
/** how far past its own ends a piece looks for a corner */
const CORNER_SIGHT = 12
const PAN = () => T.KERB_GUTTER + 0.1
/** how far under the foot of a pan the asphalt beside it lies: still over the street's own, which it is laid on */
const PAN_DEEP = 0.02
const under = (p: number[]) => [p[0], p[1] - PAN_DEEP, p[2]]

type Meet = { kind: 'step'; by: number; end: number } | { kind: 'nose'; gap: number; n: P2; t: P2; who: number }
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
  const [lo0, hi0] = o.reach ?? [s0, s1]
  // the piece's own stations, and a corner's length of the road either side of it
  const before = Math.floor(Math.min(CORNER_SIGHT, Math.max(0, s0 - lo0)) / KERB_STEP), after = Math.floor(Math.min(CORNER_SIGHT, Math.max(0, hi0 - s1)) / KERB_STEP)
  const rows: Station[] = []
  for (let i = -before; i <= n + after; i++) {
    rows.push(station(i < 0 ? s0 + i * KERB_STEP : i > n ? s1 + (i - n) * KERB_STEP : s0 + ((s1 - s0) * i) / n))
    if (budget && i % 8 === 0) await budget.tick()
  }
  const last = rows.length - 1
  /** the kerb's section at an edge point, `m` pointing off the pavement; `slide` moves the pan's foot along (dx, dz) to meet its neighbour's */
  const lie = (x: number, z: number, own: number, on = o.surface) => {
    const y = on ? on(x, z, own) : own
    // no more than a few centimetres: past that the ground is another level, not a rough edge
    const g = o.ground?.(x, z)
    return g !== null && g !== undefined && g > y && g < y + 0.12 ? g : y
  }
  const cut = (x: number, z: number, mx: number, mz: number, own: number, tall: number, slide?: P2, inset = PAN(), on = o.surface) => {
    const y0 = lie(x, z, own, on)
    const p = (out: number, y: number) => [x + mx * out, y0 + y, z + mz * out]
    const h = Math.max(0.042, tall)
    const foot = [x - mx * inset + (slide?.[0] ?? 0), 0, z - mz * inset + (slide?.[1] ?? 0)]
    // the pan's foot lies on the asphalt THERE: where two roads blend it is not the edge's height
    foot[1] = lie(foot[0], foot[2], own, on) + 0.042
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
  const sweep = (a: number[][], b: number[][], sa: number, sb: number, ha: number, hb: number) => {
    const h = Math.max(ha, hb), stands = h > KERB_LIP + 0.005
    const w = [0, PAN(), PAN() + h, PAN() + h + 0.15, PAN() + h + 0.18, PAN() + h + 0.75]
    for (let k = 0; k < (o.lawn && stands ? 5 : 4); k++) {
      const f = k === 4 ? FLAG.turf : FLAG.kerb
      pour.face([a[k], b[k], b[k + 1], a[k + 1]], [[w[k], sa, f], [w[k], sb, f], [w[k + 1], sb, f], [w[k + 1], sa, f]])
    }
    if (o.climbs && stands && !hangs(a) && !hangs(b)) o.climbs.strip(o.owner ?? o.id, climb(a), climb(b))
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

    /**
     * A road that runs beside ours, or on from it, has no corner with it. `step`: its edge starts here, `by` further out
     * (it carries ours on and is wider, or ends along ours), and the kerb eases out to its edge. `nose`: the two close on a median, and the kerbs meet round its tip.
     */
    const meetAt = (r: Station, dirSign: number): Meet | null => {
      const p = outAt(r, 0), t: P2 = [r.rz * dirSign, -r.rx * dirSign], m: P2 = [r.rx * side, r.rz * side]
      const ask = (on: number, out: number) => { const x = p[0] + t[0] * on + m[0] * out, z = p[1] + t[1] * on + m[1] * out, e = o.probe(x, z); return e.who >= 0 && e.who !== o.who && e.gx !== undefined && e.gz !== undefined && o.kerbed?.(e.who) ? { d: e.d, who: e.who, n: [e.gx, e.gz] as P2 } : null }
      const end = dirSign > 0 ? hi0 : lo0, left = Math.abs(end - r.s) < 6 ? Math.abs(end - r.s) : 0
      const on = ask(left + 1, 0)
      if (on && on.d < -0.12 && on.d > -4 && on.n[0] * m[0] + on.n[1] * m[1] > 0.8) return { kind: 'step', by: -on.d, end: left ? end : r.s + dirSign * 0.6 }
      const e = ask(0, OUT) // from our own edge the nearest is us
      if (e) e.d += OUT
      if (e && e.d > 0.2 && e.d < 1.2 && e.n[0] * m[0] + e.n[1] * m[1] < -0.8) return { kind: 'nose', gap: e.d, n: e.n, t, who: e.who }
      return null
    }

    // --- the stretches that have a kerb, and what ends each -------------------------------------
    interface Run { a: number; b: number; ca: Corner | null; cb: Corner | null; /** what is there instead of a corner */ ma?: Meet | null; mb?: Meet | null }
    const runs: Run[] = []
    const says: KerbSay[] = []
    for (const [i, r] of rows.entries()) { says.push(sayAt(r)); if (budget && i % 4 === 0) await budget.tick() }
    const bisect = (lo: number, hi: number, inLo: boolean) => {
      // THE RUN ENDS WHERE THE OTHER PAVEMENT BEGINS, not at the nearest metre and a half
      for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2; if ((sayAt(station(m)) !== 'none') === inLo) lo = m; else hi = m }
      return inLo ? lo : hi
    }
    for (let i = 0; i <= last; i++) {
      if (says[i] === 'none') continue
      const first = i === 0 || says[i - 1] === 'none', ends = i === last || says[i + 1] === 'none'
      if (first) {
        const a = i === 0 ? rows[0].s : bisect(rows[i - 1].s, rows[i].s, false)
        runs.push({ a, b: a, ca: i === 0 ? null : cornerAt(station(a), -1), cb: null })
      }
      if (ends) {
        const run = runs[runs.length - 1]
        run.b = i === last ? rows[last].s : bisect(rows[i].s, rows[i + 1].s, true)
        run.cb = i === last ? null : cornerAt(station(run.b), 1)
      }
      if (budget && i % 4 === 0) await budget.tick()
    }

    for (const run of runs) {
      if (!run.ca && (run.a > rows[0].s || run.a <= lo0 + 0.01)) run.ma = meetAt(station(run.a), -1)
      if (!run.cb && (run.b < rows[last].s || run.b >= hi0 - 0.01)) run.mb = meetAt(station(run.b), 1)
      // a scrap between two roads that part: a metre of kerb on its own in the asphalt
      if (!run.ca && !run.cb && run.b - run.a < 2.5 && run.a > rows[0].s && run.b < rows[last].s) continue
      if (run.ma?.kind === 'step') run.a = run.ma.end
      if (run.mb?.kind === 'step') run.b = run.mb.end
      const len = run.b - run.a
      const ease = (s: number, m: Meet | null | undefined) => {
        if (m?.kind !== 'step') return 0
        const u = Math.max(0, 1 - Math.abs(s - m.end) / Math.min(len * 0.45, 1 + 1.6 * m.by))
        return m.by * u * u * (3 - 2 * u)
      }
      const shift = (s: number) => ease(s, run.ma) + ease(s, run.mb)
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
      if (budget) await budget.tick()
      const ta = run.ca && la ? bend(run.ca, la, station(a)) : null, tb = run.cb && lb ? bend(run.cb, lb, station(b)) : null
      // --- where it is dropped, from the nearest metre in to the place itself, and on round the corners
      const drops: [number, number][] = [...(ta?.drops ?? []).map(([u, v]): [number, number] => [a - v, a - u]), ...(tb?.drops ?? []).map(([u, v]): [number, number] => [b + u, b + v])]
      const within = rows.map((r, i) => ({ s: r.s, low: says[i] === 'drop' })).filter((r) => r.s >= run.a && r.s <= run.b)
      const flip = (lo: number, hi: number, low: boolean) => { for (let k = 0; k < 5; k++) { const m = (lo + hi) / 2; if ((sayAt(station(m)) === 'drop') === low) lo = m; else hi = m } return (lo + hi) / 2 }
      for (let i = 0; i < within.length; i++) {
        if (!within[i].low) continue
        const from = i === 0 ? within[0].s : flip(within[i - 1].s, within[i].s, false)
        while (i + 1 < within.length && within[i + 1].low) i++
        drops.push([from, i + 1 < within.length ? flip(within[i].s, within[i + 1].s, true) : within[i].s])
      }
      const tall = (s: number) => kerbTall(s, drops, o.height)
      if (budget) await budget.tick()
      if (ta && run.a >= s0 && run.a <= s1) turn(ta, (w) => tall(a - w))
      if (tb && run.b >= s0 && run.b <= s1) turn(tb, (w) => tall(b + w))
      if (run.ma?.kind === 'nose' && run.a >= s0 && run.a <= s1) tip(run.ma, station(run.a))
      if (run.mb?.kind === 'nose' && run.b >= s0 && run.b <= s1) tip(run.mb, station(run.b))
      if (budget) await budget.tick()
      // this piece's share of it
      const from = Math.max(a, s0), to = Math.min(b, s1)
      if (to - from < 0.05) continue
      /** a square corner: the foot of the pan goes on to meet the other street's pan, or its asphalt */
      const slide = (c: Corner | null, l: number): P2 | undefined => {
        if (!c || l > 0) return undefined
        const on = o.kerbed?.(c.who) ? PAN() / Math.tan(c.half) : PAN() / Math.tan(2 * c.half)
        const k = Math.max(-0.8, Math.min(0.8, on))
        return [c.t[0] * k, c.t[1] * k]
      }
      // a station at every bend of its top as well as every metre
      const marks = drops.flatMap(([u, v]) => [u - KERB_TAPER, u, v, v + KERB_TAPER]).filter((s) => s > from + 0.05 && s < to - 0.05)
      const inner = rows.filter((r) => r.s > from + 0.1 && r.s < to - 0.1 && !marks.some((s) => Math.abs(s - r.s) < 0.1))
      const list = [station(from), ...[...inner, ...marks.map(station)].sort((p, q) => p.s - q.s), station(to)]
      let prev: { r: Station; row: number[][]; h: number; out: number } | null = null
      for (let i = 0; i < list.length; i++) {
        const r = list[i], h = tall(r.s)
        const out = shift(r.s)
        const [ex, ez] = outAt(r, out)
        const row = cut(ex, ez, r.rx * side, r.rz * side, r.y, h, i === 0 && from === a ? slide(run.ca, la) : i === list.length - 1 && to === b ? slide(run.cb, lb) : undefined)
        if (prev) {
          const pr = prev.row, sa = prev.r.s
          sweep(pr, row, sa, r.s, prev.h, h)
          // where it eases out, asphalt from the pan to our own, which goes on straight
          if (prev.out + out > 0.02) {
            const at = (q: Station) => { const p = outAt(q, -PAN()); return [p[0], lie(p[0], p[1], q.y) + 0.042 - PAN_DEEP, p[1]] }
            pour.face([under(pr[0]), under(row[0]), at(r), at(prev.r)], [[0, sa, FLAG.street], [0, r.s, FLAG.street], [0.3, r.s, FLAG.street], [0.3, sa, FLAG.street]])
            o.cover?.pad([outAt(prev.r, 0), outAt(r, 0), outAt(r, out + 0.2), outAt(prev.r, prev.out + 0.2)])
          }
          // a storm drain now and then on a full kerb: a grate in the pan and a throat in the face
          const cell = Math.floor(r.s / 58)
          if (Math.min(prev.h, h) > o.height - 0.001 && r.s - sa > KERB_STEP * 0.8 && Math.floor(sa / 58) !== cell && hash01(`${o.id}:${side}:${cell}`) < 0.55) {
            pour.pad([pr[0], row[0], row[1], pr[1]], KERB_STEP, PAN(), FLAG.grate)
            const lift = (v: number[], f: number[], t: number) => [v[0] + (f[0] - v[0]) * t - r.rx * side * 0.006, v[1] + (f[1] - v[1]) * t, v[2] + (f[2] - v[2]) * t - r.rz * side * 0.006]
            pour.face([lift(pr[1], pr[2], 0.1), lift(row[1], row[2], 0.1), lift(row[1], row[2], 0.85), lift(pr[1], pr[2], 0.85)], Array(4).fill([0, 0, FLAG.throat]))
          }
        }
        prev = { r, row, h, out }
        if (budget) await budget.tick()
      }
    }

    /** the kerbs of two roads that close on each other, joined round the tip of what is between them */
    function tip(m: Extract<Meet, { kind: 'nose' }>, from: Station) {
      if ((o.who ?? 0) >= m.who) return
      const p = outAt(from, 0), R = m.gap / 2, c: P2 = [p[0] - m.n[0] * R, p[1] - m.n[1] * R], N = 6
      const top = [c[0], lie(c[0], c[1], from.y) + o.height, c[1]]
      let prev: number[][] | null = null
      for (let i = 0; i <= N; i++) {
        const a = (Math.PI * i) / N, ux = m.n[0] * Math.cos(a) + m.t[0] * Math.sin(a), uz = m.n[1] * Math.cos(a) + m.t[1] * Math.sin(a)
        const row = cut(c[0] + ux * R, c[1] + uz * R, -ux, -uz, from.y, o.height).slice(0, 3)
        if (prev) for (let k = 0; k < 3; k++) {
          const s = (j: number) => (Math.PI * R * j) / N, w = [0, PAN(), PAN() + o.height, PAN() + o.height + R]
          pour.face([prev[k], row[k], row[k + 1] ?? top, prev[k + 1] ?? top], [[w[k], s(i - 1), FLAG.kerb], [w[k], s(i), FLAG.kerb], [w[k + 1], s(i), FLAG.kerb], [w[k + 1], s(i - 1), FLAG.kerb]])
        }
        prev = row
      }
    }

    /** the curve round a corner, `L` back from it, and where along it the kerb is dropped */
    function bend(c: Corner, L: number, from: Station) {
      const R = L * Math.tan(c.half)
      const t1 = outAt(from, 0)
      // their edge may bend on the way: the curve lands on the edge there, along it there
      let t2: P2 = [c.p[0] + c.u[0] * L, c.p[1] + c.u[1] * L], u = c.u
      const e = o.probe(t2[0], t2[1])
      if (e.who === c.who && e.gx !== undefined && e.gz !== undefined && Math.abs(e.d) < 2) {
        t2 = [t2[0] - e.gx * e.d, t2[1] - e.gz * e.d]
        u = [-e.gz, e.gx]
        if (u[0] * c.u[0] + u[1] * c.u[1] < 0) u = [-u[0], -u[1]]
      }
      const round = Math.PI - 2 * c.half
      const k = (4 / 3) * Math.tan(round / 4) * R
      const q1: P2 = [t1[0] + c.t[0] * k, t1[1] + c.t[1] * k], q2: P2 = [t2[0] - u[0] * k, t2[1] - u[1] * k]
      const N = Math.max(4, Math.round((round * R) / 0.6))
      const bez = (i: 0 | 1, w: number) => { const v = 1 - w; return v * v * v * t1[i] + 3 * v * v * w * q1[i] + 3 * v * w * w * q2[i] + w * w * w * t2[i] }
      const slope = (i: 0 | 1, w: number) => { const v = 1 - w; return v * v * (q1[i] - t1[i]) + 2 * v * w * (q2[i] - q1[i]) + w * w * (t2[i] - q2[i]) }
      // which way the lawn lies from the direction of travel; the same all the way round
      const hand = Math.sign(-c.t[1] * c.n[0] + c.t[0] * c.n[1]) || 1
      const long = round * R
      const pts = Array.from({ length: N + 1 }, (_, i) => {
        const w = i / N, dx = slope(0, w), dz = slope(1, w), l = Math.hypot(dx, dz) || 1
        return { x: bez(0, w), z: bez(1, w), mx: (-dz / l) * hand, mz: (dx / l) * hand, w, s: w * long }
      })
      // on along the other street too: what drops the kerb just past the curve brings it down on the curve
      const z = pts[N], m = Math.ceil(KERB_TAPER / 0.5)
      const asked = [...pts, ...Array.from({ length: m }, (_, i) => ({ ...z, x: z.x + u[0] * 0.5 * (i + 1), z: z.z + u[1] * 0.5 * (i + 1), s: long + 0.5 * (i + 1) }))]
      const drops: [number, number][] = []
      const half = long / N / 2
      for (const q of asked) {
        const ox = q.x + q.mx * OUT, oz = q.z + q.mz * OUT, g = o.probe(ox, oz)
        if (!o.ramp(ox, oz, q.x - q.mx, q.z - q.mz) && !(g.who < 0 && g.d < -0.3)) continue
        const was = drops[drops.length - 1]
        if (was && q.s - half <= was[1] + 0.02) was[1] = q.s + half
        else drops.push([q.s - half, q.s + half])
      }
      return { c, R, t1, t2, pts, drops, own: from.y, long }
    }

    /** the kerb round it with its pan, and the asphalt the two streets fill the corner with */
    function turn({ c, R, t1, t2, pts, own }: ReturnType<typeof bend>, tall: (s: number) => number) {
      const theirs = o.kerbed?.(c.who) ?? false
      o.cover?.add(c.p, t1, t2, [t1[0] + c.n[0] * R, t1[1] + c.n[1] * R], R)
      if (theirs && (o.who ?? 0) >= c.who) return
      const inn = theirs ? PAN() / Math.tan(c.half) : PAN() / Math.tan(2 * c.half)
      const hx = c.p[0] - c.n[0] * PAN() + c.t[0] * inn, hz = c.p[1] - c.n[1] * PAN() + c.t[1] * inn
      const meet = o.meet ?? o.surface
      // from a pan's foot to the corner in steps, each on the surface there: the two streets lean differently
      const reach = Math.max(...pts.map((q) => Math.hypot(q.x - hx, q.z - hz))), K = Math.max(1, Math.min(8, Math.ceil(reach / 0.9)))
      const spoke = (foot: number[]) => Array.from({ length: K + 1 }, (_, k) => {
        const f = k / K, x = foot[0] + (hx - foot[0]) * f, z = foot[2] + (hz - foot[2]) * f
        return k ? [x, lie(x, z, own, meet) + 0.042 - PAN_DEEP, z] : under(foot)
      })
      let prev: { row: number[][]; s: number; h: number; to: number[][] } | null = null
      for (const { x, z, mx, mz, w, s } of pts) {
        // a street with no kerb of its own: ours runs out into its edge instead of ending in a stump
        const h = theirs ? tall(s) : tall(s) * Math.min(1, (1 - w) * 4)
        const row = cut(x, z, mx, mz, own, h, undefined, theirs ? PAN() : PAN() * (1 - w), meet), to = spoke(row[0])
        if (prev) {
          sweep(prev.row, row, prev.s, s, prev.h, h)
          for (let k = 0; k < K; k++) pour.face([prev.to[k], to[k], to[k + 1], prev.to[k + 1]], [[0, prev.s, FLAG.street], [0, s, FLAG.street], [0.3, s, FLAG.street], [0.3, prev.s, FLAG.street]])
        }
        prev = { row, s, h, to }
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
