// How the traffic drives: it follows, stops, gives way, takes turns, changes lanes and goes somewhere.
//
// The rules are adapted from slop-newyork (https://github.com/mrdoob/slop-newyork, js/traffic.js), MIT
// License, Copyright (c) 2026 Mr.doob; the full text is in LICENSE-slop-newyork beside this file. Taken from it:
// the driver model and its numbers (Treiber's IDM, braking to a line, the speed of a bend), who may enter
// a junction and when a driver is committed, giving way to those who can no longer stop, keeping the box
// clear, choosing the lane for the turn, and changing lane only where nobody has to brake for it (MOBIL).
// That city is a grid with a light on every corner; these roads are whatever the bake found, so the
// junctions come from network.ts, and stop signs, all-way stops, a turn on red after stopping, dead ends
// and roads that merge are ours.
//
// Nothing here is drawn, and nothing here knows three.js.
import { type Arm, type Curve, type Dir, laneAcross, lanesEach, type Move, type Network } from './network'

export interface Car {
  id: number
  road: number
  dir: Dir
  lane: number
  /** travel metres of its middle, and its speed */
  s: number
  v: number
  half: number
  /** metres right of its lane's line, on its way back to it */
  off: number
  /** metres it keeps left of its lane to pass who is parked there; less than 0, right, for one who does */
  dodge: number
  /** the angle it takes to get there */
  lean: number
  /** where it wants to be to pass somebody on foot, left of its lane's line; null: nobody to pass */
  give: number | null
  /** seconds it has stood because of somebody on foot */
  waited: number
  /** s: how long it has stood with somebody right beside it */
  beside: number
  /** the junction it is coming to, and what it will do there; null: the road ends */
  next: Arm | null
  move: Move | null
  /** the line it is on through a junction, and how far along */
  curve: Curve | null
  cs: number
  /** it may go, it can no longer stop, it has stood at the sign, and how long it has waited */
  go: boolean
  committed: boolean
  stood: boolean
  wait: number
  /** pulling hard on the brake: its lamps */
  braking: boolean
  /** -1 left, 1 right: which indicator */
  signal: -1 | 0 | 1
  /** the person: limit kept to, pull away, comfortable braking, headway, gap at rest, and whether a red means stop */
  keen: number
  a: number
  b: number
  T: number
  s0: number
  obeys: boolean
  /** until when it wants to be gone from here: somebody is shooting */
  hurry: number
  /** no place on the road: it waits to be put somewhere */
  out: boolean
  /** not driven just now (hit, or a wreck): others see it and it stays */
  held: boolean
  gap: number
  leader: number
  x: number
  y: number
  yaw: number
}

interface Seen { c: Car; s: number }

const LOOK = 70
/** half the width of a car, and of a parked one */
const SIDE = 0.96, PARKED = 0.96
/** as far as one leans out of a lane that has another beside it */
const MOST = 0.75
/** half a car and the room it leaves somebody on foot */
const BERTH = SIDE + 0.45
/** m from its side somebody is at its door, and s it waits for them */
const ELBOW = 1.1, PATIENT = 7
/** sideways pull drivers accept in a bend, m/s² */
const A_LAT = 2.6
/** over what they usually do, for a driver who hears shots */
const HURRY = 1.6
/** the hardest a car can brake */
const B_MAX = 8

/** somebody on foot, in the site frame */
export interface Walker { x: number; y: number; vx: number; vy: number }

export interface StepOpts {
  /** cars this says no to are left where they are */
  inRange?: (x: number, y: number) => boolean
  /** something that is not traffic, ahead in the car's way: the player */
  obstacle?: (x: number, y: number, yaw: number, v: number) => { gap: number; dv: number } | null
  /** everybody on foot who might be in a car's way */
  people?: readonly Walker[]
  /** nobody sees anybody */
  blind?: boolean
}

