import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { cloudField, DETAIL_M, detailNoise, FIELD_M, ranked, SHAPE_M, shapeNoise } from '../src/weather/noise'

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
    const n = 64, { field: f, levels } = cloudField(n)
    for (const cover of [0.125, 0.5, 0.875]) {
      let sheets = 0, heaps = 0
      for (let i = 0; i < n * n; i++) {
        if (f[i * 4 + 1] > 1 - cover) sheets++
        if (f[i * 4] > levels[cover * 64]) heaps++
      }
      expect(sheets / (n * n)).toBeCloseTo(cover, 2)
      expect(heaps / (n * n)).toBeCloseTo(cover, 2)
    }
  })
  it('has height only where a heap stands', () => {
    const { field } = cloudField(128)
    let top = 0
    for (let i = 0; i < field.length; i += 4) { top = Math.max(top, field[i + 2]); if (field[i] <= -400) expect(field[i + 2]).toBe(0) }
    expect(top).toBeGreaterThan(900)
  })
  it('ranks without changing the order', () => {
    expect([...ranked(new Float32Array([5, -1, 2, 9]))]).toEqual([0.625, 0.125, 0.375, 0.875])
  })
  it('tiles, and one wind offset wraps all three', () => {
    const n = 32, s = shapeNoise(n), d = detailNoise(n), f = cloudField(128).field
    expect(seam((i, j) => s[((5 * n + j) * n + i) * 2], n)).toBeLessThan(2)
    expect(seam((i, j) => d[((5 * n + j) * n + i) * 4], n)).toBeLessThan(2)
    expect(seam((i, j) => f[(j * 128 + i) * 4], 128)).toBeLessThan(2)
    expect(FIELD_M % SHAPE_M).toBe(0)
    expect(SHAPE_M % DETAIL_M).toBe(0)
  })
})

describe('the shape noise', () => {
  it('is the same bytes, however it is worked out', () => {
    expect(createHash('sha256').update(shapeNoise(32)).digest('hex')).toBe('ed2bd25c75b9e65e438f98dfd3baeb121a035759714f93069de25902f12c23f4')
  })
})
