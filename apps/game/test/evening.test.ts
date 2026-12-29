import { describe, expect, it } from 'vitest'
import { sunMoment, sunPosition } from '../src/visuals/sun'

const DC: [number, number] = [38.9, -77.03]
describe('a time told by the sun', () => {
  it('is the same low sun in June and in December', () => {
    for (const day of ['2026-06-21', '2026-12-25', '2026-10-05']) {
      // whatever the hour it is asked at
      const [a, b] = ['T14:00Z', 'T23:30Z'].map((h) => sunMoment('sunset-45m', Date.parse(day + h), ...DC)!)
      expect(Math.abs(a - b)).toBeLessThan(20e3)
      const s = sunPosition(a, ...DC)
      expect(s.elevation).toBeGreaterThan(5)
      expect(s.elevation).toBeLessThan(9)
      expect(sunPosition(a + 60e3, ...DC).elevation).toBeLessThan(s.elevation)
    }
  })
  it('knows DC: the sun set at 16:51 on Christmas Day, to three minutes', () => {
    expect(Math.abs(sunMoment('sunset', Date.parse('2026-12-25T18:00Z'), ...DC)! - Date.parse('2026-12-25T21:51Z'))).toBeLessThan(180e3)
    expect(sunPosition(sunMoment('sunrise+30m', Date.parse('2026-12-25T18:00Z'), ...DC)!, ...DC).elevation).toBeGreaterThan(2)
  })
  it('leaves the clock what is the clock\'s, and the pole its summer', () => {
    expect(sunMoment('17:40', 0, ...DC)).toBeNull()
    expect(sunMoment('sunset', Date.parse('2026-06-21T12:00Z'), 80, 0)).toBeNull()
  })
})
