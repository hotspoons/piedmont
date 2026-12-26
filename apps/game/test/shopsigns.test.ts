// world/shopsigns.ts: the names go on the street side, over the window, and not on top of each other.
import { describe, expect, it } from 'vitest'
import { STYLE } from '../src/world/buildingstyle'
import { planSigns, signText, type SignBuilding } from '../src/world/shopsigns'

const block: SignBuilding = { ring: [[0, 0], [30, 0], [30, 20], [0, 20]], ground: 5, height: 20, style: STYLE.masonry, tags: { building: 'yes' } }
// one street, along the south side
const street = (x: number): [number, number] => [x, -12]

describe('planSigns', () => {
  it('puts a shop\u2019s board on the wall that faces the street, facing out', () => {
    const [s] = planSigns([block], [{ x: 10, y: 8, kind: 'shop=books', name: 'Second Story' }], street)
    expect(s.text).toBe('Second Story')
    expect(s.y).toBeCloseTo(0, 5)
    expect(s.nx).toBeCloseTo(0, 5)
    expect(s.ny).toBeCloseTo(-1, 5)
    expect(s.z).toBeGreaterThan(7.4)
    expect(s.z).toBeLessThan(9.5)
    expect(s.board).toBe(true)
  })
  it('keeps the boards on one wall clear of each other and on the wall', () => {
    const pois = Array.from({ length: 9 }, (_, i) => ({ x: 14 + i * 0.2, y: 5, kind: 'amenity=cafe', name: `Cafe ${i}` }))
    const all = planSigns([block], pois, street).filter((s) => Math.abs(s.y) < 0.01).sort((a, b) => a.x - b.x)
    expect(all.length).toBeGreaterThan(3)
    all.forEach((s, i) => {
      expect(s.x - s.room / 2).toBeGreaterThanOrEqual(0)
      expect(s.x + s.room / 2).toBeLessThanOrEqual(30)
      if (i) expect(s.x - s.room / 2).toBeGreaterThan(all[i - 1].x + all[i - 1].room / 2)
    })
  })
  it('gives an office block one name, and a house, a garage or a statue none', () => {
    const offices = [{ x: 5, y: 5, kind: 'office=lawyer', name: 'A' + 'bc' }, { x: 9, y: 5, kind: 'office=ngo', name: 'Def' }]
    expect(planSigns([block], offices, street)).toHaveLength(1)
    expect(planSigns([{ ...block, style: STYLE.none }], offices, street)).toHaveLength(0)
    expect(planSigns([{ ...block, style: STYLE.deck }], offices, street)).toHaveLength(0)
    expect(planSigns([block], [{ x: 5, y: 5, kind: 'tourism=artwork', name: 'Statue' }], street)).toHaveLength(0)
  })
  it('names the tenants of a strip mall the map knows, on one band, and makes none up', () => {
    const mall: SignBuilding = { ring: [[0, 0], [80, 0], [80, 20], [0, 20]], ground: 5, height: 6, style: STYLE.retail, tags: { building: 'retail' } }
    const known = [{ x: 30, y: 4, kind: 'shop=books', name: 'Second Story' }, { x: 60, y: 4, kind: 'shop=shoes', name: 'Rack Room' }]
    const all = planSigns([mall], known, (x) => [x, -70])
    expect(all.map((s) => s.text).sort()).toEqual(['Rack Room', 'Second Story'])
    expect(all.every((s) => s.channel && Math.abs(s.y) < 0.01 && !s.awning && !s.blade)).toBe(true)
    const bands = all.filter((s) => s.raceway)
    expect(bands).toHaveLength(1)
    expect(bands[0].x + bands[0].raceway!.along).toBeCloseTo(40, 5)
    expect(planSigns([mall], [], (x) => [x, -70])).toHaveLength(0)
    expect(planSigns([mall], [{ x: 30, y: 4, kind: 'shop=alcohol', name: null }], (x) => [x, -70])).toHaveLength(0)
  })
  it('cuts a name down to what goes over a door', () => {
    expect(signText('Bank of America (ATM lobby)')).toBe('Bank of America')
    expect(signText('x'.repeat(80))).toBeNull()
  })
})
