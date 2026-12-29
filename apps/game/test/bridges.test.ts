import { describe, expect, it } from 'vitest'
import { buildBridge, cutsOf } from '../src/world/bridges/bridgemesh'
import { HEADROOM, pierPoint, planBridge, type Deck, type Row, type Site } from '../src/world/bridges/bridgeplan'
import { createBridges, liftAt, sayOf, type BridgeRecord, seam } from '../src/world/bridges/bridges'
import { depthsOf, designBridge, type BridgeFacts, type BridgeSay } from '../src/world/bridges/bridgetype'
import type { Shape } from '../src/world/bridges/shape'

const facts = (f: Partial<BridgeFacts> = {}): BridgeFacts => ({ on: 'road', highway: 'secondary', length: 60, width: 12, high: 7, need: 0, water: 0, radius: Infinity, tags: {}, ...f })
const kind = (f: Partial<BridgeFacts>, say?: BridgeSay) => designBridge(facts(f), say).type

describe('what kind of bridge it is', () => {
  it('makes a ramp as the bigger deck it runs into, unless a person or the map says otherwise', () => {
    const ramp = { length: 300, highway: 'motorway_link', high: 12, joins: { type: 'steel', colour: 'green' } } as const
    expect(designBridge(facts(ramp))).toMatchObject({ type: 'steel', colour: 'green' })
    expect(kind({ ...ramp, joins: { type: 'haunched', colour: 'concrete' } })).toBe('box')
    expect(kind({ ...ramp, joins: { type: 'arch', colour: 'stone' } })).toBe('box')
    expect(kind(ramp, { type: 'beam' })).toBe('beam')
    expect(kind({ length: 886, highway: 'motorway', high: 27, water: 100, joins: { type: 'haunched', colour: 'concrete' } })).toBe('haunched')
  })
  it('goes by how far, how high and over what', () => {
    expect(kind({ length: 9, high: 2 })).toBe('culvert')
    expect(kind({ length: 11, high: 5 })).toBe('slab')
    expect(kind({ length: 18 })).toBe('slab')
    expect(kind({ length: 70, need: 18 })).toBe('beam')
    expect(kind({ length: 70, need: 50 })).toBe('steel')
    expect(kind({ length: 300, highway: 'motorway_link', high: 12 })).toBe('box')
    expect(kind({ length: 200, radius: 140 })).toBe('box')
    expect(kind({ length: 886, highway: 'motorway', high: 27, water: 800 })).toBe('haunched')
    expect(kind({ length: 50, highway: 'residential', width: 9, water: 40 })).toBe('truss')
    expect(kind({ length: 1500, highway: 'motorway', high: 45, water: 700 })).toBe('cable')
    expect(kind({ length: 2600, highway: 'motorway', high: 56, water: 2000 })).toBe('suspension')
  })
  it('of paths and railways too', () => {
    expect(kind({ on: 'path', length: 6 })).toBe('slab')
    expect(kind({ on: 'path', length: 20, high: 1 })).toBe('timber')
    expect(kind({ on: 'path', length: 30, high: 6 })).toBe('truss')
    expect(kind({ on: 'path', length: 120, high: 6 })).toBe('steel')
    expect(kind({ on: 'rail', length: 60 })).toBe('steel')
    expect(kind({ on: 'rail', length: 90, need: 50 })).toBe('truss')
  })
  it('believes the map, and a person before the map', () => {
    expect(kind({ tags: { structure: 'arch' } })).toBe('arch')
    expect(kind({ length: 120, tags: { structure: 'humpback' } })).toBe('beam')
    expect(kind({ tags: { structure: 'arch' } }, { type: 'steel' })).toBe('steel')
    expect(kind({ tags: { structure: 'arch' } }, { type: 'nonsense' })).toBe('arch')
    const d = designBridge(facts(), { rail: 'guard', colour: 'red', span_m: 21 })
    expect([d.type, d.rail, d.colour, d.span]).toEqual(['beam', 'guard', 'red', 21])
  })
  it('is deeper the further it goes, and deepest at the pier of a haunched one', () => {
    expect(depthsOf('beam', 40)[0]).toBeGreaterThan(depthsOf('beam', 20)[0])
    const [pier, mid] = depthsOf('haunched', 80)
    expect(pier).toBeGreaterThan(mid * 1.8)
  })
})

