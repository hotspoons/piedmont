// EVERYDAY PEOPLE: whoever is out on the sidewalks of a world whose level asks for nobody.
//
// As the roaming traffic does for the roads: so many to a kilometre of walk round the player, more where there are
// shops, fewer at night and in the rain. They come and go out of sight, and there are none while a program runs,
// whose people are its own business.
//
// Pure but for the `Crowd`: everything about the world comes in with `Around`.
import type { WalkAt, WalkNet } from '../../world/walks'
import type { Crowd, NpcEvent } from './crowd'

/** m: they are out to `OUT`, gone past `GONE`, and never come from nowhere nearer than `CLOSE` in plain sight */
const OUT = 95, GONE = 135, CLOSE = 80
/** s somebody waits at a crossing for a gap; then they step out, and the drivers stop */
const WAIT = 9
/** s at most for a signal, whatever it says: nobody stands there for ever */
const SIGNAL_WAIT = 150
/** m: a blow or a shot is noticed from here, and s they keep running */
const ALARM = 22, SCARED = 9

export interface PassersbyWorld {
  /** the player, site metres */
  x: number
  y: number
  /** how many to a kilometre of walk, and at most; 0 is nobody */
  perKm: number
  most: number
  /** the hour there, 0…24, and how foul the weather is, 0…1 */
  hour: number
  foul: number
  /** is this place in the picture */
  seen: (x: number, y: number) => boolean
  /** is a car coming to where they would cross */
  traffic: (x: number, y: number) => boolean
  /** what the signals say to somebody crossing from a to b; undefined where there are none */
  signal?: (ax: number, ay: number, bx: number, by: number) => boolean | undefined
  /** shops and such within a street or two */
  shops: (x: number, y: number) => number
}

interface Walker { e: number; at: WalkAt; dir: 1 | -1; side: number; waits: number; crossing: boolean; scared: number; /** how near it has got to where it goes, and since when it has not got nearer */ best: number; since: number }

/** the share of them that are out at an hour of the day */
export function outAt(hour: number): number {
  const H: [number, number][] = [[0, 0.08], [5, 0.05], [7, 0.55], [9, 0.8], [12, 1], [14, 0.85], [17.5, 1], [20, 0.7], [22, 0.3], [24, 0.08]]
  const h = ((hour % 24) + 24) % 24, i = H.findIndex(([t]) => t > h), [a, p] = H[i - 1], [b, q] = H[i]
  return p + ((q - p) * (h - a)) / (b - a)
}

export class Passersby {
  readonly list: Walker[] = []
  /** how many there should be here now */
  want = 0
  private t = 0
  private countAt = -Infinity
  private stepAt = 0
  private readonly from = { x: Infinity, y: Infinity }
  private spots: WalkAt[] = []
  private fresh = true
  private readonly rand: () => number

  constructor(rand: () => number = Math.random) { this.rand = rand }

  /** time passes; true when it is time for a `tick`, a few times a second */
  due(dt: number): boolean {
    // as the crowd's own clock goes, which runs slow when frames are few
    this.t += Math.min(0.05, dt)
    if (this.t < this.stepAt) return false
    this.stepAt = this.t + 0.15
    return true
  }

  /** `crowd` is asked for when there is somebody to put in it; `null` net: a world with no walks */
  tick(net: WalkNet | null, crowd: () => Crowd, w: PassersbyWorld): void {
    if (!net || w.perKm <= 0 || w.most < 1) { if (this.list.length) this.clear(crowd()); return }
    const moved = Math.hypot(w.x - this.from.x, w.y - this.from.y)
    // somewhere else altogether: whoever is there has always been there
    if (moved > 200) this.fresh = true
    if (moved > 25 || this.t - this.countAt > 4) {
      this.countAt = this.t
      this.from.x = w.x; this.from.y = w.y
      this.spots = net.near(w.x, w.y, OUT)
      let km = 0
      for (const s of this.spots) { const { pts } = net.walks[s.walk]; if (s.i) km += Math.hypot(pts[s.i][0] - pts[s.i - 1][0], pts[s.i][1] - pts[s.i - 1][1]) / 1000 }
      this.want = Math.min(w.most, Math.round(km * w.perKm * (0.6 + Math.min(3, w.shops(w.x, w.y) / 8)) * outAt(w.hour) * (1 - 0.75 * w.foul)))
    }
    if (!this.list.length && !this.want) return
    const c = crowd(), had = this.list.length
    for (let i = this.list.length - 1; i >= 0; i--) if (!this.step(net, c, this.list[i], w)) this.list.splice(i, 1)
    // (the crowd was emptied: a level opened, or a program ended)
    if (had > 2 && !this.list.length) this.fresh = true
    // the first time a street is looked at they are all there; after that one comes round a corner now and then
    for (let n = this.fresh ? 400 : 6; n > 0 && this.list.length < this.want && this.spots.length; n--) this.spawn(net, c, w)
    if (this.spots.length) this.fresh = false
  }

