import { describe, expect, it } from 'vitest'
import { laneEnds } from '../src/world/props'
import { NodeRoads, byPrecedence, joinsSpine } from '../src/world/junctionrank'

const road = (id: string, highway: string, length_m: number, ...nodes: number[]) => ({ br: { id, highway, length_m, junctions: nodes.map((node) => ({ node, with: ['Crain Highway'] })) } })

describe('the road that gives way in height at a shared node', () => {
  it('is found by the node, for two ways of one street end to end', () => {
    const roads = [road('r1', 'trunk', 2078, 7), road('r2', 'trunk', 5813, 7)]
    const n = new NodeRoads(); n.add(roads)
    expect(n.above(roads, 0, 7)).toBe(1)
    expect(n.above(roads, 1, 7)).toBe(-1)
    expect(n.above(roads, 0, 8)).toBe(-1)
    expect(n.above(roads, 0, undefined)).toBe(-1)
    expect([n.has(7, 1), n.has(8, 1), n.has(null, 1)]).toEqual([true, false, false])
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

describe('a road that runs on into a narrower one', () => {
  it('narrows to it at the shared end and is its own width away from it', () => {
    const at = laneEnds(3, [null, 2], () => 500)
    expect(at(0)).toBe(3)
    expect(at(400)).toBe(3)
    expect(at(500)).toBe(2)
    expect(at(485)).toBeGreaterThan(2)
    expect(at(485)).toBeLessThan(3)
    expect(laneEnds(2, [3, null], () => 500)(0)).toBe(2)
    // a leg that splits off a wider road starts as wide as it, and is itself again a few car lengths on
    const leg = laneEnds(1, null, () => 40, [2, null])
    expect(leg(0)).toBe(2)
    expect(leg(7)).toBeCloseTo(1.5, 5)
    expect(leg(20)).toBe(1)
    expect(leg(40)).toBe(1)
    expect(laneEnds(3, null, () => 500)(500)).toBe(3)
  })
})

describe('a junction near the spine', () => {
  it('joins it only when it says so', () => {
    const spine = { id: 'spine', ident: 'Capital Beltway' }
    expect(joinsSpine({ with: ['Georgia Avenue'] }, spine)).toBe(false)
    expect(joinsSpine({ with: ['Capital Beltway'] }, spine)).toBe(true)
    expect(joinsSpine({}, spine)).toBe(true) // an old map does not say
  })
})
