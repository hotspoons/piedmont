import { describe, expect, it } from 'vitest'
import { blendRows, comparePrecedence, gradeRules, MEET_REACH_M, precedenceOf } from '../src/world/roadsurface'

// road 1 is a primary, road 2 a residential street, -2 a driveway
const place = (who: number) => (who === 1 ? 0 : who === 2 ? 1 : 2)
const outranks = (a: number, b: number) => place(a) - place(b)

describe('one surface where roads meet', () => {
  it('keeps the through road level across its own pavement', () => {
    const rows = [{ who: 2, d: -3, y: 11 }, { who: 1, d: -1, y: 10 }]
    expect(blendRows(rows, 11, outranks)).toBeCloseTo(10, 6)
  })
  it('ramps the side road to the edge with no step anywhere along it', () => {
    // walk out along the side road's centreline from inside the through road
    let last = NaN, worst = 0
    for (let d = -3; d <= 8; d += 0.05) {
      const y = blendRows([{ who: 1, d, y: 10 }, { who: 2, d: -3, y: 11 }], d < -3 ? 10 : 11, outranks)
      if (!Number.isNaN(last)) worst = Math.max(worst, Math.abs(y - last))
      last = y
    }
    expect(last).toBeCloseTo(11, 6)
    expect(worst).toBeLessThan(0.05)
  })
  it('does not blend a bridge with the road under it', () => {
    expect(blendRows([{ who: 1, d: -2, y: 16 }, { who: 2, d: -2, y: 10 }], 10, outranks)).toBe(10)
  })
  it('leaves a road alone when nothing is within reach', () => {
    expect(blendRows([{ who: 2, d: 0, y: 11 }, { who: 1, d: MEET_REACH_M + 0.1, y: 10 }], 11, outranks)).toBe(11)
  })
  it('ranks by class, a link under its class, then length', () => {
    const p = (highway: string, length_m = 0) => precedenceOf({ highway, length_m, id: 'a' })
    expect(comparePrecedence(p('primary'), p('residential', 9000))).toBeLessThan(0)
    expect(comparePrecedence(p('primary_link'), p('primary'))).toBeGreaterThan(0)
    expect(comparePrecedence(p('primary_link'), p('secondary'))).toBeLessThan(0)
    expect(comparePrecedence(p('residential', 900), p('residential', 100))).toBeLessThan(0)
  })
  it('draws an old graded bake by the rules in its raster', () => {
    expect(gradeRules({ graded: true })).toMatchObject({ lift: 0.4, blend: false })
    expect(gradeRules({ graded: true, grade_rev: 2, road_lift_m: 0.1 })).toMatchObject({ lift: 0.1, lo: 2, hi: 8, blend: true })
  })
})
