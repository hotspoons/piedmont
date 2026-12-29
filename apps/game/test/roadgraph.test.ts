// The way over the whole map (game/map/roadgraph.ts) and leading the player along it (game/map/guide.ts). The last part
// runs on the real maps where their data is on the machine: PIEDMONT_DATA, or data/ in the checkout.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AGAIN_S, Guide, OFF_S, WRONG_S } from '../src/game/map/guide'
import type { MapRoad } from '../src/game/map/mapcells'
import { type From, RoadGraph, type Way } from '../src/game/map/roadgraph'

type E = { a: number; b: number; name?: string; cls?: string; oneway?: 0 | 1 | 2; kmh?: number; via?: [number, number][]; flags?: number; road?: string; s0?: number }
/** a file as the bake writes it */
function file(nodes: [number, number][], edges: E[], o: { version?: number; main?: number[]; piece?: number[] } = {}): ArrayBuffer {
  const words = [''], word = (s = '') => { let i = words.indexOf(s); if (i < 0) i = words.push(s) - 1; return i }
  const classes: string[] = [], cls = (s = 'residential') => { let i = classes.indexOf(s); if (i < 0) i = classes.push(s) - 1; return i }
  const px: number[] = [], py: number[] = [], ptsAt = [0], len: number[] = []
  for (const e of edges) {
    const l = [nodes[e.a], ...(e.via ?? []), nodes[e.b]]
    for (const [x, y] of e.via ?? []) { px.push(x * 10); py.push(y * 10) }
    ptsAt.push(px.length)
    len.push(l.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - l[i][0], p[1] - l[i][1]), 0))
  }
  const names = edges.map((e) => word(e.name)), roads = edges.map((e, i) => word(e.road ?? `r${i}`)), kinds = edges.map((e) => cls(e.cls)), cw = classes.map((c) => word(c))
  const bytes = words.map((w) => new TextEncoder().encode(w)), at = [0]
  for (const b of bytes) at.push(at[at.length - 1] + b.length)
  const t: [string, number, ArrayLike<number>][] = [
    ['node_x', 4, nodes.map((n) => n[0] * 10)], ['node_y', 4, nodes.map((n) => n[1] * 10)], ['node_z', 4, nodes.map(() => 0)], ['node_piece', 3, o.piece ?? nodes.map(() => 0)], ['node_main', 1, o.main ?? nodes.map(() => 3)],
    ['edge_from', 3, edges.map((e) => e.a)], ['edge_to', 3, edges.map((e) => e.b)], ['edge_len', 5, len], ['edge_oneway', 1, edges.map((e) => e.oneway ?? 0)], ['edge_class', 1, kinds], ['edge_kmh', 1, edges.map((e) => e.kmh ?? 50)], ['edge_flags', 1, edges.map((e) => e.flags ?? 0)],
    ['edge_name', 3, names], ['edge_ref', 3, edges.map(() => 0)], ['edge_road', 3, roads], ['edge_s0', 5, edges.map((e) => e.s0 ?? 0)], ['edge_s1', 5, edges.map((e, i) => (e.s0 ?? 0) + len[i])], ['edge_pts', 3, ptsAt],
    ['point_x', 4, px], ['point_y', 4, py], ['text', 1, bytes.flatMap((b) => [...b])], ['text_at', 3, at], ['class_name', 3, cw], ['turn_from', 3, []], ['turn_to', 3, []], ['something_new', 1, [1, 2, 3]],
  ]
  const size = [0, 1, 1, 4, 4, 4], whole = t.reduce((s, [, k, v]) => s + Math.ceil((v.length * size[k]) / 4) * 4, 16 + t.length * 28), buf = new ArrayBuffer(whole), v = new DataView(buf)
  ;[...'PMRG'].forEach((c, i) => v.setUint8(i, c.charCodeAt(0)))
  v.setUint32(4, o.version ?? 1, true); v.setUint32(8, t.length, true); v.setUint32(12, whole, true)
  let to = 16 + t.length * 28
  t.forEach(([name, k, vals], i) => {
    const d = 16 + i * 28
    ;[...name].forEach((c, j) => v.setUint8(d + j, c.charCodeAt(0)))
    v.setUint32(d + 16, k, true); v.setUint32(d + 20, to, true); v.setUint32(d + 24, vals.length, true)
    new [Uint8Array, Uint8Array, Int8Array, Uint32Array, Int32Array, Float32Array][k](buf, to, vals.length).set(vals)
    to += Math.ceil((vals.length * size[k]) / 4) * 4
  })
  return buf
}
const run = <T>(g: Generator<void, T>): T => { for (;;) { const r = g.next(); if (r.done) return r.value } }
const go = (g: RoadGraph, from: From, to: { x: number; y: number }) => { const w = run<Way | null>(g.find(from, to)); return w && g.route(w) }

