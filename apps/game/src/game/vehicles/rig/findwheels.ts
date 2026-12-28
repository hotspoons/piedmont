// Which parts of a model are its wheels.
//
// Names are asked first and shapes second, and each says how sure it is. A wheel is something round whose axle lies
// across the vehicle, that stands on the same ground as the others, with another like it on the other side or in the
// middle of a bicycle. A steering wheel faces the driver, a spare lies flat or hangs on the back or off the ground,
// and neither passes. Which way is up is not taken from the file: every way of standing it up is tried and the one
// in which most things make sense is kept, with the file's own way ahead of the rest.
//
// When it does not know, it says so in `doubts`, in words for the person who will look at it. It never makes up a
// wheel to have four.
import { type Fit, type Frame, type Piece, type RigModel, type Up, type V3, UPS, clamp, dot, fitMatrix, frameOf, piecesOf, standing, sub, times } from './model.ts'
import { type Round, counted, depth, roundThings, saidUp, together } from './round.ts'
import { type Cut, type Cylinder, sharePieces } from './split.ts'
import { fusedWheels } from './fused.ts'
import { endOf, wordsOf } from './words.ts'

export type Layout = 'car' | 'truck' | 'atv' | 'trike' | 'motorcycle' | 'bicycle'
export interface FoundWheel extends Cylinder {
  /** the nodes that turn, and those that only go up and down and steer with it */
  nodes: string[]
  still: string[]
  /** it has to be cut out of a mesh that holds more than this wheel */
  cut?: Cut
  /** from the front: 0, 1, 2 … */
  axle: number
  side: 'left' | 'right' | 'middle'
  /** 0 to 1, and why */
  sure: number
  why: string
  /** free height over the tyre under the bodywork, m; absent where nothing is over it */
  room?: number
}
export interface Found {
  wheels: FoundWheel[]
  /** 0 to 1: the least sure of what it all rests on */
  sure: number
  layout: Layout | null
  fit: Fit
  /** of the whole vehicle, m */
  size: { length: number; width: number; height: number }
  /** the gap under the body, m */
  clearance: number
  /** the top of the body a little behind the middle: where a rider would sit */
  seat?: V3
  /** how far the middle of the body is in front of the middle of its axles, m */
  ahead: number
  /** nodes that turn with the bars, by their names */
  bars: string[]
  /** nodes that are no part of it: what it was put on, coarser copies */
  leave: string[]
  /** what was worked out, and what somebody should look at */
  notes: string[]
  doubts: string[]
  /** round things that are no road wheels, and why not */
  passed: { name: string; why: string }[]
}
export interface FindOpts {
  /** how long it really is, m, where that is known */
  length?: number
  /** which way it stands and faces, where somebody has said */
  up?: Up
  turn?: number
}

interface Stance { frame: Frame; ground: number; wheels: Round[]; score: number; sure: number[]; mid: number; bounds: [V3, V3]; /** the node of what it was put on */ under?: number }
const along = (f: Frame, p: V3): V3 => [dot(f.fwd, p), dot(f.up, p), dot(f.right, p)]
const r2 = (n: number) => Math.round(n * 100) / 100

/** the box of some pieces in a frame */
function boxIn(f: Frame, pieces: Piece[], use: (i: number) => boolean): [V3, V3] {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  // a frame lies along the model's own axes, so the two ends of a box are ends of it again
  for (const [i, p] of pieces.entries()) if (use(i)) for (const e of [p.min, p.max]) {
    const q = along(f, e)
    for (let c = 0; c < 3; c++) { if (q[c] < lo[c]) lo[c] = q[c]; if (q[c] > hi[c]) hi[c] = q[c] }
  }
  return [lo, hi]
}

