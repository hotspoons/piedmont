// THE ROOMS UPSTAIRS, by rule: a storey of a house divided by thin walls into a landing, bedrooms and a bath.
//
// The stairs stand against a wall, so the landing is the strip along that wall. What lies across it is
// bedrooms side by side, each with a doorway to the landing; in a deep house a passage runs in between two
// rows of them. One end of the strip that nobody needs is the bathroom. Dividing walls keep off the windows.
//
// A wing behind the stairs' wall is bedrooms of its own.
//
// A house can have any outline, so the plan is walked before it is used. A part nobody can get to is given a
// doorway where there is floor on both sides of its wall, from the landing or the passage if it can be; a nook too
// small to be a room is closed up. A storey that still has a part out of reach stays one open room.
//
// Pure: no THREE, no DOM. Site metres. It works in the stairs' own frame: `p` the way they climb, `q` out
// from their wall into the room, and goes back to the site's at the end.
import { inRing } from '../footprintmask'
import { ccw, clipRing } from '../stripmall'
import type { P2 } from './doorplan'
import { LANDING, onStair, type Stair } from './stairs'

export const PARTITION = 0.1
/** m: a doorway inside a house */
export const DOORWAY = { w: 0.86, h: 2.03 }

/** a thin wall from `a` to `b`, with doorways by how far along it their middle is */
export interface Partition { a: P2; b: P2; doors: number[] }
/** `passage`: a hallway off the landing, too narrow to stand anything in */
export type PartKind = 'landing' | 'passage' | 'bedroom' | 'bath'
export interface Split { walls: Partition[]; parts: { kind: PartKind; ring: P2[] }[] }

/** m: the least a bedroom is across, and what it would like to be */
const LEAST = 2.7, LIKED = 3.7
const HALF = PARTITION / 2, NEED = DOORWAY.w + 0.24

type Line = { along: 'p' | 'q'; at: number; from: number; to: number; doors: number[] }

export function partition(ring: P2[], windows: readonly { at: P2; yaw: number; w: number }[], stair: Pick<Stair, 'at' | 'yaw' | 'w' | 'run' | 'open'>): Split | null {
  return plan(ring, windows, stair, true) ?? plan(ring, windows, stair, false)
}