/*
 *   3 ----Top---- 2        a block 400 x 300; Main one way east, the ramp off it to 4,
 *   |             |        and an island, 5-6, that nothing leads to
 *  West          East
 *   |             |
 *   0 --Main----> 1 --Main--> 7
 */
const nodes: [number, number][] = [[0, 0], [400, 0], [400, 300], [0, 300], [900, -60], [3000, 0], [3300, 0], [900, 0]]
const town = (o = {}) => RoadGraph.read(file(nodes, [
  { a: 0, b: 1, name: 'Main', oneway: 1 }, { a: 1, b: 2, name: 'East' }, { a: 3, b: 2, name: 'Top' }, { a: 0, b: 3, name: 'West', road: 'west', s0: 100 },
  { a: 1, b: 7, name: 'Main', oneway: 1, cls: 'trunk', kmh: 90 }, { a: 1, b: 4, cls: 'trunk_link', oneway: 1, via: [[500, -10], [700, -45]] }, { a: 5, b: 6, name: 'Island' },
], { main: [3, 3, 3, 3, 1, 0, 0, 1], piece: [0, 0, 0, 0, 0, 1, 1, 0], ...o }))!

describe('the road graph of a map', () => {
  it('is nothing where the file is not one, or of a version not known here', () => {
    expect(RoadGraph.read(new ArrayBuffer(4))).toBeNull()
    expect(RoadGraph.read(new TextEncoder().encode('<!doctype html><title>x</title>').buffer as ArrayBuffer)).toBeNull()
    expect(RoadGraph.read(file(nodes, [{ a: 0, b: 1 }], { version: 2 }))).toBeNull()
  })
  it('starts in the middle of a street and ends in the middle of one, and says the turns', () => {
    const r = go(town(), { x: 100, y: 3, heading: 0 }, { x: 396, y: 200 })!
    expect(r.length).toBeCloseTo(500, 0)
    expect(r.turns).toEqual([{ at: 300, turn: 'L', road: 'East' }])
    expect(r.pts[0]).toEqual([100, 0, 0])
    expect(r.short).toBeCloseTo(4)
  })
  it('does not go against a one-way street', () => {
    const r = go(town(), { x: 300, y: 0, heading: 0 }, { x: 100, y: 0 })!
    expect(r.length).toBeCloseTo(100 + 300 + 400 + 300 + 100, 0)
    // where the street only bends there is nothing to say
    expect(r.turns.map((t) => t.turn)).toEqual(['L'])
  })
  it('goes round the block and does not turn on the spot while it drives, unless that is far', () => {
    const near = go(town(), { x: 400, y: 150, heading: Math.PI / 2, speed: 14 }, { x: 400, y: 60 })!
    expect(near.length).toBeCloseTo(90, 0)
    // a goal behind on a street with a short way round it
    const g = RoadGraph.read(file([[0, 0], [100, 0], [100, 80], [0, 80]], [{ a: 0, b: 1, name: 'A' }, { a: 1, b: 2, name: 'B' }, { a: 2, b: 3, name: 'C' }, { a: 3, b: 0, name: 'D' }]))!
    expect(go(g, { x: 80, y: 0, heading: 0, speed: 12 }, { x: 5, y: 0 })!.length).toBeGreaterThan(200)
    expect(go(g, { x: 80, y: 0, heading: 0, speed: 0 }, { x: 5, y: 0 })!.length).toBeCloseTo(75, 0)
  })
  it('names the side of a slip road that leaves, and the street it comes to', () => {
    const r = go(town(), { x: 200, y: 0, heading: 0 }, { x: 890, y: -60 })!
    expect(r.turns.map((t) => t.turn)).toEqual(['R'])
  })
  it('finds nothing to an island, and leaves it alone where one stands beside it', () => {
    expect(go(town(), { x: 100, y: 0, heading: 0 }, { x: 3100, y: 0 })).toBeNull()
    expect(go(town(), { x: 3050, y: 0, heading: 0 }, { x: 3250, y: 0 })!.length).toBeCloseTo(200, 0)
    expect(go(town(), { x: 100, y: 0, heading: 0 }, { x: 100, y: 9000 })).toBeNull()
  })
  it('lies on the road as it is drawn where that is at hand', () => {
    const g = town(), w = run<Way | null>(g.find({ x: 0, y: 50, heading: Math.PI / 2 }, { x: 0, y: 250 }))!
    const west = { id: 'west', name: 'West', highway: 'residential', coords: [[0, -100, 0], [0, 0, 0], [6, 150, 0], [0, 300, 0]] } as unknown as MapRoad
    expect(g.route(w, new Map([['west', west]])).pts.map((p) => Math.round(p[0]))).toEqual([2, 6, 2])
    expect(g.route(w).pts.every((p) => p[0] === 0)).toBe(true)
  })
})

