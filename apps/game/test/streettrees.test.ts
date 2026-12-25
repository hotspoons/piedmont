// Surveyed street trees: each at its own point, once, with the scattered ones kept off it.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/tuning', () => ({ LANE_WIDTH: 3.66, SHOULDER_OUT: 3, SHOULDER_IN: 1, TREE_CELL_M: 6, TREE_PLANT_RADIUS_M: 60, TREE_SPARE_M: 0, TREE_PATCH: 1, TREE_MIN_H: 3, TREE_DENSITY: 1, TREE_HEIGHT_SCALE: 1, TREE_ROAD_CLEAR_M: 4.5, TREE_REPLANT_M: 30 }))

import { BY_ID } from '../src/flora/catalog'
import { treesFromCanopy } from '../src/world/props'
import { CLEAR_M, StreetTrees, taggedKind, URBAN } from '../src/world/streettrees'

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
