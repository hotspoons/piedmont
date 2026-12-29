import { describe, expect, it } from 'vitest'
import { grassShift, greenOn, HOME, leafDays, localDay, placeYear, type GreennessDoc } from '../src/flora/greenness'
import { LOOK, moveLook, siteLook } from '../src/visuals/season'
import { yearShift } from '../src/flora/phenology'

const days = Array.from({ length: 23 }, (_, k) => 1 + 16 * k)
// as `piedmont_bake greenness` measured the hills by Livermore, California (37.68 N 121.55 W)
const HILLS: GreennessDoc = { v: 1, days,
  grass: [55, 60, 63, 61, 58, 55, 49, 40, 30, 24, 22, 21, 20, 20, 20, 21, 22, 22, 22, 22, 25, 34, 47].map((v) => v / 100),
  trees: [46, 46, 46, 50, 57, 65, 70, 70, 68, 64, 61, 58, 56, 55, 53, 53, 53, 54, 55, 56, 56, 53, 49].map((v) => v / 100) }
const roll = (c: number[], n: number) => c.map((_, i) => c[(i + n) % 23])

describe('the year of a place', () => {
  it('home is where nothing moves', () => {
    const doc: GreennessDoc = { v: 1, days, ...HOME }
    expect(placeYear(doc, 39)).toEqual({ turn: 0, autumn: 0, spring: 0 })
    for (let d = 1; d <= 365; d += 7) expect(grassShift(doc, 0, d)).toBe(0)
    expect(siteLook('winter', null, 0)).toBe(LOOK.winter)
  })
  it('home leafs out in the last days of April and drops in November', () => {
    const { out, off } = leafDays(HOME.trees)
    expect(out).toBeGreaterThan(100); expect(out).toBeLessThan(122)
    expect(off).toBeGreaterThan(300); expect(off).toBeLessThan(330)
  })
  it('California is straw in July and green in February', () => {
    expect(grassShift(HILLS, 0, 200)).toBeGreaterThan(0.9)
    expect(grassShift(HILLS, 0, 45)).toBeLessThan(-0.6)
    const july = moveLook(LOOK.summer, grassShift(HILLS, 0, 200)!).grass.tip, feb = moveLook(LOOK.winter, grassShift(HILLS, 0, 45)!).grass
    expect(july.r).toBeGreaterThan(july.g)
    expect(feb.tip.g).toBeGreaterThan(feb.tip.r)
    expect(feb.fade).toBeLessThan(0.25)
  })
  it('grass drying under the oaks in June is not taken for their autumn', () => {
    const y = placeYear(HILLS, 37.7)
    expect(y.autumn).toBeNull()
    expect(y.spring).toBeLessThan(-10) // but they do leaf out weeks before Maryland's
    const s = yearShift(37.7, 25, y)
    expect(s.spring).toBe(y.spring); expect(s.autumn).toBe(yearShift(37.7, 25).autumn)
  })
  it('below the equator it is the same year, half a year on', () => {
    const south: GreennessDoc = { v: 1, days, grass: roll(HOME.grass, 11), trees: roll(HOME.trees, 11) }
    const y = placeYear(south, -34)
    expect(y.turn).toBe(182)
    expect(Math.abs(y.autumn!)).toBeLessThan(12); expect(Math.abs(y.spring!)).toBeLessThan(12)
    expect(localDay(10, 182)).toBe(192) // January there is July here
    expect(localDay(200, 182)).toBe(17)
    expect(Math.abs(grassShift(south, 182, 200)!)).toBeLessThan(0.15)
  })
  it('the curve is a ring with no step in it', () => {
    for (let d = 1; d <= 365; d++) expect(Math.abs(greenOn(HOME.trees, d) - greenOn(HOME.trees, d + 1))).toBeLessThan(0.02)
  })
})