describe('leading the player', () => {
  /** a grid of streets, 200 m apart */
  const grid = () => {
    const n: [number, number][] = [], e: E[] = []
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) { n.push([x * 200, y * 200]); if (x) e.push({ a: y * 6 + x - 1, b: y * 6 + x, name: `Street ${y}` }); if (y) e.push({ a: (y - 1) * 6 + x, b: y * 6 + x, name: `Avenue ${x}` }) }
    return RoadGraph.read(file(n, e))!
  }
  /** drives `path` at 12 m/s and answers what is asked for; what was asked, when and where from */
  function drive(guide: Guide, g: RoadGraph, goal: { x: number; y: number }, path: [number, number][], speed = 12) {
    const said: { what: string; t: number; x: number; y: number }[] = [], lefts: number[] = []
    let t = 0
    guide.aim(goal)
    for (let i = 1; i < path.length; i++) {
      const [x0, y0] = path[i - 1], dx = path[i][0] - x0, dy = path[i][1] - y0, L = Math.hypot(dx, dy), yaw = Math.atan2(dy, dx)
      for (let d = 0; d < L; d += speed / 30) {
        t += 1 / 30
        const me = { x: x0 + (dx * d) / L, y: y0 + (dy * d) / L, yaw, speed }, what = guide.step(t, me)
        if (what) said.push({ what, t, x: me.x, y: me.y })
        if (what === 'find') guide.found(go(g, { x: me.x, y: me.y, heading: yaw, speed }, goal))
        if (guide.follow) lefts.push(guide.follow.route.length - guide.follow.along)
      }
    }
    return { said, lefts }
  }
  it('asks once and leads to the end, with less left all the way, and says so once', () => {
    const guide = new Guide(), { said, lefts } = drive(guide, grid(), { x: 800, y: 0 }, [[20, 0], [800, 0]])
    expect(said.map((s) => s.what)).toEqual(['find', 'there'])
    expect(lefts[0]).toBeCloseTo(780, -1)
    expect(lefts.every((l, i) => !i || l <= lefts[i - 1] + 0.01)).toBe(true)
    expect(guide.follow).toBeNull()
  })
  it('takes what is behind the player off the line', () => {
    const guide = new Guide()
    drive(guide, grid(), { x: 800, y: 0 }, [[20, 0], [500, 0]])
    expect(guide.follow!.rest()[0][0]).toBeCloseTo(500, -1)
  })
  it('finds a new way two seconds after a turn was missed, from where they are and not back', () => {
    const guide = new Guide(), { said } = drive(guide, grid(), { x: 400, y: 800 }, [[20, 0], [600, 0], [1000, 0]])
    // the way turned up an avenue before 600, and they went straight on
    expect(said.length).toBeGreaterThan(1)
    expect(said.every((s, i) => !i || s.t - said[i - 1].t >= AGAIN_S)).toBe(true)
    const g = grid(), one = new Guide(), first = go(g, { x: 20, y: 0, heading: 0, speed: 12 }, { x: 400, y: 800 })!, turnAt = first.pts.find((_, i) => first.s[i] >= first.turns[0].at)![0]
    const again = drive(one, g, { x: 400, y: 800 }, [[20, 0], [turnAt, 0], [turnAt + 190, 0]]).said
    expect(again).toHaveLength(2)
    // 30 m off, and two seconds of that
    expect(again[1].x - turnAt).toBeGreaterThan(30 + 12 * OFF_S - 1)
    expect(again[1].x - turnAt).toBeLessThan(30 + 12 * OFF_S + 3)
    expect(Math.cos(one.follow!.heading())).toBeGreaterThan(0.9)
  })
  it('asks again when they drive against it, less and less often where that does not help', () => {
    const guide = new Guide(), g = grid()
    guide.aim({ x: 1000, y: 0 })
    guide.step(0, { x: 500, y: 0, yaw: 0, speed: 0 })
    guide.found(go(g, { x: 500, y: 0, heading: 0 }, { x: 1000, y: 0 }))
    const asked: number[] = []
    for (let t = 0; t < 40; t += 1 / 30) if (guide.step(t, { x: 500 - t, y: 0, yaw: Math.PI, speed: 12 }) === 'find') { asked.push(t); guide.found(go(g, { x: 500 - t, y: 0, heading: 0 }, { x: 1000, y: 0 })) }
    expect(asked[0]).toBeGreaterThanOrEqual(WRONG_S)
    expect(asked.length).toBeLessThan(6)
    expect(asked.every((t, i) => !i || t - asked[i - 1] >= AGAIN_S)).toBe(true)
  })
  it('says that there is no way, and does not ask all the time', () => {
    const guide = new Guide(), { said } = drive(guide, town(), { x: 3100, y: 0 }, [[20, 0], [380, 0]])
    expect(guide.none).toBe(true)
    expect(said.filter((s) => s.what === 'find').length).toBeLessThanOrEqual(4)
  })
  it('ends at the road where the goal is off it, and starts again when they go away', () => {
    const guide = new Guide(), g = grid()
    const { said } = drive(guide, g, { x: 500, y: 100 }, [[20, 0], [500, 0], [640, 0]])
    expect(said.map((s) => s.what)).toEqual(['find', 'find'])
  })
  it('looks again for a goal that moves, and not at every step of it', () => {
    const guide = new Guide(), g = grid()
    let n = 0
    for (let t = 0; t < 20; t += 1 / 30) { const goal = { x: 300 + t * 20, y: 0 }; guide.aim(goal); if (guide.step(t, { x: 20, y: 0, yaw: 0, speed: 0 }) === 'find') { n++; guide.found(go(g, { x: 20, y: 0, heading: 0 }, goal)) } }
    expect(n).toBeGreaterThan(3)
    expect(n).toBeLessThan(9)
  })
})

