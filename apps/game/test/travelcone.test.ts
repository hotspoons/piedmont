import { describe, expect, it } from 'vitest'
import { OPEN_CONE, coneAngleDeg, coneDistance, coneOutside, travelCone, type ConeKnobs } from '../src/lod/travelcone'

/*
 * The velocity cone (lod/travelcone.ts): the footprint the grading pump, the tile pyramid and the
 * near trees rank by. Rich's case is 300 mph+ at ground level: the road ahead must come before a
 * kilometre to either side.
 */
const K: ConeKnobs = { stillDeg: 180, deg: 70, degVmax: 35, speed: 12, tightenSpeed: 130, fade: 4, penalty: 3, leadS: 8 }
const MPH300 = 134.1

describe('travelCone', () => {
  it('is all round at rest and points along the look direction', () => {
    const c = travelCone(0, 0, K, 0, -1)
    expect(c.moving).toBe(false)
    expect(c.halfDeg).toBe(180)
    expect(c.reach).toBe(0)
    expect(c.dirZ).toBeCloseTo(-1)
  })
  it('closes to the first cone at CONE_SPEED and the wedge at the tighten speed', () => {
    expect(travelCone(12, 0, K).halfDeg).toBeCloseTo(70, 5)
    const mid = travelCone(71, 0, K).halfDeg
    expect(mid).toBeLessThan(70)
    expect(mid).toBeGreaterThan(35)
    expect(travelCone(MPH300, 0, K).halfDeg).toBeCloseTo(35, 5)
    expect(travelCone(200, 0, K).halfDeg).toBeCloseTo(35, 5)
  })
  it('takes the axis from the velocity, not the look, once moving', () => {
    const c = travelCone(0, 30, K, 1, 0)
    expect(c.dirX).toBeCloseTo(0)
    expect(c.dirZ).toBeCloseTo(1)
    expect(c.reach).toBeCloseTo(240)
  })
  it('a stationary knob set with a wide fade still morphs, never divides by zero', () => {
    const c = travelCone(5, 0, { ...K, speed: 0.05, fade: 10 })
    expect(Number.isFinite(c.halfDeg)).toBe(true)
  })
})

describe('coneDistance at 300 mph', () => {
  const c = travelCone(MPH300, 0, K)
  it('the cell under the car is first', () => {
    expect(coneDistance(10, 0, 125, c)).toBeLessThanOrEqual(0)
  })
  it('a cell 800 m ahead ranks inside a 100 m build gate, a cell 800 m beside does not', () => {
    const ahead = coneDistance(800, 0, 125, c)
    const beside = coneDistance(0, 800, 125, c)
    const behind = coneDistance(-800, 0, 125, c)
    expect(ahead).toBeLessThan(100)
    expect(beside).toBeGreaterThan(100)
    expect(behind).toBeGreaterThan(beside * 0.99)
  })
  it('among credited cells ahead the nearer still wins', () => {
    expect(coneDistance(300, 0, 125, c)).toBeLessThan(coneDistance(900, 0, 125, c))
  })
  it('a wide tile whose corner is ahead is not treated as beside', () => {
    // centre 400 m to the side but 600 m across: its near edge is well inside the 35° wedge
    expect(coneOutside(300, 400, 600, c)).toBe(0)
    expect(coneAngleDeg(300, 400, 600, c)).toBe(0)
  })
  it('the reach bounds the credit: past it a cell ahead is just far', () => {
    // reach = 134 * 8 = 1073 m; 2500 m ahead is 1427 past the reach
    expect(coneDistance(2500, 0, 125, c)).toBeGreaterThan(1000)
  })
})

describe('coneDistance at rest', () => {
  it('is the plain edge distance everywhere', () => {
    expect(coneDistance(300, 400, 100, OPEN_CONE)).toBeCloseTo(400)
    expect(coneDistance(-300, -400, 100, OPEN_CONE)).toBeCloseTo(400)
  })
  it('a slow roll (below the fade band) is still the open circle', () => {
    const c = travelCone(3, 0, K)
    expect(c.moving).toBe(false)
    expect(coneDistance(0, 500, 0, c)).toBeCloseTo(500)
  })
})

describe('coneOutside', () => {
  it('ramps over 12 degrees past the edge', () => {
    const c = travelCone(60, 0, K)
    const half = c.halfDeg
    const at = (deg: number) => coneOutside(Math.cos((deg * Math.PI) / 180) * 1000, Math.sin((deg * Math.PI) / 180) * 1000, 0, c)
    expect(at(half - 1)).toBe(0)
    expect(at(half + 6)).toBeCloseTo(0.5, 1)
    expect(at(half + 13)).toBe(1)
  })
})
