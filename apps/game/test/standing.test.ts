import { describe, expect, it } from 'vitest'
import { standing } from '../src/game/vehicle/rapiercar'

const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false }
describe('a car with nobody at the pedals', () => {
  it('holds itself when it is standing, whatever the wheel is doing', () => {
    expect(standing(idle, 0)).toBe(true)
    expect(standing({ ...idle, steer: 1 }, -0.3)).toBe(true)
  })
  it('lets go for a pedal, and lets a rolling car coast', () => {
    expect(standing({ ...idle, throttle: 0.05 }, 0)).toBe(false)
    expect(standing({ ...idle, brake: 1 }, 0)).toBe(false)
    expect(standing(idle, 3)).toBe(false)
  })
})
