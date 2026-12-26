// WHERE A TREE STANDS, from the canopy height alone: one lattice cell, one tree, the same one every time.
//
// Two planters use this and must agree to the centimetre, for one takes over from the other in view: the
// careful one on the main thread (world/props.ts), which knows the roads and houses as they are drawn, and
// the far one in a worker (world/farwoods.ts), which knows only the bake's canopy.
//
// Pure: no THREE, no tuning.

/** deterministic in the cell indices and a salt: the same cell always grows the same tree */
export function cellHash(i: number, j: number, salt: number): number {
  let n = (i * 73856093) ^ (j * 19349663) ^ (salt * 83492791)
  n = (n ^ (n >>> 13)) >>> 0
  n = (Math.imul(n, 1274126177) ^ (n >>> 16)) >>> 0
  return n / 4294967296
}

export interface LatticeRule {
  /** metres between candidate trees */
  cellM: number
  /** the canopy height a cell needs */
  minH: number
  /** the share of cells kept, 0 .. 1 */
  density: number
  heightScale: number
}

/** site metres of the tree in cell (i, j), whose middle is (x0, y0) */
export const treeX = (i: number, j: number, x0: number, cellM: number): number => x0 + (cellHash(i, j, 1) - 0.5) * 2 * (cellM * 0.45)
export const treeY = (i: number, j: number, y0: number, cellM: number): number => y0 + (cellHash(i, j, 2) - 0.5) * 2 * (cellM * 0.45)
/** its height, from the canopy's over the middle of the cell */
export const treeH = (i: number, j: number, canopy: number, scale: number): number => canopy * (0.9 + cellHash(i, j, 3) * 0.2) * scale
/** a stable thinning */
export const thinned = (i: number, j: number, density: number): boolean => density < 1 && cellHash(i, j, 9) > density
