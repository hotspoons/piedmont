import { describe, expect, it } from 'vitest'
import { NodeRoads, byPrecedence } from '../src/world/junctionrank'

const road = (id: string, highway: string, length_m: number, ...nodes: number[]) => ({ br: { id, highway, length_m, junctions: nodes.map((node) => ({ node, with: ['Crain Highway'] })) } })

describe('the road that gives way in height at a shared node', () => {
  it('is found by the node, for two ways of one street end to end', () => {
    const roads = [road('r1', 'trunk', 2078, 7), road('r2', 'trunk', 5813, 7)]
    const n = new NodeRoads(); n.add(roads)
    expect(n.above(roads, 0, 7)).toBe(1)
    expect(n.above(roads, 1, 7)).toBe(-1)
    expect(n.above(roads, 0, 8)).toBe(-1)
    expect(n.above(roads, 0, undefined)).toBe(-1)
  })
  it('is the best road there, not the first better one, and is found when it arrives later', () => {
    const roads = [road('a', 'residential', 50, 1), road('b', 'residential', 80, 1)]
    const n = new NodeRoads(); n.add(roads)
    expect(n.above(roads, 0, 1)).toBe(1)
    roads.push(road('c', 'primary_link', 10, 1)); n.add(roads)
    expect(n.above(roads, 0, 1)).toBe(2)
    expect(n.above(roads, 1, 1)).toBe(2)
  })
  it('never leaves two equal roads both waiting', () => {
    const a = road('a', 'service', 5).br, b = road('b', 'service', 5).br
    expect(byPrecedence(a, b)).toBeLessThan(0)
    expect(byPrecedence(b, a)).toBeGreaterThan(0)
  })
})
