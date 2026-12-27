// What holds a bridge up: piers at an even gap, none in a road, none on the bank, and down to the ground.
import { describe, expect, it } from 'vitest'
import { pierGap, pierParts, piersOf, type DeckPiece } from '../src/world/bridgework'

const deck = (len: number, high: number, over: (s: number) => boolean = () => false, s0 = 0): DeckPiece[] =>
  Array.from({ length: len / 5 }, (_, k) => ({ cx: s0 + k * 5, cy: high, cz: 0, dx: 1, dz: 0, l: 5, w: 6, s: s0 + k * 5, over: over(s0 + k * 5) }))

describe('the piers of a deck', () => {
  it('stand at an even gap and reach into the ground', () => {
    const p = piersOf(deck(600, 20), () => 0)
    expect(p.length).toBeGreaterThan(9)
    for (const [k, q] of p.entries()) {
      expect(q.foot).toBeLessThan(0)
      expect(q.top).toBeLessThan(20)
      expect(q.top).toBeGreaterThan(17)
      if (k) expect(q.x - p[k - 1].x).toBeLessThan(pierGap(20) + 6)
    }
    expect(p[0].x).toBeGreaterThan(20)
    expect(p.at(-1)!.x).toBeLessThan(590)
  })
  it('leave a road under them free', () => {
    const road = (s: number) => s >= 40 && s <= 80
    const p = piersOf(deck(200, 8, road), () => 0)
    expect(p.length).toBeGreaterThan(1)
    for (const q of p) expect(road(q.x)).toBe(false)
  })
  it('a low deck or a short one stands on its ends', () => {
    expect(piersOf(deck(300, 3), () => 0)).toEqual([])
    expect(piersOf(deck(25, 9), () => 0)).toEqual([])
  })
  it('a pier is columns under a beam, inside its own width, from the bed to the deck', () => {
    for (const w of [2.5, 6, 14]) {
      const pier = piersOf(deck(600, 20).map((q) => ({ ...q, w })), () => 0)[0], parts = pierParts(pier)
      expect(parts.length).toBe(w < 4 ? 2 : w < 10 ? 3 : 6)
      for (const q of parts) expect(Math.abs(q.across) + q.w / 2).toBeLessThanOrEqual(pier.wide / 2 + 1e-9)
      expect(Math.min(...parts.map((q) => q.y - q.h / 2))).toBeCloseTo(pier.foot)
      expect(Math.max(...parts.map((q) => q.y + q.h / 2))).toBeCloseTo(pier.top)
    }
  })
  it('two decks of one road are two', () => {
    const p = piersOf([...deck(100, 10), ...deck(100, 10, undefined, 500)], () => 0)
    expect(p.every((q) => (q.x > 20 && q.x < 95) || (q.x > 520 && q.x < 595))).toBe(true)
  })
})
