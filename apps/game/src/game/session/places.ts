// `api.places`: somewhere of a kind, found by rule, so that a game plays on any map.
//
// Pure. The map is asked through `PlacesHost`, in site metres (x east, y north, z up). Chances come
// from a seed, so the same seed on the same map is the same game. With no map behind it, a dry run has
// a town of its own: streets every 120 m, a building in every block, flat ground.

export const PLACE_KINDS = {
  road: 'the middle of a lane, facing the way it runs',
  roadside: 'dry ground just off the edge of a road, facing the road',
  open: 'dry open ground, off the road and clear of buildings, with a way out to a road',
  rough: 'open ground a long way from any road',
  roof: 'on top of a building with a flat roof',
  air: 'above the ground, `up` metres',
  water: 'open water a boat can lie and turn in, near a bank, facing away from it',
} as const
export type PlaceKind = keyof typeof PLACE_KINDS
export const PLACE_KIND_IDS = Object.keys(PLACE_KINDS) as PlaceKind[]

export interface Place {
  kind: PlaceKind
  x: number
  y: number
  /** the height of what is there: ground, roof, the water's surface, or for `air` the place itself */
  z: number
  /** degrees anticlockwise from east */
  yaw_deg: number
  /** the road's name, or '' */
  name: string
  /** for `road` and `roadside`: which road, and how far along it, m. `along` goes on from there */
  road?: number
  along?: number
}

export interface PlaceWish {
  /** round here; absent, the player */
  near?: { x: number; y: number }
  /** m from there: no nearer and no further. 0 and 400 unless said; further is tried when there is nothing */
  min?: number
  max?: number
  /** m from each of these */
  clear?: { x: number; y: number }[]
  apart?: number
  /** for `roof`: at least this high above the ground, and no higher than `below` */
  up?: number
  below?: number
  /** for `open` and `rough`: m clear of buildings and water all round. 3 unless said; an aircraft wants more. For `water`: m of water all round, 8 unless said */
  room?: number
  /** for `road`: only roads in a town (true) or out of one (false) */
  urban?: boolean
  /** for `road`: at least this long, m; the longest there are when none is */
  long?: number
}

/** THE MAP BY RULE. Nothing here needs a coordinate, so a game made with it plays wherever it is opened. */
export interface PlacesApi {
  /** the kinds there are, and what each is */
  kinds(): { id: PlaceKind; note: string }[]
  /** the seed chances come from; with a number, the one from now on. The same seed on the same map is the same places */
  seed(n?: number): number
  /** a number from 0 to 1, from the same seed: use it in place of Math.random and a run can be played again */
  random(): number
  /** somewhere of a kind, or null when the map has nothing like it within three times `max` */
  find(kind: PlaceKind, wish?: PlaceWish): Place | null
  /** several, `apart` (60 m) from each other; as many as there are */
  several(kind: PlaceKind, n: number, wish?: PlaceWish): Place[]
  /** so many metres further along the same road, in its lane, turning back at either end; null for a place on no road */
  along(from: Place, metres: number): Place | null
  /** what is there: the height of the ground, metres from the nearest road's edge (below nothing on one), and whether a building or water is in the way */
  at(x: number, y: number): { z: number; edge: number; shut: boolean } | null
}

/** `key`: a name no other road of the map has, where the list of them grows as the map is read */
export interface PlaceRoad { key?: string; name: string; length: number; half: number; lanes: number; urban: boolean; at: (s: number) => { x: number; y: number; z: number; dx: number; dy: number } }
export interface PlaceRoof { x: number; y: number; z: number; up: number; yaw_deg: number }

