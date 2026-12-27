// WHERE A BRIDGE STANDS ON THE GROUND: the piers of a deck the bake recorded as a bridge
// (bake/piedmont_bake/bridges.py). The deck, its beams and its parapets are drawn from the road's own stations
// (scene.ts `addBranchBridge`); this says what holds it up, and is pure.

/** one drawn stretch of deck: its middle (world), the way it runs, how long, how wide to each side, and the road's metre there */
export interface DeckPiece { cx: number; cy: number; cz: number; dx: number; dz: number; l: number; w: number; s: number; /** a road or a railway passes under it here */ over: boolean }
export interface Pier { x: number; z: number; dx: number; dz: number; /** along the road, and across it */ thick: number; wide: number; foot: number; top: number }

/** a box of a pier: where its middle is across the road and how high, and its size across, up and along */
export interface PierPart { across: number; y: number; w: number; h: number; d: number }

/** a pier as it is built: columns under a cross-beam, one column under a deck too narrow for two */
export function pierParts(p: Pier): PierPart[] {
  const cap = Math.min(1.7, (p.top - p.foot) * 0.3), n = p.wide < 6 ? 1 : Math.max(2, Math.round(p.wide / 7) + 1), col = Math.min(p.thick * 1.15, p.wide / n)
  const reach = p.wide / 2 - col / 2 - 0.5, out: PierPart[] = [{ across: 0, y: p.top - cap / 2, w: p.wide, h: cap, d: p.thick }]
  for (let k = 0; k < n; k++) out.push({ across: n === 1 ? 0 : -reach + (2 * reach * k) / (n - 1), y: (p.top - cap + p.foot) / 2, w: col, h: p.top - cap - p.foot, d: p.thick * 0.9 })
  return out
}

/** how far under the road the slab ends, m */
export const SOFFIT_M = 1.6
/** a lower deck than this has its ends to stand on, m from soffit to earth */
const LOW = 3
/** into the ground, or the bed of the river, m */
const SUNK = 4

/** how far apart the piers of a deck this high stand: tall ones are dearer, so there are fewer of them */
export const pierGap = (high: number): number => Math.min(60, Math.max(24, 16 + high * 1.6))

/** Piers along the pieces of one deck, in the order they run; none where a road passes, but as near to it as it allows. */
export function piersOf(pieces: readonly DeckPiece[], earth: (x: number, z: number) => number): Pier[] {
  const out: Pier[] = []
  let last = -Infinity, end = NaN
  for (const [k, p] of pieces.entries()) {
    // a new deck: its end is an abutment, and counts as one
    if (!(Math.abs(p.s - end) < 30)) last = p.s
    end = p.s
    const foot = earth(p.cx, p.cz), high = p.cy - SOFFIT_M - foot
    if (high < LOW || p.over || p.s - last < pierGap(high)) continue
    // not in the last few metres either: the bank is there
    const next = pieces[k + 3]
    if (!next || Math.abs(next.s - p.s) > 60) continue
    last = p.s
    out.push({ x: p.cx, z: p.cz, dx: p.dx, dz: p.dz, thick: Math.min(3, 1.1 + high * 0.05), wide: Math.max(2, 2 * p.w - 2.4), foot: foot - SUNK, top: p.cy - SOFFIT_M + 0.05 })
  }
  return out
}
