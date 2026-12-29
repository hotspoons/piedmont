// world/streetsection.ts: a road is urban where BLOCKS (big or tall buildings, not houses) front
// it on both sides for most of its length (PLAN-CITY-SWARM W1).
import { describe, expect, it } from 'vitest'
import { urbanIndex } from '../src/world/streetsection'

/** a 1 km street east along y = 0, a vertex every 10 m like the bake's */
const street = Array.from({ length: 101 }, (_, i) => [i * 10, 0, 0] as [number, number, number])

/** a row of buildings along y = ±`off`, from x0 to x1: 20 × 25 m blocks (500 m²) or 10 × 12 m houses */
function row(off: number, x0: number, x1: number, kind: 'block' | 'house' = 'block') {
  const out: { ring: [number, number][]; area_m2: number; height_m: number }[] = []
  const w = kind === 'block' ? 20 : 10, d = kind === 'block' ? 25 : 12
  for (let x = x0; x < x1; x += 25) {
    out.push({ ring: [[x, off], [x + w, off], [x + w, off + d * Math.sign(off)], [x, off + d * Math.sign(off)]], area_m2: w * d, height_m: kind === 'block' ? 18 : 7 })
  }
  return out
}

describe('urbanIndex', () => {
  it('nothing beside the road: a country road', () => {
    const ix = urbanIndex([])
    expect(ix.counts).toEqual({ blocks: 0, houses: 0 })
    expect(ix.branch(street)).toBe(false)
    expect(ix.score(street)).toBe(0)
  })

  it('blocks fronting both sides along the whole length: urban', () => {
    const ix = urbanIndex([...row(12, 0, 1000), ...row(-12, 0, 1000)])
    expect(ix.score(street)).toBeGreaterThan(0.9)
    expect(ix.branch(street)).toBe(true)
  })

  it('blocks on one side only do not make a street (a riverside road)', () => {
    expect(urbanIndex(row(12, 0, 1000)).branch(street)).toBe(false)
  })

  it('houses do not make a street: a subdivision keeps its lawns', () => {
    const ix = urbanIndex([...row(12, 0, 1000, 'house'), ...row(-12, 0, 1000, 'house')])
    expect(ix.counts.blocks).toBe(0)
    expect(ix.counts.houses).toBe(80)
    expect(ix.branch(street)).toBe(false)
    expect(ix.urbanAt(50, 0)).toBe(false)
  })

  it('a tall footprint counts as a block even when small', () => {
    const towers = row(12, 0, 1000, 'house').map((h) => ({ ...h, height_m: 30 }))
    const ix = urbanIndex([...towers, ...row(-12, 0, 1000)])
    expect(ix.branch(street)).toBe(true)
  })

  it('frontage on the first third only is under the share', () => {
    const bs = [...row(12, 0, 330), ...row(-12, 0, 330)]
    const s = urbanIndex(bs).score(street)
    expect(s).toBeGreaterThan(0.25)
    expect(s).toBeLessThan(0.45)
    expect(urbanIndex(bs).branch(street)).toBe(false)
    expect(urbanIndex(bs, { share: 0.3 }).branch(street)).toBe(true)
  })

  it('urbanAt is a property of the ground: within reach of a block', () => {
    const ix = urbanIndex(row(12, 0, 100))
    expect(ix.urbanAt(50, 0)).toBe(true) // 12 m from the row
    expect(ix.urbanAt(50, -17)).toBe(true) // 29 m: inside the 30 m reach
    expect(ix.urbanAt(50, -45)).toBe(false)
    expect(ix.urbanAt(300, 0)).toBe(false)
  })

  it('a degenerate road is never urban', () => {
    const ix = urbanIndex(row(12, 0, 100))
    expect(ix.branch([[0, 0, 0]])).toBe(false)
    expect(ix.branch([[0, 0, 0], [0, 0, 0]])).toBe(false)
  })
})

describe('an avenue wider than its frontage test', () => {
  it('is urban where tall buildings stand all about, and a suburb is not', async () => {
    const { urbanIndex } = await import('../src/world/streetsection')
    // two rows of six-storey blocks, 45 m either side of the centreline
    const block = (x: number, y: number, h: number) => ({ ring: [[x, y], [x + 30, y], [x + 30, y + 20], [x, y + 20]], area_m2: 600, height_m: h })
    const rows = (h: number) => [0, 40, 80, 120, 160].flatMap((x) => [block(x, 45, h), block(x, -65, h)])
    const line: [number, number][] = [[0, 0], [190, 0]]
    expect(urbanIndex(rows(22)).branch(line)).toBe(true)
    expect(urbanIndex(rows(8)).branch(line)).toBe(false)
    expect(urbanIndex(rows(22)).downtownAt(90, 0)).toBe(true)
    expect(urbanIndex(rows(8)).downtownAt(90, 0)).toBe(false)
  })
})
