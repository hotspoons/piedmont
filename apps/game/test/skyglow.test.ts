import { describe, expect, it } from 'vitest'
import { hazeAt, skyView } from '../src/visuals/skyglow'

const AOD = [0.12, 0.17, 0.25, 0.33, 0.4, 0.41, 0.44, 0.42, 0.28, 0.19, 0.15, 0.12]
const JAN = Date.UTC(2026, 0, 15), JUL = Date.UTC(2026, 6, 15)

describe('what city light and haze leave of the night sky', () => {
  it('leaves a dark place alone, and a map that was never measured', () => {
    for (const v of [skyView(null, JAN), skyView({ v: 1, alr: 0, aod: Array(12).fill(0.05) }, JUL)]) {
      expect(v.milkyWay).toBeCloseTo(1); expect(v.stars).toBeCloseTo(1); expect(v.limit).toBeGreaterThan(6.5)
    }
  })
  it('takes the Milky Way out of a suburb and leaves its bright stars', () => {
    const v = skyView({ v: 1, alr: 7, aod: AOD }, JAN)
    expect(v.milkyWay).toBeLessThan(0.01)
    expect(v.limit).toBeGreaterThan(4.5); expect(v.limit).toBeLessThan(5.6)
  })
  it('shows the mountains a fainter Milky Way than Utah', () => {
    const v = skyView({ v: 1, alr: 0.31, aod: AOD }, JAN)
    expect(v.milkyWay).toBeGreaterThan(0.4); expect(v.milkyWay).toBeLessThan(0.8)
  })
  it('sees less through July than through January', () => {
    const doc = { v: 1, alr: 0.31, aod: AOD }
    expect(skyView(doc, JUL).limit).toBeLessThan(skyView(doc, JAN).limit - 0.2)
    expect(skyView(doc, JUL).milkyWay).toBeLessThan(skyView(doc, JAN).milkyWay)
    expect(hazeAt(AOD, Date.UTC(2026, 11, 31))).toBeCloseTo(0.12)
  })
  it('gets worse with every step of the Bortle scale, whatever the map says', () => {
    const at = Array.from({ length: 9 }, (_, i) => skyView({ v: 1, alr: 7, aod: AOD }, JAN, i + 1))
    for (let i = 1; i < 9; i++) { expect(at[i].limit).toBeLessThan(at[i - 1].limit); expect(at[i].milkyWay).toBeLessThanOrEqual(at[i - 1].milkyWay) }
  })
  it('has a strength for the stars and one for the Milky Way', () => {
    const v = skyView({ v: 1, alr: 7, aod: AOD }, JAN, 0, 0, 0)
    expect(v.milkyWay).toBe(1); expect(v.stars).toBe(1); expect(v.limit).toBeGreaterThan(6.5)
  })
})
