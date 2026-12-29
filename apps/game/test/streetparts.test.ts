import { describe, expect, it } from 'vitest'
import type { Manifest } from '../src/world/site'
import { streetParts } from '../src/world/streetparts'

const walk = (kind: string, ...coords: number[][]) => ({ kind, width_m: 1.5, coords })
const tile = {
  signals: { masts: [{ x: 510, y: 100, x_id: 'J' }, { x: 900, y: 900 }], signs: [], bars: [{ x: 515, y: 100, x_id: 'J' }] },
  intersections: { list: [{ id: 'J', x: 490, y: 100 }, { id: 'K', x: 800, y: 800 }] },
  parking: [{ ring: [[400, 600], [700, 600], [700, 700], [400, 700]] }],
  sidewalks: [walk('sidewalk', [10, 10], [20, 10], [30, 10]), walk('crossing', [505, 95], [515, 95]), walk('sidewalk', [600, 10], [700, 10])],
  driveways: [walk('d', [1, 1], [2, 2])],
  street: [{ kind: 'tree', x: 20, y: 20 }, { kind: 'lamp', x: 520, y: 700 }],
} as unknown as Manifest

describe('a tile of street furniture in parts', () => {
  const parts = streetParts(tile, [{ x: 508, y: 101, n: 1 }], 0, 0, 1000, 2)
  it('gives everything to one part, once', () => {
    const count = (f: (m: Manifest) => unknown[] | undefined | null) => parts.reduce((s, p) => s + (f(p.m)?.length ?? 0), 0)
    expect([count((m) => m.signals?.masts), count((m) => m.signals?.bars), count((m) => m.parking), count((m) => m.sidewalks), count((m) => m.street), count((m) => m.intersections?.list)]).toEqual([2, 1, 1, 3, 2, 2])
  })
  it('keeps what stands at a junction with it, across the line', () => {
    const [sw, se] = parts
    expect([sw.m.signals?.masts.length, sw.m.signals?.bars?.length, sw.nodes.length]).toEqual([1, 1, 1])
    expect(sw.m.sidewalks?.map((w) => w.kind)).toEqual(['sidewalk', 'crossing'])
    expect(se.m.sidewalks?.length).toBe(1)
  })
  it('puts a lot where its middle is, and every part knows the whole tile', () => {
    expect(parts[3].m.parking?.length).toBe(1)
    for (const p of parts) expect([p.survey.street.length, p.survey.sidewalks.length, p.survey.driveways.length]).toEqual([2, 3, 1])
  })
  it('plants up to the line between two parts, and not up to the edge of the tile', () => {
    expect(parts[0].plant).toEqual([12, 12, 500, 500])
    expect(parts[3].plant).toEqual([500, 500, 988, 988])
    expect(streetParts(tile, [], 0, 0, 1000, 1)[0].plant).toEqual([12, 12, 988, 988])
  })
  it('says where there is nothing to build', () => {
    expect(parts.map((p) => p.empty)).toEqual([false, false, true, false])
  })
})
