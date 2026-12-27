// The year of the trees: right on the day it was drawn for, and never a jump.
import { describe, expect, it } from 'vitest'
import { BY_ID, SPECIES } from '../src/flora/catalog'
import { dayOfYear, plantDay, leavesOn, SEASON_DAY, yearShift, litterFresh } from '../src/flora/phenology'

const on = (id: string, day: number, shift?: { autumn: number; spring: number }) => { const s = BY_ID.get(id)!; return leavesOn(id, s.colours, s.evergreen, day, shift) }
/** mean red minus green of the ramp: below zero is a green tree */
const turned = (id: string, day: number) => on(id, day).ramp.reduce((n, h) => n + ((h >> 16) & 255) - ((h >> 8) & 255), 0) / 4

describe('phenology', () => {
  const oct18 = dayOfYear('2026-10-18')
  it('mid October in Maryland: oaks mostly green, maple, dogwood, hickory and tulip poplar turning', () => {
    expect(oct18).toBe(291)
    for (const o of ['white-oak', 'red-oak']) for (const t of ['red-maple', 'dogwood', 'hickory', 'tulip-poplar']) expect(turned(t, oct18)).toBeGreaterThan(turned(o, oct18))
    for (const o of ['white-oak', 'red-oak']) { expect(on(o, oct18).share).toBeGreaterThan(0.97); const [a, b] = on(o, oct18).ramp; for (const h of [a, b]) expect((h >> 8) & 255).toBeGreaterThan((h >> 16) & 255) }
  })
  it('summer is full and green, January is bare, evergreens never change', () => {
    for (const s of SPECIES) {
      const jan = on(s.id, SEASON_DAY.winter), jul = on(s.id, 200)
      expect(jul.share).toBe(1)
      expect(jul.ramp).toEqual(s.colours.leaf)
      if (s.evergreen) expect(jan).toEqual(jul)
      else expect(jan.share).toBeLessThan(0.3)
    }
  })
  it('no day changes a tree by a jump', () => {
    for (const s of SPECIES) for (let d = 2; d <= 366; d++) {
      const a = on(s.id, d - 1), b = on(s.id, d)
      expect(Math.abs(a.share - b.share), `${s.id} ${d}`).toBeLessThan(0.15)
      // the last of the old leaves and the first of the new are other leaves: hardly any of either is on
      if (a.share > 0.03) a.ramp.forEach((h, i) => { for (const k of [16, 8, 0]) expect(Math.abs(((h >> k) & 255) - ((b.ramp[i] >> k) & 255)), `${s.id} ${d}`).toBeLessThan(26) })
    }
  })
  it('a map told to stay in leaf holds 22 October from November to late April; any other follows the date', () => {
    const held = dayOfYear('2026-10-22')
    for (const d of ['2026-11-02', '2026-12-25', '2026-01-01', '2026-03-31', '2026-04-24']) expect(plantDay(d, false), d).toBe(held)
    for (const d of ['2026-04-25', '2026-07-04', '2026-10-18', '2026-11-01']) expect(plantDay(d, false), d).toBe(dayOfYear(d))
    expect(plantDay('2028-02-29', false)).toBe(dayOfYear('2028-10-22'))
    for (const d of ['2026-12-25', '2026-01-20', '2026-06-01']) expect(plantDay(d, true), d).toBe(dayOfYear(d))
  })
  it('Maryland: colour at the turn of November, bare by its end, buds in late April and full a week and a half on', () => {
    const wood = SPECIES.filter((s) => !s.evergreen && s.id !== 'aspen')
    const mean = (d: string) => wood.reduce((n, s) => n + on(s.id, dayOfYear(d)).share, 0) / wood.length
    expect(mean('2026-10-20')).toBeGreaterThan(0.85)
    expect(mean('2026-11-30')).toBeLessThan(0.06)
    expect(mean('2026-12-26')).toBeLessThan(0.05)
    expect(mean('2027-04-10')).toBeLessThan(0.05)
    expect(mean('2027-04-24')).toBeLessThan(0.45)
    expect(mean('2027-05-14')).toBeGreaterThan(0.93)
  })
  it('the north turns first', () => {
    const maine = yearShift(44.3, null)
    expect(maine.autumn).toBeGreaterThan(10)
    expect(on('red-maple', 285, maine).share).toBeLessThan(on('red-maple', 285).share)
  })
})

describe('the leaves on the ground', () => {
  it('are bright in November, brown by the end of January and all summer', () => {
    expect(litterFresh(315)).toBeGreaterThan(0.95)
    expect(litterFresh(15)).toBeLessThan(0.1)
    expect(litterFresh(200)).toBe(0)
    expect(litterFresh(280)).toBeLessThan(0.3)
    // no step over new year
    expect(Math.abs(litterFresh(365) - litterFresh(1))).toBeLessThan(0.05)
  })
})
