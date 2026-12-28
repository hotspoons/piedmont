import { describe, expect, it } from 'vitest'
import { buildSidewalks } from '../src/world/furniture'
import type { Manifest } from '../src/world/site'

/** A marked crossing on the ground, 40 m long. The street there is its middle 10 m; a viaduct 12 m up covers all of it. */
const m = { sidewalks: [{ kind: 'crossing', width_m: 2, marked: true, source: 'osm', coords: [[0, 0, 0], [40, 0, 0]] }] } as unknown as Manifest
const anyRoad = () => -8
const bars = async (edgeAt?: (x: number, z: number, level: number) => number) => (await buildSidewalks(m, () => 0, anyRoad, undefined, undefined, undefined, { edgeAt })).counts.bars

describe('a crossing under a viaduct', () => {
  it('has its stripes on the street and none on the lawn', async () => {
    const all = await bars()
    const street = await bars((x, _z, level) => (level > 6 ? -8 : Math.abs(x - 20) - 5))
    expect(street).toBeGreaterThan(2)
    expect(street).toBeLessThan(all / 3)
  })
})