export class Drivers {
  readonly net: Network
  readonly cars: Car[] = []
  /** seconds; the junctions' clocks run on it */
  now = 0
  /** the traffic lights' clock, when something else draws them */
  clock: (() => number) | null = null
  /** the cars standing along a road: metres along it as drawn, metres right of its line */
  parked: ((road: number) => readonly { s: number; o: number }[] | undefined) | null = null
  private readonly rand: () => number
  private lanes = new Map<number, Seen[]>()
  private box = new Map<number, Car[]>()
  private p = { x: 0, y: 0, dx: 0, dy: 0 }
  constructor(net: Network, rand: () => number) { this.net = net; this.rand = rand }

  add(half: number, obeys = true): Car {
    const r = this.rand
    const c: Car = {
      id: this.cars.length, road: 0, dir: 0, lane: 0, s: 0, v: 0, half, off: 0, dodge: 0, lean: 0, give: null, waited: 0, beside: 0, next: null, move: null, curve: null, cs: 0, go: false, committed: false, stood: false, wait: 0, braking: false, signal: 0,
      keen: 0.86 + r() * 0.3, a: 1.5 + r() * 0.9, b: 2.4 + r() * 1.1, T: 1 + r() * 0.7, s0: 1.7 + r() * 1.1, obeys, hurry: 0,
      out: true, held: false, gap: Infinity, leader: -1, x: 0, y: 0, yaw: 0,
    }
    this.cars.push(c)
    return c
  }

  /** put a car on a road */
  place(c: Car, road: number, dir: Dir, lane: number, s: number, v?: number) {
    const r = this.net.roads[road]
    c.road = road; c.dir = dir; c.lane = Math.min(lane, lanesEach(r) - 1); c.s = s
    c.v = v ?? r.limit_ms * c.keen * 0.8
    c.off = c.dodge = 0; c.give = null; c.waited = c.beside = 0; c.curve = null; c.cs = 0; c.out = false; c.wait = 0; c.held = false
    c.dodge = this.room(c)
    this.plan(c)
    this.pose(c)
    // so the next one put down before a step sees it there
    const k = key(c.road, c.dir, c.lane), l = this.lanes.get(k)
    if (l) l.push({ c, s }); else this.lanes.set(k, [{ c, s }])
  }

  /** is a stretch of lane free of cars? as of the last step */
  free(road: number, dir: Dir, lane: number, s: number, m: number): boolean {
    for (const o of this.lanes.get(key(road, dir, lane)) ?? []) if (Math.abs(o.s - s) < m + o.c.half) return false
    return true
  }

  /** the junction ahead, and a way on from it */
  private plan(c: Car) {
    c.go = c.committed = c.stood = false
    c.next = null
    for (const a of this.net.ahead[c.road * 2 + c.dir]) if (a.line > c.s + 0.5) { c.next = a; break }
    c.move = c.next ? this.choose(c, false) : null
    c.signal = !c.move || c.move.turn === 'S' ? 0 : c.move.turn === 'R' ? 1 : -1
  }
  /** mostly straight on, now and then a turn; not one it has no road left to change lanes for */
  private choose(c: Car, fromLane: boolean): Move | null {
    const a = c.next!, moves = this.net.moves(a), left = a.line - c.s
    let best: Move | null = null, sum = 0
    for (const m of moves) {
      const lane = this.net.laneFor(a, m), over = lane < 0 ? 0 : Math.abs(lane - c.lane)
      if (fromLane && over) continue
      // a bigger road draws more of them
      const w = (m.turn === 'S' ? 3 : 1) * (over * 30 > left ? 0.03 : 1) * (0.5 + this.net.roads[m.arm.road].limit_ms / 18)
      sum += w
      if (this.rand() * sum < w) best = m
    }
    return best ?? (fromLane && moves.length ? moves[0] : null)
  }

