// game/traffic/contact.ts: a hit is graded by the Δv it gives THIS car; a shunt holds, then
// recovers where it came to rest (PLAN-CITY-SWARM W12).
import { describe, expect, it } from 'vitest'
import { fromBody, classifyImpact, laneVelocity, nearestOnChain, shuntHoldS, shuntPhase } from '../src/game/traffic/contact'

const K = { shuntMs: 1, wreckMs: 9, holdS: 5 }

describe('classifyImpact', () => {
  it('grades by Δv, so the same impulse means different things to a bus and a hatchback', () => {
    expect(classifyImpact(1200, 1500, K).cls).toBe('nudge') // 0.8 m/s
    expect(classifyImpact(6000, 1500, K)).toEqual({ dv: 4, cls: 'shunt' })
    expect(classifyImpact(6000, 12000, K).cls).toBe('nudge') // a bus barely feels it
    expect(classifyImpact(6000, 600, K).cls).toBe('wreck') // 10 m/s into a tiny car
  })
  it('a 15 mph rear-end on a 1.5 t sedan is a shunt, not a wall and not a launch', () => {
    // Δv of the hit car in a 15 mph (6.7 m/s) rear-end by an equal mass, restitution ~0.2: ~4 m/s
    expect(classifyImpact(4 * 1500, 1500, K).cls).toBe('shunt')
  })
  it('the old 24 m/s knock threshold is far above every wreck', () => {
    expect(classifyImpact(24 * 1500, 1500, K).cls).toBe('wreck')
  })
})

describe('laneVelocity', () => {
  it('site yaw 0 is east (+x); yaw π/2 is north (−z)', () => {
    expect(laneVelocity(0, 10)).toEqual({ vx: 10, vy: 0, vz: -0 })
    const n = laneVelocity(Math.PI / 2, 10)
    expect(n.vx).toBeCloseTo(0)
    expect(n.vz).toBeCloseTo(-10)
  })
})

describe('the shunt', () => {
  it('holds for holdS ± a third, seeded', () => {
    for (const seed of [1, 7, 42, 99999]) {
      const h = shuntHoldS(seed, K)
      expect(h).toBeGreaterThanOrEqual(5 * (1 - 0.34))
      expect(h).toBeLessThanOrEqual(5 * (1 + 0.34))
      expect(shuntHoldS(seed, K)).toBe(h)
    }
    expect(shuntHoldS(1, K)).not.toBe(shuntHoldS(2, K))
  })
  it('recovers only once it has sat its time AND come to rest; gives up when stuck', () => {
    expect(shuntPhase(1, 5, 0)).toBe('hold')
    expect(shuntPhase(6, 5, 3)).toBe('hold') // still sliding
    expect(shuntPhase(6, 5, 0.2)).toBe('recover')
    expect(shuntPhase(25, 5, 3)).toBe('lost')
  })
})

describe('nearestOnChain', () => {
  const chain = [[0, 0], [100, 0], [100, 100]]
  it('projects onto the nearest segment and reports arc length and heading', () => {
    expect(nearestOnChain(chain, 40, 3)).toMatchObject({ s: 40, d2: 9, yaw: 0 })
    const r = nearestOnChain(chain, 97, 60)
    expect(r.s).toBeCloseTo(160)
    expect(r.d2).toBeCloseTo(9)
    expect(r.yaw).toBeCloseTo(Math.PI / 2)
  })
  it('clamps to the ends', () => {
    expect(nearestOnChain(chain, -20, 0).s).toBe(0)
    expect(nearestOnChain(chain, 100, 150).s).toBeCloseTo(200)
    expect(nearestOnChain([[0, 0]], 5, 5).d2).toBe(Infinity)
  })
})

describe('how far a blast is from a car', () => {
  const car = { x: 10, y: 1, z: 5, yaw: Math.PI / 2, halfL: 2.3, halfW: 0.95, height: 1.4 }
  it('is nothing anywhere on its body, bumper or door', () => {
    // turned a quarter, its nose is toward -z
    for (const [x, z] of [[10, 2.7], [10, 7.3], [10.95, 5], [9.05, 5]]) expect(fromBody({ x, y: 1.7, z }, car)).toBeCloseTo(0)
    expect(fromBody({ x: 10, y: 2.4, z: 5 }, car)).toBeCloseTo(0)
    expect(fromBody({ x: 10, y: 1.7, z: -0.3 }, car)).toBeCloseTo(3)
    expect(fromBody({ x: 12.95, y: 1.7, z: 5 }, car)).toBeCloseTo(2)
  })
})
