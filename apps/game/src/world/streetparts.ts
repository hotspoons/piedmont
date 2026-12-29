// A SQUARE KILOMETRE OF STREET FURNITURE, CUT IN PIECES.
//
// The lots, walks, signs and trees of a tile were built as one unit. After a jump into a town that was 13 s
// of work before anything else had its turn, most of it for things half a kilometre off (probes/jump.mjs).
// A tile is now built in quarters, the nearest first.
//
// What belongs together stays together: a mast, its stop bar and the painted crossing go with their junction,
// whichever side of the line they stand on. What a quarter must know of its neighbours is in the plot they share.
//
// Pure: no THREE, no tuning import.
import type { Manifest } from './site'

type XY = { x: number; y: number }
type Way = { coords: readonly (readonly number[])[] }

/** what the quarters of a tile share */
export interface Survey {
  /** every tree, lamp and hydrant of the tile, and the trees that were added */
  street: NonNullable<Manifest['street']>
  sidewalks: NonNullable<Manifest['sidewalks']>
  driveways: NonNullable<Manifest['driveways']>
  /** the ends of the walks built so far: two that meet at a corner are joined, whoever came first (furniture.ts) */
  walkEnds: unknown[]
}
export interface StreetPart<N> {
  m: Manifest
  nodes: N[]
  /** x0, y0, x1, y1: where this part may add a tree, clear of the tile's edge, past which nobody knows what stands */
  plant: [number, number, number, number]
  survey: Survey
  empty: boolean
}

/** a thing this near a junction is that junction's, m */
const AT_JUNCTION_M = 60
/** no tree is added this near the edge of the tile, m */
const EDGE_M = 12

/** `n` by `n` parts of the tile at x0, y0, row by row from the south-west */
export function streetParts<N extends XY>(m: Manifest, nodes: readonly N[], x0: number, y0: number, size: number, n: number): StreetPart<N>[] {
  const step = size / n, list = m.intersections?.list ?? []
  const cell = (v: number) => Math.min(n - 1, Math.max(0, Math.floor(v / step)))
  const part = (x: number, y: number) => cell(y - y0) * n + cell(x - x0)
  const byId = new Map(list.map((X) => [X.id as unknown, X]))
  const atJunction = (x: number, y: number, id?: unknown): number => {
    let at: XY | undefined = id == null ? undefined : byId.get(id)
    if (!at) { let best = AT_JUNCTION_M; for (const X of list) { const d = Math.hypot(X.x - x, X.y - y); if (d < best) { best = d; at = X } } }
    return at ? part(at.x, at.y) : part(x, y)
  }
  const survey: Survey = { street: [...(m.street ?? [])], sidewalks: m.sidewalks ?? [], driveways: m.driveways ?? [], walkEnds: [] }
  /** a list shared out: `where` says which part each goes to */
  const share = <V>(all: readonly V[] | null | undefined, where: (v: V) => number): V[][] => {
    const out: V[][] = Array.from({ length: n * n }, () => [])
    for (const v of all ?? []) out[where(v)].push(v)
    return out
  }
  const middle = (w: Way): readonly number[] => w.coords[w.coords.length >> 1]
  const ofWay = (w: Way) => { const p = middle(w); return part(p[0], p[1]) }
  const ofSign = (p: XY & { x_id?: unknown }) => atJunction(p.x, p.y, p.x_id)
  const masts = share(m.signals?.masts, ofSign), signs = share(m.signals?.signs, ofSign), bars = share(m.signals?.bars, ofSign)
  const parking = share(m.parking, ({ ring }) => { const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]); return ring.length ? part((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2) : 0 })
  const walks = share(m.sidewalks, (w) => { if (w.kind !== 'crossing') return ofWay(w); const p = middle(w); return atJunction(p[0], p[1]) })
  const barriers = share(m.barriers, ofWay), trails = share(m.trails, ofWay), rail = share(m.rail, ofWay)
  const crossings = share(list, (X) => part(X.x, X.y)), street = share(m.street, (p) => part(p.x, p.y)), marks = share(nodes, (p) => atJunction(p.x, p.y))
  const inset = (k: number, edge: number) => (k === edge ? EDGE_M : 0)
  return Array.from({ length: n * n }, (_, k) => {
    const i = k % n, j = Math.floor(k / n)
    const all = [masts, signs, bars, parking, walks, barriers, trails, rail, crossings, street, marks]
    return {
      m: {
        ...m,
        signals: m.signals ? { ...m.signals, masts: masts[k], signs: signs[k], bars: bars[k] } : m.signals,
        parking: parking[k], sidewalks: walks[k], barriers: barriers[k], trails: trails[k], rail: rail[k], street: street[k],
        intersections: m.intersections ? { ...m.intersections, list: crossings[k] } : m.intersections,
        power: null,
      },
      nodes: marks[k],
      plant: [x0 + i * step + inset(i, 0), y0 + j * step + inset(j, 0), x0 + (i + 1) * step - inset(i, n - 1), y0 + (j + 1) * step - inset(j, n - 1)],
      survey,
      empty: all.every((a) => !a[k].length),
    }
  })
}
