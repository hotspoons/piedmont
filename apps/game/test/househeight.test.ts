import { describe, expect, it } from 'vitest'
import { guessedHeight } from '../src/world/househeight'

const at = (x: number, over = {}) => ({ ring: [[x, 40]] as [number, number][], area_m2: 180, height_m: 6, height_src: 'default', tags: { building: 'yes' }, ...over })

describe('guessedHeight', () => {
  it('never touches a height somebody measured', () => {
    expect(guessedHeight(at(10, { height_src: 'osm', height_m: 7.1 }))).toBe(7.1)
    expect(guessedHeight(at(10, { height_src: 'lidar', height_m: 6 }))).toBe(6)
  })
  it('gives a street of houses more than one ridge height, all of them a house', () => {
    const h = Array.from({ length: 400 }, (_, i) => guessedHeight(at(i * 21.3)))
    expect(Math.min(...h)).toBeGreaterThan(4)
    expect(Math.max(...h)).toBeLessThan(9.5)
    expect(new Set(h.map((x) => x.toFixed(1))).size).toBeGreaterThan(15)
    const two = h.filter((x) => x > 7.5).length / h.length
    expect(two).toBeGreaterThan(0.4)
    expect(two).toBeLessThan(0.7)
  })
  it('is the same on every load, and when it is asked twice', () => {
    const b = at(77)
    const h = guessedHeight(b)
    b.height_m = h
    expect(guessedHeight(b)).toBe(h)
  })
  it('leaves a shed a shed and a warehouse alone', () => {
    expect(guessedHeight(at(5, { area_m2: 15 }))).toBeLessThan(3.5)
    expect(guessedHeight(at(5, { area_m2: 2400 }))).toBe(6)
  })
})
