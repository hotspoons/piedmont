// Load and evict pyramid tiles against the camera, so a world can be larger than memory.
//
// The flat loader decodes every tile in the index before the first frame and builds a mesh for
// each. That is correct and it does not scale: crownsville is 33.8 MB at boot and a Maryland-sized
// world would be 8.7 GB. The pyramid replaces "all of it, once" with "the right detail, near the
// eye, continuously".
//
// Three things decide the shape of this file.
//
// **A tile is dropped only when something else already covers its ground.** `diff` will happily
// evict a parent the moment its children are wanted, but the children are only being REQUESTED at
// that moment — dropping the parent then leaves a hole in the terrain for as long as the fetch
// takes. So a drop is deferred whenever any of the tile's children are in the wanted set, and
// taken immediately when the tile simply left the view. Those are the only two reasons a tile is
// ever dropped and they need opposite treatment.
//
// **Placement is computed once per tile and cached.** `place()` is called for every candidate on
// every update, and it needs a geodetic-to-ENU transform per corner. Caching it turns the walk
// into arithmetic on numbers we already have.
//
// **A fetch in flight outlives the decision that started it.** Pan away and back and the same tile
// can be asked for twice; pan away and stay away and a tile arrives that nobody wants. Both are
// handled by keeping the promise in `pending` and checking wantedness again on arrival.

import * as THREE from 'three'
import type { Anchor } from '@apex/engine/geo/wgs84'
import { childrenOf, diff, parseKey, tileBoundsOf, tileKey, tileMetres, type TileId } from '@apex/engine/geo/pyramid'
import { PyramidSet, loadPyrTile, type PyrEntry, type PyrIndex, type PyrTile } from './tiles'
import { loadBakedTexture, type TexChoice } from '../assets/textures'
import { RimWall, SheetCover, latticeHeight, type Lattice } from './sheetcover'
import { coneAngleDeg, coneDistance, type TravelCone } from './travelcone'
import * as T from '../tuning'

export interface PyramidStreamOpts {
  base: string
  index: PyrIndex
  anchor: Anchor
  set: PyramidSet
  group: THREE.Group
  /** builds the mesh geometry for a tile — scene.ts owns gridGeometry, so it is passed in */
  geometryFor: (t: PyrTile) => THREE.BufferGeometry
  materialFor: (t: PyrTile) => THREE.MeshStandardMaterial
  /** vertical field of view in radians, and the viewport height in pixels */
  fovY: number
  viewportH: number
  /** how many decoded bytes may be resident before the farthest tiles are evicted */
  budgetBytes?: number
  /** how many fetches may be in the air at once */
  maxPending?: number
  maxTiles?: number
  /** a tile may cover this many metres per screen pixel before it must subdivide */
  errorPixels?: number
  /**
   * The tile's own photo, or null when the bake has none. The mesh is born wearing the overview
   * and this replaces it — the same split trailworks uses, where the coarse ring paints first
   * and the leaf's texture arrives with the tile. `ktx2` names the compressed twin when the
   * bake's index says every tile has one (`texture_ktx2`); it is preferred, and the jpg is the
   * fallback inside `loadBakedTexture` itself.
   */
  textureFor?: (t: PyrTile) => TexChoice | null
  /**
   * Hold the root level always, under everything, and the levels named here with it: with ground to the horizon a
   * gap is a hole in the world.
   */
  hold?: number[]
  /**
   * The renderer, for the KTX2 transcoder's `detectSupport`. Without one `loadBakedTexture`
   * silently takes the jpg — the same trap tiles.ts notes — so a stream built without a renderer
   * is an uncompressed stream, which the panel's `compressed` count will say.
   */
  renderer?: THREE.WebGLRenderer
  /**
   * Vertex ceiling for a terrain grid. The decode worker builds the grid now, so this is how the
   * main thread tells it how fine to make one; it is the same `lite ? 4_000 : 14_000` that used to
   * be passed to `strideFor` at the `geometryFor` call site.
   */
  maxVerts?: number
  /** a tile was added to the set — the tree planter asks the canopy it brought */
  onTile?: (t: PyrTile) => void
}

/** A tile that has left the wanted set stays this many metres of travel, so the boundary does not flap. */
/**
 * What the walk is told about the eye each frame. `agl` is metres above the ground; `fx, fy, fz`
 * the look direction in world space (x east, y up, z south); `focusX, focusNorth` a point ahead
 * of the car the loads used to rank by; `cone` the travel cone (lod/travelcone.ts) in THIS frame
 * (x east, z north), which now shapes both the wants and the loads while the car is moving.
 */
