import { describe, expect, it } from 'vitest'
import { build, CUT_M, FLOOR_EDGE_M, LEDGE_M, lid, mouthOf, mouthRows, MOUTHS, pieces, type TubeArrays, type TubeRoad, type TubeWorld } from '../src/world/tunnels'
import { UpField } from '../src/world/levels'

/** a road along +x at height y, `z` metres south */
const road = (who: number, z: number, under: [number, number][], y = 0, half = 4, len = 600): TubeRoad =>
  ({ who, id: `r${who}`, len, half: () => half, off: () => 0, under, at: (s) => ({ x: s, y, z, dx: 1, dz: 0 }) })
const world = (roads: TubeRoad[], earth = 9): TubeWorld => ({
  earth: () => earth,
  paved: () => false,
  tubes: (x, z) => roads.filter((r) => Math.abs(z - r.at(0).z) <= r.half(x) + 0.6 && r.under.some(([a, b]) => x >= a && x <= b)).map((r) => ({ who: r.who, y: r.at(x).y })),
})
const faces = (a: TubeArrays) => {
  const out: { at: number[]; n: number[] }[] = []
  for (let i = 0; i < a.pos.length; i += 9) out.push({ at: [0, 1, 2].map((k) => (a.pos[i + k] + a.pos[i + 3 + k] + a.pos[i + 6 + k]) / 3), n: [0, 1, 2].map((k) => Math.round(a.nor[i + k] / 127)) })
  return out
}

describe('a tunnel', () => {
  const r = road(1, 0, [[100, 340]]), w = world([r]), all = pieces([r], w)

  it('is cut into pieces, open at its two ends', () => {
    expect(all.map((p) => p.ends)).toEqual([[true, false], [false, true]])
    expect(all[0].s[1]).toBe(all[1].s[0])
  })

  it('shows its walls and its roof to who is inside, and its headwalls to who comes', () => {
    const f = faces(build(r, all[0], w).shell), wall = LEDGE_M + 4
    const left = f.filter((q) => Math.abs(q.at[2] + wall) < 0.01 && q.at[0] > 101 && q.at[1] < 5), right = f.filter((q) => Math.abs(q.at[2] - wall) < 0.01 && q.at[0] > 101 && q.at[1] < 5)
    expect(left.length && left.every((q) => q.n[2] === 1)).toBe(true)
    expect(right.length && right.every((q) => q.n[2] === -1)).toBe(true)
    const roof = f.filter((q) => q.at[1] > 5 && q.at[1] < 5.3 && q.at[0] > 101)
    expect(roof.length && roof.every((q) => q.n[1] === -1)).toBe(true)
    const face = f.filter((q) => Math.abs(q.at[0] - 100) < 0.01)
    expect(face.length && face.every((q) => q.n[0] === -1)).toBe(true)
    const out = faces(build(r, all[1], w).shell).filter((q) => Math.abs(q.at[0] - 340) < 0.01)
    expect(out.length && out.every((q) => q.n[0] === 1)).toBe(true)
    expect(faces(build(r, all[0], w).lamps).every((q) => q.n[1] === -1)).toBe(true)
  })

  it('leaves its lane free', () => {
    const p = build(r, all[0], w).solid.positions
    for (let i = 0; i < p.length; i += 3) expect(Math.abs(p[i + 1]) < 3.9 && p[i + 2] > 0 && p[i + 2] < 4.3, `${p[i]}, ${p[i + 1]}, ${p[i + 2]}`).toBe(false)
  })

  it('has the earth on top as a lid, never hanging into it', () => {
    const over = lid(r, all[0], (x) => (x < 103 ? 1 : 9), 1).positions
    for (let i = 0; i < over.length; i += 3) expect(over[i + 2]).toBeGreaterThan(5)
    let wide = 0
    for (let i = 0; i < over.length; i += 3) wide = Math.max(wide, Math.abs(over[i + 1]))
    expect(wide).toBeGreaterThanOrEqual(4 + FLOOR_EDGE_M + 2) // the ground has climbed back by there: its edge and two cells
  })

  it('cuts the ground at its mouths, and nowhere else', () => {
    const m = [mouthOf(r, all[0], 0, w), mouthOf(r, all[1], 1, w)]
    expect([m[0].x, m[0].dx, m[1].x, m[1].dx]).toEqual([100, 1, 340, -1])
    const rows = new Float32Array(MOUTHS * 8)
    mouthRows(m, 330, 0, rows)
    expect([rows[0], rows[8], rows[16 + 6]]).toEqual([340, 100, 0])
    expect(CUT_M).toBeLessThan(10)
  })
})

describe('two roads in one tunnel', () => {
  it('have no wall between them, and the one that joins has no mouth in there', () => {
    const a = road(1, 0, [[0, 400]]), b = road(2, 4, [[200, 400]]), w = world([a, b]), all = pieces([a, b], w)
    expect(all.filter((p) => p.who === 2).map((p) => p.ends[0])).not.toContain(true)
    const shell = faces(build(a, all.filter((p) => p.who === 1).at(-1)!, w).shell)
    expect(shell.some((q) => Math.abs(q.at[2] - 4.7) < 0.01 && q.at[0] > 300 && q.at[0] < 395)).toBe(false)
    expect(shell.some((q) => Math.abs(q.at[2] + 4.7) < 0.01 && q.at[0] > 300 && q.at[0] < 395)).toBe(true)
  })
})

it('the field answers past the pavement only as far as it is asked to', () => {
  const f = new UpField(20, 3)
  f.add({ x: 0, z: 0, dx: 1, dz: 0, s: 0, half: 4, off: 0, who: 1 })
  expect(f.over(0, 5.5)).toHaveLength(0)
  expect(f.over(0, 5.5, 1.9)).toHaveLength(1)
})
