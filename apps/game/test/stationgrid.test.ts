import { describe, expect, it } from 'vitest'
import { ROUND, StationGrid } from '../src/world/stationgrid'

const walk = (g: Map<string, number[]>, cx: number, cz: number) => {
  const out: number[][] = []
  for (let a = -ROUND; a <= ROUND; a++) for (let b = -ROUND; b <= ROUND; b++) { const arr = g.get(`${cx + a},${cz + b}`); if (arr) out.push(arr) }
  return out
}
describe('the stations round a cell', () => {
  it('are those a walk of the cells finds, in its order, whatever is added between', () => {
    const g = new StationGrid<number>()
    let seed = 7
    const r = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n - Math.floor(n / 2) }
    for (let i = 0; i < 600; i++) {
      const k = `${r(30)},${r(30)}`, had = g.get(k)
      if (had) had.push(i); else g.set(k, [i])
      const x = r(34), z = r(34)
      expect(g.round(x, z)).toEqual(walk(g, x, z))
    }
    g.delete([...g.keys()][0])
    expect(g.round(0, 0)).toEqual(walk(g, 0, 0))
    g.clear()
    expect(g.round(0, 0)).toEqual([])
  })
  it('keeps cells either side of nought apart', () => {
    const g = new StationGrid<number>([['-1,5', [1]], ['200,5', [2]]])
    expect(g.round(-1, 5)).toEqual([[1]])
    expect(g.round(200, 5)).toEqual([[2]])
    expect(g.round(200, -5)).toEqual([])
  })
})