/** a straight deck along +x at `y`, `w` wide, over flat earth, with roads across it at each of `lanes` */
const world = (lanes: [number, number][], y = 7, w = 12, type: Partial<BridgeFacts> = {}, say?: BridgeSay, L = 100): { deck: Deck; site: Site } => {
  const row = (s: number): Row => ({ s, x: s, z: 0, rx: 0, rz: 1, pl: -w / 2 + 0.8, pr: w / 2 - 0.8, yl: y, yr: y, l: -w / 2, r: w / 2, wl: 0, wr: 0, ol: false, or: false, held: false })
  const f = facts({ length: L, width: w, high: y, ...type })
  const near = (x: number, r: number) => lanes.some(([a, b]) => x > a - r && x < b + r)
  return { deck: { s0: 0, s1: L, ends: ['earth', 'earth'], row, design: designBridge(f, say), facts: f }, site: { earth: () => 0, free: (x, _z, r) => !near(x, r), below: (x) => (near(x, 12) ? [0, 1] : null), roadUnder: (x) => (near(x, 0) ? 0.2 : null) } }
}
const finite = (s: Shape) => s.pos.every(Number.isFinite) && s.nor.every(Number.isFinite)

describe('what holds it up', () => {
  it('has even spans where nothing is in the way', () => {
    const { deck, site } = world([], 7, 12, {}, { type: 'beam', span_m: 25 }), p = planBridge(deck, site)
    expect(p.piers.map((q) => q.s)).toEqual([25, 50, 75])
    expect(p.piers[0].cols.length).toBeGreaterThan(1)
  })
  it('never stands in a road, and leaves a lorry room under it', () => {
    const lanes: [number, number][] = [[20, 34], [40, 54]], { deck, site } = world(lanes, 6.2, 12, { need: 14 }), p = planBridge(deck, site)
    expect(p.piers.length).toBeGreaterThan(0)
    for (const q of p.piers) for (const c of q.cols) { const [x] = pierPoint(deck.row(q.s), c.across, q.skew); expect(lanes.every(([a, b]) => x < a - 0.9 || x > b + 0.9)).toBe(true) }
    for (let s = 0; s <= 100; s += 5) expect(6.2 - p.depth(s) - 0.2).toBeGreaterThanOrEqual(HEADROOM - 1e-6)
  })
  it('leaves the pier out rather than put it in the way', () => {
    const { deck, site } = world([[10, 90]]), p = planBridge(deck, site)
    expect(p.piers.every((q) => q.s <= 10 || q.s >= 90)).toBe(true)
  })
  it('straddles a road that runs along under it', () => {
    const { deck, site } = world([]), along: Site = { ...site, free: (_x, z, r) => Math.abs(z) > 5 + r, below: () => [1, 0] }
    const p = planBridge(deck, along)
    expect(p.piers.length).toBeGreaterThan(0)
    expect(p.piers.every((q) => q.kind === 'straddle')).toBe(true)
  })
})