const data = process.env.PIEDMONT_DATA ?? path.resolve(import.meta.dirname, '../../../data')
const at = (slug: string) => path.join(data, 'sites', slug, 'web/roadgraph.bin')
const load = (slug: string) => { const b = readFileSync(at(slug)); return RoadGraph.read(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)! }
describe.skipIf(!existsSync(at('dc-beltway')))('over the bridges round Washington', () => {
  const lat0 = 38.9065, lon0 = -77.03475
  const xy = (lat: number, lon: number) => ({ x: (lon - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180) * 1.0012, y: (lat - lat0) * 111010 })
  /** the bridge itself, a place on either side from which it is the way, and another to go back to where it is one only to there */
  const bridges: [string, [number, number], [number, number], [number, number], [number, number]?][] = [
    ['Wilson', [38.7930, -77.0390], [38.8048, -77.0435], [38.7850, -77.0160]], ['14th Street', [38.8745, -77.0415], [38.8625, -77.0595], [38.8860, -77.0320]], ['Memorial', [38.8875, -77.0555], [38.8810, -77.0690], [38.8885, -77.0480]], ['Roosevelt', [38.8928, -77.0605], [38.8925, -77.0790], [38.8960, -77.0500], [38.8880, -77.1100]],
    ['Key', [38.9022, -77.0697], [38.8955, -77.0715], [38.9055, -77.0680]], ['Chain', [38.9297, -77.1160], [38.9270, -77.1220], [38.9350, -77.1080]], ['American Legion', [38.9695, -77.1790], [38.9440, -77.1960], [38.9760, -77.1580]],
  ]
  const g = existsSync(at('dc-beltway')) ? load('dc-beltway') : null!
  for (const [name, mid, a, b, back = a] of bridges) it(`crosses by the ${name} Bridge, both ways`, () => {
    for (const [p, q] of [[xy(...a), xy(...b)], [xy(...b), xy(...back)]]) {
      const r = go(g, p, q), m = xy(...mid)
      expect(r, name).not.toBeNull()
      const past = Math.min(...r!.pts.slice(1).map(([x, y], i) => { const [u, v] = r!.pts[i], dx = x - u, dy = y - v, t = Math.max(0, Math.min(1, ((m.x - u) * dx + (m.y - v) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(u + dx * t - m.x, v + dy * t - m.y) }))
      expect(r!.short).toBeLessThan(400)
      expect(past, name).toBeLessThan(300)
    }
  })
  it('goes right across town, a few milliseconds at a time', () => {
    const far: [string, [number, number], [number, number], number][] = [['Langley to the Mall', [38.9470, -77.1450], [38.8920, -77.0260], 14100], ['McLean to the Capitol', [38.9339, -77.1773], [38.8930, -77.0040], 20100], ['National Harbor to Old Town', [38.7850, -77.0160], [38.8048, -77.0435], 6100]]
    for (const [name, a, b, m] of far) {
      let worst = 0, n = 0
      const it = g.find(xy(...a), xy(...b)), t0 = performance.now()
      let way: Way | null = null
      for (;;) { const t = performance.now(), r = it.next(); worst = Math.max(worst, performance.now() - t); n++; if (r.done) { way = r.value; break } }
      const whole = performance.now() - t0, r = g.route(way!)
      console.log(`${name}: ${(r.length / 1000).toFixed(1)} km, ${(way!.time / 60).toFixed(0)} min, ${way!.seen} states, ${whole.toFixed(0)} ms in ${n} steps, the longest ${worst.toFixed(1)} ms; ${r.turns.length} turns`)
      expect(Math.abs(r.length / m - 1), name).toBeLessThan(0.35)
    }
  })
  it('reads every map there is', () => {
    for (const slug of readdirSync(path.join(data, 'sites')).filter((s) => existsSync(at(s)))) {
      const r = load(slug), t = (r as unknown as { t: Record<string, ArrayLike<number>> }).t, pieces = new Set(Array.from(t.node_piece)).size, main = Array.from(t.node_main).filter((v) => v === 3).length
      console.log(`${slug}: ${r.nodes} nodes, ${r.edges} edges, ${pieces} pieces, ${((main / r.nodes) * 100).toFixed(1)} % of the nodes in the main part`)
      expect(r.edges).toBeGreaterThan(5)
    }
  })
})
