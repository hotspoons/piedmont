import { describe, expect, it } from 'vitest'
import { boltPath, glow, Lightning, loudness, REST, thunder } from '../src/weather/lightning'
import type { Cell } from '../src/weather/state'

const cell = (x: number, flashes: number): Cell => ({ x, z: 0, radius: 4000, base: 1000, top: 12_000, tower: 1, anvil: 1, rain: 40, flashes })
/** repeatable dice */
const dice = (s = 7) => () => { s = (Math.imul(s, 48271) >>> 0) % 2147483647; return s / 2147483647 }

describe('lightning', () => {
  it('strikes about as often as the storm says, never under a clear sky, and never faster than is safe', () => {
    const count = (cells: Cell[], minutes: number) => { const l = new Lightning(), rnd = dice(), at: number[] = []; for (let i = 0; i < minutes * 3600; i++) if (l.tick(1 / 60, cells, 0, 0, rnd)) at.push(i / 60); return at }
    expect(count([], 5)).toHaveLength(0)
    expect(count([cell(0, 0)], 5)).toHaveLength(0)
    const some = count([cell(9000, 6)], 60)
    expect(some.length / 60).toBeGreaterThan(4.5)
    expect(some.length / 60).toBeLessThan(7)
    const many = count(Array.from({ length: 18 }, () => cell(9000, 60)), 3)
    for (let i = 1; i < many.length; i++) expect(many[i] - many[i - 1]).toBeGreaterThanOrEqual(REST - 0.02)
  })
  it('strikes under its own cell, and never the player', () => {
    const l = new Lightning(), rnd = dice(3)
    let ground = 0
    for (let i = 0; i < 60_000; i++) {
      const s = l.tick(0.1, [cell(0, 60)], 0, 0, rnd)
      if (!s) continue
      expect(Math.hypot(s.x, s.z)).toBeLessThan(4001)
      if (s.ground) { ground++; expect(Math.hypot(s.x, s.z)).toBeGreaterThan(249) }
    }
    expect(ground).toBeGreaterThan(50)
  })
  it('flashes and is gone, and its bolt goes from the cloud to its foot', () => {
    expect(glow(0)).toBe(1)
    expect(glow(1)).toBe(0)
    const p = boltPath(1000, 42)
    expect(p[0].from[1]).toBe(1150)
    expect(p.some((s) => s.to.every((v) => v === 0))).toBe(true)
    expect(p.length).toBeLessThan(200)
    expect(boltPath(1000, 42)).toEqual(p)
  })
  it('cracks near by and rumbles far off', () => {
    const rate = 8000, near = thunder(200, 5, rate), far = thunder(9000, 5, rate)
    const bright = (a: Float32Array) => { let d = 0, e = 0; for (let i = 1; i < a.length; i++) { d += (a[i] - a[i - 1]) ** 2; e += a[i] ** 2 } return d / e }
    expect(bright(near)).toBeGreaterThan(bright(far) * 3)
    expect(Math.max(...near)).toBeLessThanOrEqual(0.901)
    const first = near.slice(0, rate / 4).reduce((q, v) => q + v * v, 0), later = near.slice(rate, rate * 1.25).reduce((q, v) => q + v * v, 0)
    expect(first).toBeGreaterThan(later)
    expect(loudness(300)).toBeGreaterThan(loudness(5000))
    expect(loudness(20_000)).toBe(0)
  })
})
