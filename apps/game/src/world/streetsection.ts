// Is this a city street or a country road? (PLAN-CITY-SWARM W1)
//
// Rich, 2026-12-07, looking at 10th Street NW drawn with a grass verge, weeds to the asphalt and
// highway edge lines: "the street is a country road". The bake carries no `sidewalk`/`lit` tags on
// a branch, so the answer is read from what stands beside it: a road is URBAN where, along most
// of its length, BLOCKS front it on both sides within a few car lengths. A block is a building of
// at least `bigM2` or `tallM` — a downtown is told from a subdivision by its buildings, not by
// its sidewalks (Crofton has 626 of those and its verges are lawns). An urban road is KERBED (a
// gutter, no shoulder, no edge line — props.KERBED applied by frontage rather than by road
// class), the ground past its kerb is PAVED unless a green landuse polygon says lawn (zoning.ts
// GREEN; the strip's `pavedAt` and the grass zone 'paved'), and later the furniture (W2) and the
// trees (W3) stand on its kerb line.
//
// PURE: site metres in, a verdict out, no three, no manifest reads beyond the array handed in. A
// tiled world that streams its buildings has none at branch-setup time; the index is then empty
// and every road keeps today's suburban section, which is the safe default.

export interface UrbanOptions {
  /** metres between the stations a road is judged at */
  stepM: number
  /** a block's vertex within this many metres of the carriageway centreline counts as frontage */
  buildingM: number
  /** the share of stations that must be fronted on both sides for the road to be urban */
  share: number
  /** a building is a BLOCK (counts) at this footprint area (m²)… */
  bigM2: number
  /** …or this height (m); a house is neither */
  tallM: number
}

export const URBAN_DEFAULTS: UrbanOptions = { stepM: 25, buildingM: 30, share: 0.5, bigM2: 400, tallM: 12 }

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

export interface UrbanBuilding {
  ring: readonly (readonly number[])[]
  area_m2?: number | null
  height_m?: number | null
}

export interface UrbanIndex {
  /** the verdict for one road, from its centreline (site x, y[, z]) */
  branch(coords: readonly (readonly number[])[]): boolean
  /** the fronted share for one road, 0 … 1 — what `branch` compares against `share` */
  score(coords: readonly (readonly number[])[]): number
  /**
   * Is this GROUND in town: a block's vertex within `buildingM` of the point. The blade planter
   * asks this rather than "is the nearest road urban", because beside a city street's paved verge
   * the nearest carriageway can be a cross street that is not.
   */
  urbanAt(x: number, y: number): boolean
  /** how many block vertices the index holds (0: nothing is urban) and how many buildings were houses */
  readonly counts: { blocks: number; houses: number }
  /**
   * Do tall buildings stand all about this point? `urbanAt` asks who fronts a kerb and looks a street's
   * width; an avenue is wider than that, and Pennsylvania Avenue read as a suburb's arterial.
   */
  downtownAt(x: number, y: number): boolean
}

/** a downtown: this many buildings at least this tall within this many metres; `share` of a street's length between them makes it the city's, if that is `lengthM` or more */
export const DOWNTOWN = { count: 4, tallM: 15, withinM: 80, share: 0.4, lengthM: 250 }

/** Build the index once from a manifest's inline building rings (site x, y). */
export function urbanIndex(buildings: readonly UrbanBuilding[] | null | undefined, opts: Partial<UrbanOptions> = {}): UrbanIndex {
  const o = { ...URBAN_DEFAULTS, ...opts }
  const grid = new PointGrid(Math.max(10, o.buildingM))
  let houses = 0
  const tall = new Map<string, { x: number; y: number; id: number }[]>()
  let id = 0
  for (const b of buildings ?? []) {
    if ((b.height_m ?? 0) >= DOWNTOWN.tallM) {
      id++
      for (const p of b.ring) { const k = `${Math.floor(p[0] / 40)},${Math.floor(p[1] / 40)}`; const a = tall.get(k); if (a) a.push({ x: p[0], y: p[1], id }); else tall.set(k, [{ x: p[0], y: p[1], id }]) }
    }
    const big = (b.area_m2 ?? 0) >= o.bigM2 || (b.height_m ?? 0) >= o.tallM
    if (!big) { houses++; continue }
    for (const p of b.ring) if (p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) grid.add(p[0], p[1])
  }
  const hit = { left: false, right: false, any: false }
  /** given a direction, as many are asked for as two on each side of it */
  const downtownAt = (x: number, y: number, dx = 0, dy = 0): boolean => {
    if (!tall.size) return false
    const left = new Set<number>(), right = new Set<number>(), aimed = dx !== 0 || dy !== 0, R = DOWNTOWN.withinM, c = Math.ceil(R / 40), cx = Math.floor(x / 40), cy = Math.floor(y / 40)
    for (let i = -c; i <= c; i++) for (let j = -c; j <= c; j++) for (const p of tall.get(`${cx + i},${cy + j}`) ?? []) {
      if ((p.x - x) ** 2 + (p.y - y) ** 2 > R * R) continue
      ;(aimed && dx * (p.y - y) - dy * (p.x - x) < 0 ? right : left).add(p.id)
      if (aimed ? Math.min(left.size, right.size) >= DOWNTOWN.count / 2 : left.size >= DOWNTOWN.count) return true
    }
    return false
  }
  /** the share of stations with frontage, or with tall buildings both sides of a wide avenue; `tallOnly` counts just the latter */
  const score = (coords: readonly (readonly number[])[], tallOnly = false): number => {
    if (coords.length < 2 || (grid.size === 0 && !tall.size)) return 0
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
        stations++
        grid.near(a[0] + dx * s, a[1] + dy * s, o.buildingM, dx, dy, hit)
        if ((!tallOnly && hit.left && hit.right) || downtownAt(a[0] + dx * s, a[1] + dy * s, dx, dy)) fronted++
      }
      carry = len - (s - o.stepM)
    }
    return stations ? fronted / stations : 0
  }
  const long = (c: readonly (readonly number[])[]): number => c.reduce((l, p, i) => (i ? l + Math.hypot(p[0] - c[i - 1][0], p[1] - c[i - 1][1]) : 0), 0)
  const urbanAt = (x: number, y: number): boolean => {
    grid.near(x, y, o.buildingM, 1, 0, hit)
    return hit.any
  }
  return {
    // an avenue between towers stays a city street past the squares and plazas along it
    branch: (coords) => score(coords) >= o.share || long(coords) * score(coords, true) >= Math.max(DOWNTOWN.lengthM, DOWNTOWN.share * long(coords)),
    score: (coords) => score(coords),
    urbanAt,
    downtownAt,
    counts: { blocks: grid.size, houses },
  }
}