function plan(ring: P2[], windows: readonly { at: P2; yaw: number; w: number }[], stair: Pick<Stair, 'at' | 'yaw' | 'w' | 'run' | 'open'>, bathroom: boolean): Split | null {
  const sn = Math.sin(stair.yaw), cs = Math.cos(stair.yaw)
  const local = ([x, y]: P2): P2 => { const dx = x - stair.at[0], dy = y - stair.at[1]; return [dx * sn + dy * cs, (dx * cs - dy * sn) * stair.open] }
  const site = (p: number, q: number): P2 => onStair(stair, q * stair.open, p)
  const pq = ring.map(local), ps = pq.map((v) => v[0]), qs = pq.map((v) => v[1])
  const p0 = Math.min(...ps), p1 = Math.max(...ps), q1 = Math.max(...qs), wall = -stair.w / 2
  const panes = windows.map((w) => { const [p, q] = local(w.at), nx = Math.sin(w.yaw), ny = Math.cos(w.yaw); return { p, q, half: w.w / 2, facing: Math.abs(nx * sn + ny * cs) > 0.7 ? 'p' as const : 'q' as const } })
  /** the nearest place to `want`, within `slack`, where a wall does not end in a window; null when there is none */
  const clear = (along: 'p' | 'q', want: number, slack: number, from: number, to: number): number | null => {
    const hit = (at: number) => panes.some((w) => {
      // a wall running out along q ends on the walls that face q
      if (w.facing !== along) return false
      const [here, far] = along === 'q' ? [w.p, w.q] : [w.q, w.p]
      return Math.abs(here - at) < w.half + HALF + 0.05 && far > from - 0.6 && far < to + 0.6
    })
    for (let d = 0; d <= slack + 1e-6; d += 0.1) for (const s of [1, -1]) if (!hit(want + s * d)) return want + s * d
    return null
  }

  const lines: Line[] = [], parts: { kind: PartKind; p: P2; q: P2 }[] = []
  /** where the landing ends on the stairs' side: their own wall, or in a wing the one put up in line with it */
  let low = wall - 1
  if (Math.min(...qs) < wall - 0.6) {
    const at = clear('p', wall - HALF - 0.02, 0, p0, p1) ?? clear('p', wall - HALF - 0.92, 0.9, p0, p1)
    if (at === null) return null
    low = at + HALF
    lines.push({ along: 'p', at, from: p0 - 1, to: p1 + 1, doors: [] })
    // on either side of the stairs, in rooms side by side
    for (const [from, to] of [[p0 - 1, stair.run / 2], [stair.run / 2, p1 + 1]]) {
      const wing = [[1, from], [-1, to]].reduce((v, [s, m]) => clipRing(v, (c) => s * (m - c[0])), clipRing(pq, (c) => c[1] - (at - HALF)))
      if (wing.length < 3) continue
      const a = Math.min(...wing.map((v) => v[0])), b = Math.max(...wing.map((v) => v[0])), n = Math.max(1, Math.min(4, Math.round((b - a) / (LIKED + 0.6)))), cut = [a - 1]
      for (let i = 1; i < n; i++) { const c = clear('q', a + ((b - a) * i) / n, 0.8, Math.min(...qs), at); if (c !== null && c - Math.max(a, cut[cut.length - 1]) > 2.2 && b - c > 2.2) cut.push(c) }
      cut.push(b + 1)
      for (let i = 0; i + 1 < cut.length; i++) {
        parts.push({ kind: 'bedroom', p: [cut[i] + HALF, cut[i + 1] - HALF], q: [Math.min(...qs) - 1, at - HALF] })
        if (i) lines.push({ along: 'q', at: cut[i], from: Math.min(...qs) - 1, to: at, doors: [] })
      }
    }
  }
  const foot = -LANDING, head = stair.run + LANDING, deep = q1 - (stair.w / 2 + 0.95)
  if (deep < LEAST) {
    // a narrow house: a room at each end that is long enough, across all of it
    let a = p0, b = p1
    for (const end of [-1, 1] as const) {
      const free = end < 0 ? foot - p0 : p1 - head
      if (free < LEAST) continue
      // (a little farther off is as good, while there is a room left)
      const more = Math.min(0.9, free - LEAST) / 2, at = clear('q', end < 0 ? foot - HALF - more : head + HALF + more, more, wall, q1)
      if (at === null) continue
      lines.push({ along: 'q', at, from: low, to: q1 + 1, doors: [(wall + q1) / 2] })
      parts.push({ kind: 'bedroom', p: end < 0 ? [p0, at - HALF] : [at + HALF, p1], q: [low, q1 + 1] })
      if (end < 0) a = at + HALF; else b = at - HALF
    }
    if (!lines.length) return null
    parts.unshift({ kind: 'landing', p: [a, b], q: [low, q1 + 1] })
  } else {
    // the wall between the landing and the bedrooms, moved out a little where it would end in a window
    const more = Math.min(1.3, deep - LEAST) / 2, hall = clear('p', stair.w / 2 + 0.95 + HALF, 0, p0, p1) ?? clear('p', stair.w / 2 + 0.95 + HALF + more, more, p0, p1)
    if (hall === null) return null
    const depth = q1 - hall - HALF, wide = p1 - p0
    /** half a passage, wall to wall through their middles */
    const g = 0.6
    let passage: number | null = null
    // (both its walls end on the far side of the house)
    if (depth > 7 && wide > 2 * LEAST + 1.4) for (let d = 0; passage === null && d < 1.3; d += 0.1) for (const s of [1, -1]) {
      const at = (p0 + p1) / 2 + s * d
      if (passage === null && Math.min(at - p0, p1 - at) > LEAST + g && clear('q', at - g, 0, hall, q1) !== null && clear('q', at + g, 0, hall, q1) !== null) passage = at
    }
    /** where the bedrooms on the landing are divided */
    const cut: number[] = [p0]
    if (passage === null) {
      let n = Math.max(1, Math.min(4, Math.round(wide / LIKED)))
      while (n > 1 && wide / n < LEAST) n--
      for (let i = 1; i < n; i++) { const at = clear('q', p0 + (wide * i) / n, 0.8, hall, q1); if (at !== null && at - cut[cut.length - 1] > 2.2 && p1 - at > 2.2) cut.push(at) }
    }
    cut.push(p1)

    // the bathroom: the longer spare end of the landing, as long as the bedroom behind it keeps its doorway
    let a = p0, b = p1
    const spare = [foot - p0, p1 - head], end = spare[0] >= spare[1] ? 0 : 1
    const room = passage === null ? (end ? cut[cut.length - 1] - cut[cut.length - 2] : cut[1] - cut[0]) : (end ? p1 - passage : passage - p0) - g + NEED
    const long = Math.min(spare[end] - PARTITION, 2.6, room - NEED - 0.2)
    const slack = Math.min(1, long - 1.6) / 2, at = !bathroom || long < 1.6 ? null : clear('q', end ? p1 - long + slack : p0 + long - slack, slack, wall - 1, hall)
    if (at !== null) {
      lines.push({ along: 'q', at, from: low, to: hall, doors: [(wall + hall) / 2] })
      parts.push({ kind: 'bath', p: end ? [at + HALF, p1] : [p0, at - HALF], q: [low, hall - HALF] })
      if (end) b = at - HALF; else a = at + HALF
    }
    parts.unshift({ kind: 'landing', p: [a, b], q: [low, hall - HALF] })

    if (passage === null) {
      const doors: number[] = []
      for (let i = 0; i + 1 < cut.length; i++) {
        const lo = Math.max(cut[i] + HALF, a), hi = Math.min(cut[i + 1] - HALF, b)
        // in the corner of its room, which leaves the walls for the bed
        if (hi - lo >= NEED) doors.push(i % 2 ? hi - NEED / 2 : lo + NEED / 2)
        parts.push({ kind: 'bedroom', p: [i ? cut[i] + HALF : p0 - 1, i + 2 < cut.length ? cut[i + 1] - HALF : p1 + 1], q: [hall + HALF, q1 + 1] })
        if (i) lines.push({ along: 'q', at: cut[i], from: hall, to: q1 + 1, doors: [] })
      }
      lines.push({ along: 'p', at: hall, from: p0 - 1, to: p1 + 1, doors })
    } else {
      parts.push({ kind: 'passage', p: [passage - g + HALF, passage + g - HALF], q: [hall - HALF, q1 + 1] })
      const n = Math.max(2, Math.min(4, Math.round(depth / LIKED)))
      for (const side of [-1, 1]) {
        const rows = [hall]
        for (let i = 1; i < n; i++) { const at = clear('p', hall + (depth * i) / n, 0.8, side < 0 ? p0 : passage, side < 0 ? passage : p1); if (at !== null && at - rows[rows.length - 1] > 2.2 && q1 - at > 2.2) rows.push(at) }
        const last = rows.length
        rows.push(q1 + 1)
        const doors: number[] = [], out = passage + side * g
        for (let i = 0; i < last; i++) {
          const lo = rows[i] + HALF, hi = i + 1 < last ? rows[i + 1] - HALF : q1
          doors.push(i % 2 ? hi - NEED / 2 : lo + NEED / 2)
          parts.push({ kind: 'bedroom', p: side < 0 ? [p0 - 1, out - HALF] : [out + HALF, p1 + 1], q: [lo, i + 1 < last ? hi : q1 + 1] })
          if (i) lines.push({ along: 'p', at: rows[i], from: side < 0 ? p0 - 1 : out, to: side < 0 ? out : p1 + 1, doors: [] })
        }
        lines.push({ along: 'q', at: out, from: hall, to: q1 + 1, doors }, { along: 'p', at: hall, from: side < 0 ? p0 - 1 : out, to: side < 0 ? out : p1 + 1, doors: [] })
      }
    }
  }

  // back to the site, each wall only where it is inside the house
  const walls: Partition[] = []
  for (const l of lines) {
    const at = (t: number): P2 => (l.along === 'p' ? [t, l.at] : [l.at, t])
    const k = l.along === 'p' ? 0 : 1, cross = [l.from, l.to]
    for (let i = 0; i < pq.length; i++) {
      const a = pq[i], b = pq[(i + 1) % pq.length], da = a[1 - k] - l.at, db = b[1 - k] - l.at
      if (da < 0 !== db < 0) { const t = a[k] + ((b[k] - a[k]) * da) / (da - db); if (t > l.from && t < l.to) cross.push(t) }
    }
    cross.sort((x, y) => x - y)
    for (let i = 0; i + 1 < cross.length; i++) {
      const [t0, t1] = [cross[i], cross[i + 1]], mid = at((t0 + t1) / 2)
      if (t1 - t0 < 0.05 || !inRing(pq, mid[0], mid[1])) continue
      walls.push({ a: site(...at(t0)), b: site(...at(t1)), doors: l.doors.filter((d) => d - DOORWAY.w / 2 > t0 + 0.02 && d + DOORWAY.w / 2 < t1 - 0.02).map((d) => d - t0) })
    }
  }
  const out: Split = { walls, parts: [] }
  for (const r of parts) {
    let v = pq
    for (const [k, s, m] of [[0, -1, r.p[0]], [0, 1, r.p[1]], [1, -1, r.q[0]], [1, 1, r.q[1]]] as const) v = clipRing(v, (c) => s * (c[k] - m))
    if (v.length >= 3) out.parts.push({ kind: r.kind, ring: ccw(v.map(([p, q]) => site(p, q))) })
  }
  return reached(ring, out, stair) ? out : null
}

