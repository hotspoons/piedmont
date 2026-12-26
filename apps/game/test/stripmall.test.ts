// world/stripmall.ts: a row of shops has one floor and one roof line, and nothing opens into the ground.
import { describe, expect, it } from 'vitest'
import { STYLE } from '../src/world/buildingstyle'
import { planSigns } from '../src/world/shopsigns'
import { ccw, clipRing, frontFrame, inFrame, frontGround, isStrip, isVillage, planVillage, villageDeck, villageFaces, walkRing, wallGrounds, type P2, type P3 } from '../src/world/stripmall'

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

describe('clipRing', () => {
  it('leaves a ring whole that only touches the line', () => {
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
  const plan = planVillage(ring, front, 6, (x) => hill(x) - 50 > 1.6 ? 51.6 : hill(x), 0.37)!
  const g = (s: number) => Math.min(51.6, hill(s))
  it('has one floor over the highest ground in front of it, and a wall down to the lowest', () => {
    expect(plan.walk).toBeGreaterThan(51.6 + 0.1)
    expect(plan.walk).toBeLessThan(51.6 + 0.2)
    expect(plan.block.u1 - plan.block.u0).toBe(80)
    expect(plan.block.soffit - plan.walk).toBeGreaterThan(2.5)
    expect(plan.block.gables.length).toBeGreaterThanOrEqual(2)
    // whatever stands along the walk's outer edge reaches into the ground there
    const foot = new Map<number, number>()
    villageFaces(plan, ccw(ring), (...t) => { for (const v of t.slice(0, 3) as P3[]) if (Math.abs(v[1] + 1.6) < 1e-6) foot.set(v[0], Math.min(foot.get(v[0]) ?? Infinity, v[2])) })
    expect(foot.size).toBeGreaterThan(3)
    for (const [s, z] of plan.low) expect(foot.get(s)!).toBeLessThan(g(s) - 0.2)
  })
  it('gives up where the hill is more than a low wall can take', () => {
    expect(planVillage(ring, front, 6, (x) => 50 + x * 0.06, 0.37)).toBeNull()
    expect(frontGround(front, (x) => hill(x), [0.6])!.hi).toBeCloseTo(53.2, 6)
    expect(frontGround(front, () => null, [0.6])).toBeNull()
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
    expect(glass).toBe(2 * plan.block.units.length)
    expect(area(villageDeck(plan, ccw(ring)).ring)).toBeCloseTo(80 * (20 - 2.4), 3)
    expect(area(walkRing(plan))).toBeCloseTo(80 * 4, 6)
  })
  it('carries its tenants\u2019 real names on the siding, and nobody else\u2019s', () => {
    const b = plan.block
    const face: P2[] = [inFrame(front, b.u0, 0), inFrame(front, b.u0, -20), inFrame(front, b.u1, -20), inFrame(front, b.u1, 0)]
    const shop = { ring: face, ground: b.soffit - 3, height: 6, style: STYLE.retail, strip: true, fascia: { z: b.eave - 0.6, letter: 0.46 }, key: ring[0] }
    const out = planSigns([shop], [{ x: 8, y: 4, kind: 'shop=books', name: 'Second Story' }], (x) => [x, -60])
    expect(out).toHaveLength(1)
    expect(out[0].z).toBeCloseTo(b.eave - 0.6, 6)
    expect(out[0].y).toBeCloseTo(0, 6)
    expect(planSigns([shop], [], (x) => [x, -60])).toHaveLength(0)
  })
})
