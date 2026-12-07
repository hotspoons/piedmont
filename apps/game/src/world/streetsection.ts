// Is this a city street or a country road? (PLAN-CITY-SWARM W1)
//
// Rich, 2026-12-07, looking at 10th Street NW drawn with a grass verge, weeds to the asphalt and
// highway edge lines: "the street is a country road". The bake carries no `sidewalk`/`lit` tags on
// a branch, so the answer is read from what stands beside it: a branch is URBAN where, along most
// of its length, buildings front it on both sides within a few car lengths, or an OSM sidewalk
// runs beside it. An urban branch is KERBED (a gutter, no shoulder, no edge line — props.KERBED
// applied by frontage rather than by road class), its verge is KEPT (mown, never rough, grass.ts
// and the strip), and later the furniture (W2) and the trees (W3) stand on its kerb line.
//
// PURE: site metres in, a verdict out, no three, no manifest reads beyond the arrays handed in.
// A tiled world that streams its buildings has none at branch-setup time; the index is then
// empty and every branch keeps today's suburban section, which is the safe default.

export interface UrbanOptions {
  /** metres between the stations a branch is judged at */
  stepM: number
  /** a building vertex within this many metres of the carriageway centreline counts as frontage */
  buildingM: number
  /** a sidewalk point within this many metres counts */
  walkM: number
  /** the share of stations that must be fronted for the branch to be urban */
  share: number
}

export const URBAN_DEFAULTS: UrbanOptions = { stepM: 25, buildingM: 30, walkM: 12, share: 0.5 }

type Pt = [number, number]

/** A grid of points (site x, y) with a radius query; cells are `cell` metres. */
class PointGrid {
  private cells = new Map<number, Pt[]>()
  private cell: number
  /** how many points the grid holds */
  size = 0
  constructor(cell: number) { this.cell = cell }
  private key(cx: number, cy: number): number { return (cx + 1_000_000) * 4_000_000 + (cy + 1_000_000) }
  add(x: number, y: number): void {
    const k = this.key(Math.floor(x / this.cell), Math.floor(y / this.cell))
    const a = this.cells.get(k)
    if (a) a.push([x, y])
    else this.cells.set(k, [[x, y]])
    this.size++
  }
  /** every point within `r` of (x, y), reported with its signed side of the direction (dx, dy): +1 left, -1 right */
  near(x: number, y: number, r: number, dx: number, dy: number, out: { left: boolean; right: boolean; any: boolean }): void {
    out.left = out.right = out.any = false
    const r2 = r * r
    const c0x = Math.floor((x - r) / this.cell), c1x = Math.floor((x + r) / this.cell)
    const c0y = Math.floor((y - r) / this.cell), c1y = Math.floor((y + r) / this.cell)
    for (let cx = c0x; cx <= c1x; cx++) for (let cy = c0y; cy <= c1y; cy++) {
      const a = this.cells.get(this.key(cx, cy))
      if (!a) continue
      for (const [px, py] of a) {
        const ex = px - x, ey = py - y
        if (ex * ex + ey * ey > r2) continue
        out.any = true
        // the side: the cross product of the direction with the offset
        if (dx * ey - dy * ex >= 0) out.left = true
        else out.right = true
        if (out.left && out.right) return
      }
    }
  }
}

export interface UrbanIndex {
  /** the verdict for one branch, from its centreline (site x, y[, z]) */
  branch(coords: readonly (readonly number[])[]): boolean
  /** the fronted share for one branch, 0 … 1 — what `branch` compares against `share` */
  score(coords: readonly (readonly number[])[]): number
  /** how many building vertices and sidewalk points the index holds (0 and 0: nothing is urban) */
  readonly counts: { buildings: number; walks: number }
}

/**
 * Build the index once from a manifest's inline arrays: building rings (site x, y) and sidewalk
 * runs (`kind === 'sidewalk'`, coords site x, y, z). Densifies the walks to 4 m so a long straight
 * way still registers at every station.
 */
export function urbanIndex(
  buildings: readonly { ring: readonly (readonly number[])[] }[] | null | undefined,
  sidewalks: readonly { kind: string; coords: readonly (readonly number[])[] }[] | null | undefined,
  opts: Partial<UrbanOptions> = {},
): UrbanIndex {
  const o = { ...URBAN_DEFAULTS, ...opts }
  const bGrid = new PointGrid(Math.max(10, o.buildingM))
  const wGrid = new PointGrid(Math.max(10, o.walkM))
  for (const b of buildings ?? []) for (const p of b.ring) if (p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) bGrid.add(p[0], p[1])
  for (const w of sidewalks ?? []) {
    if (w.kind !== 'sidewalk') continue
    const c = w.coords
    for (let i = 0; i < c.length; i++) {
      const a = c[i]
      if (a.length < 2) continue
      wGrid.add(a[0], a[1])
      const b = c[i + 1]
      if (!b || b.length < 2) continue
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      const n = Math.floor(len / 4)
      for (let k = 1; k <= n; k++) { const u = (k * 4) / len; if (u < 1) wGrid.add(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u) }
    }
  }
  const hit = { left: false, right: false, any: false }
  const score = (coords: readonly (readonly number[])[]): number => {
    if (coords.length < 2 || (bGrid.size === 0 && wGrid.size === 0)) return 0
    let stations = 0, fronted = 0
    let carry = 0 // metres since the last station
    for (let i = 0; i + 1 < coords.length; i++) {
      const a = coords[i], b = coords[i + 1]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (!(len > 0)) continue
      const dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len
      // stations every stepM along this segment, continuing the spacing from the last one; the
      // segment's own start is a station when nothing has been judged yet
      let s = stations === 0 ? 0 : o.stepM - carry
      for (; s <= len; s += o.stepM) {
        const x = a[0] + dx * s, y = a[1] + dy * s
        stations++
        bGrid.near(x, y, o.buildingM, dx, dy, hit)
        let ok = hit.left && hit.right
        if (!ok) { wGrid.near(x, y, o.walkM, dx, dy, hit); ok = hit.any }
        if (ok) fronted++
      }
      carry = len - (s - o.stepM)
    }
    return stations ? fronted / stations : 0
  }
  return {
    branch: (coords) => score(coords) >= o.share,
    score,
    counts: { buildings: bGrid.size, walks: wGrid.size },
  }
}
