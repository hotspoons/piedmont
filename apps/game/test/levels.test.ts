import { crossingsOf, saidOf } from '../src/editor/author/roadbridges'
// Which level a road, a car or a camera is on, without a renderer.
import { describe, expect, it } from 'vitest'
import { bridgeSpans, doubts, isUp, onRoad, surfaceUnder, UpField, type UpStation } from '../src/world/levels'
import { Network, type NetRoad } from '../src/game/traffic/network'
import { Drivers, type Car } from '../src/game/traffic/drivers'
import { builtLine } from '../src/world/furniture'

const shuffled = <V,>(list: readonly V[], seed = 7): V[] => { const a = [...list]; let r = seed; for (let i = a.length - 1; i > 0; i--) { r = (r * 1103515245 + 12345) % 2147483648; const j = r % (i + 1); [a[i], a[j]] = [a[j], a[i]] } return a }

describe('the surface under something at a height', () => {
  // ground at 0 and four decks: five tiers
  const decks = [6, 12, 18, 24]
  it('is the tier it is on, however many there are, in whatever order they come', () => {
    for (let k = 0; k < 9; k++) {
      const d = shuffled(decks, k + 1)
      expect([0, 6, 12, 18, 24].map((y) => surfaceUnder(0, d, y))).toEqual([0, 6, 12, 18, 24])
      expect(surfaceUnder(0, d)).toBe(24)
      expect(surfaceUnder(0, d, -Infinity)).toBe(0)
    }
  })
  it('is the ground for who has sunk a little into it, and nothing where there is nothing', () => {
    expect(surfaceUnder(5, [9], 4.2)).toBe(5)
    expect(surfaceUnder(null, [9], 4)).toBeNull()
    expect(surfaceUnder(null, [9], 8.5)).toBe(9)
  })
  it('keeps a car on its own road: Connecticut Avenue at 59.2 under the Beltway at 66.4', () => {
    const here = (from: number) => surfaceUnder(59.2, [66.4, 66.5], from)
    expect(onRoad(59.2, here)).toBe(59.2)
    expect(onRoad(66.4, here)).toBe(66.5) // the two carriageways touch
    // the road below is not here yet, or the deck is not: its own height, not another's
    expect(onRoad(66.4, () => 59.2)).toBe(66.4)
    expect(onRoad(59.2, () => null)).toBe(59.2)
  })
})

describe('what is up in the air', () => {
  it('is a mapped bridge from its first metre, and not from where the ground has fallen away', () => {
    const spans = bridgeSpans([{ road: 'r1', s: [43124.8, 43195.9], high: 7.2 }, { road: 'r1', s: [10, 20], high: 1.4 }, { s: [0, 9], high: 8 }])
    const at = (s: number) => isUp(s, [[43140, 43195]], spans.get('r1'), () => { throw new Error('the bake has said') })
    expect(at(43120)).toEqual({ up: false, baked: false })
    expect(at(43125)).toEqual({ up: true, baked: false })
    expect(at(43150)).toEqual({ up: true, baked: true })
    expect(at(15).up).toBe(false) // a culvert is on the ground
  })
  it('is measured where the bake has not said', () => {
    expect(isUp(5, null, undefined, () => true).up).toBe(true)
    expect(isUp(5, [], undefined, () => true).up).toBe(false)
  })
  it('doubts the raster where the bake began too late, and round the ends', () => {
    const list = Array.from({ length: 41 }, (_, i) => { const s = i * 5, baked = s >= 60 && s <= 140; return { s, baked, up: s >= 40 && s <= 140 } })
    const d = doubts(list, 15)
    expect(list.filter((_, i) => d[i]).map((q) => q.s)).toEqual([40, 45, 50, 55, 60, 65, 70, 135, 140])
  })
})

describe('the decks over a point', () => {
  // a road east along z = 0, one north along x = 0, one at 45 degrees: 10 m wide, up everywhere
  const lines: [number, number][] = [[1, 0], [0, 1], [Math.SQRT1_2, Math.SQRT1_2]]
  const all: UpStation[] = lines.flatMap(([dx, dz], who) => Array.from({ length: 41 }, (_, i) => ({ who, s: i * 5, x: dx * (i * 5 - 100), z: dz * (i * 5 - 100), dx, dz, half: 5, off: 0, doubt: who === 1 })))
  const field = (list: readonly UpStation[]) => { const f = new UpField(20, 2.6); for (const q of list) f.add(q); return f }
  it('are all of them, and the same in any order of arrival', () => {
    const a = field(all), b = field(shuffled(all))
    for (const [x, z] of [[0, 0], [40, 2], [3, -60], [30, 30], [70, 40], [12, 8]]) {
      const say = (f: UpField) => f.over(x, z).map((o) => [o.who, +o.s.toFixed(3), +o.d.toFixed(3)]).sort((p, q) => p[0] - q[0])
      expect(say(a)).toEqual(say(b))
      expect(a.doubted(x, z)).toBe(b.doubted(x, z))
    }
    expect(a.over(0, 0).length).toBe(3)
    expect(a.over(40, 2).map((o) => o.who)).toEqual([0])
    expect(a.over(70, 40)).toEqual([])
  })
  it('know the metre of the road', () => { expect(field(all).over(41, 3)[0].s).toBeCloseTo(141) })
  it('doubt the ground only beside the deck that is doubted', () => {
    const f = field(all)
    expect(f.doubted(12, -60)).toBe(true)
    expect(f.doubted(17, -60)).toBe(false)
    expect(f.doubted(60, 12)).toBe(false)
  })
})

