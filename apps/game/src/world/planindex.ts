// QUESTIONS ABOUT A PLAN, ASKED A HUNDRED THOUSAND TIMES: is this point inside the outline, which of
// these lines is near it. A car park's layout tries some seventy ways to lay its rows and asks both of
// every corner of every bay; the 24 lots of Crofton's town centre took five seconds of it.
//
// Both answers are EXACT, the same as walking the whole list: the grid only says which of the list can matter.

export type P2 = [number, number]

const CELL = 4
const keyOf = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768)

/** the cells a segment comes within `r` of (some more, never fewer) */
function cellsAlong(ax: number, az: number, bx: number, bz: number, r: number, put: (k: number) => void): void {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL / 2)))
  for (let q = 0; q < n; q++) {
    const x0 = ax + ((bx - ax) * q) / n, z0 = az + ((bz - az) * q) / n, x1 = ax + ((bx - ax) * (q + 1)) / n, z1 = az + ((bz - az) * (q + 1)) / n
    const e = r + 1e-6
    for (let i = Math.floor((Math.min(x0, x1) - e) / CELL); i <= Math.floor((Math.max(x0, x1) + e) / CELL); i++)
      for (let j = Math.floor((Math.min(z0, z1) - e) / CELL); j <= Math.floor((Math.max(z0, z1) + e) / CELL); j++) put(keyOf(i, j))
  }
}

/** `exact`, asked once for each cell no edge of the rings passes through, and every time in the others */
export function insideIndex(rings: P2[][], exact: (x: number, z: number) => boolean): (x: number, z: number) => boolean {
  const edge = new Set<number>(), whole = new Map<number, boolean>()
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) cellsAlong(r[j][0], r[j][1], r[i][0], r[i][1], 0, (k) => edge.add(k))
  return (x, z) => {
    const k = keyOf(Math.floor(x / CELL), Math.floor(z / CELL))
    if (edge.has(k)) return exact(x, z)
    let a = whole.get(k)
    if (a === undefined) whole.set(k, (a = exact(x, z)))
    return a
  }
}

/** the segments that may lie within their own reach `r` of a point */
export function nearIndex<S>(segs: S[], ends: (s: S) => [ax: number, az: number, bx: number, bz: number, r: number]): (x: number, z: number) => readonly S[] {
  const cells = new Map<number, S[]>(), none: S[] = []
  for (const s of segs) {
    cellsAlong(...ends(s), (k) => {
      const at = cells.get(k)
      if (!at) cells.set(k, [s])
      else if (at[at.length - 1] !== s) at.push(s)
    })
  }
  return (x, z) => cells.get(keyOf(Math.floor(x / CELL), Math.floor(z / CELL))) ?? none
}