  private see() {
    this.lanes.clear()
    this.box.clear()
    const put = (k: number, c: Car, s: number) => { const l = this.lanes.get(k); if (l) l.push({ c, s }); else this.lanes.set(k, [{ c, s }]) }
    for (const c of this.cars) {
      if (c.out) continue
      if (!c.curve) { put(key(c.road, c.dir, c.lane), c, c.s); const side = this.straddles(c); if (side) put(key(c.road, c.dir, c.lane + side), c, c.s) }
      else {
        const m = c.move, a = c.next
        // its tail is still in the lane it came by, and it is already on its way down the one it goes to
        // (one that turns off is in the way of those going straight for longer)
        if (a && c.cs < c.half * 2 + (m && m.turn !== 'S' ? 7 : 2)) put(key(a.road, a.dir, c.lane), c, a.line + c.cs)
        if (m && a) put(key(m.arm.road, (1 - m.arm.dir) as Dir, this.net.laneAfter(m, c.lane)), c, m.arm.out - (c.curve.len - c.cs))
        else put(key(c.road, (1 - c.dir) as Dir, 0), c, this.net.roads[c.road].length_m - c.s - (c.curve.len - c.cs))
      }
      // who is inside a junction, or cannot help going in; the turning place at a road's end is one too
      if (c.curve || c.committed) this.enter(c)
    }
    for (const l of this.lanes.values()) l.sort((a, b) => a.s - b.s)
  }
  private enter(c: Car) { const k = c.next ? c.next.node : -1 - c.road * 2 - c.dir, b = this.box.get(k); if (!b) this.box.set(k, [c]); else if (!b.includes(c)) b.push(c) }
  /** it goes, whatever comes; those who decide after it in the same step must know */
  private commit(c: Car) { c.committed = true; this.enter(c) }
  /** changing lane it is in both: which side the other one is */
  private straddles(c: Car): number { const to = c.lane + Math.sign(c.off); return Math.abs(c.off) > 0.9 && to >= 0 && to < lanesEach(this.net.roads[c.road]) ? Math.sign(c.off) : 0 }
  /** who is ahead in the lane a car comes out into; those still queueing on that road before the junction are not */
  private beyond(m: Move, lane: number, s: number, c: Car): Seen | null {
    for (const o of this.lanes.get(key(m.arm.road, (1 - m.arm.dir) as Dir, lane)) ?? []) {
      if (o.c === c || o.s < s || (o.s === s && o.c.id < c.id)) continue
      if (o.s < m.arm.out && (!o.c.curve || o.c.move?.arm !== m.arm)) continue
      return o
    }
    return null
  }
  private leader(k: number, s: number, c: Car): Seen | null {
    for (const o of this.lanes.get(k) ?? []) {
      if (o.c === c || o.s < s || (o.s === s && o.c.id < c.id)) continue
      // one that came into this junction by another arm is not in front, it is crossing: `may` and `beyond` see to
      // it. Two turning into each other's roads each took the other for its leader, and stood there for good
      if (o.c.curve && o.c.next && c.next && o.c.next !== c.next && o.c.next.node === c.next.node) continue
      return o
    }
    return null
  }