describe('the line a wall is built to', () => {
  const ground = Array.from({ length: 151 }, (_, i) => ({ x: i * 2, z: 0, y: 50 + i * 0.03 + 0.35 * Math.sin(i * 0.7) + 0.2 * Math.sin(i * 1.9) }))
  const rough = (ys: readonly number[]) => Math.max(...ys.slice(2).map((y, i) => Math.abs(y - 2 * ys[i + 1] + ys[i])))
  it('is level where the ground is not, and climbs with the hill', () => {
    const line = builtLine(ground, 22, 1)
    expect(rough(ground.map((p) => p.y))).toBeGreaterThan(0.3)
    expect(rough(line.slice(12, -12))).toBeLessThan(0.02)
    expect(line[120] - line[30]).toBeCloseTo(2.7, 0)
  })
  it('never leaves the ground by more than it may', () => {
    const step = ground.map((p, i) => ({ ...p, y: i < 75 ? 50 : 54 })), line = builtLine(step, 22, 0.8)
    for (let i = 0; i < step.length; i++) expect(Math.abs(line[i] - step[i].y)).toBeLessThanOrEqual(0.8 + 1e-9)
  })
})

describe('a driver', () => {
  // the Beltway at 66, east; Connecticut Avenue at 59 and climbing, north: they cross at the origin
  const line = (dx: number, dy: number, high: (s: number) => number): NetRoad => ({ id: `${dx}${dy}`, index: 0, length_m: 200, lanes: 2, twoWay: true, limit_ms: 20, at: (s) => ({ x: dx * (s - 100), y: dy * (s - 100) }), dir: () => ({ x: dx, y: dy }), high })
  const drivers = new Drivers(new Network([line(1, 0, () => 66), line(0, 1, (s) => 58 + s / 100)], [], 3.66), () => 0.5)
  const car = (road: number, dir: 0 | 1, s: number) => ({ road, dir, s, curve: null }) as unknown as Car
  it('is at the height of its own road, both ways along it, where the other crosses', () => {
    expect(drivers.heightOf(car(0, 0, 100))).toBe(66)
    expect(drivers.heightOf(car(1, 0, 100))).toBe(59)
    expect(drivers.heightOf(car(1, 0, 150))).toBe(59.5)
    expect(drivers.heightOf(car(1, 1, 150))).toBe(58.5)
  })
  it('goes from one road to the next through a junction without a step', () => {
    const turn = { ...car(0, 0, 100), curve: { len: 10 }, cs: 0, next: { line: 100 }, move: { arm: { road: 1, dir: 1, out: 100 } } } as unknown as Car
    expect([0, 5, 10].map((cs) => drivers.heightOf({ ...turn, cs }))).toEqual([66, 62.5, 59])
  })
})

describe('turning a crossing round', () => {
  const all = [{ over: 'r1', under: 'r2', at: [100, 50] as [number, number], so: 'tag', gap: 5 }, { over: 'r3', under: 'r1', at: [104, 50] as [number, number], so: 'layer', gap: 6 }, { over: 'r1', under: 'r2', at: [900, 50] as [number, number], so: 'tag', gap: 5 }]
  it('lists what a bridge passes over and under, nearest first, and not what the road crosses elsewhere', () => {
    expect(crossingsOf(all, 'r1', 103, 50, 40).map((c) => [c.over, c.under])).toEqual([['r3', 'r1'], ['r1', 'r2']])
    expect(crossingsOf(all, 'r2', 100, 50, 40)).toHaveLength(1)
  })
  it('finds what was said of a crossing, whichever way round and only there', () => {
    const items = [{ id: 'lo-01', name: 'Bridge', kind: 'level_order' as const, over: 'r2', under: 'r1', x: 101, y: 50 }]
    expect(saidOf(items, all[0])?.over).toBe('r2')
    expect(saidOf(items, all[2])).toBeUndefined()
  })
})
