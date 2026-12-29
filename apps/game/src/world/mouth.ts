// Where a driveway meets a kerbed street.
//
// The kerb and its gutter run on across a driveway: the kerb only goes down to a lip (kerbs.ts) and comes
// up again over KERB_TAPER on either side. What the driveway is laid in begins BEHIND that lip, on the
// kerb's own line however the drive comes at it, and has a wing each side filling the slope beside it.
import { KERB_LIP, KERB_TAPER } from './kerbs'

/** the drive's concrete starts here, metres past the pavement's edge: under the kerb's top, which hides the joint */
export const MOUTH_AT = 0.1
/** it has come down from the lip to its own height by here */
const LEVEL_AT = 1.4

/** how wide the wing beside the mouth is, `d` metres out from the pavement's edge, on an apron `deep` metres deep */
export function wingAt(d: number, deep: number): number {
  return KERB_TAPER * Math.max(0, Math.min(1.25, 1 - (d - MOUTH_AT) / Math.max(1, deep - MOUTH_AT)))
}

/** height over the pavement's edge, `d` metres out and `past` metres beyond the side of the mouth; `own` is the drive's further in */
export function mouthRise(d: number, past: number, full: number, own: number): number {
  const lip = Math.min(KERB_LIP, full)
  const front = lip + (full - lip) * Math.max(0, Math.min(1, past / KERB_TAPER)) - 0.004
  return own + (front - own) * Math.max(0, Math.min(1, 1 - (d - MOUTH_AT) / (LEVEL_AT - MOUTH_AT)))
}

/**
 * Keep the part of a mesh where `d` is `min` or more, cutting the triangles that cross it. `cols` are the vertex
 * arrays with their widths; vertices made by a cut go on their ends, and `d` grows with them.
 */
export function clipBy(idx: readonly number[], d: number[], min: number, cols: { a: number[]; n: number }[]): number[] {
  const out: number[] = [], made = new Map<string, number>()
  const cut = (i: number, j: number): number => {
    const k = i < j ? `${i},${j}` : `${j},${i}`, had = made.get(k)
    if (had !== undefined) return had
    const f = (min - d[i]) / (d[j] - d[i]), at = d.length
    for (const { a, n } of cols) for (let c = 0; c < n; c++) a.push(a[i * n + c] + (a[j * n + c] - a[i * n + c]) * f)
    d.push(min)
    made.set(k, at)
    return at
  }
  for (let t = 0; t < idx.length; t += 3) {
    const v = [idx[t], idx[t + 1], idx[t + 2]], poly: number[] = []
    for (let e = 0; e < 3; e++) {
      const i = v[e], j = v[(e + 1) % 3], a = d[i] >= min, b = d[j] >= min
      if (a) poly.push(i)
      if (a !== b) poly.push(cut(i, j))
    }
    for (let e = 2; e < poly.length; e++) out.push(poly[0], poly[e - 1], poly[e])
  }
  return out
}
