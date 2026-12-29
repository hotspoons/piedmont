import { describe, expect, it } from 'vitest'
import { CELL_M, ROUND, StationGrid } from '../src/world/stationgrid'

interface P { x: number; z: number; dx: number; dz: number; half: number; off: number; who: number; band?: number }
let seed = 7
const r = (n: number) => { seed = (seed * 48271) % 2147483647; return (seed / 2147483647) * n - n / 2 }
const station = (): P => { const a = r(6.28); return { x: r(500), z: r(500), dx: Math.cos(a), dz: Math.sin(a), half: 3 + Math.abs(r(12)), off: r(4), who: Math.floor(Math.abs(r(20))), ...(r(1) > 0.3 ? { band: 1.5 } : {}) } }
const key = (p: P) => `${Math.floor(p.x / CELL_M)},${Math.floor(p.z / CELL_M)}`
const add = (g: StationGrid<P>, p: P) => { const had = g.get(key(p)); if (had) had.push(p); else g.set(key(p), [p]) }
const walk = (g: Map<string, P[]>, cx: number, cz: number) => {
  const out: P[][] = []
  for (let a = -ROUND; a <= ROUND; a++) for (let b = -ROUND; b <= ROUND; b++) { const arr = g.get(`${cx + a},${cz + b}`); if (arr) out.push(arr) }
  return out
}
const edge = (p: P, x: number, z: number) => { const ux = x - p.x, uz = z - p.z, along = ux * p.dx + uz * p.dz; return (Math.abs(along) <= (p.band ?? 2.6) ? Math.abs(uz * p.dx - ux * p.dz - p.off) : Math.hypot(ux, uz)) - p.half }

describe('the stations round a cell', () => {
  it('are those a walk of the cells finds, in its order, whatever is added between', () => {
    const g = new StationGrid<P>()
    for (let i = 0; i < 600; i++) { add(g, station()); const x = Math.floor(r(30)), z = Math.floor(r(30)); expect(g.round(x, z).map((c) => c.list)).toEqual(walk(g, x, z)) }
    g.delete([...g.keys()][0])
    expect(g.round(0, 0).map((c) => c.list)).toEqual(walk(g, 0, 0))
    g.clear()
    expect(g.round(0, 0)).toEqual([])
  })
  it('are never nearer than their cell says, before and after more come and the widths change', () => {
    const g = new StationGrid<P>()
    const holds = () => { for (let i = 0; i < 400; i++) { const x = r(500), z = r(500); for (const c of g.round(Math.floor(x / CELL_M), Math.floor(z / CELL_M))) { const least = g.atLeast(c, x, z, 2.6); for (const p of c.list) expect(edge(p, x, z)).toBeGreaterThanOrEqual(least - 1e-9) } } }
    for (let i = 0; i < 300; i++) add(g, station())
    holds()
    for (let i = 0; i < 300; i++) add(g, station())
    holds()
    for (const l of g.values()) for (const p of l) p.half *= 2
    g.touched()
    holds()
  })
})