  private free_(c: Car, v0: number) { return c.a * (1 - (c.v / Math.max(0.5, v0)) ** 4) }
  private brake(c: Car, gap: number, v: number, s0 = c.s0, T = c.T): number {
    const want = s0 + Math.max(0, c.v * T + (c.v * (c.v - v)) / (2 * Math.sqrt(c.a * c.b)))
    return -c.a * (want / Math.max(gap, 0.1)) ** 2
  }
  /** braking to stand a metre short of a line `d` metres off: nobody keeps a time gap to a line */
  private stopAt(c: Car, d: number) { return this.brake(c, d, 0, 1, 0) }
  private canStop(c: Car, d: number) { return c.v < 0.3 || (c.v * c.v) / (2 * c.b) < d - 0.3 }
  private bend(q: Curve) { return Math.sqrt(A_LAT * Math.max(3.2, Math.min(q.radius, 400))) }
  private follow(c: Car, o: Seen | null, s: number): number {
    if (!o) return 0
    const gap = o.s - o.c.half - s - c.half
    if (gap > LOOK) return 0
    if (gap < c.gap) { c.gap = gap; c.leader = o.c.id }
    return this.brake(c, gap, o.c.v)
  }
  /** metres to a parked car that has a lane beside another to itself: nobody squeezes by into the next one */
  private shut(c: Car, lane: number, back = -5): number {
    const list = lane > 0 && !c.curve ? this.parked?.(c.road) : undefined
    if (!list?.length) return Infinity
    const r = this.net.roads[c.road], mine = laneAcross(r, lane, this.net.width)
    let to = Infinity
    for (const p of list) {
      const d = (c.dir ? r.length_m - p.s : p.s) - c.s - 2.4 - c.half, o = c.dir ? -p.o : p.o
      if (o > 0 && d > back && d < to && mine - (o - PARKED - SIDE - 0.3) > MOST) to = d
    }
    return to
  }
  /** how far to keep left of the lane here (see `dodge`) */
  private room(c: Car): number {
    const list = this.parked?.(c.road)
    if (!list?.length || c.curve) return 0
    const r = this.net.roads[c.road], mine = laneAcross(r, c.lane, this.net.width)
    let left = 0, right = 0
    for (const p of list) {
      const d = (c.dir ? r.length_m - p.s : p.s) - c.s
      if (d < -6 || d > 9 + c.v * 1.3) continue
      const o = c.dir ? -p.o : p.o
      if (o > 0) left = Math.max(left, mine - (o - PARKED - SIDE - 0.3))
      // the ones coming the other way are out over the line here
      else if (r.half && r.half < 5) right = Math.max(right, Math.min(0.55, r.half - SIDE - 0.25 - mine))
    }
    return left > 0.02 ? (c.lane > 0 ? Math.min(left, MOST) : left) : -right
  }
  /**
   * Somebody on foot in the way, or about to be: it leans round them where its lane has the room, stops short
   * where it has not, and after a few seconds goes round over the line if nobody is coming.
   */
  private walkers(c: Car, list: readonly Walker[], dt: number): { acc: number; cap: number } {
    let acc = 0, cap = Infinity
    c.give = null
    const cos = Math.cos(c.yaw - c.lean), sin = Math.sin(c.yaw - c.lean), far = 10 + c.v * 1.5 + (c.v * c.v) / 4 + c.half
    const met = this.met
    met.length = 0
    let beside = false
    for (const w of list) {
      const dx = w.x - c.x, dy = w.y - c.y
      if (Math.abs(dx) > far || Math.abs(dy) > far) continue
      const along = dx * cos + dy * sin, gap = along - c.half - 0.4
      if (along > far || along < -c.half - 0.5) continue
      beside ||= gap < 0.6 && Math.abs(dy * cos - dx * sin) < SIDE + ELBOW
      const now = dy * cos - dx * sin, soon = now + (w.vy * cos - w.vx * sin) * Math.min(2.5, Math.max(0, gap) / Math.max(c.v, 1.5))
      const lo = Math.min(now, soon), hi = Math.max(now, soon)
      if (lo > 6 || hi < -6) continue
      met.push({ gap, lo: lo + c.dodge, hi: hi + c.dodge })
    }
    // it does not pull off with somebody at its door, not for a while
    if (!beside) c.beside = 0
    else if (c.v < 0.6 && (c.beside += dt) < PATIENT) acc = -B_MAX
    if (!met.length) { c.waited = 0; return { acc, cap } }
    const hits = (at: number, ahead = false) => met.some((m) => (!ahead || m.gap > -0.6) && m.lo < at + BERTH && m.hi > at - BERTH)
    const base = this.room(c)
    let want: number | null = null
    if (!hits(base)) want = base
    else if (!c.curve && !(c.next && c.next.line - c.s < 12 + c.half)) {
      const r = this.net.roads[c.road]
      // out over the line, or into the lane beside, only once it has waited and there is nobody there
      const over = (c.waited > 3 || c.dodge > MOST + 0.05) && (c.lane > 0 ? this.safe(c, c.lane - 1, -3) : r.twoWay && this.oncoming(c) > 60)
      const left = over ? 3.3 : MOST, right = c.lane === lanesEach(r) - 1 ? -0.5 : -0.3
      for (const m of met) for (const at of [m.hi + BERTH + 0.02, m.lo - BERTH - 0.02]) {
        if (at > left || at < right || hits(at)) continue
        if (want === null || Math.abs(at - base) < Math.abs(want - base)) want = at
      }
    }
    if (want !== null && want !== base) c.give = want
    let near = Infinity
    for (const m of met) {
      if (m.gap < -0.6) continue
      // close by, nobody goes fast
      if (m.lo < c.dodge + BERTH + 1 && m.hi > c.dodge - BERTH - 1) cap = Math.min(cap, Math.sqrt((want !== null && Math.abs(want) > MOST ? 6 : 36) + 5 * Math.max(0, m.gap)))
      if (m.lo < c.dodge + BERTH && m.hi > c.dodge - BERTH) near = Math.min(near, m.gap)
    }
    if (near < Infinity) {
      // there is still the road to get over in, or there is not
      const need = want === null ? Infinity : Math.abs(want - c.dodge) * 1.75 + 0.3
      if (near < need + (want === null ? 0 : c.v * 0.6)) {
        if (want === null || near < need) acc = Math.min(acc, near < 0.5 && c.v < 0.5 && want === null ? -B_MAX : this.brake(c, Math.max(0.1, near), 0, want === null ? 6 : 0.6, 0))
        if (near < c.gap) { c.gap = near; c.leader = -1 }
      }
    }
    if (c.v < 0.6 && hits(base, true)) c.waited += dt
    return { acc, cap }
  }
  private readonly met: { gap: number; lo: number; hi: number }[] = []
  /** metres to whoever comes the other way in the lane beside the middle of the road */
  private oncoming(c: Car): number {
    const mine = this.net.roads[c.road].length_m - c.s
    let to = Infinity
    for (const o of this.lanes.get(key(c.road, (1 - c.dir) as Dir, 0)) ?? []) if (o.s < mine + 8 && o.c.v + o.c.a > 0) to = Math.min(to, Math.max(0, mine - o.s))
    return to
  }
  private limit(c: Car) { return this.net.roads[c.road].limit_ms * c.keen * (c.hurry > this.now ? HURRY : 1) }

