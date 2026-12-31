// The game's own TypeScript, run in Node as the measure of the Rust: the same inputs, made the same way.
import { Anchor } from '@apex/engine/geo/wgs84'
import { latticeFor } from '@apex/engine/geo/pyramid'
import { RasterFrame } from '@apex/engine/geo/raster'
import { type Car, Drivers, type StepOpts } from '../../apps/game/src/game/traffic/drivers'
import { type Dir, lanesEach, type NetJunction, type NetRoad, Network } from '../../apps/game/src/game/traffic/network'
import { rng } from '../../apps/game/src/game/traffic/traffic'
import { BufferAttribute, BufferGeometry } from 'three'
import { RimWall } from '../../apps/game/src/lod/sheetcover'
import { gridArrays, gridStrideFor } from '../../apps/game/src/lod/gridarrays'
import { readPack } from '../../apps/game/src/lod/pack'
import { cloudField, detailNoise, FIELD_M, shapeNoise } from '../../apps/game/src/weather/noise'

export { Drivers, FIELD_M, cloudField, detailNoise, gridArrays, gridStrideFor, readPack, rng, shapeNoise }

/** `Line` in net.rs */
export function lineRoad(id: string, index: number, xy: number[], more: Omit<NetRoad, 'id' | 'index' | 'length_m' | 'at' | 'dir'>): NetRoad {
  const n = xy.length / 2, at = [0]
  for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(xy[i * 2] - xy[i * 2 - 2], xy[i * 2 + 1] - xy[i * 2 - 1]))
  const find = (s: number) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (at[m] <= s) lo = m + 1; else hi = m } return Math.max(1, Math.min(n - 1, lo)) }
  const step = (i: number) => ({ x: xy[i * 2] - xy[i * 2 - 2], y: xy[i * 2 + 1] - xy[i * 2 - 1] })
  return {
    id, index, length_m: at[n - 1], ...more,
    at: (s) => { const i = find(s), d = step(i), t = (s - at[i - 1]) / (at[i] - at[i - 1] || 1); return { x: xy[i * 2 - 2] + d.x * t, y: xy[i * 2 - 1] + d.y * t } },
    dir: (s) => step(find(s)),
  }
}
/** `Network::read` in net.rs */
export function readNetwork(text: string): Network {
  const roads: NetRoad[] = [], js: NetJunction[] = []
  let width = 3.6
  for (const l of text.split('\n')) {
    const f = l.split(' '), n = (i: number) => +f[i]
    if (f[0] === 'W') width = n(1)
    else if (f[0] === 'R') roads.push(lineRoad(f[1], roads.length, f.slice(6).map(Number), { lanes: n(2), twoWay: f[3] !== '0', limit_ms: n(4), ...(f[5] === '-' ? {} : { half: n(5) }) }))
    else if (f[0] === 'J') js.push({ id: `j${js.length}`, x: n(1), y: n(2), control: f[3], ...(f[4] === '-' ? {} : { offset: n(4) }), approaches: [], phases: [] })
    else if (f[0] === 'A') js.at(-1)!.approaches.push({ road: f[1], s: n(2), sgn: n(3), stop: f[4] !== '0', superior: f[5] !== '0', stop_x: n(6), stop_y: n(7) })
    else if (f[0] === 'P') js.at(-1)!.phases!.push({ green_s: n(1), amber_s: n(2), all_red_s: n(3), arms: (f[4] ?? '').split(',').filter(Boolean).map(Number) })
  }
  return new Network(roads, js, width)
}
/** `Drivers::scatter` in drivers.rs */
export function scatter(d: Drivers, rand: () => number, n: number) {
  const roads = d.net.roads.map((_, i) => i).filter((i) => d.net.roads[i].length_m > 60)
  for (let k = 0; k < n; k++) {
    const obeys = rand() < 0.97, c = d.add(2.3, obeys)
    for (let t = 0; t < 20; t++) {
      const road = roads[Math.min(roads.length - 1, Math.floor(rand() * roads.length))], r = d.net.roads[road]
      const dir = (r.twoWay && rand() < 0.5 ? 1 : 0) as Dir, lane = Math.floor(rand() * lanesEach(r)), s = 20 + rand() * (r.length_m - 40)
      if (d.free(road, dir, lane, s, 6)) { d.place(c, road, dir, lane, s); break }
    }
  }
}

