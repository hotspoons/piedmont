// A drawn boundary → a site definition the bake already accepts.
//
// There is no new format here and that is the point. `bake/sites.json` is a JSON array
// of dicts; `cmd_fetch` picks by `slug` and hands the whole dict to `network.fetch_site`, which
// reads `lat`, `lon`, `radius_m`, `primary`, and either `all_streets` or `roads`. A world drawn in
// the editor is one of those dicts with extra keys. `boundary` is the bake: when it is present the
// network stage clips roads, imagery and the region to it. `created`
// and `source` — so the thing the editor writes is the thing a person could have typed.
//
// WHAT A BOUNDARY IS, EXACTLY. When the world has one, `network.selection_polygon` is the clip:
// the road query is that shape's box, ways outside the polygon are dropped, and the region's
// imagery is the polygon rather than the square around the circle that contained it. `circleFor`
// still supplies the centre and `radius_m` the site file has always stored. A world with no
// boundary is still a centre and a radius.
//
// AND `radius_m` IS A HALF-WIDTH. The name is wrong at the source — network.py's docstring says
// "every drivable way in the radius" and its error says "within {R} m", and a square of side 2R is
// 4/π = 1.27× the area both of those imply. Confirmed with the orchestrator on 2026-09-22, who
// owns network.py and is fixing the documentation rather than the behaviour: clipping to the
// circle to make the name honest would silently shrink every site already baked, and
// crofton-crownsville's eighteen hand-chosen roads were picked against the square's reach.

import { menuWrong } from './menu.mjs'
import { circleFor, haversineM, lengthM, pointInRing, slugify } from './geo.mjs'
import { FLIGHTS, WEATHERS, upkeepWrong } from './vocab.mjs'

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/

/**
 * A half-width the bake will survive, and what to say about a big one.
 *
 * Every source scales with AREA — Overpass, the DEM tiles, NAIP, and worst of all the lidar
 * octree — and an unsharded bake takes a square of side 2r, so doubling this quadruples the work.
 * Above `WARN_M` the editor states the area rather than silently accepting it.
 *
 * THERE IS NO MAXIMUM ANY MORE. There used to be a `MAX_M = 20000` half-width refusal ("bake it in
 * pieces") from when one Job owned the whole bbox. The runner shards a world automatically now
 * (runs.mjs `#shouldShard`: above `shardAboveM` it fans plan → N shard Jobs → finalize, in blocks
 * of at most `shardSideM`), so the pieces are the runner's to choose and the ceiling is the volume
 * and the scheduler, not this file. What is left is the cost: when a world is big enough that the
 * runner will shard it, the warning names the grid it becomes so the hours are not a surprise.
 *
 * The warning used to compare against a named world that shipped in the image. It no longer does,
 * on both counts: the image ships empty, so the comparison was to something the reader had never
 * seen, and an area in km² is a fact about their own bake instead of trivia about someone else's.
 */
export const MIN_M = 150
export const WARN_M = 4000

/**
 * The grid the sharded runner would cut a world into, for the size warning. A mirror of
 * `piedmont_bake.shards.partition` for the square an un-shaped world bakes: blocks of at most
 * `shardSideM` a side, merged on the longer axis until there are no more than `maxShards`.
 */
export function shardPlan(radius_m, sharding = {}) {
  const sideM = Number(sharding.shardSideM) > 0 ? Number(sharding.shardSideM) : 10000
  const cap = Number(sharding.maxShards) > 0 ? Number(sharding.maxShards) : 36
  const span = Math.max(1, 2 * radius_m)
  let nx = Math.max(1, Math.ceil(span / sideM))
  let ny = nx
  while (nx * ny > cap) {
    if (nx > 1 && nx <= ny) nx--
    else if (ny > 1) ny--
    else break
  }
  return { nx, ny, count: nx * ny, sideM: span / Math.max(1, Math.min(nx, ny)) }
}

export const CLOSED_ROADS = ['open', 'as_mapped']