/** the pieces of a wall that stand: from the floor to the ceiling, and `over` a doorway */
export function pieces(w: Partition): { a: P2; b: P2; over: boolean }[] {
  const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), at = (t: number): P2 => [w.a[0] + ((w.b[0] - w.a[0]) * t) / l, w.a[1] + ((w.b[1] - w.a[1]) * t) / l]
  const out: { a: P2; b: P2; over: boolean }[] = []
  let from = 0
  for (const d of [...w.doors].sort((x, y) => x - y)) {
    if (d - DOORWAY.w / 2 - from > 0.01) out.push({ a: at(from), b: at(d - DOORWAY.w / 2), over: false })
    out.push({ a: at(d - DOORWAY.w / 2), b: at(d + DOORWAY.w / 2), over: true })
    from = d + DOORWAY.w / 2
  }
  if (l - from > 0.01) out.push({ a: at(from), b: w.b, over: false })
  return out
}

const off = (x: number, y: number, a: P2, b: P2): number => {
  const ux = b[0] - a[0], uy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy || 1)))
  return Math.hypot(x - a[0] - ux * t, y - a[1] - uy * t)
}

/**
 * From the head of the stairs, somebody with shoulders has to get to every part. `split` is mended where they cannot:
 * a doorway more, or the part left out when it is a nook. False when that does not do it.
 */