/** the best set of wheels when the model stands and lies this way */
function wheelsIn(frame: Frame, rounds: Round[], bounds: [V3, V3]): Stance | null {
  const [lo, hi] = bounds, long = hi[0] - lo[0], wide = hi[2] - lo[2], centre = (lo[2] + hi[2]) / 2
  if (!(long > 0)) return null
  const able = rounds.filter((r) => Math.abs(dot(r.axis, frame.right)) > 0.84 && Math.abs(dot(r.axis, frame.up)) < 0.35 && r.radius * 2 < long * 0.62 && r.radius * 2 > long * 0.03).map((r) => ({ r, p: along(frame, r.at), low: dot(frame.up, r.at) - depth(r, frame.up) }))
  let best: Stance | null = null
  for (const base of able) {
    const ground = base.low
    // the thing cannot reach far below its wheels
    if (ground - lo[1] > base.r.radius * 0.35 + (hi[1] - lo[1]) * 0.02) continue
    const on = able.filter((x) => Math.abs(x.low - ground) < Math.max(base.r.radius, x.r.radius) * 0.22 && x.r.radius > base.r.radius * 0.45 && x.r.radius < base.r.radius * 2.2)
    // where the middle is: between those that match, which a mirror or a load on one side does not move
    const mids = on.flatMap((a, i) => on.slice(i + 1).filter((b) => twin(a, b)).map((b) => (a.p[2] + b.p[2]) / 2))
    const near = mids.filter((m) => Math.abs(m - centre) < wide * 0.12).sort((a, b) => a - b), mid = near.length ? near[near.length >> 1] : centre
    const kept: { r: Round; p: V3; sure: number }[] = []
    for (const x of on) {
      const other = on.some((y) => y !== x && twin(x, y) && Math.abs((x.p[2] + y.p[2]) / 2 - mid) < Math.max(wide * 0.06, x.r.radius * 0.2))
      const middle = Math.abs(x.p[2] - mid) < Math.max(wide * 0.09, x.r.width * 0.45)
      if (!other && !middle && !x.r.named) continue
      const share = (x.r.radius * 2) / long, fits = share > 0.06 && share < 0.55
      kept.push({ r: x.r, p: x.p, sure: Math.min(0.98, 0.15 + 0.3 * clamp((x.r.round - 0.8) / 0.16, 0, 1) + 0.15 + (other ? 0.2 : middle ? 0.15 : 0) + (fits ? 0.1 : 0) + (x.r.named ? 0.2 : 0)) })
    }
    // two in one place: the bigger is the wheel
    const wheels = kept.filter((a) => !kept.some((b) => b !== a && b.r.radius > a.r.radius && Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) < b.r.radius * 0.7 && Math.abs(b.p[2] - a.p[2]) < b.r.width))
    if (wheels.length < 2) continue
    const xs = wheels.map((w) => w.p[0]), base1 = Math.max(...xs) - Math.min(...xs)
    // two wheels side by side carry nothing by themselves
    const score = wheels.reduce((n, w) => n + w.sure * (0.4 + 0.6 * Math.min(1, w.r.radius / (long * 0.07))), 0) * (base1 > base.r.radius * 1.6 ? 1 : 0.25)
    if (!best || score > best.score + 1e-9) best = { frame, ground: Math.min(...wheels.map((w) => w.p[1] - depth(w.r, frame.up))), wheels: wheels.map((w) => w.r), sure: wheels.map((w) => w.sure), score, mid, bounds }
  }
  return best
}
const twin = (a: { r: Round; p: V3 }, b: { r: Round; p: V3 }) => Math.abs(a.p[0] - b.p[0]) < Math.max(a.r.radius, b.r.radius) * 0.35 && Math.abs(a.p[1] - b.p[1]) < Math.max(a.r.radius, b.r.radius) * 0.2 && Math.abs(a.r.radius - b.r.radius) < Math.max(a.r.radius, b.r.radius) * 0.14 && Math.abs(a.p[2] - b.p[2]) > Math.max(a.r.width, b.r.width) * 0.9

const AXES: Record<Up, V3> = { y: [0, 1, 0], '-y': [0, -1, 0], z: [0, 0, 1], '-z': [0, 0, -1], x: [1, 0, 0], '-x': [-1, 0, 0] }
/** what the file's own way of standing is worth against a better-looking one, in wheels */
const WAY: Record<Up, number> = { y: 0.5, z: 0.25, '-z': 0.1, x: 0.05, '-x': 0.05, '-y': 0 }

