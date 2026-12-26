/**
 * A building's footprint as boxes: the collider that matches the walls.
 *
 * The ring is turned onto the building's own long axis and cut into slabs across it at every corner.
 * Inside a slab the walls are straight lines, so the slab is one or more boxes: exact for the
 * square-cornered footprints most buildings have, and for a slanted wall a run of boxes no wider
 * than `STEP_M`. Neighbours with the same sides are joined again, so a plain house is one box.
 *
 * `holes` are courtyards, and stay open.
 *
 * Site metres in, site metres out (x east, y north); `yaw` is the long axis, counter-clockwise from
 * east, and the half-extents are along and across it.
 */
/** the same for one outline however it is wound and wherever it starts: how a building's boxes are found again */
export function footprintKey(ring: readonly (readonly number[])[]): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  return [x0, y0, x1, y1].map((v) => v.toFixed(2)).join()
}

export interface FootprintBox { x: number; y: number; hx: number; hy: number }

const STEP_M = 3
/** what a wall may stand off its box, metres: less than a car can tell, and a bay window is not a box */
const EPS = 0.6

export function footprintBoxes(ring: [number, number][], yaw: number, holes: [number, number][][] = []): FootprintBox[] {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const rings = [ring, ...holes].map((r) => r.map(([x, y]) => [x * c + y * s, -x * s + y * c]))
  const xs = rings.flat().map((q) => q[0]).sort((a, b) => a - b)
  const cuts: number[] = []
  for (const x of xs) if (!cuts.length || x - cuts[cuts.length - 1] > EPS) cuts.push(x)
  // the last cut is the end wall itself, not the first corner near it
  if (cuts.length > 1) cuts[cuts.length - 1] = Math.max(cuts[cuts.length - 1], xs[xs.length - 1])
  /** where the walls cross the line at `x`, bottom to top: in and out by turns, courtyards too */
  const cross = (x: number) => {
    const out: number[] = []
    for (const p of rings) for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length]
      if (a[0] <= x === b[0] <= x) continue
      out.push(a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]))
    }
    return out.sort((a, b) => a - b)
  }
  const boxes: { x0: number; x1: number; y0: number; y1: number }[] = []
  let open: typeof boxes = []
  for (let i = 0; i + 1 < cuts.length; i++) {
    const x0 = cuts[i], x1 = cuts[i + 1]
    // the same height at both ends of the slab: its walls are parallel to the axis
    const e0 = cross(x0 + (x1 - x0) * 0.05), e1 = cross(x1 - (x1 - x0) * 0.05)
    const square = e0.length === e1.length && e0.every((y, k) => Math.abs(y - e1[k]) < 2 * EPS)
    const n = square ? 1 : Math.max(1, Math.ceil((x1 - x0) / STEP_M))
    for (let k = 0; k < n; k++) {
      const a = x0 + ((x1 - x0) * k) / n, b = x0 + ((x1 - x0) * (k + 1)) / n
      const ys = cross((a + b) / 2)
      const next: typeof boxes = []
      for (let q = 0; q + 1 < ys.length; q += 2) {
        if (ys[q + 1] - ys[q] < 0.1) continue
        const same = open.find((o) => Math.abs(o.y0 - ys[q]) < EPS && Math.abs(o.y1 - ys[q + 1]) < EPS)
        if (same) { same.x1 = b; next.push(same) }
        else { const box = { x0: a, x1: b, y0: ys[q], y1: ys[q + 1] }; boxes.push(box); next.push(box) }
      }
      open = next
    }
  }
  return boxes.map((b) => {
    const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2
    return { x: mx * c - my * s, y: mx * s + my * c, hx: (b.x1 - b.x0) / 2, hy: (b.y1 - b.y0) / 2 }
  })
}