  private spawn(net: WalkNet, c: Crowd, w: PassersbyWorld): void {
    const pick = () => this.spots[Math.floor(this.rand() * this.spots.length) % this.spots.length]
    const off = (s: WalkAt) => { const [x, y] = net.at(s); return Math.hypot(x - w.x, y - w.y) }
    // the nearer of two: a street is as full as it looks from where one stands, and there is far more of it far away
    const one = pick(), two = pick(), at = off(one) < off(two) ? one : two
    if (net.walks[at.walk].crossing) return
    const [x, y] = net.at(at), d = Math.hypot(x - w.x, y - w.y)
    if (d < (this.fresh ? 9 : 40) || (!this.fresh && d < CLOSE && w.seen(x, y))) return
    if (this.list.some((o) => { const n = c.get(o.e); return n && Math.hypot(n.x - x, n.y - y) < 4 })) return
    const dir = this.rand() < 0.5 ? 1 : -1, side = 0.2 + this.rand() * 0.7, jog = this.rand() < 0.1 && w.foul < 0.5
    const [px, py] = net.spot(at, dir, side)
    const e = c.add({ x: px, y: py, kind: jog ? 'jogger' : 'passer-by', team: 'neutral', does: 'stand', temper: this.rand() < 0.8 ? 'timid' : 'steady', sight: 30 })
    if (!e) return
    const n = c.get(e)!
    n.extra = true
    // nobody walks in step
    n.spec.actor.move.walk_ms = jog ? 2.6 + this.rand() * 0.5 : 1.05 + this.rand() * 0.55
    const o: Walker = { e, at, dir, side, waits: 0, crossing: false, scared: 0, best: Infinity, since: this.t }
    this.list.push(o)
    this.go(net, c, o)
  }

  /** on to the next point */
  private go(net: WalkNet, c: Crowd, o: Walker): void {
    const next = net.onward(o.at, o.dir, this.rand)
    o.at = next.at; o.dir = next.dir
    o.crossing = next.crossing
    o.waits = next.crossing ? this.t + WAIT : 0
    o.best = Infinity
    o.since = this.t
    if (!next.crossing) this.send(net, c, o)
  }
  private send(net: WalkNet, c: Crowd, o: Walker): void {
    const [x, y] = net.spot(o.at, o.dir, o.side)
    c.assign(o.e, { does: 'go', to: { x, y } })
  }

  /** false when they are gone */
  private step(net: WalkNet, c: Crowd, o: Walker, w: PassersbyWorld): boolean {
    const n = c.get(o.e)
    if (!n) return false
    const d = Math.hypot(n.x - w.x, n.y - w.y)
    if (d > GONE || (this.list.length > this.want + 2 && d > 40 && !w.seen(n.x, n.y))) { c.remove(o.e); return false }
    if (o.scared) {
      if (this.t < o.scared) return true
      o.scared = 0
      // from wherever they have run to, the nearest walk
      let best: WalkAt | null = null, near = Infinity
      for (const s of net.near(n.x, n.y, 40)) { const p = net.at(s), g = Math.hypot(p[0] - n.x, p[1] - n.y); if (g < near) { near = g; best = s } }
      if (!best) { c.assign(o.e, { does: 'wander', radius: 20 }); o.scared = this.t + 20; return true }
      o.at = best; o.crossing = false; o.waits = 0; o.best = Infinity; o.since = this.t
      this.send(net, c, o)
      return true
    }
    // in a fight, or on the ground: their own affair until it is over
    if (n.grudge || n.foe || n.f.act === 'down' || n.f.act === 'out') { o.since = this.t; o.best = Infinity; return true }
    const [x, y] = net.spot(o.at, o.dir, o.side), left = Math.hypot(n.x - x, n.y - y)
    if (o.waits) {
      // at the kerb, until the signals say so, or there is a gap
      const lit = w.signal?.(n.x, n.y, x, y)
      if (lit === undefined ? this.t < o.waits && w.traffic((n.x + x) / 2, (n.y + y) / 2) : !lit && this.t < o.waits - WAIT + SIGNAL_WAIT) { o.since = this.t; return true }
      o.waits = 0
      this.send(net, c, o)
      return true
    }
    if (left < 1.5) { this.go(net, c, o); return true }
    if (left < o.best - 0.3) { o.best = left; o.since = this.t }
    else if (this.t - o.since > 7) {
      // something is in the way that they do not get past: the other way, or gone while nobody looks
      if (!w.seen(n.x, n.y)) { c.remove(o.e); return false }
      o.dir = -o.dir as 1 | -1
      this.go(net, c, o)
    } else if (n.task.does !== 'go') this.send(net, c, o)
    return true
  }

  /** what the crowd heard: whoever is near a fight or a shot gets away from it */
  heard(e: NpcEvent, crowd: Crowd): void {
    if (e.kind !== 'hurt' || !e.landed) return
    for (const o of this.list) {
      const n = crowd.get(o.e)
      if (!n || o.e === e.who || n.spec.temper !== 'timid' || Math.hypot(n.x - e.x, n.y - e.y) > ALARM) continue
      if (!o.scared && e.by && crowd.assign(o.e, { does: 'flee', who: e.by })) o.scared = this.t + SCARED + this.rand() * 5
    }
  }

  /** gunfire there, by somebody: whoever hears it runs, brave or not */
  alarm(x: number, y: number, by: number, reach: number, crowd: Crowd): number {
    let ran = 0
    for (const o of this.list) {
      const n = crowd.get(o.e)
      if (!n || o.e === by || Math.hypot(n.x - x, n.y - y) > reach) continue
      if (o.scared || crowd.assign(o.e, { does: 'flee', who: by })) { o.scared = this.t + SCARED + this.rand() * 5; ran++ }
    }
    return ran
  }

  clear(crowd: Crowd | null): void {
    for (const o of this.list) crowd?.remove(o.e)
    this.list.length = 0
    this.fresh = true
    this.countAt = -Infinity
  }
}
