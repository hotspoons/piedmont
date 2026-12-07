// world/streetsection.ts: a branch is urban where buildings front it on both sides or a sidewalk
// runs beside it, for most of its length (PLAN-CITY-SWARM W1).
import { describe, expect, it } from 'vitest'
import { urbanIndex } from '../src/world/streetsection'

/** a 1 km street east along y = 0, a vertex every 10 m like the bake's */
const street = Array.from({ length: 101 }, (_, i) => [i * 10, 0, 0] as [number, number, number])

/** a row of 20 x 15 m buildings along y = ±`off`, from x0 to x1 */
function row(off: number, x0: number, x1: number) {
  const out: { ring: [number, number][] }[] = []
  for (let x = x0; x < x1; x += 25) out.push({ ring: [[x, off], [x + 20, off], [x + 20, off + 15 * Math.sign(off)], [x, off + 15 * Math.sign(off)]] })
  return out
}

describe('urbanIndex', () => {
  it('nothing beside the road: a country road', () => {
    const ix = urbanIndex([], [])
    expect(ix.counts).toEqual({ buildings: 0, walks: 0 })
    expect(ix.branch(street)).toBe(false)
    expect(ix.score(street)).toBe(0)
  })

  it('buildings fronting both sides along the whole length: urban', () => {
    const ix = urbanIndex([...row(12, 0, 1000), ...row(-12, 0, 1000)], [])
    expect(ix.score(street)).toBeGreaterThan(0.9)
    expect(ix.branch(street)).toBe(true)
  })

  it('buildings on one side only do not make a street (a riverside road)', () => {
    const ix = urbanIndex(row(12, 0, 1000), [])
    expect(ix.branch(street)).toBe(false)
  })

  it('a sidewalk beside it makes a street even with no buildings', () => {
    const ix = urbanIndex([], [{ kind: 'sidewalk', coords: [[0, 8, 0], [1000, 8, 0]] }])
    expect(ix.counts.walks).toBeGreaterThan(200) // densified to 4 m
    expect(ix.branch(street)).toBe(true)
  })

  it('a crossing is not a sidewalk, and a far walk does not count', () => {
    expect(urbanIndex([], [{ kind: 'crossing', coords: [[0, 8, 0], [1000, 8, 0]] }]).branch(street)).toBe(false)
    expect(urbanIndex([], [{ kind: 'sidewalk', coords: [[0, 40, 0], [1000, 40, 0]] }]).branch(street)).toBe(false)
  })

  it('frontage on the first third only is under the share', () => {
    const ix = urbanIndex([...row(12, 0, 330), ...row(-12, 0, 330)], [])
    const s = ix.score(street)
    expect(s).toBeGreaterThan(0.25)
    expect(s).toBeLessThan(0.45)
    expect(ix.branch(street)).toBe(false)
    expect(urbanIndex([...row(12, 0, 330), ...row(-12, 0, 330)], [], { share: 0.3 }).branch(street)).toBe(true)
  })

  it('a degenerate branch is never urban', () => {
    const ix = urbanIndex(row(12, 0, 100), [])
    expect(ix.branch([[0, 0, 0]])).toBe(false)
    expect(ix.branch([[0, 0, 0], [0, 0, 0]])).toBe(false)
  })
})
