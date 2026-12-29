/**
 * WHICH LEVEL IS THIS? The one answer for everything that asks how high the ground, or a road, is.
 *
 * A map has one height a point for its earth and any number of decks above it. "The ground at x, z" is no
 * question where a road crosses another: the traffic of a road under a motorway drove up onto it, and the
 * motorway's fell to the road below (Connecticut Avenue at the Capital Beltway). So who asks says where they
 * are: a height is enough, for nobody stands on a deck they are under. And whether a stretch of road is up in
 * the air is decided once, here, and carried by its stations; nobody measures it again.
 *
 * No renderer in here, and no limit to how many decks lie over one another.
 */

/** a deck this much higher than the feet, or the road, is still the one underfoot */
export const STEP_UP_M = 1.2
/** past the pavement's edge a deck still carries this far */
const DECK_EDGE_M = 0.6
/** a bridge the map says is this high over what it crosses is up in the air from end to end */
const HIGH_M = 3
/** the graded raster lies about the ground this far from the edge of a deck whose ends it had wrong */
const DOUBT_M = 10

export type Span = readonly [number, number]
const inside = (list: readonly Span[], s: number): boolean => list.some(([a, b]) => s >= a - 1e-6 && s <= b + 1e-6)

/** the metres of a road that its bridges carry: `records` are the map's own bridges, whole, from abutment to abutment */
export function bridgeSpans(records: readonly { road?: string; s: readonly [number, number]; high?: number }[] | null | undefined): Map<string, Span[]> {
  const out = new Map<string, Span[]>()
  for (const r of records ?? []) {
    if (!r.road || (r.high ?? 0) < HIGH_M) continue
    const had = out.get(r.road)
    if (had) had.push([r.s[0], r.s[1]])
    else out.set(r.road, [[r.s[0], r.s[1]]])
  }
  return out
}

/**
 * Is a road up in the air at `s`? `runs` are the bake's own deck runs (`elev_s`), null on a map without them, where
 * `measured` compares the road with the earth. The bake measures too, so its run begins only where the ground has
 * already fallen away: at Connecticut Avenue that was 18 m into the bridge, and those 18 m were a bank of earth
 * across the road below. A mapped bridge is up from its first metre.
 */
export function isUp(s: number, runs: readonly Span[] | null | undefined, spans: readonly Span[] | undefined, measured: () => boolean): { up: boolean; baked: boolean } {
  const baked = runs ? inside(runs, s) : measured()
  return { up: baked || (!!spans && inside(spans, s)), baked }
}

export interface UpStation { x: number; z: number; dx: number; dz: number; s: number; half: number; off: number; who: number; /** the raster has earth where this station's road is on a bridge */ doubt?: boolean }

/** Every stretch of road that is up in the air, by where it is. World metres: x east, z south. */
export class UpField {
  private readonly cells = new Map<string, UpStation[]>()
  private readonly cell: number
  private readonly band: number
  /** `band`: how far along its road a station answers, half the distance to the next and a little */
  constructor(cell: number, band: number) { this.cell = cell; this.band = band }

  add(q: UpStation): void {
    const r = Math.hypot(q.half + Math.abs(q.off) + (q.doubt ? DOUBT_M : 3), this.band), c = this.cell
    for (let i = Math.floor((q.x - r) / c); i <= Math.floor((q.x + r) / c); i++) for (let j = Math.floor((q.z - r) / c); j <= Math.floor((q.z + r) / c); j++) {
      const k = `${i},${j}`, had = this.cells.get(k)
      if (had) had.push(q)
      else this.cells.set(k, [q])
    }
  }
  private at(x: number, z: number): readonly UpStation[] { return this.cells.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`) ?? [] }

  /** the roads whose deck is over (or under) this point, each with its own metre there */
  over(x: number, z: number, edge = DECK_EDGE_M): { who: number; s: number; d: number; dx: number; dz: number }[] {
    const out: { who: number; s: number; d: number; dx: number; dz: number }[] = []
    for (const q of this.at(x, z)) {
      const ux = x - q.x, uz = z - q.z, along = ux * q.dx + uz * q.dz, d = Math.abs(uz * q.dx - ux * q.dz - q.off) - q.half
      if (Math.abs(along) > this.band || d > edge) continue
      const had = out.find((o) => o.who === q.who)
      if (!had) out.push({ who: q.who, s: q.s + along, d, dx: q.dx, dz: q.dz })
      else if (d < had.d) { had.s = q.s + along; had.d = d }
    }
    return out
  }
  /** has the graded raster a deck's own height here, where there is only the road below, or the earth? */
  doubted(x: number, z: number): boolean {
    for (const q of this.at(x, z)) {
      if (!q.doubt) continue
      const ux = x - q.x, uz = z - q.z
      if (Math.abs(ux * q.dx + uz * q.dz) <= this.band && Math.abs(uz * q.dx - ux * q.dz - q.off) - q.half < DOUBT_M) return true
    }
    return false
  }
}

/** Where the raster is not to be believed: a deck the bake took for ground, and `reach` metres in from either end of one, where the last of the earth's stations bulges under it. */
export function doubts(list: readonly { s: number; up: boolean; baked: boolean }[], reach: number): boolean[] {
  const out = list.map((q) => q.up && !q.baked)
  for (let i = 1; i < list.length; i++) {
    if (list[i].baked === list[i - 1].baked) continue
    const s = list[i].s
    for (let k = i; k < list.length && list[k].s < s + reach; k++) if (list[k].up) out[k] = true
    for (let k = i - 1; k >= 0 && list[k].s > s - reach; k--) if (list[k].up) out[k] = true
  }
  return out
}

/**
 * The surface under something at height `from`: the highest deck that is not above it, else the ground. Without a
 * height, the one on top, as seen from the air. The order of `decks` does not matter.
 */
export function surfaceUnder(ground: number | null, decks: readonly number[], from = Infinity): number | null {
  let best = ground
  for (const y of decks) if (y <= from + STEP_UP_M && (best === null || y > best)) best = y
  return best
}

/** closer in height than this it is the same road, and not one that passes over or under it */
export const SAME_ROAD_M = 2.5

/** The same for what is on a road of its own, whose height there is `own`: its road's deck, or its ground, and never another road's. */
export function onRoad(own: number, ask: (from: number) => number | null): number {
  const y = ask(own)
  return y === null || Math.abs(y - own) > STEP_UP_M + 0.3 ? own : y
}
