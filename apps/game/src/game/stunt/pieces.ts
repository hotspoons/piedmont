// The pieces as the engine has them, for the editor.
//
// Most come from the arcade's own vocabulary (`@apex/stunt-pieces`). Some the engine has changed or
// added (`lane` in rust/crates/engine/src/stunts.rs): a loop whose bend comes and goes, banks that
// lean, a whole drawbridge, waves. The editor has to show what will be driven on, so those are
// written here too. `test/fixtures/stunt-lanes.json` holds places on every one of them; a test on
// each side compares its own with it, so neither can change alone.
import { PIECE_BY_TYPE, type PathPoint, type PieceDef } from '@apex/stunt-pieces/pieces'
import { CELL } from '@apex/stunt-pieces/geometry'

const HALF = CELL / 2
const ROAD = 5
const ease = (lo: number, hi: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}
const put = (o: PathPoint, at: [number, number, number], up: [number, number, number] = [0, 1, 0]): void => {
  ;[o.x, o.y, o.z] = at
  ;[o.ux, o.uy, o.uz] = up
  o.roll = 0
  o.surface = true
}

/* ---- the loop: it bends more and more, is tightest over its top, and opens again ---- */

const LOOP = 14.5
const RISE = 40
const ASIDE = 20
const ROUND = 2 * Math.PI * LOOP + RISE
function steep(s: number): number {
  const bent = (d: number) => (d * d) / (2 * RISE * LOOP)
  return s < RISE ? bent(s) : s > ROUND - RISE ? 2 * Math.PI - bent(ROUND - s) : bent(RISE) + (s - RISE) / LOOP
}
const N = 256
const STEP = ROUND / N
function on(p: [number, number], a: number, b: number): [number, number] {
  const [i, j, k] = [steep(a), steep((a + b) / 2), steep(b)]
  const w = (b - a) / 6
  return [p[0] + w * (Math.cos(i) + 4 * Math.cos(j) + Math.cos(k)), p[1] + w * (Math.sin(i) + 4 * Math.sin(j) + Math.sin(k))]
}
let places: [number, number][] | null = null
function rounded(s: number): [number, number] {
  if (!places) {
    places = [[0, 0]]
    for (let i = 0; i < N; i++) places.push(on(places[i], i * STEP, (i + 1) * STEP))
  }
  const i = Math.min(Math.floor(s / STEP), N)
  return on(places[i], i * STEP, s)
}
function loop(t: number, o: PathPoint): void {
  const round = Math.hypot(ROUND, ASIDE)
  const wide = rounded(ROUND)[0]
  const before = CELL - wide / 2
  const d = t * (2 * before + round)
  if (d < before) return put(o, [d, 0, CELL - ASIDE / 2])
  if (d >= before + round) return put(o, [d - round + wide, 0, CELL + ASIDE / 2])
  const u = (d - before) / round
  const [x, y] = rounded(u * ROUND)
  const a = steep(u * ROUND)
  put(o, [before + x, y, CELL + ASIDE * (u * u * u * (u * (u * 6 - 15) + 10) - 0.5)], [-Math.sin(a), Math.cos(a), 0])
}

/** a quarter of a circle that leans inward, its inner edge at the height it came in at */
const banked = (r: number, most: number) => (t: number, o: PathPoint): void => {
  const a = (t * Math.PI) / 2
  const lean = most * ease(0, 38, (Math.min(t, 1 - t) * Math.PI * r) / 2)
  const s = Math.sin(lean)
  put(o, [r * Math.sin(a), ROAD * s, HALF + r - r * Math.cos(a)], [-Math.sin(a) * s, Math.cos(lean), Math.cos(a) * s])
}

const along = (w: number, high: (t: number) => number) => (t: number, o: PathPoint): void => put(o, [t * w * CELL, high(t), HALF])
const straight = (w: number): PieceDef['ports'] => [{ cx: 0, cz: 0, side: 'W', dLevel: 0 }, { cx: w - 1, cz: 0, side: 'E', dLevel: 0 }]
const own = (type: string, label: string, desc: string, w: number, h: number, group: PieceDef['group'], length: number, path: (t: number, o: PathPoint) => void): PieceDef =>
  ({ type, label, desc, w, h, group, profile: 'road', ports: h > 1 ? [{ cx: 0, cz: 0, side: 'W', dLevel: 0 }, { cx: w - 1, cz: h - 1, side: 'N', dLevel: 0 }] : straight(Math.ceil(w)), lanes: [{ from: 0, to: 1, length, path }] })
