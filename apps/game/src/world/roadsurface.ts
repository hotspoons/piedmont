/**
 * ONE SURFACE WHERE ROADS MEET.
 *
 * Every road carries its own measured grade, and at a point under two pavements the ground used to
 * take the height of whichever edge was nearer. Two grades never agree to the centimetre, so along
 * the line where the winner changed the ground had a wall, and the two ribbons of asphalt, each
 * drawn at its own height, crossed through one another: dead islands, floating patches, and a kerb
 * in the middle of a junction that the car hit and nobody could see.
 *
 * Here every carriageway within `MEET_REACH_M` of a point has a say in its height, fading with
 * distance, and a road has NO say on the pavement of one that outranks it. The through road keeps
 * its cross-section and the side road ramps to its edge over those four metres, which is how a real
 * junction is built. The ground, the strips, the physics and the asphalt all ask this.
 *
 * `bake/piedmont_bake/grade.py` (`_surface_field`, `_precedence`) is the same rule, written into the
 * graded raster; a change here is a change there, and a new `GRADE_REV`.
 */
const smoothstep = (x: number, lo: number, hi: number): number => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/** how far past a pavement's edge that road still has a say in its neighbour's height */
export const MEET_REACH_M = 4
/** carriageways further apart than this in height are two levels, not one surface */
export const LEVEL_LO = 1.5
export const LEVEL_HI = 3

/** The constants a graded raster was written with; the viewer has to draw to the same ones. */
export interface GradeRules {
  /** every road spline is the measured surface plus this */
  lift: number
  /** the ground is the road's this far past the pavement, and the earth's from `hi` */
  lo: number
  hi: number
  /** overlapping pavements are one surface (this module), not nearest-takes-all */
  blend: boolean
}
export function gradeRules(pyramid: { graded?: boolean; grade_rev?: number; road_lift_m?: number } | null | undefined): GradeRules {
  // a graded bake from before revision 2 has the old rules in its raster, and is drawn by them
  if (pyramid?.graded && (pyramid.grade_rev ?? 1) < 2) return { lift: 0.4, lo: 0.6, hi: 7, blend: false }
  return { lift: pyramid?.road_lift_m ?? 0.1, lo: 2, hi: 8, blend: true }
}

const RANK: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 6, living_street: 7, service: 8 }

export interface Precedence { cls: number; len: number; id: string }
/** What a branch is ranked by: its class (a link half a place under the class it serves), its length, its id. */
export function precedenceOf(br: { highway?: string | null; length_m?: number | null; id?: string | null }): Precedence {
  const hw = br.highway ?? ''
  return { cls: (RANK[hw.replace(/_link$/, '')] ?? 9) + (hw.endsWith('_link') ? 0.5 : 0), len: br.length_m ?? 0, id: br.id ?? '' }
}
/** negative when `a` outranks `b` */
export function comparePrecedence(a: Precedence, b: Precedence): number {
  return a.cls - b.cls || b.len - a.len || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** One carriageway as seen from a point: signed distance to its pavement edge, its height there, and whether its ribbon reaches there. */
export interface RoadRow { who: number; d: number; y: number; drawn?: boolean }

/**
 * The height of the surface at a point. `rows` are the carriageways near it, `ref` the height of the
 * one the caller is standing on (levels are judged against it), `outranks` the order of precedence.
 * `rows` is sorted in place.
 */
export function blendRows(rows: RoadRow[], ref: number, outranks: (a: number, b: number) => number): number {
  if (rows.length < 2) return rows.length ? rows[0].y : ref
  let near = Infinity
  for (const r of rows) if (r.d < near) near = r.d
  near = Math.max(0, near)
  rows.sort((a, b) => outranks(a.who, b.who))
  let left = 1, tw = 0, ty = 0
  for (const r of rows) {
    const level = 1 - smoothstep(Math.abs(r.y - ref), LEVEL_LO, LEVEL_HI)
    const past = Math.max(0, r.d) - near
    if (level <= 0 || past >= MEET_REACH_M) continue
    const f = 1 - past / MEET_REACH_M
    const w = f * f * level * left
    tw += w
    ty += w * r.y
    left *= 1 - level * (1 - smoothstep(r.d, 0, MEET_REACH_M))
  }
  return tw > 1e-9 ? ty / tw : ref
}

/** How a ribbon of asphalt lies on the surface where other roads are near (props.roadMesh). */
export interface Drape {
  /** is another road close enough to this station to change the ribbon's height? */
  busy: (x: number, z: number, half: number) => boolean
  /** the surface height for this road at (x, z), and how far inside the pavement of a road that outranks it */
  at: (x: number, z: number, own: number) => { y: number; under: number }
}