  /** who gives way to whom: 0 has the right of way, 1 turns across it, 2 has a sign or a red to go by; -1 may not go at all */
  private rank(c: Car, d: number): number {
    const a = c.next!, n = this.net.nodes[a.node], left = c.move?.turn === 'L'
    if (n.signals) {
      const light = this.net.light(a, this.clock ? this.clock() : this.now)
      if (light === 'green') return left ? 1 : 0
      if (light === 'amber') return this.canStop(c, d) ? -1 : 0
      if (!c.obeys) return 2
      return c.move?.turn === 'R' && c.stood ? 2 : -1
    }
    if (a.stop || n.allWay) return c.stood ? 2 : -1
    return a.superior ? (left ? 1 : 0) : 2
  }

  /** may it go into the junction, its nose `d` metres short of the line? */
  private may(c: Car, d: number): boolean {
    if (c.committed) return true
    const a = c.next!, n = this.net.nodes[a.node]
    const lane = this.net.laneFor(a, c.move!)
    if (lane >= 0 && lane !== c.lane) {
      if (d > 14) return false
      c.move = this.choose(c, true)
      if (!c.move) return false
      c.signal = c.move.turn === 'S' ? 0 : c.move.turn === 'R' ? 1 : -1
    }
    const mine = this.rank(c, d)
    if (mine < 0) return false
    const m = c.move!, q = this.net.curve(a, c.lane, m)
    // somebody in the way inside
    for (const o of this.box.get(n.i) ?? []) {
      if (o === c || !o.move || (o.next === a && o.lane === c.lane)) continue
      const oq = o.curve ?? this.net.curve(o.next!, o.lane, o.move), until = this.net.crossing(oq, q)
      if (until > 0 && (o.curve ? o.cs - o.half : -1) < until && !(o.held && c.wait > 15)) return false
    }
    // a place to come out to: nobody stops in the middle
    const tail = this.beyond(m, this.net.laneAfter(m, c.lane), m.arm.out - q.len, c)
    if (tail && tail.s - tail.c.half - m.arm.out < c.half * 2 + 1.5 && tail.c.v < 3) return false
    // and those still coming, who go first
    const clear = timeFor(c, Math.max(0, d) + q.len * 0.85 + c.half * 2) + (c.wait > 10 ? 0.2 : 1)
    for (const b of n.arms) {
      if (b === a || Number.isNaN(b.line)) continue
      for (let l = 0; l < lanesEach(this.net.roads[b.road]); l++) {
        const list = this.lanes.get(key(b.road, b.dir, l))
        if (!list) continue
        for (let i = list.length - 1; i >= 0; i--) {
          const o = list[i].c
          if (o.next !== b || o.curve || o.committed || !o.move || o.held) continue
          const od = b.line - list[i].s - o.half
          if (od > 110) break
          const oq = this.net.curve(b, o.lane, o.move)
          if (!this.net.crossing(oq, q)) continue
          const theirs = this.rank(o, od)
          if (o.v < 0.6) {
            // both stand: whoever came first goes first, and one who may not go does not count
            if (theirs >= 0 && od < 4 && (theirs < mine || theirs === mine) && (o.wait > c.wait || (o.wait === c.wait && o.id < c.id)) && c.wait < 20) return false
            break
          }
          if (theirs < 0 || theirs > mine) { if (theirs < 0 || this.canStop(o, od)) break }
          if (theirs === mine && mine === 0) break
          if (Math.max(0, od) / Math.max(o.v, 2) < clear) return false
          break
        }
      }
    }
    return true
  }