const like = (type: string, length: number, path: (t: number, o: PathPoint) => void): PieceDef => ({ ...PIECE_BY_TYPE[type], lanes: [{ from: 0, to: 1, length, path }] })

const OWN: PieceDef[] = [
  like('loop', 2 * CELL + ROUND, loop),
  like('bank2', 220, banked(3 * CELL + HALF, 0.55)),
  like('bank6', 346, banked(5 * CELL + HALF, 0.95)),
  own('turn', 'Banked turn, tight', 'A quarter turn that leans, with a wall outside. Small enough for the corner of two streets.', 2, 2, 'curves', 94, banked(CELL + HALF, 0.8)),
  own('waves', 'Waves', 'Three low humps after each other.', 2, 1, 'stunts', 80, along(2, (t) => Math.sin(3 * Math.PI * t) ** 2)),
  own('table', 'Table', 'Up, along a flat top, and down again.', 2, 1, 'stunts', 80, along(2, (t) => 3.2 * (ease(0, 0.32, t) - ease(0.68, 1, t)))),
  own('bridge', 'Drawbridge, open', 'Both halves of a raised bridge, with a gap of twenty meters to jump.', 2.5, 1, 'stunts', 100, along(2.5, (t) => 6 * Math.max(0, (Math.min(Math.min(t, 1 - t) / 0.4, 1) - 0.1) / 0.9) ** 2)),
]
/** by type: the arcade's, with the engine's own in their place and beside them */
export const PIECES: Record<string, PieceDef> = { ...PIECE_BY_TYPE, ...Object.fromEntries(OWN.map((p) => [p.type, p])) }

/* ---- what is across a way: flat, a tube, or a wall at its outer side (`Shape` in stunts.rs) ---- */

export type Shape = 'flat' | 'tube' | 'bowl'
export const shapeOf = (piece: string): Shape => (piece.startsWith('tunnel') ? 'tube' : piece === 'turn' || piece === 'bank6' ? 'bowl' : 'flat')
const [TUBE, MOUTH, WALL, CURL, RUN] = [11, 18, 1.48, 8, 7]
/**
 * The line across the surface at one place, from one edge to the other: right and up of the way, metres.
 * `from`: metres to the nearer end; `leans`: how far up its right side points, as a sine; `side`: where the wall is, 1 right.
 */
export function across(shape: Shape, from: number, leans: number, side: number, parts: number): [number, number][] {
  if (shape === 'tube') {
    const k = ease(0, MOUTH, from)
    const w = ROAD + (Math.PI * TUBE - ROAD) * k
    return Array.from({ length: parts + 1 }, (_, i) => {
      const x = w * ((2 * i) / parts - 1)
      return k < 1e-6 ? [x, 0] : [(TUBE / k) * Math.sin((x * k) / TUBE), (TUBE / k) * (1 - Math.cos((x * k) / TUBE))]
    })
  }
  const roll = Math.asin(Math.min(1, Math.abs(leans)))
  const k = shape === 'bowl' ? ease(0, 1, roll / 0.8) : 0
  const steepest = Math.max(0, WALL - roll)
  const wall: [number, number][] = shape === 'flat' ? [] : Array.from({ length: parts }, (_, i) => {
    const d = ((steepest * CURL + RUN) * k * (i + 1)) / parts
    const a = Math.min(d / CURL, steepest * k)
    const past = d - a * CURL
    return [side * (ROAD + CURL * Math.sin(a) + past * Math.cos(a)), CURL * (1 - Math.cos(a)) + past * Math.sin(a)]
  })
  return side < 0 ? [...wall.reverse(), [-ROAD, 0], [ROAD, 0]] : [[-ROAD, 0], [ROAD, 0], ...wall]
}
