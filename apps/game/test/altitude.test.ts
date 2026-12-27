import { describe, expect, it } from 'vitest'
import { computeSky, dipAt, luminance, SKY_H, SKY_W } from '../src/visuals/atmosphere'
import { SkyByHeight, starsByDay } from '../src/visuals/altitude'

const ft = 0.0003048
const ground = computeSky(45, 3.6), sky = new SkyByHeight()
const up = (feet: number) => luminance(sky.at(feet * ft, ground, 45, 3.6).zenith)

describe('the sky from high up', () => {
  it('is the ground\'s own near the ground', () => expect(sky.at(0.05, ground, 45, 3.6)).toBe(ground))
  it('darkens all the way up, to nearly nothing over the air', () => {
    const at = [0, 10_000, 30_000, 50_000, 70_000, 106_000].map(up)
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeLessThan(at[i - 1])
    expect(at[4] / at[0]).toBeLessThan(0.15)
    expect(at[5] / at[0]).toBeLessThan(0.04)
  })
  it('climbs without a step', () => {
    let was = up(400)
    for (let f = 1400; f < 120_000; f += 1000) { const now = up(f); expect(now / was).toBeGreaterThan(0.9); expect(now / was).toBeLessThan(1.01); was = now }
  })
  it('keeps the day along the horizon', () => {
    const t = sky.at(32, ground, 45, 3.6).table, row = (j: number) => luminance([0, 1, 2].map((c) => t[(j * SKY_W + SKY_W / 2) * 3 + c]))
    expect(row(1)).toBeGreaterThan(20 * row(SKY_H - 1))
    expect(t.every((v) => Number.isFinite(v) && v >= 0)).toBe(true)
  })
  it('sinks the horizon: about 5.5 degrees at 106,000 ft', () => {
    expect(dipAt(0.05)).toBe(0)
    expect((dipAt(106_000 * ft) * 180) / Math.PI).toBeGreaterThan(5)
    expect((dipAt(106_000 * ft) * 180) / Math.PI).toBeLessThan(6)
  })
  it('shows no stars where airliners fly and all of them by 75,000 ft', () => {
    expect(starsByDay(40_000 * ft)).toBe(0)
    expect(starsByDay(60_000 * ft)).toBeGreaterThan(0.2)
    expect(starsByDay(75_000 * ft)).toBeGreaterThan(0.99)
  })
})