/**
 * `sharding` is the runs config (`runs.cfg`): `shardAboveM`, `shardSideM`, `maxShards`. Optional —
 * a caller that does not know it (a test, the probe) still validates, just without the shard count.
 */
export function validate(world, sharding = {}) {
  const errors = []
  const warnings = []
  if (!SLUG_RE.test(world.slug ?? '')) errors.push('slug must be lower-case letters, digits and hyphens, 2–48 characters')
  if (!Number.isFinite(world.lat) || Math.abs(world.lat) > 85) errors.push('lat must be a number within ±85')
  if (!Number.isFinite(world.lon) || Math.abs(world.lon) > 180) errors.push('lon must be a number within ±180')
  const r = Number(world.radius_m)
  if (!Number.isFinite(r) || r < MIN_M) errors.push(`radius_m must be at least ${MIN_M} m`)
  else if (r > WARN_M) {
    const km2 = ((r * 2 / 1000) ** 2).toFixed(0)
    const above = Number(sharding.shardAboveM)
    if (Number.isFinite(above) && above > 0 && r > above) {
      const p = shardPlan(r, sharding)
      warnings.push(
        `${km2} km² to bake — ${(r * 2 / 1000).toFixed(0)} km across, cut into ${p.count} block${p.count === 1 ? '' : 's'} of about ${(p.sideM / 1000).toFixed(0)} km and baked in parallel. Every source scales with area and the lidar and surface stages are the long poles — expect many hours.`,
      )
    } else {
      warnings.push(`${km2} km² to bake — every source scales with area, so expect hours`)
    }
  }

  if (world.kind === 'network') {
    const roads = world.roads ?? []
    if (!world.all_streets && !roads.length) errors.push('pick at least one road, or choose Every street')
    if (!world.primary) errors.push('a spine road is required')
    if (!world.all_streets && world.primary && !roads.includes(world.primary)) errors.push(`spine "${world.primary}" is not in the roads list`)
  } else if (world.kind === 'route') {
    // A route is several long roads bounded to a region (`refs` + a `clip` ring). It is not a
    // second kind of world to the bake: `_resolve_route` turns it into the same network site, so
    // the checks here are only the ones that would stop the resolve (no roads, a spine not among
    // them). The clip ring is optional — with none, `routes.clip_polygon` falls back to `boundary`.
    const refs = world.refs ?? []
    if (!refs.length) errors.push('pick at least one route')
    if (world.primary && !refs.includes(world.primary)) errors.push(`spine "${world.primary}" is not in the route list`)
    const ring = world.clip ?? world.boundary ?? []
    if (ring.length && ring.length < 3) errors.push('a route region needs at least three points')
  } else if (world.kind) {
    errors.push(`unknown kind "${world.kind}" — this editor makes network and route sites`)
  }
  /*
   * WHICH TEXTURES THIS WORLD USES, by role.
   *
   * Rich, 2026-09-28: the texture library should be "configurable per world with defaults". So a
   * world names a material id for each surface role it cares about, and says nothing about the
   * rest — an absent role means the viewer's default, which is what makes this additive rather
   * than a thing every world must now fill in.
   *
   * Ids are NOT validated against the library here. The library lives on the asset service, which
   * a world definition must be writable without: a definition is a few hundred bytes of JSON that
   * moves between machines, and refusing to save one because a texture service is down would make
   * the two hard-coupled for no gain. The viewer falls back per role when an id is missing, and
   * the editor's picker only offers ids that exist.
   */
  if (world.surfaces != null) {
    const S = world.surfaces
    if (typeof S !== 'object' || Array.isArray(S)) errors.push('surfaces must be an object of role -> material id')
    else {
      for (const [role, id] of Object.entries(S)) {
        if (!SURFACE_ROLES.includes(role)) errors.push(`surfaces.${role} is not a surface role — one of ${SURFACE_ROLES.join(', ')}`)
        else if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) errors.push(`surfaces.${role} must be a material id`)
      }
    }
  }

  // roads closed for works: drawn open where the survey shows a road (bake/closedroads.py), or not at all
  if (world.closed_roads != null && !CLOSED_ROADS.includes(world.closed_roads)) errors.push(`closed_roads must be one of ${CLOSED_ROADS.join(', ')}`)

  // the look a published world opens with: a style palette, a season, and the water level (the
  // waterworld knob). Optional, every field; anything else is left to the viewer's defaults.
  if (world.look != null) {
    const L = world.look
    if (typeof L !== 'object') errors.push('look must be an object')
    else {
      if (L.style != null && !STYLES.includes(L.style)) errors.push(`look.style must be one of ${STYLES.join(', ')}`)
      if (L.season != null && !SEASONS.includes(L.season)) errors.push(`look.season must be one of ${SEASONS.join(', ')}`)
      if (L.flights != null && !FLIGHTS.includes(L.flights)) errors.push(`look.flights must be one of ${FLIGHTS.join(', ')}`)
      if (L.weather != null && !WEATHERS.includes(L.weather)) errors.push(`look.weather must be one of ${WEATHERS.join(', ')}`)
      if (L.upkeep != null && upkeepWrong(L.upkeep)) errors.push(`look.upkeep ${upkeepWrong(L.upkeep)}`)
      if (L.menu != null && menuWrong(L.menu)) errors.push(`look.menu ${menuWrong(L.menu)}`)
      if (L.relief != null && !(Number.isFinite(L.relief) && L.relief >= 0.25 && L.relief <= 10)) errors.push('look.relief must be a number between 0.25 and 10 (terrain exaggeration, 1 = as measured)')
      if (L.water_level_m != null && !(Number.isFinite(L.water_level_m) && L.water_level_m >= -100 && L.water_level_m <= 1000)) errors.push('look.water_level_m must be a number between -100 and 1000 (metres NAVD88 / above the ellipsoid)')
      // the ids are the game's own table (apps/game/src/game/modes/registry.ts) and are not repeated
      // here: one the game does not know turns nothing off
      if (L.modes != null) {
        if (typeof L.modes !== 'object' || Array.isArray(L.modes)) errors.push('look.modes must be an object of mode id -> true or false')
        else for (const [id, on] of Object.entries(L.modes)) if (!/^[a-z][a-z0-9-]{0,31}$/.test(id) || typeof on !== 'boolean') errors.push(`look.modes: "${id}" must be a mode id set to true or false`)
      }
      // what a driver with nothing in hand has to shoot with, and whether aircraft shoot (game/powers/armout.ts)
      if (L.numbers != null) {
        const all = typeof L.numbers === 'object' && !Array.isArray(L.numbers) ? Object.entries(L.numbers) : [['', NaN]]
        // (which there are and how far they go is the engine's to say: it cuts one to its range and tells of one it has not)
        if (all.some(([k, v]) => !/^[a-z][\w-]*\.\w+$/i.test(k) || !Number.isFinite(v))) errors.push("look.numbers must be numbers under the names the engine's tuning panel has for them, as { 'steep.most': 60, 'aircraft.harm': 0 }")
      }
      if (L.arms != null) {
        const { hand, aircraft, ...rest } = typeof L.arms === 'object' && !Array.isArray(L.arms) ? L.arms : { bad: 1 }
        if (Object.keys(rest).length) errors.push('look.arms must be { hand, aircraft } and nothing else')
        if (hand != null && !SIDEARMS.includes(hand)) errors.push(`look.arms.hand must be one of ${SIDEARMS.join(', ')}`)
        if (aircraft != null && typeof aircraft !== 'boolean') errors.push('look.arms.aircraft must be true or false')
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings }
}
/**
 * The surfaces a world draws, by role.
 *
 * These are the things the bake produces geometry for and the viewer has to texture. A world may
 * override any of them and need not mention any: the list is the vocabulary, not a requirement.
 */
export const SURFACE_ROLES = ['road', 'shoulder', 'sidewalk', 'paving', 'ground_cover', 'verge']

/** what a world may put in the hand of a driver who carries nothing (apps/game/src/game/powers/armout.ts) */
export const SIDEARMS = ['pistol', 'rifle', 'shotgun']

/** the palettes the viewer has (apps/game/src/style.ts) and the four seasons */
export const STYLES = ['realistic', 'fantasy']
export const SEASONS = ['winter', 'spring', 'summer', 'autumn']

/**
 * Build a definition from what the editor drew.
 *
 * `roads` (names picked on the map) and `all_streets` are alternatives. Naming roads is worth
 * doing only for a handful of specific ones: measured on a 9 km site, a list of 18 named roads
 * drew 18 of the 10 593 drivable ways in that extract, so nearly all the street furniture built
 * from OSM had nothing to attach to. `all_streets` is the default.
 */
export function fromDraw({ slug, name, boundary, centre, radius_m, primary, roads, refs, clip, cuts, kind, all_streets = true, region, note, look, surfaces, closed_roads }) {
  const ring = (boundary ?? []).map(toPoint)
  const circle = ring.length >= 3 ? circleFor(ring) : null
  const lat = centre?.lat ?? circle?.lat
  const lon = centre?.lon ?? circle?.lon
  const r = radius_m ?? circle?.radius_m
  const isRoute = kind === 'route'
  const world = {
    slug: slugify(slug ?? name ?? ''),
    // THE NAME IS THE THING SOMEBODY TYPED, and the slug is derived from it (Rich, 2026-09-28:
    // "name should be name, slug should be auto-derived from it"). Kept separately because the
    // derivation loses information nobody should have to retype — "Crofton Triangle" and
    // "crofton-triangle" are not the same string, and the first is what belongs on a label.
    name: String(name ?? slug ?? '').trim() || slugify(slug ?? name ?? ''),
    kind: isRoute ? 'route' : 'network',
    lat: round6(lat),
    lon: round6(lon),
    radius_m: Math.round(r ?? 0),
    primary: primary ?? null,
    photos: [],
    heading_deg: null,
  }
  if (isRoute) {
    // `refs` is what the bake's `_resolve_route` reads; `clip` bounds it to a region (a ring drawn
    // on the map, or the current view). `cuts` is the per-ref trim: the two WGS84 points that bound
    // the stretch to keep, which `routes.trim_line` projects onto the bake's own chain of that ref.
    world.refs = [...new Set(refs ?? roads ?? [])]
    // kept even when it is too short: `validate` is where a bad ring is refused, and dropping it
    // here would turn "this route has no region" into a bake-time "no clip ring" instead
    if (clip && clip.length) world.clip = clip.map((p) => [round6(p[0]), round6(p[1])])
    if (cuts && typeof cuts === 'object' && Object.keys(cuts).length) world.cuts = cuts
    world.all_streets = false
  } else if (all_streets) {
    world.all_streets = true
  } else {
    world.roads = [...new Set(roads ?? [])]
  }
  if (closed_roads != null && closed_roads !== 'open') world.closed_roads = closed_roads
  if (region) world.region = region
  if (note) world.note = note
  if (look && typeof look === 'object') {
    const L = {}
    if (look.style) L.style = look.style
    if (look.season) L.season = look.season
    if (look.weather) L.weather = look.weather
    if (look.flights) L.flights = look.flights
    if (look.upkeep != null && look.upkeep !== '') L.upkeep = look.upkeep
    if (look.menu != null && look.menu !== '') L.menu = look.menu
    if (Number.isFinite(look.water_level_m)) L.water_level_m = Number(look.water_level_m)
    if (Number.isFinite(look.relief) && Number(look.relief) !== 1) L.relief = Number(look.relief)
    // kept as they came, so that `validate` refuses a bad one; an empty choice is no choice
    if (look.modes != null && !(typeof look.modes === 'object' && !Object.keys(look.modes).length)) L.modes = look.modes
    if (look.numbers != null && !(typeof look.numbers === 'object' && !Object.keys(look.numbers).length)) L.numbers = look.numbers
    if (look.arms != null && !(typeof look.arms === 'object' && !Object.keys(look.arms).length)) L.arms = look.arms
    if (Object.keys(L).length) world.look = L
  }
  // only the roles that were actually chosen: an empty object would say "this world overrides
  // nothing" in a way that reads like "this world was configured", and they are not the same
  if (surfaces && typeof surfaces === 'object') {
    const S = {}
    for (const role of SURFACE_ROLES) if (surfaces[role]) S[role] = surfaces[role]
    if (Object.keys(S).length) world.surfaces = S
  }
  if (ring.length >= 3) world.boundary = ring.map((p) => [round6(p.lon), round6(p.lat)])
  world.source = 'world-editor'
  world.created = new Date().toISOString()
  return world
}

/**
 * Which of the ways on screen the bake would take for this world, and how much road that is.
 *
 * Two filters, and they are different questions:
 *   * `inSquare` — what the bake's own query box would return. This is the honest answer and the
 *     number the editor shows, because the bake does not clip to a circle or to a polygon.
 *   * `inBoundary` — what fell inside the drawn shape. Shown beside it so a person can see how
 *     much extra the square drags in, which is the whole argument for redrawing tighter.
 * A way counts if ANY of its vertices is inside, which is how a chain that crosses the edge is
 * counted by the bake too (it queries by bbox, keeps the geometry it is given, then drops chains
 * under MIN_CHAIN_M).
 */
export function selectWays(ways, { centre, radius_m, boundary }) {
  const ring = (boundary ?? []).map(toPoint)
  const halfLat = radius_m / 111132.0
  const halfLon = radius_m / (111412.84 * Math.max(0.05, Math.cos((centre.lat * Math.PI) / 180)))
  const inSquare = []
  const inBoundary = []
  for (const w of ways) {
    let sq = false
    let bd = false
    for (const [lon, lat] of w.line) {
      if (!sq && Math.abs(lat - centre.lat) <= halfLat && Math.abs(lon - centre.lon) <= halfLon) sq = true
      if (!bd && ring.length >= 3 && pointInRing(ring, { lon, lat })) bd = true
      if (sq && (bd || ring.length < 3)) break
    }
    if (sq) inSquare.push(w)
    if (bd) inBoundary.push(w)
  }
  const idents = new Map()
  for (const w of inSquare) {
    const e = idents.get(w.ident) ?? { ident: w.ident, ways: 0, metres: 0, highway: w.highway }
    e.ways++
    e.metres += lengthM([w.line.map(([lon, lat]) => ({ lon, lat }))])
    idents.set(w.ident, e)
  }
  return {
    square: { ways: inSquare.length, metres: Math.round(lengthM(inSquare.map((w) => w.line.map(([lon, lat]) => ({ lon, lat }))))) },
    boundary: ring.length >= 3 ? { ways: inBoundary.length, metres: Math.round(lengthM(inBoundary.map((w) => w.line.map(([lon, lat]) => ({ lon, lat }))))) } : null,
    idents: [...idents.values()].map((e) => ({ ...e, metres: Math.round(e.metres) })).sort((a, b) => b.metres - a.metres),
  }
}

/** The longest named road in the selection — the default primary, and a sane one. */
export function suggestPrimary(selection) {
  const named = selection.idents.filter((i) => i.ident && i.ident !== '«unnamed»')
  return named.length ? named[0].ident : null
}

/** How far a world's centre moved, for the UI to warn that a re-bake is a different place. */
export function centreMoveM(a, b) {
  return Math.round(haversineM({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon }))
}

const toPoint = (p) => (Array.isArray(p) ? { lon: p[0], lat: p[1] } : p)
const round6 = (v) => (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : v)