describe('built', () => {
  for (const type of ['culvert', 'slab', 'beam', 'steel', 'box', 'haunched', 'truss', 'arch', 'cable', 'suspension', 'timber']) it(`${type}: sound, on both sides, and solid`, () => {
    const { deck, site } = world([], 12, 12, {}, { type }, type === 'suspension' || type === 'cable' ? 900 : 120), plan = planBridge(deck, site)
    const b = buildBridge(deck, plan, site, { step: 6, bank: (_e, u) => 12 - Math.max(0, Math.abs(u) - 6) })
    for (const s of Object.values(b)) expect(finite(s)).toBe(true)
    expect(b.stone.tris).toBeGreaterThan(50)
    expect(b.stone.tris + b.steel.tris).toBeLessThan(26000)
    // the solid has a parapet on both sides, and nothing between them that is higher than the road
    const p = b.solid.pos, high = new Set<number>()
    for (let i = 0; i < p.length; i += 3) if (p[i] > 20 && p[i] < 100 && p[i + 1] > 12.3 && plan.piers.every((q) => q.kind !== 'tower')) high.add(Math.sign(p[i + 2]) * (Math.abs(p[i + 2]) > 5 ? 1 : 9))
    if (plan.piers.every((q) => q.kind !== 'tower')) expect([...high].sort()).toEqual([-1, 1])
  })
  it('has no parapet where another road joins', () => {
    const { deck, site } = world([]), row = deck.row
    deck.row = (s) => ({ ...row(s), or: s > 41 && s < 63 })
    const b = buildBridge(deck, planBridge(deck, site), site, { step: 6 }), p = b.solid.pos
    let inGap = 0
    for (let i = 0; i < p.length; i += 9) { const m = (p[i] + p[i + 3] + p[i + 6]) / 3; if (m > 43 && m < 61 && p[i + 2] > 0 && Math.max(p[i + 1], p[i + 4], p[i + 7]) > 7.3) inGap++ }
    expect(inGap).toBe(0)
  })
  it('needs few cuts when it is straight', () => {
    const { deck, site } = world([], 7, 12, {}, { type: 'beam' }, 600)
    expect(cutsOf(deck, planBridge(deck, site), 6).length).toBeLessThan(16)
  })
})

describe('what people say of a bridge', () => {
  const box = (r: number): [number, number][] => [[-r, -r], [r, -r], [r, r], [-r, r]]
  const area = (r: number, adjust: object) => ({ id: `${r}`, name: '', polygon: box(r), adjust })
  it('the bridge itself, then the smallest area, thing by thing', () => {
    const areas = [area(100, { bridge: 'arch', bridge_colour: 'red' }), area(10, { bridge: 'steel' })]
    expect(sayOf('r1@50', 0, 0, areas, [])).toEqual({ type: 'steel', colour: 'red' })
    expect(sayOf('r1@50', 50, 0, areas, [])).toEqual({ type: 'arch', colour: 'red' })
    expect(sayOf('r1@50', 0, 0, areas, [{ id: 'b', kind: 'bridge_type', bridge: 'r1@62', type: 'truss' }])).toEqual({ type: 'truss', colour: 'red' })
    expect(sayOf('r2@50', 500, 0, areas, [{ id: 'b', kind: 'bridge_type', bridge: 'r1@62', type: 'truss' }])).toBe(null)
  })
  it('a road is put up only between the ends of its deck', () => {
    expect([5, 10, 15, 21].map((s) => liftAt([[10, 4], [20, 6]], s))).toEqual([null, 4, 5, null])
  })
})

describe('the editor and the engine', () => {
  it('know the same words', async () => {
    const { BRIDGE_CHOICES } = await import('../src/editor/store/schema')
    const t = await import('../src/world/bridges/bridgetype')
    const words = (k: keyof typeof BRIDGE_CHOICES) => BRIDGE_CHOICES[k].map((o) => o.value)
    expect(words('bridge')).toEqual([...t.BRIDGE_TYPES])
    expect(words('bridge_rail')).toEqual([...t.BRIDGE_RAILS])
    expect(words('bridge_pier')).toEqual([...t.BRIDGE_PIERS])
    expect(words('bridge_colour')).toEqual([...t.BRIDGE_COLOURS])
  })
})

