// Everyday people: they keep to the walks, wait at the kerb, make room at night, and leave a program alone.
import { describe, expect, it } from 'vitest'
import { ActorWorld } from '../src/game/actors/actorworld'
import { Crowd, type Ground } from '../src/game/npc/crowd'
import { outAt, Passersby, type PassersbyWorld } from '../src/game/npc/passersby'
import { behindKerb, WalkNet, type Beside } from '../src/world/walks'

const run = (kind: string, a: [number, number], b: [number, number], width_m = 1.8) => {
  const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3)
  return { kind, width_m, coords: Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, 0]) }
}
/** a street from west to east with a walk on each side, and one crossing that meets them halfway along */
const street = () => { const n = new WalkNet(); n.add([run('sidewalk', [-120, 6], [120, 6]), run('sidewalk', [-120, -6], [0, -6]), run('sidewalk', [0.5, -6], [120, -6]), run('crossing', [30, -5], [30, 5])]); return n }
const ground: Ground = { floor: () => 0, wall: () => null, open: () => true, room: (x, y, z) => ({ x, y, z }) }
const seeded = (s: number) => () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
const world = (o: Partial<PassersbyWorld> = {}): PassersbyWorld => ({ x: 0, y: 0, perKm: 60, most: 40, hour: 12, foul: 0, seen: () => true, traffic: () => false, shops: () => 4, ...o })
function live(net = street()) {
  const aw = new ActorWorld(), c = new Crowd(aw, ground, 7), p = new Passersby(seeded(5))
  const go = (seconds: number, w = world(), each?: () => void) => { for (let t = 0; t < seconds * 30; t++) { c.me.x = w.x; c.me.y = w.y; c.step(1 / 30, []); if (p.due(1 / 30)) p.tick(net, () => c, w); c.drain().forEach((e) => p.heard(e, c)); each?.() } }
  return { c, p, go, net }
}

describe('the net of walks', () => {
  it('goes on into the walk after it, over a gap and on to a crossing halfway along', () => {
    const n = street()
    expect(n.others({ walk: 1, i: 40 }).map((o) => o.walk)).toEqual([2])
    expect(n.others({ walk: 3, i: n.walks[3].pts.length - 1 }).map((o) => o.walk)).toEqual([0])
    // at a dead end there is only the way back
    expect(n.onward({ walk: 0, i: 0 }, -1, () => 0.99)).toMatchObject({ dir: 1, at: { walk: 0 } })
  })
  it('is walked where it is drawn, and still meets where the map says', () => {
    const n = street()
    let asked = 0
    n.lay = (pts) => { asked++; return pts.map(([x, y]) => [x, y + 2]) }
    expect(n.spot({ walk: 0, i: 10 }, 1, 0)).toEqual([n.walks[0].pts[10][0], 8])
    n.spot({ walk: 0, i: 11 }, 1, 0)
    expect(asked).toBe(1)
    // a crossing is painted where it is mapped
    expect(n.spot({ walk: 3, i: 0 }, 1, 0)[1]).toBe(-5)
    expect(n.others({ walk: 3, i: n.walks[3].pts.length - 1 }).map((o) => o.walk)).toEqual([0])
  })
  it('steps out behind the kerb of its own road only', () => {
    const pts = [0, 3, 6, 9].map((x) => ({ x, z: 0 })), at = (d: number, who = 1): Beside => ({ d, who, gx: 0, gz: 1 })
    expect(behindKerb(pts, [at(-1), at(0.1), at(3), at(-1, 2)], 1.8)).toEqual([[0, 2.1], [0, 1], null, null])
    // heading out of the road it crosses it
    expect(behindKerb(pts.map((p) => ({ x: 0, z: p.x })), pts.map(() => at(-1)), 1.8)).toEqual([null, null, null, null])
  })
  it('leaves out what is not for walking', () => { const n = new WalkNet(); n.add([run('steps', [0, 0], [9, 0]), run('cycleway', [0, 0], [9, 0])]); expect(n.walks).toHaveLength(0) })
})

