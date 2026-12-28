// A BRIDGE, BUILT: from the plan (bridgeplan.ts) and the kind (bridgetype.ts) to four heaps of triangles, concrete and
// steel, each with what is only seen from near by apart, and one more that is what a car can hit. Pure.
import type { BridgeColour } from './bridgetype'
import { levelAt, pierPoint, pointAt, SUNK, type BridgePlan, type Deck, type PierPlan, type Row, type Site } from './bridgeplan'
import { Shape, type RGB, type V3 } from './shape'

export interface BridgeParts { stone: Shape; steel: Shape; nearStone: Shape; nearSteel: Shape; solid: Shape }

/** linear colours */
const CONCRETE: RGB = [0.35, 0.335, 0.305], PALE: RGB = [0.4, 0.385, 0.35], SHADE: RGB = [0.28, 0.27, 0.25], DARK: RGB = [0.035, 0.034, 0.032], ZINC: RGB = [0.36, 0.38, 0.39]
const PAINT: Record<BridgeColour, RGB> = {
  concrete: CONCRETE, white: [0.72, 0.72, 0.7], stone: [0.42, 0.38, 0.31], green: [0.075, 0.15, 0.105], blue: [0.11, 0.2, 0.3], grey: [0.23, 0.26, 0.27], rust: [0.13, 0.062, 0.035], red: [0.28, 0.045, 0.03], wood: [0.24, 0.17, 0.105],
}
/** the deck's top under the asphalt, which is laid on it */
const TOP = -0.05
const KERB = 0.18
const BED: RGB = [0.085, 0.085, 0.085]
/** how far a parapet's foot stands in from the outside of the deck */
export const PARAPET_M = 0.45
const FENCE = 1.1

const mix = (a: RGB, t: number): RGB => [a[0] * t, a[1] * t, a[2] * t]

/** the cuts a deck is drawn with: where the asphalt has its own, and wherever something changes; none that a straight line says as well */
export function cutsOf(deck: Deck, plan: BridgePlan, step: number): Row[] {
  const { s0, s1, row, design } = deck, at = new Set<number>([s0, s1])
  for (let k = Math.ceil((s0 + 0.05) / step); k * step < s1 - 0.05; k++) at.add(k * step)
  const curved = design.type === 'arch' || design.type === 'haunched'
  if (curved) for (let k = 0; k + 1 < plan.rests.length; k++) {
    const a = plan.rests[k], b = plan.rests[k + 1], n = design.type === 'arch' ? 16 : 8
    for (let i = 0; i <= n; i++) at.add(a + (b - a) * (design.type === 'arch' ? (1 - Math.cos((Math.PI * i) / n)) / 2 : i / n))
  }
  const rows = [...at].sort((a, b) => a - b).filter((s, i, all) => !i || s - all[i - 1] > 0.02).map(row)
  // where a parapet starts or stops, to half a metre
  const flips: Row[] = []
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i]
    for (const key of ['ol', 'or'] as const) if (a[key] !== b[key]) {
      let lo = a.s, hi = b.s
      while (hi - lo > 0.5) { const m = (lo + hi) / 2; if (row(m)[key] === a[key]) lo = m; else hi = m }
      flips.push(row(lo), row(hi))
    }
  }
  const all = [...rows, ...flips].sort((a, b) => a.s - b.s).filter((q, i, l) => !i || q.s - l[i - 1].s > 0.02)
  const nums = (q: Row) => [q.x, q.z, q.yl, q.yr, q.l, q.r, q.pl, q.pr, q.wl, q.wr, curved ? plan.depth(q.s) : 0]
  const v = all.map(nums), out = [all[0]]
  for (let i = 1, last = 0; i < all.length; i++) {
    if (i === all.length - 1) { out.push(all[i]); break }
    const far = i + 1, span = all[far].s - all[last].s
    let keep = span > 60 || all[i].ol !== all[last].ol || all[i].or !== all[last].or || all[i].il !== all[last].il || all[i].ir !== all[last].ir || all[i].ol !== all[far].ol || all[i].or !== all[far].or
    for (let j = last + 1; j <= i && !keep; j++) {
      const t = (all[j].s - all[last].s) / span
      keep = v[j].some((n, k) => Math.abs(n - (v[last][k] + (v[far][k] - v[last][k]) * t)) > (k < 4 ? 0.015 : 0.04))
    }
    if (keep) { out.push(all[i]); last = i }
  }
  return out
}

