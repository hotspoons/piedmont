// world/stripmall.ts: long low buildings step down their hill, and nothing opens into the ground.
import { describe, expect, it } from 'vitest'
import { STYLE } from '../src/world/buildingstyle'
import { planSigns } from '../src/world/shopsigns'
import { ccw, clipRing, frontFrame, inFrame, isStrip, isVillage, planVillage, sectionRings, stepCuts, villageDecks, villageFaces, walkRing, wallGrounds, type P2, type P3 } from '../src/world/stripmall'

const area = (r: P2[]) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1] }, 0)) / 2
/** 80 m along x, 20 m deep, the street to the south, the ground climbing 4 % to the east */
const ring: P2[] = [[0, 0], [80, 0], [80, 20], [0, 20]]
const hill = (x: number) => 50 + x * 0.04
const front = frontFrame(ring, 0, [40, -60])

describe('the front of a long building', () => {
  it('is the long side that looks at the street, read left to right from there', () => {
    expect([front.L, front.D]).toEqual([80, 20])
    expect(front.n[1]).toBeCloseTo(-1, 9)
    const [x, y] = inFrame(front, 10, 2)
    expect(x).toBeCloseTo(10, 9)
    expect(y).toBeCloseTo(-2, 9)
    const other = frontFrame(ring, 0, [40, 90])
    expect(other.n[1]).toBeCloseTo(1, 9)
    expect(inFrame(other, 0, 0)[0]).toBeCloseTo(80, 9)
  })
})

describe('stepCuts', () => {
  it('leaves level ground in one piece and cuts a slope so that no section falls more than it may', () => {
    expect(stepCuts(80, () => 50, 0.6, 12)).toEqual([0, 80])
    const cuts = stepCuts(80, hill, 0.8, 12)
    expect(cuts).toHaveLength(5)
    for (let i = 1; i < cuts.length; i++) {
      expect(cuts[i] - cuts[i - 1]).toBeGreaterThanOrEqual(12 - 1e-9)
      expect(hill(cuts[i]) - hill(cuts[i - 1])).toBeLessThanOrEqual(0.8 + 1e-6)
    }
  })
  it('puts the step where the ground steps, and never makes a section too short to be one', () => {
    const cuts = stepCuts(80, (s) => (s < 40 ? 50 : 51.5), 1, 12)
    expect(cuts.some((c) => c > 36 && c < 42)).toBe(true)
    const steep = stepCuts(80, (s) => 50 + s * 0.3, 0.6, 12)
    for (let i = 1; i < steep.length; i++) expect(steep[i] - steep[i - 1]).toBeGreaterThanOrEqual(12 - 1e-9)
  })
})

describe('sections', () => {
  it('cover the footprint once, an L as well as a box', () => {
    const ell: P2[] = [[0, 0], [80, 0], [80, 35], [60, 35], [60, 20], [0, 20]]
    for (const r of [ring, ell]) {
      const f = frontFrame(r, 0, [40, -60]), parts = sectionRings(r, f, [0, 25, 52, 80])
      expect(parts).toHaveLength(3)
      expect(parts.reduce((a, p) => a + area(p), 0)).toBeCloseTo(area(r), 4)
    }
  })
  it('come out of a clip that only touches a corner whole', () => {
    expect(area(clipRing(ring, (p) => p[0] - 80))).toBeCloseTo(1600, 6)
    expect(clipRing(ring, (p) => p[0] + 1)).toHaveLength(0)
  })
})