export interface PyrView { agl: number; fx: number; fy: number; fz: number; focusX?: number; focusNorth?: number; cone?: TravelCone }

const HYSTERESIS_M = 220

/**
 * Which of `drop` may go: a tile stays while one that is wanted over or under it has yet to come, finer or
 * coarser. `missing`: the wanted tiles that are not held and may still arrive.
 */
export function dropCovered(drop: string[], missing: TileId[]): string[] {
  if (!missing.length || !drop.length) return drop
  const over = new Set<string>(), exact = new Set<string>()
  let top = Infinity
  for (const t of missing) {
    exact.add(tileKey(t))
    top = Math.min(top, t.z)
    for (let z = t.z - 1, x = t.x >> 1, y = t.y >> 1; z >= 0; z--, x >>= 1, y >>= 1) {
      const k = `${z}/${x}/${y}`
      if (over.has(k)) break
      over.add(k)
    }
  }
  return drop.filter((k) => {
    if (over.has(k)) return false
    let { z, x, y } = parseKey(k)
    while (z > top) { z--; x >>= 1; y >>= 1; if (exact.has(`${z}/${x}/${y}`)) return false }
    return true
  })
}

/**
 * The room there is for tiles to come. `leaving`: held, not wanted, and standing only until what replaces them is
 * here. They do not count against the budget: they did, and from the air a map's finest tiles filled it, waited for the
 * coarser ones, and kept those from ever being asked for. What is held in all may go half over meanwhile; past that the
 * farthest of the leaving go at once (`now`), covered or not.
 */
export function roomFor(held: Map<string, { bytes: number; dist: number }>, leaving: Set<string>, inFlight: number, budget: number): { free: number; now: string[] } {
  let staying = inFlight, all = inFlight
  for (const [k, h] of held) { all += h.bytes; if (!leaving.has(k)) staying += h.bytes }
  const now: string[] = []
  if (all > budget * 1.5) for (const [k, h] of [...held].filter(([k]) => leaving.has(k)).sort((a, b) => b[1].dist - a[1].dist)) {
    if (all <= budget * 1.5) break
    now.push(k)
    all -= h.bytes
  }
  return { free: budget - staying, now }
}

