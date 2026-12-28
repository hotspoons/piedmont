import { describe, expect, it } from 'vitest'
import { fallingAt } from '../src/weather/relations'
import { PRESETS } from '../src/weather/presets'
import type { Cell } from '../src/weather/state'

describe('rain falls out of its cloud', () => {
  const air = PRESETS.rain
  it('all of it under the cloud, none over it', () => {
    expect(fallingAt(air, [], 0, 0, 0)).toBe(1)
    expect(fallingAt(air, [], 0, 0, air.low.base * 0.9)).toBe(1)
    expect(fallingAt(air, [], 0, 0, air.low.top + 10)).toBe(0)
    expect(fallingAt(air, [], 0, 0, 12_100)).toBe(0)
  })
  it('a shower falls from as high as its tower', () => {
    const cell: Cell = { x: 0, z: 0, radius: 4000, base: 1000, top: 11_000, tower: 1, anvil: 0, rain: 30, flashes: 0 }
    const under = { ...PRESETS.clear, rain: 30 }
    expect(fallingAt(under, [cell], 0, 0, 3000)).toBe(1)
    expect(fallingAt(under, [cell], 0, 0, 11_100)).toBe(0)
  })
})