describe('the bridges of a world', () => {
  const trail: BridgeRecord = { id: 'w1', on: 'path', s: [0, 60], width: 3, length: 60, high: 5, at: [30, 0], line: [[0, 0, 5], [30, 0, 5], [60, 0, 5]] }
  const world = () => { const b = createBridges({ road: () => null, earth: () => 0, levels: () => [], lies: () => null, outranks: () => false, bank: () => null, areas: () => [], items: () => [] }, [trail]); b.follow(0, 0); b.buildLoose(trail); return b }
  it('gives back the triangles of one far out of sight, and builds it again on the way back', () => {
    const b = world(), was = b.stats()
    expect(was).toMatchObject({ built: 1, near: 1, asleep: 0 })
    b.follow(9000, 0)
    expect(b.stats()).toMatchObject({ built: 1, seen: 0, asleep: 1, tris: 0 })
    b.follow(40, 0)
    b.follow(40, 0)
    expect(b.stats()).toEqual(was)
    expect(b.solidsNear(30, 0, 50)).toHaveLength(1)
  })
  it('has it solid at once for whoever is put down beside it', () => {
    const b = world()
    b.follow(9000, 0)
    expect(b.solidsNear(30, 0, 50)).toHaveLength(1)
  })
  it('is changed by a word about this one bridge', () => {
    const b = world()
    b.tell({ items: [{ id: 'bt-1', kind: 'bridge_type', bridge: 'w1', type: 'arch' }] })
    expect(b.list()[0].design.type).toBe('arch')
  })
})

describe('two decks side by side', () => {
  it('meet in the middle, with no wall between two that run the same way', () => {
    const a = seam(1, 10, 10, false, true), b = seam(1, 10, 10, false, false)
    expect([a.open, b.open]).toEqual([true, true])
    expect(a.edge + b.edge).toBeGreaterThanOrEqual(1)
  })
  it('share one wall between two ways of traffic, and the higher one builds it where they step', () => {
    expect([seam(1.4, 10, 10, true, true).open, seam(1.4, 10, 10, true, false).open]).toEqual([false, true])
    expect([seam(1.4, 10, 11, false, true).open, seam(1.4, 11, 10, false, false).open]).toEqual([true, false])
  })
  // two roads along x with a metre between their pavings, 8 m up, over one that crosses under them
  const two = (gap: number, oneway: boolean) => {
    const z = [0, 10 + gap]
    const road = (who: number) => ({ id: `r${who}`, len: 60, step: 6, highway: 'motorway', oneway, at: (s: number) => ({ pos: { x: s, y: 8, z: z[who] }, dir: { x: 1, y: 0, z: 0 } }), half: () => 5, off: () => 0, up: () => true, known: [[5, 55]] as [number, number][] })
    const b = createBridges({ road: (w) => (w < 2 ? road(w) : null), earth: () => 0, lies: () => null, outranks: (p, q) => p < q, bank: () => null, areas: () => [], items: () => [],
      levels: (x, y, r, below = Infinity) => z.map((c, who) => ({ who, y: 8, d: Math.max(0, Math.abs(y - c) - 5), half: 5, dx: 1, dz: 0 })).filter((q) => q.d <= r && q.y < below) }, null)
    b.follow(30, 0)
    return b
  }
  const twin = (gap: number, oneway: boolean) => {
    const b = two(gap, oneway)
    b.buildRoad(0)
    b.buildRoad(1)
    // the walls a car can hit, by how far across they stand: what stands higher than half a metre over the road
    const at = new Set<number>()
    for (const q of b.solidsNear(30, 0, 80)) for (let i = 0; i < q.positions.length; i += 3) if (q.positions[i + 2] > 8.5) at.add(Math.round(-q.positions[i + 1]))
    return [...at].sort((p, q) => p - q)
  }
  it('have parapets on their outer edges only', () => {
    expect(twin(1, true).every((v) => v < -4 || v > 15)).toBe(true)
    expect(twin(1, true).length).toBeGreaterThan(1)
    expect(twin(1, false).some((v) => v >= 5 && v <= 6)).toBe(true)
    expect(twin(6, true).some((v) => v >= 5 && v <= 11)).toBe(true)
  })
  it('are built in steps, and stand there all at once', () => {
    const all = two(1, true), b = two(1, true)
    all.buildRoad(0)
    const steps = b.buildRoadSteps(0, 0, 60)
    let n = 0, r = steps.next()
    for (; !r.done; r = steps.next()) { n++; expect(b.list().length).toBe(0) }
    expect(n).toBeGreaterThan(3)
    r.value()
    expect(b.list()).toEqual(all.list())
  })
  it('keep the old one until the new one is ready, where the road has moved', () => {
    const b = two(1, true)
    b.buildRoad(0)
    const old = b.solidsNear(30, 0, 80)[0].key
    const steps = b.buildRoadSteps(0, 0, 60, [20, 30])
    let r = steps.next()
    for (; !r.done; r = steps.next()) expect(b.solidsNear(30, 0, 80)[0].key).toBe(old)
    r.value()
    expect(b.solidsNear(30, 0, 80).map((q) => q.key)).not.toContain(old)
    expect(b.list().length).toBe(1)
  })
})