export interface PlacesHost {
  /** [west, south, east, north] of what can be played in */
  bounds: () => [number, number, number, number]
  roads: () => PlaceRoad[]
  /** the map is read a piece at a time: another list from `roads` has other roads in it, each with its `key` */
  grows?: () => boolean
  /** flat roofs big enough to stand on */
  roofs: () => PlaceRoof[]
  ground: (x: number, y: number) => number | null
  /** m from the nearest road's edge, below nothing on it */
  edge: (x: number, y: number) => number
  /** the water's surface and how deep it is, and whether a bridge is over it; null on dry land. Absent: there is none on this map */
  water?: (x: number, y: number) => { z: number; depth: number; under?: boolean } | null
  /** in a building, or in water */
  shut: (x: number, y: number, pad: number) => boolean
}

const BLOCK = 120
/** the dry run's harbour: the blocks at the east end are water, with the streets on causeways between them */
const harbour = (x: number, y: number): boolean => x > BLOCK * 5 && Math.max(Math.abs(x - (Math.floor(x / BLOCK) + 0.5) * BLOCK), Math.abs(y - (Math.floor(y / BLOCK) + 0.5) * BLOCK)) < 52
/** the town a dry run has */
export const TOWN: PlacesHost = {
  bounds: () => [-960, -960, 960, 960],
  roads: () => Array.from({ length: 34 }, (_, i) => {
    const across = i % 2 === 0, off = (Math.floor(i / 2) - 8) * BLOCK
    return { key: `${i}`, name: `${across ? 'East' : 'North'} ${Math.floor(i / 2) + 1}`, length: 1920, half: 4, lanes: 2, urban: true, at: (s) => (across ? { x: s - 960, y: off, z: 0, dx: 1, dy: 0 } : { x: off, y: s - 960, z: 0, dx: 0, dy: 1 }) }
  }),
  roofs: () => Array.from({ length: 256 }, (_, i) => ({ x: ((i % 16) - 7.5) * BLOCK, y: (Math.floor(i / 16) - 7.5) * BLOCK, z: 6 + (i % 5) * 6, up: 6 + (i % 5) * 6, yaw_deg: 0 })).filter((r) => !harbour(r.x, r.y)),
  water: (x, y) => (harbour(x, y) ? { z: 0, depth: 3 } : null),
  ground: () => 0,
  edge: (x, y) => Math.min(Math.abs(x - Math.round(x / BLOCK) * BLOCK), Math.abs(y - Math.round(y / BLOCK) * BLOCK)) - 4,
  shut: (x, y, pad) => harbour(x, y) || Math.max(Math.abs(x - (Math.floor(x / BLOCK) + 0.5) * BLOCK), Math.abs(y - (Math.floor(y / BLOCK) + 0.5) * BLOCK)) < 12 + pad,
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const deg = (dx: number, dy: number) => (Math.atan2(dy, dx) * 180) / Math.PI

/** the kinds that can be asked for before the map there is read (`api.ask.place`) */
export type AskedKind = 'road' | 'roof'
/** what is round a place, all of it */
export interface Lying { roads: PlaceRoad[]; /** `z` is without the ground's height where nobody knows that yet */ roofs: PlaceRoof[] }

interface Stop { r: PlaceRoad; i: number; s: number; x: number; y: number }

export class Places {
  readonly api: PlacesApi
  private readonly h: PlacesHost
  private s = 1
  private now = 1
  /** a point every so often along every road, made once for each list of them: what "a road near here" looks through */
  private stops: Stop[] | null = null
  /** every road a `Place` may be on: its place in here is `Place.road`, and stays what it is when more of the map comes */
  private readonly known: PlaceRoad[] = []
  private readonly byKey = new Map<string | PlaceRoad, number>()

  constructor(host: PlacesHost | undefined, at: () => { x: number; y: number } | null, seed: number) {
    this.h = host ?? TOWN
    this.reseed(seed)
    this.api = {
      kinds: () => PLACE_KIND_IDS.map((id) => ({ id, note: PLACE_KINDS[id] })),
      seed: (n) => { if (fin(n)) this.reseed(n); return this.s },
      random: () => this.rand(),
      find: (kind, wish) => (kind in PLACE_KINDS ? this.find(kind, wish ?? {}, wish?.near ?? at() ?? { x: 0, y: 0 }) : null),
      several: (kind, n, wish) => {
        const out: Place[] = []
        if (!(kind in PLACE_KINDS) || !fin(n)) return out
        const w = { ...wish, apart: wish?.apart ?? 60, near: wish?.near ?? at() ?? { x: 0, y: 0 } }
        for (let i = 0; i < Math.min(200, n); i++) {
          const p = this.find(kind, { ...w, clear: [...(w.clear ?? []), ...out] }, w.near)
          if (!p) break
          out.push(p)
        }
        return out
      },
      along: (from, metres) => {
        const r = from && fin(from.road) && fin(from.along) && fin(metres) ? this.known[from.road] : null
        if (!r) return null
        // there and back is one lap: past the end is the way back, in the other lane
        const lap = r.length * 2, back0 = Math.cos(((from.yaw_deg - deg(r.at(from.along!).dx, r.at(from.along!).dy)) * Math.PI) / 180) < 0
        const at = ((((back0 ? lap - from.along! : from.along!) + metres) % lap) + lap) % lap
        return this.onRoad(from.road!, at > r.length ? lap - at : at, at > r.length)
      },
      at: (x, y) => {
        const z = fin(x) && fin(y) ? this.h.ground(x, y) : null
        return z === null ? null : { z, edge: this.h.edge(x, y), shut: this.h.shut(x, y, 0.5) }
      },
    }
  }

  private list: PlaceRoad[] | null = null
  private roads(): PlaceRoad[] {
    if (this.list && !this.h.grows?.()) return this.list
    const list = this.h.roads()
    if (list !== this.list) { this.list = list; this.stops = null; for (const r of list) this.number(r) }
    return list
  }
  private number(r: PlaceRoad): number {
    const k = r.key ?? r, was = this.byKey.get(k)
    if (was !== undefined) { this.known[was] = r; return was }
    this.byKey.set(k, this.known.length)
    return this.known.push(r) - 1
  }
  private stopsOf(roads: PlaceRoad[]): Stop[] {
    return roads.flatMap((r) => {
      const n = Math.max(1, Math.floor(r.length / 30)), i = this.number(r)
      return r.length < 25 ? [] : Array.from({ length: n }, (_, k) => { const s = ((k + 0.5) / n) * r.length, p = r.at(s); return { r, i, s, x: p.x, y: p.y } })
    })
  }

  /** a seed for one question, drawn when it is asked: what it finds does not hang on which of several is answered first */
  draw(): number { return Math.floor(this.rand() * 4294967296) }
  /** Up to `n` of a kind among what lies round a place, none further than `max`. The same seed and the same map are the same places. */
  pick(kind: AskedKind, n: number, w: PlaceWish & { near: { x: number; y: number }; max: number }, seed: number, all: Lying): Place[] {
    const { s, now } = this, out: Place[] = [], stops = kind === 'road' ? this.stopsOf(all.roads) : []
    this.reseed(seed)
    while (out.length < n) {
      const fits = this.fitting({ ...w, clear: [...(w.clear ?? []), ...out] }, w.near, fin(w.min) ? w.min : 0, w.max)
      const p = kind === 'road' ? this.byRoad(kind, w, fits, stops) : this.roof(w, fits, all.roofs)
      if (!p) break
      out.push(p)
    }
    this.s = s; this.now = now
    return out
  }
  private fitting(w: PlaceWish, near: { x: number; y: number }, min: number, max: number): (x: number, y: number) => boolean {
    const apart = fin(w.apart) ? w.apart : 40
    return (x, y) => {
      const d = Math.hypot(x - near.x, y - near.y)
      return d >= min && d <= max && !(w.clear ?? []).some((c) => Math.hypot(c.x - x, c.y - y) < apart)
    }
  }
  private onRoad(i: number, s: number, back = false): Place {
    const r = this.known[i], p = r.at(s), way = back ? -1 : 1, off = r.lanes > 1 ? r.half * 0.5 * way : 0
    return { kind: 'road', x: p.x + p.dy * off, y: p.y - p.dx * off, z: p.z, yaw_deg: deg(p.dx * way, p.dy * way), name: r.name, road: i, along: s }
  }

  private reseed(n: number): void { this.s = this.now = Math.abs(Math.floor(n)) >>> 0 || 1 }
  private rand(): number {
    this.now = (this.now + 0x6d2b79f5) >>> 0
    let t = this.now
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  private find(kind: PlaceKind, w: PlaceWish, near: { x: number; y: number }): Place | null {
    if (!fin(near.x) || !fin(near.y)) return null
    const min = fin(w.min) ? Math.max(0, w.min) : 0
    let max = fin(w.max) ? Math.max(min + 5, w.max) : Math.max(400, min * 2)
    // looking further beats having nothing: a small village has its one flat roof where it has it
    for (const wider of [1, 1.7, 1.8]) {
      max *= wider
      const fits = this.fitting(w, near, min, max)
      const p = kind === 'road' || kind === 'roadside' ? this.byRoad(kind, w, fits, this.near()) : kind === 'roof' ? this.roof(w, fits, this.h.roofs()) : kind === 'water' ? this.afloat(w, near, min, max, fits) : this.ground(kind, w, near, min, max, fits)
      if (p) return p
    }
    return null
  }

  private any<T>(list: T[]): T | null { return list.length ? list[Math.floor(this.rand() * list.length)] : null }

  private near(): Stop[] { const roads = this.roads(); return (this.stops ??= this.stopsOf(roads)) }
  private byRoad(kind: 'road' | 'roadside', w: PlaceWish, fits: (x: number, y: number) => boolean, stops: Stop[]): Place | null {
    const [x0, y0, x1, y1] = this.h.bounds()
    let list = stops.filter((p) => fits(p.x, p.y) && (w.urban === undefined || p.r.urban === w.urban) && p.x > x0 + 30 && p.x < x1 - 30 && p.y > y0 + 30 && p.y < y1 - 30)
    if (fin(w.long)) { const least = Math.min(w.long, list.reduce((m, p) => Math.max(m, p.r.length), 0)); list = list.filter((p) => p.r.length >= least) }
    for (let i = 0; i < 30; i++) {
      const at = this.any(list)
      if (!at) return null
      const p = at.r.at(at.s)
      if (kind === 'road') return this.onRoad(at.i, at.s)
      const side = this.rand() < 0.5 ? 1 : -1, off = at.r.half + 2.6
      const x = p.x + p.dy * off * side, y = p.y - p.dx * off * side
      // beside a wide road is a good way from the middle of it: back on top of what it was to keep clear of, it may be
      if (!fits(x, y)) continue
      const z = this.h.ground(x, y)
      if (z === null || Math.abs(z - p.z) > 2 || this.h.edge(x, y) < 1.2 || this.h.shut(x, y, 1)) continue
      return { kind, x, y, z, yaw_deg: deg(-p.dy * side, p.dx * side), name: at.r.name, road: at.i, along: at.s }
    }
    return null
  }

  private roof(w: PlaceWish, fits: (x: number, y: number) => boolean, roofs: PlaceRoof[]): Place | null {
    const r = this.any(roofs.filter((b) => b.up >= (w.up ?? 5) && b.up <= (w.below ?? 60) && fits(b.x, b.y)))
    return r && { kind: 'roof', x: r.x, y: r.y, z: r.z, yaw_deg: r.yaw_deg, name: '' }
  }

  private ground(kind: PlaceKind, w: PlaceWish, near: { x: number; y: number }, min: number, max: number, fits: (x: number, y: number) => boolean): Place | null {
    const [x0, y0, x1, y1] = this.h.bounds()
    const room = fin(w.room) ? Math.min(40, Math.max(0, w.room)) : 3
    let best: Place | null = null, far = -Infinity
    for (let i = 0; i < 60; i++) {
      const a = this.rand() * Math.PI * 2, r = Math.sqrt(min * min + this.rand() * (max * max - min * min))
      const x = near.x + Math.cos(a) * r, y = near.y + Math.sin(a) * r
      if (x < x0 + 20 || x > x1 - 20 || y < y0 + 20 || y > y1 - 20 || !fits(x, y)) continue
      const z = this.h.ground(x, y)
      if (z === null) continue
      const p: Place = { kind, x, y, z, yaw_deg: this.rand() * 360, name: '' }
      if (kind === 'air') return { ...p, z: z + (fin(w.up) ? w.up : 60) }
      const edge = this.h.edge(x, y)
      if (edge < 3 || this.h.shut(x, y, room) || this.steep(x, y, z)) continue
      if (kind === 'open') { if (this.wayOut(x, y)) return p; continue }
      // rough: far from a road, or as far as this map gets
      if (edge >= 60) return p
      if (edge > far) { far = edge; best = p }
    }
    return far >= 12 ? best : null
  }

  /** open water with a bank within a short swim, the shallows behind the stern */
  private afloat(w: PlaceWish, near: { x: number; y: number }, min: number, max: number, fits: (x: number, y: number) => boolean): Place | null {
    const at = this.h.water
    if (!at) return null
    const [x0, y0, x1, y1] = this.h.bounds(), room = fin(w.room) ? Math.min(40, Math.max(2, w.room)) : 8
    // water is a small part of most maps, so it is looked for more often than ground is
    for (let i = 0; i < 500; i++) {
      const a = this.rand() * Math.PI * 2, r = Math.sqrt(min * min + this.rand() * (max * max - min * min))
      const x = near.x + Math.cos(a) * r, y = near.y + Math.sin(a) * r
      if (x < x0 + 5 || x > x1 - 5 || y < y0 + 5 || y > y1 - 5 || !fits(x, y)) continue
      const here = at(x, y)
      if (!here || here.under || here.depth < 0.6) continue
      const round = Array.from({ length: 12 }, (_, k) => (k * Math.PI) / 6)
      if (!round.every((q) => { const e = at(x + Math.cos(q) * room, y + Math.sin(q) * room); return !!e && !e.under && e.depth > 0.35 })) continue
      // (a bridge is no bank)
      let bank: number | null = null
      for (let d = room + 4; d <= room + 60 && bank === null; d += 6) bank = round.find((q) => !at(x + Math.cos(q) * d, y + Math.sin(q) * d)) ?? null
      if (bank === null) continue
      return { kind: 'water', x, y, z: here.z, yaw_deg: deg(-Math.cos(bank), -Math.sin(bank)), name: '' }
    }
    return null
  }

  /** a yard with walls all round is open ground nobody can get to: go downhill to the road, and see if a wall stops it */
  private wayOut(x: number, y: number): boolean {
    let edge = this.h.edge(x, y)
    for (let i = 0; i < 40 && edge > 1; i++) {
      let to: { x: number; y: number } | null = null
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6, nx = x + Math.cos(a) * 5, ny = y + Math.sin(a) * 5, e = this.h.edge(nx, ny)
        if (e < edge && !this.h.shut(nx, ny, 0.6) && !this.h.shut((x + nx) / 2, (y + ny) / 2, 0.6)) { edge = e; to = { x: nx, y: ny } }
      }
      if (!to) return false
      x = to.x; y = to.y
    }
    return true
  }

  private steep(x: number, y: number, z: number): boolean {
    return [[2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dy]) => { const g = this.h.ground(x + dx, y + dy); return g === null || Math.abs(g - z) > 0.9 })
  }
}
