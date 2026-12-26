import { describe, expect, it } from 'vitest'
import { cloudField, DETAIL_M, detailNoise, FIELD_M, ranked, SHAPE_M, shapeNoise } from '../src/weather/noise'
import { condensationHeight, drift, TRIAL_SKIES } from '../src/weather/state'

/** how the step across the seam compares with the steps inside: about the same, if it tiles */
function seam(at: (i: number, j: number) => number, n: number): number {
  let edge = 0, inside = 0
  for (let j = 0; j < n; j++) {
    edge += Math.abs(at(0, j) - at(n - 1, j))
    inside += Math.abs(at(n >> 1, j) - at((n >> 1) - 1, j))
  }
  return edge / inside
}

describe('the clouds’ noise', () => {
  it('covers exactly the share of the sky it is asked for', () => {
    const n = 64, f = cloudField(n)
    for (const cover of [0.125, 0.5, 0.875]) for (const c of [0, 1]) {
      let over = 0
      for (let i = 0; i < n * n; i++) if (f[i * 2 + c] > 1 - cover) over++
      expect(over / (n * n)).toBeCloseTo(cover, 2)
    }
  })
  it('ranks without changing the order', () => {
    expect([...ranked(new Float32Array([5, -1, 2, 9]))]).toEqual([0.625, 0.125, 0.375, 0.875])
  })
  it('tiles, and one wind offset wraps all three', () => {
    const n = 32, s = shapeNoise(n), d = detailNoise(n), f = cloudField(128)
    expect(seam((i, j) => s[(5 * n + j) * n + i], n)).toBeLessThan(2)
    expect(seam((i, j) => d[((5 * n + j) * n + i) * 4], n)).toBeLessThan(2)
    expect(seam((i, j) => f[(j * 128 + i) * 2], 128)).toBeLessThan(2)
    expect(FIELD_M % SHAPE_M).toBe(0)
    expect(SHAPE_M % DETAIL_M).toBe(0)
  })
})

describe('the air', () => {
  it('forms cloud lower the damper it is', () => {
    expect(condensationHeight(27, 18)).toBe(1125)
    expect(condensationHeight(12, 12)).toBe(0)
    expect(condensationHeight(10, 11)).toBe(0)
  })
  it('carries cloud away from where the wind blows from', () => {
    const [x, z] = drift({ ...TRIAL_SKIES[0], windFrom: 270, windSpeed: 7 }) // a west wind: eastward
    expect(x).toBeCloseTo(7)
    expect(z).toBeCloseTo(0)
    expect(drift({ ...TRIAL_SKIES[0], windFrom: 0, windSpeed: 5 })[1]).toBeCloseTo(5) // from the north: south is +z
  })
})
