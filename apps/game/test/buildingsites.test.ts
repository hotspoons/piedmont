import { describe, expect, it } from 'vitest'
import { planSites, planSitesSteps, type SiteFacts } from '../src/world/buildingsites'
import { readPack } from '../src/lod/pack'

const house = (x: number, y: number, over: Partial<SiteFacts> = {}): SiteFacts => ({ ring: [[x, y], [x + 10, y], [x + 10, y + 8], [x, y + 8]], height_m: 6, height_src: 'lidar', area_m2: 80, rect: null, fslot: -1, style: -1, ...over })
const slope = (x: number, y: number) => 100 + x * 0.05 + y * 0.02

describe('where a cell of buildings stands', () => {
  it('puts every floor on its own ground, and none lower than it', () => {
    const p = planSites([house(0, 0), house(100, 0), house(0, 200)], slope)
    expect(p.sites).toHaveLength(3)
    for (const s of p.sites) {
      const g = s.ring.map(([x, y]) => slope(x, y))
      expect(s.base).toBeGreaterThanOrEqual(Math.min(...g))
      expect(s.base).toBeLessThanOrEqual(Math.max(...g) + 1.5)
    }
    expect(p.dress.map((d) => d.i)).toEqual([0, 1, 2])
  })
  it('is the same plan in one go and in steps', () => {
    const list = [house(0, 0), house(40, 5, { height_m: 12 }), house(80, 0, { fslot: 0, glazed: true })], g = planSitesSteps(list, slope)
    let r = g.next()
    while (!r.done) r = g.next()
    expect(r.value).toEqual(planSites(list, slope))
  })
  it('does not dress a curtain wall, and passes over a ring that is none', () => {
    const p = planSites([house(0, 0, { fslot: 2, glazed: true }), { ...house(50, 0), ring: [[0, 0], [1, 1]] }], slope)
    expect(p.sites).toHaveLength(1)
    expect(p.dress).toHaveLength(0)
  })
})

describe('a tile pack', () => {
  it('gives back its files', () => {
    const head = new TextEncoder().encode(JSON.stringify({ rev: 1, files: { a: [0, 2], b: [2, 3] } })), buf = new Uint8Array(4 + head.length + 5)
    new DataView(buf.buffer).setUint32(0, head.length, true)
    buf.set(head, 4)
    buf.set([1, 2, 3, 4, 5], 4 + head.length)
    const files = readPack(buf.buffer)
    expect([...files.get('a')!]).toEqual([1, 2])
    expect([...files.get('b')!]).toEqual([3, 4, 5])
  })
})