export function findWheels(model: RigModel, o: FindOpts = {}): Found {
  const pieces = piecesOf(model), use = counted(model, pieces), notes: string[] = [], doubts: string[] = [], passed: Found['passed'] = []
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  for (const [i, p] of pieces.entries()) if (use[i]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p.min[k]); hi[k] = Math.max(hi[k], p.max[k]) }
  const whole = Math.hypot(...sub(hi, lo))
  const nothing = (why: string): Found => ({ wheels: [], sure: 0, layout: null, fit: { up: o.up ?? 'y', turn: o.turn ?? 0, scale: 1, middle: [0, 0, 0] }, size: { length: 0, width: 0, height: 0 }, clearance: 0, ahead: 0, bars: [], leave: [], notes, doubts: [why], passed })
  if (!pieces.length || !(whole > 0)) return nothing('There are no triangles in this model.')

  const rounds = together(roundThings(model, pieces, use, whole))
  const nameOf = (r: Round) => { for (let n = r.node; n >= 0; n = model.nodes[n].parent) if (model.nodes[n].name) return model.nodes[n].name; return model.nodes[r.node].ref }
  // what a name rules out is ruled out: a spare that stands like a road wheel, an arch
  const free = rounds.filter((r) => { const no = saidUp(model, r.node).kind === 'not' && !r.named; if (no) passed.push({ name: nameOf(r), why: 'its name says it is something else' }); return !no })

  let best: Stance | null = null, value = -Infinity
  for (const up of UPS) {
    if (o.up && up !== o.up) continue
    const u = AXES[up]
    for (const side of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[]) {
      if (Math.abs(dot(side, u)) > 0.5) continue
      const across = frameOf([u[1] * side[2] - u[2] * side[1], u[2] * side[0] - u[0] * side[2], u[0] * side[1] - u[1] * side[0]], u)
      const all = boxIn(across, pieces, (i) => use[i])
      let set = wheelsIn(across, free, all)
      // it may have been put on something: a cloth, a plate. That is wider than it and flat, and it is left out
      if (!set) for (const n of new Set(pieces.map((p) => p.node))) {
        const b = boxIn(across, pieces, (i) => use[i] && pieces[i].node === n), rest = boxIn(across, pieces, (i) => use[i] && pieces[i].node !== n), wide = (q: [V3, V3]) => (q[1][0] - q[0][0]) * (q[1][2] - q[0][2])
        if (!(wide(b) > wide(rest) * 1.2) || b[1][1] > rest[0][1] + (rest[1][1] - rest[0][1]) * 0.4 || b[0][1] > rest[0][1]) continue
        set = wheelsIn(across, free.filter((r) => r.node !== n), rest)
        if (set) { set.under = n; break }
      }
      if (set && set.score + WAY[up] > value) { value = set.score + WAY[up]; best = set }
    }
  }
  let byShape = false
  if (best?.under !== undefined) {
    for (const [i, p] of pieces.entries()) if (p.node === best.under) use[i] = false
    notes.push(`It stands on something that is no part of it (${model.nodes[best.under].name || model.nodes[best.under].ref}). That is left out.`)
  }
  if (!best) {
    // no part of it is round: it may be one skin all over, as a model made from a picture is
    const f = fusedWheels(pieces, use, o.up)
    if (!f) return nothing(rounds.length ? 'Some parts are round, but they do not stand like wheels: nothing here looks like a vehicle on wheels. If it is one, mark its wheels yourself.' : 'No wheels were found: nothing in it is round and low with its axle across. If it has wheels, mark them yourself.')
    best = { ...f, bounds: boxIn(f.frame, pieces, (i) => use[i]) }
    byShape = true
    doubts.push('The wheels are one skin with the body. They were found by their outline alone, so look closely at each.')
  }

  /* ---- which end is the front ---- */
  const wheels0 = best.wheels.map((r, i) => ({ r, p: along(best.frame, r.at), sure: best.sure[i] }))
  const nose = o.turn === undefined ? noseOf(model, pieces, use, best, wheels0) : { votes: 1, why: 'you said so' }
  let frame = best.frame
  if (nose.votes < 0) frame = frameOf([-frame.fwd[0], -frame.fwd[1], -frame.fwd[2]], frame.up)
  if (o.turn !== undefined) {
    const m = fitMatrix({ up: o.up ?? standing(frame).up, turn: o.turn, scale: 1, middle: [0, 0, 0] })
    if (m[0] * frame.fwd[0] + m[4] * frame.fwd[1] + m[8] * frame.fwd[2] < 0) frame = frameOf([-frame.fwd[0], -frame.fwd[1], -frame.fwd[2]], frame.up)
  } else notes.push(`The front is where ${nose.why}.`)
  if (o.turn === undefined && Math.abs(nose.votes) < 1) doubts.push('Which end is the front is a guess. Swap the ends if it is the wrong one.')
  const stood = standing(frame)
  if (stood.up !== 'y') notes.push(`The model lies on its side in the file (its own ${stood.up} is up); it is stood up.`)
  // left and right by the names is a check on the front, and nothing else: a mirrored vehicle does not exist
  const [min, max] = boxIn(frame, pieces, (i) => use[i])

  /* ---- axles, from the front ---- */
  const list = best.wheels.map((r, i) => ({ r, p: along(frame, r.at), sure: best.sure[i], side: 'middle' as FoundWheel['side'], axle: 0 })).sort((a, b) => b.p[0] - a.p[0])
  let axle = 0
  for (const [i, w] of list.entries()) { if (i && list[i - 1].p[0] - w.p[0] > Math.max(w.r.radius, list[i - 1].r.radius) * 0.5) axle++; w.axle = axle }
  const middle = dot(frame.right, best.frame.right) < 0 ? -best.mid : best.mid
  for (const w of list) w.side = Math.abs(w.p[2] - middle) < Math.max((max[2] - min[2]) * 0.1, w.r.width * 0.45) ? 'middle' : w.p[2] < middle ? 'left' : 'right'

  // the two or three tyres of one end of an axle stand on it as one
  const got: typeof list = []
  for (const w of list) {
    const with1 = got.find((g) => g.axle === w.axle && g.side === w.side && w.side !== 'middle')
    if (!with1) { got.push(w); continue }
    const a = Math.min(with1.p[2] - with1.r.width / 2, w.p[2] - w.r.width / 2), b = Math.max(with1.p[2] + with1.r.width / 2, w.p[2] + w.r.width / 2), z = (a + b) / 2 - with1.p[2]
    with1.r = { ...with1.r, width: b - a, radius: Math.max(with1.r.radius, w.r.radius), pieces: [...with1.r.pieces, ...w.r.pieces] }
    with1.p = [with1.p[0], with1.p[1], with1.p[2] + z]
    with1.sure = Math.min(with1.sure, w.sure)
    notes.push('Tyres side by side on one end of an axle are taken as one wheel.')
  }

  /* ---- how big it is ---- */
  const size0 = { length: max[0] - min[0], width: max[2] - min[2], height: max[1] - best.ground }
  const kind = layoutOf(got.map((w) => ({ axle: w.axle, side: w.side, x: w.p[0], z: w.p[2], radius: w.r.radius, width: w.r.width })), size0)
  const scale = scaleOf(kind.shape, Math.max(...got.map((w) => w.r.radius)), size0.length, o.length)
  if (scale.why) (scale.guess ? doubts : notes).push(scale.why)
  const k = scale.k, xs = [...new Set(got.map((w) => w.axle))].map((a) => { const own = got.filter((w) => w.axle === a); return own.reduce((n, w) => n + w.p[0], 0) / own.length })
  const at = [((Math.max(...xs) + Math.min(...xs)) / 2) * k, best.ground * k, middle * k].map((v) => Math.round(v * 1e4) / 1e4 + 0) as V3
  const fit: Fit = { ...stood, scale: k, middle: at }
  const size = { length: r2(size0.length * k), width: r2(size0.width * k), height: r2(size0.height * k) }
  const layout = layoutOf(got.map((w) => ({ axle: w.axle, side: w.side, x: w.p[0] * k, z: w.p[2] * k, radius: w.r.radius * k, width: w.r.width * k })), size).layout

  const why = (w: (typeof got)[number]) => {
    const s: string[] = []
    if (w.r.named) s.push(`its name says so (${nameOf(w.r)})`)
    if (byShape) s.push('a round outline low on the side')
    else if (w.r.round > ROUNDISH) s.push('it is round')
    s.push('it stands on the ground', w.side === 'middle' ? 'it is in the middle' : got.some((x) => x !== w && x.axle === w.axle && x.side !== w.side) ? 'there is one like it on the other side' : 'nothing like it is on the other side')
    return s.join(', ')
  }
  const cylinders: (Cylinder & Pick<FoundWheel, 'axle' | 'side' | 'sure' | 'why'>)[] = got.map((w) => ({
    at: [w.p[0] * k - at[0], w.p[1] * k - at[1], w.p[2] * k - at[2]] as V3, radius: w.r.radius * k, width: Math.max(w.r.width * k, w.r.radius * k * 0.04), axle: w.axle, side: w.side, sure: r2(w.sure), why: why(w), ...leaning(w.r.axis, frame),
  }))
  const dressed = dressWheels(model, fit, cylinders, byShape ? 'faces' : 'parts', use, pieces)

  /* ---- what was round and is no wheel, and what is odd ---- */
  const mine = new Set<number>(got.flatMap((w) => w.r.pieces))
  for (const r of free) {
    if (r.radius < best.wheels[0].radius * 0.45 || r.pieces.some((i) => mine.has(i))) continue
    const p = along(frame, r.at), sideways = Math.abs(dot(r.axis, frame.right)) > 0.84
    passed.push({ name: nameOf(r), why: !sideways ? 'its axle does not lie across the vehicle: a steering wheel or a spare' : p[1] - r.radius > best.ground + r.radius * 0.2 ? 'it does not stand on the ground: a spare' : 'nothing matches it on the other side' })
  }
  if (!layout) doubts.push(kind.why)
  for (const w of dressed.wheels) if (w.side !== 'middle' && !dressed.wheels.some((x) => x.axle === w.axle && x.side !== w.side && x.side !== 'middle')) doubts.push(`The ${w.side} wheel of axle ${w.axle + 1} has none opposite it. One may be missing.`)
  if (dressed.wheels.some((w) => w.cut === 'parts')) notes.push('Some wheels share a mesh with other things. They are cut out where they are used; the file stays as it is.')
  const sure = r2(Math.min(...dressed.wheels.map((w) => w.sure), layout ? 1 : 0.3))
  if (sure < 0.6 && !byShape) doubts.push('Some of these may not be wheels. Look at each before you drive it.')
  return { wheels: dressed.wheels, sure, layout, fit, size, clearance: dressed.clearance, seat: dressed.seat, ahead: r2(((min[0] + max[0]) / 2) * k - at[0]), bars: barsOf(model, dressed.wheels), leave: model.nodes.filter((_, n) => pieces.some((p) => p.node === n) && !pieces.some((p, i) => p.node === n && use[i])).map((n) => n.ref), notes: [...new Set(notes)], doubts: [...new Set(doubts)], passed: unique(passed) }
}
const ROUNDISH = 0.9
/** handlebars, a fork, what hangs on them: the uppermost node of each, and none that has more than one wheel under it */
function barsOf(model: RigModel, wheels: FoundWheel[]): string[] {
  const named = model.nodes.map((n) => /handle ?bars?|triple ?(clamp|tree)|(^| )(fork|forks|bars|lenker|gabel|guidon|manillar)( |$)|front (fender|mudguard)|(handle|hand) ?grips?|clip ?ons?/.test(wordsOf(n.name).join(' ')))
  const mine = new Set(wheels.flatMap((w) => [...w.nodes, ...w.still])), below = (n: number, of: number): boolean => { for (let i = n; i >= 0; i = model.nodes[i].parent) if (i === of) return true; return false }
  const holds = (i: number) => wheels.filter((w) => model.nodes.some((n, k) => w.nodes.includes(n.ref) && below(k, i))).length
  const up = (i: number): boolean => { for (let p = model.nodes[i].parent; p >= 0; p = model.nodes[p].parent) if (named[p] && holds(p) < 2) return true; return false }
  return model.nodes.flatMap((n, i) => (named[i] && !mine.has(n.ref) && holds(i) < 2 && !up(i) ? [n.ref] : []))
}
/** the axle as the file has it, where a person would see that it is not straight across */
function leaning(axis: V3, f: Frame): { axis?: V3 } {
  const a = along(f, axis), s = a[2] < 0 ? -1 : 1
  return Math.abs(a[2]) > 0.9999 ? {} : { axis: a.map((v) => Math.round(v * s * 1e4) / 1e4) as V3 }
}
const unique = (l: Found['passed']) => l.filter((a, i) => l.findIndex((b) => b.name === a.name && b.why === a.why) === i).slice(0, 12)

