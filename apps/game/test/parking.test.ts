import { describe, expect, it } from 'vitest'
import { buildParking, parkingCover, refine } from '../src/world/parking'
import { groundKind } from '../src/visuals/roadcover'
import type { Manifest } from '../src/world/site'

const lot = (x: number, kind = 'surface') => ({ kind, area_m2: 3600, z: 0, ring: [[x, 0], [x + 60, 0], [x + 60, 60], [x, 60]] as [number, number][] })
const area = (xz: number[], idx: number[]) => {
  let a = 0
  for (let t = 0; t < idx.length; t += 3) {
    const [i, j, k] = [idx[t] * 2, idx[t + 1] * 2, idx[t + 2] * 2]
    a += ((xz[j] - xz[i]) * (xz[k + 1] - xz[i + 1]) - (xz[k] - xz[i]) * (xz[j + 1] - xz[i + 1])) / 2
  }
  return a
}

describe('refine', () => {
  it('splits every long edge, keeps the winding and the area, and leaves no T-junction', () => {
    const xz = [0, 0, 50, 0, 50, 9, 0, 9]
    const r = refine(xz, [0, 1, 2, 0, 2, 3], 4)
    expect(area(r.xz, r.idx)).toBeCloseTo(450, 6)
    const edges = new Map<string, number>()
    for (let t = 0; t < r.idx.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = r.idx[t + e], b = r.idx[t + ((e + 1) % 3)]
      expect(Math.hypot(r.xz[a * 2] - r.xz[b * 2], r.xz[a * 2 + 1] - r.xz[b * 2 + 1])).toBeLessThanOrEqual(4 + 1e-9)
      const k = a < b ? `${a},${b}` : `${b},${a}`
      edges.set(k, (edges.get(k) ?? 0) + 1)
    }
    // an edge used once must lie on the rim; anywhere else it is a crack
    for (const [k, n] of edges) {
      if (n === 2) continue
      expect(n).toBe(1)
      const [a, b] = k.split(',').map(Number)
      const rim = (i: number, v: number, at: number) => Math.abs(r.xz[i * 2 + v] - at) < 1e-9
      expect([[0, 0], [0, 50], [1, 0], [1, 9]].some(([v, at]) => rim(a, v, at) && rim(b, v, at))).toBe(true)
    }
  })
})

describe('buildParking', () => {
  it('paves a lot its own aisles cover, and not one a carriageway covers', () => {
    const m = { parking: [lot(0)], driveways: [] } as unknown as Manifest
    expect(buildParking(m, () => 0, () => -1, () => 50).counts).toMatchObject({ lots: 1, skippedOnRoad: 0 })
    expect(buildParking(m, () => 0, () => -1, () => -1).counts).toMatchObject({ lots: 0, skippedOnRoad: 1 })
  })
  it('follows the ground inside the lot, not just at its corners', () => {
    const hump = (x: number, z: number) => 3 * Math.exp(-((x - 30) ** 2 + (z + 30) ** 2) / 200)
    const { group } = buildParking({ parking: [lot(0)], driveways: [] } as unknown as Manifest, hump, () => 50)
    const mesh = group.children.find((c) => c.name === 'parking:surface') as unknown as { geometry: { boundingBox: { max: { y: number } }; computeBoundingBox(): void } }
    mesh.geometry.computeBoundingBox()
    expect(mesh.geometry.boundingBox.max.y).toBeGreaterThan(2.8)
  })
})

describe('parkingCover', () => {
  it('hears about lots that stream in later, and ignores a garage', () => {
    const c = parkingCover({ parking: [lot(0), lot(200, 'underground')] })
    expect(c.at(30, -30)).toBe(true)
    expect(c.at(230, -30)).toBe(false)
    expect(c.at(430, -30)).toBe(false)
    c.add([lot(400)])
    expect(c.at(430, -30)).toBe(true)
    expect(c.at(30, -30)).toBe(true)
  })
})

describe('groundKind', () => {
  it('knows the hard surfaces from the verge', () => {
    expect(['road:asphalt_aged', 'road:driveways', 'parking:surface', 'sidewalk:concrete:3', 'far-roads'].map(groundKind)).toEqual([2, 2, 2, 2, 2])
    expect(['strip', 'strip:edge', 'road:markings', 'parking:paint', 'terrain'].map(groundKind)).toEqual([1, 0, 0, 0, 0])
  })
})
