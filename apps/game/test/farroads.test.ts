import { describe, expect, it } from 'vitest'
import { factsOf, type SiteRule } from '../src/world/buildingsites'
import { branchLine, roadRibbon, unfinished, type BranchFacts, type RoadRule } from '../src/world/farroads'
import { CellKeep, KeepOut, REACH_M, stationsOf } from '../src/world/keepout'
import { KERBED, pavedOffset, pavedWidth } from '../src/world/props'
import * as T from '../src/tuning'

const rule: RoadRule = { lane: T.LANE_WIDTH, shoulderOut: T.SHOULDER_OUT, shoulderIn: T.SHOULDER_IN, gutter: T.KERB_GUTTER, centred: T.ROAD_ONEWAY_CENTRE >= 0.5, lift: 0.05 }
const straight = (n: number, step = 10): [number, number, number][] => Array.from({ length: n }, (_, i) => [i * step, 3, 50 + i * 0.1])
const road = (over: Partial<BranchFacts> = {}): BranchFacts => ({ id: 'r', coords: straight(101), highway: 'secondary', lanes: 2, oneway: 'no', ...over })

describe('a far road', () => {
  it('is as wide, and as far off its line, as the finished one', () => {
    for (const [highway, oneway, lanes] of [['secondary', 'no', 4], ['motorway', 'yes', 3], ['residential', 'no', 2], ['motorway_link', undefined, 1]] as const) {
      const l = branchLine(road({ highway, oneway, lanes }), rule)!
      expect(l.half * 2).toBeCloseTo(pavedWidth(lanes, l.twoWay, KERBED.has(highway)))
      expect(l.off).toBeCloseTo(pavedOffset(l.twoWay, KERBED.has(highway)))
    }
  })
  it('is cut between cells with neither gap nor overlap', () => {
    const l = branchLine(road(), rule)!, share = [0, 1, 2].map((c) => roadRibbon([l], [c * 500 - 100, -500, c * 500 + 400, 500], 0))
    const spans = share.flatMap((r) => Array.from({ length: r.span.length / 2 }, (_, q) => [r.span[q * 2], r.span[q * 2 + 1]])).sort((a, b) => a[0] - b[0])
    expect(spans[0][0]).toBe(0)
    expect(spans[spans.length - 1][1]).toBe(1)
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBe(spans[i - 1][1])
  })
  it('faces up, on its own heights', () => {
    const r = roadRibbon([branchLine(road(), rule)!], [-1e4, -1e4, 1e4, 1e4], 0.05), p = (i: number) => [...r.pos.subarray(i * 3, i * 3 + 3)], [a, b, c] = [p(r.idx[0]), p(r.idx[1]), p(r.idx[2])]
    expect((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])).toBeGreaterThan(0)
    expect(a[1]).toBeCloseTo(50.05)
  })
  it('goes where the road is finished, and only there', () => {
    const r = roadRibbon([branchLine(road(), rule)!, branchLine(road({ id: 'other' }), rule)!], [-1e4, -1e4, 1e4, 1e4], 0), out = new Uint32Array(r.idx.length)
    expect(unfinished(r, () => false, out)).toBe(r.idx.length)
    const n = unfinished(r, (id, f0, f1) => id === 'r' && f0 >= 0 && f1 <= 0.5, out)
    expect(n).toBeCloseTo(r.idx.length * 0.75, -2)
    expect(unfinished(r, () => true, out)).toBe(0)
  })
  it('passes over a road with no length or no line', () => {
    expect(branchLine(road({ coords: [[0, 0, 0]] }), rule)).toBeNull()
    expect(roadRibbon([branchLine(road({ coords: [[0, 0, 0], [0, 0, 0]] }), rule)!], [-10, -10, 10, 10], 0).idx).toHaveLength(0)
  })
})

describe('keep-outs by the cell', () => {
  const cell = (x: number, y: number) => { const k = new KeepOut(), st: number[] = [], b = [x * 500 - REACH_M, y * 500 - REACH_M, (x + 1) * 500 + REACH_M, (y + 1) * 500 + REACH_M] as const; stationsOf(straight(101), 5, 0, b, st); k.addRoads(Float32Array.from(st)); return k }
  it('answers across a line between cells, and forgets', () => {
    const k = new CellKeep(500)
    k.roadM = 1
    k.set(0, 0, cell(0, 0))
    k.set(1, 0, cell(1, 0))
    for (const x of [250, 498, 502, 750]) { expect(k.at(x, 3)).toBe(true); expect(k.at(x, 20)).toBe(false) }
    k.forget('1,0')
    expect(k.at(750, 3)).toBe(false)
    expect(k.at(250, 3)).toBe(true)
  })
})

describe('what the far cells know of a building', () => {
  it('reads nothing it was given no rule for', () => {
    const none: SiteRule = { classes: null, slots: [], glazed: [], minH: null }
    const [f] = factsOf([{ ring: [[0, 0], [10, 0], [10, 8], [0, 8]], height_m: 6, area_m2: 80 } as never], none, null)
    expect(f).toMatchObject({ fslot: -1, style: -1, glazed: false, height_m: 6 })
  })
})