describe('the walk of a bridge', () => {
  const world = { road: () => ({ id: 'r' }), earth: () => 0, levels: () => [{ who: 1, y: 9, dx: 1, dz: 0 }], lies: () => null, outranks: () => false, bank: () => null, areas: () => [], items: () => [] } as never
  const rec = { id: 'r@0', on: 'road', road: 'r', s: [0, 200], at: [100, 0], length: 200, walk: { right: 2 } }
  it("is the bridge's own, and what else passes there stays on the ground", () => {
    const b = createBridges(world, [{ ...rec, walk_at: [[[0, -7], [60, -7]]] } as unknown as BridgeRecord])
    expect([b.ownWalk(40, -7), b.ownWalk(140, -7), b.ownWalk(40, 6), b.ownWalk(40, -5)]).toEqual([true, false, false, false])
    expect(b.deckAt(40, -5, 1, 0)).toBeNull()
  })
  it('is walked on where the bridge has built it', () => {
    const at = (s: number) => ({ pos: { x: s, y: 9, z: 0 }, dir: { x: 1, y: 0, z: 0 } })
    const w = { ...(world as object), road: () => ({ id: 'r', len: 200, step: 5, highway: null, at, half: () => 9, off: () => 0, up: () => true, known: [] }) } as never
    // the map has the walk seven metres off the middle, the road is drawn nine wide to each side
    const b = createBridges(w, [{ ...rec, walk_at: [[[0, -7], [200, -7]]] } as unknown as BridgeRecord])
    const p = b.onWalk(40, -7)!
    expect(p[0]).toBeCloseTo(40)
    expect(p[1]).toBeCloseTo(-10.3)
    expect(b.onWalk(40, 7)).toBeNull()
  })
  it('goes up to the deck where an older map does not say which one it is', () => {
    const b = createBridges(world, [rec as unknown as BridgeRecord])
    expect(b.deckAt(40, -7, 1, 0)).toBeCloseTo(8.6)
  })
})

describe('a road in the air that is only partly on the map as a bridge', () => {
  // 400 m of road, raised all along; the map says bridge from 100 to 130
  const plan = (earth: (x: number) => number, known: [number, number][]) => createBridges({
    road: () => ({ id: 'r', len: 400, step: 6, highway: 'motorway', oneway: true, at: (s: number) => ({ pos: { x: s, y: 6, z: 0 }, dir: { x: 1, y: 0, z: 0 } }), half: () => 5, off: () => 0, up: (s: number) => s > 20 && s < 380, known }),
    earth, levels: () => [], lies: () => null, outranks: () => false, bank: () => null, areas: () => [], items: () => [] } as never, null).stretchesOf(0).map((q) => [Math.round(q.s0 / 10) * 10, Math.round(q.s1 / 10) * 10])
  it('is a deck as far as the earth is far below', () => {
    expect(plan(() => 0, [[100, 130]])).toEqual([[20, 380]])
    expect(plan(() => 0, [])).toEqual([[20, 380]])
  })
  it('and ends at the abutment where the earth comes up', () => {
    expect(plan(() => 5, [[100, 130]])).toEqual([[60, 170]])
    expect(plan(() => 5, [])).toEqual([])
  })
})