/** what each wheel is made of, and the room about it. Also for wheels a person has put somewhere */
export function dressWheels(model: RigModel, fit: Fit, wheels: (Cylinder & Pick<FoundWheel, 'axle' | 'side' | 'sure' | 'why'>)[], otherwise: Cut = 'parts', use0?: boolean[], pieces0?: Piece[]): { wheels: FoundWheel[]; clearance: number; seat?: V3 } {
  const m = fitMatrix(fit)
  // the pieces are known already; only their places are new
  const raw = pieces0 ?? piecesOf(model), use = use0 ?? counted(model, raw)
  const pieces = raw.map((p) => {
    const points = new Float64Array(p.points.length), min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < points.length; i += 3) for (let r = 0; r < 3; r++) { const v = m[r] * p.points[i] + m[4 + r] * p.points[i + 1] + m[8 + r] * p.points[i + 2] + m[12 + r]; points[i + r] = v; if (v < min[r]) min[r] = v; if (v > max[r]) max[r] = v }
    return { ...p, points, min, max }
  })
  const { wheel, turns } = sharePieces(model, pieces, wheels)
  // a node goes whole to a wheel when all that hangs from it does
  const all = model.nodes.map(() => new Map<string, number>())
  for (const [i, p] of pieces.entries()) for (let n = p.node; n >= 0; n = model.nodes[n].parent) { const k = wheel[i] < 0 ? 'body' : `${wheel[i]}|${turns[i]}`; all[n].set(k, (all[n].get(k) ?? 0) + 1) }
  const only = (n: number) => (all[n].size === 1 ? [...all[n].keys()][0] : null)
  const out: FoundWheel[] = wheels.map((w) => ({ ...w, nodes: [], still: [] })), unnamed = new Set<number>()
  for (const [n, node] of model.nodes.entries()) {
    const k = only(n)
    if (!k || k === 'body' || (node.parent >= 0 && only(node.parent) === k)) continue
    const [w, t] = k.split('|')
    // one that cannot be named is found again by its place
    if (!node.ref) { if (all[n].size) unnamed.add(+w); continue }
    ;(t === '1' ? out[+w].nodes : out[+w].still).push(node.ref)
  }
  const mixed = new Set<number>()
  for (const [i, p] of pieces.entries()) if (wheel[i] >= 0) { let whole = false; for (let n = p.node; n >= 0 && !whole; n = model.nodes[n].parent) whole = only(n) === `${wheel[i]}|${turns[i]}`; if (!whole) mixed.add(wheel[i]) }
  for (const [i, w] of out.entries()) if (mixed.has(i) || unnamed.has(i)) w.cut = 'parts'; else if (!w.nodes.length) w.cut = otherwise === 'faces' || !wheel.includes(i) ? 'faces' : 'parts'

  /* ---- the room over each, the gap under the body, and where somebody would sit ---- */
  const x0 = Math.min(...wheels.map((w) => w.at[0])), x1 = Math.max(...wheels.map((w) => w.at[0])), long = x1 - x0 || wheels[0].radius * 4, wide = Math.max(...wheels.map((w) => Math.abs(w.at[2])))
  const over = wheels.flatMap((w, i) => [-0.6, -0.3, 0, 0.3, 0.6].flatMap((dx) => [-0.35, 0, 0.35].map((dz) => ({ i, dx: dx * w.radius, at: [w.at[0] + dx * w.radius, w.at[2] + dz * w.width] as [number, number] }))))
  const below = Array.from({ length: 27 }, (_, i): [number, number] => [x0 + (long * ((i % 9) + 1)) / 10, (Math.floor(i / 9) - 1) * wide * 0.45 + 0.003]), sit = [0.3, 0.36, 0.42, 0.48].map((f): [number, number] => [x0 + long * f, 0.004])
  const hits = columns(model, m, pieces, (i) => wheel[i] < 0 && use[i], [...over.map((o) => o.at), ...below, ...sit])
  for (const [j, w] of out.entries()) {
    let room = Infinity
    for (const [k, o] of over.entries()) if (o.i === j) for (const y of hits[k]) { const gap = y - (w.at[1] + Math.sqrt(w.radius * w.radius - o.dx * o.dx)); if (gap > -w.radius * 0.04 && gap < room) room = Math.max(0, gap) }
    if (room < w.radius * 1.5 && w.cut !== 'faces') w.room = Math.round(room * 1000) / 1000
  }
  let floor = Math.min(...hits.slice(over.length, over.length + below.length).flat().filter((y) => y > 0))
  for (const [i, p] of pieces.entries()) {
    if (wheel[i] >= 0 || !use[i] || p.min[1] >= floor) continue
    for (let c = 0; c < p.points.length; c += 3) { const x = p.points[c], y = p.points[c + 1]; if (y > 0 && y < floor && x > x0 && x < x1 && !wheels.some((w) => Math.hypot(x - w.at[0], y - w.at[1]) < w.radius * 1.05)) floor = y }
  }
  const tops = hits.slice(over.length + below.length).map((h) => Math.max(...h)).filter(Number.isFinite).sort((a, b) => a - b)
  return { wheels: out, clearance: r2(Number.isFinite(floor) ? floor : Math.min(...wheels.map((w) => w.at[1]))), seat: tops.length ? [r2(x0 + long * 0.4), r2(tops[tops.length >> 1]), 0] : undefined }
}

