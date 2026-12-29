import { describe, expect, it } from 'vitest'
import { computeSky, luminance } from '../src/visuals/atmosphere'

const onGround = (s: ReturnType<typeof computeSky>, el: number) => luminance(s.sun) * Math.sin((el * Math.PI) / 180)

describe('the computed sky', () => {
  it('lights level ground mostly with the sun at midday and mostly with the sky at sunset', () => {
    const noon = computeSky(50, 3)
    const ratio = onGround(noon, 50) / luminance(noon.sky)
    expect(ratio).toBeGreaterThan(4)
    expect(ratio).toBeLessThan(15)
    const dusk = computeSky(1, 3)
    expect(onGround(dusk, 1)).toBeLessThan(luminance(dusk.sky))
  })
  it('is blue overhead by day and red toward a setting sun', () => {
    const noon = computeSky(50, 3)
    expect(noon.zenith[2]).toBeGreaterThan(noon.zenith[0] * 1.8)
    const dusk = computeSky(2, 3)
    expect(dusk.horizonSun[0]).toBeGreaterThan(dusk.horizonSun[2] * 1.8)
    expect(dusk.sun[0]).toBeGreaterThan(dusk.sun[2] * 5)
  })
  it('is finite and never negative, whatever the hour', () => {
    for (const el of [-20, -6, -0.8, 0, 3, 45, 90]) {
      const s = computeSky(el, 3)
      for (const v of s.table) expect(Number.isFinite(v) && v >= 0).toBe(true)
    }
  })
})