/** Coarse levels are red, fine levels are blue — one colour per pyramid slot, shared with the legend. */
function levelColor(z: number, zmin: number, zmax: number): string {
  const t = zmax === zmin ? 1 : (z - zmin) / (zmax - zmin)
  const hue = t * 0.66
  const i = Math.floor(hue * 6)
  const f = hue * 6 - i
  const s = 0.75
  const v = 1
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const tt = v * (1 - (1 - f) * s)
  const lut: [number, number, number][] = [
    [v, tt, p], [q, v, p], [p, v, tt], [p, q, v], [tt, p, v], [v, p, q],
  ]
  const [r, g, b] = lut[((i % 6) + 6) % 6]
  const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

interface Held {
  tile: PyrTile
  mesh: THREE.Mesh
  geo: THREE.BufferGeometry
  mat: THREE.MeshStandardMaterial
  /** the tile's own photo, disposed with the mesh. The overview map is shared and is not. */
  photo: THREE.Texture | null
  /** that photo came back as a ktx2 (GPU-compressed) rather than a decoded jpg */
  compressed: boolean
  /** the tile's grid as drawn, for a finer neighbour's wall to stand against */
  lattice: Lattice
  wall: RimWall
}

export class PyramidStream {
  private readonly o: Required<Omit<PyramidStreamOpts, 'index' | 'anchor' | 'set' | 'group' | 'geometryFor' | 'materialFor' | 'base' | 'textureFor' | 'renderer' | 'onTile' | 'hold'>> & PyramidStreamOpts
  private readonly entries = new Map<string, PyrEntry>()
  private readonly roots: TileId[] = []
  /** never let go, by key: the levels of `hold` */
  private readonly always = new Map<string, TileId>()
  private readonly held = new Map<string, Held>()
  private readonly pending = new Map<string, AbortController>()
  private readonly places = new Map<string, { x: number; z: number; radius: number }>()
  private readonly failed = new Set<string>()
  /** the ground that is no part of the map is shown */
  private farOn = true
  private lastEye = { x: Infinity, z: Infinity }
  /** metres the eye travelled on the update that just ran; the first one has no previous eye */
  private lastMoved = 0
  /** how far the eye has travelled since a held tile left the wanted set */
  private readonly sticky = new Map<string, number>()
  /** the tiles the last update asked for, so the panel can say how many leaves are in view */
  private lastWant: TileId[] = []
  /** the performance panel's tile tint: each level wears one colour so a seam is readable */
  private tintOn = false
  /** camera height and look, so a view from altitude does not refine every tile under the nadir */
  private view: PyrView | null = null
  /** the travel cone's half-angle the last walk used, degrees, so a change of speed re-walks */
  private tunedTravelDeg = 180
  /** the height and look the last walk used. A newer look is stored every frame and does not, by itself, walk again */
  private aimed: { agl: number; fx: number; fy: number; fz: number } | null = null
  private tunedError = Number.NaN
  private tunedCone = Number.NaN
  /** which level is on top, for every level's shader to cut itself by (lod/sheetcover.ts) */
  readonly cover: SheetCover
  /**
   * What a tile costs, for budgeting a fetch before it lands. Seeded from a measured crownsville
   * tile (213 KiB pack + a 512x512 float32 DEM + the same for canopy) and then replaced by this
   * bake's own running mean, because a site with no canopy costs half of that.
   */
  private typicalBytes = 2.21 * 1024 * 1024
  private disposed = false
  /** counters, so "the pyramid is working" is measurable rather than asserted */
  loads = 0
  drops = 0
  errors = 0
  /** photos that have arrived, and how many of those came back as ktx2 rather than jpg */
  photos = 0
  compressed = 0

  constructor(opts: PyramidStreamOpts) {
    this.o = {
      budgetBytes: 256 * 1024 * 1024,
      maxPending: 6,
      maxTiles: 512,
      errorPixels: 1.6,
      maxVerts: 14_000,
      ...opts,
    }
    for (const e of opts.index.list) this.entries.set(`${e.z}/${e.x}/${e.y}`, e)
    for (const e of opts.index.list) {
      if (e.z === opts.index.zmin) this.roots.push({ z: e.z, x: e.x, y: e.y })
      if (!e.empty && opts.hold && (e.z === opts.index.zmin || opts.hold.includes(e.z)) && !(e.far && e.z !== opts.index.zmin)) this.always.set(tileKey(e), { z: e.z, x: e.x, y: e.y })
    }
    this.cover = new SheetCover(this.roots, opts.index.zmax)
  }

  /** ENU centre and half-diagonal of a tile. Cached: this is called for every candidate. */
  private place = (t: TileId) => {
    const k = tileKey(t)
    const hit = this.places.get(k)
    if (hit) return hit
    const b = tileBoundsOf(t.z, t.x, t.y)
    const c: number[] = [0, 0, 0]
    const nw: number[] = [0, 0, 0]
    this.o.anchor.toLocal((b.w + b.e) / 2, (b.s + b.n) / 2, 0, c)
    this.o.anchor.toLocal(b.w, b.n, 0, nw)
    const p = { x: c[0], z: c[1], radius: Math.hypot(nw[0] - c[0], nw[1] - c[1]) }
    this.places.set(k, p)
    return p
  }

  /** A listed tile that carries a raster. Empty markers keep the quad closed and are not drawn. */
  private drawable = (t: TileId) => {
    const e = this.entries.get(tileKey(t))
    return !!e && !e.empty
  }

  /**
   * Leaves to fetch, plus any ancestor that still has to cover an empty quadrant.
   *
   * `wanted()` in the engine splits a quad only when all four children exist, which is right for a
   * missing file and wrong for this bake: crofton's roots are three-quarters nodata, so that rule
   * never leaves z10. A child with a raster is refined on its own. A child without one leaves its
   * parent in the set, and the parent shows through that quadrant. A full quad of rasters replaces
   * the parent, which `holdWhileRefining` keeps until the children have arrived.
   */
  private select(eyeX: number, eyeZ: number): TileId[] {
    // what is always kept first: the finer ones over them cut them away
    const out: TileId[] = [...this.always.values()], kept = out.length
    const take = (t: TileId) => { if (!this.always.has(tileKey(t))) out.push(t) }
    const stack = [...this.roots]
    while (stack.length) {
      const t = stack.pop()!
      if (out.length >= this.o.maxTiles) break
      if (!this.drawable(t)) continue
      if (kept && t.z === this.o.index.zmin) { stack.push(...childrenOf(t)); continue }
      const kids = childrenOf(t).filter((c) => this.drawable(c))
      if (t.z >= this.o.index.zmax || !kids.length) {
        take(t)
        continue
      }
      const p = this.place(t)
      // Outside the view cone a tile stays at whatever level the walk has already reached.
      // The tile under the camera is never "outside": its centre can sit behind you when you
      // are near the far edge, and treating that as outside the cone drops the ground you are
      // on to the parent until you turn around or cross into a tile whose centre is ahead.
      if (this.outsideCone(p, eyeX, eyeZ)) {
        take(t)
        continue
      }
      // Slant range, not the ground distance. A tile under the camera used to count as 1 m away,
      // so a view from a few miles up asked for z14 across the whole disc.
      const horiz = Math.max(0, Math.hypot(p.x - eyeX, p.z - eyeZ) - p.radius)
      const d = Math.max(1, Math.hypot(horiz, this.view?.agl ?? 0))
      const gsd = (p.radius * 2) / Math.SQRT2 / (this.o.index.px || 512)
      if (gsd <= this.mpp(d)) {
        take(t)
        continue
      }
      if (kids.length < 4) take(t)
      stack.push(...kids)
    }
    return out
  }

  /**
   * One pixel covers this many metres at `d`. Straight from the projection: the view is
   * 2*d*tan(fov/2) metres tall at that range, spread over `viewportH` pixels.
   */
  private mpp = (d: number) => (2 * d * Math.tan(this.o.fovY / 2) * T.PYR_ERROR_PX) / this.o.viewportH

  /**
   * True when the tile's footprint sits outside the high-detail cone around the look direction.
   *
   * The angular-radius test is only valid from outside the tile. Inside it, the centre can be
   * directly behind you while you are still standing on the tile, and `angle − 90°` is then
   * larger than a tight cone, so the tile you are on would never refine.
   */
  private outsideCone(p: { x: number; z: number; radius: number }, eyeX: number, eyeZ: number): boolean {
    const v = this.view
    if (!v) return false
    if (Math.hypot(p.x - eyeX, p.z - eyeZ) <= p.radius) return false
    // THE TRAVEL CONE, while the car is moving: a flat wedge either side of the direction of
    // travel, narrower than PYR_CONE_DEG at speed (35° at 300 mph by default). A tile beside the
    // car then stays at the level the walk already reached and the few fetch slots go to the
    // tiles the car is about to drive onto. The tile's own angular radius counts, so a wide tile
    // with a corner ahead is never "beside".
    const travel = v.cone
    if (travel?.moving && travel.halfDeg < 179.5) {
      const half = Math.min(T.PYR_CONE_DEG, travel.halfDeg)
      if (coneAngleDeg(p.x - eyeX, p.z - eyeZ, p.radius, travel) > half) return true
    }
    const cone = T.PYR_CONE_DEG
    if (cone >= 179) return false
    const dx = p.x - eyeX
    const dy = -v.agl
    const dz = -(p.z - eyeZ)
    const len = Math.hypot(dx, dy, dz)
    if (len < 1) return false
    const dot = (dx * v.fx + dy * v.fy + dz * v.fz) / len
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)))
    const tileAng = Math.asin(Math.min(1, p.radius / len))
    return ang - tileAng > (cone * Math.PI) / 180
  }

  /** Ask for the next batch at the eye we already have. A finished fetch is what starts it. */
  private pump() {
    if (this.disposed || !Number.isFinite(this.lastEye.x)) return
    this.update(this.lastEye.x, this.lastEye.z, true)
  }

  /**
   * Call once a frame with the camera in ENU metres. Cheap when the eye has not moved.
   * `view.agl` is metres above the ground; `fx, fy, fz` is the look direction in world space
   * (x east, y up, z south). Both are what the cone and the slant range read.
   */
  update(eyeX: number, eyeZ: number, force = false, view?: PyrView) {
    if (this.disposed) return
    // The top-down camera (and a climb straight up) keeps the same east/north. The walk used to
    // wait for an 8 m move on the ground, so the cone stayed aimed down the road you had been
    // driving and the map stayed coarse until a cone-knob change forced the walk to run.
    let reaim = false
    if (view) {
      const prev = this.aimed
      if (prev) {
        const turn = Math.hypot(view.fx - prev.fx, view.fy - prev.fy, view.fz - prev.fz)
        const climb = Math.abs(view.agl - prev.agl)
        reaim = turn > 0.08 || climb > Math.max(40, prev.agl * 0.25)
      }
      this.view = view
    }
    const travelDeg = view?.cone?.moving ? view.cone.halfDeg : 180
    const retune = T.PYR_ERROR_PX !== this.tunedError || T.PYR_CONE_DEG !== this.tunedCone || Math.abs(travelDeg - this.tunedTravelDeg) > 2
    this.tunedTravelDeg = travelDeg
    this.tunedError = T.PYR_ERROR_PX
    this.tunedCone = T.PYR_CONE_DEG
    const moved = Number.isFinite(this.lastEye.x) ? Math.hypot(eyeX - this.lastEye.x, eyeZ - this.lastEye.z) : Infinity
    if (!force && !retune && !reaim && moved < 8) return
    if (this.view) this.aimed = { agl: this.view.agl, fx: this.view.fx, fy: this.view.fy, fz: this.view.fz }
    this.lastMoved = Number.isFinite(moved) ? moved : 0
    this.lastEye = { x: eyeX, z: eyeZ }

    const want = this.select(eyeX, eyeZ)
    this.lastWant = want

    const heldFor = new Map<string, { bytes: number; dist: number }>()
    for (const [k, h] of this.held) {
      const p = this.place(h.tile)
      heldFor.set(k, { bytes: h.tile.bytes, dist: Math.hypot(p.x - eyeX, p.z - eyeZ) })
    }
    const d0 = diff(want, heldFor, this.o.budgetBytes), load = d0.load, drop = d0.drop.filter((k) => !this.always.has(k))
    const wantKeys = new Set(want.map(tileKey))

    // Trailworks keeps a few tiles past the cap so the boundary does not load, evict, and load
    // again as the view rolls a few metres. A second, finer `wanted()` walk cannot be that pad:
    // it asks for children the fetch set has not asked for, and the two sets then share nothing,
    // so nothing loads. The pad is time-in-saddle instead: a tile that has left the fetch set
    // stays until the eye has travelled past it.
    for (const k of [...this.sticky.keys()]) {
      if (!this.held.has(k) || wantKeys.has(k)) this.sticky.delete(k)
    }
    for (const k of this.held.keys()) {
      if (wantKeys.has(k)) continue
      this.sticky.set(k, (this.sticky.get(k) ?? 0) + this.lastMoved)
    }
    const dropNow = drop.filter((k) => (this.sticky.get(k) ?? HYSTERESIS_M) >= HYSTERESIS_M)

    // A tile that something finer or coarser is to replace stays until that is here, or the terrain
    // shows a hole for the length of a fetch.
    const missing = load.filter((t) => !this.failed.has(tileKey(t)))
    for (const k of dropCovered(dropNow, missing)) this.release(k)

    // The budget bounds the HELD set at the moment diff() ran. Tiles in flight are not in it yet,
    // so issuing every wanted load would sail past the ceiling and only come back under it on the
    // next update — a jump-cut to a new part of the world would spike well over. Count what is
    // already in the air against the same budget.
    for (const k of [...heldFor.keys()]) if (!this.held.has(k)) heldFor.delete(k)
    const room = roomFor(heldFor, new Set(drop), this.pending.size * this.typicalBytes, this.o.budgetBytes)
    for (const k of room.now) this.release(k)
    let free = room.free
    // NEAREST FIRST. `diff` returns the wanted set in the selector's walk order, which is
    // coarse-to-fine and leaves the tile under the eye near the end. The byte budget then fills
    // from the front, and the one tile the camera is standing on was the tile that never loaded:
    // its parent stood there for good, and a parent samples every ~100 m, so on a slope it rose
    // metres above the road, rail and grass laid on the 2 m surface (Rich, 2026-10-07). Order by
    // distance so the ground under the eye is fetched first and the far coarse ring waits.
    // nearest to the FOCUS first — ahead of the car by a few seconds of travel when it is moving
    // (scene.ts updateNear) — so the tiles the car is about to reach land before the ones beside it
    // — and with the travel cone (lod/travelcone.ts): the tile under the eye first (it covers the
    // eye, so its cone distance is zero or less), then the tiles ahead by how soon they are reached,
    // the tiles beside and behind last, however near they are.
    const fx = this.view?.focusX ?? eyeX, fz = this.view?.focusNorth ?? eyeZ
    const travel = this.view?.cone
    const order = load
      .map((t) => {
        const p = this.place(t)
        if (this.always.has(tileKey(t))) return { t, d: -Infinity }
        return { t, d: travel ? coneDistance(p.x - eyeX, p.z - eyeZ, p.radius, travel) : Math.hypot(p.x - fx, p.z - fz) }
      })
      .sort((a, b) => (a.d === b.d ? 0 : a.d - b.d))
    for (const { t, d } of order) {
      const k = tileKey(t)
      if (this.pending.size >= this.o.maxPending) break
      if (d > -Infinity && this.typicalBytes > free) break
      if (this.pending.has(k) || this.held.has(k) || this.failed.has(k)) continue
      this.fetch(k)
      free -= this.typicalBytes
    }
  }

  private fetch(k: string) {
    const e = this.entries.get(k)
    if (!e || e.empty) return
    const ac = new AbortController()
    this.pending.set(k, ac)
    loadPyrTile(this.o.base, this.o.index, e, this.o.anchor, ac.signal, this.o.maxVerts)
      .then(async (tile) => {
        // Seen from the air a tile comes with its picture or not yet: what it replaces is still there, and
        // bare it was a square of olive among photographs. The finest level does not wait, for things stand on it,
        // but where it runs out past the map.
        let early: THREE.Texture | null = null
        const coarse = tile && (tile.z < this.o.index.zmax || e.edge)
        const wait = coarse ? (this.o.textureFor?.(tile) ?? null) : null
        if (wait && !this.disposed) early = await new Promise<THREE.Texture | null>((ok) => {
          const t = loadBakedTexture('', wait, this.o.renderer, () => ok(t), () => ok(null))
          setTimeout(() => ok(null), 15000)
        })
        this.pending.delete(k)
        if (this.disposed) early?.dispose()
        // An `empty` tile resolves null. It exists so quad closure can see the quad is complete;
        // there is nothing to draw and nothing to hold.
        if (!tile || this.disposed) {
          // null is an empty marker. Remember it so the next update does not spend a slot on it.
          if (!tile && !this.disposed) this.failed.add(k)
          return
        }
        const geo = this.o.geometryFor(tile)
        const mat = this.o.materialFor(tile)
        const uv = geo.getAttribute('uv') as THREE.BufferAttribute
        // rows and columns of the grid: the uv's first run is one row
        let cols = 1
        while (cols < uv.count && uv.getY(cols) === uv.getY(0)) cols++
        const rows = tile.grid?.rows ?? uv.count / cols
        const wall = new RimWall(geo, cols, rows)
        const lattice: Lattice = { pos: (geo.getAttribute('position') as THREE.BufferAttribute).array, uv: (geo.getAttribute('uv') as THREE.BufferAttribute).array, cols, rows }
        const mesh = new THREE.Mesh(geo, mat)
        mesh.name = `pyr:${k}`
        // Finer tiles draw first. A parent that is only covering an empty quadrant then fails the
        // depth test where a child already wrote the ground, instead of shading that ground again.
        mesh.renderOrder = -tile.z
        mesh.visible = this.farOn || !e.far
        this.o.group.add(mesh)
        this.o.set.add(tile)
        this.o.onTile?.(tile)
        const held: Held = { tile, mesh, geo, mat, photo: null, compressed: false, lattice, wall }
        this.held.set(k, held)
        this.loads++
        this.paint(held)
        // a child arriving cuts the coarse ground over it; a parent arriving late is born cut
        this.seat(tile)
        const dress = (tex: THREE.Texture) => {
          const compressed = !!(tex as unknown as { isCompressedTexture?: boolean }).isCompressedTexture
          tex.anisotropy = 8
          if (!compressed) {
            // only the jpg needs mips generated; the twin brought its own and asking three for
            // more drops them (loadBakedTexture already set generateMipmaps = false on it)
            tex.generateMipmaps = true
            tex.minFilter = THREE.LinearMipmapLinearFilter
          }
          tex.needsUpdate = true
          held.photo = tex
          held.compressed = compressed
          this.photos++
          if (compressed) this.compressed++
          mat.map = tex
          mat.color.setRGB(1, 1, 1)
          // A MAP ARRIVING IS A NEW PROGRAM, and three does not notice by itself: `USE_MAP` is
          // compile-time, and r185's renderer re-checks fog, env map, clipping, skinning … but
          // not whether a map appeared. A tile that drew once bare (it is in the scene from the
          // moment its pack lands, the photo comes after) kept its bare program and stayed pale
          // with the photo bound to it — measured on dc-metro in the place editor, 2026-10-10:
          // 26 of 27 held tiles had `map` set and drew bare until `needsUpdate` was raised.
          mat.needsUpdate = true
          this.paint(held)
        }
        if (early) dress(early)
        // The walk bails when the eye has not moved, which is correct for the selection and wrong
        // for the queue: a car parked at the spawn would take one batch of tiles and then leave
        // the rest of the ground to the coarse overview, which stands up through the road.
        this.pump()
        const choice = wait ? null : (this.o.textureFor?.(tile) ?? null)
        if (choice) {
          // The ktx2 twin when the bake made one, the jpg otherwise — and the jpg if the twin
          // fails, inside the loader. A ktx2 carries its mip chain and uploads as blocks: the
          // frame it first draws pays no decode and no mipmap pass, which on the jpg path was
          // the 10–12 ms `render` frame of docs/dev/specs/PERF-RIG.md. The compressed texture cannot be
          // flipped on upload, so the bake writes it bottom-up (ktx2.py) to match the jpg's
          // flipY — measured, not assumed: probes/bakephases.mjs --phase ktx2.
          const tex = loadBakedTexture('', choice, this.o.renderer, () => {
            if (this.disposed || this.held.get(k) !== held) {
              tex.dispose()
              return
            }
            dress(tex)
          })
        }
        // running mean, so the budget learns this bake's real cost rather than trusting the seed
        this.typicalBytes += (tile.bytes - this.typicalBytes) / Math.min(this.loads, 32)
      })
      .catch((err) => {
        this.pending.delete(k)
        if (ac.signal.aborted || this.disposed) return
        // A tile that will not load is a gap covered by its parent, which strict
        // child-replaces-parent guarantees is still resident. Remember it so we do not spin.
        this.failed.add(k)
        this.errors++
        if (this.errors <= 3) console.warn(`pyramid: ${k} failed to load — parent stands in`, err)
        this.pump()
      })
  }

  private release(k: string) {
    const h = this.held.get(k)
    if (!h) return
    this.o.group.remove(h.mesh)
    h.geo.dispose()
    h.photo?.dispose()
    h.mat.map = null
    h.mat.dispose()
    this.o.set.remove(k)
    this.held.delete(k)
    this.drops++
    this.seat(h.tile)
  }

  /**
   * A tile came or went: say which level is on top now, and stand every wall that touches its square
   * on whatever lies next door. A wall far from it has the neighbours it had.
   */
  private seat(changed: TileId) {
    const tiles = [...this.held.values()]
    this.cover.set(tiles.map((h) => h.tile), changed)
    const [ax, ay, ak] = this.cover.square(changed)
    for (const h of tiles) {
      const [cx, cy, k] = this.cover.square(h.tile)
      if (cx > ax + ak || cx + k < ax || cy > ay + ak || cy + k < ay) continue
      h.wall.seat((u, v) => this.beside(h, cx, cy, k, u, v))
    }
  }

  /** the finest tiles now held: along the streams visuals/streamground.ts draws parts of them itself */
  *leaves(): Generator<{ key: string; mesh: THREE.Mesh; geo: THREE.BufferGeometry; lattice: Lattice; wall: RimWall }> {
    for (const [key, h] of this.held) if (h.tile.z === this.o.index.zmax) yield { key, mesh: h.mesh, geo: h.geo, lattice: h.lattice, wall: h.wall }
  }

  /** the height of the ground as drawn at a place in cells (lod/sheetcover.ts), or null where no tile is; `redrawn` has the last word on a finest tile */
  drawnAt(cx: number, cy: number, redrawn?: (tile: string, u: number, v: number, coarse: number) => number): number | null {
    const z = this.cover.levelAt(cx, cy)
    if (z < 0) return null
    const s = 2 ** (this.cover.zmax - z), x = (cx + this.cover.x0) / s, y = (cy + this.cover.y0) / s
    const k = `${z}/${Math.floor(x)}/${Math.floor(y)}`, h = this.held.get(k), u = x - Math.floor(x), v = y - Math.floor(y)
    if (!h) return null
    const drawn = latticeHeight(h.lattice, u, v)
    return redrawn && z === this.cover.zmax ? redrawn(k, u, v, drawn) : drawn
  }

  /** the drawn height next door to a tile's edge at (u, v), or null where no tile is */
  private beside(h: Held, cx: number, cy: number, k: number, u: number, v: number): number | null {
    // half a thousandth of a cell outside: across the edge, in the neighbour's own square
    const e = 5e-4
    const qx = cx + u * k + (u <= 0 ? -e : u >= 1 ? e : 0), qy = cy + v * k + (v <= 0 ? -e : v >= 1 ? e : 0)
    const z = this.cover.levelAt(qx, qy)
    if (z < 0) return null
    const s = 2 ** (this.cover.zmax - z)
    const nx = Math.floor((qx + this.cover.x0) / s), ny = Math.floor((qy + this.cover.y0) / s)
    const n = this.held.get(`${z}/${nx}/${ny}`)
    if (!n || n === h) return null
    return latticeHeight(n.lattice, (qx + this.cover.x0) / s - nx, (qy + this.cover.y0) / s - ny)
  }

  /** Show the ground that is no part of the map, or leave it out. */
  setFar(on: boolean) {
    this.farOn = on
    for (const [k, h] of this.held) h.mesh.visible = on || !this.entries.get(k)?.far
  }
  get far(): boolean { return this.farOn }

  /** Turn the legend tint on. The colour is applied in the terrain shader, not as a material multiply. */
  setTint(on: boolean) {
    this.tintOn = on
    for (const h of this.held.values()) this.paint(h)
  }

  /**
   * One swatch per level the bake has, finest first. The colour is the same one `setTint` puts
   * on the mesh, so the legend and the ground cannot disagree.
   */
  legend(): { color: string; text: string }[] {
    const { zmin, zmax } = this.o.index
    const lat = this.o.anchor.lat
    const levels = this.counts.levels
    const rows: { color: string; text: string }[] = []
    for (let z = zmax; z >= zmin; z--) {
      const edge = tileMetres(z, lat).ns
      const size = edge >= 1000 ? `${(edge / 1000).toFixed(edge >= 10000 ? 0 : 1)} km` : `${Math.round(edge)} m`
      rows.push({ color: levelColor(z, zmin, zmax), text: `z${z} · ${size} · ${levels[z] ?? 0}` })
    }
    return rows
  }

  private paint(h: Held) {
    const on = h.mat.userData.lodOn as { value: number } | undefined
    const tint = h.mat.userData.lodTint as THREE.Color | undefined
    if (!on || !tint) return
    on.value = this.tintOn ? 1 : 0
    if (this.tintOn) tint.set(levelColor(h.tile.z, this.o.index.zmin, this.o.index.zmax))
  }

  /**
   * Finest tile the last selection asked for whose footprint contains this point.
   * Null when nothing wanted covers it. Finer than whatever is resident when the leaf
   * has been asked for and has not arrived yet.
   */
  wantedZ(eyeX: number, eyeZ: number): number | null {
    let best: number | null = null
    for (const t of this.lastWant) {
      const p = this.place(t)
      if (Math.hypot(p.x - eyeX, p.z - eyeZ) > p.radius) continue
      if (best === null || t.z > best) best = t.z
    }
    return best
  }

  /**
   * What the performance panel prints about the stream.
   *
   * The tile is the finest one actually resident under the eye — a coarse id there means the
   * leaf has not arrived and the ground you see is the parent. Leaf held can exceed the view:
   * tiles you have driven past stay until you are well clear of them.
   */
  hudLines(eyeX: number, eyeZ: number): string[] {
    const here = this.o.set.tileAt(eyeX, eyeZ)
    const zmax = this.o.index.zmax
    const counts = this.counts
    let leafHeld = 0
    for (const h of this.held.values()) if (h.tile.z === zmax) leafHeld++
    let leafWanted = 0
    for (const t of this.lastWant) if (t.z === zmax) leafWanted++
    const id = here ? `z${here.z} ${here.x}/${here.y}` : 'none'
    const leaf = here && here.z < zmax ? ` · under z${zmax}` : ''
    const photo = here && !this.held.get(`${here.z}/${here.x}/${here.y}`)?.photo ? ' · no photo' : ''
    const levels = Object.keys(counts.levels)
      .map(Number)
      .sort((a, b) => a - b)
      .map((z) => `z${z}:${counts.levels[z]}`)
      .join(' ')
    return [
      `tile ${id}${leaf}${photo}`,
      `leaf ${leafHeld} held · ${leafWanted} in view · ${this.held.size} tiles · pend ${this.pending.size}`,
      levels,
    ]
  }

  get counts() {
    let bytes = 0
    for (const h of this.held.values()) bytes += h.tile.bytes
    const levels: Record<number, number> = {}
    let photosHeld = 0
    let compressedHeld = 0
    for (const h of this.held.values()) {
      levels[h.tile.z] = (levels[h.tile.z] ?? 0) + 1
      if (h.photo) photosHeld++
      if (h.compressed) compressedHeld++
    }
    // `photos`/`compressed` count arrivals over the run; `photosHeld`/`compressedHeld` are the
    // resident set now — the pair a probe reads to say whether the ktx2 path is the one running
    return { held: this.held.size, pending: this.pending.size, bytes, levels, loads: this.loads, drops: this.drops, errors: this.errors, photos: this.photos, compressed: this.compressed, photosHeld, compressedHeld }
  }

  dispose() {
    this.disposed = true
    for (const ac of this.pending.values()) ac.abort()
    this.pending.clear()
    for (const k of [...this.held.keys()]) this.release(k)
    this.cover.dispose()
  }
}