  private safe(c: Car, lane: number, hard: number): boolean {
    let lead: Seen | null = null, back: Seen | null = null
    for (const o of this.lanes.get(key(c.road, c.dir, lane)) ?? []) { if (o.c === c) continue; if (o.s > c.s) { lead = o; break } back = o }
    if (lead) { const g = lead.s - lead.c.half - c.s - c.half; if (g < 1.5 || this.brake(c, g, lead.c.v) < hard) return false }
    if (back) { const g = c.s - c.half - back.s - back.c.half; if (g < 1.5 || this.brake(back.c, g, c.v) < hard) return false }
    return true
  }
  private change(c: Car) {
    const n = lanesEach(this.net.roads[c.road])
    if (n < 2 || c.curve || c.committed || Math.abs(c.off) > 0.4 || (c.next && c.next.line - c.s < 14)) return
    const want = c.next && c.move ? this.net.laneFor(c.next, c.move) : -1
    let to = -1
    const shut = this.shut(c, c.lane)
    // (it takes 2.4 s to be across, or 12 m from a stand: later than that it slows first)
    if (shut < 70) { if ((shut > 2.6 * c.v || shut < 11) && this.safe(c, c.lane - 1, shut < 25 ? -4 : -3)) to = c.lane - 1 }
    else if (want >= 0 && want !== c.lane) { if (c.next!.line - c.s < 260) { const t = c.lane + Math.sign(want - c.lane); if (this.safe(c, t, -4) && this.shut(c, t, -12) > 40) to = t } }
    else if (c.v > 2 && want < 0) {
      const k = (l: number) => { const o = this.leader(key(c.road, c.dir, l), c.s, c); return o ? this.brake(c, o.s - o.c.half - c.s - c.half, o.c.v) : 0 }
      let best = k(c.lane) + 0.6
      for (const t of [c.lane - 1, c.lane + 1]) { if (t < 0 || t >= n || !this.safe(c, t, -3) || this.shut(c, t, -12) < 120) continue; const v = k(t); if (v > best) { best = v; to = t } }
    }
    if (to < 0) return
    // room to pull out before the one in front
    const lead = this.leader(key(c.road, c.dir, c.lane), c.s, c)
    if (lead && lead.s - lead.c.half - c.s - c.half < 5 + c.v) return
    const r = this.net.roads[c.road]
    c.off += laneAcross(r, c.lane, this.net.width) - laneAcross(r, to, this.net.width)
    c.lane = to
  }