describe('everyday people', () => {
  it('are there from the first, and stay on the walks', () => {
    const { c, p, go } = live()
    go(1)
    expect(p.want).toBeGreaterThan(15)
    expect(p.list.length).toBe(p.want)
    let off = 0, all = 0, far = 0
    const from = new Map(c.list.map((n) => [n.e, n.x]))
    go(40, world(), () => { for (const n of c.list) { all++; const kerb = Math.abs(Math.abs(n.y) - 6), over = Math.abs(n.x - 30) < 2.5; if (kerb > 1.5 && !over) off++ } })
    expect(off / all).toBeLessThan(0.02)
    for (const n of c.list) if (from.has(n.e)) far = Math.max(far, Math.abs(n.x - from.get(n.e)!))
    expect(far).toBeGreaterThan(25)
    for (const n of c.list) expect(n.extra).toBe(true)
  })
  it('run from shots, the brave as well, and not from those out of hearing', () => {
    const { c, p, go } = live()
    go(3)
    const ran = p.alarm(0, 0, c.me.e, 38, c), near = c.list.filter((n) => Math.hypot(n.x, n.y) <= 38), was = new Map(c.list.map((n) => [n.e, Math.hypot(n.x, n.y)]))
    expect(ran).toBe(near.length)
    expect(ran).toBeGreaterThan(2)
    go(4)
    const got = near.filter((n) => c.get(n.e) && Math.hypot(n.x, n.y) > was.get(n.e)! + 4)
    expect(got.length).toBeGreaterThan(near.length * 0.6)
  })
  it('wait for a gap at the kerb, and step out in the end', () => {
    const waited = (busy: boolean) => { const { c, go } = live(); let out = 0; go(60, world({ traffic: () => busy }), () => { out += c.list.filter((n) => Math.abs(n.y) < 3).length }); return out }
    const quiet = waited(false), busy = waited(true)
    expect(quiet).toBeGreaterThan(0)
    expect(busy).toBeGreaterThan(0)
  })
  it('do as the signals say, whether or not a car is coming', () => {
    const crossed = (signal: boolean) => { const { c, go } = live(); let out = 0; go(60, world({ signal: () => signal, traffic: () => signal }), () => { out += c.list.filter((n) => Math.abs(n.y) < 3).length }); return out }
    expect(crossed(false)).toBe(0)
    expect(crossed(true)).toBeGreaterThan(0)
  })
  it('are fewer at night and in the rain, and gone when a program wants the place', () => {
    expect(outAt(3)).toBeLessThan(0.1)
    expect(outAt(12)).toBe(1)
    expect(outAt(24)).toBeCloseTo(outAt(0))
    const { c, p, go } = live()
    go(1); const day = p.want
    go(5, world({ foul: 1 })); expect(p.want).toBeLessThan(day * 0.4)
    go(5, world({ hour: 3 })); expect(p.want).toBeLessThan(day * 0.15)
    go(1, world({ perKm: 0 })); expect(c.list).toHaveLength(0)
  })
  it('nobody appears close by in plain sight once the street has been seen', () => {
    const { c, go } = live()
    go(1)
    const known = new Set(c.list.map((n) => n.e))
    go(60, world(), () => { for (const n of c.list) if (!known.has(n.e)) { known.add(n.e); expect(Math.hypot(n.x, n.y)).toBeGreaterThan(75) } })
  })
  it('run from a fight, and go back to their walk', () => {
    const { c, p, go } = live()
    go(1)
    const n = c.list.find((q) => Math.abs(q.x) < 60)!
    c.blast(n.x, n.y, 1, 2, 6, 5, c.me.e)
    go(0.5)
    expect(p.list.filter((o) => o.scared).length).toBeGreaterThan(0)
    go(45)
    expect(p.list.filter((o) => o.scared).length).toBe(0)
    expect(c.list.filter((q) => Math.abs(Math.abs(q.y) - 6) < 1.6).length / c.list.length).toBeGreaterThan(0.7)
  })
})
