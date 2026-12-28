import { describe, expect, it } from 'vitest'
import { probeLead } from '../src/visuals/carProbe'

describe('the car\'s cube at speed', () => {
  it('has the car as far before it when it is first shown as behind it when it goes', () => {
    for (const [speed, draw, held] of [[80, 0.2, 0.2], [80, 0.2, 0.5], [40, 0.2, 1]]) {
      const lead = probeLead(speed, draw, held)
      expect(lead - speed * draw).toBeCloseTo(speed * (draw + held) - lead)
      expect(lead - speed * draw).toBeLessThan(30) // where the sky would begin to come through
    }
  })
  it('stands at a car that stands, and never far ahead of one that hitches', () => {
    expect(probeLead(1, 0.2, 0.2)).toBe(0)
    expect(probeLead(400, 9, 9)).toBe(60)
  })
})