function reached(ring: P2[], split: Split, stair: Pick<Stair, 'at' | 'yaw' | 'w' | 'run' | 'open'>): boolean {
  const R = 0.3, G = 0.15, ROOM = 1.5, xs = ring.map((v) => v[0]), ys = ring.map((v) => v[1]), x0 = Math.min(...xs), y0 = Math.min(...ys)
  const nx = Math.ceil((Math.max(...xs) - x0) / G), ny = Math.ceil((Math.max(...ys) - y0) / G)
  if (nx * ny > 60_000) return false
  const sn = Math.sin(stair.yaw), cs = Math.cos(stair.yaw), n = nx * ny
  /** 0 wall, 1 floor, 2 floor they have got to */
  const free = new Uint8Array(n), floor = new Uint8Array(n)
  const at = (c: number): P2 => [x0 + ((c % nx) + 0.5) * G, y0 + (Math.floor(c / nx) + 0.5) * G]
  const cell = (x: number, y: number): number => { const i = Math.floor((x - x0) / G), j = Math.floor((y - y0) / G); return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i }
  for (let c = 0; c < n; c++) {
    const [x, y] = at(c), dx = x - stair.at[0], dy = y - stair.at[1], p = dx * sn + dy * cs, q = (dx * cs - dy * sn) * stair.open
    // the well and its rail
    if (p > -R && p < stair.run && q > -stair.w / 2 - 0.2 && q < stair.w / 2 + 0.05 + R) continue
    if (inRing(ring, x, y) && !ring.some((a, k) => off(x, y, a, ring[(k + 1) % ring.length]) < R)) floor[c] = 1
  }
  // what the walls leave of it. Their doorways are not gaps here but links from floor to floor (`through`): this grid is
  // too coarse for the hand's breadth a person has left on either side
  for (let c = 0; c < n; c++) if (floor[c]) { const [x, y] = at(c); if (!split.walls.some((w) => off(x, y, w.a, w.b) < R + HALF)) free[c] = 1 }
  /** the cells in front of a doorway and behind it */
  const sides = (w: Partition, d: number): [number, number] => {
    const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / l, uy = (w.b[1] - w.a[1]) / l, x = w.a[0] + ux * d, y = w.a[1] + uy * d
    return [cell(x - uy * 0.47, y + ux * 0.47), cell(x + uy * 0.47, y - ux * 0.47)]
  }
  const spread = (from: number[]) => {
    for (const c of from) free[c] = 2
    for (let k = 0; k < from.length; k++) {
      const c = from[k], i = c % nx
      for (const [d, ok] of [[-1, i > 0], [1, i < nx - 1], [-nx, true], [nx, true]] as const) if (ok && free[c + d] === 1) { free[c + d] = 2; from.push(c + d) }
    }
  }
  const through = () => {
    for (let more = true; more;) {
      more = false
      for (const w of split.walls) for (const d of w.doors) { const [a, b] = sides(w, d); if (a >= 0 && b >= 0 && free[a] + free[b] === 3) { spread([free[a] === 1 ? a : b]); more = true } }
    }
  }
  const head = onStair(stair, 0, stair.run + 0.5), start = cell(head[0], head[1])
  if (start < 0 || !free[start]) return false
  const part = new Int8Array(n).fill(-1)
  for (let c = 0; c < n; c++) if (floor[c]) part[c] = split.parts.findIndex((q) => inRing(q.ring, ...at(c)))
  /** how good a way in it is from there */
  const COST = { landing: 0, passage: 0, bedroom: 3, bath: 99 }
  spread([start])
  through()
  for (let tries = 0; tries < 12; tries++) {
    // the floor of each piece of a part they have not got to
    const seen = new Map<number, number>(), size = new Map<number, number>()
    for (let c = 0; c < n; c++) {
      if (free[c] !== 1 || seen.has(c)) continue
      const piece = [c]
      seen.set(c, c)
      for (let k = 0; k < piece.length; k++) for (const d of [-1, 1, -nx, nx]) { const e = piece[k] + d; if (free[e] === 1 && !seen.has(e)) { seen.set(e, c); piece.push(e) } }
      size.set(c, piece.length * G * G)
    }
    let best: { w: Partition; d: number; cost: number } | null = null
    for (const w of split.walls) {
      const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), edge = DOORWAY.w / 2 + 0.07
      for (let d = edge; d <= l - edge; d += 0.1) {
        if (w.doors.some((o) => Math.abs(o - d) < DOORWAY.w + 0.2)) continue
        const [f, g] = sides(w, d)
        for (const [a, b] of [[f, g], [g, f]]) {
          if (a < 0 || b < 0 || free[a] !== 2 || free[b] !== 1 || part[a] < 0 || part[b] < 0) continue
          const room = size.get(seen.get(b)!)!
          if (room < ROOM) continue
          // the biggest first, from the best place, near the end of the wall
          const cost = COST[split.parts[part[a]].kind] * 10 + (split.parts[part[b]].kind === 'bath' ? 5 : 0) - Math.min(20, room) / 4 + Math.min(d, l - d) * 0.3
          if (COST[split.parts[part[a]].kind] < 99 && (!best || cost < best.cost)) best = { w, d, cost }
        }
      }
    }
    if (!best) break
    best.w.doors.push(best.d)
    through()
  }
  // a doorway into nothing is a wall
  for (const w of split.walls) w.doors = w.doors.filter((d) => sides(w, d).every((c) => c >= 0 && free[c] === 2))
  const all = split.parts.map(() => 0), got = split.parts.map(() => 0)
  for (let c = 0; c < n; c++) if (free[c] && part[c] >= 0) { all[part[c]] += G * G; if (free[c] === 2) got[part[c]] += G * G }
  if (all.some((a, i) => a - got[i] >= ROOM)) return false
  // what is left is shut up in the walls, and what is reached but too small for a bed is a way through
  split.parts = split.parts.flatMap((q, i) => (got[i] < 0.25 ? [] : [q.kind === 'bedroom' && got[i] < ROOM ? { ...q, kind: 'passage' as const } : q]))
  // no end of the landing was spare for a bathroom: the smallest bedroom is one, where that leaves two
  const beds = split.parts.filter((q) => q.kind === 'bedroom')
  if (beds.length > 2 && !split.parts.some((q) => q.kind === 'bath')) beds.reduce((a, b) => (area(b.ring) < area(a.ring) ? b : a)).kind = 'bath'
  return beds.length > 0
}

const area = (r: P2[]): number => Math.abs(r.reduce((t, a, i) => { const b = r[(i + 1) % r.length]; return t + a[0] * b[1] - b[0] * a[1] }, 0)) / 2