/** every height at which the body crosses an upright line, for each of some places seen from above */
function columns(model: RigModel, fit: ArrayLike<number>, pieces: Piece[], use: (i: number) => boolean, at: [number, number][]): number[][] {
  const out: number[][] = at.map(() => []), worlds = new Map<number, number[]>()
  for (const [i, p] of pieces.entries()) {
    if (!use(i)) continue
    const near = at.map((_, k) => k).filter((k) => at[k][0] >= p.min[0] && at[k][0] <= p.max[0] && at[k][1] >= p.min[2] && at[k][1] <= p.max[2])
    if (!near.length) continue
    let w = worlds.get(p.node)
    if (!w) worlds.set(p.node, (w = times(fit, model.nodes[p.node].world)))
    const { positions: q, index } = model.nodes[p.node].prims[p.prim], c = [0, 0, 0, 0, 0, 0, 0, 0, 0]
    for (const t of p.tris) {
      for (let k = 0; k < 3; k++) { const v = (index ? index[t * 3 + k] : t * 3 + k) * 3; for (let r = 0; r < 3; r++) c[k * 3 + r] = w[r] * q[v] + w[4 + r] * q[v + 1] + w[8 + r] * q[v + 2] + w[12 + r] }
      const full = (c[3] - c[0]) * (c[8] - c[2]) - (c[6] - c[0]) * (c[5] - c[2])
      if (Math.abs(full) < 1e-12) continue
      for (const k of near) {
        const [x, z] = at[k], b = ((x - c[0]) * (c[8] - c[2]) - (c[6] - c[0]) * (z - c[2])) / full, d = ((c[3] - c[0]) * (z - c[2]) - (x - c[0]) * (c[5] - c[2])) / full
        if (b >= 0 && d >= 0 && b + d <= 1) out[k].push(c[1] + (c[4] - c[1]) * b + (c[7] - c[1]) * d)
      }
    }
  }
  return out
}

