import { describe, expect, it } from 'vitest'
import { breeze, pushOf, tickBreeze } from '../src/visuals/breeze'
import { PRESETS } from '../src/weather/presets'
import { windAt } from '../src/weather/state'

describe('the wind in the plants', () => {
  it('is what it was on a clear day, more in a gale and little in a calm', () => {
    expect(pushOf(4)).toBeCloseTo(1)
    expect(pushOf(12)).toBeGreaterThan(2)
    expect(pushOf(40)).toBe(2.4)
    expect(pushOf(0)).toBe(0.25)
  })
  it('turns to the weather’s own wind, and not at once', () => {
    const [x, z] = windAt(PRESETS.snow, 10), n = Math.hypot(x, z)
    tickBreeze(PRESETS.snow, 1)
    expect(breeze.x * x + breeze.z * z).toBeLessThan(0.6 * n)
    for (let i = 0; i < 600; i++) tickBreeze(PRESETS.snow, 1)
    expect((breeze.x * x + breeze.z * z) / n).toBeCloseTo(1, 2)
  })
})