  private think(c: Car, dt: number, o: StepOpts): number {
    const net = this.net, v0 = c.dodge > 0.7 ? Math.min(9, this.limit(c)) : this.limit(c)
    let worst = 0, cap = Infinity
    c.gap = Infinity; c.leader = -1
    if (o.blind) return this.free_(c, v0)
    if (c.curve) {
      const m = c.move, a = c.next
      cap = this.bend(c.curve)
      if (m && a) {
        const s = m.arm.out - (c.curve.len - c.cs)
        worst = Math.min(this.follow(c, this.beyond(m, net.laneAfter(m, c.lane), s, c), s), this.follow(c, this.leader(key(a.road, a.dir, c.lane), a.line + c.cs, c), a.line + c.cs))
      }
    } else {
      worst = this.follow(c, this.leader(key(c.road, c.dir, c.lane), c.s, c), c.s)
      const side = this.straddles(c)
      if (side) worst = Math.min(worst, this.follow(c, this.leader(key(c.road, c.dir, c.lane + side), c.s, c), c.s))
      const shut = this.shut(c, c.lane)
      if (shut < LOOK && Math.abs(c.off) < 0.9) worst = Math.min(worst, this.stopAt(c, Math.max(0.2, shut - 12)))
      const a = c.next
      if (a && c.move) {
        const d = a.line - c.s - c.half
        if (d < LOOK) {
          if (d < 3 && c.v < 0.35) c.stood = true
          if (c.v < 0.5 && d < 4) c.wait += dt
          c.go = this.may(c, d)
          if (!c.go) worst = Math.min(worst, this.stopAt(c, d))
          else {
            // past the point of stopping it goes, and the others must know
            if (d < 0.4 || !this.canStop(c, d)) this.commit(c)
            const q = net.curve(a, c.lane, c.move), s = c.s - a.line - q.len + c.move.arm.out
            worst = Math.min(worst, this.follow(c, this.beyond(c.move, net.laneAfter(c.move, c.lane), s, c), s))
          }
          const q = net.curve(a, c.lane, c.move), vt = this.bend(q)
          cap = Math.sqrt(vt * vt + 4.4 * Math.max(0, d))
        }
      } else if (!a) {
        // the end of the road: slow, and round
        const d = net.roads[c.road].length_m - 7 - c.s
        cap = Math.sqrt(9 + 4 * Math.max(0, d))
        // one at a time
        if (d < LOOK && net.roads[c.road].twoWay) {
          const other = this.box.get(-1 - c.road * 2 - c.dir)?.some((o) => o !== c) || !this.free(c.road, (1 - c.dir) as Dir, 0, 7, 6)
          if (!c.committed && other) worst = Math.min(worst, this.stopAt(c, d - c.half))
          else if (d - c.half < 1.5) this.commit(c)
        }
      }
    }
    if (o.people?.length) { const w = this.walkers(c, o.people, dt); worst = Math.min(worst, w.acc); cap = Math.min(cap, w.cap) } else { c.give = null; c.waited = 0 }
    const ob = o.obstacle?.(c.x, c.y, c.yaw, c.v)
    if (ob && ob.gap < LOOK) { worst = Math.min(worst, this.brake(c, ob.gap, c.v - ob.dv)); if (ob.gap < c.gap) { c.gap = ob.gap; c.leader = -1 } }
    return Math.min(this.free_(c, v0) + worst, (cap - c.v) * 2)
  }