/* ---- the front ---------------------------------------------------------------------------------- */

/** votes for +forward of the set's frame, and the best reason */
function noseOf(model: RigModel, pieces: Piece[], use: boolean[], s: Stance, wheels: { r: Round; p: V3 }[]): { votes: number; why: string } {
  const votes: { n: number; why: string }[] = [], [lo, hi] = s.bounds, mid = (Math.max(...wheels.map((w) => w.p[0])) + Math.min(...wheels.map((w) => w.p[0]))) / 2
  for (const w of wheels) {
    if (Math.abs(w.p[0] - mid) < w.r.radius * 0.5) continue
    const ahead = w.p[0] > mid ? 1 : -1
    if (w.r.front !== undefined) votes.push({ n: (w.r.front ? 1 : -1) * ahead * 2, why: 'the names of the wheels say' })
    // seen from above with the nose away from you, left is left: so a named side gives the front too
    if (w.r.left !== undefined && Math.abs(w.p[2] - s.mid) > w.r.width * 0.5) votes.push({ n: (w.r.left === w.p[2] < s.mid ? 1 : -1) * 0.8, why: 'the names of the wheels say' })
  }
  const seen = new Set<number>()
  for (const [i, p] of pieces.entries()) {
    if (!use[i] || seen.has(p.node)) continue
    seen.add(p.node)
    const e = endOf(model.nodes[p.node].name) || endOf(model.nodes[p.node].prims[p.prim].material ?? '')
    const x = dot(s.frame.fwd, [(p.min[0] + p.max[0]) / 2, (p.min[1] + p.max[1]) / 2, (p.min[2] + p.max[2]) / 2])
    if (e && Math.abs(x - mid) > (hi[0] - lo[0]) * 0.12) votes.push({ n: e * Math.sign(x - mid) * 1.2, why: 'the lamps and other named parts say' })
  }
  // a steering wheel leans back towards whoever holds it
  for (const n of model.nodes.keys()) {
    if (!/steer|lenkrad|volant/i.test(model.nodes[n].name) || /steered|knuckle/i.test(model.nodes[n].name)) continue
    const own = pieces.map((_, i) => i).filter((i) => pieces[i].node === n || model.nodes[pieces[i].node].parent === n)
    if (!own.length) continue
    const r = together(roundThings(model, pieces, pieces.map((_, i) => own.includes(i)), Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])))[0]
    if (!r) continue
    const up = dot(r.axis, s.frame.up), f = dot(r.axis, s.frame.fwd) * Math.sign(up || 1)
    if (Math.abs(up) > 0.08 && Math.abs(f) > 0.3) { votes.push({ n: -Math.sign(f) * 3, why: 'the steering wheel says' }); break }
  }
  const ends = [Math.max(...wheels.map((w) => w.p[0])), Math.min(...wheels.map((w) => w.p[0]))].map((x) => wheels.filter((w) => Math.abs(w.p[0] - x) < w.r.radius * 0.5))
  // the driven end has the wider or the bigger tyres, where they differ
  if (ends[0].length && ends[1].length) {
    const w = ends.map((e) => Math.max(...e.map((x) => x.r.width))), r = ends.map((e) => Math.max(...e.map((x) => x.r.radius)))
    if (Math.max(...w) > Math.min(...w) * 1.12) votes.push({ n: w[1] > w[0] ? 1.2 : -1.2, why: 'the narrower tyres are' })
    if (Math.max(...r) > Math.min(...r) * 1.12) votes.push({ n: r[1] > r[0] ? 1.2 : -1.2, why: 'the smaller wheels are' })
    // one wheel at one end and two at the other: usually it steers
    if (ends[0].length !== ends[1].length && wheels.length === 3) votes.push({ n: ends[0].length < ends[1].length ? 0.9 : -0.9, why: 'the single wheel is' })
    // more axles stand under the load
    const xs = wheels.map((x) => x.p[0]), front = xs.filter((x) => x > mid + 1e-9).length, back = xs.filter((x) => x < mid - 1e-9).length
    if (wheels.length > 4 && front !== back) votes.push({ n: back > front ? 1.5 : -1.5, why: 'there are fewer wheels' })
  }
  // from the front bumper to the axle is shorter than behind, on nearly everything
  const over = [hi[0] - Math.max(...wheels.map((w) => w.p[0])), Math.min(...wheels.map((w) => w.p[0])) - lo[0]], less = (over[1] - over[0]) / (hi[0] - lo[0])
  if (Math.abs(less) > 0.02 && wheels.length > 2) votes.push({ n: clamp(less * 14, -0.9, 0.9), why: 'the body reaches less far past the wheels' })
  // glTF says a thing faces +z. Few exporters keep to it, but it is better than nothing
  votes.push({ n: Math.sign(dot(s.frame.fwd, [0, 0, 1])) * 0.15, why: 'the file format says' })
  const sum = votes.reduce((n, v) => n + v.n, 0), lead = votes.filter((v) => v.n * sum > 0).sort((a, b) => Math.abs(b.n) - Math.abs(a.n))[0]
  return { votes: sum || 0.01, why: lead?.why ?? 'the model points' }
}