/** a town of crossings with every kind of control, 2 to 4 lanes, a one-way street, bends and parked cars */
export function town(): string {
  const N = 6, D = 170, out = ['W 3.6'], bend = (i: number, k: number) => Math.round(Math.sin(i * 1.7 + k) * 900) / 100
  const at = (i: number, k: number) => [k * D + bend(k, i), i * D + bend(i, k)]
  for (const way of ['h', 'v']) for (let i = 0; i < N; i++) {
    const xy: number[] = []
    for (let k = -1; k <= N; k++) xy.push(...(way === 'h' ? at(i, k) : at(k, i)))
    const lanes = [2, 4, 3, 2, 4, 2][i], one = way === 'v' && i === 3
    out.push(`R ${way}${i} ${lanes} ${one ? 0 : 1} ${[11, 15.6, 13, 11, 18, 9][i]} ${i === 0 ? 4 : '-'} ${xy.join(' ')}`)
  }
  const roads = new Map(out.slice(1).map((l, i) => { const f = l.split(' '); return [f[1], lineRoad(f[1], i, f.slice(6).map(Number), { lanes: 2, twoWay: true, limit_ms: 1 })] }))
  for (let i = 0; i < N; i++) for (let k = 0; k < N; k++) {
    const [x, y] = at(i, k), control = ['signals', 'two_way_stop', 'all_way_stop', 'uncontrolled', 'signals'][(i * 2 + k) % 5]
    out.push(`J ${x} ${y} ${control} -`)
    for (const [id, n, main] of [[`h${i}`, k, 1], [`v${k}`, i, 0]] as const) for (const sgn of [1, -1]) {
      const r = roads.get(id)!
      let s = 0
      for (let j = 0; j <= n; j++) { const a = id[0] === 'h' ? at(i, j - 1) : at(j - 1, k), b = id[0] === 'h' ? at(i, j) : at(j, k); s += Math.hypot(b[0] - a[0], b[1] - a[1]) }
      const p = r.at(s - sgn * 9)
      out.push(`A ${id} ${s} ${sgn} ${!main && control === 'two_way_stop' ? 1 : 0} ${main} ${p.x} ${p.y}`)
    }
    if (control === 'signals') out.push('P 20 4 2 0,1', 'P 15 4 2 2,3')
  }
  return out.join('\n') + '\n'
}
/** a car parked every 23 m on the right of the first two roads (one lane a way, and two), and some on the left */
export const parkedIn = (road: number, length: number) => (road < 2 ? Array.from({ length: Math.floor(length / 23) }, (_, i) => ({ s: 12 + i * 23, o: (i % 3 ? 3.4 : -3.4) * (road ? 2 : 1) })) : undefined)
/** somebody on foot, at second t: to and fro over a street, and every third one standing in it half the time */
export const people = (t: number) => Array.from({ length: 24 }, (_, i) => {
  const still = i % 3 === 0 && t % 40 < 20, u = still ? (i % 2 ? 1.2 : -1.9) : ((t * 1.3 + i * 5) % 40) - 20, v = still ? 0 : 1.3, way = i % 2, x = ((i * 7) % 6) * 170 + 80
  return way ? { x, y: ((i * 5) % 6) * 170 + u, vx: 0, vy: v } : { x: ((i * 5) % 6) * 170 + u, y: x, vx: v, vy: 0 }
})

/** somebody who walks along at a car's door */
const beside = (c: Car) => ({ x: c.x - Math.sin(c.yaw) * 1.55, y: c.y + Math.cos(c.yaw) * 1.55, vx: 0, vy: 0 })