/** the points of one side of the deck, from the paving out over the edge: right side; the left is its mirror */
type Side = 1 | -1

export function buildBridge(deck: Deck, plan: BridgePlan, site: Site, opts: { step: number; /** the ground beside the road at an end, `u` across; null past it */ bank?: (end: 0 | 1, u: number) => number | null }): BridgeParts {
  const { design, facts } = deck, { type, rail } = design, path = facts.on === 'path', railway = facts.on === 'rail'
  const out: BridgeParts = { stone: new Shape(), steel: new Shape(), nearStone: new Shape(), nearSteel: new Shape(), solid: new Shape() }
  const paint = PAINT[design.colour], timber = type === 'timber'
  const body: RGB = timber ? PAINT.wood : type === 'arch' ? paint : design.colour === 'white' ? PAINT.white : CONCRETE, light: RGB = timber || type === 'arch' ? mix(body, 1.12) : PALE
  const rows = cutsOf(deck, plan, opts.step)
  const P = (q: Row, u: number, dy: number): V3 => { const [x, z] = pointAt(q, u); return [x, levelAt(q, u) + dy, z] }
  const each = (f: (a: Row, b: Row) => void) => { for (let i = 1; i < rows.length; i++) f(rows[i - 1], rows[i]) }
  const edge = (q: Row, side: Side) => (side > 0 ? q.r : q.l), pave = (q: Row, side: Side) => (side > 0 ? q.pr : q.pl), walk = (q: Row, side: Side) => (side > 0 ? q.wr : q.wl), open = (q: Row, side: Side) => (side > 0 ? q.or : q.ol)
  /** a line of points out from the middle to one side, swept so that its outside shows */
  const sweep = (to: Shape, a: Row, b: Row, side: Side, f: (q: Row) => [number, number][], k: RGB | ((i: number) => RGB)) => {
    const near = f(a).map(([u, dy]) => P(a, u, dy)), far = f(b).map(([u, dy]) => P(b, u, dy))
    if (side > 0) to.strip(near, far, k)
    else { near.reverse(); far.reverse(); const n = near.length - 2; to.strip(near, far, typeof k === 'function' ? (i) => k(n - i) : k) }
  }
  const slabT = path ? 0.28 : timber ? 0.3 : 0.4

  // --- the deck: its shoulders, its walks, its edges --------------------------------------------------------------
  each((a, b) => {
    // all of a foot bridge is its deck; of a road's, what the asphalt does not cover
    if (path || railway) {
      const top = (q: Row) => [q.pl, q.pr].map((u) => P(q, u, 0)), k = path ? (timber || facts.tags.surface === 'wood' ? PAINT.wood : PALE) : mix(SHADE, 0.8)
      out.stone.strip(top(a), top(b), k)
      out.solid.strip(top(a), top(b), k)
    }
    // what the asphalt lies on: all there is to see from above while the road itself is not laid
    else { const bed = (q: Row) => [q.pl, q.pr].map((u) => P(q, u, -0.3)); out.stone.strip(bed(a), bed(b), BED) }
    for (const side of [1, -1] as Side[]) {
      if (side > 0 ? a.ir && b.ir : a.il && b.il) continue
      const lip = (q: Row): [number, number][] => {
        const e = edge(q, side), p = pave(q, side), w = walk(q, side), base = path || railway ? 0 : TOP, foot = p + side * 0.3
        return w > 0 ? [[p - side * 0.35, base], [foot, base], [foot, KERB], [e, KERB]] : [[p - side * (path || railway ? 0 : 0.35), base], [e, base]]
      }
      sweep(out.stone, a, b, side, lip, (i) => (walk(a, side) > 0 && i > 0 ? PALE : timber ? body : SHADE))
      sweep(out.solid, a, b, side, lip, body)
      if (type !== 'truss' || !path) sweep(out.stone, a, b, side, (q) => { const e = edge(q, side); return [[e, KERB * (walk(q, side) > 0 ? 1 : 0)], [e, -slabT]] }, light)
    }
  })

  // --- what carries it ------------------------------------------------------------------------------------------
  const under = (q: Row) => plan.depth(q.s)
  const girders = (to: Shape, k: RGB, n: number, web: number, flange: number, inset: number) => {
    each((a, b) => {
      // the underside of the slab, right to left
      out.stone.strip([P(a, a.r, -slabT), P(a, a.l, -slabT)], [P(b, b.r, -slabT), P(b, b.l, -slabT)], timber ? body : CONCRETE)
      for (let i = 0; i < n; i++) {
        const u = (q: Row) => { const lo = q.l + inset, hi = q.r - inset; return n === 1 ? (lo + hi) / 2 : lo + ((hi - lo) * i) / (n - 1) }
        const ring = (q: Row): V3[] => { const c = u(q), d = under(q), t = Math.min(0.2, d * 0.12); return ([[c + web, -slabT], [c + web, -d + t], [c + flange, -d + t], [c + flange, -d], [c - flange, -d], [c - flange, -d + t], [c - web, -d + t], [c - web, -slabT]] as [number, number][]).map(([x, y]) => P(q, x, y)) }
        to.strip(ring(a), ring(b), k)
      }
    })
    for (const [q, back] of [[rows[0], true], [rows[rows.length - 1], false]] as const) for (let i = 0; i < n; i++) {
      const lo = q.l + inset, hi = q.r - inset, c = n === 1 ? (lo + hi) / 2 : lo + ((hi - lo) * i) / (n - 1), d = under(q)
      to.cap([P(q, c - flange, -slabT), P(q, c + flange, -slabT), P(q, c + flange, -d), P(q, c - flange, -d)], back, k)
    }
  }
  const width = Math.max(...rows.map((q) => q.r - q.l))
  /** a closed section: right edge, underside, left edge */
  const hull = (f: (q: Row) => [number, number][], k: RGB) => {
    each((a, b) => out.stone.strip(f(a).map(([u, y]) => P(a, u, y)), f(b).map(([u, y]) => P(b, u, y)), k))
    for (const [q, back] of [[rows[0], true], [rows[rows.length - 1], false]] as const) out.stone.cap(f(q).map(([u, y]) => P(q, u, y)), back, k)
  }
  if (type === 'slab' || type === 'culvert' || type === 'arch') {
    const lip = type === 'arch' ? 0 : 0.25
    hull((q) => { const d = Math.max(slabT + 0.02, under(q)); return [[q.r, -slabT], [q.r - lip, -slabT], [q.r - lip, -d], [q.l + lip, -d], [q.l + lip, -slabT], [q.l, -slabT]] }, body)
  } else if (type === 'box' || type === 'haunched' || type === 'cable' || type === 'suspension') {
    const cells = width > 19 ? 2 : 1
    for (let c = 0; c < cells; c++) hull((q) => {
      const w = (q.r - q.l) / cells, a = q.l + c * w, b = a + w, d = under(q), arm = Math.min(2.6, w * 0.22)
      return [[b, -slabT], [b - arm, -slabT - 0.22], [b - arm - Math.min(0.7, d * 0.2), -d], [a + arm + Math.min(0.7, d * 0.2), -d], [a + arm, -slabT - 0.22], [a, -slabT]]
    }, body)
  } else if (timber) girders(out.stone, body, Math.max(2, Math.round(width / 1.6)), 0.1, 0.1, 0.25)
  else if (type === 'beam') girders(out.stone, CONCRETE, Math.max(2, Math.round((width - 2) / 2.5) + 1), 0.16, 0.36, 1)
  else girders(out.steel, paint, path ? 2 : railway ? 2 : Math.max(2, Math.round((width - 2) / 3) + 1), path ? 0.05 : 0.04, path ? 0.14 : 0.25, path ? 0.25 : railway ? Math.min(1.1, width * 0.25) : 1.1)

  // --- piers ----------------------------------------------------------------------------------------------------
  const boxAt = (to: Shape[], q: Row, u: number, skew: number, half: number, thick: number, y0: number, y1: number, k: RGB, bottom = false) => {
    const [x, z] = pierPoint(q, u, skew), c = Math.cos(skew), s = Math.sin(skew)
    // along the pier, and square to it
    const ux = q.rx * c + q.rz * s, uz = q.rz * c - q.rx * s
    for (const t of to) t.box(x, z, [ux * half, uz * half], [-uz * thick, ux * thick], y0, y1, k, bottom)
  }
  for (const p of plan.piers) {
    const q = deck.row(p.s), d = plan.depth(p.s), seat = Math.min(q.yl, q.yr) - d
    if (p.kind === 'tower') { tower(p, q); continue }
    const capH = timber || path || p.kind === 'wall' ? (type === 'arch' ? 0 : 0.35) : p.kind === 'columns' ? 1.15 : 1.5, bearing = timber || type === 'arch' || type === 'box' ? 0.02 : 0.12
    const top = seat - bearing, tight = 1 / Math.cos(p.skew), across = (p.from + p.to) / 2, reach = ((p.to - p.from) / 2) * tight
    if (capH) {
      if (p.kind === 'single' && !timber && reach > p.half + 0.8) {
        // a hammerhead: its arms are thin at their ends
        const c = Math.cos(p.skew), s = Math.sin(p.skew), u: [number, number] = [q.rx * c + q.rz * s, q.rz * c - q.rx * s], v: [number, number] = [-u[1], u[0]], [x, z] = pierPoint(q, across, p.skew), t = p.thick + 0.12
        const at = (a: number, b: number, y: number): V3 => [x + u[0] * a + v[0] * b, y, z + u[1] * a + v[1] * b]
        const ring = (b: number): V3[] => [at(-reach, b, top), at(reach, b, top), at(reach, b, top - 0.6), at(p.half, b, top - capH - 0.4), at(-p.half, b, top - capH - 0.4), at(-reach, b, top - 0.6)]
        const n = ring(-t), f = ring(t), forward = q.rz * v[0] - q.rx * v[1] > 0
        const [a, b] = forward ? [n, f] : [f, n]
        out.stone.strip([...a, a[0]], [...b, b[0]], body); out.stone.cap(a, true, body); out.stone.cap(b, false, body)
        boxAt([out.solid], q, across, p.skew, reach, t, top - capH, top, body, true)
      } else boxAt([out.stone, out.solid], q, across, p.skew, reach, p.thick + 0.12, top - capH, top, body, true)
    }
    for (const c of p.cols) {
      const [x, z] = pierPoint(q, c.across, p.skew), y0 = c.foot - SUNK, y1 = top - capH + 0.02
      if (p.kind === 'columns' && !timber) { out.stone.column(x, z, p.half, y0, y1, body); out.solid.column(x, z, p.half, y0, y1, body, 6) } else if (timber) { out.stone.column(x, z, p.half, y0, y1, body, 6); out.solid.column(x, z, p.half, y0, y1, body, 4) } else boxAt([out.stone, out.solid], q, c.across, p.skew, p.half * (p.kind === 'wall' ? tight : 1), p.thick, y0, p.kind === 'wall' && type === 'arch' ? seat + 0.3 : y1, body)
    }
    // the bearings the girders sit on
    if (bearing > 0.05 && !path) for (let u = p.from + 0.6; u <= p.to - 0.5; u += 2.5) boxAt([out.nearStone], q, u, p.skew, 0.28, 0.28, top, seat + 0.03, DARK)
  }

  function tower(p: PierPlan, q: Row): void {
    const deckY = (q.yl + q.yr) / 2, main = Math.max(60, deck.design.span), up = main * (type === 'cable' ? 0.22 : 0.115) + 4
    for (const c of p.cols) {
      boxAt([out.stone, out.solid], q, c.across, 0, p.half * 1.5, p.thick * 1.5, c.foot - SUNK, Math.min(deckY - 3, c.foot + 3), body)
      boxAt([out.stone, out.solid], q, c.across, 0, p.half, p.thick, c.foot - SUNK, deckY + up, light)
    }
    const mid = (p.from + p.to) / 2, reach = (p.to - p.from) / 2
    for (const y of [deckY - plan.depth(p.s) - 2.2, deckY + up * 0.55, deckY + up - 3]) if (y > deckY + 5.5 || y < deckY) boxAt([out.stone], q, mid, 0, reach, p.thick * 0.7, y, y + 2, light, true)
  }

  // --- cables ---------------------------------------------------------------------------------------------------
  const towers = plan.piers.filter((p) => p.kind === 'tower')
  if (towers.length === 2) {
    const [a, b] = towers, main = b.s - a.s, up = Math.max(60, design.span) * (type === 'cable' ? 0.22 : 0.115) + 4, back = Math.min(main * 0.42, a.s - deck.s0, deck.s1 - b.s)
    const top = (p: PierPlan, k: 0 | 1, dy: number): V3 => { const q = deck.row(p.s), [x, z] = pointAt(q, p.cols[k].across); return [x, (q.yl + q.yr) / 2 + up + dy, z] }
    const low = (s: number, k: 0 | 1): V3 => { const q = deck.row(s), u = k ? q.r - 0.1 : q.l + 0.1; return P(q, u, 0.2) }
    for (const k of [0, 1] as const) {
      if (type === 'cable') for (const [p, dir] of [[a, 1], [b, -1]] as const) for (const [way, reach] of [[dir, main / 2 - 4], [-dir, back]] as const) {
        const n = Math.max(3, Math.round(reach / 12))
        for (let i = 1; i <= n; i++) out.steel.bar(top(p, k, -1 - ((n - i) / n) * up * 0.35), low(p.s + (way * reach * i) / n, k), 0.18, 0.18, PAINT.white)
      } else {
        const cable = (s: number): V3 => {
          const at = low(s, k), end = s < a.s ? a : b, y0 = top(end, k, 0)[1]
          if (s >= a.s && s <= b.s) { const v = (2 * (s - a.s)) / main - 1, ya = top(a, k, 0)[1], yb = top(b, k, 0)[1], mid = low((a.s + b.s) / 2, k)[1] + 2; return [at[0], mid + ((s < (a.s + b.s) / 2 ? ya : yb) - mid) * v * v, at[2]] }
          const t = Math.abs(s - end.s) / Math.max(1, back)
          return [at[0], y0 + (at[1] - y0) * (t + 0.25 * t * (t - 1)), at[2]]
        }
        const pts: number[] = []
        for (let s = a.s - back; s < b.s + back; s += 12) pts.push(s)
        pts.push(b.s + back, a.s, b.s)
        pts.sort((x, y) => x - y)
        for (let i = 1; i < pts.length; i++) out.steel.bar(cable(pts[i - 1]), cable(pts[i]), 0.6, 0.6, paint)
        for (const s of pts) { const c = cable(s), d = low(s, k); if (c[1] - d[1] > 0.8) out.steel.bar(c, d, 0.12, 0.12, paint) }
      }
    }
  }

  // --- trusses --------------------------------------------------------------------------------------------------
  if (type === 'truss') for (let i = 0; i + 1 < plan.rests.length; i++) {
    const a = plan.rests[i] + 0.4, b = plan.rests[i + 1] - 0.4, L = b - a
    if (L < 5) continue
    const pony = path ? L < 34 : L < 32, high = path ? (pony ? 1.45 : 3.1) : pony ? 2.1 : Math.max(6.4, Math.min(11, L / 7.5)), n = Math.max(2, 2 * Math.round(L / (pony ? 1.5 : 1) / high / 2)), w = path ? 0.14 : pony ? 0.3 : 0.42, foot = path ? -0.2 : -0.7
    const node = (k: number, side: Side, up: boolean): V3 => { const q = deck.row(a + (L * k) / n); return P(q, edge(q, side) + side * (path ? 0 : 0.25), up ? foot + high + (path ? 0.2 : 0.7) : foot) }
    for (const side of [1, -1] as Side[]) for (let k = 0; k < n; k++) {
      out.steel.bar(node(k, side, false), node(k + 1, side, false), w, w * 1.2, paint)
      if (k > 0 && k < n - 1) out.steel.bar(node(k, side, true), node(k + 1, side, true), w, w, paint)
      out.steel.bar(node(k, side, k % 2 > 0 && k > 0), node(k + 1, side, k % 2 === 0 && k + 1 < n), w * 0.8, w * 0.8, paint)
      if (k > 0 && !(k === n - 1 && n % 2)) out.steel.bar(node(k, side, false), node(k, side, true), w * 0.6, w * 0.6, paint)
    }
    // floor beams, and overhead what keeps the two apart
    for (let k = 0; k <= n; k++) {
      out.steel.bar(node(k, -1, false), node(k, 1, false), w * 0.8, w, paint)
      if (!pony && k > 0 && k < n) {
        out.steel.bar(node(k, -1, true), node(k, 1, true), w * 0.7, w * 0.8, paint)
        if (k < n - 1) { out.nearSteel.bar(node(k, -1, true), node(k + 1, 1, true), w * 0.35, w * 0.35, paint); out.nearSteel.bar(node(k, 1, true), node(k + 1, -1, true), w * 0.35, w * 0.35, paint) }
      }
    }
  }

  // --- parapets and railings ------------------------------------------------------------------------------------
  const along = (gap: number, f: (q: Row, side: Side) => void) => {
    const n = Math.max(1, Math.round((deck.s1 - deck.s0) / gap))
    for (let k = 0; k <= n; k++) { const q = deck.row(deck.s0 + 0.15 + ((deck.s1 - deck.s0 - 0.3) * k) / n); for (const side of [1, -1] as Side[]) if (!open(q, side)) f(q, side) }
  }
  const foot = (q: Row, side: Side) => (walk(q, side) > 0 ? KERB : path || railway ? 0 : TOP)
  /** the section of a parapet, from its foot on the road's side over the top to the outside of the deck */
  const wall: ((q: Row, side: Side) => [number, number][]) | null = rail === 'barrier' ? (q, side) => { const e = edge(q, side), h = walk(q, side) > 0 ? 1.1 : 0.92; return [[e - side * PARAPET_M, foot(q, side)], [e - side * 0.41, 0.1], [e - side * 0.27, 0.32], [e - side * 0.2, h], [e, h], [e, -0.02]] }
    : rail === 'balustrade' ? (q, side) => { const e = edge(q, side); return [[e - side * 0.36, foot(q, side)], [e - side * 0.36, 0.85], [e - side * 0.45, 0.87], [e - side * 0.45, 1.05], [e + side * 0.06, 1.05], [e + side * 0.06, 0.87], [e, 0.85], [e, -0.02]] } : null
  // what stops a car stands upright on the road's side: a face that leans, as a barrier's does, is a ramp at speed
  const solidH = rail === 'none' ? 0 : FENCE
  for (const side of [1, -1] as Side[]) {
    let on = false
    each((a, b) => {
      const shut = !open(a, side) && !open(b, side)
      const ends = (q: Row, start: boolean) => { if (wall) out.stone.cap(side > 0 ? wall(q, side).map(([u, y]) => P(q, u, y)) : wall(q, side).map(([u, y]) => P(q, u, y)).reverse(), start, light) }
      if (shut && !on) ends(a, true)
      if (!shut && on) ends(a, false)
      on = shut
      if (!shut) return
      if (wall) sweep(out.stone, a, b, side, (q) => wall(q, side), light)
      if (solidH) sweep(out.solid, a, b, side, (q) => { const e = edge(q, side); return [[e - side * PARAPET_M, foot(q, side)], [e - side * PARAPET_M, solidH], [e, solidH], [e, -0.4]] }, light)
      const line = (to: Shape, y: number, w: number, h: number, k: RGB, inset = 0.12) => to.bar(P(a, edge(a, side) - side * inset, y), P(b, edge(b, side) - side * inset, y), w, h, k)
      if (rail === 'railing') {
        const k: RGB = design.colour === 'concrete' || design.colour === 'stone' ? ZINC : paint
        line(out.steel, FENCE, 0.07, 0.06, k)
        for (const y of [0.18, 0.4, 0.62, 0.84]) line(out.nearSteel, y, 0.03, 0.03, k)
      } else if (rail === 'guard') {
        if (timber) { line(out.stone, 0.95, 0.12, 0.14, body); line(out.stone, 0.55, 0.06, 0.2, body, 0.2) } else { line(out.steel, 0.58, 0.05, 0.31, ZINC, 0.22); line(out.nearSteel, 0.58, 0.09, 0.08, ZINC, 0.23) }
      }
    })
    if (on && wall) { const q = rows[rows.length - 1], ring = wall(q, side).map(([u, y]) => P(q, u, y)); out.stone.cap(side > 0 ? ring : ring.reverse(), false, light) }
  }
  const post = (to: Shape, q: Row, side: Side, inset: number, w: number, h: number, k: RGB) => { const u = edge(q, side) - side * inset, [x, z] = pointAt(q, u), y = levelAt(q, u); to.box(x, z, [q.rx * w, q.rz * w], [q.rz * w, -q.rx * w], y + foot(q, side) - 0.02, y + h, k) }
  if (rail === 'railing') along(2, (q, side) => post(out.nearSteel, q, side, 0.12, 0.035, FENCE, design.colour === 'concrete' || design.colour === 'stone' ? ZINC : paint))
  if (rail === 'guard') along(2, (q, side) => post(timber ? out.nearStone : out.nearSteel, q, side, 0.12, timber ? 0.07 : 0.06, timber ? 1 : 0.72, timber ? body : ZINC))
  if (rail === 'balustrade') along(4, (q, side) => post(out.nearStone, q, side, 0.2, 0.27, 1.16, light))
  // the open joints in a long parapet, and the ones in the road at every rest of the deck
  if (rail === 'barrier' && !path) along(6, (q, side) => { const e = edge(q, side), [x, z] = pointAt(q, e - side * 0.1), y = levelAt(q, e); out.nearStone.box(x, z, [q.rx * 0.115, q.rz * 0.115], [q.rz * 0.012, -q.rx * 0.012], y - 0.02, y + 0.925 + (walk(q, side) > 0 ? 0.18 : 0), DARK) })
  if (facts.on === 'road' && !timber && type !== 'culvert') for (const s of type === 'arch' ? [deck.s0, deck.s1] : plan.rests.filter((_, k) => k === 0 || k === plan.rests.length - 1 || k % 3 === 0)) {
    const a = deck.row(Math.max(deck.s0, s - 0.09)), b = deck.row(Math.min(deck.s1, s + 0.09))
    if (a.held) continue
    for (const [lo, hi, y] of [[a.pl, a.pr, 0.028]] as const) {
      const n = Math.max(1, Math.ceil((hi - lo) / 3)), line = (q: Row) => Array.from({ length: n + 1 }, (_, k) => P(q, lo + ((hi - lo) * k) / n, y))
      out.nearSteel.strip(line(a), line(b), DARK)
    }
  }

  // --- the ends, where it meets the earth ---------------------------------------------------------------------------
  for (const end of [0, 1] as const) {
    if (deck.ends[end] !== 'earth') continue
    const q = end ? rows[rows.length - 1] : rows[0], fx = q.rz * (end ? 1 : -1), fz = -q.rx * (end ? 1 : -1) // into the bank
    const at = (u: number, back: number): [number, number] => { const [x, z] = pointAt(q, u); return [x + fx * back, z + fz * back] }
    let low = Infinity
    for (let u = q.l; u <= q.r + 0.1; u += Math.max(0.5, (q.r - q.l) / 6)) for (const d of [-1.5, 0]) low = Math.min(low, site.earth(...at(u, d)))
    const mid = (q.l + q.r) / 2, d = plan.depth(q.s), seat = Math.min(q.yl, q.yr) - d
    if (seat - low < 0.1) low = seat - 0.4
    const slab = (to: Shape[], u: number, half: number, back: number, thick: number, y0: number, y1: number, k: RGB) => { const [x, z] = at(u, back); for (const t of to) t.box(x, z, [q.rx * half, q.rz * half], [q.rz * thick, -q.rx * thick], y0, y1, k) }
    // the seat under the deck's end, and the wall behind it up to the road
    slab([out.stone, out.solid], mid, (q.r - q.l) / 2 - 0.02, 0.55, 1.1, low - 1.2, seat - 0.02, body)
    slab([out.stone], mid, (q.r - q.l) / 2 - 0.02, 1.0, 0.65, seat - 0.05, Math.min(q.yl, q.yr) - 0.12, body)
    // the wings, square to the road, as high as the bank they hold
    if (!opts.bank) continue
    for (const side of [1, -1] as Side[]) {
      if (open(q, side)) continue
      const e = edge(q, side), pts: { u: number; y: number; g: number }[] = []
      for (let k = 0; k <= 9; k++) {
        const u = e + side * (k ? k - 0.0 : -0.05), y = opts.bank(end, u)
        if (y === null) break
        const g = Math.min(site.earth(...at(u, -0.8)), site.earth(...at(u, 0)))
        pts.push({ u, y: Math.min(levelAt(q, u) + 0.12, Math.max(y + 0.12, g)), g })
        if (y - g < 0.35 && k) break
      }
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1], b = pts[k], p = (c: typeof a, back: number, y: number): V3 => { const [x, z] = at(c.u, back); return [x, y, z] }
        const f0 = 0, f1 = 0.45, base = (c: typeof a) => c.g - 1
        const face = (s: Shape, v: [V3, V3, V3, V3], flip: boolean, k2: RGB) => (flip ? s.quad(v[3], v[2], v[1], v[0], k2) : s.quad(...v, k2))
        // seen from the bridge's side, u to the right is anticlockwise when looking into the bank
        const flip = (end === 1) !== side > 0
        for (const s of [out.stone, out.solid]) {
          face(s, [p(a, f0, base(a)), p(b, f0, base(b)), p(b, f0, b.y), p(a, f0, a.y)], flip, body)
          face(s, [p(a, f0, a.y), p(b, f0, b.y), p(b, f1, b.y), p(a, f1, a.y)], flip, light)
        }
      }
    }
  }
  return out
}