/* ---- what sort of vehicle, and how big ------------------------------------------------------------ */

interface Stand { axle: number; side: FoundWheel['side']; x: number; z: number; radius: number; width: number }
/** `shape` goes by proportion alone, for when the size is not known yet */
export function layoutOf(w: Stand[], size: { length: number; width: number; height: number }): { layout: Layout | null; shape: Layout; why: string } {
  const axles = new Set(w.map((x) => x.axle)).size, r = Math.max(...w.map((x) => x.radius)), fat = Math.max(...w.map((x) => x.width)) / r, base = Math.max(...w.map((x) => x.x)) - Math.min(...w.map((x) => x.x))
  const no = (why: string, shape: Layout = 'car') => ({ layout: null, shape, why })
  if (w.length < 2) return no('One wheel is not enough to drive on. If there are more, mark them.')
  if (axles < 2) return no('All the wheels are on one axle, as on a trailer: it cannot stand by itself. If there are more, mark them.')
  if (w.length === 2) return w.every((x) => x.side === 'middle') ? { ...yes(fat < 0.24 ? 'bicycle' : 'motorcycle') } : no('There are two wheels, and they are not in line. Some may be missing.', 'motorcycle')
  if (w.length === 3) return axles === 2 ? yes('trike') : no('There are three wheels on three axles. Some may be missing.', 'trike')
  if (w.length === 4 && axles === 2) {
    // open, short and on fat tyres: the wheels are a bigger part of it than of any car
    const small = base < r * 5.1 && fat > 0.5 && size.length < r * 8.4
    if (small) return yes(size.length < 2.6 ? 'atv' : 'car', 'atv')
    return yes(size.length > 6.3 || size.height > 2.45 || r > 0.47 ? 'truck' : 'car', 'car')
  }
  if (w.length >= 4 && axles <= 8) return yes('truck')
  return no('The wheels make no vehicle that is known here.')
}
const yes = (layout: Layout, shape: Layout = layout) => ({ layout, shape, why: '' })