/** one number for a lot of them: both sides make it from the same words */
export class Sum {
  h = 0x811c9dc5
  add(a: ArrayBufferView) {
    const w = new Uint32Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength))
    let h = this.h
    for (let i = 0; i < w.length; i++) { h = Math.imul(h ^ w[i], 0x9e3779b1); h ^= h >>> 15 }
    this.h = h
    return this
  }
  get hex() { return (this.h >>> 0).toString(16).padStart(8, '0') }
}
export const stateOf = (cars: readonly Car[]) => Float64Array.from(cars.flatMap((c) => [c.x, c.y, c.yaw, c.v, c.s, c.road, c.lane, c.out ? 1 : 0]))

export interface Run { net: Network; cars: Car[]; step(): void; t: number }
export function traffic(text: string, seed: number, n: number, dressed: boolean): Run {
  const rand = rng(seed), net = readNetwork(text), d = new Drivers(net, rand)
  if (dressed) d.parked = (r) => parkedIn(r, net.roads[r].length_m)
  scatter(d, rand, n)
  const o: StepOpts = {}
  return { net, cars: d.cars, t: 0, step() { if (dressed) o.people = [...people(this.t), ...this.t % 40 < 25 ? d.cars.filter((_, i) => i % 9 === 0).map(beside) : []]; d.step(1 / 30, o); this.t += 1 / 30 } }
}

export const ANCHOR = [-76.683, 39.004, 0] as const
export function gridOf(heights: Float32Array, size: [number, number], tile: [number, number, number], stride: number, anchor: readonly [number, number, number] = ANCHOR) {
  const rf = new RasterFrame({ size, geo: latticeFor(...tile) }, new Anchor(...anchor))
  return gridArrays({ data: heights, size, res: 0, bbox: [0, 0, 0, 0], rf }, stride)
}

/** A real map's roads as `Network::read` has them: the bake's lines, straight between their points. */
export function networkOf(m: { spine: { coords: number[][] }; branches: { id: string; highway: string; lanes: number | null; oneway: unknown; coords: number[][] }[]; intersections: { list: NetJunction[] } }): string {
  const fast: Record<string, number> = { motorway: 29, trunk: 24, primary: 20, secondary: 18, tertiary: 15.6 }, out = ['W 3.6'], known = new Set<string>()
  // the road the map was baked along is kept apart from the rest
  for (const b of [m.spine as (typeof m.branches)[number], ...m.branches]) {
    if (!b.id || !(b.coords?.length > 1)) continue
    known.add(b.id)
    const one = b.oneway === true || b.oneway === 'yes'
    out.push(`R ${b.id.replaceAll(' ', '_')} ${b.lanes ?? 2} ${one ? 0 : 1} ${fast[b.highway?.replace('_link', '')] ?? 11} 3.6 ${b.coords.map((c) => `${c[0]} ${c[1]}`).join(' ')}`)
  }
  for (const j of m.intersections.list) {
    out.push(`J ${j.x} ${j.y} ${j.control || 'none'} -`)
    for (const a of j.approaches) out.push(`A ${a.road.replaceAll(' ', '_')} ${a.s} ${a.sgn} ${a.stop ? 1 : 0} ${a.superior ? 1 : 0} ${a.stop_x} ${a.stop_y}`)
    if (j.control === 'signals') for (const p of j.phases ?? []) out.push(`P 20 4 2 ${p.arms.join(',')}`)
  }
  return out.join('\n') + '\n'
}

/** a grid's arrays with the wall the game hangs round it */
export function walled(g: ReturnType<typeof gridArrays>) {
  const geo = new BufferGeometry().setAttribute('position', new BufferAttribute(g.pos, 3)).setAttribute('normal', new BufferAttribute(g.norm, 3)).setAttribute('uv', new BufferAttribute(g.uv, 2)).setIndex(new BufferAttribute(g.idx, 1))
  new RimWall(geo, g.cols, g.rows)
  return { pos: geo.getAttribute('position').array, norm: geo.getAttribute('normal').array, uv: geo.getAttribute('uv').array, idx: geo.getIndex()!.array }
}