describe('wallGrounds', () => {
  it('is a line along each wall that the ground never rises above', () => {
    const bumpy = (x: number, y: number) => 50 + x * 0.04 + y * 0.02 + 0.3 * Math.sin(x)
    const r = ccw([...ring].reverse()), g = wallGrounds(r, bumpy)
    r.forEach((a, i) => {
      const b = r[(i + 1) % r.length]
      for (let k = 0; k <= 24; k++) {
        const t = k / 24, z = bumpy(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        expect(g[i][0] + (g[i][1] - g[i][0]) * t).toBeGreaterThan(z - 0.12)
      }
    })
  })
  it('asks for nothing where the ground is not known', () => {
    expect(wallGrounds(ring, () => null)[0][0]).toBeLessThan(-1000)
  })
})

describe('the shingled strip', () => {
  const facts = { area: 1600, height: 6, attached: false }
  it('is a long low building behind a lot, not a city row, a house or a store', () => {
    expect(isStrip(ring, front, facts)).toBe(true)
    expect(isStrip(ring, front, { ...facts, attached: true })).toBe(false)
    expect(isStrip(ring, front, { ...facts, height: 14 })).toBe(false)
    expect(isVillage(0.1, { 'roof:shape': 'flat' })).toBe(false)
    expect(isVillage(0.99, { 'roof:shape': 'gabled' })).toBe(true)
    expect(isVillage(0.0, { shop: 'supermarket' })).toBe(false)
    // no tag: what the lidar measured
    expect(isVillage(0.0, {}, 'flat')).toBe(false)
    expect([0.1, 0.99].map((s) => isVillage(s, {}, 'front'))).toEqual([true, true])
    const n = Array.from({ length: 400 }, (_, i) => isVillage((i * 0.6180339) % 1)).filter(Boolean).length
    expect(n).toBeGreaterThan(160)
    expect(n).toBeLessThan(330)
  })
  const plan = planVillage(ring, front, 6, (x) => hill(x), 0.37)!
  it('steps its roof down the hill and keeps every floor above the walk in front of it', () => {
    expect(plan.blocks.length).toBeGreaterThan(1)
    for (let i = 1; i < plan.blocks.length; i++) expect(plan.blocks[i].eave).toBeGreaterThan(plan.blocks[i - 1].eave)
    for (const b of plan.blocks) for (const u of b.units) {
      expect(u.floor).toBeGreaterThan(hill(u.u1))
      expect(b.soffit - u.floor).toBeGreaterThan(2.5)
    }
    for (const [s, z] of plan.walk) expect(z - hill(s)).toBeGreaterThan(0.1)
    expect(plan.blocks.flatMap((b) => b.gables).length).toBeGreaterThanOrEqual(2)
  })
  it('is all real triangles, inside its own ground, with its shops facing the street', () => {
    let n = 0, glass = 0
    villageFaces(plan, ccw(ring), (a, b, c, colour, wall) => {
      n++
      for (const v of [a, b, c]) {
        expect(v.every(Number.isFinite)).toBe(true)
        expect(v[0]).toBeGreaterThan(-1)
        expect(v[0]).toBeLessThan(81)
        expect(v[1]).toBeGreaterThan(-2)
        expect(v[1]).toBeLessThan(21)
      }
      expect(colour).toHaveLength(3)
      if (wall?.st[0] === STYLE.retail) {
        glass++
        const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
        expect(ny).toBeLessThan(0)
        for (const v of [a, b, c] as P3[]) expect(v[1]).toBeCloseTo(2.4, 6)
      }
    })
    expect(n).toBeGreaterThan(200)
    expect(glass).toBe(2 * plan.blocks.reduce((s, b) => s + b.units.length, 0))
    const decks = villageDecks(plan, ccw(ring))
    expect(decks).toHaveLength(plan.blocks.length)
    expect(decks.reduce((s, d) => s + area(d.ring), 0)).toBeCloseTo(80 * (20 - 2.4), 3)
    expect(area(walkRing(plan))).toBeCloseTo(80 * 4, 6)
  })
  it('carries its tenants\u2019 real names on the siding, and nobody else\u2019s', () => {
    const b = plan.blocks[0]
    const face: P2[] = [inFrame(front, b.u0, 0), inFrame(front, b.u0, -20), inFrame(front, b.u1, -20), inFrame(front, b.u1, 0)]
    const shop = { ring: face, ground: b.soffit - 3, height: 6, style: STYLE.retail, strip: true, fascia: { z: b.eave - 0.6, letter: 0.46 }, key: ring[0] }
    const out = planSigns([shop], [{ x: 8, y: 4, kind: 'shop=books', name: 'Second Story' }], (x) => [x, -60])
    expect(out).toHaveLength(1)
    expect(out[0].z).toBeCloseTo(b.eave - 0.6, 6)
    expect(out[0].y).toBeCloseTo(0, 6)
    expect(planSigns([shop], [], (x) => [x, -60])).toHaveLength(0)
  })
})