/** what wheels are in life, m, from the smallest to the biggest, and the usual */
const REAL: Record<Layout, { wheel: [number, number]; long: [number, number]; usual: number }> = {
  car: { wheel: [0.2, 0.62], long: [2.2, 8], usual: 4.5 }, truck: { wheel: [0.28, 1.1], long: [3.8, 26], usual: 8 }, atv: { wheel: [0.12, 0.45], long: [1.1, 3], usual: 2 },
  trike: { wheel: [0.12, 0.6], long: [1.1, 5], usual: 2.4 }, motorcycle: { wheel: [0.18, 0.45], long: [1.2, 3], usual: 2.1 }, bicycle: { wheel: [0.2, 0.4], long: [1, 2.4], usual: 1.75 },
}
const UNITS: [number, string][] = [[0.01, 'centimetres'], [0.001, 'millimetres'], [0.0254, 'inches'], [0.3048, 'feet']]
function scaleOf(kind: Layout, radius: number, length: number, said?: number): { k: number; why?: string; guess?: boolean } {
  if (said && said > 0) return { k: said / length }
  const fits = (k: number, l: Layout) => radius * k >= REAL[l].wheel[0] && radius * k <= REAL[l].wheel[1] && length * k >= REAL[l].long[0] && length * k <= REAL[l].long[1]
  const may: Layout[] = kind === 'car' ? ['car', 'truck'] : kind === 'atv' ? ['atv', 'car'] : [kind]
  if (may.some((l) => fits(1, l))) return { k: 1 }
  for (const [k, name] of UNITS) if (may.some((l) => fits(k, l))) return { k, why: `The file is in ${name}. It comes out ${r2(length * k)} m long.` }
  const k = REAL[kind].usual / length
  return { k, why: `The file does not say how big this is. It is taken as ${REAL[kind].usual} m long; put in the right length if you know it.`, guess: true }
}
