// Surveyed street trees: each at its own point, once, with the scattered ones kept off it.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/tuning', () => ({ LANE_WIDTH: 3.66, SHOULDER_OUT: 3, SHOULDER_IN: 1, TREE_CELL_M: 6, TREE_PLANT_RADIUS_M: 60, TREE_SPARE_M: 0, TREE_PATCH: 1, TREE_MIN_H: 3, TREE_DENSITY: 1, TREE_HEIGHT_SCALE: 1, TREE_ROAD_CLEAR_M: 4.5, TREE_REPLANT_M: 30 }))

import { BY_ID } from '../src/flora/catalog'
import { treesFromCanopy } from '../src/world/props'
import { CLEAR_M, fillRows, KERB_M, stepBack, StreetTrees, taggedKind, URBAN } from '../src/world/streettrees'

const plant = (s: StreetTrees, canopy: number, refuse: (x: number, y: number) => string | false = () => false) =>
  treesFromCanopy(new Float32Array(4), [2, 2], [-200, -200, 200, 200], 10, () => 5, 5000, 3, () => false, undefined, {
    canopyAt: () => canopy, centre: [0, 0], cellM: 6, radius: 60,
    mapped: { at: (i, j, c, f) => s.at(i, j, c, f), near: (x, y) => s.near(x, y), refuse },
  }).records.filter((r) => Number.isFinite(r.x))

const row = [0, 1.7, 3.1, 9, 20.13].map((x) => ({ kind: 'tree', x, y: 7.21 }))

describe('street trees', () => {
  it('plants every point at its exact place on bare ground, crowded ones too', () => {
    const got = plant(new StreetTrees([...row, { kind: 'bench', x: 30, y: 0 }]), 0)
    expect(got.map((r) => [r.x, -r.z]).sort((a, b) => a[0] - b[0])).toEqual(row.map((p) => [p.x, p.y]))
    for (const r of got) expect(URBAN.some(([id]) => id === r.kind)).toBe(true)
  })
  it('keeps scattered trees off them', () => {
    const got = plant(new StreetTrees(row), 12)
    const set = got.filter((r) => r.kind), loose = got.filter((r) => !r.kind)
    expect(set).toHaveLength(row.length)
    expect(loose.length).toBeGreaterThan(50)
    for (const l of loose) for (const p of row) expect(Math.hypot(l.x - p.x, -l.z - p.y)).toBeGreaterThanOrEqual(CLEAR_M)
  })
  it('drops one that stands in the carriageway', () => {
    expect(plant(new StreetTrees(row), 0, (x) => (x === 9 ? 'road' : false))).toHaveLength(row.length - 1)
  })
  // a street along x, 10 m wide, its kerbs at y = +-5
  const road = (_x: number, z: number) => ({ d: Math.abs(z) - 5, gx: 0, gz: Math.sign(z) || 1 })
  it('steps a tree in our gutter back behind the kerb, and leaves one on an island alone', () => {
    const p = [4.6, 5.4, 7, 0.5].map((y) => ({ kind: 'tree', x: 1, y }))
    expect(stepBack(p, road)).toBe(2)
    expect(p[0].y).toBeGreaterThanOrEqual(5 + KERB_M)
    expect(p[1].y).toBeGreaterThanOrEqual(5 + KERB_M)
    expect([p[2].y, p[3].y, p[0].x]).toEqual([7, 0.5, 1])
  })
  it('fills only the gaps of a survey, clear of lamps', async () => {
    const had = [{ kind: 'tree', x: 20, y: 6.2 }, { kind: 'lamp', x: 80, y: 6.2 }], known = new StreetTrees(had)
    const st = { name: 'F Street', at: (s: number) => ({ pos: { x: s, z: 0 }, dir: { x: 1, z: 0 } }), len: 150, half: 5, off: 0, who: 0 }
    const got = await fillRows(had, [st], { road: (x, z, ex) => (ex === undefined ? road(x, z) : { d: 50 }), near: (x, y, r) => known.near(x, y, r), inside: () => true, open: (_x, z) => z < 0 })
    expect(got.length).toBeGreaterThan(9)
    for (const g of got) {
      expect(g.y).toBeCloseTo(6.25, 5)
      expect(Math.hypot(g.x - 20, g.y - 6.2)).toBeGreaterThanOrEqual(12)
      expect(Math.hypot(g.x - 80, g.y - 6.2)).toBeGreaterThanOrEqual(3)
      for (const o of got) if (o !== g) expect(Math.abs(o.x - g.x)).toBeGreaterThanOrEqual(7)
    }
  })
  it('reads the tags', () => {
    expect(taggedKind({ species: 'Quercus phellos' })).toBe('willow-oak')
    expect(taggedKind({ genus: 'Tilia', species: '' })).toBe('elm')
    expect(taggedKind({ genus: 'Magnolia x soulangeana' })).toBe('holly')
    expect(taggedKind({ genus: 'Gleditsia' })).toBe('honeylocust')
    expect(taggedKind({ leaf_type: 'broadleaved' })).toBeNull()
    expect(taggedKind({ genus: 'Davidia' })).toBeNull()
    const s = new StreetTrees([{ kind: 'tree', x: 1, y: 1, tags: { height: '30 ft' } }])
    expect(s.at(0, 0, 6, () => 0)!.h).toBeCloseTo(9.144)
  })
  it('knows a point once, and every kind it can ask for exists', () => {
    const s = new StreetTrees(row)
    expect(s.add(row)).toBeNull()
    for (const [id] of URBAN) expect(BY_ID.has(id)).toBe(true)
  })
})
