import { describe, expect, it } from 'vitest'
import { balanceUniform, setBalance } from '../src/visuals/filmcurve'

const on = (light: { r: number; g: number; b: number }) => [light.r, light.g, light.b].map((c, i) => c * balanceUniform.value[i])
const luma = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

describe('white balance', () => {
  const winter = { r: 1.2, g: 0.95, b: 0.6 }
  it('makes a grey road grey, whatever the light', () => {
    setBalance(winter, 1)
    const c = on(winter)
    expect(c[0]).toBeCloseTo(c[1], 5)
    expect(c[2]).toBeCloseTo(c[1], 5)
  })
  it('leaves some of it when asked for less, and all of it at none', () => {
    setBalance(winter, 0.5)
    const c = on(winter)
    expect(c[0] / c[2]).toBeGreaterThan(1.1)
    expect(c[0] / c[2]).toBeLessThan(winter.r / winter.b)
    setBalance(winter, 0)
    expect([...balanceUniform.value]).toEqual([1, 1, 1])
  })
  it('does not change how bright a white wall is', () => {
    setBalance(winter, 0.7)
    expect(luma([...balanceUniform.value])).toBeCloseTo(1, 5)
  })
  it('does not blow up in the dark or under one colour of light', () => {
    setBalance({ r: 0, g: 0, b: 0 }, 1)
    setBalance({ r: 1, g: 0, b: 0 }, 1)
    expect([...balanceUniform.value].every(Number.isFinite)).toBe(true)
    setBalance(winter, 0)
  })
})