  private pose(c: Car) {
    const p = this.p, r = this.net.roads[c.road]
    if (c.curve) this.net.along(c.curve, c.cs, p)
    else this.net.point(c.road, c.dir, c.s, laneAcross(r, c.lane, this.net.width) + c.off - c.dodge, p)
    c.x = p.x; c.y = p.y
    c.yaw = Math.atan2(p.dy, p.dx) + (c.curve ? 0 : c.off * 0.035 * Math.min(1, c.v / 6) + c.lean)
  }

  /** how high its road is under it: between two roads, on the way from the one's height to the other's */
  heightOf(c: Car): number {
    const net = this.net, on = (road: number, dir: Dir, t: number) => { const r = net.roads[road]; return r.high?.(Math.max(0, Math.min(r.length_m, dir ? r.length_m - t : t))) ?? 0 }
    const here = on(c.road, c.dir, c.s)
    if (!c.curve || !c.next || !c.move) return here
    const to = on(c.move.arm.road, (1 - c.move.arm.dir) as Dir, c.move.arm.out)
    return on(c.road, c.dir, c.next.line) + (to - on(c.road, c.dir, c.next.line)) * Math.min(1, c.cs / Math.max(1, c.curve.len))
  }

  step(dt: number, o: StepOpts = {}) {
    this.now += dt
    this.see()
    const live = this.cars.filter((c) => !c.out && !c.held && (!o.inRange || o.inRange(c.x, c.y)))
    const acc = live.map((c) => { this.change(c); return this.think(c, dt, o) })
    live.forEach((c, i) => {
      const a = Math.max(-B_MAX, Math.min(c.a, acc[i])), was = c.v
      c.v = Math.max(0, c.v + a * dt)
      c.braking = a < -0.7 || c.v < 0.2
      const go = ((was + c.v) / 2) * dt
      // a swerve or a new lane is given back at about a metre a second
      c.off -= Math.sign(c.off) * Math.min(Math.abs(c.off), Math.min(1.5, c.v * 0.3) * dt)
      const room = c.give ?? this.room(c), pull = Math.min(1.7, c.give === null ? c.v * 0.3 : Math.max(c.v * 0.6, c.waited > 3 ? 0.35 : 0)) * dt, to = Math.max(-pull, Math.min(pull, room - c.dodge))
      c.dodge += to
      c.lean = dt > 0 ? to / dt / Math.max(c.v, 2) : 0
      if (c.curve) {
        c.cs += go
        if (c.cs >= c.curve.len) this.leave(c)
      } else {
        c.s += go
        const a_ = c.next
        if (a_ && c.move && c.s >= a_.line) { c.curve = this.net.curve(a_, c.lane, c.move); c.cs = c.s - a_.line; c.wait = 0; c.off = 0 }
        // nowhere it may go from there (every other road comes in): it carries on along its own
        else if (a_ && !c.move && c.s >= a_.line) this.plan(c)
        else if (!a_ && c.s >= this.net.roads[c.road].length_m - 7) {
          const r = this.net.roads[c.road]
          if (!r.twoWay || r.length_m < 20) c.out = true
          else { c.curve = this.net.uturn(c.road, c.dir, c.lane, r.length_m - 7); c.cs = 0; c.off = 0 }
        }
      }
      this.pose(c)
    })
  }
  private leave(c: Car) {
    const over = c.cs - c.curve!.len, m = c.move, r = this.net.roads[c.road]
    c.curve = null
    if (c.next && m) { c.lane = this.net.laneAfter(m, c.lane); c.road = m.arm.road; c.dir = (1 - m.arm.dir) as Dir; c.s = m.arm.out + over }
    else { c.s = 7 + over; c.dir = (1 - c.dir) as Dir; c.lane = 0 }
    void r
    c.wait = 0
    this.plan(c)
  }
}

function timeFor(c: Car, m: number): number { return m / Math.max(c.v, Math.sqrt((c.a * m) / 2), 0.5) }
function key(road: number, dir: Dir, lane: number): number { return (road * 2 + dir) * 16 + lane }
