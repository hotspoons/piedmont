// world/buildingstyle.ts and the massing it drives: which building is which, whole storeys, sound roofs.
import { describe, expect, it } from 'vitest'
import { STYLE, storeysFor, styleOf } from '../src/world/buildingstyle'
import { buildMassing, offsetRing, type MassInput } from '../src/world/massing'

describe('styleOf', () => {
  it('leaves a house a house', () => {
    for (let i = 0; i < 10; i++) {
      expect(styleOf({ height: 7, area: 180, tags: { building: 'yes' } }, i / 10)).toBe(STYLE.none)
      expect(styleOf({ height: 12, area: 600, tags: { building: 'house' } }, i / 10)).toBe(STYLE.none)
    }
  })
  it('reads what the map says before it guesses', () => {
    expect(styleOf({ height: 15, area: 2000, tags: { building: 'parking' } }, 0.5)).toBe(STYLE.deck)
    expect(styleOf({ height: 8, area: 3000, tags: { building: 'warehouse' } }, 0.5)).toBe(STYLE.shed)
    expect(styleOf({ height: 6, area: 900, tags: { building: 'yes', shop: 'supermarket' } }, 0.5)).toBe(STYLE.retail)
    expect(styleOf({ height: 22, area: 8000, tags: { building: 'yes', name: 'H. Carl Moultrie Courthouse' } }, 0.2)).toBe(STYLE.classical)
  })
  it('gives a downtown every kind of block', () => {
    const seen = new Set<number>()
    for (let i = 0; i < 100; i++) seen.add(styleOf({ height: 38, area: 2500 }, i / 100))
    expect(seen.size).toBe(5)
  })
})

describe('storeysFor', () => {
  it('fits whole storeys under the parapet, whatever the height', () => {
    for (const style of [0, 1, 2, 3, 4, 5, 7]) for (let h = 4; h < 90; h += 0.7) {
      const s = storeysFor(style, h)
      expect(s.ground + s.storey * (s.floors - 1) + s.parapet).toBeCloseTo(Math.max(h, 2 + s.parapet), 5)
      if (s.floors > 1) { expect(s.storey).toBeGreaterThan(2); expect(s.storey).toBeLessThanOrEqual(5.7) }
    }
  })
  it('takes the map\u2019s storey count when it is believable', () => {
    expect(storeysFor(STYLE.ribbon, 45, 12).floors).toBe(12)
    expect(storeysFor(STYLE.ribbon, 45, 3).floors).not.toBe(3)
  })
})

const L: [number, number][] = [[0, 0], [40, 0], [40, 15], [15, 15], [15, 40], [0, 40]]
const one = (over: Partial<MassInput> = {}): MassInput => ({ ring: L, height: 24, area: 975, base: 0, style: STYLE.classical, ...over })

describe('the massing of a styled building', () => {
  it('moves a ring in and out by the distance asked', () => {
    const sq: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]]
    expect(offsetRing(sq, 1)).toEqual([[-1, -1], [11, -1], [11, 11], [-1, 11]])
    expect(offsetRing(sq, -1)).toEqual([[1, 1], [9, 1], [9, 9], [1, 9]])
  })
  it('roofs an L without covering the yard in its elbow', async () => {
    const m = await buildMassing([one({ style: STYLE.ribbon })], null)
    let roof = 0
    for (let t = 0; t < m.idx.length; t += 3) {
      if (m.pal[m.idx[t]] < 100 || m.norm[m.idx[t] * 3 + 1] < 0.9) continue
      const p = [0, 1, 2].map((k) => [m.pos[m.idx[t + k] * 3], -m.pos[m.idx[t + k] * 3 + 2], m.pos[m.idx[t + k] * 3 + 1]])
      if (Math.abs(p[0][2] - p[1][2]) > 0.01 || p[0][2] > 23.5) continue
      roof += Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0])) / 2
    }
    // the L is 975 m\u00b2; its parapet takes 0.34 m off every edge
    expect(roof).toBeGreaterThan(900)
    expect(roof).toBeLessThan(975)
  })
  it('keeps a courtyard open to the sky, with walls round it', async () => {
    const ring: [number, number][] = [[0, 0], [60, 0], [60, 60], [0, 60]]
    const holes: [number, number][][] = [[[20, 20], [40, 20], [40, 40], [20, 40]]]
    const m = await buildMassing([one({ ring, holes, area: 3200, style: STYLE.deck })], null)
    let inward = 0
    for (let t = 0; t < m.idx.length; t += 3) {
      const k = m.idx[t] * 3
      const c = [0, 1, 2].map((e) => (m.pos[k + e] + m.pos[k + 3 + e] + m.pos[k + 6 + e]) / 3)
      const y = -c[2]
      if (m.norm[k + 1] > 0.9) expect(c[0] > 20.4 && c[0] < 39.6 && y > 20.4 && y < 39.6).toBe(false)
      if (Math.abs(c[0] - 20) < 0.01 && y > 20 && y < 40 && m.norm[k] > 0.9) inward++
    }
    expect(inward).toBeGreaterThan(0)
  })
  it('every array has one entry per vertex, every number is a number, and it is the same twice', async () => {
    for (let style = 0; style < 8; style++) {
      const a = await buildMassing([one({ style })], null), b = await buildMassing([one({ style })], null)
      const n = a.pos.length / 3
      expect(a.fs.length).toBe(n * 4)
      expect(a.fw.length).toBe(n * 4)
      expect(a.pos.every(Number.isFinite)).toBe(true)
      expect(a.pos).toEqual(b.pos)
    }
  })
  it('a house carries no style and no parapet', async () => {
    const m = await buildMassing([{ ring: [[0, 0], [12, 0], [12, 8], [0, 8]], height: 7, area: 96, base: 0, rect: { yaw_deg: 0, w: 12, d: 8 } }], null)
    expect(m.gabled).toBe(1)
    // siding on the walls, shingles on the slopes, and none of the eight kinds
    for (let i = 0; i < m.fs.length; i += 4) expect([8, 10]).toContain(m.fs[i])
  })
})
