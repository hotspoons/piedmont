// Build a three.js scene from a site manifest. World frame: X = east, Y = up (metres NAVD88),
// Z = south — i.e. (x, y, z)_site -> (x, z, -y)_three, right-handed with Y up so nothing in
// three's camera/controls code has to be told about Z-up.
import { leaveOutOfWater } from '../visuals/unmirrored'
import { NodeRoads, byPrecedence, joinsSpine } from './junctionrank'
import * as THREE from 'three'
import { bloomOn, setBloom, upkeepNow, upkeepVersion } from '../visuals/upkeep'
import { localAmount, placeOf, UpkeepField } from './upkeep'
import { Strays } from './strays'
import { Litter } from './litter'
import { inside } from './polygon'
import { VegCover } from '../lod/vegmask'
import { landuseZone, zoneOfRoad } from './zoning'
import * as T from '../tuning'
import { frameIdle, scaledMs } from './streamscale'
import { Anchor } from '@apex/engine/geo/wgs84'
import { RasterFrame } from '@apex/engine/geo/raster'
import { makeSplatFading, type SplatMaskUniforms } from '../visuals/splatmask'
import { installRoadClip, RoadCover } from '../visuals/roadcover'
import { RimWall, SHEET_PARS } from '../lod/sheetcover'
import { bankGeometrySteps } from './banks'
import { ImageryStream, PyramidSet, TileSet, loadTiles } from '../lod/tiles'
import { PyramidStream } from '../lod/pyramidstream'
import { NEAR_CUT_PARS, SEA_PARS, joinIndex, loadOuter, nearRows, tilePhoto } from './outerground'
import { OPEN_CONE, coneDistance, type TravelCone } from '../lod/travelcone'
import type { GridArrays } from '../lod/gridarrays'
import { loadBakedTexture } from '../assets/textures'
import { DATA_BASE, decodeHeights, decodeScalar, dropVectorTiles, loadImage, loadVectorTile, vectorTileCacheSize, type Layer, type Manifest, type Structure, bilinear } from './site'
import { NearTrees, type TreeRecord } from './trees'
import { PlantImpostors } from '../flora/impostor'
import { plantUniforms } from '../flora/plantmaterial'
import { swardMean } from '../flora/turf'
import { SEASON_DAY } from '../flora/phenology'
import { flagMaterial } from '../visuals/flags'
import { Beds } from './beds'
import { Drives, DRIVE, type MadeDrive } from './drives'
import { classify, type Footprint } from './dressing'
import { KIT } from './dressingdraw'
import { FLOOR_PARS, FloorMap, GROUND_PASS, type Growth, Undergrowth } from '../flora/undergrowth'
import { Grass } from './grass'
import { lookOn, seasonOn, siteLook, type Season } from '../visuals/season'
import { GRASS_TYPES, GROUND_COVER, floorTexture, latLonOf, siteCover } from './groundcover'
import { loadFlora, type Flora } from './flora'
import { CROP_TYPES, buildCrops, buildCropsSteps, setCropLight, tickCrops, type CropType, type Field as CropField } from './crops'
import { ACCUM_PARS, Precipitation, WEATHER, accumUniforms, type Falling, type WeatherLook } from '../visuals/weather'
import { buildStrip, sinkUnderStrips } from './strip'
import { splitSheet } from './sheettiles'
import { blendRows, comparePrecedence, gradeRules, LEVEL_LO, MEET_REACH_M, precedenceOf, type Drape, type Precedence, type RoadRow } from './roadsurface'
import { chunkStations } from './branchchunks'
import { type StreetPart, streetParts } from './streetparts'
import { forgetTrails } from './trail'
import { Keeping, type Hold, type KeepAsk } from './keeping'
import { type Box, GIVES_WAY_DEEP, GIVES_WAY_M, GIVES_WAY_MS, LANDING_MS, LANDING_ROAD_M, ROAD_DUE_M, isRoadUnit, roadLead, landingSlice, landingTurn, rankOf, sliceFor, toBox } from './buildqueue'
import { deckRibbon, isDeck } from './overpass'
import { FLOOR_EDGE_M, MOUTH_CUT_PARS, mouthUniform, type TubeRoad } from './tunnels'
import { createTunnels, type Tunnels } from './tunnelview'
import { DryRoads } from './dryroads'
import { bridgeView } from './bridges/bridgeview'
import { bridgeSpans, doubts, isUp, onRoad, SAME_ROAD_M, STEP_UP_M, surfaceUnder, UpField, type UpStation } from './levels'
import { createBridges, liftAt, loadBridges, type BridgeItem, type Bridges, type Level } from './bridges/bridges'
import { Budget, sliceWatch, paced, Turn } from './budget'
import { CELL_M, ROUND, StationGrid } from './stationgrid'
import { Adjustments, NEUTRAL as NEUTRAL_ADJ } from './adjust'
import { buildPlacements, loadCatalog, loadPlacements } from './placements'
import { lightGrid } from '../visuals/lightgrid'
import { SiteLogos } from './logosigns'
import { loadNightSky } from './nightsky'
import { grassShift, loadGreenness, localDay, placeYear } from '../flora/greenness'
import { Interiors } from './interiors/interiors'
import { buildBuildings, buildRoadIndex, buildTiming, massMaterial, massPool, siteRule, streetLines, type TexturePool } from './buildings'
import { BANK_M, stationEdge, type Station } from './keepout'
import { branchKey, branchLanes, branchLine, branchTwoWay, branchWidthLanes, type RoadLine, type RoadRule } from './farroads'
import { still } from '../visuals/still'
import { NearReach, coveredWhole, furnitureReach, within } from './nearreach'
import { FarWorld, plainChooser, type NearPlanter } from './farworld'
import type { SiteFacts } from './buildingsites'
import { loadFacades, type FacadeRuntime } from './facadesrt'
import { loadSurfacesDoc, resolveSurfaceSets, type SurfacesDoc } from '../assets/surfacesdoc'
import { buildPower } from './power'
import { buildMast, compoundHalf } from './masts'
import { buildRetaining } from './retaining'
import { behindKerb, WalkNet } from './walks'
import { buildBarriers, buildFurniture, buildSidewalks, sidewalkCover } from './furniture'
import { urbanIndex } from './streetsection'
import { buildStreetKit } from './streetkit'
import { hash01 } from '../visuals/pavement'
import { signalClock } from './signalclock'
import { paint as roadPaint, Legs, lineCut, type Junction, buildBlades, buildCrosswalks, buildLaneArrows, buildSignals, buildStopBarsSteps, junctionPaintCut, loadJunctionFacts, type ArrowsResult, type BarsResult, type CrosswalksResult } from './intersections'
import { Channels, earthFall, SEA_DRAW_LIFT, seaOver, type SeaRule } from './channels'
import { buildParkingSteps, isPaved, parkingCover } from './parking'
import { MOUTH_AT, clipBy, mouthRise, wingAt } from './mouth'
import { CornerCover, kerbRing, kerbRun, type KerbOpts } from './kerbs'
import { Climbs, type ClimbPart } from './climb'
import { buildTreePitsSteps } from './treepits'
import { buildRoadsideSteps, type RoadsideEnv } from './roadside'
import { railRunsSteps } from './guardrail'
import { loadStreetFacts } from './streetfacts'
import { buildRoadSignsSteps, type SignedRoad } from './roadsigns'
import { signFont } from '../visuals/signface'
import { guessedHeight } from './househeight'
import { buildParkedCars, kerbSpotsSteps, type KerbEnv } from './parkedcars'
import { Pour } from './pour'
import { buildBridges, flattenSpine, loadStructureOverrides, suppressed } from './structures'
import { fillRows, stepBack, StreetTrees, URBAN } from './streettrees'
import { isKerbed, laneEnds, loadSurfaceSets, overpassMesh, pavedOffset, pavedWidth, repaintMarkings, roadMesh, roadMeshPaced, stations, taperedLanes, treesFromCanopy, type SurfaceSet, type TreeDiagnosis } from './props'
import { FootprintMask } from './footprintmask'
import { STYLE, styled, type Style } from '../visuals/style'
import { StreamGround } from '../visuals/streamground'
import { StreamRocks } from '../visuals/streamrocks'
import type { RockBox } from './streamrocks'
import { streamScale } from './streamscale'
import { dressLines, StreamBeds } from './streambed'
import { STREAM_BED } from '../visuals/streambedlook'
import { buildRocks, type RocksResult } from './rocks'
import { buildWater } from './water'
import { siteProjector } from '../game/move/siteproj'
import { relief, reliefManifest } from '../visuals/relief'
import { isBackgrounded } from './pageactive'
import { param } from '../url'

let surfaceSets: Record<string, SurfaceSet> | null = null

/**
 * THE GROUND UNDERFOOT. The terrain wears an air photo, which is a fine picture of ground from a
 * hundred metres and a grey smear from a garden: 60 cm to the pixel, with the shadows of whatever
 * stood there baked in. Close to, the photo only says WHAT the ground is (its blurred colour:
 * growing, or bare and pale) and the turf texture says what it looks like.
 */
const WHITE = new THREE.Color(1, 1, 1)
const NEAR_GROUND = /* glsl */ `
uniform float uTurfOn;
vec3 nearGround(vec3 photo, vec3 p) {
#ifdef USE_MAP
  float d = length(vViewPosition);
  float near = (1.0 - smoothstep(70.0, 240.0, d)) * uTurfOn;
  if (near <= 0.0 || vMapUv.x < -0.01) return photo;
  vec3 low = min(texture2D(map, vMapUv, 3.0).rgb * 1.7, vec3(0.75));
  float lum = dot(low, vec3(0.3, 0.55, 0.15));
  float green = (2.0 * low.g - low.r - low.b) / (2.0 * lum + 0.04);
  // paving, gravel and roofs are pale and have no green in them; anything dark is grass in shade
  float hard = smoothstep(0.05, -0.02, green) * smoothstep(0.24, 0.38, lum);
  vec3 a = texture2D(uFallback, p.xz * 0.35).rgb;
  vec3 b = texture2D(uFallback, vec2(p.x * 0.8 - p.z * 0.6, p.x * 0.6 + p.z * 0.8) * 0.083).rgb;
  vec3 turf = mix(a, a * (b / max(dot(b, vec3(0.3333)), 0.02)) * 0.5 + b * 0.5, 0.55);
  // a little of the plot's own colour, so one lawn is not the next one
  turf *= mix(vec3(1.0), clamp(low / max(lum, 0.03), 0.6, 1.5), 0.25) * mix(0.86, 1.12, smoothstep(0.05, 0.32, lum));
  vec3 grit = low * (0.82 + 0.6 * dot(a, vec3(0.5)));
  return mix(photo, mix(turf, grit, hard), near);
#else
  return photo;
#endif
}
`

/**
 * Streamed vector tiles are fetched *after* `reliefManifest(manifest)` ran at load, so a cell's
 * heights have to be exaggerated once, the first time the tile is seen. `loadVectorTile` caches the
 * parsed object, so a tile the building pump and the branch pump both reach is relieved exactly once.
 */
const relievedCells = new WeakSet<object>()
function relieveCell(files: Record<string, unknown>): void {
  if (relievedCells.has(files)) return
  relievedCells.add(files)
  reliefManifest(files as unknown as Manifest)
}

export const toWorld = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y)

/** what one `updateNear` cost, by layer, in ms */
export interface NearPerf {
  roadCover: number
  trees: number
  /** the parts of `trees`: the planter (replant + crescent pump), the near set's reseat, the far cards, the shadow casters */
  treesPlant: number
  /** inside `treesPlant`: the crescent pump, and seating what it placed (the grids, the near set, the far cards) */
  treesPump: number
  treesPatch: number
  treesNear: number
  treesFar: number
  treesShadow: number
  grass: number
  /** crops, precipitation, impostor uploads */
  other: number
  water: number
  stream: number
  pyr: number
  /** the per-level visibility pass: roads, houses, trees, grass, crops against the tile under the eye */
  lod: number
  /** the grading pump's scheduling (the units themselves run off-frame) */
  grade: number
  veg: number
  total: number
}

/** ms of work at a time while the loading screen is up: the bar still moves, and there is no frame to protect */
const LOAD_SLICE_MS = 45

export interface Site {
  manifest: Manifest
  group: THREE.Group
  layers: { imagery?: THREE.Mesh; trees?: THREE.Group; grass?: THREE.Group; crops?: THREE.Group; road: THREE.Group; horizon?: THREE.Object3D; structures: THREE.Group; spine: THREE.Group; markers: THREE.Group; placements: THREE.Group; buildings: THREE.Group; power: THREE.Group; furniture: THREE.Group; parking: THREE.Group; barriers: THREE.Group; sidewalks: THREE.Group; rocks: THREE.Group; water: THREE.Group; signals: THREE.Group; stopbars: THREE.Group; blades: THREE.Group }
  /** how many footprints were massed, and how many had a real measured height */
  /** the buildings near the player with their doors that open, and what is behind them */
  interiors: Interiors
  /** where people walk: every cell's sidewalks, crossings and paths, as the cells are built */
  walks: WalkNet
  /** litter lying about now, lines weeds may follow, and lots known (world/upkeep.ts) */
  upkeepStats: () => { litter: number; runs: number; lots: number }
  /** for probes (probes/groundcover.mjs) */
  roadCover: RoadCover | null
  buildingStats: { count: number; gabled: number; fromLidar: number; dressed: number }
  adjustments: Adjustments
  /** what stands in the world as a bridge: `list()`, `stats()`; `rebuild()` after its kind was changed */
  bridges: Bridges | null
  treeCount: number
  /** the grass field, when this site has one (probes and the HUD read `grass.counts`) */
  grass: Grass | null
  /** how long each build phase took (ms), in order — `status()` marks the boundaries */
  buildProfile: { phase: string; ms: number }[]
  /** what street furniture was placed, and how much of it had to be walked off the carriageway */
  furnitureCounts: { masts: number; signs: number; movedOffPavement: number; stillOnPavement: number; onTheLeft: number; noRoadNearby: number; armNoRoad: number }
  /** what parking was paved, and why the rest was not */
  parkingCounts: { lots: number; stalls: number; skippedOnRoad: number; skippedKind: number; islands: number; accessible: number; stops: number }
  /** guard rail, fence, wall and hedge: runs, metres and posts by kind */
  barrierCounts: Record<string, { runs: number; metres: number; posts: number }>
  /** sidewalks, kerbs and painted crossings */
  sidewalkCounts: { walks: number; crossings: number; marked: number; bars: number; metres: number; kerbFlat: number }
  /** signal junctions that cycle, and the lit lenses driving them */
  signalCounts: { junctions: number; lit: number; masts: number; phases: number }
  /** painted stop lines */
  stopBarCounts: { bars: number; metres: number; clipped: number; noRoad: number }
  /** street name blades and the corners they stand on */
  bladeCounts: { junctions: number; blades: number; truncated: number; fellBack: number; noCorner: number; atlas: string }
  /** terrain-and-data: rock instances placed per rock type, and what water was drawn (for probes) */
  rockCounts: Record<string, number>
  waterStats: { lines: number; areas: number; falls: number; length_m: number }
  /** what the junction paint drew, for probes: stop lines, ladders, lane arrows */
  junctionPaint: { bars: BarsResult['counts']; crosswalks: CrosswalksResult['counts']; arrows: ArrowsResult['counts'] }
  /** canopy height (m) above the ground at site x,y — the CHM the trees and the grass rule read */
  canopyAt: (x: number, y: number) => number
  /** what grows here: LANDFIRE classes, the FIA species mix and Daymet climate. Null on an old bake. */
  flora: Flora | null
  /** the verge and forest-floor classes this site resolved to, and whether the bake or OSM chose them */
  cover: import('./groundcover').SiteCover
  /** the tree silhouettes this site built, with the real tree each is shaped after */
  treePalette: () => { id: string; after: string; leaf: string; evergreen: boolean }[]
  /** every measured tree's silhouette, counted — the whole species assignment as a histogram */
  treeSpecies: (legacy?: boolean) => Record<string, number>
  /** how the trees were planted and replanted: cell, radius, centre, count, and whether the budget capped it */
  treePlanting: () => { count: number; cellM: number; radius: number; centre: [number, number]; capped: boolean; replants: number; lastMs: number; pending: number }
  /**
   * Why the ground within `r` metres of site (x, y north) has the trees it has: cells with canopy,
   * planted, and the rest by reason — the perf panel's tree lines. Null on a site with no trees.
   */
  treeDiagnose: (x: number, y: number, r: number) => (TreeDiagnosis & { footprints: number }) | null
  /**
   * The far-field invariant, read straight off the instance matrices: a tree the near set is
   * drawing as a MODEL must not also be drawing a CARD, unless it is inside the dissolve band.
   * `doubled` is the number that are — a flat billboard standing in a procedural tree.
   */
  /**
   * The tree LOD handover, and whether the GPU has been told about it.
   *
   * `doubled` counts cards standing in procedural models — but it is computed from the CPU array,
   * which is right even when the screen is wrong. `uploads` is the other half: `sent` lagging
   * `marked` means a write never left the process, which is the failure that looks intermittent
   * and clears on a reload.
   */
  plants: () => { near: NearTrees; under: Undergrowth; cards: PlantImpostors | null; uniforms: typeof plantUniforms } | null
  treeCards: () => { nearSet: number; cards: number; inBand: number; doubled: number; band: number; replants: number; uploads: Record<string, number | boolean> | null; near?: Record<string, number | string> }
  /** crop rows built per field, by crop type (probes read this) */
  cropRows: Record<string, number>
  /** what is falling and what has settled */
  /** what falls, and its look when the weather's state says it (visuals/weather.ts `lookOf`) */
  setWeather: (w: Falling, look?: WeatherLook) => void
  /** the weather the sky should show, including a taper that is still in progress */
  weatherLook: () => WeatherLook
  /** 0 to 1: how much of what falls does so at the height of the eye */
  setFalling: (share: number) => void
  weatherBlending: () => boolean
  weather: { current: Falling; settled: number; particles: number; wetness: number }
  /** per-frame: move the near-field tree models and the grass ring to follow the eye; fwd/pitch shape the LOD footprint */
  /** `velocity` is the eye's ground velocity (m/s) when the caller knows it (the car's); else it is read off the eye's motion */
  updateNear: (eye: THREE.Vector3, time: number, fwd?: THREE.Vector3, pitch?: number, velocity?: THREE.Vector3) => void
  /** what the last `updateNear` cost, by layer, ms — the perf panel and the bridge read it */
  nearPerf: NearPerf
  /** a knob changed: re-pick trees and re-seed grass on the next frame */
  retune: () => void
  /** the world's textures changed (World tab): the road is redrawn with them; buildings on the next load */
  setSurfaces: (doc: SurfacesDoc) => void
  /** the world's textures as loaded, for the World tab */
  surfaces: () => SurfacesDoc
  /** the building classes' facades as this load draws them (facadesrt.ts), or null for the palette */
  facades: () => FacadeRuntime | null
  /** recolour everything living */
  setSeason: (season: Season) => void
  /** dress everything that grows for a day of the year, 1 … 366 */
  setDay: (day: number) => void
  /** the share of a full summer's leaf on the trees, 0 … 1 */
  foliage: () => number
  /** the palette: realistic is the bake as measured; anything else is a place that is not this one */
  setStyle: (style: Style) => void
  /** the scene's day/night light level and colour, for the shaders that do their own lighting:
   * the grass, the crops and the tree impostors, which would otherwise glow in the dark.
   * `sun` is the real sun direction, so the grass and the fields follow the sky instead of a
   * fixed corner of it. */
  setLight: (level: number, tint: THREE.Color, sun?: THREE.Vector3) => void
  /**
   * How wet the world looks, 0…1 (weather.ts ramps it). Water lowers a surface's roughness, which
   * is the whole effect: with the sky in an environment map a wet road reflects it, and at night a
   * low roughness is what turns headlights into a long streak down the tarmac. Only the PHYSICAL
   * materials take it — the strip, the terrain and the grass already darken through the weather's
   * own shader chunk.
   */
  setWet: (wet: number) => void
  /** world-frame ground height under x,z: the fine strip near the road, the DEM beyond */
  /** With `from`, the surface under something at that height: whoever may be on a bridge or under one gives it. Without, what is on top. */
  groundAt: (x: number, z: number, from?: number) => number | null
  /** whether the terrain sheet of that pyramid level (negative: overview, horizon) is cut away there; for probes */
  terrainCut: (level: number, x: number, z: number) => boolean
  /**
   * The ground the PHYSICS should stand on at a grade-separated crossing: like `groundAt`, but it
   * follows the LOWER carriageway where one road passes over another, because a heightfield is one
   * height per column. The upper carriageway is carried by `decksNear` instead. Off a crossing the
   * two agree exactly.
   */
  physGroundAt: (x: number, z: number) => number | null
  /** is the ground there as fine as it is going to be for somebody standing on it? False until its tile has come */
  groundFine: (x: number, z: number) => boolean
  /** the water at world x, z: where its surface stands and how deep it gets; null on dry land */
  waterAt: (x: number, z: number) => { y: number; depth: number; /** a bridge is over it */ under?: boolean } | null
  /** the terrain as it is drawn there, which away from roads and streams is a coarse mesh and not `groundAt` */
  drawnAt: (x: number, z: number) => number | null
  /** m the waves stand above that surface now, as they are drawn */
  waveAt: (x: number, z: number) => number
  /** is world x, z inside a building's footprint, or within `pad` metres of one */
  insideBuilding: (x: number, z: number, pad?: number) => boolean
  /** how tall the building at world x, z is, m, whether or not it is near enough to be solid; 0 for none */
  buildingTall: (x: number, z: number) => number
  /**
   * Knows the outline of every building within `r` metres of site x, y once it is done, built or not: buildings
   * stream in, and until one has, `insideBuilding` with a pad would call its ground open.
   */
  outlines: (x: number, y: number, r: number) => Promise<void>
  /** the buildings `outlines` has asked for */
  outlined: NonNullable<Manifest['buildings']>
  /**
   * The elevated carriageways near a point as drivable trimesh ribbons in the SITE frame (x east,
   * y north, z up), keyed by carriageway — the deck colliders for `physGroundAt`'s omitted levels.
   */
  decksNear: (x: number, z: number, r: number) => { key: string; positions: Float32Array; indices: Uint32Array }[]
  /** the kerbs, planted islands and wheel stops near a point, as wheels climb them (climb.ts); `climbVersion` goes up when more are laid */
  climbsNear: (x: number, z: number, r: number) => ClimbPart[]
  climbVersion: () => number
  /** the rocks of the streams near a point that are big enough to bump into; `streamRocksVersion` goes up when others are laid */
  streamRocksNear: (x: number, z: number, r: number) => RockBox[]
  streamRocksVersion: () => number
  /** signed distance to the nearest pavement edge (negative on the pavement) */
  /** `y`: how high whoever asks is, which tells a road in a tunnel from the hill over it */
  edgeDistance: (x: number, z: number, y?: number) => number
  /** what the grass generator is told at world (x, z): -1 on pavement, a lot, a walk or air-photo paving; else metres from the nearest road. For probes. */
  /**
   * Hand the built world the seam: where a capture has taken over, it dissolves away.
   *
   * Every ordinary lit material gets the dithered discard through `onBeforeCompile`, and the
   * shaders that light themselves (grass, the tree cards, the road paint) get the uniforms
   * directly. Called once when a site's captures are attached; a site with none never calls it
   * and nothing in the built world changes at all.
   */
  setSplatMask: (u: SplatMaskUniforms) => { materials: number }
  grassRoadDistance: (x: number, z: number) => number
  /** true where grass is forbidden by a MASK rather than by the road geometry — see scene.ts */
  grassBlocked: (x: number, z: number) => boolean
  /** the full edge record at world (x, z): signed distance to the nearest pavement edge, which road (`who`, < 0 for a driveway or bulb), its surface height and along-track s. For probes. */
  edgeInfo: (x: number, z: number, exclude?: number, roadsOnly?: boolean) => { d: number; who: number; y: number; s: number; gx: number; gz: number }
  /** every carriageway whose pavement covers a point, lowest first — QA for a crossing */
  edgeLevels: (x: number, z: number) => { who: number; y: number; d: number }[]
  /** every reader's answer along each road near a point of the map (x east, y north), against the road's own height (probes/levels.mjs) */
  levelsProbe: (x: number, y: number, r: number) => { id: string; name: string | null; highway: string | null; n: number; off: Record<string, { bad: number; worst: number; at: number[] }> }[]
  /** kept (trimmed lawn) or rural (mown shoulder, tall grass) at world (x, z), from landuse then road class — see zoning.ts */
  zoneAt: (x: number, z: number) => 'kept' | 'rural' | 'paved' | null
  /**
   * WHICH ROAD IS THIS. The name, ref and class of the carriageway nearest a world point, from the
   * same station grid the car already stands on — so what the HUD says you are driving on is the
   * road the physics thinks you are on, not a second opinion.
   */
  roadAt: (x: number, z: number, from?: number) => { name: string | null; ref: string | null; highway: string | null; d: number } | null
  /** how many junctions had an inferior road re-graded to meet the superior one, and the largest step closed (m) */
  junctionMeet: { junctions: number; warped: number; maxStep: number; noTarget: number }
  /** the vegetation mask: tile photos classified so far, of those with a photo */
  vegCover: () => { loaded: number; total: number; inFlight: number; failed: number; lastMs: { fetch: number; decode: number; classify: number } | null }
  /** trees within r of world x,z as [x, z, trunkRadius] */
  treesNear: (x: number, z: number, r: number) => [number, number, number][]
  terrain: THREE.Mesh
  /** imagery streaming counts on a tiled network, null on a road-band site */
  tiles: (() => ImageryStream['counts']) | null
  /** the stream itself, so its ring and ceiling can be swept from a probe or the console */
  tileStream: ImageryStream | null
  /** LOD pyramid residency — held/pending/bytes and a count per level, null on a flat bake */
  pyramid: (() => PyramidStream['counts']) | null
  pyramidSet: PyramidSet | null
  /** the pyramid stream itself, so a probe can force an update at a chosen eye */
  pyramidStream: PyramidStream | null
  outerReach: number
  /** how many parsed vector tiles are cached; the LRU cap bounds this on a long drive */
  vtileCache: () => number
  farWorld: () => ReturnType<FarWorld['readout']> | null
  /** accumulated building-build timings, so a probe can see massing vs dressing vs normals */
  buildingsTiming: () => typeof buildTiming
  /** ground height (m) at site x,y from the DEM layer — the GRADED ground on a graded bake */
  heightAt: (x: number, y: number) => number
  /** the bare earth at site x,y: `bare.png` on a graded bake, the same function as `heightAt` otherwise */
  bareAt: (x: number, y: number) => number
  /** true when `physGroundAt` and the strips read the bake's graded raster instead of grading at run time */
  gradedBake: boolean
  /** the lowest elevation (m) among the terrain tiles now held; the sea plane's visibility gate */
  lowestGround: () => number
  /** the lazy grading: how much of the site's strips and buildings exist yet, and what they cost */
  /** where the player is, or his car: what is round him stays, wherever the camera is */
  standsBy: (x: number, z: number) => void
  graded: () => { built: number; /** units standing that can go again, and those that went */ held: number; gone: number; goneMs: number; goneWorstMs: number; total: number; pendingNear: number; strips: number; buildings: number; ms: number; worstMs: number; worst: string; long: { key: string; ms: number }[]; unfinishedHere: number; focus: { x: number; z: number }; cone: { speed: number; halfDeg: number; reach: number }; recent: { key: string; ms: number; wall: number; at: number }[] }
  /**
   * The road/branch streaming queue as the pump sees it: what it is building now, what is queued
   * within `STREAM_BUILD_M` of the eye (broken down by kind), and how much wall time the junction
   * meet is eating. A probe samples this while driving fast to catch roads lagging the car.
   */
  /** is the asphalt of the road at this point drawn? False where no road has arrived yet */
  roadReady: (x: number, z: number) => boolean
  /**
   * How much of the world stands at a point, by class: 0 it is missing, 1 its simple form, 2 all of it.
   * A class with nothing to show there is 2. For the lateness probe (probes/lateness.mjs).
   */
  roadStands: (x: number, z: number, y?: number) => number
  /** how many tunnel pieces stand within `r` */
  tunnelNear: (x: number, z: number, r: number) => number
  /** all the road field says of a point, `who` left out of some of it; `whole` asks every cell (probes/roadfield.mjs) */
  roadField: (x: number, z: number, who: number, whole: boolean) => number[]
  /** hears of every long slice of building, with where in the code it was */
  sliceWatch: typeof sliceWatch
  presence: (x: number, z: number) => { road: number; building: number; tree: number; furniture: number }
  roadStream: () => {
    pumping: boolean
    current: string
    pendingNear: number
    nearBranch: number
    nearStreet: number
    nearBuildings: number
    nearest: { key: string; d: number }[]
    branches: number
    meet: { calls: number; lastMs: number; worstMs: number; totalMs: number; branches: number }
  }
  /** point + travel direction on the spine at along-track s (metres) */
  spineAt: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }
  /**
   * EVERY DRIVEABLE CHAIN, the spine first.
   *
   * `spineAt` answers for one road, and a network site is hundreds — so anything that wants to put
   * something ON a road (a stunt fixture, a gate, a traffic plan) could only ever find the primary
   * one. Rich, 2026-09-29: *"trying to place it on a secondary road in a network, it always goes to
   * the spine road"*. It did, because the spine was the only thing anybody could ask about.
   *
   * Index 0 is the spine, and the rest are the branches in the order the manifest lists them, which
   * is the numbering `OnRoad.chain` already uses.
   */
  /**
   * Every drivable chain: the spine at index 0, then the branches. `at(s)` answers in three's
   * frame (x east, y up, z south). `lanes`, `twoWay`, `half` (paved half-width, m) and `highway`
   * are what a traffic plan needs to put cars in lanes and a race needs to lay a gate across the
   * road; a chain that has not been measured reports the road builder's own defaults.
   */
  chains: () => { index: number; /** the road's id in the bake: junctions name it by this */ id: string; name: string; ref: string | null; length_m: number; lanes: number; twoWay: boolean; half: number; urban: boolean; highway: string | null; at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 } }[]
  /** the terrain's texture, so the imagery toggle can swap it in and out */
  setImagery: (on: boolean) => void
  /** draw the terrain as a wireframe */
  setWire: (on: boolean) => void
  /** the canopy blanket: 72 MB and 1.05 M vertices, so it is not built until this is first called true */
  /**
   * Hide the baked road over these stations and rebuild it — see the note on the implementation.
   *
   * KNOWN GAP: only chain 0, the spine, is rebuilt. A branch's road is built lazily per chunk as
   * the eye reaches it and cached, so suppressing one means invalidating that cache too. A fixture
   * on a branch therefore links, renders and drives, with the baked tarmac still under it.
   */
  setRoadSkip: (fn: ((chain: number, s: number) => boolean) | null) => void
  /**
   * Ground where scenery must not exist — the footprints of this world's stunt fixtures.
   *
   * Trees stop being indexed for collision immediately, so a trunk inside a loop cannot be hit, and
   * are replanted without them so it cannot be seen either. `sceneryCleared` is the same question
   * for anything else that plants itself, which is how the props keep out.
   */
  setSceneryClear: (polys: [number, number][][]) => void
  sceneryCleared: (x: number, y: number) => boolean
  setCanopy: (on: boolean) => THREE.Mesh | undefined
}

interface Field {
  layer: Layer
  data: Float32Array
  /**
   * How this raster sits on the ellipsoid. Absent for a site baked before the geodetic frame, in
   * which case the old flat-plane arithmetic below still applies and the site draws as it always
   * did — wrong by the convergence and the curvature, but drawn.
   */
  rf?: RasterFrame
}

/** Attach the ellipsoid placement to a field, if the bake gave us a lattice for it. */
function framed(layer: Layer, data: Float32Array, anchor: Anchor | null): Field {
  return { layer, data, rf: anchor && layer.geo ? new RasterFrame({ size: layer.size, geo: layer.geo }, anchor) : undefined }
}

/**
 * Sample a raster at a world position.
 *
 * `x, y` are SITE metres (east, north) — note the callers pass `-z` for y. With a lattice the
 * lookup goes through `RasterFrame`, because the raster's grid is rotated relative to ENU and
 * bbox arithmetic would read a cell tens of metres away at the far edge of a site. Without one it
 * falls back to the flat arithmetic, which is what the grid actually was.
 */
function sampler(f: Field, up = false) {
  const [w, h] = f.layer.size
  if (f.rf) {
    const rf = f.rf
    // `up` is for HEIGHT rasters: their stored value is geodetic and the world renders on the
    // ellipsoid, so the lookup returns the curved up (the mesh beside it is placed the same way).
    // Canopy is a height ABOVE the ground, not a height on it, so it is asked for without `up`.
    return up
      ? (x: number, y: number) => { const g = rf.toGrid(x, y); return rf.toEnuUp(g[0], g[1], bilinear(f.data, w, h, g[0], g[1])) }
      // (nothing stands past the raster: read there, its last row went on for ever, and so did its woods)
      : (x: number, y: number) => { if (!rf.contains(x, y)) return 0; const g = rf.toGrid(x, y); return bilinear(f.data, w, h, g[0], g[1]) }
  }
  const [xmin, , , ymax] = f.layer.bbox
  return (x: number, y: number) => bilinear(f.data, w, h, (x - xmin) / (w * f.layer.res), (ymax - y) / (h * f.layer.res))
}

/**
 * A regular grid mesh over a height field, sampled every `stride` cells.
 *
 * THE MESH MUST REACH THE RASTER'S EDGE. Two things used to stop it, and together they left an
 * 8 m trench along the east and south side of every 1 km tile — Rich's "big blue water seams
 * between tiles" (2026-09-26), blue because the sea plane at 0 m showed through the gap. Found by
 * measurement, not by looking: the DEMs of two neighbouring tiles agree along their shared column
 * to 0.01 m, so the data was fine; the live meshes were 100 x 100 vertices from 500 x 500 cells,
 * stride 5, and the last vertex sat at cell 495 — the last four cells were never meshed.
 *
 *   1. `floor((w-1)/stride) + 1` columns dropped the remainder. It is `ceil` now, and the final
 *      column is pinned to cell w-1 whatever the stride.
 *   2. Every vertex sat at its cell CENTRE, so even a full grid stopped half a cell short of the
 *      raster edge on all four sides. The outermost vertices now sit ON the edge (u = 0 and 1),
 *      carrying the edge cell's height: a half-cell stretch of the edge texel, exact everywhere
 *      else, and two neighbours now share a line instead of leaving one between them.
 */
function gridGeometry(f: Field, stride: number, lift: (i: number, r: number, c: number) => number, color?: (i: number) => [number, number, number], uv1At?: (x: number, y: number) => [number, number]) {
  const [xmin, , , ymax] = f.layer.bbox
  const [w, h] = f.layer.size
  const rf = f.rf
  const enu = [0, 0, 0]
  const cols = Math.ceil((w - 1) / stride) + 1
  const rows = Math.ceil((h - 1) / stride) + 1
  const pos = new Float32Array(cols * rows * 3)
  const uv = new Float32Array(cols * rows * 2)
  const uv1 = uv1At ? new Float32Array(cols * rows * 2) : null
  const col = color ? new Float32Array(cols * rows * 3) : null
  let k = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const rr = r === rows - 1 ? h - 1 : Math.min(h - 1, r * stride)
      const cc = c === cols - 1 ? w - 1 : Math.min(w - 1, c * stride)
      const i = rr * w + cc
      // cell centres inside; the raster's own edge on the rim
      const u = c === 0 ? 0 : c === cols - 1 ? 1 : (cc + 0.5) / w
      const v = r === 0 ? 0 : r === rows - 1 ? 1 : (rr + 0.5) / h
      const z = f.data[i] + lift(i, rr, cc)
      if (rf) {
        // geodetic from the lattice, then the ellipsoid: the curvature is not a correction added
        // afterwards, it is what the transform returns
        rf.toEnu(u, v, z, enu)
        pos[k * 3] = enu[0]
        pos[k * 3 + 1] = enu[2]
        pos[k * 3 + 2] = -enu[1]
      } else {
        pos[k * 3] = xmin + u * w * f.layer.res
        pos[k * 3 + 1] = z
        pos[k * 3 + 2] = -(ymax - v * h * f.layer.res)
      }
      uv[k * 2] = u
      uv[k * 2 + 1] = 1 - v
      if (uv1 && uv1At) {
        // where this vertex falls in ANOTHER raster (the site overview), in that raster's own
        // normalised coordinates: exact through the lattices, so a placeholder drawn from it sits
        // on the same ground as the tile's own imagery will
        const q = uv1At(pos[k * 3], -pos[k * 3 + 2])
        uv1[k * 2] = q[0]
        uv1[k * 2 + 1] = q[0] < 0 ? -1 : 1 - q[1] // the (-1, -1) sentinel means "no data here"

      }
      if (col && color) {
        const [cr, cg, cb] = color(i)
        col[k * 3] = cr
        col[k * 3 + 1] = cg
        col[k * 3 + 2] = cb
      }
      k++
    }
  }
  const idx = new Uint32Array((cols - 1) * (rows - 1) * 6)
  let n = 0
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c
      const b = a + 1
      const d = a + cols
      const e = d + 1
      idx[n++] = a; idx[n++] = d; idx[n++] = b
      idx[n++] = b; idx[n++] = d; idx[n++] = e
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  if (uv1) g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  g.computeVertexNormals()
  return g
}

/** Pick a stride so a grid stays under `maxVerts` vertices. */
const strideFor = (layer: Layer, maxVerts: number) => Math.max(1, Math.ceil(Math.sqrt((layer.size[0] * layer.size[1]) / maxVerts)))

/** Wrap a terrain grid the decode worker already built, so no vertex is touched on the main thread. */
function geometryFromGrid(g: GridArrays): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2))
  geo.setAttribute('normal', new THREE.BufferAttribute(g.norm, 3))
  geo.setIndex(new THREE.BufferAttribute(g.idx, 1))
  return geo
}

function ribbon(points: THREE.Vector3[], width: number, color: number, opacity = 1) {
  const pos: number[] = []
  const idx: number[] = []
  const up = new THREE.Vector3(0, 1, 0)
  for (let i = 0; i < points.length; i++) {
    const a = points[Math.max(0, i - 1)]
    const b = points[Math.min(points.length - 1, i + 1)]
    const dir = b.clone().sub(a).setY(0).normalize()
    const side = dir.clone().cross(up).multiplyScalar(width / 2)
    const p = points[i]
    pos.push(p.x - side.x, p.y, p.z - side.z, p.x + side.x, p.y, p.z + side.z)
    if (i > 0) {
      const k = (i - 1) * 2
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  const m = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: THREE.DoubleSide, depthWrite: opacity >= 1 })
  return new THREE.Mesh(g, m)
}

const hypso = (z: number): [number, number, number] => {
  // piedmont palette: valley green -> ridge brown -> grey summits, for the far terrain when no imagery
  const t = Math.min(1, Math.max(0, (z - 60) / 600))
  const lo = [0.36, 0.48, 0.3], mid = [0.5, 0.44, 0.3], hi = [0.55, 0.55, 0.52]
  const [a, b, u] = t < 0.5 ? [lo, mid, t * 2] : [mid, hi, (t - 0.5) * 2]
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
}


/**
 * How many lanes a branch road carries.
 *
 * `Number(br.lanes) > 0 ? … : 2` looks harmless and was silently drawing almost the whole road
 * network two lanes wide. The bake collapses a chain's per-way `lanes` tags into a sorted SET OF
 * STRINGS, so a five-kilometre trunk road that is three lanes for most of its length and widens
 * at its junctions arrives as `["3","4","5","6","7"]`. `Number(that)` is NaN, `NaN > 0` is false,
 * and the road came out at the default. Measured on crofton-triangle: 397 of 427 branches carry
 * `null`, 10 carry an array, and only 20 carry a plain number — so US 3 through Crofton, which
 * Rich drives, was drawn at two lanes (2026-09-27).
 *
 * The SMALLEST member of that set is the honest reading of it: the through count, the width the
 * road holds for most of its length. Taking the largest would smear a junction's turn pockets
 * over five kilometres. The real fix is per-station lane counts for branches, the way the spine
 * already has them (`manifest.spine.segments[].tags.lanes` and `taperedLanes`) — that is a bake
 * change, and this is what the viewer can do correctly with what it is given today.
 */
/** a traffic circle and its legs turn on 10-20 m radii: closer stations, each with a shorter tangent (the bake's grade.py has the same) */
/** how far past the asphalt a kerb and the slope behind it reach: ground a drive has no bank of its own on */
const KERB_BACK_M = 1
/** cells of a world that is not streamed, and how much of the far world must stand before the first frame, metres */
const FAR_CELL_M = 500, FAR_FIRST_M = 700
const TIGHT_M = 50, TIGHT_STEP = 2, TIGHT_BAND_M = 1.4

/**
 * `plantWhole`: the editor's ask. The game plants trees in a disc around the eye and replants as
 * it moves; the editor never moves the eye that way (no `updateNear`), so its preview was a
 * fixed disc around the photo station with bare canopy beyond. Whole-bake planting at a coarser
 * cell covers the area within the same budget: 120k trees at 12 m is 17 km² of full canopy.
 */
export interface BuildSiteOpts {
  plantWhole?: boolean
  /**
   * Where this visit starts, in the Three.js frame (x east, z south). The level's start point,
   * else the world's home. The streamed path builds a kilometre around this and leaves the rest
   * for the pump. Absent, the bake's photo station is the centre, which is the old default.
   */
  focus?: { x: number; z: number }
  /** the renderer that compressed ground pictures are made ready for, where `renderer` is left out */
  photoRenderer?: THREE.WebGLRenderer
}

export async function buildSite(manifestIn: Manifest, rawStatus: (s: string) => void, lite = false, renderer?: THREE.WebGLRenderer, fog: THREE.FogExp2 | null = null, initialSeason: Season = 'summer', initialStyle: Style = 'realistic', opts: BuildSiteOpts = {}): Promise<Site> {
  let manifest = manifestIn
  const base = `/sites/${manifest.slug}/web/`
  const group = new THREE.Group()
  const L = manifest.layers
  if (!L.dem) throw new Error('site has no DEM layer')
  // the known brands' own logos, when the bake wrote any (logosigns.ts); nothing waits for them but the signs
  const logos = T.SHOP_SIGNS > 0 ? SiteLogos.load(manifest.slug, renderer) : undefined
  void logos?.then((l) => { if (l) manifest.logos = l.credits })
  // how dark its nights are (skyglow.ts); a map that was never measured is a dark place
  void loadNightSky(manifest.slug).then((d) => { if (d) manifest.nightSky = d })

  // BUILD PROFILE. A network site of 427 branches takes over two minutes to build and the browser
  // is frozen for all of it, so the first question is always which phase. `status()` already marks
  // every phase boundary; timing it there costs nothing and means the answer is one probe away
  // rather than a bisect. Read it back as `site.buildProfile`.
  const buildProfile: { phase: string; ms: number }[] = []
  let phaseT = performance.now()
  let phaseName = 'start'
  const mark = (next: string) => {
    const now = performance.now()
    buildProfile.push({ phase: phaseName, ms: Math.round(now - phaseT) })
    phaseT = now
    phaseName = next
  }
  const status = (m: string) => {
    mark(m)
    return rawStatus(m)
  }
  // Finer than a phase: named SUB-SPANS (the Grass constructor, each street builder). Kept OUT of
  // buildProfile so bootMs stays the sum of the phases and cannot double-count. Read back as
  // window.__bootDetail, or in the `[boot:detail]` line.
  const bootDetail: { phase: string; ms: number }[] = []
  ;(globalThis as { __bootDetail?: unknown }).__bootDetail = bootDetail
  const detail = <T>(name: string, fn: () => T): T => {
    const t0 = performance.now()
    const r = fn()
    bootDetail.push({ phase: name, ms: Math.round(performance.now() - t0) })
    return r
  }

  // The site's geodetic anchor: the origin of the ENU tangent frame everything is rendered in.
  // Absent on a manifest baked before the geodetic frame, and then every raster falls back to
  // flat-plane arithmetic and the site draws as it always did — see `framed`, docs/dev/frames.md.
  const fa = manifest.frame?.anchor
  const anchor = fa ? new Anchor(fa.lon, fa.lat, fa.h ?? 0) : null
  if (!anchor) console.warn(`${manifest.slug}: no frame.anchor — drawing on a flat plane`)

  status('decoding terrain…')
  const adjustments = await Adjustments.load(manifest.slug)
  const bridgeRecords = await loadBridges(manifest.slug)
  const bridgeItems: { list: BridgeItem[] } = { list: [] }
  let bridges: Bridges | null = null
  let tunnels: Tunnels | null = null
  const dryRoads = new DryRoads()
  // what grows here, from the bake: LANDFIRE vegetation classes, an FIA species mix per class and
  // Daymet's monthly rain. Null on a site baked before the flora layer, and everything downstream
  // falls back to what it did then.
  const flora: Flora | null = await loadFlora(manifest).catch(() => null)
  const cover = siteCover(manifest, flora)
  // when it is green here, measured; and how this place's year runs beside the one the palettes were drawn for
  const greenness = await loadGreenness(manifest.slug)
  if (greenness) manifest.greenness = greenness
  const year = placeYear(greenness, latLonOf(manifest)?.lat ?? null)
  let currentStyle: Style = initialStyle
  // the site's own palette for the season, then the style over it — see style.ts
  const overrides = await loadStructureOverrides(manifest.slug)
  bridgeItems.list = overrides.filter((o) => o.kind === 'bridge_type') as unknown as BridgeItem[]
  // authored `flatten` intervals rewrite the spine's grade before anything is built from it
  if (overrides.length) manifest = { ...manifest, spine: { ...manifest.spine, coords: flattenSpine(manifest.spine.coords, overrides) }, structures: suppressed(manifest.structures, overrides) }
  const demImg = await loadImage(base + L.dem.file)
  const dem: Field = framed(L.dem, decodeHeights(demImg, L.dem), anchor)
  const overviewHeight = sampler(dem, true)

  // A network bake keeps this 8 m DEM as the OVERVIEW and puts the real 2 m heights in tiles. Those
  // are decoded up front, not streamed: every height lookup below — the strip, the trees, the
  // grass, the car — happens on the first frame, and a height that has not arrived is a hole, not
  // a coarser LOD. The overview stands in wherever no tile was baked, which is most of a hull.
  // A PYRAMID bake supersedes the flat tile list: quadtree tiles at several levels, loaded and
  // evicted against the camera instead of decoded up front. `pyrSet` answers heights from the
  // finest resident tile and falls back to the overview wherever nothing is held — which is what
  // dissolves the objection the flat loader was built on, that a height not yet arrived is a hole.
  let pyrSet: PyramidSet | null = null
  // THE GROUND PAST THE MAP'S EDGE (outerground.ts), as more tiles of the map's own pyramid, or, where the
  // map is one raster, as a pyramid of its own round it (`outerSet`)
  const outerIx = anchor ? await loadOuter(DATA_BASE + base, L.outer) : null
  /** what the ground streams from: the map's tiles and the outer ones in one index */
  const groundIx = outerIx ? joinIndex(L.pyramid, outerIx) : (L.pyramid ?? null)
  const demBox = L.dem.bbox
  /** inside the map's own height raster */
  const onMap = dem.rf ? (x: number, y: number) => dem.rf!.contains(x, y) : (x: number, y: number) => x > demBox[0] && x < demBox[2] && y > demBox[1] && y < demBox[3]
  const outerSet = outerIx && !L.pyramid ? new PyramidSet(outerIx.zmin, outerIx.zmax, overviewHeight) : null
  /** the map's one raster on it, the outer ground past it */
  const plainHeight = outerSet ? (x: number, y: number) => (onMap(x, y) ? overviewHeight(x, y) : outerSet.heightAt(x, y)) : overviewHeight
  if (L.pyramid && anchor) {
    // The overview canopy is assigned when the CHM decodes, which is after this. The wrapper reads
    // whatever it is then, so a tree measured before a leaf tile arrives still sees the 8 m woods
    // instead of a hole that gets cached forever.
    pyrSet = new PyramidSet(groundIx!.zmin, L.pyramid.zmax, overviewHeight, (x, y) => overviewCanopy(x, y), { z: L.pyramid.zmin, has: onMap })
  }

  /** the 8 m overview canopy; the tiles' 2 m CHM is preferred wherever a tile is resident */
  let overviewCanopy: (x: number, y: number) => number = () => 0
  let tileSet: TileSet | null = null
  if (L.tiles && anchor && !pyrSet) {
    status('decoding terrain tiles…')
    // the tiles carry a 2 m CHM; the 8 m overview is only the fallback outside them (the closure
    // reads `overviewCanopy`, which the canopy decode sets further down)
    tileSet = new TileSet(L.tiles.size_m, plainHeight, (x, y) => overviewCanopy(x, y))
    // Budgeted: four hundred packs decoded in one call stack is the same freeze the branch
    // builder had, and the budget already knows not to wait on a frame that a hidden tab will
    // never deliver.
    const b = new Budget(8)
    await loadTiles(base, L.tiles, anchor, tileSet, (d, n) => status(`terrain tiles ${d}/${n}…`), () => b.tick())
    if (!tileSet.tiles.length) {
      console.warn(`${manifest.slug}: tile index lists ${L.tiles.list.length} tiles, none loaded — falling back to the overview`)
      tileSet = null
    }
  }
  const rasterAt = pyrSet ? pyrSet.heightAt : tileSet ? tileSet.heightAt : plainHeight
  /** the channels the bake measured: the ground below is cut to them, for everything that asks (streambed.ts) */
  const streamBeds = new StreamBeds()
  const addBeds = (w: Manifest['water'] | undefined) => {
    if (adjustments.streams) dressLines(w?.lines, (x, y) => adjustments.streamAt(x, y))
    return streamBeds.add(w?.lines)
  }
  addBeds(manifest.water)
  /** where the bake graded the ground for a road, the road stays: 1 there, 0 on ground nobody touched */
  const roadKeeps = (x: number, y: number, h: number): number => (pyrSet ? Math.min(1, Math.max(0, (Math.abs(h - pyrSet.bareAt(x, y)) - 0.03) / 0.12)) : 0)
  const heightAt = (x: number, y: number): number => {
    const h = rasterAt(x, y)
    return streamBeds.touches(x, -y) ? streamBeds.carve(x, -y, h, roadKeeps(x, y, h)) : h
  }
  /**
   * THE BARE EARTH. On a graded bake the pyramid's `dem` carries the road folded in
   * (bake/piedmont_bake/grade.py), so anything asking "how high is the GROUND, not the road"
   * — the deck tests, a road's own fallback grade, the overpass piers, the strip's blend — reads
   * this. On an older bake it is `heightAt` under another name, and nothing changes.
   */
  const bareAt: (x: number, y: number) => number = pyrSet ? pyrSet.bareAt : rasterAt
  /** the bare earth with its streams in it: what a verge runs out to. Whether a road is a deck still goes by `bareAt` */
  const earthAt = (x: number, y: number): number => { const h = bareAt(x, y); return streamBeds.touches(x, -y) ? streamBeds.carve(x, -y, h) : h }
  /**
   * THE GROUND IS A RASTER, NOT A FORMULA, on a graded bake: `physGroundAt` and the strips read
   * the pyramid height directly instead of running `gradedHeight` per sample (~4 µs each, and a
   * physics tile asks 1,089 times; docs/dev/specs/PERF-RIG.md § "For the bake"). The raster was written with the
   * same formula, so this is a lookup of the answer rather than a different answer.
   *
   * Two things keep the run-time path: `?grade=runtime`, so a probe can hold the raster against
   * the formula on the same world (probes/gradedraster.mjs), and active adjustments —
   * the editor's `ground_offset_m` is authored outside the bake, and the raster cannot carry it.
   */
  /** the bake graded this pyramid (and wrote its deck runs and driveway heights to match) */
  const bakeGraded = !!(pyrSet && L.pyramid?.graded)
  const gradedBake = bakeGraded && !adjustments.active && param('grade') !== 'runtime'
  /**
   * A RASTER CANNOT HOLD A STEP. The formula is discontinuous wherever two carriageways at
   * different heights stand within a pixel of each other — an interchange ramp on its main line,
   * a frontage road under an embankment — and a bilinear read smears that step over one cell:
   * 1.4 m measured beside Route 3 at s = 2840 on crofton-triangle, where a branch runs 2.7 m
   * below the spine four metres away. So a sample whose four pixels span more than this many
   * metres is not read; it is computed, exactly as before. A natural bank steeper than this
   * also takes the formula, which answers the same raster there — the cost is one station walk
   * at a cliff, where the formula already paid it.
   */
  const RASTER_CLIFF_M = 0.5
  /** the raster where it can answer; null at a cliff (see RASTER_CLIFF_M), for the formula */
  const rasterOrNull = (x: number, z: number): number | null => (pyrSet!.cellSpanAt(x, -z) > RASTER_CLIFF_M ? null : heightAt(x, -z))

  /**
   * The lowest elevation of the terrain now HELD, in metres. This is the sea plane's gate: a water
   * plane at `WATER_LEVEL_M` that is under every active tile is buried, so it need not be drawn and
   * need not be mirrored. The pyramid loads and evicts tiles against the camera, so the floor rises
   * as the eye leaves the low ground and falls when the coast streams back in; the flat loaders hold
   * everything and answer a constant. This is a live read, asked each frame the water is placed.
   */
  const lowestGround = (): number => {
    let lo = Infinity
    // the stored zmin is geodetic; the world renders on the ellipsoid, so a tile's real floor is
    // its corners' ENU up (the curvature can put it tens of metres lower at the far edge of a
    // network). Read the frame, not the raw value.
    const floorOf = (t: { dem: { layer: { zmin?: number | null }; rf: { toEnuUp(u: number, v: number, h: number): number } } }) => {
      const z = t.dem.layer.zmin
      if (z == null) return
      const rf = t.dem.rf
      const v = Math.min(rf.toEnuUp(0, 0, z), rf.toEnuUp(1, 0, z), rf.toEnuUp(0, 1, z), rf.toEnuUp(1, 1, z))
      if (v < lo) lo = v
    }
    if (pyrSet) {
      // not the great tiles under everything: their corners are kilometres down, round the earth
      for (const t of pyrSet.tiles.values()) if (t.z >= L.pyramid!.zmin) floorOf(t)
    } else if (tileSet) {
      for (const t of tileSet.tiles) floorOf(t)
    } else if (typeof L.dem?.zmin === 'number') {
      lo = L.dem.zmin
    }
    return lo
  }

  /** what turns a compressed picture into one this card takes; the editor builds without the rest of it */
  const photoRenderer = renderer ?? opts.photoRenderer

  // --- near terrain, textured with the imagery -----------------------------------------------
  const stride = strideFor(L.dem, lite ? 300_000 : 1_100_000)
  const terrainGeo = gridGeometry(dem, stride, () => 0)
  let imagery: THREE.Texture | null = null
  if (L.naip) {
    status('loading imagery…')
    let tex: THREE.Texture
    if (lite) {
      // a phone GPU gets the imagery redrawn to at most 4096 px on the long side
      const img = await loadImage(base + L.naip.file)
      const k = Math.min(1, 4096 / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * k)
      c.height = Math.round(img.naturalHeight * k)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      tex = new THREE.CanvasTexture(c)
    } else {
      // the compressed twin when the bake made one: ~8x less GPU memory for the same image
      tex = loadBakedTexture(`${DATA_BASE}${base}`, L.naip, renderer)
    }
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = lite ? 2 : 8
    // A .ktx2 CARRIES its mipmaps (12 of them for the overview) — asking three to generate more
    // for a compressed texture is a no-op at best and drops the chain at worst. Only the
    // uncompressed paths need it.
    tex.generateMipmaps = !(tex as unknown as { isCompressedTexture?: boolean }).isCompressedTexture
    tex.minFilter = THREE.LinearMipmapLinearFilter
    imagery = tex
  }
  // The per-tile vegetation mask (vegmask.ts). It used to be a second gate on the grass on top of
  // the ground's own "is this verge?" — asking the air photo "is this green?" and winning over whole
  // grass-textured medians and verges (Rich 2026-10-04). The ground texture decides now, so this is
  // streamed only for diagnostics; nothing gates the grass on it.
  let veg: VegCover | null = null
  const bare = new THREE.Color(0x6f6a5a)
  /*
   * THE BASE TEXTURE. Every DEM surface should read as ground even when its own imagery has not
   * streamed — a tile past the overview's edge, or one whose photo failed. Left bare it is a flat
   * colour that reads as a hole (and the coarse imagery shows from below where the fine world is
   * sunk under a strip). The fallback is the same turf the verge uses, sampled top-down by world
   * position so it tiles across any tile regardless of its uv; which surface class it is is the
   * one thing to change to re-skin it. Rich, 2026-10-06.
   */
  const TERRAIN_FALLBACK_CLASS = 'grass_rough'
  const terrainFallbackTex = { value: null as THREE.Texture | null }
  const terrainFallbackOn = { value: 0 }
  /** Point the terrain's base texture at a surface-set class's own map (see blocks below). */
  const applyTerrainFallback = (sets: Record<string, SurfaceSet> | undefined): void => {
    const fb = (sets?.[TERRAIN_FALLBACK_CLASS]?.material as THREE.MeshStandardMaterial | undefined)?.map ?? null
    if (!fb) return
    fb.wrapS = fb.wrapT = THREE.RepeatWrapping
    terrainFallbackTex.value = fb
    terrainFallbackOn.value = 1
  }
  // the coarse terrain takes the settled layer as well, or snow stops at the strip's rim
  const terrainWeather = accumUniforms()
  /** leaf litter under the crowns (flora/undergrowth.ts), which an air photo can only show as treetops */
  const forestFloorMap = new FloorMap(floorTexture(cover.floor))
  /** one object shared by every terrain material: a style's hold on the photo (0 as shot, 1 grey) */
  const terrainDesat = { value: STYLE[initialStyle].desaturate }
  /**
   * Every terrain surface — the overview and each tile — is the same material with its own map.
   *
   * `fallbackAllowed` is the base texture's second gate, and the pyramid is why it exists. Its
   * coarse levels are the BACKING STORE, cut away wherever a finer tile is held (lod/sheetcover.ts).
   * Turf painted on them stood at the wrong height the moment a leaf was missing (Rich,
   * 2026-10-06). Only the TOP level (the leaf DEM, `z === zmax`) and the inferred coarse ground
   * (the overview/horizon, which is never dropped) may wear it. Where a real texture exists it is
   * always shown: the shader guards the sample with `#ifndef USE_MAP`, so a photo that streams in
   * after the material was built simply wins.
   */
  // Which level of the pyramid is on top, cell by cell; every coarser sheet cuts itself by it. Until
  // there is a pyramid nothing is held, and nothing is cut.
  const noSheets = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat)
  noSheets.needsUpdate = true
  const sheetTex = { value: noSheets as THREE.Texture }
  /** `level` is the sheet's own pyramid level, or -1 for the overview and the horizon under them all */
  /**
   * With ground past the map, tiles coarser than the map's own leave the map's rectangle out, and its overview is cut
   * by the map's tiles alone. A map that is one raster is on top wherever it is: nothing cuts it.
   */
  const under = pyrSet ? (outerIx ? L.pyramid!.zmin - 1 : -1) : -2
  const seaOff = { value: 0 }, seaOn = { value: 1 }
  const nearOff = { value: [new THREE.Vector4(), new THREE.Vector4()] }
  let nearMap = nearOff
  if (outerIx) {
    const at = (u: number, v: number): [number, number] => { const e = [0, 0, 0]; dem.rf!.toEnu(u, v, 0, e); return [e[0], -e[1]] }
    const [a, b] = nearRows(at(0, 0), at(1, 0), at(0, 1))
    nearMap = { value: [new THREE.Vector4(...a), new THREE.Vector4(...b)] }
  }
  const terrainMaterial = (map: THREE.Texture | null, fallbackAllowed = true, level = under, cell?: [number, number, number], outer = false) => {
    const m = new THREE.MeshStandardMaterial({ map, color: map ? 0xffffff : bare, roughness: 1, metalness: 0 })
    // Per tile, so the legend can tint this mesh without touching any other. The objects are the
    // uniform values: writing them takes effect next frame, with no shader rebuild.
    const lodTint = new THREE.Color(0xffffff)
    const lodOn = { value: 0 }
    m.userData.lodTint = lodTint
    m.userData.lodOn = lodOn
    const sheetMine = { value: level + 1 }
    const sheetCell = { value: new THREE.Vector4(...(cell ?? [0, 0, 0]), cell ? 1 : 0) }
    m.userData.sheetMine = sheetMine
    m.userData.sward = true // it says what grows on it (flora/groundmap.ts)
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, terrainWeather, forestFloorMap.uniforms)
      shader.uniforms.uBare = { value: bare }
      shader.uniforms.uDesat = terrainDesat
      shader.uniforms.uLodTint = { value: lodTint }
      shader.uniforms.uLodOn = lodOn
      Object.assign(shader.uniforms, { uSheetTex: sheetTex, uSheetMine: sheetMine, uSheetCell: sheetCell, uSeaOn: outer ? seaOn : seaOff, uNearMap: nearMap, uNearCut: outer && level < (L.pyramid?.zmin ?? 99) ? seaOn : seaOff, uMouth: mouthUniform })
      // The base texture only stands in where there is no photo. `uFallback` is the shared turf (it
      // arrives with the surface sets, after this closure is built, so the object is shared and its
      // value read at draw time); `on` is 0 for any material that carries its own imagery, or one
      // whose ground is a dropped coarse level.
      shader.uniforms.uFallback = terrainFallbackTex
      shader.uniforms.uTurfOn = terrainFallbackOn
      shader.uniforms.uFallbackOn = map || !fallbackAllowed ? { value: 0 } : terrainFallbackOn
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWWorld;\nvarying vec3 vWNormal;\nvarying vec2 vLodUv;\nvarying vec2 vSheet;\nvarying vec2 vBed;\nuniform vec4 uSheetCell;\nattribute vec2 aSheet;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWWorld = (modelMatrix * vec4(position, 1.0)).xyz;\nvWNormal = normalize(mat3(modelMatrix) * objectNormal);\nvLodUv = uv;\nvSheet = uSheetCell.w > 0.5 ? uSheetCell.xy + clamp(vec2(uv.x, 1.0 - uv.y), 0.0001, 0.9999) * uSheetCell.z : aSheet;\nvBed = uSheetCell.w > 0.5 ? aSheet : vec2(0.0);')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\nvarying vec3 vWWorld;\nvarying vec3 vWNormal;\nvarying vec2 vLodUv;\nuniform vec3 uBare;\nuniform float uDesat;\nuniform vec3 uLodTint;\nuniform float uLodOn;\nuniform sampler2D uFallback;\nuniform float uFallbackOn;\n${ACCUM_PARS}\n${FLOOR_PARS}\n${NEAR_GROUND}\n${SHEET_PARS}\n${SEA_PARS}\n${NEAR_CUT_PARS}\n${MOUTH_CUT_PARS}\n${STREAM_BED}\n#define SNOW_OFF terrainSea`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.32, terrainSea);')
        .replace('#include <clipping_planes_fragment>', 'float terrainSea = 0.0;\nsheetCut();\nnearCut(vWWorld);\nmouthCut(vWWorld);\n#include <clipping_planes_fragment>')
        // a placeholder tile past the overview's edge carries the (-1, -1) uv sentinel: bare ground
        // there, not the overview's last row stretched across the rim; then the style's
        // desaturation of the photo (the material colour, the ground tint, multiplies after).
        // The base texture is a FALLBACK, so it may only paint a material that has no map at all —
        // `USE_MAP` is compile-time, and three rebuilds the program when a photo arrives, so a tile
        // born bare and later textured stops falling back without any state to keep in step.
        .replace('#include <map_fragment>', `vec4 spot = swardSpot(vWWorld, normalize(vWNormal), ${level === 98 ? '2.0, 1.0' : '1e3, 0.0'});\nswWild = 1.0 - onMap(vWWorld);\nspot *= 1.0 - swWild;\nspot.x *= 1.0 - vBed.x;\nspot.z *= 1.0 - 0.85 * vBed.x;\n#ifdef USE_MAP\nif (vMapUv.x >= -0.01) spot.x *= 1.0 - paleGround(min(texture2D(map, vMapUv, 2.0).rgb * 1.7, vec3(0.75)));\n#endif\n${GROUND_PASS('vWWorld')}#include <map_fragment>\n#ifndef USE_MAP\nif (uFallbackOn > 0.5) diffuseColor.rgb = texture2D(uFallback, vWWorld.xz * 0.35).rgb;\n#endif\n#ifdef USE_MAP\n// before anything greys it: it is known by its hue\nterrainSea = seaTone(diffuseColor.rgb);\nif (vMapUv.x < -0.01) diffuseColor.rgb = uBare;\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2))), uDesat);\n// an air photo is a picture of lit ground, exposed for roofs: as a reflectance it is a stop low\ndiffuseColor.rgb = min(diffuseColor.rgb * 1.7, vec3(0.75));\n#endif\ndiffuseColor.rgb = nearGround(diffuseColor.rgb, vWWorld);\ndiffuseColor.rgb = groundCover(diffuseColor.rgb, vWWorld, spot);\nif (vBed.x > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, streamBed(vWWorld, normalize(vWNormal), vBed), smoothstep(0.0, 0.7, vBed.x + 0.25 * (swardNoise(vWWorld.xz * 1.9) - 0.5)));\ndiffuseColor.rgb = mix(applyWet(diffuseColor.rgb), SEA_RGB, terrainSea);`)
        // AFTER lighting, so the legend colour is what you see and a shadow cannot wash it out.
        // The border is a couple of pixels of the tile's own 0..1 uv, so it stays a line at every
        // zoom instead of a band that grows with the tile.
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>
if (uLodOn > 0.5) {
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uLodTint, 0.62);
  vec2 lodEdge = min(vLodUv, 1.0 - vLodUv);
  float lodFw = fwidth(vLodUv.x) + fwidth(vLodUv.y);
  float lodBorder = 1.0 - smoothstep(lodFw * 0.5, lodFw * 2.4, min(lodEdge.x, lodEdge.y));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.02), clamp(lodBorder, 0.0, 1.0));
}`)
    }
    m.customProgramCacheKey = () => `piedmont-terrain-lod${level === 98 ? '-bank' : ''}`
    /*
     * THE TERRAIN'S CLIP BAND IS MILLIMETRES, NOT EIGHTY METRES. The road cover exists to hide the
     * sliver of ground that the road mesh is standing on, so the terrain gives up a thin shell at
     * the pavement and no more. The wide default is for a tree over a lane (which should not be
     * there at all); applied to the ground it deleted every hill standing over a road, and over an
     * underpass it deleted the land the road runs through — the fine DEM went, the coarse overview
     * showed from underneath, and the world was see-through (Rich, 2026-10-06).
     */
    //
    // A coarse level of the pyramid stands there only until the ground's own tile is in, and it is up
    // to fifteen metres out: over a street or its verge it is always wrong, so it is cut whole.
    //
    // The finest one is a 12 m lattice, and on the lip of a cutting it stands up to 4.6 m over the
    // strip drawn there. Under 5 m nothing real is over a street: a bridge or its fill is higher.
    const coarse = outer || (level >= 0 && level < (L.pyramid?.zmax ?? 0))
    // (a bank, level 98, runs in under the asphalt's own edge and is not cut by it)
    if (level !== 98) installRoadClip(m, coarse ? 60 : 2.5, true, coarse ? 60 : 5)
    return m
  }
  const roadCover = renderer ? new RoadCover(renderer) : null
  /** the slope from a drive's or a lot's edge to the ground beside it (banks.ts): ground, on no level */
  let bankMat: THREE.MeshStandardMaterial | null = null
  const bankMesh = (geo: THREE.BufferGeometry) => {
    if (!bankMat) {
      bankMat = terrainMaterial(null, true, 98)
      // (added to what the ground says of itself: without its `sward` the slope was painted turf with no blade on it)
      bankMat.userData.soaks = 1
    }
    const m = new THREE.Mesh(geo, bankMat)
    m.name = 'bank'
    m.receiveShadow = true
    return m
  }
  const terrainMat = terrainMaterial(imagery)
  const terrainMats: THREE.MeshStandardMaterial[] = [terrainMat]
  const terrainGeos: THREE.BufferGeometry[] = [terrainGeo]
  const overview = new THREE.Mesh(terrainGeo, terrainMat)
  overview.name = 'terrain'
  const terrain = overview
  group.add(terrain)

  // --- fine terrain, one mesh per tile ---------------------------------------------------------
  let stream: ImageryStream | null = null
  if (tileSet && L.tiles) {
    // Each tile is its own raster with its own lattice, so `gridGeometry` places it correctly and
    // hands it 0..1 UVs — exactly the UV a per-tile texture wants — with no changes at all. One
    // stride for every tile: two neighbouring terrain meshes at different strides do not share
    // their edge vertices and you get a lit crack between them at every boundary.
    const tileStride = strideFor(tileSet.tiles[0].dem.layer, lite ? 4_000 : 14_000)
    stream = new ImageryStream(base, L.tiles, renderer)
    // The per-tile vegetation mask from the same tiles' photos. It is no longer a gate on the grass
    // (the ground texture decides now — see the note at the `veg` declaration); the tiles still
    // land through here and invalidate the local grass, so the stream is kept.
    veg = new VegCover(tileSet.tiles, (t) => `${DATA_BASE}${base}${L.tiles!.dir}/${t.x}_${t.y}.${L.tiles!.texture ?? 'naip.jpg'}`, (t) => {
      const [x0, y0, x1, y1] = t.bounds
      grassRef?.invalidateWithin(x0, -y1, x1, -y0)
    })
    const grp = new THREE.Group()
    grp.name = 'terrain:tiles'
    // Until its own imagery streams in, a tile wears the site's NAIP overview — THROUGH A SECOND
    // UV SET that maps the tile's vertices into the overview raster. It used to be handed the
    // overview with the tile's own 0..1 UVs, which drew the whole site's photograph, black
    // corners and all, squashed into every 1 km tile beyond the 2 km imagery ring. From 5 km up
    // that is a grid of dark wedges on every tile edge: Rich's "big blue water seams between
    // tiles" (2026-09-26), isolated by hiding the imagery (the terrain under it was seamless) and
    // by counting resident textures on his GPU (8 of 59 had their own). The overview's texture is
    // cloned per tile so each clone can read channel 1; a clone shares its Source, so the GPU
    // holds the image once.
    const ovRF = anchor && L.naip?.geo ? new RasterFrame({ size: L.naip.size, geo: L.naip.geo }, anchor) : null
    const ovBbox = L.naip?.bbox
    // Where the overview has no data — the tile grid is the hull snapped to 1 km and the overview
    // is the fetched bbox, so crofton-triangle's outer ring of tiles runs 100-850 m past it — the
    // vertex gets a SENTINEL uv (-1) and the shader paints the bare tone there instead of
    // clamping to the overview's last row and smearing it across the rim. `toGrid` clamps, so it
    // cannot say "outside"; `contains` can.
    const OUT: [number, number] = [-1, -1]
    const overviewUv = ovRF
      ? (x: number, y: number): [number, number] => { if (!ovRF.contains(x, y)) return OUT; const g = ovRF.toGrid(x, y); return [g[0], g[1]] }
      : ovBbox
        ? (x: number, y: number): [number, number] => (x < ovBbox[0] || x > ovBbox[2] || y < ovBbox[1] || y > ovBbox[3] ? OUT : [(x - ovBbox[0]) / (ovBbox[2] - ovBbox[0]), (ovBbox[3] - y) / (ovBbox[3] - ovBbox[1])])
        : undefined
    for (const t of tileSet.tiles) {
      const geo = gridGeometry(t.dem, tileStride, () => 0, undefined, overviewUv)
      let placeholder: THREE.Texture | null = null
      if (imagery && overviewUv) {
        placeholder = imagery.clone()
        placeholder.channel = 1
      }
      const mat = terrainMaterial(placeholder)
      // what this tile wears when it has nothing of its own; the imagery toggle restores THIS,
      // never the raw overview (which reads channel 0 and is the squashed-site picture again)
      mat.userData.placeholder = placeholder
      const mesh = new THREE.Mesh(geo, mat)
      mesh.name = `terrain:${t.x}_${t.y}`
      grp.add(mesh)
      terrainMats.push(mat)
      terrainGeos.push(geo)
      stream.add(t, mat, placeholder)
    }
    group.add(grp)
    // The overview is still under the tiles, and two surfaces of the same ground at 8 m and 2 m
    // z-fight wherever the coarse one pokes through the fine one. Cut it to the tiles' coverage,
    // the same way the horizon is cut to the near DEM's.
    cutHorizon(terrainGeo, L.dem.bbox, L.dem.res * stride, heightAt, tileSet.covers)
  }

  // --- fine terrain, streamed: the LOD pyramid ------------------------------------------------
  /**
   * A canopy tile arrived: ask the bare cells under it again. Set once the trees exist; declared
   * HERE, before the stream, because the first tiles land during the awaits between this and the
   * planter, and a `let` further down would be in its temporal dead zone when they do.
   */
  let canopyArrived: (box: [number, number, number, number]) => void = () => {}
  let pyr: PyramidStream | null = null
  /** the stream the ground comes by: `pyr`, or that of the outer ground alone round a map of one raster */
  let groundStream: PyramidStream | null = null
  /** the pyramid cell a scene point stands in, continuous */
  const sheetCellAt = (x: number, y: number, z: number): [number, number] => {
    const g = anchor!.toGeodetic(x, -z, y), n = 2 ** pyr!.cover.zmax
    return [((g.lon + 180) / 180) * n - pyr!.cover.x0, ((90 - g.lat) / 180) * n - pyr!.cover.y0]
  }
  /** the ground as it is DRAWN, which between a 12 m lattice's corners is not where `heightAt` says */
  const streamGround = new StreamGround({
    beds: streamBeds,
    leaves: () => pyr?.leaves() ?? [],
    ground: (x, z) => heightAt(x, -z),
    open: (x, z) => edgeDistanceWorld(x, z) > T.ROCK_PAVEMENT_CLEAR,
    reach: () => (lite ? [T.STREAM_FINE_M / 2, T.STREAM_FAR_M / 2] : [T.STREAM_FINE_M, T.STREAM_FAR_M]),
    rocky: () => (lite ? T.STREAM_ROCKS / 2 : T.STREAM_ROCKS),
    onRocks: function* (list) { if (streamRocks) yield* streamRocks.set(list) },
    // blades already standing there stood on the coarse ground
    onGround: (x0, z0, x1, z1) => { grassRef?.invalidateWithin(x0, z0, x1, z1); underAgain(x0, z0, x1, z1) },
    // it stops at the first step past this, and a step can be a millisecond: under 4 ms a frame
    budget: (urgent) => (urgent ? 2 : Math.max(0.8, Math.min(2, T.STREAM_BUDGET_MS) * streamScale)),
  })
  let streamRocks: StreamRocks | null = null
  let underAgain: (x0: number, z0: number, x1: number, z1: number) => void = () => {}
  ;(globalThis as { __streams?: unknown }).__streams = { beds: streamBeds, ground: streamGround, rocks: () => streamRocks?.count ?? 0 }
  /** the tile's own surface, or the fine ground of a stream where that stands in for it */
  const drawnTile = (c: [number, number], x: number, z: number): number | null => pyr!.drawnAt(c[0], c[1], (tile, u, v, coarse) => streamGround.drawn(tile, u, v, coarse, x, z))
  const drawnGround = (x: number, z: number): number | null => {
    const h = heightAt(x, -z)
    if (!pyr) return h
    const c = sheetCellAt(x, h, z)
    return drawnTile(c, x, z) ?? h
  }
  /** the drawn ground where its own finest tile is in, else null: a coarser one is metres out and will be replaced */
  const rimGround = (x: number, z: number): number | null => {
    if (!pyr) return null
    const c = sheetCellAt(x, heightAt(x, -z), z)
    return pyr.cover.levelAt(c[0], c[1]) === pyr.cover.zmax ? drawnTile(c, x, z) : null
  }
  /** the same, or the verge strip where one is drawn; for banks.ts */
  let besideAt: (x: number, z: number) => number | null = drawnGround
  /** Give a sheet that is no tile (the overview, the horizon) its place in the pyramid's cells. */
  const sheetPlace = (geo: THREE.BufferGeometry): void => {
    if (!pyr) return
    const p = geo.getAttribute('position') as THREE.BufferAttribute
    const out = new Float32Array(p.count * 2)
    for (let i = 0; i < p.count; i++) out.set(sheetCellAt(p.getX(i), p.getY(i), p.getZ(i)), i * 2)
    geo.setAttribute('aSheet', new THREE.BufferAttribute(out, 2))
  }
  const groundSet = pyrSet ?? outerSet
  if (groundSet && groundIx && anchor) {
    const grp = new THREE.Group()
    // Named terrain so the sun's shadow lands on the tiles once the overview mesh is hidden.
    grp.name = 'terrain'
    group.add(grp)
    const past = new Set(outerIx?.list.map((e) => `${e.z}/${e.x}/${e.y}`))
    const entryOf = new Map(groundIx.list.map((e) => [`${e.z}/${e.x}/${e.y}`, e]))
    const made: PyramidStream = new PyramidStream({
      base,
      index: groundIx,
      // the map's own coarsest with the roots: from afar it is drawn by these and not by its one overview
      hold: outerIx ? [L.pyramid?.zmin ?? outerIx.zmin] : undefined,
      anchor,
      set: groundSet,
      group: grp,
      // gridGeometry already reads a tile's own RasterFrame and emits 0..1 UVs, so a quadtree tile
      // places and textures with no changes — the same property that made the flat tiles work.
      // The decode worker now builds that grid, so most tiles arrive ready to wrap; the main-thread
      // `gridGeometry` is kept as the fallback for a worker-less decode.
      geometryFor: (t) => (t.grid ? geometryFromGrid(t.grid) : gridGeometry(t.dem, strideFor(t.dem.layer, lite ? 4_000 : 14_000), () => 0)),
      materialFor: (t) => {
        // Bare until the tile's own photo arrives. The overview's UVs are the whole site, so
        // painting it onto a quadtree tile stretches one picture across every tile.
        //
        // The base turf is allowed only on the TOP level: a coarser one is backing store, at the
        // wrong height for grass.
        return terrainMaterial(null, t.z === L.pyramid?.zmax, t.z, made.cover.square(t), past.has(`${t.z}/${t.x}/${t.y}`))
      },
      // the jpg, and the ktx2 twin when the bake says every tile has one (`texture_ktx2`)
      textureFor: (t) => {
        const p = tilePhoto(groundIx, entryOf.get(`${t.z}/${t.x}/${t.y}`)!, !!photoRenderer), at = `${DATA_BASE}${base}`
        return p && { file: at + p.file, ktx2: p.ktx2 && at + p.ktx2 }
      },
      renderer: photoRenderer,
      fovY: (60 * Math.PI) / 180,
      viewportH: renderer?.domElement.height ?? 1080,
      budgetBytes: lite ? 96 * 1024 * 1024 : 256 * 1024 * 1024,
      maxVerts: lite ? 4_000 : 14_000,
      // canopy the planter may have measured from a coarser tile: its bare cells are asked again
      onTile: (t) => { if (t.chm) canopyArrived(t.bounds) },
    })
    groundStream = made
    if (pyrSet) pyr = made
    sheetTex.value = made.cover.texture
    sheetPlace(terrainGeo)
    // Prime under the car, not the ENU origin. Trailworks holds the stream on the foreground
    // until the ground under the view resolves; the origin of a geodesic frame is not the spawn.
    const spine = manifest.spine?.coords
    const mid = spine && spine.length ? spine[Math.floor(spine.length / 2)]! : null
    // The first tiles are the ones under the start. Priming at the middle of the spine fetched a
    // second high-detail neighbourhood and held both — 56 leaf tiles, 253 MB — before the car had
    // moved. The start is the level's point (`opts.focus`), else the bake's photo station; the
    // earlier fix fell back to the midpoint, which is what it always got on a world with no
    // points.json (crofton), so the fix never actually ran.
    const photoCoord = (): [number, number] | null => {
      const s = manifest.spine.photo_s
      if (!spine?.length || s == null) return null
      const i = Math.max(0, Math.min(spine.length - 1, Math.round((s / (manifest.spine.length_m || 1)) * (spine.length - 1))))
      return [spine[i]![0], spine[i]![1]]
    }
    const prime: [number, number] = opts.focus ? [opts.focus.x, -opts.focus.z] : photoCoord() ?? (mid ? [mid[0], mid[1]] : [0, 0])
    made.update(prime[0], prime[1], true)
  }
  // From here the roads sink it, strip by strip, so it is drawn as tiles (sheettiles.ts). The mesh itself stays as
  // the one handle on the whole sheet (its material, its visibility, a ray at the ground) and draws nothing.
  {
    // the overview ends in the open: a wall down from its edge, to the ground past it
    if (outerIx) new RimWall(terrainGeo, Math.ceil((L.dem.size[0] - 1) / stride) + 1, Math.ceil((L.dem.size[1] - 1) / stride) + 1).seat(() => null)
    const cuts = splitSheet(terrainGeo)
    if (cuts.length > 1) {
      terrainGeos.splice(terrainGeos.indexOf(terrainGeo), 1, ...cuts)
      for (const g of cuts) {
        const m = new THREE.Mesh(g, terrainMat)
        m.name = 'terrain'
        m.receiveShadow = overview.receiveShadow
        m.castShadow = overview.castShadow
        overview.add(m)
      }
      overview.geometry = new THREE.BufferGeometry()
      overview.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3))
      terrainGeo.dispose()
    }
  }

  // --- canopy: the forest blanket (off by default; the trees below are the stand-ins) --------
  let canopy: THREE.Mesh | undefined
  let makeCanopy: (() => THREE.Mesh) | null = null
  let chm: Field | undefined
  if (L.chm) {
    status('decoding canopy…')
    const chmImg = await loadImage(base + L.chm.file)
    chm = framed(L.chm, decodeScalar(chmImg, L.chm.scale ?? 0.25), anchor)
    if (adjustments.active) {
      // bake the human's canopy corrections into the height model once: scale and offset per cell
      const [w, h] = chm.layer.size
      const [xmin, , , ymax] = chm.layer.bbox
      const res = chm.layer.res
      const adj = { ...NEUTRAL_ADJ }
      let touched = 0
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          const i = r * w + c
          if (chm.data[i] <= 0) continue
          adjustments.at(xmin + (c + 0.5) * res, ymax - (r + 0.5) * res, adj)
          if (adj.canopy_scale !== 1 || adj.canopy_offset_m !== 0) {
            chm.data[i] = Math.max(0, chm.data[i] * adj.canopy_scale + adj.canopy_offset_m)
            touched++
          }
        }
      }
      if (touched) console.info(`adjustments: canopy changed in ${touched} cells`)
    }
    overviewCanopy = sampler(chm)
    // The blanket is a DIAGNOSTIC layer, off unless someone ticks the box — and building it was
    // 72 MB of geometry and 1 057 160 vertices that almost every session throws away unseen. So it
    // is a closure now, run on the first tick. The CHM itself stays: `canopyAt`, the tree planter
    // and the grass all read it whether the blanket is drawn or not.
    const cd = chm.data
    makeCanopy = () => {
      const alpha = new THREE.Texture(chmImg)
      alpha.needsUpdate = true
      alpha.flipY = true
      const geo = gridGeometry(dem, stride, (i) => (cd[i] > 1.5 ? cd[i] : 0), (i) => {
        const t = Math.min(1, cd[i] / 30)
        return [0.24 - 0.1 * t, 0.5 - 0.22 * t, 0.2 - 0.09 * t]
      })
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, alphaMap: alpha, alphaTest: 0.03, roughness: 1, side: THREE.DoubleSide })
      const m = new THREE.Mesh(geo, mat)
      m.name = 'canopy'
      group.add(m)
      return m
    }
  }

  // --- far terrain -----------------------------------------------------------------------------
  let horizon: THREE.Object3D | undefined
  let horizonMat: THREE.MeshStandardMaterial | null = null
  if (outerIx && groundStream) {
    // the switch for the far hills works on the tiles past the map
    const far = groundStream
    horizon = new THREE.Object3D()
    horizon.name = 'horizon:outer'
    Object.defineProperty(horizon, 'visible', { get: () => far.far, set: (on: boolean) => far.setFar(on) })
  } else if (L.horizon) {
    status('decoding horizon…')
    const hImg = await loadImage(base + L.horizon.file)
    const hz: Field = framed(L.horizon, decodeHeights(hImg, L.horizon), anchor)
    const hs = strideFor(L.horizon, lite ? 120_000 : 300_000)
    const geo = gridGeometry(hz, hs, () => -2.0, L.horizon_naip ? undefined : (i) => hypso(hz.data[i]))
    // The horizon is the FAR field only. Two meshes of the same ground at 60 m and 1-8 m sampling
    // cannot coexist: the coarse one is above the fine one wherever the fine one dips within a
    // cell, and shows through as flat green (Rich's "green stuff", four rounds of it). So every
    // horizon triangle inside the near DEM's footprint is removed, and the one-cell rim that is
    // still inside is pinned 3 m under the near terrain so the two meet without a hole.
    // On a tiled network the near ground is the tiles, not the whole DEM bbox — the overview
    // between them is itself only a coarse stand-in, and cutting the hull whole would leave the
    // horizon missing everywhere the bake did not reach.
    cutHorizon(geo, L.dem.bbox, hz.layer.res * hs, heightAt, tileSet ? tileSet.covers : undefined)
    let mat: THREE.MeshStandardMaterial
    if (L.horizon_naip) {
      const tex = loadBakedTexture(`${DATA_BASE}${base}`, L.horizon_naip, renderer)
      tex.colorSpace = THREE.SRGBColorSpace
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 1 })
    } else {
      mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })
    }
    if (pyr) {
      sheetPlace(geo)
      mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, { uSheetTex: sheetTex, uSheetMine: { value: 0 } })
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec2 aSheet;\nvarying vec2 vSheet;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSheet = aSheet;')
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\n${SHEET_PARS}`)
          .replace('#include <clipping_planes_fragment>', 'sheetCut();\n#include <clipping_planes_fragment>')
      }
      mat.customProgramCacheKey = () => 'piedmont-horizon-sheet'
    }
    horizon = new THREE.Mesh(geo, mat)
    horizonMat = mat
    horizon.name = 'horizon'
    group.add(horizon)
  }

  // --- the spine, its siblings, and along-track lookup --------------------------------------
  // ONE smooth curve for everything that follows the road — pavement, paint, grading, the driver's
  // eye. A polyline through OSM nodes gives angular paint and a camera that snaps at every node;
  // a centripetal Catmull-Rom through the 10 m densified spine does not overshoot and is C1.
  /** the lift, the bench and the junction rule this bake's ground was graded with (roadsurface.ts) */
  const rules = gradeRules(L.pyramid)
  const raw = manifest.spine.coords.map(([x, y, z]) => toWorld(x, y, z + rules.lift))
  // A centripetal Catmull-Rom is the road the short worlds were tuned on. Past a few thousand
  // nodes its arc-length table is the hitch, so a long spine (STREAM_LOCAL) is the polyline the
  // bake already densified. STREAM_LOCAL = 0 always takes the curve, however long the road is.
  const longSpine = T.STREAM_LOCAL > 0 && raw.length > 6000
  let curveLen: number
  let spineAt: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }
  let sp: THREE.Vector3[]
  if (longSpine) {
    const cum = new Float64Array(raw.length)
    for (let i = 1; i < raw.length; i++) cum[i] = cum[i - 1]! + raw[i].distanceTo(raw[i - 1])
    curveLen = cum[cum.length - 1] || 0
    spineAt = (s: number) => {
      const t = Math.min(curveLen, Math.max(0, s))
      if (raw.length < 2) return { pos: raw[0].clone(), dir: new THREE.Vector3(1, 0, 0) }
      let lo = 1, hi = cum.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (cum[mid]! < t) lo = mid + 1
        else hi = mid
      }
      const span = cum[lo]! - cum[lo - 1]! || 1
      const f = Math.min(1, Math.max(0, (t - cum[lo - 1]!) / span))
      const pos = raw[lo - 1].clone().lerp(raw[lo], f)
      const dir = raw[lo].clone().sub(raw[lo - 1])
      if (dir.lengthSq() < 1e-8) dir.set(1, 0, 0)
      else dir.normalize()
      return { pos, dir }
    }
    const n = Math.min(4000, Math.max(2, Math.round(curveLen / 50)))
    sp = []
    for (let i = 0; i <= n; i++) sp.push(spineAt((curveLen * i) / n).pos)
  } else {
    const curve = new THREE.CatmullRomCurve3(raw, false, 'centripetal')
    curve.arcLengthDivisions = Math.max(200, raw.length * 8)
    curveLen = curve.getLength()
    const ribbonN = T.STREAM_LOCAL > 0 ? Math.min(4000, Math.max(2, Math.round(curveLen / 6))) : Math.max(2, Math.round(curveLen / 6))
    sp = curve.getSpacedPoints(ribbonN)
    spineAt = (s: number) => {
      const u = Math.min(1, Math.max(0, s / curveLen))
      const pos = curve.getPointAt(u)
      const dir = curve.getTangentAt(u)
      return { pos, dir }
    }
  }
  // A network site carries the same roads twice: `siblings` (the old dense-coords key, kept so an
  // older viewer still draws something) and `branches` (with tags, grade and junctions). Drawing
  // both put two carriageways, two paint sets and two strips on every side street — z-fighting
  // paint, doubled stations, and every dead end reading as a junction with its own twin
  // (Rich's neighbourhood, 2026-09-21). Branches supersede siblings.
  const siblings = (manifest.branches?.length ?? 0) > 0 ? [] : manifest.siblings
  const spine = new THREE.Group()
  spine.name = 'spine'
  // analysis overlay: a thin centreline, floating a hand above the pavement so it never floods it
  spine.add(ribbon(sp.map((v) => v.clone().add(new THREE.Vector3(0, 0.5, 0))), 0.35, 0xffdc00))
  for (const sib of siblings) {
    const pts = sib.map(([x, y]) => toWorld(x, y, heightAt(x, y) + 0.9))
    spine.add(ribbon(pts, 0.3, 0xff8c00, 0.9))
  }

  // --- the road surface, as wide as OSM says ---------------------------------------------------
  status('paving…')
  const segs = manifest.spine.segments
  const segAt = (s: number) => segs.find((g) => g.s_start - 0.5 <= s && s <= g.s_end + 0.5)
  const stepLanes = (s: number) => {
    const n = Number(segAt(s)?.tags.lanes)
    return Number.isFinite(n) && n > 0 ? n : 2
  }
  // OSM's lane count is a step function; a lane that appears in one 6 m quad is a road growing
  // sideways. taperedLanes ramps it over ROAD_TAPER_M so the width, the edge line and the shoulder
  // converge together. It goes HERE rather than inside roadMesh so that the asphalt and
  // edgeDistance keep using the same width — that agreement is what the two-way fix restored.
  let taperFor = -1
  let laneFn: (s: number) => number = stepLanes
  const lanesAt = (s: number) => {
    if (taperFor !== T.ROAD_TAPER_M) {
      taperFor = T.ROAD_TAPER_M
      laneFn = taperedLanes(stepLanes, manifest.spine.length_m, T.ROAD_TAPER_M)
    }
    return laneFn(s)
  }
  // OSM: oneway=yes, or a motorway (implicitly one way), is a carriageway; everything else with
  // oneway=no or untagged is a two-way road with traffic both directions on one pavement
  const twoWayAt = (s: number) => {
    const tg = segAt(s)?.tags ?? {}
    if (tg.oneway === 'yes' || tg.oneway === '-1') return false
    if (tg.oneway === 'no') return true
    return !['motorway', 'motorway_link', 'trunk_link', 'primary_link'].includes(tg.highway ?? '')
  }
  /** a kerbed street (residential, tertiary…) has a gutter, no shoulder and no edge line — see props.KERBED */
  // W1 (PLAN-CITY-SWARM): which roads are CITY STREETS, from the BLOCKS that front them (houses
  // do not count: a subdivision keeps its lawns). Inline bakes carry their buildings here; a tiled
  // world's stream in later and its roads keep the suburban section (the index is empty, nothing
  // is urban). The spine is judged like a branch: Pennsylvania Avenue is a primary with a gutter,
  // not a highway with a shoulder and an edge line.
  // before anything reads a height: the facades, the walls you hit, the streets' own idea of a city
  for (const bd of manifest.buildings ?? []) bd.height_m = guessedHeight(bd)
  const urbanIx = urbanIndex(manifest.buildings)
  const urbanSpine = T.URBAN_STREETS >= 0.5 && urbanIx.branch(manifest.spine?.coords ?? [])
  /** an urban strip's ground past the kerb: 1 paved (concrete, no blades), 0 inside a green polygon (lawn) */
  const pavedAt = (x: number, z: number) => (luIndex.greenAt(x, -z) ? 0 : 1)
  const kerbedAt = (s: number) => urbanSpine || isKerbed(segAt(s)?.tags?.highway)
  const pavedHalfAt = (s: number) => pavedWidth(lanesAt(s), twoWayAt(s), kerbedAt(s)) / 2
  // How far right of the spine the asphalt's centre sits: 0 on a two-way road, half the shoulder
  // difference on a carriageway, because OSM draws a motorway down its travel lanes and not down
  // the middle of its asphalt. edgeDistance has to use this or the pavement the car and the grass
  // believe in drifts 0.9 m from the one the asphalt mesh draws — the same class of disagreement
  // the two-way width fix removed.
  const pavedOffsetAt = (s: number) => pavedOffset(twoWayAt(s), kerbedAt(s))
  const road = new THREE.Group()
  // lamps and poles, built with the road and hung under the furniture layer, where colliders look
  const roadside = new THREE.Group()
  roadside.name = 'roadside'
  const [streetFacts] = await Promise.all([loadStreetFacts(manifest.slug), signFont()])
  road.name = 'road'
  /**
   * Concrete for the bridges carried by streamed branch ways (the crossing carriageway over an
   * underpass). Filled by `addBranchBridge` as branch roads build; parented under `structures` at
   * assembly so the layer toggle reaches it. Declared here, at function scope, because the branch
   * builders live in a nested block. Rich, 2026-10-06.
   */
  const branchBridges = new THREE.Group()
  branchBridges.name = 'branchBridges'
  /** Set once `addDriveways` is defined inside the road block below; the tile pump calls it per
   *  cell to lay a streamed world's driveways as its tiles arrive (the load path lays them all). */
  /** the houses whose garages and driveways are to be planned, by cell (drives.ts); set with the roads */
  const houseUnits: { key: string; x: number; z: number; r: number; done: boolean; run: (budget: Budget) => void | Promise<void> }[] = []
  let addHousesTo: (list: Footprint[]) => void = () => {}
  /** pulls the trees of a box out and asks again who may stand there; set with the planter */
  let invalidateTrees: (x0: number, z0: number, x1: number, z1: number) => void = () => {}
  /** every walk there is, for the apron that runs under one: a tiled world brings them a cell at a time */
  const walkCovers: ((x: number, z: number) => boolean)[] = []
  if (manifest.sidewalks?.length) walkCovers.push(sidewalkCover(manifest, 0.2))
  let addDrivewaysBatch: (driveways: NonNullable<Manifest['driveways']>, stubs: NonNullable<Manifest['stubs']>) => void = () => {}
  /** Set at the branch-segment grid below; a streamed branch adds its segments as its tile arrives,
   *  so the crosswalk pass finds the nearest road direction near a crossing node. */
  let indexBranchSegment: (br: NonNullable<Manifest['branches']>[number]) => void = () => {}
  const tSurfaceSets = performance.now()
  surfaceSets ??= await loadSurfaceSets()
  bootDetail.push({ phase: 'paving: surface sets (textures)', ms: Math.round(performance.now() - tSurfaceSets) })
  /*
   * THE WORLD'S OWN TEXTURES (surfacesdoc.ts): which library material draws each road class and
   * the grasses, and the pools its buildings are drawn from. `roadSets` is what the road and the
   * strips read; it is the defaults with the world's choices laid over, and `setSurfaces` swaps
   * it and rebuilds the road when the World tab saves.
   */
  const tSurfDoc = performance.now()
  let surfacesDoc: SurfacesDoc = await loadSurfacesDoc(manifest.slug)
  bootDetail.push({ phase: 'paving: surfaces doc', ms: Math.round(performance.now() - tSurfDoc) })
  let roadSets = resolveSurfaceSets(surfaceSets, surfacesDoc)
  applyTerrainFallback(roadSets)
  /*
   * THE BUILDING CLASSES' FACADES (facades.ts): which class each footprint is and the pool its walls
   * and roof draw from — built-in, then the library's shared `/facades`, then this world's
   * `buildings.classes`. Two small fetches here; the one texture array loads with the first cell
   * that needs it. BUILDING_FACADES 0 is the palette (and the world's single pool, if it has one).
   */
  const tFacades = performance.now()
  const facades: FacadeRuntime | null = T.BUILDING_FACADES > 0 ? await loadFacades(surfacesDoc.buildings, { px: T.FACADE_TEXTURE_PX }).catch(() => null) : null
  bootDetail.push({ phase: 'paving: building facades', ms: Math.round(performance.now() - tFacades) })
  const poolOf = (doc: SurfacesDoc): TexturePool | null => {
    const b = doc.buildings
    if (!b || (!b.walls?.length && !b.roofs?.length)) return null
    const entry = (id: string) => ({ id, url: `/assetsvc/materials/${encodeURIComponent(id)}/file/albedo.jpg`, mpt: surfaceSets?.[id]?.metresPerTile ?? 2 })
    return { walls: (b.walls ?? []).map(entry), roofs: (b.roofs ?? []).map(entry), seed: b.seed ?? 1 }
  }
  const surf = manifest.surface
  // WHAT IS THE SPINE PAVED WITH. The bake's classifier reads the brightness of the air photo every
  // few metres, so shade, a car or a cloud flips it: Crofton Parkway, one asphalt street, came back as
  // 183 pieces in four materials, 53 of them concrete. OSM's `surface` decides concrete; the
  // classifier only votes, over a couple of hundred metres, on how old the asphalt is.
  const spineClass: string[] = (() => {
    if (!surf) return []
    const half = Math.max(1, Math.round(120 / surf.step_m))
    return surf.class.map((_, i) => {
      const tag = segAt(i * surf.step_m)?.tags?.surface ?? ''
      if (/^concrete/.test(tag)) return 'concrete'
      const votes = new Map<string, number>()
      // the vote is taken per block, so a boundary is one joint and not a flutter
      const mid = Math.floor(i / (2 * half)) * 2 * half + half
      for (let k = Math.max(0, mid - half); k < Math.min(surf.class.length, mid + half); k++) {
        const c = surf.class[k]
        if (/^asphalt|^chipseal/.test(c)) votes.set(c, (votes.get(c) ?? 0) + 1)
      }
      let best = 'asphalt_aged', n = 0
      for (const [c, v] of votes) if (v > n) [best, n] = [c, v]
      return best
    })
  })()
  const adjScratch = { ...NEUTRAL_ADJ }
  const classAt = (s: number) => {
    if (adjustments.active) {
      const p = spineAt(s).pos
      const a = adjustments.at(p.x, -p.z, adjScratch)
      if (a.surface_class) return a.surface_class
    }
    if (!surf) return 'asphalt_aged'
    const i = Math.min(surf.class.length - 1, Math.max(0, Math.floor(s / surf.step_m)))
    const cls = T.ROAD_DESCRIBED >= 0.5 ? spineClass[i] : surf.class[i]
    // `unknown` is the classifier saying it could not label this piece, not a surface. Used as a
    // class it resolved to no surface set and fell to a flat #444446 — crofton is 113/449 pieces
    // (2.3 km of trunk, including the whole home stretch), so the road lost its asphalt texture
    // exactly where the car spawns. Draw it as the default asphalt instead.
    return !cls || cls === 'unknown' ? 'asphalt_aged' : cls
  }
  // A continent is one mesh if the whole spine is stations() here. The streamed path draws a
  // kilometre of asphalt around where this visit starts — the level's point, not the photo
  // station — and gradeNear slides that window. The editor's whole-site preview, and
  // STREAM_LOCAL = 0, still build the one mesh they always did.
  const local = T.STREAM_LOCAL > 0 && !opts.plantWhole
  const HOME_M = 1000
  const windowedSpine = local
  const SPINE_WIN = HOME_M
  const photoS = Math.min(curveLen, Math.max(0, manifest.spine.photo_s ?? curveLen / 2))
  // A LOCAL BUILD MUST HAVE A CENTRE. Without one (`opts.focus` is fed from `?level=`'s start point,
  // else the world's home in points.json) every `local && opts.focus` guard below silently no-ops:
  // `inDisc` returns true for everything and the whole site builds at load — on crofton that is 2 s
  // of sidewalks, 0.5 s of parking and 6.5 s of crop rows for a county the car is not in. The bake's
  // photo station is the fallback because `homeS` already centres the windowed spine on it; using
  // anything else would draw the road around one point and the fields around another.
  const focus = opts.focus ?? (local ? { x: spineAt(photoS).pos.x, z: spineAt(photoS).pos.z } : undefined)
  // a road's own seed and age (visuals/pavement.ts): a street resurfaced last year beside one that was
  // not, by a hash of its id so a re-bake keeps it; an arterial is resurfaced more often than a court
  const wearOf = (id: string, highway?: string | null) => {
    const h = hash01(id)
    const kept = /^(motorway|trunk|primary|secondary)/.test(highway ?? '') ? 0.12 : 0
    return { seed: 0.01 + 0.98 * h, age: (hash01(`${id}:age`) < 0.16 ? -0.45 : (hash01(`${id}:a2`) - 0.5) * 0.5) - kept }
  }
  let homeS = photoS
  if (local && focus) {
    let best = Infinity
    const pick = (s: number) => {
      const p = spineAt(s).pos
      const d = (p.x - focus.x) ** 2 + (p.z - focus.z) ** 2
      if (d < best) { best = d; homeS = s }
    }
    for (let s = 0; s <= curveLen; s += 40) pick(s)
    const a = Math.max(0, homeS - 40)
    const b = Math.min(curveLen, homeS + 40)
    for (let s = a; s <= b; s += 5) pick(s)
  }
  let spineLo = 0
  let spineHi = manifest.spine.length_m
  if (windowedSpine) {
    spineLo = Math.max(0, homeS - SPINE_WIN)
    spineHi = Math.min(curveLen, homeS + SPINE_WIN)
  }
  const spanStations = (s0: number, s1: number) => {
    const st: { pos: THREE.Vector3; dir: THREE.Vector3; s: number }[] = []
    // Snap the window to the global 6 m station grid. roadMesh decides a lane dash from the
    // ABSOLUTE station (`s mod 12 < 3`), so a window that starts at an arbitrary arc length
    // (homeS − 1000) shifts the phase. If that phase lands in [3, 9) neither of the two 6 m
    // stations in a 12 m cycle satisfies the test and THE WINDOW PAINTS NO LANE DASHES AT ALL —
    // crofton's home window (s0 ≈ 1685.4) did exactly this and the northbound lanes lost every
    // divider. Branch and sibling roads start at s=0, so they never showed it.
    for (let s = Math.floor(s0 / 6) * 6; s <= s1; s += 6) {
      const p = spineAt(s)
      const dir = p.dir.clone().setY(0)
      if (dir.lengthSq() > 1e-8) dir.normalize()
      st.push({ pos: p.pos, dir, s })
    }
    return st
  }
  /** the stretch of it that has its asphalt */
  let spineDrawn: [number, number] = [spineLo, spineHi]
  let mainSt = windowedSpine ? spanStations(spineLo, spineHi) : stations(spineAt, manifest.spine.length_m, 6)
  let pavedS = windowedSpine ? homeS : 0
  // --- where the roads meet -----------------------------------------------------------------
  // Three sources, all already in the bake: a network's `branches[].junctions`, the mouth of
  // every `stub` (the end nearest one of our carriageways), and on a single-road site the
  // `crossings` whose relation is a merge or a grade crossing. Paint is suppressed inside these
  // circles, which is how an intersection stops being two sets of lines crossing each other.
  const junctions: { x: number; z: number; r: number }[] = []
  {
    const pushJ = (x: number, z: number, r: number) => junctions.push({ x, z, r })
    for (const br of manifest.branches ?? []) {
      for (const j of br.junctions ?? []) {
        const w = toWorld(j.x, j.y, 0)
        pushJ(w.x, w.z, Math.max(T.JUNCTION_CLEAR, (branchLanes(br.lanes) * T.LANE_WIDTH) / 2 + T.JUNCTION_CLEAR * 0.4))
      }
    }
    for (const sb of manifest.stubs ?? []) {
      const c = sb.coords ?? []
      if (c.length < 2) continue
      // the mouth is whichever end sits on one of our roads; the far end is a dead stop
      for (const e of [c[0], c[c.length - 1]]) {
        const w = toWorld(e[0], e[1], 0)
        pushJ(w.x, w.z, Math.max(T.JUNCTION_CLEAR, ((sb.lanes ?? 2) * T.LANE_WIDTH) / 2 + T.JUNCTION_CLEAR * 0.4))
      }
    }
    if (!(manifest.branches?.length ?? 0)) {
      for (const c of manifest.crossings ?? []) {
        if (c.relation !== 'merge' && c.relation !== 'grade') continue
        const p = spineAt(Math.min(manifest.spine.length_m, Math.max(0, c.s)))
        pushJ(p.pos.x, p.pos.z, T.JUNCTION_CLEAR)
      }
    }
  }
  /**
   * Is this marking inside a junction? Asked per marking quad, at that line's own lateral offset.
   * With the bake's junction model the cut is per ARM, at that arm's stop line
   * (`junctionPaintCut`); the circles above are the fallback for a bake without one.
   */
  const sectorCut = manifest.intersections && ((manifest.intersections.paint?.length ?? 0) || manifest.intersections.list?.length) ? junctionPaintCut(manifest) : null
  const paintGrid = new Map<string, { x: number; z: number; r: number }[]>()
  let paintReach = 1
  if (T.STREAM_LOCAL > 0 && junctions.length > 64) {
    const cell = 200
    for (const j of junctions) {
      paintReach = Math.max(paintReach, Math.ceil(j.r / cell))
      const k = `${Math.floor(j.x / cell)},${Math.floor(j.z / cell)}`
      const arr = paintGrid.get(k)
      if (arr) arr.push(j)
      else paintGrid.set(k, [j])
    }
  }
  const paintOff = (x: number, z: number) => {
    if (sectorCut) return sectorCut(x, z)
    if (paintGrid.size) {
      const cell = 200
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell)
      for (let a = -paintReach; a <= paintReach; a++) for (let b = -paintReach; b <= paintReach; b++) {
        const arr = paintGrid.get(`${cx + a},${cz + b}`)
        if (!arr) continue
        for (const j of arr) if ((j.x - x) ** 2 + (j.z - z) ** 2 < j.r * j.r) return true
      }
      return false
    }
    for (const j of junctions) if ((j.x - x) ** 2 + (j.z - z) ** 2 < j.r * j.r) return true
    return false
  }

  // the asphalt and paint are rebuilt when a road knob moves (F6 → road), so keep the builders
  /*
   * WHERE THE BAKED ROAD IS NOT DRAWN, by station along the spine.
   *
   * A stunt fixture replaces a stretch of road rather than sitting on it (src/stunts.ts), so the
   * two must not both exist. Mutable and re-read on every build, because fixtures are placed and
   * dragged in the editor and the road has to follow without a reload.
   */
  let roadSkip: ((chain: number, s: number) => boolean) | null = null
  // a builder takes the skip it should apply, so the same one makes the base road and the holed one
  type RoadSkip = ((chain: number, s: number) => boolean) | null
  const roadBuilders: ((skip: RoadSkip) => THREE.Object3D)[] = [
    (skip) => roadMesh(mainSt, lanesAt, classAt, roadSets, 0.02, twoWayAt, paintOff, kerbedAt, skip ? (s: number) => skip(0, s) : null, wearOf(manifest.spine.id ?? manifest.slug, manifest.spine.segments[0]?.tags?.highway)),
  ]
  let roadParts: THREE.Object3D[] = []
  /*
   * THE BAKED ROAD IS A LAYER, AND A STUNT IS ANOTHER LAYER OVER IT.
   *
   * Rich, 2026-09-29: *"would require all of these fixtures to be layers on top of the map instead
   * of baked into it, the underlying OSM data should exist and the stunts modify on top of the base
   * data"*. He is right, and the first cut of this was wrong: `setRoadSkip` REBUILT the road with a
   * hole in it, which makes a fixture's presence a property of the OSM geometry. A program that
   * hides a loop at runtime would then have to rebuild the road to get its tarmac back, and the
   * base data would only exist in whatever state the last fixture left it.
   *
   * So the whole road is built once and KEPT. When something asks for holes, a second version is
   * built with them and the whole one is hidden — both are in the graph, the base is never
   * destroyed, and clearing the skip is a visibility flip and a dispose rather than a rebuild.
   */
  let roadBase: THREE.Object3D[] = []
  let roadHoled: THREE.Object3D[] = []
  const forget = (o: THREE.Object3D) => {
    road.remove(o)
    disposeDeep(o)
    const i = roadParts.indexOf(o)
    if (i >= 0) roadParts.splice(i, 1)
  }
  /**
   * `rebuildBase` throws the base away and builds it again — for a change of road WIDTH, which
   * changes the geometry rather than what is hidden.
   */
  /*
   * THE BRANCHES GET THEIR HOLES TOO. A branch's road is built lazily, one chunk at a time, as the
   * eye reaches it — so the fixture placed on Patuxent River Road (Rich, 2026-09-30, with the road
   * still drawn through his loop) has to hole a mesh that may not exist yet, and one that already
   * does. `holeBranches` is filled in where the branches are built, below, and is called from
   * `buildRoads` whenever the skip changes and from the lazy builder whenever a branch appears.
   */
  let holeBranches = () => {}
  const buildRoads = (rebuildBase = false) => {
    if (rebuildBase) {
      for (const o of roadBase) forget(o)
      roadBase = []
    }
    if (!roadBase.length) {
      roadBase = roadBuilders.map((b) => b(null))
      for (const o of roadBase) { road.add(o); roadParts.push(o) }
    }
    for (const o of roadHoled) forget(o)
    roadHoled = []
    if (!roadSkip) {
      for (const o of roadBase) { o.userData.replaced = false; o.visible = true }
      holeBranches()
      return
    }
    roadHoled = roadBuilders.map((b) => b(roadSkip))
    for (const o of roadHoled) { road.add(o); roadParts.push(o) }
    holeBranches()
    /*
     * ONLY THE BASE BUILDERS' OWN OUTPUT IS HIDDEN.
     *
     * `roadParts` is everything in the road group that has to be disposed with the site — and the
     * BRANCH roads are appended to it lazily, one per chunk, as the eye reaches them. The first
     * version of this hid all of `roadParts`, so putting a stunt anywhere made every secondary road
     * in the world disappear while only the spine came back in its holed form (Rich, 2026-09-29:
     * "placing stunts on secondary roads makes the secondary roads no longer render, just the stunt
     * is there").
     */
    for (const o of roadBase) { o.userData.replaced = true; o.visible = false }
  }
  // spine stations every 5 m, for "what is the road doing next to this point" lookups.
  // A long spine keeps the same answer from a 200 m grid plus a local refine, instead of one
  // station per 5 m for the whole continent. Short spines, and STREAM_LOCAL = 0, keep the array.
  const nearestSpine = ((): ((x: number, z: number) => { x: number; z: number; y: number; s: number; dist: number }) => {
    if (!(T.STREAM_LOCAL > 0 && curveLen > 20000)) {
      const spineSt: { x: number; z: number; y: number; s: number }[] = []
      for (let s = 0; s <= curveLen; s += 5) {
        const p = spineAt(s).pos
        spineSt.push({ x: p.x, z: p.z, y: p.y, s })
      }
      return (x, z) => {
        let best = Infinity, bi = 0
        for (let i = 0; i < spineSt.length; i += 10) {
          const d = (spineSt[i].x - x) ** 2 + (spineSt[i].z - z) ** 2
          if (d < best) { best = d; bi = i }
        }
        for (let i = Math.max(0, bi - 10); i <= Math.min(spineSt.length - 1, bi + 10); i++) {
          const d = (spineSt[i].x - x) ** 2 + (spineSt[i].z - z) ** 2
          if (d < best) { best = d; bi = i }
        }
        return { ...spineSt[bi], dist: Math.sqrt(best) }
      }
    }
    const cell = 200
    const grid = new Map<string, { x: number; z: number; y: number; s: number }[]>()
    for (let s = 0; s <= curveLen; s += 50) {
      const p = spineAt(s).pos
      const rec = { x: p.x, z: p.z, y: p.y, s }
      const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`
      const arr = grid.get(k)
      if (arr) arr.push(rec)
      else grid.set(k, [rec])
    }
    return (x, z) => {
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell)
      let best = Infinity
      let hit = { x, z, y: 0, s: 0 }
      const scan = (n: number) => {
        for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
          const arr = grid.get(`${cx + a},${cz + b}`)
          if (!arr) continue
          for (const p of arr) {
            const d = (p.x - x) ** 2 + (p.z - z) ** 2
            if (d < best) { best = d; hit = p }
          }
        }
      }
      scan(1)
      if (best === Infinity) scan(4)
      const s0 = Math.max(0, hit.s - 50), s1 = Math.min(curveLen, hit.s + 50)
      for (let s = s0; s <= s1; s += 5) {
        const p = spineAt(s).pos
        const d = (p.x - x) ** 2 + (p.z - z) ** 2
        if (d < best) { best = d; hit = { x: p.x, z: p.z, y: p.y, s } }
      }
      return { ...hit, dist: Math.sqrt(best === Infinity ? 0 : best) }
    }
  })()
  // the other carriageway of a divided highway shares the spine's grade — including its bridge
  // decks, which the lidar profile measured on OUR lanes only. Close to the spine the sibling
  // takes the spine's road height (plus 0.4 m like the spine); further out it is its own road on
  // the DEM (a ramp peeling away, a frontage road). The band between the two is a RAMP, not a
  // step: a hard cut at 60 m left a vertical wall wherever the road stood on a fill, which on an
  // interchange reads as a tower in the road (Rich, 2026-10-12).
  const sibAts: { at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }; len: number; spineS: (s: number) => number }[] = []
  for (const sib of siblings) {
    if (sib.length < 2) continue
    const raw2 = sib.map(([x, y]) => {
      const wz = -y
      const n = nearestSpine(x, wz)
      const ground = bareAt(x, y) + rules.lift
      const t = THREE.MathUtils.smoothstep(n.dist, 40, 80)
      const z = n.y + (ground - n.y) * t
      return new THREE.Vector3(x, z, wz)
    })
    const c2 = new THREE.CatmullRomCurve3(raw2, false, 'centripetal')
    c2.arcLengthDivisions = Math.max(100, raw2.length * 8)
    const len2 = c2.getLength()
    if (!(len2 > 1)) continue // a sibling whose points coincide (see the branch guard below)
    const sibAt = (s: number) => {
      const u = Math.min(1, Math.max(0, s / len2))
      return { pos: c2.getPointAt(u), dir: c2.getTangentAt(u) }
    }
    sibAts.push({ at: sibAt, len: len2, spineS: (s: number) => { const p = sibAt(s).pos; return nearestSpine(p.x, p.z).s } })
    roadBuilders.push(() => roadMesh(stations(sibAt, len2, 6), () => 2, () => 'asphalt_aged', roadSets, 0.02, () => false, paintOff))
  }
  mark('paving: spine mesh setup + siblings')
  // --- network branches: every other road of a network site is a first-class carriageway --------
  // Its grade is its own lidar profile (the bake densified it like the spine), its lanes and
  // direction its own OSM tags; it gets stations in the edge grid (so grass, trees and the car
  // know it is pavement), an asphalt+paint mesh, and below, its own strip. Kept apart from the
  // divided-highway siblings: those share the spine's grade and widen the spine's strip.
  // `road` builds the branch's asphalt and paint; it runs inside the branch's lazy unit, with its strip
  // one per branchAts entry, same order: the raw graded points and a way to rebuild the curve after they move
  const branchRaw: { br: NonNullable<Manifest['branches']>[number]; rawB: THREE.Vector3[]; dirty: boolean; recurve: () => void }[] = []
  const branchAts: { at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }; len: number; half: number; /** kerbed: as drawn, class or city; off: the asphalt's centre from the line, + right (props.pavedOffset) */ kerbed: boolean; off: number; name: string; ref: string | null; lanes: number; /** `lanes`, narrowing to the road that carries on */ lanesAt: (s: number) => number; twoWay: boolean; highway: string | null; /** a city street (streetsection.ts, W1): kerbed, kept verge */ urban: boolean; /** turns on 10-20 m: swept finer */ tight: boolean; road: (skip?: ((s: number) => boolean) | null) => THREE.Group; bounds: [number, number, number, number] }[] = []
  const laterBranches: NonNullable<Manifest['branches']>[number][] = []
  // Roads whose box sits inside a kilometre of the start, plus the roads that meet them, are
  // built now so the junction grade is settled before any asphalt exists. The rest wait for the
  // car. STREAM_LOCAL = 0, and the editor preview, take every branch here.
  const homePt = local && focus ? new THREE.Vector3(focus.x, spineAt(homeS).pos.y, focus.z) : spineAt(homeS).pos
  // Land use streams in with the tiles. The rings feed a growing point-in-polygon index (zoning.ts)
  // for the grass and an incremental crop-field builder; the index is seeded from whatever is
  // resident (nothing on a tiled world). `addLanduseCell` is assigned by the crop block below and
  // consumed by `hydrateCell`, which is why both live in the function scope rather than the block.
  const luIndex = landuseZone(manifest)
  let addLanduseCell: ((list: NonNullable<Manifest['landuse']>, key: string) => void) | null = null
  const branchTouches = (coords: [number, number, number?][], px: number, pz: number, rad: number) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of coords) {
      if (p[0] < x0) x0 = p[0]
      if (p[0] > x1) x1 = p[0]
      if (p[1] < y0) y0 = p[1]
      if (p[1] > y1) y1 = p[1]
    }
    const z0 = -y1, z1 = -y0
    const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0
    const dz = pz < z0 ? z0 - pz : pz > z1 ? pz - z1 : 0
    return dx * dx + dz * dz <= rad * rad
  }
  const takeNow = new Set<NonNullable<Manifest['branches']>[number]>()
  if (local) {
    const all = manifest.branches ?? []
    for (const br of all) if (br.coords && br.coords.length >= 2 && branchTouches(br.coords, homePt.x, homePt.z, HOME_M)) takeNow.add(br)
    const byRoad = new Map<string, NonNullable<Manifest['branches']>[number]>()
    for (const br of all) if (br.id) byRoad.set(br.id, br)
    const extra: NonNullable<Manifest['branches']>[number][] = []
    for (const br of takeNow) for (const j of br.junctions ?? []) for (const other of j.with ?? []) {
      const o = byRoad.get(other)
      if (o) extra.push(o)
    }
    for (const o of extra) takeNow.add(o)
  }
  const takenBranchKeys = new Set<string>()
  const liftsOf = new Map<string, [number, number][][]>()
  for (const r of bridgeRecords ?? []) if (r.road && r.lift) liftsOf.set(r.road, [...(liftsOf.get(r.road) ?? []), r.lift])
  const takeBranch = (br: NonNullable<Manifest['branches']>[number]): boolean => {
    if (!br.coords || br.coords.length < 2) return false
    /*
     * A WAY IS NOW WRITTEN INTO EVERY TILE IT CROSSES, so the same branch arrives again with the
     * next tile along its length. Without this the road would be built twice — two meshes, two
     * splines, two sets of stations — everywhere two of its tiles are loaded together. Dedupe by
     * the bake's `id`, falling back to a coordinate fingerprint for an un-id'd branch.
     */
    const key = branchKey(br)
    if (takenBranchKeys.has(key)) return false
    takenBranchKeys.add(key)
    // a map from before the bake put its roads up on their bridges says here how high the deck is
    const lifts = liftsOf.get(br.id ?? '')
    let run = 0
    const rawB = br.coords.map(([x, y, z], k, all) => {
      if (lifts && k) run += Math.hypot(x - all[k - 1][0], y - all[k - 1][1])
      const deck = lifts ? lifts.reduce<number | null>((v, l) => v ?? liftAt(l, run), null) : null
      return toWorld(x, y, (deck ?? (Number.isFinite(z) ? z : bareAt(x, y))) + rules.lift)
    })
    // a circle's ribbon closes on itself without a corner
    const curveB = () => (br.circle && rawB.length > 4 && rawB[0].distanceTo(rawB[rawB.length - 1]) < 1 ? new THREE.CatmullRomCurve3(rawB.slice(0, -1), true, 'centripetal') : new THREE.CatmullRomCurve3(rawB, false, 'centripetal'))
    let cB: THREE.CatmullRomCurve3 = curveB()
    cB.arcLengthDivisions = Math.max(100, rawB.length * 8)
    let lenB = cB.getLength()
    // A branch whose points all coincide has no length, and s / 0 is NaN: getPointAt(NaN) reads
    // an undefined point and the WHOLE site fails to load ("piedmont: load failed ... reading
    // 'x'"). A re-vector on 2026-09-26 produced one such branch on crofton-triangle and took the
    // viewer down for everyone until this guard. A road shorter than a metre is not a road.
    if (!(lenB > 1)) {
      console.warn(`${manifest.slug}: branch ${(br as { id?: string }).id ?? br.name ?? '?'} has ${rawB.length} points and ${lenB.toFixed(2)} m of length — skipped`)
      return false
    }
    const atB = (s: number) => {
      const u = Math.min(1, Math.max(0, s / lenB))
      return { pos: cB.getPointAt(u), dir: cB.getTangentAt(u) }
    }
    atB.y = (s: number) => cB.getPointAt(Math.min(1, Math.max(0, s / lenB))).y
    const lanesB = branchWidthLanes(br), twoWayB = branchTwoWay(br)
    // a city street is kerbed whatever its class: Pennsylvania Avenue is a primary with a gutter,
    // not a highway with a shoulder and an edge line (streetsection.ts, URBAN_STREETS)
    const urbanB = T.URBAN_STREETS >= 0.5 && urbanIx.branch(br.coords)
    const kerbedB = isKerbed(br.highway) || urbanB
    const halfB = pavedWidth(lanesB, twoWayB, kerbedB) / 2
    let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity
    for (const q of rawB) { if (q.x < bx0) bx0 = q.x; if (q.x > bx1) bx1 = q.x; if (q.z < bz0) bz0 = q.z; if (q.z > bz1) bz1 = q.z }
    /*
     * `bi` IS CAPTURED HERE, not read inside the closure.
     *
     * It used to say `branchAts[branchRaw.length - 1].len = lenB`, and `branchRaw.length` is read
     * when `recurve` RUNS, not when it is pushed — by then it is 427. So every junction-warped
     * branch wrote its own new length into the LAST branch's entry. On crofton-triangle the last
     * branch is Riedel Road, 2,515 m of tertiary that is superior at all thirteen of its
     * junctions, so it never recurves and never repaired itself: it ended up carrying the length
     * of Hawk Hollow Drive, 271 m.
     *
     * `addStations` bounds its loop with that length, so 2,235 m of Riedel Road had asphalt drawn
     * full length (the mesh uses the closure's own `lenB`, which was right) and NO DISTANCE FIELD
     * AT ALL. Grass, trees, the verge, the car's on-road test and the road-name readout were all
     * blind to it — the field answered "+57 m to the nearest road" while you stood on it, which
     * is how grass came to be growing through the asphalt there (Rich, 2026-09-27).
     */
    const bi = branchAts.length
    branchRaw.push({ br, rawB, dirty: false, recurve: () => { cB = curveB(); cB.arcLengthDivisions = Math.max(100, rawB.length * 8); lenB = cB.getLength(); branchAts[bi].len = lenB } })
    branchAts.push({ at: atB, len: lenB, half: halfB, name: br.name ?? br.ref ?? 'branch', ref: br.ref ?? null, lanes: lanesB, lanesAt: laneEnds(lanesB, kerbedB ? null : br.end_lanes, () => lenB, br.fork_lanes), twoWay: twoWayB, highway: br.highway ?? null, urban: urbanB, kerbed: kerbedB, off: pavedOffset(twoWayB, kerbedB), bounds: [bx0, bz0, bx1, bz1], tight: !!br.circle || lenB < TIGHT_M, road: (skip = null) => roadMesh(stations(atB, lenB, br.circle || lenB < TIGHT_M ? 2 : 6), branchAts[bi].lanesAt, () => 'asphalt_aged', roadSets, 0.02, () => twoWayB, paintOff, () => kerbedB, skip, wearOf(br.id ?? br.name ?? `b${bi}`, br.highway)) })
    return true
  }
  const branchTiles = manifest.vt?.branch ?? []
  const branchTiled = !!(manifest.vt?.cells?.length && branchTiles.length && manifest.vt.dir)
  const branchSize = manifest.vt?.size_m || 1000
  // A tiled world streams its branch network with its vector tiles: the home tiles are taken now,
  // so the junction grade is settled before any asphalt is built, and the rest arrive through the
  // pump and meet as they come (the `branch-cell` units listed at the end of the paving block). An
  // untiled world still has every branch resident.
  const inHomeBranchCell = (t: { x: number; y: number }) => !!focus
    && t.x >= Math.floor((focus.x - HOME_M) / branchSize) && t.x <= Math.floor((focus.x + HOME_M) / branchSize)
    && t.y >= Math.floor((-focus.z - HOME_M) / branchSize) && t.y <= Math.floor((-focus.z + HOME_M) / branchSize)
  if (branchTiled) {
    for (const t of branchTiles) {
      if (!inHomeBranchCell(t)) continue
      const files = await loadVectorTile(manifest.slug, manifest.vt!.dir, t.x, t.y)
      relieveCell(files)
      for (const br of (files.branches ?? []) as NonNullable<Manifest['branches']>) takeBranch(br)
    }
  } else {
    for (const br of manifest.branches ?? []) {
      if (!br.coords || br.coords.length < 2) continue
      if (local && chm && !takeNow.has(br)) { laterBranches.push(br); continue }
      takeBranch(br)
    }
  }
  mark('paving: branch curves')
  // --- ROADS MEET AT THE SAME HEIGHT ---------------------------------------------------------
  // Every road carries its own lidar grade, and two profiles measured independently do not agree
  // where the roads meet: Saint Stephens Church Road reached Chesterfield Road 1.3–1.9 m above it
  // (crownsville, measured in probes/crosssection.mjs), a cliff across the junction with
  // the DEM saying the ground was Chesterfield's height. The bake owns the profiles; the viewer
  // owns the promise that a junction is one surface. So at every junction the INFERIOR road is
  // re-graded to meet the superior one — the bake's own `superior` approach flag, else the spine
  // if the node sits on it, else the better road class (the longer road on a tie) — with the
  // correction fading out over JUNCTION_MEET_M along the inferior road. The superior road, and
  // the spine always, keep their grade.
  const junctionMeet = { junctions: 0, warped: 0, maxStep: 0, noTarget: 0 }
  // Where the junction meet's wall time goes. `sync` re-meets the whole network once per arriving
  // branch tile, and at 200 mph those tiles arrive faster than one pump unit at a time can drain
  // them — a probe reads this to see whether the meet, not the asphalt, is the backlog.
  const meetStats = { calls: 0, branches: 0, lastMs: 0, worstMs: 0, totalMs: 0 }
  /** the roads bent to meet another, and between which of their metres */
  type Bent = { i: number; s0: number; s1: number }
  let finishJunctions: (budget?: Budget) => Promise<Bent[]> = async () => []
  // node -> junction, so a branch knows the priority facts at the node it meets. A tiled world adds
  // to it as intersection tiles arrive (hydrateCell), and `finishJunctions` re-runs the meet.
  const xByNode = new Map<number, NonNullable<Manifest['intersections']>['list'][number]>()
  {
    const nodeRoads = new NodeRoads()
    // A graded pyramid's ground was met by the bake, and the asphalt has to meet the same way or the
    // wheels leave it: a world baked before the node rule (`meet`) keeps the old one until re-baked.
    const byName = !gradedBake || L.pyramid?.meet === 'named', byNode = byName || L.pyramid?.meet === 'node'
    const spineWays = new Set((manifest.spine.segments ?? []).map((g) => `r${(g as { osm_id?: number }).osm_id}`))
    const byId = new Map<string, number>()
    branchRaw.forEach((b, i) => { if (b.br.id) byId.set(b.br.id, i) })
    for (const x of manifest.intersections?.list ?? []) for (const n of x.nodes ?? []) xByNode.set(n, x)
    /** a road's graded height at the raw vertex nearest (x, z) — at a node, that vertex IS the node */
    const heightOf = (i: number, x: number, z: number) => {
      let best = Infinity, y = NaN
      for (const q of branchRaw[i].rawB) { const d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < best) { best = d; y = q.y } }
      return best < 6 * 6 ? y : NaN
    }
    const MEET = T.JUNCTION_MEET_M
    // junction -> what it met: a better road that streams in later is met again, the same one is not
    const metJunction = new Map<string, string>()
    const spineNear = new Map<string, { dist: number; y: number }>()
    // per branch, the vertices already met: a second junction near by leaves them where they are
    const metAt = new Map<number, Set<number>>()
    /** per branch bent in this pass, the first and the last vertex it was bent at */
    const bentAt = new Map<number, { lo: number; hi: number }>()
    const metreOf = (pts: readonly THREE.Vector3[], k: number) => { let s = 0; for (let q = 1; q <= k; q++) s += pts[q].distanceTo(pts[q - 1]); return s }
    const meetOne = (b: (typeof branchRaw)[number], i: number) => {
      for (const j of b.br.junctions ?? []) {
        const key = `${i}:${j.node ?? j.x},${j.y}`
        const w = toWorld(j.x, j.y, 0)
        const x = j.node != null ? xByNode.get(j.node) : undefined
        const mine = x?.approaches.find((a) => a.road === b.br.id)
        if (mine?.superior) continue
        const sup = x?.approaches.find((a) => a.superior && a.road !== b.br.id)
        let ns = spineNear.get(key)
        if (!ns) spineNear.set(key, ns = nearestSpine(w.x, w.z))
        // the bake's superior road, if it is at THIS node (one junction can span the two nodes of a
        // median); else the spine under the node; else the first of the roads that share it
        const supK = sup ? byId.get(sup.road) : undefined
        let k = supK ?? -1
        let spine = !!sup && spineWays.has(sup.road) && (!byName || joinsSpine(j, manifest.spine))
        // one crossroads can take in the nodes of a ramp on the bridge and those under it (grade.py)
        if (byName && k >= 0 && !nodeRoads.has(j.node, k)) k = -1
        if (!spine && (k < 0 || (byNode && !Number.isFinite(heightOf(k, w.x, w.z))))) { spine = ns.dist < 4 && (!byName || joinsSpine(j, manifest.spine)); k = byNode ? nodeRoads.above(branchRaw, i, j.node) : -1 }
        const to = spine ? 'spine' : k < 0 ? '' : `${k}`
        if (to && metJunction.get(key) === to) continue
        const target = spine ? ns.y : k < 0 ? NaN : heightOf(k, w.x, w.z)
        if (!Number.isFinite(target)) { junctionMeet.noTarget++; continue }
        let vi = -1, best = Infinity
        b.rawB.forEach((q, k) => { const d = (q.x - w.x) ** 2 + (q.z - w.z) ** 2; if (d < best) { best = d; vi = k } })
        if (vi < 0 || best > 6 * 6) continue
        metJunction.set(key, to)
        const step = target - b.rawB[vi].y
        const pins = metAt.get(i) ?? new Set<number>()
        if (byNode) metAt.set(i, pins.add(vi))
        junctionMeet.junctions++
        if (Math.abs(step) < 0.05) continue
        junctionMeet.warped++
        if (Math.abs(step) > junctionMeet.maxStep) junctionMeet.maxStep = Math.abs(step)
        for (const dir of [-1, 1]) {
          let reach = MEET, dist = 0
          for (let k = vi + dir; k >= 0 && k < b.rawB.length && dist <= MEET; k += dir) {
            dist += Math.hypot(b.rawB[k].x - b.rawB[k - dir].x, b.rawB[k].z - b.rawB[k - dir].z)
            if (pins.has(k)) { reach = Math.min(MEET, dist); break }
          }
          dist = 0
          for (let k = vi; k >= 0 && k < b.rawB.length; k += dir) {
            if (k !== vi) dist += Math.hypot(b.rawB[k].x - b.rawB[k - dir].x, b.rawB[k].z - b.rawB[k - dir].z)
            if (dist > reach || (k !== vi && pins.has(k))) break
            if (dir === 1 && k === vi) continue // the node itself is done on the -1 pass
            b.rawB[k].y += step * (1 - THREE.MathUtils.smoothstep(dist, 0, reach))
          }
        }
        b.dirty = true
        const was = bentAt.get(i)
        if (was) { was.lo = Math.min(was.lo, vi); was.hi = Math.max(was.hi, vi) } else bentAt.set(i, { lo: vi, hi: vi })
      }
    }
    const sync = async (budget?: Budget) => {
      const t0 = performance.now()
      const warped: Bent[] = []
      try {
        branchRaw.forEach((b, i) => { if (b.br.id) byId.set(b.br.id, i) })
        // This pass re-meets EVERY branch, and it runs once per arriving branch tile — so as the
        // network grows it is O(N) a call over data that mostly does not need it, and it sits in the
        // `loadVectorTile` continuation with no yield. On dc-metro a late call measured 2.97 s in
        // `gradeStats.worstMs` on a `branch-cell` unit — the same un-budgeted freeze as the street
        // furniture, one scope down. It still re-runs (an arriving intersection can give an unmet
        // junction a target at last), but it yields per branch, so the frame paints between.
        // the roads that keep their grade first, so that nothing meets a height that then moves
        nodeRoads.add(branchRaw)
        const order = branchRaw.map((_, i) => i)
        if (byNode) order.sort((a, b) => byPrecedence(branchRaw[a].br, branchRaw[b].br))
        for (const i of order) { await budget?.tick(); meetOne(branchRaw[i], i) }
        for (let i = 0; i < branchRaw.length; i++) {
          const b = branchRaw[i]
          if (!b.dirty) continue
          await budget?.tick()
          b.recurve(); b.dirty = false
          const at = bentAt.get(i) ?? { lo: 0, hi: b.rawB.length - 1 }
          bentAt.delete(i)
          // a chord is a little shorter than its curve
          warped.push({ i, s0: metreOf(b.rawB, at.lo) - MEET - 5, s1: metreOf(b.rawB, at.hi) * 1.01 + MEET + 5 })
        }
      } finally {
        const dt = performance.now() - t0
        meetStats.calls++
        meetStats.branches = branchRaw.length
        meetStats.lastMs = dt
        meetStats.totalMs += dt
        if (dt > meetStats.worstMs) meetStats.worstMs = dt
      }
      return warped
    }
    finishJunctions = sync
    await sync()
    junctionMeet.maxStep = +junctionMeet.maxStep.toFixed(2)
  }
  mark('paving: junctions meet')
  buildRoads()
  mark('paving: primary road mesh')

  // --- trees, one per canopy cell, as tall as the lidar says ---------------------------------
  let trees: THREE.Group | undefined
  let treeCount = 0
  let updateNear: (eye: THREE.Vector3, time: number, fwd?: THREE.Vector3, pitch?: number, velocity?: THREE.Vector3) => void = () => {}
  const nearPerf: NearPerf = { roadCover: 0, trees: 0, treesPlant: 0, treesPump: 0, treesPatch: 0, treesNear: 0, treesFar: 0, treesShadow: 0, grass: 0, other: 0, water: 0, stream: 0, pyr: 0, lod: 0, grade: 0, veg: 0, total: 0 }
  let retune: () => void = () => {}
  let applySurfaces: (doc: SurfacesDoc) => void = () => {}
  const setSeason = (season: Season) => setDay(SEASON_DAY[season])
  /** the surface under something at height `from`; without one, whatever is on top (levels.ts) */
  let groundAtWorld: (x: number, z: number, from?: number) => number | null = (x, z) => heightAt(x, -z)
  /** does something that runs (dx, dz) here lie along the deck of a road? The bridge has its own rails and walls */
  /** the bridges in sight of the start; for the end of the load, when what they wait for can arrive */
  let bridgesFirst: (budget: Budget) => Promise<void> = async () => {}
  let alongDeck: (x: number, z: number, dx: number, dz: number) => boolean = () => false
  /** The ground for what never stands on a bridge: under a deck, the road or the earth below it. A map whose bridges
   * are not known has its walks over them on the deck's own word, so there it stays. */
  const beneath = (x: number, z: number): number | null => {
    const g = groundAtWorld(x, z), e = g === null || !bridges?.known ? null : heightAt(x, -z)
    return g !== null && e !== null ? groundAtWorld(x, z, -Infinity) ?? g : g
  }
  /** a building under a bridge is no higher than the bridge; false where there is no room for one */
  const fitsUnder = (b: { ring: readonly (readonly number[])[]; height_m?: number | null }): boolean => {
    let room = Infinity, under = 0
    for (const [x, y] of b.ring) { const g = groundAtWorld(x, -y), low = beneath(x, -y); if (g !== null && low !== null && g - low > 0.5) { under++; room = Math.min(room, g - low - 2.6) } }
    if (under < b.ring.length / 2) return true
    if (b.height_m) b.height_m = Math.min(b.height_m, room)
    return room > 2.2
  }
  // --- LAZY GRADING: the strips, the terrain sink and the buildings are built around the eye ---
  // A unit is a chunk of the primary strip, one branch strip, or one 500 m cell of buildings.
  // `gradeNear` starts the nearest unfinished unit inside STREAM_BUILD_M. The unit's own fill
  // (vertices, the sink, a branch's asphalt) yields on the Budget it is handed, so one chunk
  // cannot own the frame. Nothing waits on them: the ground is a formula (gradedHeight below),
  // so the car, the grass and the furniture stand on the graded surface before its mesh exists.
  interface GradeUnit { /** from how far off it is wanted, m; STREAM_BUILD_M if not said */ from?: number; key: string; x: number; z: number; r: number; /** the square it covers (x0, z0, x1, z1), where that is known better than by the circle */ box?: Box; /** the same, only for how far off it is when it may go (keeping.ts) */ block?: Box; /** the road it lays: x, y, z every so many metres */ line?: number[]; /** ... and its turn after a jump, as of a look round (`lookId`) */ turn?: { at: number; d: number }; /** puts a road in the world; asked of every unit at every yield, so kept */ road?: boolean; /** the one road it brings in */ br?: NonNullable<Manifest['branches']>[number]; /** taken: under way or finished */ done: boolean; /** what it makes is in the world */ ready?: boolean; /** asks for its file, once, before its turn comes */ warm?: () => void; run: (budget: Budget) => void | Promise<void> }
  const gradeUnits: GradeUnit[] = []
  const isRoad = (u: GradeUnit): boolean => (u.road ??= isRoadUnit(u.key))
  const signalTicks: ((time: number) => void)[] = []
  if (windowedSpine) {
    gradeUnits.push({
      key: 'spine-window',
      x: homePt.x,
      z: homePt.z,
      r: 0,
      done: true,
      run: () => {
        mainSt = spanStations(spineLo, spineHi)
        buildRoads(true)
        spineDrawn = [spineLo, spineHi]
        far?.roadChanged('spine')
      },
    })
  }
  // worstMs is the longest unsliced stretch inside a unit — the hitch a frame can feel. A unit's
  // wall time is not a hitch: the fill yields every STREAM_BUDGET_MS.
  const gradeStats = { built: 0, strips: 0, buildings: 0, ms: 0, worstMs: 0, worst: '', long: [] as { key: string; ms: number }[], recent: [] as { key: string; ms: number; wall: number; at: number }[] }
  // the style's road paint, applied to a road mesh that arrives after the style was set
  let paintNow: { centre: THREE.Color; edge: THREE.Color } | null = null
  const gradeEye = new THREE.Vector3(NaN, NaN, NaN)
  /** where the eye really is, for the readiness readout (gradeEye is the focus ahead of it) */
  const lastEyeSeen = new THREE.Vector3(NaN, NaN, NaN)
  let gradePumping = false
  let currentUnitKey = ''
  /**
   * How far a unit is from the eye for scheduling. The spine-window rebuild is positioned by
   * `pavedS`, not by the eye, and a fast drive slides `pavedS` forward faster than the pump
   * drains: the queued revamp is then left well behind the eye. Gating it on STREAM_BUILD_M (as
   * every branch and building unit is) left it unselected forever — `pavedS` had already moved,
   * so no further slide would fire either, and the spine's asphalt stayed a kilometre back with
   * the pump idle and nothing pending. Rich, 2026-10-07: the outer carriageway of the Capital
   * Beltway was grass where the car stood. One cheap unit, always in range once queued.
   */
  /** which way one looks: after a jump the road there comes first */
  const gradeLook = { x: 0, z: 0 }
  /** the travel cone the pump ranks by this frame (lod/travelcone.ts): open until the eye has moved */
  let gradeCone: TravelCone = OPEN_CONE
  /** how far over BUILD_LOW_M the eye is: from up there the far world does, and near work is further off by this */
  let gradeHigh = 0
  /**
   * How far a unit is from the eye for scheduling, in the direction of travel: the travel cone's
   * distance (lod/travelcone.ts).
   *
   * A unit whose circle covers the eye is at zero or below and always first: the ground the car
   * is standing on. Past that, a unit AHEAD is credited with how far ahead it is, up to the reach
   * (STREAM_LEAD_S of travel), so at speed the cell about to be entered ranks as if it were here;
   * a unit outside the cone — beside the car at speed, or behind it — counts several times as
   * far, so it waits, and at the STREAM_BUILD_M gate a kilometre to the side never qualifies
   * while the car is at speed. The first version ranked everything by distance to a point 230 m
   * ahead, which put the cell under the wheels outside the build window: the pump built the road
   * ahead and the car drove on unfinished ground on 20% of frames (measured under the rig,
   * 2026-10-09). Rich: "render budgets need to be focused in the direction of travel" — focused,
   * not moved. The cone's shape with speed is Rich's 2026-10-29 ask: at 300 mph the budget beside
   * the car is wasted.
   */
  const unitDist = (u: GradeUnit) => (u.key === 'spine-window' ? -Infinity : coneDistance(u.x - gradeEye.x, u.z - gradeEye.z, u.r, gradeCone) + gradeHigh)
  /** ... and how far off it really is, with nothing credited: that is the order things are built in (buildqueue.ts) */
  let nearCone: TravelCone = OPEN_CONE
  const offBy = (u: GradeUnit) => (u.key === 'spine-window' ? -Infinity : coneDistance(u.x - gradeEye.x, u.z - gradeEye.z, u.r, nearCone) + gradeHigh)
  /** ... and for its turn in the queue: a square kilometre is as far off as its near edge, not as the circle round it */
  const turnOf = (u: GradeUnit, d: number): number => {
    if (!landed || !u.line || d >= LANDING_ROAD_M) return rankOf(u.key, u.box ?? u.block ? coneDistance(...toBox((u.box ?? u.block)!, gradeEye.x, gradeEye.z), 0, nearCone) + gradeHigh : offBy(u), gradeCone.speed)
    if (u.turn?.at !== lookId) u.turn = { at: lookId, d: landingTurn(u.line, gradeEye, gradeLook) }
    return u.turn.d
  }
  /*
   * A LOT, A WALK AND A SIGN STAND ON THE GROUND AS IT IS WHEN THEY ARE BUILT, and are not moved
   * again. After a jump, or at speed, that could be a coarse tile: a car park 0.6 to 6.6 m off the
   * ground that then arrived under it. A street cell waits for the finest tiles (one coarser is
   * enough past GROUND_NEAR_M), but no longer than GROUND_WAIT_MS: some ground has no finer tile.
   */
  const GROUND_NEAR_M = 500, GROUND_WAIT_MS = 4000
  const waiting = new Map<GradeUnit, number>()
  const onItsGround = (u: GradeUnit): boolean => {
    if (!pyr || !u.key.startsWith('street:')) return true
    const now = performance.now(), since = waiting.get(u)
    if (since === undefined) waiting.set(u, now)
    else if (now - since > GROUND_WAIT_MS) return true
    const h = u.r * 0.6
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
      const x = u.x + a * h, z = u.z + b * h, c = sheetCellAt(x, 0, z)
      const need = pyr.cover.zmax - (Math.hypot(x - gradeEye.x, z - gradeEye.z) < GROUND_NEAR_M ? 0 : 1)
      if (pyr.cover.levelAt(c[0], c[1]) < need) return false
    }
    return true
  }
  /**
   * The units that could be wanted now: the unfinished ones within everybody's reach. Twenty-five thousand of them
   * were asked at every yield, a millisecond and a half each time. Looked up again when the eye has moved, when
   * there are more, and when one was taken down.
   */
  const OPEN_SLACK_M = 150
  let openUnits: GradeUnit[] = []
  const openFor = { n: -1, x: NaN, z: NaN, reach: 0, turn: 0 }
  let openTurn = 0
  const open = (): GradeUnit[] => {
    const reach = T.STREAM_BUILD_M + gradeCone.reach
    if (openFor.n === gradeUnits.length && openFor.turn === openTurn && openFor.reach >= reach && Math.hypot(gradeEye.x - openFor.x, gradeEye.z - openFor.z) < OPEN_SLACK_M) return openUnits
    openFor.n = gradeUnits.length; openFor.turn = openTurn; openFor.reach = reach + OPEN_SLACK_M; openFor.x = gradeEye.x; openFor.z = gradeEye.z
    // (NaN before there is an eye: then all of them)
    openUnits = gradeUnits.filter((u) => u.key === 'spine-window' || (!u.done && !(Math.hypot(u.x - gradeEye.x, u.z - gradeEye.z) - u.r > Math.max(openFor.reach, (u.from ?? 0) + gradeCone.reach + OPEN_SLACK_M) + OPEN_SLACK_M)))
    return openUnits
  }
  /** the nearest unfinished unit inside STREAM_BUILD_M of the eye that has its ground, or null */
  const nextUnit = (before = Infinity): GradeUnit | null => {
    let best: GradeUnit | null = null, bd = before
    for (const u of open()) {
      if (u.done) continue
      const d = unitDist(u)
      if (d > (u.from ?? T.STREAM_BUILD_M)) { if (waiting.size) waiting.delete(u); continue }
      // the primary's road is there already: its bridges before anything as near
      const rank = turnOf(u, d) - (u.key.startsWith('far-bridge:spine') ? T.STREAM_BUILD_M : 0)
      if (rank < bd && onItsGround(u)) { bd = rank; best = u }
    }
    if (best) waiting.delete(best)
    return best
  }
  /**
   * After a jump across the map everything round the landing is new. Until it stands the builder has a good part of
   * each frame: a few slow frames, and not seconds of bare ground.
   */
  let landedAt = -Infinity
  let landed = false
  const landing = () => (landed = performance.now() - landedAt < LANDING_MS)
  /** counts the times the eye has moved or turned enough to rank the roads round it again */
  let lookId = 0
  const lookFrom = { x: NaN, z: NaN, dx: 0, dz: 0 }
  /** the nearest road that cannot wait: under the car, or on its way */
  const roadDue = (): GradeUnit | null => {
    const now = landing()
    let best: GradeUnit | null = null, bd = now ? LANDING_ROAD_M : ROAD_DUE_M
    for (const u of open()) {
      if (u.done || !isRoad(u)) continue
      const d = u.box || now ? turnOf(u, unitDist(u)) : unitDist(u)
      if (d < bd) { bd = d; best = u }
    }
    return best
  }
  /** a road that gets in between what is being built: so near that it would be missed, not merely on the way */
  const roadNow = (): GradeUnit | null => {
    if (landing()) return roadDue()
    let best: GradeUnit | null = null, bd = roadLead(gradeCone.speed, ROAD_DUE_M)
    for (const u of open()) if (!u.done && isRoad(u)) { const d = turnOf(u, unitDist(u)); if (d < bd) { bd = d; best = u } }
    return best
  }
  let due = false // as of the last yield: asked for every tick it would cost more than the work
  const pumpSlice = () => Math.max(sliceFor(scaledMs(T.STREAM_BUDGET_MS), frameIdle, due), landing() ? landingSlice(due, performance.now() - landedAt) : 0)
  /**
   * Over nought while a road is being taken into the network, or a house's drive is: another one started
   * in the middle would be met by half of it. Only what stands beside the roads is interrupted.
   */
  let whole = 0
  /** the units under way: one, the ones that interrupted it, and the ones it needed first */
  const making: GradeUnit[] = []
  const isDue = () => !!roadDue() || making.some((u) => isRoad(u) && unitDist(u) < ROAD_DUE_M)
  const inOnePiece = async (u: GradeUnit, budget: Budget) => {
    whole++
    making.push(u)
    try { await u.run(budget) } finally { whole--; making.splice(making.indexOf(u), 1) }
  }
  let treeDecided: (x: number, z: number) => boolean = () => true
  /** is a road finished, and drawn, between these shares of its length? For the far roads under it */
  let farFinished: (id: string, f0: number, f1: number) => boolean = () => false
  /** the road at a point ON one (`y`: at this height): 0 nothing drawn, 1 its plain ribbon, 2 finished. Asked of the bake's own lines (probes/lateness.mjs). In a tunnel no ribbon is seen */
  const roadStands = (x: number, z: number, y?: number): number => (roadReadyOut(x, z, y) ? 2 : far?.roadAt(x, -z) && !(y !== undefined && dugOut(x, z, y)) ? 1 : 0)
  const presence = (x: number, z: number) => {
    const out = { road: edgeDistanceWorld(x, z) > 0 || roadReadyOut(x, z) ? 2 : 0, building: 2, tree: treeDecided(x, z) ? 2 : far?.woodsAt(x, -z, lastEyeSeen.x, -lastEyeSeen.z) ?? 0, furniture: 2 }
    for (const u of gradeUnits) {
      if (u.ready || (u.done && !making.length && !gradePumping)) continue
      const kind = u.key.startsWith('buildings:') ? 'building' : u.key.startsWith('street:') ? 'furniture' : null
      if (kind && Math.hypot(u.x - x, u.z - z) < u.r * 0.9) out[kind] = Math.min(out[kind], kind === 'building' ? far?.houseAt(u.key) ?? 0 : 0)
    }
    return out
  }
  /** the woods to the horizon and the plain buildings far ahead (farworld.ts); null: there is no worker, or it is switched off */
  let far: FarWorld | null = null
  let farWoods = false
  const farStart = new THREE.Vector3()
  /** road stations laid since the far worker was last told (keepout.ts), and whether they are all of them again */
  let laid: number[] = []
  let laidAfresh = false
  let laying = T.FAR_WORLD > 0
  const lay = (p: Station) => { if (laying) laid.push(p.x, p.z, p.dx, p.dz, p.half, p.off, p.band ?? T.EDGE_BAND_M) }
  const farGround = (lots: Manifest['parking'], water: Manifest['water'] | undefined) => { if (farWoods && !manifest.vt?.cells?.length) far?.addGround((lots ?? []).filter((l) => l.ring?.length >= 3 && isPaved(l.kind)), water?.lines ?? [], water?.areas ?? []) }
  let farUpdate: (eye: THREE.Vector3, cone: TravelCone) => void = () => {}
  const pendingNear = () => { let n = 0; for (const u of open()) if (!u.done && unitDist(u) <= (u.from ?? T.STREAM_BUILD_M)) n++; return n }
  // THE PUMP IS A MACROTASK LOOP, NOT A FRAME HOOK. Building on requestAnimationFrame would tie
  // the build to the frame rate (a slow frame, a hidden tab: no build — see reference-raf-budget-
  // deadlock), so the frame only tells the pump where the eye is. One unit runs at a time. Its
  // fill yields on the Budget (rAF, or a timer if no frame is coming). The first slice is a
  // setTimeout(0) so the frame that noticed the eye paints before any vertex is written. A hidden
  // tab does not yield: setTimeout there is about 1 Hz and the build would never finish.
  const pump = async () => {
    if (gradePumping) return
    gradePumping = true
    // backgrounded by the frame heartbeat as well as by document.hidden (pageactive.ts)
    const visible = () => !isBackgrounded()
    try {
      if (visible()) await new Promise<void>((r) => setTimeout(r, 0))
      for (;;) {
        const u = nextUnit()
        if (!u) { if (performance.now() - landedAt > 1500) landedAt = -Infinity; return }
        await buildUnit(u)
        if (visible()) await new Promise<void>((r) => setTimeout(r, 0))
      }
    } finally {
      gradePumping = false
    }
  }
  /** what each unit has put into the world, and the taking down of those left behind (keeping.ts) */
  const keep = new Keeping()
  const KEPT = /^(spine:|branch:|street:|buildings:|driveways:|bulb-kerb:|crops:)/
  const hang = (hold: Hold | undefined, parent: THREE.Object3D, o: THREE.Object3D): void => { if (hold) hold.hang(parent, o); else parent.add(o) }
  /** the player, or his car: what stands round him stays, wherever the camera is */
  const standsBy = { x: NaN, z: NaN }
  const letGo: KeepAsk = {
    away: (u, box) => {
      const own = (u as GradeUnit).box ?? (u as GradeUnit).block
      const off = (x: number, z: number) => Math.min(own ? Math.hypot(...toBox(own, x, z)) : Math.hypot(u.x - x, u.z - z) - u.r, box ? Math.hypot(...toBox(box, x, z)) : Infinity)
      return Math.min(off(gradeEye.x, gradeEye.z), Number.isFinite(standsBy.x) ? off(standsBy.x, standsBy.z) : Infinity)
    },
    wanted: (u) => unitDist(u as GradeUnit) <= ((u as GradeUnit).from ?? T.STREAM_BUILD_M) + 150,
    // roads are taken into the network as a whole, and a stretch that bends for it is built again there and then
    busy: (u) => (whole > 0 || making.length > 0) && isRoad(u as GradeUnit),
  }
  /** one frame's work for all units together: the one under way, those that interrupt it, those that follow */
  const pumpTurn = new Turn()
  let deep = 0
  const buildUnit = async (u: GradeUnit): Promise<void> => {
    u.done = true
    if (KEPT.test(u.key)) keep.of(u)
    due = isDue() || (isRoad(u) && unitDist(u) < ROAD_DUE_M)
    const budget = new Budget(pumpSlice, pumpTurn)
    const interrupted = currentUnitKey
    let looked = performance.now()
    budget.between = async () => {
      for (let next = roadNow(); next && !whole; next = roadNow()) await buildUnit(next)
      // something much nearer has come within reach, or the player is somewhere else by now
      if (!whole && !isRoad(u) && deep < GIVES_WAY_DEEP && performance.now() - looked > GIVES_WAY_MS) {
        deep++
        try { for (let next = nextUnit(turnOf(u, unitDist(u)) - GIVES_WAY_M); next && !whole; next = nextUnit(turnOf(u, unitDist(u)) - GIVES_WAY_M)) await buildUnit(next) } finally { deep-- }
        looked = performance.now()
      }
      due = isDue()
    }
    const u0 = performance.now()
    currentUnitKey = u.key
    try {
      await (isRoad(u) || u.key.startsWith('houses:') ? inOnePiece(u, budget) : u.run(budget))
    } finally {
      currentUnitKey = interrupted
      u.ready = true
      if (u.key.startsWith('buildings:')) far?.houseDone(u.key)
    }
    const slice = budget.finish().worstSliceMs
    gradeStats.built++
    gradeStats.ms += performance.now() - u0
    // the last units, with their main-thread cost (the budget's slices summed) and wall time
    gradeStats.recent.push({ key: u.key, ms: Math.round(budget.stats.workMs), wall: Math.round(performance.now() - u0), at: Math.round(performance.now()) })
    if (gradeStats.recent.length > 30) gradeStats.recent.shift()
    if (slice > gradeStats.worstMs) { gradeStats.worstMs = slice; gradeStats.worst = u.key }
    // the last few units whose longest unsliced stretch would have cost a frame, for a probe
    if (slice >= 12) { gradeStats.long.push({ key: u.key, ms: Math.round(slice) }); if (gradeStats.long.length > 12) gradeStats.long.shift() }
  }
  /** the files of what will be built soon are asked for now, a few at a time: fetched in its turn, a tile held up all behind it */
  let warmedAt = 0
  const warmAhead = () => {
    const now = performance.now()
    if (now - warmedAt < 500) return
    warmedAt = now
    let n = 0
    for (const u of open()) if (u.warm && !u.done && unitDist(u) <= (u.from ?? T.STREAM_BUILD_M)) { u.warm(); u.warm = undefined; if (++n >= 4) break }
  }
  const gradeNear = (eye: THREE.Vector3, cone: TravelCone = OPEN_CONE) => {
    gradeEye.copy(eye)
    if (!(Math.hypot(eye.x - lookFrom.x, eye.z - lookFrom.z) < 5 && lookFrom.dx * gradeLook.x + lookFrom.dz * gradeLook.z > 0.9)) { lookId++; lookFrom.x = eye.x; lookFrom.z = eye.z; lookFrom.dx = gradeLook.x; lookFrom.dz = gradeLook.z }
    // the direction of travel, the reach the pump gives credit for and the wedge it keeps to (see unitDist)
    gradeCone = cone
    nearCone = cone.reach ? { ...cone, reach: 0 } : cone
    warmAhead()
    gradeHigh = far && !far.broken ? Math.max(0, eye.y - heightAt(eye.x, -eye.z) - T.BUILD_LOW_M) || 0 : 0
    if (windowedSpine) {
      const n = nearestSpine(eye.x, eye.z)
      const slide = gradeUnits.find((u) => u.key === 'spine-window')
      if (slide && n.dist < 120 && Math.abs(n.s - pavedS) >= 500) {
        pavedS = n.s
        spineLo = Math.max(0, n.s - SPINE_WIN)
        spineHi = Math.min(curveLen, n.s + SPINE_WIN)
        slide.x = eye.x
        slide.z = eye.z
        slide.done = false
      }
    }
    void pump()
  }
  // the grass generator's road-distance answer, lifted out of the strip block for the Site's probes
  let grassRoadDistanceOut: (x: number, z: number) => number = () => Infinity
  /** is the asphalt of the road at this point drawn? False where no road has arrived yet. */
  let roadFieldOut: (x: number, z: number, who: number, whole: boolean) => number[] = () => []
  let roadReadyOut: (x: number, z: number, y?: number) => boolean = () => false
  /** all of a road built between these of its metres? */
  let builtFrom: (who: number, s0: number, s1: number) => boolean = () => true
  /** is there a road in a tunnel here (at height `y`)? */
  let dugOut: (x: number, z: number, y?: number) => boolean = () => false
  let grassBlockedOut: (x: number, z: number) => boolean = () => false
  // a tiled world's lots come with its cells, so the grass has to hear about each as it lands
  const lotCover = parkingCover(manifest)
  const channels = new Channels()
  channels.add(manifest.water?.lines, manifest.water?.areas)
  const seaRule = (): SeaRule => ({ level: T.WATER_LEVEL_M, round: manifest.frame.kind === 'enu' })
  let seaShown = () => false
  /** is world (x, z) in water, a step in from the bank? Nothing is planted there: no tree, no tuft, no blade, no leaf */
  const inWater = (x: number, z: number) => channels.at(x, z, BANK_M) || seaOver(heightAt(x, -z), x, z, seaRule(), seaShown())
  let zoneAtOut: (x: number, z: number) => 'kept' | 'rural' | 'paved' | null = () => null
  let roadAtOut: (x: number, z: number, from?: number) => { name: string | null; ref: string | null; highway: string | null; d: number } | null = () => null
  let edgeInfoOut: (x: number, z: number, exclude?: number, roadsOnly?: boolean, grade?: boolean) => { d: number; who: number; y: number; s: number; gx: number; gz: number } = () => ({ d: Infinity, who: -1, y: 0, s: 0, gx: 0, gz: 0 })
  let edgeDistanceWorld: (x: number, z: number, y?: number) => number = () => Infinity
  /** the concrete that rounds the corners (kerbs.ts), and the pavement field with those corners filled: what a walk or a post must keep off */
  const cornerCover = new CornerCover()
  const kerbDistance = (x: number, z: number) => Math.min(edgeDistanceWorld(x, z), cornerCover.depth(x, z))
  const kerbInfo = (x: number, z: number) => { const e = roadInfoWorld(x, z), c = cornerCover.depth(x, z); return c < e.d ? { d: c, who: -2 } : e }
  // the physics ground: the same field, but at a grade-separated crossing it follows the LOWER
  // carriageway (the one graded to the earth) rather than the nearest — the upper one is carried by
  // its own deck collider. Only the physics asks this; the drawn strip must follow the road it draws.
  // (a map baked without a road's profile grades nothing: the bare terrain, or a car falls for ever)
  let physGroundAtOut: (x: number, z: number) => number | null = (x, z) => heightAt(x, -z)
  let levelsProbeOut: Site['levelsProbe'] = () => []
  let edgeLevelsOut: (x: number, z: number) => { who: number; y: number; d: number }[] = () => []
  let carriesOnSet: (f: (a: number, b: number) => boolean) => void = () => {}
  let goesOnSet: (f: (who: number, end: number) => boolean) => void = () => {}
  // the elevated carriageways near a point, as drivable trimesh ribbons in the site frame (x east,
  // y north, z up) — the deck colliders that keep a car on a bridge whose ground fell to the road
  // below it. Built once per carriageway and cached.
  const climbs = new Climbs()
  let decksNearOut: (x: number, z: number, r: number) => { key: string; positions: Float32Array; indices: Uint32Array }[] = () => []
  /** run every road arrival that comes near a circle, before something is built against those roads */
  let settleWorld: (x: number, z: number, r: number, budget: Budget) => Promise<void> = async () => {}
  /** the road field's number for branch 0 */
  let firstBranch = 0
  let roadInfoWorld: (x: number, z: number, exclude?: number) => { d: number; who: number; gx?: number; gz?: number } = () => ({ d: Infinity, who: -1 })
  /** the road surface under a point near a carriageway: the spline's height, which the asphalt is built from */
  /** the drawn road at a point; with a height, the road that lies about there and not one over or under it */
  let paintedRoad: (x: number, z: number, level?: number) => { d: number; y: number } | null = () => null
  let treesNearWorld: (x: number, z: number, r: number) => [number, number, number][] = () => []
  let currentSeason: Season = initialSeason
  /** the day of the year everything that grows is dressed for */
  let currentDay = SEASON_DAY[initialSeason]
  /** how the grass differs from home's today, where it was measured (flora/greenness.ts) */
  const grassMoved = () => grassShift(greenness, year.turn, currentDay)
  const lookNow = () => styled(lookOn(currentDay, (s) => siteLook(s, flora, grassMoved())), currentStyle)
  let setDay: (day: number, force?: boolean) => void = (d) => { currentDay = d; currentSeason = seasonOn(d) }
  let grassRef: Grass | null = null
  let growthAt: Growth = () => [1, 0]
  let floorSeen = 0
  let underRef: Undergrowth | null = null
  const beds = new Beds(KIT)
  // how well each place is kept (world/upkeep.ts): the lots, and the lines along which nobody mows
  const upField = new UpkeepField(), strays = new Strays()
  let strayAgain: (box: [number, number, number, number] | null) => void = () => {}
  let upkeepMoved: () => void = () => {}
  let litterRef: Litter | null = null
  /** pavement was laid in this box after the ground round the eye was planted: plant it again. Far
   *  from the eye nothing is planted yet, and near it only the tiles in the box are made again. */
  const COVER_REACH_M = 200
  const paved = (x0: number, z0: number, x1: number, z1: number) => {
    if (gradeEye.x < x0 - COVER_REACH_M || gradeEye.x > x1 + COVER_REACH_M || gradeEye.z < z0 - COVER_REACH_M || gradeEye.z > z1 + COVER_REACH_M) return
    grassRef?.invalidateWithin(x0, z0, x1, z1)
    underRef?.invalidateWithin(x0, z0, x1, z1)
  }
  // the near-tree set and the measured tree list, for probes/flora.mjs: which silhouettes
  // this site built and which one every one of its tens of thousands of trees drew
  /**
   * Where scenery must not exist: the footprints of the stunt fixtures standing in this world.
   *
   * Rich, 2026-09-29: a fixture is dropped into a wooded road band and clears nothing, so a loop can
   * have trees growing through it and fence posts inside it — invisible to the eye once you are on
   * the ribbon, entirely solid to the car. The road is already suppressed under a fixture
   * (`setRoadSkip`); this is the rest of that idea.
   *
   * SITE FRAME, x east, y north — the same as a footprint and a polygon everywhere else.
   */
  let clearPolys: [number, number][][] = []
  /*
   * Filled in when the trees are built. The Site surface is returned from the outer scope and the
   * planting lives in the inner one, so clearing ground has to reach in through a pair of hooks —
   * and they default to doing nothing, which is the right answer for a site with no trees at all.
   */
  let reindexTrees: () => void = () => {}
  let replantNow: () => void = () => {}
  /** a branch arrived under the planted trees: the frame replants once, on its next look (adoptArriving) */
  let replantDue = false
  /** where the buildings stand, as their tiles stream in — no tree grows inside one */
  const footprints = new FootprintMask()
  // those asked for ahead of their cells. Apart from `footprints`, whose `add` tells the cell what was new to it
  const early = new FootprintMask(), outlined: NonNullable<Manifest['buildings']> = [], askedFor = new Set<string>()
  const outlines = async (x: number, y: number, r: number): Promise<void> => {
    const vt = manifest.vt?.buildings?.length ? manifest.vt : null
    const learn = (key: string, list: NonNullable<Manifest['buildings']>) => {
      if (askedFor.has(key)) return
      askedFor.add(key)
      for (const b of list) { b.height_m = guessedHeight(b); outlined.push(b) }
      early.add(list)
    }
    if (!vt) { learn('all', manifest.buildings ?? []); return }
    const size = vt.size_m || 1000
    await Promise.all(vt.buildings!.filter((t) => Math.hypot(x - Math.max(t.x * size, Math.min((t.x + 1) * size, x)), y - Math.max(t.y * size, Math.min((t.y + 1) * size, y))) <= r)
      .map(async (t) => { const f = await loadVectorTile(manifest.slug, vt.dir, t.x, t.y); if (f.buildings) learn(`${t.x},${t.y}`, f.buildings as NonNullable<Manifest['buildings']>) }))
  }
  /** a footprint tile arrived: free the trees already standing in it (set once the trees exist) */
  let cullTrees: (box: [number, number, number, number]) => void = () => {}
  /** the same for a car park */
  let cullLots: (box: [number, number, number, number]) => void = () => {}
  let treeDiagnoseRef: (x: number, y: number, r: number) => TreeDiagnosis | null = () => null
  const clearedAt = (x: number, y: number): boolean => {
    for (const poly of clearPolys) if (inside(poly, x, y)) return true
    return false
  }
  let nearRef: NearTrees | null = null
  /** a furniture tile brought surveyed trees */
  let mapTrees: ((list: NonNullable<Manifest['street']>) => void) | null = null
  /** the plant layers themselves, for the probes that measure a hand-over */
  let plantsRef: () => { near: NearTrees; under: Undergrowth; cards: PlantImpostors | null; uniforms: typeof plantUniforms } | null = () => null
  /** the impostor field, for the Site's setLight — a baked card lights itself */
  let impRef: PlantImpostors | null = null
  /** every physical material that can be wet, with what it looks like dry */
  const wettable = new Map<THREE.MeshStandardMaterial, { roughness: number; metalness: number; env: number; colour: THREE.Color }>()
  let wetNow = 0, wetLook = 0
  const canBeWet = (o: THREE.Object3D) => {
    o.traverse((c) => {
      const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        if (!(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial || wettable.has(mat)) continue
        wettable.set(mat, { roughness: mat.roughness, metalness: mat.metalness, env: mat.envMapIntensity ?? 1, colour: mat.color.clone() })
      }
    })
  }
  let forgetCanopy: () => void = () => {}
  let replantAt: (eye: THREE.Vector3, fwd?: THREE.Vector3, pitch?: number) => void = () => {}
  let treeRecords: TreeRecord[] = []
  let treePlantingRef: () => { count: number; cellM: number; radius: number; centre: [number, number]; capped: boolean; replants: number; lastMs: number; pending: number } = () => ({ count: 0, cellM: 0, radius: 0, centre: [0, 0], capped: false, replants: 0, lastMs: 0, pending: 0 })
  let treeCardsRef: () => { nearSet: number; cards: number; inBand: number; doubled: number; band: number; replants: number; uploads: Record<string, number | boolean> | null; near?: Record<string, number | string> } = () => ({ nearSet: 0, cards: 0, inBand: 0, doubled: 0, band: 0, replants: 0, uploads: null })
  let crops: ReturnType<typeof buildCrops> | null = null
  let precip: Precipitation | null = null
  let canopyAtRef: (x: number, y: number) => number = () => 0
  if (chm) {
    // distance to the nearest PAVEMENT EDGE of any carriageway (negative = on the pavement):
    // stations every 5 m from the spine and every sibling, hashed on a 20 m grid with each
    // station carrying its own half width. Grass, verges and tree exclusion all ask this.
    const stCell = CELL_M
    const stGrid = new StationGrid<{ x: number; z: number; dx: number; dz: number; s: number; half: number; who: number; off: number; y?: number; dy?: number; elev?: boolean; /** the road leaves the ground after this one (1), or before it (-1) */ end?: number; band?: number }>()
    // every station of a carriageway, in order — the deck builder walks one whole road to find its
    // elevated runs, and the hashed grid cannot answer that without a full scan
    /** what a road's stations say (one object each: the grid, the decks and this list all hold the same) */
    type Laid = { x: number; z: number; half: number; off: number; s: number; y: number; dx: number; dz: number; elev?: boolean; /** in a tunnel: off the ground too, but under it */ dug?: boolean }
    const stationsByWho: Laid[][] = []
    // one height function per carriageway: the SAME spline the road mesh is drawn from
    const curves: { at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }; len: number }[] = [{ at: spineAt, len: curveLen }, ...sibAts.map((s) => ({ at: s.at, len: s.len })), ...branchAts.map((b) => ({ at: b.at, len: b.len }))]
    /** its height alone: the way it points costs as much again, and is not wanted where this is asked most */
    const heightOf = (c: { at: ((s: number) => { pos: THREE.Vector3 }) & { y?: (s: number) => number } }, s: number) => c.at.y?.(s) ?? c.at(s).pos.y
    const branchWho0 = 1 + sibAts.length // `who` of the first branch in the station grid
    const branchHalf = (i: number, s: number) => { const b = branchAts[i]; return b.half - ((b.lanes - b.lanesAt(s)) * T.LANE_WIDTH) / 2 }
    const halfOf = (who: number, s: number) => (who === 0 ? pavedHalfAt(s) : who < branchWho0 ? pavedWidth(2) / 2 : branchHalf(who - branchWho0, s))
    /**
     * The bake's own deck runs for a carriageway, when it wrote them (`elev_s`): the raster under
     * those stations is the EARTH, so the deck collider, the strip and the formula have to call
     * them decks too, or a bridge approach has ground in neither. Without them the viewer decides
     * at boot against the earth it holds — the 8 m overview for most of a site — as it always did.
     */
    const mappedSpans = bridgeSpans(bridgeRecords)
    const up = new UpField(stCell, T.EDGE_BAND_M + 0.1)
    /** the roads in tunnels. They are in no grid of the ground's: grass, trees and streets go on over them */
    const dug = new UpField(stCell, T.EDGE_BAND_M + 0.1)
    const tubes: TubeRoad[] = []
    const addStations = (who: number, halfAt: (s: number) => number, offAt: (s: number) => number = () => 0, elevRuns: [number, number][] | null = null, id = '', under: [number, number][] | null = null) => {
      const c = curves[who], spans = mappedSpans.get(id), recs: (UpStation & Laid & { end?: number })[] = [], flags: { s: number; up: boolean; baked: boolean }[] = []
      if (under?.length && !tubes.some((t) => t.who === who)) tubes.push({ who, id, len: c.len, half: halfAt, off: offAt, under, at: (s) => { const q = c.at(Math.min(c.len, Math.max(0, s))), l = Math.hypot(q.dir.x, q.dir.z) || 1; return { x: q.pos.x, y: q.pos.y, z: q.pos.z, dx: q.dir.x / l, dz: q.dir.z / l } } })
      const tight = who >= branchWho0 && branchAts[who - branchWho0].tight
      for (let s = 0; s <= c.len; s += tight ? TIGHT_STEP : 5) {
        const st = c.at(s)
        const d = st.dir.clone().setY(0).normalize()
        const k = `${Math.floor(st.pos.x / stCell)},${Math.floor(st.pos.z / stCell)}`
        const arr = stGrid.get(k)
        // IS THIS STATION UP IN THE AIR? A carriageway whose spline stands a level above the bare
        // earth is a bridge or an overpass deck, not ground to grade to — it is carried as a trimesh
        // collider instead. See `edgeDistance`'s `grade`. `bareAt` takes site (x, north), so -z —
        // and it is the EARTH, not the graded raster, or a bridge approach graded up to its crown
        // would never read as a deck.
        const deep = !!under?.some(([a, b]) => s >= a && s <= b)
        const flag = deep ? { up: true, baked: true } : isUp(s, elevRuns, spans, () => isDeck(st.pos.y, bareAt(st.pos.x, -st.pos.z), T.OVERPASS_CLEAR_M)), elev = flag.up
        const rec = { x: st.pos.x, z: st.pos.z, dx: d.x, dz: d.z, s, half: halfAt(s), off: offAt(s), who, y: st.pos.y, elev, ...(tight ? { band: TIGHT_BAND_M } : {}), ...(deep ? { dug: true } : {}) }
        lay(rec)
        if (deep) dug.add(rec)
        else if (arr) arr.push(rec)
        else stGrid.set(k, [rec])
        recs.push(rec)
        flags.push({ s, ...flag })
      }
      const doubt = gradedBake && flags.some((f) => f.up) ? doubts(flags, 25) : []
      recs.forEach((q, i) => {
        if (q.dug) return
        if (q.elev) { q.doubt = doubt[i]; up.add(q); return }
        if (recs[i + 1]?.elev) q.end = 1
        else if (recs[i - 1]?.elev) q.end = -1
      })
      stationsByWho[who] = recs
      // the sea's own level, whatever it is raised to since: a flood somebody makes covers the roads
      if (T.WATER_LEVEL_M === 0) dryRoads.add(who, recs.filter((q) => (q.dug || !q.elev) && q.y < SEA_DRAW_LIFT + 0.1 + (manifest.frame.kind === 'enu' ? earthFall(q.x, q.z) : 0)))
    }
    addStations(0, pavedHalfAt, pavedOffsetAt, manifest.spine.elev_s ?? null, 'spine', manifest.spine.under_s)
    for (let i = 0; i < sibAts.length; i++) addStations(i + 1, () => pavedWidth(2) / 2)
    for (let i = 0; i < branchAts.length; i++) addStations(branchWho0 + i, (s) => branchHalf(i, s), () => branchAts[i].off, branchRaw[i].br.elev_s ?? null, branchRaw[i].br.id, branchRaw[i].br.under_s)

    // --- cul-de-sacs ------------------------------------------------------------------------
    // "if a street dead ends, assume a cul de sac" (Rich, 2026-09-21). An end is a dead end when
    // it is not a junction with another carriageway AND not simply where we clipped the road band.
    // One station at the bulb centre IS the bulb: outside the ±2.6 m along-track band
    // `edgeDistance` measures radially and subtracts `half`, so a lone station is a disc — grass,
    // trees and the car all see pavement there for free. The bake will carry `dead_ends` per road
    // (kind + radius, overridable in the editor); until it does, the geometry decides.
    const [dbx0, dby0, dbx1, dby1] = manifest.bbox
    const nearBboxEdge = (x: number, wz: number) => {
      const y = -wz
      return Math.min(x - dbx0, dbx1 - x, y - dby0, dby1 - y) < 60
    }
    const junctionNear = (x: number, z: number, self: number) => {
      const cx = Math.floor(x / stCell), cz = Math.floor(z / stCell)
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
        for (const p of stGrid.get(`${cx + a},${cz + b}`) ?? []) {
          if (p.who === self) continue
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < 225) return true // 15 m: a bulb is ~9 m, and a 75 m court runs close to the next street
        }
      }
      return false
    }
    const deadEnds: { x: number; z: number; dx: number; dz: number; who: number; s: number; radius?: number; guess?: boolean }[] = []
    // the bake's answer wins where it has one: `dead_ends` per road resolves the ends against OSM
    // (a shared node, a turning circle, a way outside our list) and the editor can turn any of
    // them into a true dead end. Geometry only decides for roads the bake has not spoken about.
    const authored = new Map<number, import('./site').DeadEnd[]>()
    // AN EMPTY LIST IS AN ANSWER: "none of its ends is dead". Read as silence it sent the road to the
    // guess below, which on a streamed world was asked before the road it meets had arrived: the ramp
    // off MD 450 got a turning circle in the middle of the highway, 9 m of it with no asphalt.
    if (manifest.spine.dead_ends) authored.set(0, manifest.spine.dead_ends)
    for (let i = 0; i < branchRaw.length; i++) {
      const de = branchRaw[i].br.dead_ends
      if (de) authored.set(branchWho0 + i, de)
    }
    const endsFor = (who: number) => {
      const c = curves[who]
      const said = authored.get(who)
      if (said) {
        for (const de of said) {
          if (de.kind !== 'cul_de_sac') continue
          const s = Math.min(c.len, Math.max(0, de.s))
          const st = c.at(s)
          const sign = s > c.len / 2 ? 1 : -1
          const d = st.dir.clone().setY(0).normalize().multiplyScalar(sign)
          deadEnds.push({ x: st.pos.x, z: st.pos.z, dx: d.x, dz: d.z, who, s, radius: de.radius_m })
        }
        return
      }
      for (const [s, sign] of [[0, -1], [c.len, 1]] as [number, number][]) {
        const st = c.at(Math.min(c.len, Math.max(0, s)))
        const d = st.dir.clone().setY(0).normalize().multiplyScalar(sign)
        const atEdge = nearBboxEdge(st.pos.x, st.pos.z), atJunction = junctionNear(st.pos.x, st.pos.z, who)
        console.info(`end who=${who} s=${s.toFixed(0)} edge=${atEdge} junction=${atJunction} at ${st.pos.x.toFixed(0)},${st.pos.z.toFixed(0)}`)
        if (atEdge || atJunction) continue
        deadEnds.push({ x: st.pos.x, z: st.pos.z, dx: d.x, dz: d.z, who, s, guess: true })
      }
    }
    for (let who = 0; who < curves.length; who++) endsFor(who)
    type St = { x: number; z: number; dx: number; dz: number; s: number; half: number; who: number; off: number; y?: number; dy?: number; /** half the along-track reach of its tangent; EDGE_BAND_M without it, 0 = a disc */ band?: number }
    const bulbStations: St[] = []
    /** draws the turning circles that have no asphalt yet and forgets those that are gone; set where they are drawn */
    let syncBulbs: () => void = () => {}
    const placeBulbs = () => {
      for (const b of bulbStations) {
        const arr = stGrid.get(`${Math.floor(b.x / stCell)},${Math.floor(b.z / stCell)}`)
        if (arr && arr.indexOf(b) >= 0) arr.splice(arr.indexOf(b), 1)
      }
      bulbStations.length = 0
      stGrid.touched()
      if (T.CULDESAC_RADIUS <= 0) return
      for (const e of deadEnds) {
        // a guess is asked again each time, because the street it meets may have arrived since
        if (e.guess && junctionNear(e.x, e.z, e.who)) continue
        // the bulb sits just beyond the last metre of pavement, as a turning circle does
        const r = e.radius && e.radius > 0 ? e.radius : T.CULDESAC_RADIUS
        const bx = e.x + e.dx * r * 0.6, bz = e.z + e.dz * r * 0.6
        const rec: St = { x: bx, z: bz, dx: e.dx, dz: e.dz, s: e.s, half: r, who: e.who, off: 0, band: 0 }
        bulbStations.push(rec)
        const k = `${Math.floor(bx / stCell)},${Math.floor(bz / stCell)}`
        const arr = stGrid.get(k)
        lay(rec)
        if (arr) arr.push(rec)
        else stGrid.set(k, [rec])
      }
    }
    placeBulbs()
    // A turning circle's one station is a disc all the way round. Read as a band across its middle it reached
    // 0.7 m past the circle that is drawn, on both sides, and a drive that met it there was cut short of the kerb.
    const inBand = (p: { band?: number }, along: number) => p.band === 0 ? false : Math.abs(along) <= (p.band ?? T.EDGE_BAND_M)
    /** signed distance to the nearest pavement edge, and which carriageway that was */
    type EdgeInfo = { d: number; who: number; y: number; s: number; gx: number; gz: number; near: number; spineLat: number; spineS: number }
    type Rec = typeof stGrid extends Map<string, (infer R)[]> ? R : never
    // THE NEAREST STATION OF EACH ROAD near the point, kept from the walk below: the height is
    // every such road's to share (roadsurface.ts), not the nearest one's alone. Reused, not
    // allocated: this runs per vertex, per blade and per physics sample.
    const cand: { who: number; d: number; p: Rec; along: number }[] = []
    let nCand = 0
    const precedence = new Map<number, Precedence>()
    const precedenceFor = (who: number): Precedence => {
      let p = precedence.get(who)
      if (!p) {
        p = who < 0 ? { cls: 99, len: 0, id: '' } : who < branchWho0 ? { cls: -1, len: -who, id: '' } : precedenceOf(branchRaw[who - branchWho0].br)
        precedence.set(who, p)
      }
      return p
    }
    const outranks = (a: number, b: number) => comparePrecedence(precedenceFor(a), precedenceFor(b))
    /** the along-track metre and the surface height of a road beside the station that answered for it */
    const roadHeightAt = (p: Rec, along: number): number => {
      if (p.who < 0) return (p.y ?? 0) + (p.dy ?? 0) * Math.min(T.EDGE_BAND_M, Math.max(-T.EDGE_BAND_M, along))
      const c = curves[p.who]
      return heightOf(c, Math.min(c.len, Math.max(0, p.s + along)))
    }
    const rows: RoadRow[] = []
    /**
     * Is there asphalt of the road's own here? The field rounds a road's end off with a disc half its
     * width across, which keeps grass off the end, but the ribbon stops square at the last metre. A
     * bulb's disc is drawn (makeBulbs).
     */
    const isDrawn = (p: Rec, along: number) => p.who < 0 || p.band === 0 || (p.s + along > -0.2 && p.s + along < curves[p.who].len + 0.2)
    /** the roads whose edge is within reach of the point, from the walk edgeDistance has just made */
    const gatherRows = (nearest: number) => {
      rows.length = 0
      const lim = Math.max(0, nearest) + MEET_REACH_M
      for (let i = 0; i < nCand; i++) { const c = cand[i]; if (c.d < lim) rows.push({ who: c.who, d: c.d, y: roadHeightAt(c.p, c.along), drawn: isDrawn(c.p, c.along) }) }
      return rows
    }
    const SQUARE_M = 6
    /** ask every cell, as a check on the bounds (probes/roadfield.mjs) */
    let everyCell = false
    let lastBest: Rec | null = null, lastRoad: Rec | null = null, lastTurn = -1
    /** this station's road is no further from the point than this; Infinity where the walk would not have asked it */
    const atMost = (p: Rec | null, x: number, z: number, cx: number, cz: number, exclude: number, roadsOnly: boolean, grade: boolean): number => {
      if (!p || lastTurn !== stGrid.turn || p.who === exclude || (roadsOnly && p.who < 0) || (grade && p.elev)) return Infinity
      if (Math.abs(Math.floor(p.x / stCell) - cx) > ROUND || Math.abs(Math.floor(p.z / stCell) - cz) > ROUND) return Infinity
      const ux = x - p.x, uz = z - p.z, along = ux * p.dx + uz * p.dz, lat = Math.abs(uz * p.dx - ux * p.dz - p.off)
      return Math.max((inBand(p, along) ? lat : Math.hypot(ux, uz)) - p.half, Math.hypot(Math.max(0, lat - p.half), along))
    }
    const edgeDistance = (x: number, z: number, exclude = -1, roadsOnly = false, grade = false): EdgeInfo => {
      const cx = Math.floor(x / stCell), cz = Math.floor(z / stCell)
      let best = Infinity, who = -1, bp: (typeof stGrid extends Map<string, (infer R)[]> ? R : never) | null = null
      // how the distance GROWS from the winning station: away from its centreline inside the
      // along-track band, radially outside it. The grass planter needs it to place a blade's own
      // distance from the cell's, without a second (expensive) grid walk per blade.
      let bLat = false, bux = 0, buz = 0
      nCand = 0
      let nearD = Infinity, near = -1, spineLat = Infinity, spineS = -1
      // The last answer's roads bound this one: a cell whose every edge is further than that can say nothing. (MEET_REACH_M: the
      // others a height is shared with. SQUARE_M: nearer than it a road's end is measured another way.)
      const cells = stGrid.round(cx, cz)
      const most = atMost(lastBest, x, z, cx, cz, exclude, roadsOnly, grade)
      const mostRoad = lastBest && lastBest.who >= 0 ? most : atMost(lastRoad, x, z, cx, cz, exclude, roadsOnly, grade)
      let nearP: Rec | null = null
      for (const cell of cells) {
        const least = stGrid.atLeast(cell, x, z, T.EDGE_BAND_M) - 0.01
        if (!everyCell && !cell.spine && least > SQUARE_M && least > Math.max(0, Math.min(most, best)) + MEET_REACH_M && least > Math.min(mostRoad, nearD)) continue
        for (const p of cell.list) {
          if (p.who === exclude || (roadsOnly && p.who < 0)) continue
          // THE LEVEL RULE (grade mode, the physics ground): an elevated carriageway is a deck, not
          // the earth, so it is not a candidate at all. The point under an overpass then grades to
          // the road below (or the DEM where there is none), and the overpass rides its own trimesh
          // collider — the "invisible tunnel" under the structure. Without this the ground snapped
          // to whichever deck was laterally nearest, a 7.65 m wall on the Beltway (Paul, 2026-10-06).
          if (grade && p.elev) continue
          // lateral distance to the station's tangent, so a point between two stations measures
          // to the road and not to the nearer station's dot
          const ux = x - p.x, uz = z - p.z
          const along = ux * p.dx + uz * p.dz
          // signed lateral, + to the right of travel (right = dir x UP = (-dz, 0, dx)), measured
          // from the asphalt's centre rather than the spine; with off = 0 this is the old |lat|
          const lat = Math.abs(uz * p.dx - ux * p.dz - p.off)
          /*
           * THE BAND HAS TO OVERLAP, or there is a wedge between stations with nothing in it.
           *
           * Inside the band the distance is measured laterally from the station's tangent;
           * outside it, radially from the station itself, which is what makes a lone station a
           * disc and gives cul-de-sac bulbs their shape for free. Stations are 5 m apart, so a
           * band of +/-2.6 m covers 5.2 m — twenty centimetres of overlap, on a STRAIGHT road.
           * On the outside of a bend consecutive tangent bands fan apart, the overlap goes, and
           * a point in the wedge falls through to the radial branch, which over-reports by
           * roughly along^2 / (2 * half) — about 0.85 m. The road mesh interpolates its ribbon
           * continuously between the same stations and has no such wedge, so the asphalt
           * reached past what the field believed and grass grew on it.
           *
           * A wider band closes the wedge and errs the safe way: the tangent leans INSIDE the
           * curve, so a lateral measure taken a little further along under-reports the distance
           * and keeps grass off rather than letting it on.
           */
          // ... and where a road goes out onto its bridge the earth under it ends square. The last station's disc reached
          // half a carriageway on under the deck, a bank of earth in the road below.
          const out = grade && p.end !== undefined ? along * p.end - T.EDGE_BAND_M : 0
          const round = out > 0 ? Math.hypot(Math.max(0, lat - p.half), out) : (inBand(p, along) ? lat : Math.hypot(ux, uz)) - p.half
          let d = round
          // A ROAD THAT ENDS ON ANOTHER ENDS SQUARE. Its disc reached out past the FAR side of a street about as
          // wide as itself: no kerb, no grass and no strip there, and a drive cut ragged, for a road that is not there.
          // (The heights below keep the disc: the bake graded the ground with it.)
          if (p.who >= branchWho0 && p.band !== 0) {
            const s = p.s + along, len = curves[p.who].len, past = s < 0 ? -s : s - len
            if (past > 0.05 && d < 6 && !goesOn(p.who, s < 0 ? 0 : 1)) d = Math.hypot(Math.max(0, lat - p.half), past)
          }
          // whose strip draws the ground here (buildStrip's mineAt): the nearest carriageway's
          if (p.who >= 0 && d < nearD) { nearD = d; near = p.who; nearP = p }
          if (p.who === 0 && Math.abs(along) <= T.EDGE_BAND_M) { const l = Math.abs(uz * p.dx - ux * p.dz); if (l < spineLat) { spineLat = l; spineS = p.s + along } }
          if (round < best + MEET_REACH_M || round < MEET_REACH_M) {
            let c = 0
            while (c < nCand && cand[c].who !== p.who) c++
            if (c === nCand) { if (nCand === cand.length) cand.push({ who: p.who, d: round, p, along }); else { const o = cand[nCand]; o.who = p.who; o.d = round; o.p = p; o.along = along } nCand++ }
            else if (round < cand[c].d) { const o = cand[c]; o.d = round; o.p = p; o.along = along }
          }
          if (d < best) { best = d; who = p.who; bp = p; bLat = inBand(p, along); bux = ux; buz = uz }
        }
      }
      lastTurn = stGrid.turn
      lastBest = bp
      lastRoad = nearP
      if (!bp) return { d: best, who, y: 0, s: 0, gx: 0, gz: 0, near, spineLat, spineS }
      // a driveway (who < 0) is not a carriageway and has no spline: it carries its own height
      const grad = (): [number, number] => {
        if (bLat) {
          const sgn = Math.sign(buz * bp!.dx - bux * bp!.dz - bp!.off) || 1
          return [-bp!.dz * sgn, bp!.dx * sgn]
        }
        const L = Math.hypot(bux, buz) || 1
        return [bux / L, buz / L]
      }
      if (bp.who < 0) {
        const [gx, gz] = grad()
        const own = roadHeightAt(bp, (x - bp.x) * bp.dx + (z - bp.z) * bp.dz)
        return { d: best, who: bp.who, y: rules.blend ? blendRows(gatherRows(best), own, outranks) : own, s: 0, gx, gz, near, spineLat, spineS }
      }
      // the road height HERE, from the carriageway spline at the projected along-track metre —
      // the very same function the asphalt mesh is built from, so ground and road agree to the mm
      const along = (x - bp.x) * bp.dx + (z - bp.z) * bp.dz
      const c = curves[bp.who]
      const sOn = Math.min(c.len, Math.max(0, bp.s + along))
      let y = heightOf(c, sOn) // the spline IS the road surface
      // ... and where another road is close enough to share it, the one surface the two agree on
      if (rules.blend && nCand > 1) y = blendRows(gatherRows(best), y, outranks)
      const [gx, gz] = grad()
      return { d: best, who: bp.who, y, s: sOn, gx, gz, near, spineLat, spineS }
    }
    const roadDistance = (x: number, z: number) => edgeDistance(x, z).d
    /** is `b` the road that carries `a` on past its end? Its pavement runs a little past the shared
     *  node, and that is not a through road to stop the paint of `a` for (set where joints are found) */
    let carriesOn = (_a: number, _b: number) => false
    carriesOnSet = (f) => { carriesOn = f }
    /** does another road start where `who` ends? Until that is known its end is round, as ever */
    let goesOn = (_who: number, _end: number) => true
    goesOnSet = (f) => { goesOn = f }
    /** the surface the roads near a point share, whoever they are; `own` where there is none, and to tell the level by */
    const sharedAt = (x: number, z: number, own: number): number => { edgeDistance(x, z); return blendRows(gatherRows(0), own, outranks) }
    /** how road `who`'s ribbon lies where others are near it: on the surface they share (props.roadMesh) */
    const drapeFor = (who: number): Drape | null => {
      if (!rules.blend) return null
      return {
        // 3 m: half the ribbon's station spacing, so a road met between two stations is seen from one
        busy: (x, z, half) => edgeDistance(x, z, who, true).d < half + MEET_REACH_M + 3,
        at: (x, z, own) => {
          edgeDistance(x, z)
          let y = own, under = 0, me = false
          for (const r of gatherRows(0)) {
            if (r.who === who) { r.y = own; me = true }
            else if (r.drawn && r.d < 0 && -r.d > under && outranks(r.who, who) < 0 && Math.abs(r.y - own) < LEVEL_LO && !carriesOn(who, r.who)) under = -r.d
          }
          if (!me) rows.push({ who, d: 0, y: own })
          y = blendRows(rows, own, outranks)
          return { y, under }
        },
      }
    }
    roadFieldOut = (x, z, who, whole) => {
      everyCell = whole
      try {
        const out: number[] = [], own = bareAt(x, -z), lies = drapeFor(who)
        for (const [ex, roads, grade] of [[-1, false, false, false], [-1, true, false, false], [-1, true, true, false], [-1, false, true, false], [who, false, false, false], [who, true, false, false]] as const) { const e = edgeDistance(x, z, ex, roads, grade); out.push(e.d, e.who, e.y, e.s, e.gx, e.gz, e.near, e.spineLat, e.spineS) }
        out.push(sharedAt(x, z, own))
        if (lies) { const at = lies.at(x, z, own); out.push(at.y, at.under, lies.busy(x, z, 5) ? 1 : 0) }
        return out
      } finally { everyCell = false }
    }
    /**
     * EVERY carriageway whose pavement covers a point, lowest first — the raw vertical picture at a
     * crossing, for QA and probes. `edgeInfo` returns only the winner, which is exactly the fact a
     * grade-separation bug hides behind.
     */
    const edgeLevelsAt = (x: number, z: number): { who: number; y: number; d: number; s: number }[] => {
      const cx = Math.floor(x / stCell), cz = Math.floor(z / stCell)
      const byWho = new Map<number, { who: number; y: number; d: number; s: number }>()
      for (const { list: arr } of stGrid.round(cx, cz)) {
        for (const p of arr) {
          if (p.who < 0 || p.y === undefined) continue
          const ux = x - p.x, uz = z - p.z
          const along = ux * p.dx + uz * p.dz
          const lat = Math.abs(uz * p.dx - ux * p.dz - p.off)
          const d = (inBand(p, along) ? lat : Math.hypot(ux, uz)) - p.half
          if (d > T.OVERPASS_COVER_M) continue
          const had = byWho.get(p.who)
          if (!had || d < had.d) byWho.set(p.who, { who: p.who, y: roadHeightAt(p, along), d, s: p.s + along })
        }
      }
      return [...byWho.values()].sort((a, b) => a.y - b.y)
    }
    edgeLevelsOut = edgeLevelsAt
    /** the same for the bridges: within `r`, only what lies lower than `below`, and which way each runs */
    const levelsNear = (x: number, z: number, r: number, below = Infinity): Level[] => {
      const byWho = new Map<number, Level>()
      for (const { list: arr } of stGrid.round(Math.floor(x / stCell), Math.floor(z / stCell))) for (const p of arr) {
        if (p.who < 0 || p.y === undefined || p.y >= below) continue
        const ux = x - p.x, uz = z - p.z, along = ux * p.dx + uz * p.dz
        const d = (inBand(p, along) ? Math.abs(uz * p.dx - ux * p.dz - p.off) : Math.hypot(ux, uz)) - p.half
        if (d > r) continue
        const had = byWho.get(p.who)
        if (!had || d < had.d) byWho.set(p.who, { who: p.who, y: p.y, d, half: p.half, dx: p.dx, dz: p.dz })
      }
      return [...byWho.values()]
    }
    /**
     * THE ELEVATED DECKS NEAR A POINT, as drivable ribbons.
     *
     * The physics ground is one height per column, so at a grade-separated crossing it can only be
     * the LOWER carriageway; the upper one has to be a real surface of its own or the car falls
     * through it the moment the ground switches (Paul, 2026-10-06). This builds that surface: for
     * every carriageway with a station near the point, walk its whole station list and emit a
     * triangle ribbon over the stretches where its spline stands more than OVERPASS_CLEAR_M above
     * the bare earth. A trimesh, the same shape a stunt loop uses, because only a trimesh can be a
     * road that is above itself.
     *
     * Site frame (x east, y north, z up) — `addSurface` converts to the physics frame once.
     */
    const deckCache = new Map<number, { positions: Float32Array; indices: Uint32Array } | null>()
    /**
     * Does this carriageway station merely duplicate a WIDER one on the same line?
     *
     * An OSM interchange's ramp shares the main road's centreline — its shape points sit on it — a
     * metre higher. That is not a second structure: the wider road is already there, drawn and
     * collided. The ramp's own surface, deck collider and bridge concrete are all suppressed where
     * this is true, or the hero car wedges under asphalt nobody can see (Rich, 2026-10-06). The
     * parallel-direction test keeps at-grade cross streets — which run ACROSS us — out of it.
     */
    const dupAt = (self: number, x: number, y: number, z: number, half: number, hx: number, hz: number, above = 0): boolean => {
      const c0 = Math.floor(x / stCell), c1 = Math.floor(z / stCell)
      const rr = Math.ceil((half + 3) / stCell)
      for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) {
        for (const p of stGrid.get(`${c0 + a},${c1 + b}`) ?? []) {
          if (p.who === self) continue
          if (!(p.half > half + 0.5)) continue
          if (p.y == null || Math.abs(p.y - y) > 2.5 || Math.abs(p.y - y) < above) continue
          if (p.dx * hx + p.dz * hz < 0.7) continue
          if (Math.abs((p.x - x) * hz - (p.z - z) * hx) > half + 0.5) continue
          // BESIDE US, not somewhere along our line: stations are 5 m apart. Without this the walk took
          // a wider road thirty metres on for a double of ours, and six metres of asphalt (and of a
          // bridge's deck) went missing at every junction met at a shallow angle.
          if (Math.abs((p.x - x) * hx + (p.z - z) * hz) > 3.5) continue
          return true
        }
      }
      return false
    }
    const buildDeck = (who: number) => deckRibbon(stationsByWho[who].map((q) => (q.dug ? { ...q, elev: false } : q)), (a, b) => {
      const hx = b.x - a.x, hz = b.z - a.z
      const h = Math.hypot(hx, hz) || 1
      return dupAt(who, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, (a.half + b.half) / 2, hx / h, hz / h)
    })
    decksNearOut = (x, z, r) => {
      const n = Math.ceil(r / stCell) + 1
      const cx = Math.floor(x / stCell), cz = Math.floor(z / stCell)
      const whos = new Set<number>()
      for (let a = -n; a <= n; a++) {
        for (let b = -n; b <= n; b++) {
          const arr = stGrid.get(`${cx + a},${cz + b}`)
          if (!arr) continue
          for (const p of arr) {
            if (p.who < 0) continue
            const ddx = p.x - x, ddz = p.z - z
            if (ddx * ddx + ddz * ddz <= r * r) whos.add(p.who)
          }
        }
      }
      const out: { key: string; positions: Float32Array; indices: Uint32Array }[] = []
      for (const who of whos) {
        let g = deckCache.get(who)
        if (g === undefined) {
          if (deckCache.size > 2048) deckCache.clear()
          g = buildDeck(who)
          deckCache.set(who, g)
        }
        if (g) out.push({ key: `deck:${who}`, positions: g.positions, indices: g.indices })
      }
      // their parapets, piers, walks and abutments
      if (bridges) out.push(...bridges.solidsNear(x, z, r))
      if (tunnels) out.push(...tunnels.solidsNear(x, z, r))
      return out
    }
    /**
     * Is pavement within `limit` metres? The tree planter asks this of every new cell. The full
     * edge walk is a 7×7 of station cells plus the spline, which grass needs (gradient and height).
     * A tree only needs a yes inside `TREE_ROAD_CLEAR_M`, so a smaller square of station cells is
     * enough; it widens with the limit so the rule holds if the knob does.
     */
    const withinPavement = (x: number, z: number, limit: number) => {
      const cx = Math.floor(x / stCell), cz = Math.floor(z / stCell)
      // a station within `limit` metres sits in this cell or one beside it, so the walk grows with
      // the limit rather than being pinned to the old three-by-three
      const n = Math.ceil(limit / stCell) + 1
      for (let a = -n; a <= n; a++) {
        for (let b = -n; b <= n; b++) {
          const arr = stGrid.get(`${cx + a},${cz + b}`)
          if (!arr) continue
          for (const p of arr) if (stationEdge(p, x, z, T.EDGE_BAND_M) < limit) return true
        }
      }
      return false
    }
    // A CAR PARK IS NOT A VERGE. The grass planter only knows how far it is from the pavement
    // EDGE, and a lot sits beyond that edge, so turf was growing straight across the asphalt —
    // visible as green tufts over any open lot. Parking meshes are built much later than the
    // grass, so the cover comes from the manifest directly.
    const onParking = lotCover.at
    const onSidewalk = sidewalkCover(manifest)
    // -1 means "do not plant here": a mapped lot or a walk.
    /*
     * WHERE GRASS MAY NOT GROW, decided by THE GROUND, not by a second opinion about the air photo.
     *
     * The verge is painted grass by strip.ts everywhere the pavement, a lot or a walk does not cover
     * it, and grass should follow the same rule: plant it wherever that ground is grass-textured.
     * The old test also consulted the vegetation mask and the paving classifier, and those were a
     * THIRD verdict that disagreed with the picture the strip paints — whole grass-textured medians
     * and verges were classified "not vegetation" or "paved" and left as flat photo turf with no
     * blades (Rich 2026-10-04: "what's up with all this not grass?"; "decide where grass grows based
     * on where the grass texture is"). A car park, a walk and the carriageway are explicit covers
     * the grass already tests for, so keep those; drop the image classifiers.
     */
    const grassBlocked = (x: number, z: number) => onParking(x, z) || onSidewalk(x, z) || cornerCover.at(x, z)
    // -1 is a SENTINEL here, not a distance: "no grass, whatever the geometry says".
    const grassRoadDistance = (x: number, z: number) => (grassBlocked(x, z) ? -1 : roadDistance(x, z))
    grassRoadDistanceOut = grassRoadDistance
    grassBlockedOut = grassBlocked
    edgeInfoOut = edgeDistance

    // --- the road-band strip: fine terrain across every carriageway and 40 m of verge each side ---
    status('grading…')
    let latMin = 0, latMax = 0
    for (const sib of sibAts) {
      for (let s = 0; s <= sib.len; s += 50) {
        const p = sib.at(s).pos
        const n = nearestSpine(p.x, p.z)
        if (n.dist > 120) continue
        const st = spineAt(n.s)
        const side = st.dir.clone().setY(0).normalize().cross(new THREE.Vector3(0, 1, 0))
        const lat = (p.x - st.pos.x) * side.x + (p.z - st.pos.z) * side.z
        latMin = Math.min(latMin, lat)
        latMax = Math.max(latMax, lat)
      }
    }
    const VERGE = 40
    mark('grade: lateral extent')
    /**
     * On a bridge the verge stops at the parapet. Everywhere else the strip blends from road grade
     * back to the DEM over 7 m, but on a deck the DEM is the valley floor 5–12 m below and the
     * blend cannot reach it, so the 40 m verge stayed at deck height: a shelf hanging over the
     * valley, with grass and trees standing on it (Rich's Braddock screenshot). The deck itself is
     * the road mesh and the car reads its height from this strip, so the strip must stay — only
     * its width goes. Tapered over BRIDGE_TAPER either side so the verge runs out onto the
     * abutment instead of ending in a wall.
     */
    const BRIDGE_TAPER = 10
    const spineRecords = (bridgeRecords ?? []).filter((r) => r.road === 'spine').map((r) => ({ s_start: r.s[0], s_end: r.s[1] }))
    const decks = spineRecords.length ? spineRecords : manifest.structures.filter((st) => st.kind === 'bridge')
    const stripEdgeLimitAt = (s: number): number => {
      let lim = VERGE
      for (const b of decks) {
        const on = Math.min(
          THREE.MathUtils.smoothstep(s, b.s_start - BRIDGE_TAPER, b.s_start),
          1 - THREE.MathUtils.smoothstep(s, b.s_end, b.s_end + BRIDGE_TAPER),
        )
        if (on <= 0) continue
        const parapet = 1.0 // the parapets in the structures pass stand 0.6 m outside the pavement
        lim = Math.min(lim, parapet + (VERGE - parapet) * (1 - on))
      }
      return lim
    }
    mark('grade: setup')
    // --- THE GROUND IS A FORMULA, NOT A MESH -------------------------------------------------
    // Exactly what a strip vertex computes (strip.ts): road grade under and just beside the
    // pavement, blended to the DEM over `rules.lo`–`rules.hi` m, plus the editor's ground offset — answered here
    // straight from edgeDistance. The car, the grass, the furniture and the buildings all stand on
    // this, whether or not the strip MESH near them exists yet, which is what lets the meshes be
    // built lazily around the eye instead of 427 of them at load. Past the verge, and past a
    // parapet on the primary, it answers null and the caller falls back to the DEM.
    const offsetFn = adjustments.active ? (x: number, y: number) => adjustments.at(x, y, adjScratch).ground_offset_m : null
    /** the raster, but not where it has a bank of earth under a bridge (levels.ts) */
    const rasterTrue = (x: number, z: number): number | null => (up.doubted(x, z) ? null : rasterOrNull(x, z))
    /** the ground of the roads that lie on it: no deck has a say. `baked` lets the raster answer, which holds the same */
    const gradedHeight = (x: number, z: number, baked = false): number | null => {
      if (gradedBake && baked) {
        const r = rasterTrue(x, z)
        if (r !== null) return r
      }
      const e = edgeDistance(x, z, -1, false, true)
      if (!Number.isFinite(e.d)) return null
      const primary = e.who < branchWho0
      if (e.d > (primary ? VERGE : T.BRANCH_VERGE)) return null
      if (primary && e.d > stripEdgeLimitAt(e.s)) return null
      const t = THREE.MathUtils.smoothstep(e.d, rules.lo, rules.hi)
      const off = offsetFn ? offsetFn(x, -z) * t : 0
      // THE TURF LIP (buildStrip). The mesh stands the grass-scaled lip proud of the pavement over
      // its ramp; if this model omits it, every blade (and the car) inside the ramp is placed UNDER
      // the mesh and is never seen — which is why no blades ever defined the raised edge.
      const ramp = primary ? 0.6 : 2.4
      const lift = e.d > 0 ? T.grassLipM() * Math.min(1, e.d / ramp) : 0
      return (e.d < rules.lo ? e.y - 0.02 : (e.y - 0.02) * (1 - t) + earthAt(x, -z) * t) + off + lift
    }
    // What a strip vertex stands on when the bake graded the ground: the raster, read once, where
    // the formula would have blended road to earth. Null on an older bake — the strip then
    // computes the formula itself, exactly as it did.
    const rasterGround: ((x: number, z: number) => number | null) | null = gradedBake ? rasterTrue : null
    type LiveStrip = Awaited<ReturnType<typeof buildStrip>>
    const liveStrips: LiveStrip[] = []
    // the terrain surfaces a new strip must sink: every geometry whose box it touches, not all 60
    const terrainBoxes = terrainGeos.map((g) => { g.computeBoundingBox(); const b = g.boundingBox!; return { g, x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z } })
    const dressStrip = (st: LiveStrip) => {
      st.setTint(imagery ? WHITE : bare)
      st.setImageryDesat(STYLE[currentStyle].desaturate)
      precip?.follow(st.weatherUniforms)
    }
    const adoptStrip = async (st: LiveStrip, budget: Budget, hold?: Hold) => {
      // Sink before the mesh joins the scene. The terrain buffer is not uploaded until the sink
      // finishes, so a yielded sink does not show a trench and the strip does not z-fight it.
      const [x0, z0, x1, z1] = st.bounds
      for (const b of terrainBoxes) {
        if (x1 + 10 < b.x0 || x0 - 10 > b.x1 || z1 + 10 < b.z0 || z0 - 10 > b.z1) continue
        await sinkUnderStrips(b.g, [st], 9, 3.5, budget)
      }
      hang(hold, road, st.mesh)
      liveStrips.push(st)
      gradeStats.strips++
      dressStrip(st)
      hold?.also(() => { const i = liveStrips.indexOf(st); if (i >= 0) { liveStrips.splice(i, 1); gradeStats.strips-- } precip?.unfollow(st.weatherUniforms) })
    }
    levelsProbeOut = (px, py, r) => {
      const out: ReturnType<Site['levelsProbe']> = []
      curves.forEach((_, who) => {
        const list = (stationsByWho[who] ?? []).filter((q) => Math.hypot(q.x - px, q.z + py) < r)
        if (!list.length) return
        const br = who >= branchWho0 ? branchRaw[who - branchWho0].br : null
        const row: (typeof out)[number] = { id: br?.id ?? `line${who}`, name: br?.name ?? null, highway: br?.highway ?? null, n: 0, off: {} }
        const say = (k: string, v: number | null | undefined, own: number, x: number, z: number, only = 0) => {
          const o = row.off[k] ??= { bad: 0, worst: 0, at: [] }
          if (v === null || v === undefined || !Number.isFinite(v)) return
          const d = v - own
          if (Math.abs(d) > 0.5 && (!only || Math.sign(d) === only)) { o.bad++; if (Math.abs(d) > Math.abs(o.worst)) { o.worst = d; o.at = [x, -z, own] } }
        }
        for (const q of list) for (const t of [-0.7, 0, 0.7]) {
          const u = q.off + t * q.half, x = q.x - q.dz * u, z = q.z + q.dx * u, phys = physGroundAtOut(x, z)
          row.n++
          say('traffic', onRoad(q.y, (from) => groundAtWorld(x, z, from)), q.y, x, z)
          say('at height', groundAtWorld(x, z, q.y), q.y, x, z)
          // what must not stand in the road: the ground a car meets, and the ground that is drawn
          say('physics', phys, q.y, x, z, 1)
          for (const st of liveStrips) say('strip', st.heightAt(x, z), q.y, x, z, 1)
          say('raster', heightAt(x, -z), q.y, x, z, 1)
        }
        out.push(row)
      })
      return out
    }
    // a strip is ground, and grades to the roads that lie on it: never to a deck, whichever road's it is
    const edgeAtGround = (x: number, z: number) => edgeDistance(x, z, -1, false, true)
    // the primary in chunks along s: a chunk's stations start at its own s0, so two chunks meet
    // on identical vertices and the seam is exact
    /** the ground in a stream's measured channel, where that is deeper than the bare earth (streambed.ts); null elsewhere */
    const carvedAt = (x: number, z: number): number | null => { if (!streamBeds.touches(x, z)) return null; const h = earthAt(x, -z); return h < bareAt(x, -z) - 0.4 ? h : null }
    const CHUNK = T.STREAM_CHUNK_M
    /** the line of a stretch of road, for its turn in the queue */
    const lineOf = (b: { at: (s: number) => { pos: THREE.Vector3 } }, s0: number, s1: number): number[] => { const out: number[] = []; for (let s = s0; ; s = Math.min(s1, s + 20)) { const q = b.at(s).pos; out.push(q.x, q.y, q.z); if (s >= s1) return out } }
    const spineUnits: GradeUnit[] = []
    for (let s0 = 0; s0 < curveLen; s0 += CHUNK) {
      const s1 = Math.min(curveLen, s0 + CHUNK)
      const mid = spineAt((s0 + s1) / 2).pos
      spineUnits.push({ key: `spine:${Math.round(s0)}`, line: lineOf({ at: spineAt }, s0, s1), x: mid.x, z: mid.z, r: (s1 - s0) / 2 + VERGE + 60, done: false, run: async (budget) => {
        await raiseBridges(0, s0, s1, budget)
        const st = await buildStrip((s) => spineAt(s0 + s), s1 - s0, -latMin + VERGE, latMax + VERGE, edgeAtGround, bareAt, imagery, manifest.bbox, lite ? 4 : 2, lite ? 2 : 1, offsetFn, (s) => upAt(0, s0 + s), (s) => stripEdgeLimitAt(s0 + s), budget, rasterGround, urbanSpine ? pavedAt : null, null, rules, rimGround, carvedAt)
        if (urbanSpine) st.mesh.userData.uniforms.kept.value = 1 // a city street's lawns are kept turf (W1)
        const own = `spine:${Math.round(s0)}`, hold = keep.at(own)
        await adoptStrip(st, budget, hold)
        if (T.STREET_KERBS >= 0.5) {
          hold?.also(() => climbs.clear(own))
          const pour = new Pour(1e6)
          // the half width is a station's own, so the run is cut where the lanes change
          for (let a = s0; a < s1; a += 30) {
            const e = Math.min(s1, a + 30)
            if (kerbedAt((a + e) / 2)) await kerbRun(pour, spineAt, a, e, pavedHalfAt((a + e) / 2), pavedOffsetAt((a + e) / 2), { ...kerbOpts(`spine${Math.round(a)}`, urbanSpine, 0, (s) => upAt(0, s)), owner: own, reach: [0, curveLen] }, budget)
          }
          pourKerbs(pour, undefined, hold)
        }
        {
          const seg = segAt((s0 + s1) / 2) as { osm_id?: number; tags?: { highway?: string; name?: string; ref?: string } } | undefined
          await lineRoadside(`spine:${Math.round(s0)}`, { id: String(manifest.spine.id ?? manifest.slug), at: spineAt, len: curveLen, half: pavedHalfAt, off: pavedOffsetAt, highway: seg?.tags?.highway ?? null, urban: urbanSpine, kerbed: kerbedAt((s0 + s1) / 2), fact: streetFacts[`r${seg?.osm_id}`], name: seg?.tags?.name ?? null, ref: seg?.tags?.ref ?? null, twoWay: twoWayAt((s0 + s1) / 2), signals: [], junctions: [] }, s0, s1, budget, (s) => upAt(0, s), 0, hold)
        }
      } })
    }
    mark('grade: sink primary')
    // one strip per branch; where another road's strip already covers the ground (within VERGE of
    // its pavement edge) the branch strip leaves a hole rather than a second coplanar surface
    /**
     * A BRANCH GETS A NARROWER, COARSER STRIP THAN THE PRIMARY.
     *
     * The primary is the road you drive, so it gets 40 m of verge sampled every 2 m along and 1 m
     * across. Giving a residential branch the same is wrong twice over. Wrong visually: streets in
     * a subdivision are a hundred metres apart, so 40 m of verge each side means every strip
     * overlaps its neighbours and the whole grid is paved twice. And wrong in cost: 427 branches at
     * that resolution was **21.7 s of the build**, because every vertex asks `edgeDistance`, which
     * projects onto the station grid.
     *
     * BRANCH_VERGE (14 m) and a 2 m lateral step cut the vertices per branch about six-fold. The
     * ground beyond the verge is the coarse terrain, which is what it should be that far from a
     * residential street anyway.
     */
    // A BRANCH LONGER THAN A CHUNK IS CHUNKED LIKE THE PRIMARY, so no unit is bigger than
    // STREAM_CHUNK_M of road: the biggest branch on crownsville took 480 ms headless as one unit.
    // The fill itself yields inside that chunk. The branch's asphalt and paint (one mesh for the
    // whole road) are built by whichever of its chunks the eye reaches first, on the same budget.
    /*
     * THE BRIDGES (world/bridges/). The deck the car drives is still the road's ribbon; this is what makes it a
     * bridge: what carries it, what holds it up, and what keeps a car on it. Asked road by road, because a
     * stretch is only built once the roads under it and beside it are here.
     */
    const upAt = (who: number, s: number): boolean => { const l = stationsByWho[who]; if (!l?.length) return false; let k = Math.min(l.length - 1, Math.max(0, Math.round((s / Math.max(1, l[l.length - 1].s)) * (l.length - 1)))); while (k > 0 && l[k].s > s + 2.5) k--; return !!l[k].elev }
    const dugAt = (who: number, s: number): boolean => tubes.some((t) => t.who === who && t.under.some(([a, b]) => s >= a && s <= b))
    const bridgesDrawn = bridgeView()
    const madeBridges = bridges = createBridges({
      road: (who) => {
        const c = curves[who]
        if (!c) return null
        const at = c.at, up = (s: number) => upAt(who, s) && !dugAt(who, s)
        if (who >= branchWho0) {
          const i = who - branchWho0, b = branchAts[i], br = branchRaw[i].br
          return { id: br.id ?? `b${i}`, len: b.len, step: b.tight ? 2 : 6, highway: b.highway, oneway: ['yes', '1', '-1', 'true', 'True'].includes(String(br.oneway)), at, half: (s) => branchHalf(i, s), off: () => b.off, up, known: (br.structures ?? []).filter((q) => q.kind === 'bridge').map((q) => [q.s_start, q.s_end] as [number, number]) }
        }
        const spineOneway = (manifest.spine.segments?.[0] as { tags?: { oneway?: string } } | undefined)?.tags?.oneway === 'yes'
        const spineBridges = manifest.structures.filter((q) => q.kind === 'bridge'), hw = (manifest.spine.segments?.[0] as { tags?: { highway?: string } } | undefined)?.tags?.highway ?? null
        if (who === 0) return { id: 'spine', len: c.len, step: 6, highway: hw, oneway: spineOneway, at, half: pavedHalfAt, off: pavedOffsetAt, up, known: spineBridges.map((q) => [q.s_start, q.s_end]) }
        // the other carriageway crosses the same valley, over the same metres of the primary
        const sib = sibAts[who - 1], known: [number, number][] = []
        for (const q of spineBridges) { let a = NaN, b = NaN; for (let s = 0; s <= sib.len; s += 8) { const ss = sib.spineS(s); if (ss >= q.s_start && ss <= q.s_end) { if (Number.isNaN(a)) a = s; b = s } } if (b > a) known.push([a, b]) }
        return { id: `sibling${who}`, len: c.len, step: 6, highway: hw, oneway: spineOneway, at, half: () => pavedWidth(2) / 2, off: () => 0, up, known }
      },
      earth: (x, z) => bareAt(x, -z),
      levels: levelsNear,
      lies: (who) => { const d = drapeFor(who); return d && ((x, z, own) => (d.busy(x, z, 1) ? d.at(x, z, own).y : own)) },
      outranks: (a, b) => outranks(a, b) < 0,
      // a stream that runs along the road has taken its bank: a wing there would stand in the water and hold nothing
      bank: (x, z) => { const h = gradedHeight(x, z, true), cut = h === null ? null : carvedAt(x, z); return cut === null ? h : Math.min(h!, cut) },
      areas: () => adjustments.list,
      items: () => bridgeItems.list,
    }, bridgeRecords, bridgesDrawn)
    branchBridges.add(bridgesDrawn.group)
    /** every road a bridge of s0 … s1 crosses or touches is here: it is built once, and is not changed by what comes later */
    const settleBridges = async (who: number, s0: number, s1: number, budget: Budget) => {
      for (const q of madeBridges.stretchesOf(who)) if (q.s1 > s0 && q.s0 < s1) await settleRoads(q.x, q.z, q.r, budget)
      await budget.tick()
    }
    /** build what stands under s0 … s1 of a road, when the roads it crosses are here */
    const raiseBridges = async (who: number, s0: number, s1: number, budget: Budget) => {
      await settleBridges(who, s0, s1, budget)
      whole++ // no road comes or bends while it is worked out
      try { (await paced(madeBridges.buildRoadSteps(who, s0, s1), () => budget.tick()))() } finally { whole-- }
    }
    const branchUnits: GradeUnit[] = []
    /**
     * THE NEIGHBOURS FIRST. A ribbon and its strip lie on the surface their road shares with the
     * roads beside it, so a road that has not arrived yet would leave them built to the wrong one.
     * Run every arrival whose box comes near this one before building.
     */
    const settleRoads = async (x: number, z: number, r: number, budget: Budget) => {
      const lone: GradeUnit[] = []
      for (const u of gradeUnits) {
        if (u.done || !(u.br || u.key.startsWith('branch-cell:'))) continue
        // a road is in every tile its line crosses: what else can reach in here is half its width
        if ((u.box ? Math.hypot(...toBox(u.box, x, z)) - 25 : Math.hypot(u.x - x, u.z - z) - u.r) > r + MEET_REACH_M + 5) continue
        u.done = true
        if (u.br) lone.push(u)
        else await inOnePiece(u, budget)
      }
      if (lone.length) await inOnePiece({ ...lone[0], run: (b) => adoptArriving(lone.map((u) => u.br!), b) }, budget)
    }
    /** ... and then the driveways that will meet it: a kerb is dropped for a drive that is there when it is poured */
    const settle = async (x: number, z: number, r: number, budget: Budget) => {
      await settleRoads(x, z, r, budget)
      for (const u of houseUnits) {
        if (u.done || Math.hypot(u.x - x, u.z - z) > u.r + r) continue
        u.done = true
        await inOnePiece(u, budget)
      }
    }
    settleWorld = settle
    /** which ground road `who`'s strip draws: what is nearest it, less what the primary's strip covers */
    const mineFor = (who: number) => (_x: number, _z: number, e: { near?: number; spineLat?: number; spineS?: number; d: number }): boolean => {
      if (e.near !== who) return false
      const s = e.spineS ?? -1
      return !(e.spineLat! < VERGE - 1 && s > 1 && s < curveLen - 1 && e.d < stripEdgeLimitAt(s))
    }
    // ONE MESH PER CHUNK, NOT ONE PER BRANCH. A branch can be a motorway ring 60 km long — the two
    // Capital Beltway carriageways are 63.0 and 61.9 km — and building a whole one in a single pump
    // unit means the pump cannot build anything else, and nothing appears, until all 60 km are done.
    // At speed the road you have just driven onto therefore waits behind a carriageway you are
    // nowhere near ("the inner loop baked but the outer loop didn't resolve for a minute", Rich,
    // 2026-10-07). Each chunk's pump unit now builds only its own slice, on the SAME 6 m station grid
    // as a whole-branch build, so the pieces abut exactly and the lane-dash phase is continuous.
    interface BranchRoad { base: (THREE.Object3D | null)[]; holed: (THREE.Object3D | null)[] }
    const branchRoad: BranchRoad[] = branchAts.map(() => ({ base: [], holed: [] }))
    // which chunks have been built, so a junction warp rebuilds just those
    const chunkBuilt = new Set<string>()
    /** is road `who` built at its metre `s`? */
    const builtAt = (who: number, s: number): boolean => {
      if (who === 0) return !windowedSpine || (s >= spineDrawn[0] && s <= spineDrawn[1])
      if (who < branchWho0) return true
      const i = who - branchWho0, len = branchAts[i].len, n = Math.max(1, Math.ceil(len / CHUNK))
      return chunkBuilt.has(`${i}:${Math.min(n - 1, Math.max(0, Math.floor((s / len) * n)))}`)
    }
    builtFrom = (who, s0, s1) => { for (let s = s0; ; s = Math.min(s1, s + CHUNK / 2)) { if (!builtAt(who, s)) return false; if (s >= s1) return true } }
    roadReadyOut = (x, z, y) => {
      if (y !== undefined) {
        // the road at this height, of those over one another; one in a tunnel is in no grid of the ground's
        const under = dug.over(x, z, 1).map((o) => ({ ...o, y: heightOf(curves[o.who], o.s) })), at = [...edgeLevelsAt(x, z), ...under].filter((q) => q.d < 1 && Math.abs(q.y - y) < 3)
        return at.length ? at.some((q) => builtAt(q.who, q.s)) : false
      }
      const e = edgeDistance(x, z, -1, true)
      return e.d <= 0 && e.who >= 0 && builtAt(e.who, e.s)
    }
    dugOut = (x, z, y) => dug.over(x, z, 1).some((o) => y === undefined || Math.abs(heightOf(curves[o.who], o.s) - y) < 3)
    farFinished = (id, f0, f1) => {
      if (id === 'spine') return f0 * curveLen >= spineDrawn[0] - 1 && f1 * curveLen <= spineDrawn[1] + 1
      for (; branchSeen < branchRaw.length; branchSeen++) branchByKey.set(branchKey(branchRaw[branchSeen].br), branchSeen)
      const i = branchByKey.get(id)
      if (i === undefined) return false
      const n = Math.max(1, Math.ceil(branchAts[i].len / CHUNK)), r = branchRoad[i]
      for (let k = Math.min(n - 1, Math.floor(f0 * n)); k <= Math.min(n - 1, Math.floor(f1 * n - 1e-6)); k++) if (!cutChunks.has(`${i}:${k}`) || !(r?.holed[k] ?? r?.base[k])?.visible) return false
      return true
    }
    const branchByKey = new Map<string, number>()
    let branchSeen = 0
    /** chunk k's stations, on the global 6 m grid with ABSOLUTE `s` (roadMesh reads `s mod 12`) */
    /*
     * TWO WAYS THAT CARRY ONE STREET ON SHARE THEIR LAST CROSS-SECTION. OSM splits a street wherever a
     * tag changes, often on a bend, and each half ended square to itself: on the outside of the bend
     * asphalt and kerb left a wedge of grass between them. Both ends now lie on the line that halves
     * the bend. The partner is the straightest one about as wide, and each has to be the other's.
     * Where a road FORKS (a traffic circle's approach) both legs start on the last line of the road they leave.
     */
    const endCells = new Map<string, [number, number][]>()
    let endsSeen = 0
    const endOf = (i: number, end: number) => {
      const b = branchAts[i], q = b.at(end ? b.len : 0), l = Math.hypot(q.dir.x, q.dir.z) || 1, k = end ? 1 / l : -1 / l
      return { x: q.pos.x, y: q.pos.y, z: q.pos.z, ox: q.dir.x * k, oz: q.dir.z * k }
    }
    const partnerOf = (i: number, end: number, wide = 1.5): [number, number] | null => {
      for (; endsSeen < branchAts.length; endsSeen++) for (const e of [0, 1]) { const q = endOf(endsSeen, e), k = `${Math.round(q.x / 4)},${Math.round(q.z / 4)}`; endCells.set(k, [...(endCells.get(k) ?? []), [endsSeen, e]]) }
      const me = endOf(i, end)
      let best: [number, number] | null = null, straight = 0.75
      for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) for (const [j, e] of endCells.get(`${Math.round(me.x / 4) + a},${Math.round(me.z / 4) + c}`) ?? []) {
        if ((j === i && e === end) || Math.abs(branchAts[j].half - branchAts[i].half) > wide) continue
        const q = endOf(j, e), on = -(q.ox * me.ox + q.oz * me.oz)
        if (on > straight && Math.hypot(q.x - me.x, q.z - me.z) < 0.75 && Math.abs(q.y - me.y) < 1) { best = [j, e]; straight = on }
      }
      return best
    }
    const carries = new Map<string, boolean>()
    carriesOnSet((a, b) => {
      if (a < branchWho0 || b < branchWho0) return false
      const key = `${a}:${b}`
      let on = carries.get(key)
      if (on === undefined) carries.set(key, on = [0, 1].some((e) => partnerOf(a - branchWho0, e, Infinity)?.[0] === b - branchWho0))
      return on
    })
    // asked again only when a road has arrived since: the one that goes on may be it
    const ends: { on: boolean; of: number }[] = []
    goesOnSet((who, end) => {
      const i = who - branchWho0, k = i * 2 + end, had = ends[k]
      if (had && (had.on || had.of === branchAts.length)) return had.on
      return (ends[k] = { on: !!branchRaw[i].br.dead_ends?.some((q) => (q.s > branchAts[i].len / 2) === (end === 1)) || partnerOf(i, end, Infinity) !== null, of: branchAts.length }).on
    })
    const joints = new Map<string, THREE.Vector3 | null>()
    const jointDir = (i: number, end: number): THREE.Vector3 | null => {
      const key = `${i}:${end}`
      const had = joints.get(key)
      if (had !== undefined) return had
      const forks = !!branchRaw[i].br.fork_lanes?.[end]
      const p = partnerOf(i, end, forks ? Infinity : 1.5), back = p && partnerOf(p[0], p[1])
      let dir: THREE.Vector3 | null = null
      if (p && forks) {
        const q = endOf(p[0], p[1]), k = end ? -1 : 1
        if (!branchRaw[p[0]].br.fork_lanes?.[p[1]]) dir = new THREE.Vector3(q.ox * k, 0, q.oz * k).normalize()
      } else if (p && back && back[0] === i && back[1] === end) {
        const me = endOf(i, end), q = endOf(p[0], p[1]), k = end ? 1 : -1
        dir = new THREE.Vector3((me.ox - q.ox) * k, 0, (me.oz - q.oz) * k).normalize()
      }
      if (dir) joints.set(key, dir) // a partner may stream in later; nothing found is not remembered
      return dir
    }
    /** the branch as its ribbon and kerbs are swept: `at`, with the ends turned to their joints */
    const sweptAt = (i: number) => (s: number) => {
      const b = branchAts[i], p = b.at(s)
      const dir = s < 0.01 ? jointDir(i, 0) : s > b.len - 0.01 ? jointDir(i, 1) : null
      return dir ? { ...p, dir: dir.clone() } : p
    }
    const segStations = (b: { at: (s: number) => { pos: THREE.Vector3; dir: THREE.Vector3 }; len: number; tight?: boolean }, k: number) => {
      const [ia, ib] = chunkStations(b.len, k, CHUNK)
      const st: { pos: THREE.Vector3; dir: THREE.Vector3; s: number }[] = []
      const fine = b.tight ? 3 : 1
      for (let q = ia * fine; q <= ib * fine; q++) {
        const s = (q * 6) / fine
        const p = b.at(s)
        st.push({ pos: p.pos, dir: p.dir.clone().setY(0).normalize(), s })
      }
      // the last chunk runs to the road's own end, not to its last whole six metres (props.stations)
      if (ib >= Math.floor(b.len / 6) && b.len - ib * 6 > 0.05) {
        const p = b.at(b.len)
        st.push({ pos: p.pos, dir: p.dir.clone().setY(0).normalize(), s: b.len })
      }
      return st
    }
    const holeBranchChunk = (i: number, k: number) => {
      const r = branchRoad[i]
      const base = r.base[k]
      if (!base) return
      if (r.holed[k]) { forget(r.holed[k]!); r.holed[k] = null }
      const b = branchAts[i]
      const skip = roadSkip
      let touched = false
      if (skip) { const [ia, ib] = chunkStations(b.len, k, CHUNK); for (let q = ia; q <= ib && !touched; q++) touched = skip(i + 1, q * 6) }
      if (!touched) { base.userData.replaced = false; base.visible = true; return }
      const rm = roadMesh(segStations({ at: sweptAt(i), len: b.len, tight: b.tight }, k), b.lanesAt, () => 'asphalt_aged', roadSets, 0.02, () => b.twoWay, paintOff, () => b.kerbed, (s) => duplicatesWider(i, s) || skip!(i + 1, s), wearOf(branchRaw[i].br.id ?? b.name, b.highway), drapeFor(branchWho0 + i))
      if (paintNow) repaintMarkings(rm, paintNow.centre, paintNow.edge)
      rm.userData.farRoad = base.userData.farRoad
      road.add(rm)
      roadParts.push(rm)
      r.holed[k] = rm
      base.visible = false
      base.userData.replaced = true
    }
    const holeBranch = (i: number) => { for (let k = 0; k < branchRoad[i].base.length; k++) holeBranchChunk(i, k) }
    holeBranches = () => { for (let i = 0; i < branchAts.length; i++) holeBranch(i) }
    /**
     * Is this branch station merely a second ribbon over a wider carriageway?
     *
     * An OSM interchange's ramp shares the main road's centreline — its shape points sit on it — a
     * metre higher. Suppressing the ramp's BRIDGE concrete (see `deckStatus`) still left its ASPHALT
     * drawn a metre above the main road: Rich's "random chunk of road" (2026-10-06). Where a wider
     * carriageway runs WITH us, at our height and on our line, the wider road's surface already
     * stands there, so draw none of our own. A cross street at grade fails the parallel test.
     *
     * Where the two are one SURFACE (roadsurface.ts), the drape already cuts the road that yields,
     * and it goes by precedence, not by width: MD 450's one-way half, a primary, was left out here
     * for the wider street beside it while that street was cut for the primary, and neither drew.
     */
    const duplicatesWider = (i: number, s: number): boolean => {
      const r = branchAts[i].at(s)
      const q = r.pos
      const h = Math.hypot(r.dir.x, r.dir.z) || 1
      return dupAt(branchWho0 + i, q.x, q.y, q.z, branchAts[i].half, r.dir.x / h, r.dir.z / h, rules.blend ? LEVEL_LO : 0)
    }
    // --- the street's edge (kerbs.ts) ---
    const rampCover = sidewalkCover({ ...manifest, sidewalks: (manifest.sidewalks ?? []).map((w) => ({ ...w, kind: 'sidewalk' })) }, 0)
    const kerbOpts = (id: string, urban: boolean, who: number, skip?: (s: number) => boolean): KerbOpts => {
      const drape = drapeFor(who)
      return {
      id, skip, surface: drape ? (x, z, own) => drape.at(x, z, own).y : undefined, meet: drape ? sharedAt : undefined, height: urban ? 0.15 : T.KERB_H, lawn: !urban,
      ground: (x, z) => gradedHeight(x, z),
      who, corner: urban ? 0 : T.KERB_CORNER_R, cover: cornerCover, climbs,
      kerbed: (w) => (w === 0 ? urbanSpine || isKerbed(manifest.spine.segments[0]?.tags?.highway) : !!branchAts[w - branchWho0]?.kerbed),
      probe: edgeAtGround,
      // a walk ON BOTH SIDES of the kerb line goes over it; one only outside runs along it
      ramp: (ox, oz, ix, iz) => rampCover(ox, oz) && rampCover(ix, iz),
      }
    }
    // --- what stands along the road's edge: lamps, timber poles (roadside.ts) ---
    const NEAR_CELL = 32
    const nearSet = () => {
      const cells = new Map<string, [number, number][]>()
      return {
        add: (x: number, z: number) => { const k = `${Math.floor(x / NEAR_CELL)},${Math.floor(z / NEAR_CELL)}`; const a = cells.get(k); if (a) a.push([x, z]); else cells.set(k, [[x, z]]) },
        near: (x: number, z: number, r: number) => {
          const c = Math.ceil(r / NEAR_CELL), cx = Math.floor(x / NEAR_CELL), cz = Math.floor(z / NEAR_CELL)
          for (let a = -c; a <= c; a++) for (let b = -c; b <= c; b++) for (const p of cells.get(`${cx + a},${cz + b}`) ?? []) if (Math.hypot(p[0] - x, p[1] - z) < r) return true
          return false
        },
        drop: (x: number, z: number) => { const a = cells.get(`${Math.floor(x / NEAR_CELL)},${Math.floor(z / NEAR_CELL)}`), i = a?.findIndex((p) => p[0] === x && p[1] === z) ?? -1; if (i >= 0) a!.splice(i, 1) },
      }
    }
    /** what goes into one of these for a stretch comes out with it: built again, it would find its own lamps there and set none */
    const noted = (set: ReturnType<typeof nearSet>, hold?: Hold) => (x: number, z: number) => { set.add(x, z); hold?.also(() => set.drop(x, z)) }
    const lampSet = nearSet(), poleSet = nearSet(), kitSet = nearSet()
    for (const p of manifest.street ?? []) if (p.kind !== 'tree' && p.kind !== 'lamp') kitSet.add(p.x, -p.y)
    for (const p of manifest.street ?? []) if (p.kind === 'lamp') lampSet.add(p.x, -p.y)
    // where nobody may leave a car: 15 feet of a hydrant, the length of a bus at its stop, a marked crossing
    const hydrants = nearSet(), stops = nearSet(), zebras = nearSet()
    for (const p of manifest.street ?? []) if (p.kind === 'hydrant') hydrants.add(p.x, -p.y); else if (p.kind === 'bus_stop' || p.kind === 'shelter') stops.add(p.x, -p.y)
    for (const w of manifest.sidewalks ?? []) if (w.kind === 'crossing' && w.marked) for (let i = 1; i < w.coords.length; i++) {
      const [ax, ay] = w.coords[i - 1], [bx, by] = w.coords[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 3))
      for (let k = 0; k <= n; k++) zebras.add(ax + ((bx - ax) * k) / n, -(ay + ((by - ay) * k) / n))
    }
    const keepClear = (x: number, z: number) => hydrants.near(x, z, 6) || stops.near(x, z, 14) || zebras.near(x, z, 7)
    for (const p of manifest.power?.supports ?? []) poleSet.add(p.x, -p.y)
    const roadsideEnv = (skip?: (s: number) => boolean, hold?: Hold): RoadsideEnv & KerbEnv => ({
      ground: (x, z) => gradedHeight(x, z) ?? heightAt(x, -z),
      edge: (x, z) => edgeAtGround(x, z).d,
      city: (x, z) => urbanIx.urbanAt(x, -z) || urbanIx.downtownAt(x, -z),
      downtown: (x, z) => urbanIx.downtownAt(x, -z),
      town: (x, z) => luIndex.zoneAt(x, -z) === 'kept',
      lampNear: lampSet.near, addLamp: noted(lampSet, hold), addHydrant: noted(hydrants, hold), keepClear, poleNear: poleSet.near, kitNear: kitSet.near, skip,
    })
    const railSet = nearSet()
    for (const b of manifest.barriers ?? []) if (b.kind === 'guard_rail') for (const p of b.coords) railSet.add(p[0], -p[1])
    const signSet = nearSet()
    for (const p of manifest.signals?.signs ?? []) signSet.add(p.x, -p.y)
    // the signals along each road, and what the street across each is called
    const signalsOf = new Map<string, SignedRoad['signals']>()
    for (const x of manifest.intersections?.list ?? []) {
      if (x.control !== 'signals') continue
      for (const a of x.approaches) {
        const cross = x.approaches.find((o) => o.name && o.name !== a.name)?.name
        const list = signalsOf.get(a.road) ?? []
        if (cross && !list.some((q) => Math.abs(q.s - a.s) < 20)) { list.push({ s: a.s, cross }); signalsOf.set(a.road, list) }
      }
    }
    // How far a strip reaches from its road's CENTRE. Fourteen metres of a four-lane street is six past
    // the kerb, and the last of a downtown pavement was lawn: there it runs ten, which is to the wall.
    const vergeOf = (b: { urban: boolean; half: number }) => (b.urban ? Math.max(T.BRANCH_VERGE, b.half + 10) : T.BRANCH_VERGE)
    const lineRoadside = async (key: string, r: SignedRoad, s0: number, s1: number, budget: Budget, skip?: (s: number) => boolean, who = -1, hold?: Hold) => {
      if (T.ROADSIDE < 0.5) return
      // a stretch's posts, signs and cars held the frame for 50 ms in one go; each now gives way as it is worked out
      const tick = () => budget.tick()
      const side = await paced(buildRoadsideSteps(r, roadsideEnv(skip, hold), s0, s1), tick)
      if (side.group.children.length) hang(hold, roadside, side.group)
      lightGrid.setGroup(`street-lamps:${key}`, side.lamps)
      hold?.also(() => lightGrid.setGroup(`street-lamps:${key}`, null))
      await budget.tick()
      const signs = await paced(buildRoadSignsSteps(r, roadsideEnv(skip), s0, s1, { ...signSet, add: noted(signSet, hold) }), tick)
      if (signs.count) hang(hold, roadside, signs.group)
      await budget.tick()
      const env = roadsideEnv(skip), spans = who < 0 ? [] : madeBridges.stretchesOf(who).filter((q) => q.s1 - q.s0 > 12)
      const onBridge = (s: number) => spans.some((q) => s > q.s0 - 1 && s < q.s1 + 1), toBridge = (s: number) => spans.some((q) => s > q.s0 - 32 && s < q.s1 + 32)
      const rails = await paced(railRunsSteps(r, { ...env, skip: (s) => onBridge(s) || !!skip?.(s), toBridge, railNear: railSet.near }, s0, s1), tick)
      if (rails.length) hang(hold, roadside, buildBarriers({ barriers: rails } as unknown as Manifest, env.ground).group)
      await budget.tick()
      if (T.PARKED_CARS > 0) {
        const cars = buildParkedCars(await paced(kerbSpotsSteps(r, roadsideEnv(skip), s0, s1, T.PARKED_CARS), tick))
        if (cars) hang(hold, roadside, cars)
      }
    }
    /** asphalt by the piece, a circle's or a corner's: UVs in METRES over the tile, like roadMesh */
    const streetMesh = (geo: THREE.BufferGeometry, name: string, x = 0, z = 0): THREE.Mesh => {
      const set = surfaceSets?.asphalt_aged, mpt = set?.metresPerTile ?? 1
      const p = geo.getAttribute('position'), uv = new Float32Array(p.count * 2)
      for (let i = 0; i < p.count; i++) { uv[i * 2] = (x + p.getX(i)) / mpt; uv[i * 2 + 1] = (z + p.getZ(i)) / mpt }
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
      const mesh = new THREE.Mesh(geo, set ? set.material : new THREE.MeshStandardMaterial({ color: 0x3b3b3d, roughness: 1 }))
      mesh.name = name
      mesh.receiveShadow = true
      return mesh
    }
    const cornerMesh = (geo: THREE.BufferGeometry) => streetMesh(geo, 'road:corner')
    const pourKerbs = (pour: Pour, into?: THREE.Object3D[], hold?: Hold) => { for (const m of pour.meshes('road:kerb', bankMesh, cornerMesh)) { hang(hold, road, m); into?.push(m) } }
    const chunkLegs = new Legs(manifest, (x, z, ex) => edgeDistance(x, z, ex, true))
    const linesOf = (id: string | null | undefined): ((x: number, z: number) => boolean) => {
      const own = id ? ((manifest.intersections?.list ?? []) as unknown as Junction[]).filter((X) => X.approaches.some((a) => a.road === id)) : []
      if (!own.length || !id) return paintOff
      const cut = lineCut(own, chunkLegs, id)
      return (x, z) => paintOff(x, z) || cut(x, z)
    }
    /** a stretch is finished when the ground under it is cut: until then the earth stands over its asphalt here and there, and the plain ribbon stays */
    const cutChunks = new Set<string>()
    const groundCut = (i: number, k: number) => { cutChunks.add(`${i}:${k}`); far?.roadChanged(branchKey(branchRaw[i].br)) }
    /** the kerbs of each stretch, to be taken away when it is built again; and whether its lamps, signs and parked cars are there, which stay */
    const chunkThings = new Map<string, THREE.Object3D[]>(), lined = new Set<string>()
    /** a stretch as if it had never been built */
    const dropChunk = (i: number, k: number) => {
      const key = `${i}:${k}`, r = branchRoad[i]
      for (const o of [r.base[k], r.holed[k]]) if (o) forget(o)
      r.base[k] = r.holed[k] = null
      for (const o of chunkThings.get(key) ?? []) { road.remove(o); disposeDeep(o) }
      chunkThings.delete(key)
      chunkBuilt.delete(key)
      lined.delete(key)
      climbs.clear(`branch:${key}`)
    }
    /** `bent`: it is there, and these metres of it have moved. The old one stays until the new one is whole */
    const buildBranchChunk = async (i: number, k: number, budget: Budget, bent?: [number, number]) => {
      const key = `${i}:${k}`
      if (chunkBuilt.has(key)) return
      const b = branchAts[i]
      const st = segStations({ at: sweptAt(i), len: b.len, tight: b.tight }, k)
      if (st.length < 2) return
      chunkBuilt.add(key)
      const hold = keep.at(`branch:${key}`)
      hold?.also(() => dropChunk(i, k), 'road')
      const rm = await roadMeshPaced(st, b.lanesAt, () => 'asphalt_aged', roadSets, 0.02, () => b.twoWay, streetFacts[branchRaw[i].br.id ?? '']?.unpainted ? () => true : linesOf(branchRaw[i].br.id), () => b.kerbed, (s) => duplicatesWider(i, s), budget, wearOf(branchRaw[i].br.id ?? b.name, b.highway), drapeFor(branchWho0 + i))
      if (paintNow) repaintMarkings(rm, paintNow.centre, paintNow.edge)
      // THE ROAD COMES WITH ITS BRIDGE: what is under it and beside it first, then all of it in one frame
      const things: THREE.Object3D[] = [], old = chunkThings.get(key), who = branchWho0 + i, s0 = st[0].s, s1 = st[st.length - 1].s
      await settleBridges(who, s0, s1, budget)
      const bridgesUp = await paced(madeBridges.buildRoadSteps(who, s0, s1, bent && [Math.max(s0, bent[0]), Math.min(s1, bent[1])]), () => budget.tick())
      for (const o of [branchRoad[i].base[k], branchRoad[i].holed[k]]) if (o) forget(o)
      branchRoad[i].holed[k] = null
      for (const o of old ?? []) { road.remove(o); disposeDeep(o) }
      if (old) climbs.clear(`branch:${key}`)
      chunkThings.set(key, things)
      bridgesUp()
      road.add(rm)
      roadParts.push(rm)
      branchRoad[i].base[k] = rm
      rm.userData.farRoad = branchKey(branchRaw[i].br)
      far?.roadChanged(rm.userData.farRoad as string)
      if (T.STREET_KERBS >= 0.5 && (isKerbed(b.highway) || b.urban)) {
        const pour = new Pour(1e6)
        const deck = (s: number) => duplicatesWider(i, s) || upAt(branchWho0 + i, s)
        await kerbRun(pour, sweptAt(i), st[0].s, Math.min(b.len, st[st.length - 1].s), (s) => branchHalf(i, s), b.off, { ...kerbOpts(branchRaw[i].br.id ?? b.name, b.urban, branchWho0 + i, deck), owner: `branch:${key}`, reach: [0, b.len] }, budget)
        pourKerbs(pour, things)
      }
      if (!lined.has(key)) {
        lined.add(key)
        const id = branchRaw[i].br.id ?? b.name
        const deck = (s: number) => duplicatesWider(i, s) || upAt(branchWho0 + i, s)
        await lineRoadside(key, { id, at: b.at, len: b.len, half: (s: number) => branchHalf(i, s), off: () => b.off, highway: b.highway, urban: b.urban, kerbed: b.kerbed, fact: streetFacts[id], name: b.name, ref: b.ref, twoWay: b.twoWay, signals: signalsOf.get(id) ?? [], junctions: (branchRaw[i].br.junctions ?? []).map((j) => (j as { s?: number }).s ?? -1).filter((s) => s >= 0) }, st[0].s, Math.min(b.len, st[st.length - 1].s), budget, deck, branchWho0 + i, hold)
      }
      holeBranchChunk(i, k)
    }
    branchAts.forEach((b, i) => {
      // Another road's strip is no reason to leave a station out: `mineFor` shares the ground out
      // cell by cell, and a station rule asked of both roads left the ground between them to nobody.
      // a road on a bridge has no verge there: the ground under it is the road's below, or the earth
      const skip = (s: number) => upAt(branchWho0 + i, s)
      const nChunks = Math.max(1, Math.ceil(b.len / CHUNK))
      for (let k = 0; k < nChunks; k++) {
        const s0 = (k * b.len) / nChunks, s1 = ((k + 1) * b.len) / nChunks
        let x0: number, z0: number, x1: number, z1: number
        if (nChunks === 1) [x0, z0, x1, z1] = b.bounds
        else {
          // this chunk's own extent, sampled along its metres
          x0 = Infinity; z0 = Infinity; x1 = -Infinity; z1 = -Infinity
          for (let s = s0; s <= s1; s += 20) { const q = b.at(s).pos; if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.z < z0) z0 = q.z; if (q.z > z1) z1 = q.z }
        }
        branchUnits.push({ key: `branch:${i}:${k}`, line: lineOf(b, s0, s1), x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 + T.BRANCH_VERGE + 20, done: false, run: async (budget) => {
          await settle((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2, budget)
          await buildBranchChunk(i, k, budget)
          const st = await buildStrip((s) => b.at(s0 + s), s1 - s0, vergeOf(b), vergeOf(b), edgeAtGround, bareAt, imagery, manifest.bbox, lite ? 4 : 3, lite ? 3 : 2, offsetFn, (s) => skip(s0 + s), null, budget, rasterGround, b.urban ? pavedAt : null, mineFor(branchWho0 + i), rules, b.urban ? null : rimGround, carvedAt)
          if (b.urban) st.mesh.userData.uniforms.kept.value = 1 // a city street's lawns are kept turf (W1)
          const hold = keep.at(`branch:${i}:${k}`)
          await adoptStrip(st, budget, hold)
          groundCut(i, k)
          hold?.also(() => { cutChunks.delete(`${i}:${k}`); far?.roadChanged(branchKey(branchRaw[i].br)) })
        } })
      }
    })
    const queueBranch = (i: number, into: GradeUnit[]) => {
      const b = branchAts[i]
      // a road on a bridge has no verge there: the ground under it is the road's below, or the earth
      const skip = (s: number) => upAt(branchWho0 + i, s)
      const nChunks = Math.max(1, Math.ceil(b.len / CHUNK))
      for (let k = 0; k < nChunks; k++) {
        const s0 = (k * b.len) / nChunks, s1 = ((k + 1) * b.len) / nChunks
        let x0: number, z0: number, x1: number, z1: number
        if (nChunks === 1) [x0, z0, x1, z1] = b.bounds
        else {
          x0 = Infinity; z0 = Infinity; x1 = -Infinity; z1 = -Infinity
          for (let s = s0; s <= s1; s += 20) { const q = b.at(s).pos; if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.z < z0) z0 = q.z; if (q.z > z1) z1 = q.z }
        }
        into.push({ key: `branch:${i}:${k}`, line: lineOf(b, s0, s1), x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 + T.BRANCH_VERGE + 20, done: false, run: async (budget) => {
          await settle((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2, budget)
          await buildBranchChunk(i, k, budget)
          const st = await buildStrip((s) => b.at(s0 + s), s1 - s0, vergeOf(b), vergeOf(b), edgeAtGround, bareAt, imagery, manifest.bbox, lite ? 4 : 3, lite ? 3 : 2, offsetFn, (s) => skip(s0 + s), null, budget, rasterGround, b.urban ? pavedAt : null, mineFor(branchWho0 + i), rules, b.urban ? null : rimGround, carvedAt)
          if (b.urban) st.mesh.userData.uniforms.kept.value = 1 // a city street's lawns are kept turf (W1)
          const hold = keep.at(`branch:${i}:${k}`)
          await adoptStrip(st, budget, hold)
          groundCut(i, k)
          hold?.also(() => { cutChunks.delete(`${i}:${k}`); far?.roadChanged(branchKey(branchRaw[i].br)) })
        } })
      }
    }
    // The forEach above already queued the branches taken at startup. This is the same queue
    // for a branch that arrives later, pushed straight onto the pump.
    /**
     * Roads arrive together, a tile of them at a time: the whole network is made to meet once for all of them. It was
     * once for each, and after a jump that was 11 s of the 16 the car stood on bare ground (probes/jump.mjs).
     */
    const adoptArriving = async (brs: readonly NonNullable<Manifest['branches']>[number][], budget: Budget) => {
      const fresh: typeof brs[number][] = []
      for (const br of brs) {
        await budget.tick()
        if (!takeBranch(br)) continue
        branchRoad.push({ base: [], holed: [] })
        fresh.push(br)
      }
      if (!fresh.length) return
      const warped = await finishJunctions(budget)
      const first = branchAts.length - fresh.length
      for (let i = first; i < branchAts.length; i++) curves.push({ at: branchAts[i].at, len: branchAts[i].len })
      for (const [n, br] of fresh.entries()) {
        const i = first + n
        await budget.tick()
        addStations(branchWho0 + i, (s) => branchHalf(i, s), () => branchAts[i].off, br.elev_s ?? null, br.id, br.under_s)
        const de = br.dead_ends
        if (de) authored.set(branchWho0 + i, de)
        endsFor(branchWho0 + i)
      }
      placeBulbs()
      syncBulbs()
      for (let i = first; i < branchAts.length; i++) {
        await budget.tick()
        const b = branchAts[i]
        // The new asphalt (and its stations) can run under trees already planted in this box. Send
        // them back to the planter's cursor so a trunk the pavement now covers is dropped instead of
        // left standing in the lane for the mask to hide.
        const [bx0, bz0, bx1, bz1] = b.bounds
        t.invalidateRegion(bx0, bz0, bx1, bz1)
        // after a jump the verge is planted before the road under it is here, and tall grass stood in the lanes
        for (let s = 0; s <= b.len; s += 12) { const q = b.at(s).pos, w = b.half + 8; paved(q.x - w, q.z - w, q.x + w, q.z + w) }
        queueBranch(i, gradeUnits)
      }
      // ONE REPLANT PER FRAME, FROM THE FRAME, on its next `replantIfMoved`: here it ran unbudgeted inside the
      // cell's unit, 237 ms in one go (2026-10-08).
      replantDue = true
      // A road bent at one end is built again there, and nowhere else: the Beltway is 90 km long, and every ramp
      // that streamed in took all of it down and put it back piece by piece, bridges too, for a minute.
      for (const { i: w, s0, s1 } of warped) {
        const r = branchRoad[w]
        if (!r) continue
        for (const q of stationsByWho[branchWho0 + w] ?? []) if (q.s > s0 && q.s < s1) q.y = heightOf(curves[branchWho0 + w], q.s)
        for (let k = 0; k < r.base.length; k++) {
          if (!r.base[k]) continue
          const len = branchAts[w].len, n = Math.max(1, Math.ceil(len / CHUNK))
          if (((k + 1) * len) / n < s0 || (k * len) / n > s1) continue
          chunkBuilt.delete(`${w}:${k}`)
          await buildBranchChunk(w, k, budget, [s0, s1])
        }
      }
    }
    for (const br of laterBranches) {
      if (!br.coords || br.coords.length < 2) continue
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const p of br.coords) {
        if (p[0] < x0) x0 = p[0]
        if (p[0] > x1) x1 = p[0]
        if (p[1] < y0) y0 = p[1]
        if (p[1] > y1) y1 = p[1]
      }
      const z0 = -y1, z1 = -y0
      gradeUnits.push({
        key: `branch-arrive:${br.id ?? `${x0},${y0}`}`,
        x: (x0 + x1) / 2,
        z: (z0 + z1) / 2,
        r: Math.hypot(x1 - x0, z1 - z0) / 2 + 40,
        done: false,
        br,
        run: (budget) => adoptArriving([br], budget),
      })
    }
    if (branchTiled) {
      // Every non-home branch tile becomes one pump unit. It hydrates the cell (relief, junction
      // facts, driveways), indexes the cell's branch segments for the crosswalk pass, then adopts
      // each branch: meet, stations, asphalt — exactly as `laterBranches` did for a resident world.
      for (const t of branchTiles) {
        if (inHomeBranchCell(t)) continue
        const k = `${t.x},${t.y}`
        gradeUnits.push({
          key: `branch-cell:${k}`,
          x: t.x * branchSize + branchSize / 2,
          z: -(t.y * branchSize + branchSize / 2),
          r: branchSize * 0.71 + 40,
          box: [t.x * branchSize, -(t.y + 1) * branchSize, (t.x + 1) * branchSize, -t.y * branchSize],
          done: false,
          warm: () => { void loadVectorTile(manifest.slug, manifest.vt!.dir, t.x, t.y) },
          run: async (budget) => {
            const files = await budget.waiting(loadVectorTile(manifest.slug, manifest.vt!.dir, t.x, t.y))
            await hydrateCell(k, files, budget)
            const brs = (files.branches ?? []) as NonNullable<Manifest['branches']>
            for (const br of brs) { await budget.tick(); indexBranchSegment(br) }
            await adoptArriving(brs, budget)
          },
        })
      }
    }
    /** the bridges of the primary's other carriageway, and those that are no road's */
    const siblingBridges: GradeUnit[] = []
    sibAts.forEach((sib, k) => {
      for (let s0 = 0; s0 < sib.len; s0 += CHUNK) {
        const p = sib.at(Math.min(sib.len, s0 + CHUNK / 2)).pos
        siblingBridges.push({ key: `sibling-bridges:${k}:${s0}`, x: p.x, z: p.z, r: CHUNK / 2 + 40, done: false, run: (budget) => raiseBridges(k + 1, s0, s0 + CHUNK, budget) })
      }
    })
    for (const rec of madeBridges.loose) {
      const r = (rec.s[1] - rec.s[0]) / 2 + 20
      siblingBridges.push({ key: `bridge:${rec.id}`, x: rec.at[0], z: -rec.at[1], r, done: false, run: async (budget) => { await settleRoads(rec.at[0], -rec.at[1], r, budget); madeBridges.buildLoose(rec) } })
    }
    // a big bridge is seen across the water long before its road is laid: it stands from as far off as it is big
    for (const rec of bridgeRecords ?? []) {
      const length = rec.length ?? 0, r = length / 2 + 30
      // the primary is drawn for kilometres ahead: its bridges are under it before anybody is near enough to see that they were not
      const main = rec.road === 'spine'
      if (!rec.road || (!main && (length < 150 || (rec.high ?? 0) < 6))) continue
      siblingBridges.push({ key: `far-bridge:${rec.id}`, x: rec.at[0], z: -rec.at[1], r, from: Math.max(main ? 1200 : 0, Math.min(2500, length * 5)), done: false, run: async (budget) => {
        await settleRoads(rec.at[0], -rec.at[1], r, budget)
        const i = rec.road === 'spine' ? 0 : branchRaw.findIndex((b) => b.br.id === rec.road)
        if (i >= 0) await raiseBridges(rec.road === 'spine' ? 0 : branchWho0 + i, rec.s[0], rec.s[1], budget)
      } })
    }
    gradeUnits.push(...spineUnits, ...branchUnits, ...siblingBridges)
    // ... and those in sight of the start are there with the road, from the first frame
    bridgesFirst = async (first) => {
      const f = focus
      if (f) for (const u of siblingBridges) if (u.key.startsWith('far-bridge:') && !u.done && Math.hypot(u.x - f.x, u.z - f.z) < u.r + 600) { u.done = true; await u.run(first) }
    }
    mark('grade: units listed')
    // --- driveways -------------------------------------------------------------------------
    // Every house on Rich's court has one in OSM and we were dropping them, so the houses stood
    // in grass. Unmarked asphalt, 3.2 m, laid on the strip where the strip covers them and on the
    // DEM grade beyond it. They get stations too, so grass and trees keep off them and the car
    // knows it is on pavement when it pulls in.
    const driveGroup = new THREE.Group()
    driveGroup.name = 'driveways'
    // Every house's garage and the way to it (drives.ts), planned a cell of houses at a time once the
    // streets around them are known and before anything is built on either.
    const planner = new Drives((x, y) => { const e = edgeDistance(x, -y, -1, true); return { d: e.d, gx: e.gx, gy: -e.gz } }, Math.round(T.WORLD_SEED))
    const made: MadeDrive[] = []
    const HOUSE_CELL = 160
    addHousesTo = (list) => {
      if (T.DRIVEWAYS < 0.5) return
      planner.addHouses(list)
      const cells = new Map<string, Footprint[]>()
      for (const b of list) if (b.ring?.length > 2) {
        const k = `${Math.floor(b.ring[0][0] / HOUSE_CELL)},${Math.floor(-b.ring[0][1] / HOUSE_CELL)}`, at = cells.get(k)
        if (at) at.push(b)
        else cells.set(k, [b])
      }
      for (const [k, houses] of cells) {
        const [cx, cz] = k.split(',').map(Number), x = (cx + 0.5) * HOUSE_CELL, z = (cz + 0.5) * HOUSE_CELL
        const unit: GradeUnit = { key: `houses:${k}`, x, z, r: HOUSE_CELL * 0.71 + 30, done: false, run: async (budget) => {
          await settleRoads(x, z, HOUSE_CELL * 0.71 + 65, budget)
          const drives: MadeDrive[] = []
          for (const b of houses) {
            await budget.tick()
            const tags = (b as { tags?: Record<string, string> }).tags
            const kind = tags?.building ?? 'yes'
            const plan = planner.plan(b, classify(b) === 'house' && /^(yes|house|detached|semidetached_house|residential|bungalow|villa|farmhouse|cabin)$/.test(kind) && !tags?.amenity && !tags?.shop && !tags?.office)
            b.garage = plan.garage
            if (plan.street) (b as { street?: [number, number] | null }).street = plan.street
            if (plan.drive) drives.push(plan.drive)
          }
          if (!drives.length) return
          made.push(...drives)
          layDrives([], [], drives)
          let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
          for (const d of drives) for (const [px, py] of d.pts) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); z0 = Math.min(z0, -py); z1 = Math.max(z1, -py) }
          // what was planted there before the drive was known comes out again
          paved(x0 - 3, z0 - 3, x1 + 3, z1 + 3)
          invalidateTrees(x0 - 3, z0 - 3, x1 + 3, z1 + 3)
        } }
        houseUnits.push(unit)
        gradeUnits.push(unit)
      }
    }
    road.add(driveGroup)
    const driveStations: St[] = []
    interface DrivePt { x: number; z: number; dx: number; dz: number; y: number; hw: number }
    /** `laid`: what a house's own driveway is made of (drives.ts); without it, a street's asphalt */
    interface DriveLine { pts: DrivePt[]; laid: { kind: number; tone: number; lift: number; /** a mapped one asks when it is drawn: the houses arrive after it */ from?: NonNullable<Manifest['driveways']>[number] } | null }
    const DRIVE_CELL = 200
    const driveUnits: GradeUnit[] = []
    let driveLot = 0
    const clearDriveways = () => {
      for (const o of [...driveGroup.children]) {
        driveGroup.remove(o)
        ;(o as THREE.Mesh).geometry.dispose()
      }
      for (const st of driveStations) {
        const arr = stGrid.get(`${Math.floor(st.x / stCell)},${Math.floor(st.z / stCell)}`)
        const i = arr?.indexOf(st) ?? -1
        if (arr && i >= 0) arr.splice(i, 1)
      }
      driveStations.length = 0
      stGrid.touched()
      openTurn++
      for (const u of driveUnits) { u.done = true; const i = gradeUnits.indexOf(u); if (i >= 0) gradeUnits.splice(i, 1) }
      driveUnits.length = 0
    }
    /** Lay one batch of driveways and stubs as road-group ribbons. Batched because a tiled world
     *  streams them a cell at a time rather than holding 40 MB resident; the load path lays all of
     *  them at once. Stations join `stGrid`, so grass, trees and the car know the asphalt is there. */
    const addDriveways = (driveways: NonNullable<Manifest['driveways']>, stubs: NonNullable<Manifest['stubs']>, own: MadeDrive[] = []) => {
      planner.addMapped(driveways)
      const cells = new Map<string, DriveLine[]>()
      const ribbons: { coords: [number, number, number][]; width: number; flare?: boolean; made?: MadeDrive; from?: (typeof driveways)[number] }[] = [
        ...own.map((m) => ({ coords: m.pts.map(([x, y]) => [x, y, NaN] as [number, number, number]), width: 0, flare: false, made: m })),
        // a driveway meets the road at a dropped kerb, not a flared mouth
        ...driveways.map((d) => ({ coords: d.coords, width: d.width_m ?? 3.6, flare: false, from: d })),
        // a road we do not model, stubbed in from the junction: full width, still unmarked —
        // paint on a 60 m stub that ends in nothing would draw the eye to the seam
        ...stubs.map((s) => ({ coords: s.coords, width: Math.max(5.5, (s.lanes ?? 2) * 3.1 + 0.8), flare: true })),
      ]
      for (const dw of ribbons) {
        const pts = (dw.coords ?? []).map(([x, y, z]) => toWorld(x, y, z))
        if (pts.length < 2) continue
        const m = dw.made
        const half = Math.max(1.2, (dw.width ?? 3.6) / 2)
        // the mouth: a side road flares where it meets ours, and drawing it at a constant width
        // right to the edge is most of why Rich's junction read as an abandoned track. Widen over
        // the last `MOUTH` metres of whichever end is closest to a carriageway of ours.
        const MOUTH = 11
        const endNearRoad = [0, pts.length - 1].map((i) => edgeDistance(pts[i].x, pts[i].z, -1).d)
        const flareAt = dw.flare === false ? -1 : endNearRoad[0] <= endNearRoad[1] ? 0 : pts.length - 1
        const run: number[] = [0]
        for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
        const total = run[run.length - 1]
        const halfAtI = (i: number) => {
          if (m) return m.hw[i]
          if (flareAt < 0) return half
          const d = flareAt === 0 ? run[i] : total - run[i]
          if (d >= MOUTH) return half
          const f = 1 - d / MOUTH
          return half + f * f * half * 1.5 // a quadratic flare reads as the corner radius
        }
        const line: DrivePt[] = []
        // one of ours lies on the ground as it is, and nobody graded it: the last metres come up to the garage floor
        const yOf = pts.map((p) => ((bakeGraded && !m ? p.y : groundAtWorld(p.x, p.z)) ?? p.y) + 0.03)
        if (m && yOf.some((y) => !Number.isFinite(y))) continue
        for (let i = 0; i < pts.length; i++) {
          const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]
          let dx = b.x - a.x, dz = b.z - a.z
          let n = Math.hypot(dx, dz)
          if (n < 1e-6) {
            // A STATION WITH NO DIRECTION IS A 160 m PLATEAU. Two coincident shape points gave the
            // station between them a (0, 0) tangent; `along` is then 0 for every point in the 7x7
            // walk, every point is "in the band", `lat` is 0 and d is -half up to 80 m away — the
            // stub of Lavender Cliff Way graded 3.5 m of ground over the fields beside Route 3,
            // 160 m across (measured against the bake, 2026-10-09). The direction comes from the
            // nearest distinct point instead; a ribbon with none is a dot and gets no station.
            let j = -1, best = Infinity
            for (let k = 0; k < pts.length; k++) { if (k === i) continue; const d = Math.hypot(pts[k].x - pts[i].x, pts[k].z - pts[i].z); if (d > 1e-6 && d < best) { best = d; j = k } }
            if (j < 0) continue
            const sgn = j > i ? 1 : -1
            dx = (pts[j].x - pts[i].x) * sgn; dz = (pts[j].z - pts[i].z) * sgn
            n = Math.hypot(dx, dz)
          }
          // ON THE BAKE'S OWN z when the bake graded the ground. `_service_ways` wrote each point's
          // height from the 1 m DEM and graded the raster to it; laying the station on the earth
          // held at boot instead — the 8 m overview for most of a site — put a stub on Route 3
          // 3.5 m above the ground it stands on, with a 40 m verge graded up to it, and the
          // formula and the raster disagreed by that much all round it (measured 2026-10-09).
          // An older bake keeps the boot-time earth, exactly as before.
          const y = yOf[i]
          const hw = halfAtI(i)
          // its slope, so the ground follows the ribbon between two points instead of stepping
          const i0 = Math.max(0, i - 1), i1 = Math.min(pts.length - 1, i + 1)
          const dy = run[i1] - run[i0] > 0.5 ? (yOf[i1] - yOf[i0]) / (run[i1] - run[i0]) : 0
          // A STATION AT EVERY POINT. edgeDistance treats a lone station as a disc beyond ±2.6 m
          // along-track, so stations 8 m apart left 1.4 m gaps between the discs and grass grew
          // up through the asphalt in every one of them (Rich, 2026-09-21). At 4 m spacing every
          // point on the ribbon is inside some station's along-track band.
          const rec: St & DrivePt = { x: pts[i].x, z: pts[i].z, dx: dx / n, dz: dz / n, s: 0, half: hw + 0.4, who: -2, off: 0, y, dy, hw }
          line.push(rec) // the point it is drawn from, too: there are a quarter of a million
          driveStations.push(rec)
          const k = `${Math.floor(rec.x / stCell)},${Math.floor(rec.z / stCell)}`
          const arr = stGrid.get(k)
          lay(rec)
          if (arr) arr.push(rec)
          else stGrid.set(k, [rec])
        }
        if (line.length < 2) continue
        const laid = m ? { kind: m.kind, tone: m.tone, lift: 0.004 } : dw.from && T.DRIVEWAYS >= 0.5 ? { kind: -1, tone: 0, lift: 0, from: dw.from } : null
        const mid = line[line.length >> 1]
        const key = `${Math.floor(mid.x / DRIVE_CELL)},${Math.floor(mid.z / DRIVE_CELL)}`
        const list = cells.get(key)
        if (list) list.push({ pts: line, laid })
        else cells.set(key, [{ pts: line, laid }])
      }
      for (const [key, lines] of cells) {
        const [cx, cz] = key.split(',').map(Number)
        const x = (cx + 0.5) * DRIVE_CELL, z = (cz + 0.5) * DRIVE_CELL
        // (a square may have two: the houses' own, and the mapped ones)
        const unit: GradeUnit = { key: `driveways:${key}:${driveLot++}`, x, z, r: DRIVE_CELL * 0.75, done: false, run: (budget) => drawDriveways(lines, x, z, budget, keep.at(unit.key)) }
        driveUnits.push(unit)
        gradeUnits.push(unit)
      }
    }
    /**
     * The asphalt of one cell's driveways, LAID ON THE GROUND THE ROADS LEFT. A driveway is the lowest
     * in precedence, so it ramps to the street's edge and stops there; drawn at its own heights it
     * stood 0.4 m under the street with the last quad cutting up through the kerb as a saw tooth.
     * Built around the eye, after the roads beside it have arrived.
     */
    const drawDriveways = async (all: DriveLine[], x: number, z: number, budget: Budget, hold?: Hold) => {
      await settle(x, z, DRIVE_CELL * 0.75, budget)
      const lines: DrivePt[][] = [], homes: { pts: DrivePt[]; kind: number; tone: number; lift: number }[] = []
      for (const l of all) {
        const k = l.laid?.from ? planner.kindOf(l.laid.from) : l.laid
        if (k) homes.push({ pts: l.pts, kind: k.kind, tone: k.tone, lift: l.laid?.lift ?? 0 })
        else lines.push(l.pts)
      }
      if (homes.length) await drawHomes(homes, budget, hold)
      const set = surfaceSets?.asphalt_aged
      const mat = set ? set.material : new THREE.MeshStandardMaterial({ color: 0x3b3b3d, roughness: 1 })
      const mpt = set?.metresPerTile ?? 1
      const pos: number[] = [], uv: number[] = [], idx: number[] = []
      const drape = drapeFor(-2)
      const dist: number[] = [] // how far each vertex is from a kerbed street, which it stops at
      for (const line of lines) {
        await budget.tick()
        let maxHw = 0
        for (const p of line) maxHw = Math.max(maxHw, p.hw)
        const nx = Math.max(2, Math.ceil(maxHw))
        const under: number[] = []
        const base = pos.length / 3
        let nr = 0
        const row = (px: number, pz: number, dx: number, dz: number, y: number, hw: number) => {
          for (let c = 0; c <= nx; c++) {
            const o = hw * ((2 * c) / nx - 1)
            const vx = px - dz * o, vz = pz + dx * o // right of travel = (-dz, dx)
            const h = drape ? drape.at(vx, vz, y) : { y, under: 0 }
            under.push(h.under)
            const e = edgeDistance(vx, vz, -1, true), kerb = e.d < 2 && kerbHeightOf(e.who)
            dist.push(kerb ? e.d : 9)
            pos.push(vx, kerb ? h.y + mouthRise(e.d, 0, kerb, 0.015) : h.y + (drape ? 0.015 : 0) - (h.under > 0 ? Math.min(0.04, h.under * 0.12) : 0), vz)
            uv.push(vx / mpt, vz / mpt)
          }
          nr++
        }
        row(line[0].x, line[0].z, line[0].dx, line[0].dz, line[0].y, line[0].hw)
        for (let i = 1; i < line.length; i++) {
          const a = line[i - 1], b = line[i]
          const n = drape ? Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 1.5)) : 1
          for (let k = 1; k <= n; k++) {
            const f = k / n, dx = a.dx + (b.dx - a.dx) * f, dz = a.dz + (b.dz - a.dz) * f, L = Math.hypot(dx, dz) || 1
            row(a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f, dx / L, dz / L, a.y + (b.y - a.y) * f, a.hw + (b.hw - a.hw) * f)
          }
        }
        for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nx; c++) {
          const i0 = r * (nx + 1) + c, i2 = i0 + nx + 1
          if (Math.min(under[i0], under[i0 + 1], under[i2], under[i2 + 1]) > 0.3) continue
          // an aisle inside a car park IS the car park's asphalt: a second sheet there only fights it
          const v = (k: number) => lotCover.at(pos[(base + k) * 3], pos[(base + k) * 3 + 2])
          if (v(i0) && v(i0 + 1) && v(i2) && v(i2 + 1)) continue
          idx.push(base + i0, base + i0 + 1, base + i2, base + i0 + 1, base + i2 + 1, base + i2)
        }
      }
      const kept = clipBy(idx, dist, MOUTH_AT, [{ a: pos, n: 3 }, { a: uv, n: 2 }])
      if (!kept.length) return
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      geo.setIndex(kept)
      geo.computeVertexNormals()
      const mesh = new THREE.Mesh(geo, mat)
      mesh.name = 'road:driveways'
      hang(hold, driveGroup, mesh)
      // only a STREET needs no bank against it, nor the slope its kerb has behind it: asked of the drives too, a drive's own flare at the kerb said
      // "covered", and where the lawn stood over the mouth the sky showed in the cut. Along its sides only: never across it.
      const bank = await paced(bankGeometrySteps([geo], besideAt, (px, pz) => edgeDistance(px, pz).d < -0.2 || lotCover.at(px, pz)), () => budget.tick()) // the field runs 0.4 m past a drive's own edge
      if (bank) hang(hold, driveGroup, bankMesh(bank))
    }
    /** how high road `who`'s kerb stands, 0 without one */
    const kerbHeightOf = (who: number): number => {
      if (T.STREET_KERBS < 0.5 || who < 0) return 0
      if (who === 0) return urbanSpine ? 0.15 : isKerbed(manifest.spine.segments[0]?.tags?.highway) ? T.KERB_H : 0
      const b = branchAts[who - branchWho0]
      return b?.kerbed ? (b.urban ? 0.15 : T.KERB_H) : 0
    }
    /**
     * A house's driveway, in what the house is paved with. Where the street has a kerb the first of it is the
     * town's: a concrete apron from the dropped kerb to the back of the walk, and the house's own surface from there.
     */
    const drawHomes = async (homes: { pts: DrivePt[]; kind: number; tone: number; lift: number }[], budget: Budget, hold?: Hold) => {
      const drape = drapeFor(-2)
      const pos: number[] = [], flag: number[] = [], idx: number[] = [], dist: number[] = []
      for (const h of homes) {
        await budget.tick()
        const first = h.pts[0], last = h.pts[h.pts.length - 1]
        const eA = edgeDistance(first.x, first.z, -1, true), eB = edgeDistance(last.x, last.z, -1, true)
        // from the street inward, whichever way it was drawn
        const pts = eB.d < eA.d ? [...h.pts].reverse().map((p) => ({ ...p, dx: -p.dx, dz: -p.dz })) : h.pts
        const e0 = eB.d < eA.d ? eB : eA
        const full = e0.d < 1.5 ? kerbHeightOf(e0.who) : 0, kerbed = full > 0
        type Row = { x: number; z: number; dx: number; dz: number; y: number; hw: number; s: number }
        const rows: Row[] = [{ ...pts[0], s: 0 }]
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(len / 1.2)), s0 = rows[rows.length - 1].s
          for (let k = 1; k <= n; k++) {
            const f = k / n, dx = a.dx + (b.dx - a.dx) * f, dz = a.dz + (b.dz - a.dz) * f, L = Math.hypot(dx, dz) || 1
            rows.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, dx: dx / L, dz: dz / L, y: a.y + (b.y - a.y) * f, hw: a.hw + (b.hw - a.hw) * f, s: s0 + len * f })
          }
        }
        let apron = -1, deep = 2
        if (kerbed) {
          let edge = 0
          for (const q of rows) {
            if (q.s > 14) break
            const d = edgeDistance(q.x, q.z, -1, true).d
            if (d < 0) edge = q.s
            if (d < 7 && walkCovers.some((f) => f(q.x, q.z))) apron = Math.max(apron, q.s + 0.35)
          }
          apron = Math.min(Math.max(apron, edge + 1.9), rows[rows.length - 1].s - 1)
          deep = Math.max(1, apron - edge)
          // the lawn stops at the wings
          const front = rows.find((q) => q.s >= edge)!, back = rows.find((q) => q.s >= apron) ?? rows[rows.length - 1]
          const beside = (q: Row, o: number): [number, number] => [q.x - q.dz * o, q.z + q.dx * o]
          for (const m of [-1, 1]) cornerCover.pad([beside(front, m * front.hw), beside(front, m * (front.hw + wingAt(MOUTH_AT, deep))), beside(back, m * back.hw)])
        }
        const along = 3 * Math.floor(h.tone * 300)
        const lay = (from: number, to: number, kind: number) => {
          const own: Row[] = []
          for (let i = 0; i < rows.length; i++) {
            const q = rows[i], p = rows[i - 1]
            for (const cut of [from, to]) if (p && p.s < cut && q.s > cut) {
              const f = (cut - p.s) / (q.s - p.s), g = (a: number, b: number) => a + (b - a) * f
              own.push({ x: g(p.x, q.x), z: g(p.z, q.z), dx: q.dx, dz: q.dz, y: g(p.y, q.y), hw: g(p.hw, q.hw), s: cut })
            }
            if (q.s >= from && q.s <= to) own.push(q)
          }
          if (own.length < 2) return
          let wide = 0
          for (const q of own) wide = Math.max(wide, q.hw)
          const mouth = kerbed && from === 0
          const inner = Math.max(2, Math.ceil(wide)), nx = inner + (mouth ? 2 : 0), base = pos.length / 3, under: number[] = [], wings: number[] = []
          for (const q of own) {
            const wing = mouth ? wingAt(edgeDistance(q.x, q.z, -1, true).d, deep) : 0
            wings.push(wing)
            for (let c = 0; c <= nx; c++) {
              const o = !mouth ? q.hw * ((2 * c) / inner - 1) : c === 0 ? -q.hw - wing : c === nx ? q.hw + wing : q.hw * ((2 * (c - 1)) / inner - 1)
              const vx = q.x - q.dz * o, vz = q.z + q.dx * o
              const g = drape ? drape.at(vx, vz, q.y) : { y: q.y, under: 0 }
              const d = kerbed && q.s < 20 ? edgeDistance(vx, vz, -1, true).d : 9
              under.push(kerbed ? 0 : g.under)
              dist.push(d)
              pos.push(vx, kerbed ? g.y + mouthRise(d, Math.abs(o) - q.hw, full, 0.018 - h.lift) : g.y + 0.018 - h.lift - (g.under > 0 ? Math.min(0.04, g.under * 0.12) : 0), vz)
              flag.push(o, along + q.s, kind)
            }
          }
          for (let r = 0; r < own.length - 1; r++) for (let c = 0; c < nx; c++) {
            const i0 = r * (nx + 1) + c, i2 = i0 + nx + 1
            if (mouth && (c === 0 || c === nx - 1) && wings[r] + wings[r + 1] < 1e-3) continue
            if (Math.min(under[i0], under[i0 + 1], under[i2], under[i2 + 1]) > 0.3) continue
            idx.push(base + i0, base + i0 + 1, base + i2, base + i0 + 1, base + i2 + 1, base + i2)
          }
        }
        const end = rows[rows.length - 1].s + 0.01
        if (apron > 0) lay(0, apron, DRIVE.concrete + 0.2)
        lay(Math.max(0, apron), end, h.kind + 0.4 * Math.min(0.99, h.tone))
      }
      const kept = clipBy(idx, dist, MOUTH_AT, [{ a: pos, n: 3 }, { a: flag, n: 3 }])
      if (!kept.length) return
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      geo.setAttribute('aFlag', new THREE.Float32BufferAttribute(flag, 3))
      geo.setIndex(kept)
      geo.computeVertexNormals()
      const mesh = new THREE.Mesh(geo, flagMaterial())
      mesh.name = 'road:homes'
      mesh.receiveShadow = true
      hang(hold, driveGroup, mesh)
      const bank = await paced(bankGeometrySteps([geo], besideAt, (px, pz) => edgeDistance(px, pz, -1, true).d < KERB_BACK_M || lotCover.at(px, pz) || walkCovers.some((f) => f(px, pz)), (g, a, b) => { const f = g.getAttribute('aFlag'); return Math.abs(f.getY(a) - f.getY(b)) < 0.02 }), () => budget.tick())
      if (bank) hang(hold, driveGroup, bankMesh(bank))
    }
    const layDrives = addDriveways
    const makeDriveways = () => { clearDriveways(); addDriveways(manifest.driveways ?? [], manifest.stubs ?? [], made) }
    if (!manifest.vt?.buildings?.length) addHousesTo((manifest.buildings ?? []) as unknown as Footprint[])
    addDrivewaysBatch = addDriveways

    const bulbGroup = new THREE.Group()
    bulbGroup.name = 'culdesacs'
    road.add(bulbGroup)
    const bulbDrawn = new Map<string, THREE.Object3D[]>()
    // A street that arrives later brings its circle with it. They were drawn once, at load, so the end
    // of every court further off was pavement to the car and the grass and bare ground to the eye.
    syncBulbs = () => {
      const want = new Set(bulbStations.map((b) => `${b.who}:${b.s}`))
      for (const [key, objs] of bulbDrawn) {
        if (want.has(key)) continue
        for (const o of objs) { bulbGroup.remove(o); (o as THREE.Mesh).geometry.dispose() }
        bulbDrawn.delete(key)
      }
      for (const b of bulbStations) {
        const key = `${b.who}:${b.s}`
        if (bulbDrawn.has(key)) continue
        const objs: THREE.Object3D[] = []
        bulbDrawn.set(key, objs)
        const geo = new THREE.CircleGeometry(b.half, 36)
        geo.rotateX(-Math.PI / 2)
        const mesh = streetMesh(geo, 'road:culdesac', b.x, b.z)
        const c = curves[b.who]
        mesh.position.set(b.x, c.at(Math.min(c.len, Math.max(0, b.s))).pos.y + 0.02, b.z)
        bulbGroup.add(mesh)
        objs.push(mesh)
        if (T.STREET_KERBS >= 0.5) {
          // AFTER THE DRIVES, like a street's kerb. Poured with the disc at load it was poured before one house
          // had planned its way out, so it stood across the mouth of every drive on a court, turf bank and all:
          // a strip of grass between the drive and the road (Rich, 2026-12-25, Grand Meadow Road).
          gradeUnits.push({ key: `bulb-kerb:${key}`, x: b.x, z: b.z, r: b.half + 4, done: false, run: async (budget) => {
            if (bulbDrawn.get(key) !== objs) return // redrawn or gone since
            const hold = keep.at(`bulb-kerb:${key}`)
            if (!mesh.parent) { bulbGroup.add(mesh); objs.push(mesh) } // it went with the kerb
            hold?.also(() => { bulbGroup.remove(mesh); mesh.geometry.dispose(); objs.length = 0; climbs.clear(`bulb-kerb:${key}`) })
            await settle(b.x, b.z, b.half + 4, budget)
            const pour = new Pour(1e6)
            await kerbRing(pour, b.x, mesh.position.y - 0.02, b.z, b.half, { ...kerbOpts(`bulb${b.who}`, false, b.who), owner: `bulb-kerb:${key}` }, budget)
            if (bulbDrawn.get(key) !== objs) return
            for (const m of pour.meshes('road:kerb', bankMesh, cornerMesh)) { hang(hold, bulbGroup, m); objs.push(m) }
            // A street has a verge fitted to its edge; a circle has the bare terrain, which can stand a foot over the
            // kerb, and the sky showed in the step. A bank from the kerb's back up to it, open where a drive comes in.
            const back = new THREE.RingGeometry(b.half + 0.02, b.half + 0.2, 48)
            back.rotateX(-Math.PI / 2)
            back.translate(b.x, mesh.position.y, b.z)
            const bank = await paced(bankGeometrySteps([back], besideAt, (px, pz) => edgeDistance(px, pz).d < -0.2), () => budget.tick())
            back.dispose()
            if (!bank) return
            if (bulbDrawn.get(key) !== objs) { bank.dispose(); return }
            const m = bankMesh(bank)
            hang(hold, bulbGroup, m)
            objs.push(m)
          } })
        }
      }
    }
    const makeBulbs = () => {
      for (const objs of bulbDrawn.values()) for (const o of objs) { bulbGroup.remove(o); (o as THREE.Mesh).geometry.dispose() }
      bulbDrawn.clear()
      syncBulbs()
    }
    makeBulbs()
    mark('grade: lazy — nothing built at load')
    // a road knob moved: every station's half width, the asphalt, then the strip that hugs it.
    // GRASS_LIFT_M/GRASS_EDGE_M change the strip's own geometry (the turf lip and its face), which is
    // built here, so they belong in this signature too — otherwise the slider writes a value nothing
    // re-reads and nothing moves. The lip is scaled by the grass-height dials (GRASS_HEIGHT,
    // GRASS_MOWN_HEIGHT) via grassLipM(), so those have to rebuild the strip as well.
    const roadSignature = () => `${T.LANE_WIDTH}|${T.SHOULDER_OUT}|${T.SHOULDER_IN}|${T.ROAD_BLEND_M}|${T.ROAD_TAPER_M}|${T.ROAD_ONEWAY_CENTRE}|${T.CULDESAC_RADIUS}|${T.GRASS_LIFT_M}|${T.GRASS_EDGE_M}|${T.GRASS_HEIGHT}|${T.GRASS_MOWN_HEIGHT}`
    let roadSig = roadSignature()
    const plantSignature = () => `${T.TREE_CELL_M}|${T.TREE_MIN_H}|${T.TREE_HEIGHT_SCALE}|${T.TREE_DENSITY}|${T.TREE_PLANT_RADIUS_M}|${T.TREE_PATCH}|${T.TREE_SPARE_M}|${T.MOBILE_TREE_BUDGET}|${T.TREE_ROAD_CLEAR_M}`
    // Detail 0 is a display mode (cards only), not a new shape. Folding it into the signature
    // would regrow the models and rebake a washed atlas just to hide them.
    let shapeDetail = T.TREE_DETAIL > 0 ? T.TREE_DETAIL : 1
    const shapeSignature = () => {
      if (T.TREE_DETAIL > 0) shapeDetail = T.TREE_DETAIL
      return `${T.TREE_LEAF_COUNT}|${T.TREE_LEAF_SIZE}|${T.TREE_CROWN_SPREAD}|${T.TREE_BRANCH_COUNT}|${T.TREE_GNARLINESS}|${T.TREE_TRUNK_RADIUS}|${shapeDetail}|${T.TREE_SPECIES}|${T.TREE_SPECIES_LIMIT}`
    }
    // Knobs that only change which models are seated. Lighting and colour are not in here:
    // invalidating the near set for those threw the models away and left the pale cards.
    const seatSignature = () => `${T.TREE_NEAR_RADIUS}|${T.TREE_SIMPLE}|${T.TREE_LOLLIPOP}|${T.TREE_DETAIL <= 0 ? 0 : 1}`
    let treeSig = plantSignature()
    let treeShapeSig = shapeSignature()
    let seatSig = seatSignature()
    let treeTimer: ReturnType<typeof setTimeout> | undefined
    let roadTimer: ReturnType<typeof setTimeout> | undefined
    // async because the branch strips are budgeted: a knob change on a 427-branch network used to
    // freeze the tab for as long as the first build did
    const rebuildRoad = async () => {
      stGrid.touched()
      for (const arr of stGrid.values()) for (const r of arr) { if (bulbStations.includes(r as St)) continue; r.half = halfOf(r.who, r.s); r.off = r.who === 0 ? pavedOffsetAt(r.s) : r.who >= branchWho0 ? branchAts[r.who - branchWho0].off : 0 }
      placeBulbs()
      makeBulbs()
      makeDriveways()
      laid = []
      laidAfresh = true
      for (const arr of stGrid.values()) for (const r of arr) lay(r)
      // a width change is new GEOMETRY, so the base is rebuilt rather than merely re-hidden
      buildRoads(true)
      for (const st of liveStrips) {
        road.remove(st.mesh)
        st.mesh.geometry.dispose()
      }
      liveStrips.length = 0
      gradeStats.strips = 0
      openTurn++
      for (const u of spineUnits) u.done = false
      for (const u of branchUnits) u.done = false
      for (const r of branchRoad) { for (const o of r.base) if (o) forget(o); for (const o of r.holed) if (o) forget(o); r.base = []; r.holed = [] }
      chunkBuilt.clear()
      for (const q of chunkThings.values()) for (const o of q) { road.remove(o); disposeDeep(o) }
      chunkThings.clear()
      for (let who = 0; who < curves.length; who++) madeBridges.forgetRoad(who)
      for (const u of siblingBridges) u.done = false
      far?.roadChanged()
    }
    group.add(road)
    // everything that stands on the ground near the road stands on the strip
    makeDriveways()
    const groundNear = (x: number, y: number) => gradedHeight(x, -y) ?? heightAt(x, y)
    /** the decks over a point, each at the height its asphalt is drawn at */
    const decksAt = (x: number, z: number): number[] => up.over(x, z).map((o) => { const c = curves[o.who], own = heightOf(c, Math.min(c.len, Math.max(0, o.s))); return rules.blend ? sharedAt(x, z, own) : own })
    alongDeck = (x, z, dx, dz) => up.over(x, z).some((o) => Math.abs(o.dx * dx + o.dz * dz) > 0.85 * Math.hypot(dx, dz))
    /** the earth, whatever runs under it */
    const hillAt = (x: number, z: number) => gradedHeight(x, z, true) ?? heightAt(x, -z)
    /** the road of the tunnel under a point; `edge`: how far past its pavement */
    const tubeAt = (x: number, z: number, edge?: number): { y: number; d: number } | null => {
      if (!tubes.length) return null
      let best: { y: number; d: number } | null = null
      for (const o of dug.over(x, z, edge)) if (!best || o.d < best.d) { const c = curves[o.who]; best = { y: heightOf(c, Math.min(c.len, Math.max(0, o.s))), d: o.d } }
      return best
    }
    /** ... if that is where something at height `from` is, and not on the hill over it */
    const inTube = (x: number, z: number, from: number | undefined) => {
      const t = from !== undefined && Number.isFinite(from) ? tubeAt(x, z) : null
      return t && from! < (t.y + (hillAt(x, z) ?? t.y)) / 2 + 0.6 ? t : null
    }
    groundAtWorld = (x, z, from) => inTube(x, z, from)?.y ?? surfaceUnder(gradedHeight(x, z) ?? heightAt(x, -z), decksAt(x, z), from)
    tunnels = createTunnels(tubes, {
      earth: hillAt,
      tubes: (x, z) => dug.over(x, z).map((o) => { const c = curves[o.who]; return { who: o.who, y: heightOf(c, Math.min(c.len, Math.max(0, o.s))) } }),
      ready: builtFrom,
      paved: (x, z, y, but) => edgeLevelsAt(x, z).some((q) => q.who !== but && q.d < 0.6 && Math.abs(q.y - y) < 3),
    }, T.PHYS_TILE_M / T.PHYS_TILE_CELLS)
    branchBridges.add(tunnels.group)
    // the higher of the two: too low lets the sky in, too high is a lip in the turf
    besideAt = (x, z) => { const g = gradedHeight(x, z), d = drawnGround(x, z); return g === null || d === null ? g ?? d : Math.max(g, d) }
    // the lowest thing there is to stand on. The earth over a tunnel is a lid of its own (decksNear)
    physGroundAtOut = (x, z) => { const t = tubeAt(x, z, FLOOR_EDGE_M + T.PHYS_TILE_M / T.PHYS_TILE_CELLS); return t ? t.y - 0.02 : hillAt(x, z) }
    edgeDistanceWorld = (x, z, y) => inTube(x, z, y)?.d ?? edgeDistance(x, z).d
    // the same field, but blind to driveways: a sidewalk SHOULD cross a drive, so a rule that
    // keeps concrete off the carriageway has to ask about carriageways only
    firstBranch = branchWho0
    roadInfoWorld = (x, z, exclude) => edgeDistance(x, z, exclude, true)
    paintedRoad = (x, z, level) => {
      const e = edgeDistance(x, z), off = (y: number) => (level === undefined ? 0 : Math.abs(y - level))
      if (off(e.y) < SAME_ROAD_M) return e.d <= T.STOPBAR_MAX_FROM_ROAD ? e : null
      const q = edgeLevelsAt(x, z).filter((o) => off(o.y) < SAME_ROAD_M).sort((a, b) => a.d - b.d)[0]
      return q && q.d <= T.STOPBAR_MAX_FROM_ROAD ? q : null
    }
    status('planting…')
    const treeAdj = { ...NEUTRAL_ADJ }
    // 2 m from the tiles where they are resident, the 8 m overview beyond
    const canopyOf = tileSet ? tileSet.canopyAt : pyrSet ? pyrSet.canopyAt : (x: number, y: number) => overviewCanopy(x, y)
    // where the visit starts: the level's point when we have one, else the photo station
    const photo0 = local && focus ? new THREE.Vector3(focus.x, 0, focus.z) : spineAt(photoS).pos
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
    const treeBudget = lite ? 25_000 : coarse ? Math.max(400, Math.round(T.MOBILE_TREE_BUDGET)) : 120_000
    // the reason is what F6 → perf → trees prints for a cell that grew nothing
    const mapped = new StreetTrees(manifest.street ?? [])
    const t = treesFromCanopy(chm.data, chm.layer.size, chm.layer.bbox, chm.layer.res, heightAt, treeBudget, T.TREE_MIN_H, (x, y) => {
      if (withinPavement(x, -y, T.TREE_ROAD_CLEAR_M)) return 'road'
      // the canopy model reads some roofs as crowns; the footprint says where a building is
      if (T.TREE_BUILDING_CLEAR_M >= 0 && footprints.inside(x, y, T.TREE_BUILDING_CLEAR_M)) return 'building'
      // the canopy over a car park is its islands' trees, and those are planted on the islands (parking.ts)
      if (lotCover.at(x, -y)) return 'lot'
      if (inWater(x, -y)) return 'water'
      // nothing grows through a stunt fixture
      if (clearPolys.length && clearedAt(x, y)) return 'fixture'
      if (!adjustments.active) return false
      const a = adjustments.at(x, y, treeAdj)
      // thin (or thicken, up to the canopy cells available) by a stable hash of position
      return a.tree_density < 1 && hash2(x, y) > a.tree_density ? 'adjust' : false
    }, adjustments.active ? (x, y) => adjustments.at(x, y, treeAdj).species : undefined, {
      canopyAt: (x, y) => canopyOf(x, y),
      cellM: opts.plantWhole ? Math.max(T.TREE_CELL_M, 12) : T.TREE_CELL_M,
      radius: opts.plantWhole ? 0 : T.TREE_PLANT_RADIUS_M,
      near: () => (far && !far.broken && farWoods ? { radius: Math.min(T.TREE_PLANT_RADIUS_M, T.TREE_FINE_M), spare: 250 } : null),
      centre: [photo0.x, -photo0.z],
      // The woods you can see from the photo station. pump() fills the rest of the disc.
      // STREAM_LOCAL = 0 measures the whole disc before the first frame, as before.
      seedM: T.STREAM_LOCAL > 0 ? 280 : 0,
      mapped: {
        at: (i, j, cellM, canopy) => mapped.at(i, j, cellM, canopy),
        near: (x, y) => mapped.near(x, y),
        // the survey outranks the canopy rules, but not asphalt that is really there, a driveway's either
        refuse: (x, y) => (edgeDistance(x, -y).d < 0.3 ? 'road' : footprints.inside(x, y, 0) ? 'building' : clearPolys.length && clearedAt(x, y) ? 'fixture' : inWater(x, -y) ? 'water' : false),
      },
    })
    invalidateTrees = (x0, z0, x1, z1) => { t.invalidateRegion(x0, z0, x1, z1); far?.reopened(Math.min(x0, x1), -Math.max(z0, z1), Math.max(x0, x1), -Math.min(z0, z1)); replantDue = true }
    mapTrees = (list) => {
      const had = mapped.points.length, b = mapped.add(list)
      if (farWoods) far?.addMapped(mapped.points.slice(had), b)
      if (b) { t.invalidateRegion(b[0], -b[3], b[2], -b[1]); replantDue = true }
    }
    // a coarse grid of the trees for collision queries: cell 16 m, trunk radius from height
    const tgCell = 16
    const treeGrid = new Map<string, [number, number, number][]>()
    /**
     * Would the road-clip shader have hidden this trunk?
     *
     * `RoadCover` draws the rendered asphalt into a mask and every tree material discards the
     * fragments it covers, so a tree the planter left in the lane is invisible. The collision grid
     * did not ask, so the cars hit a trunk nobody could see — Rich, 2026-10-03, crofton-jam: held at
     * 0 km/h under full throttle on Johns Hopkins Road, the blocked body a tree capsule 2.5 m away
     * with no tree on screen. `edgeDistance` is the pavement field the mask is a photograph of; a
     * negative distance is pavement, and pavement means no collider.
     *
     * Applied to the handful a query returns, not to every record when the grid is built: the grid
     * can hold six figures, and a station walk per tree would make the replant hitch.
     */
    const trunkClipped = (x: number, z: number) => edgeDistanceWorld(x, z) < 0.5
    const indexTreeGrid = () => {
      treeGrid.clear()
      for (const r of t.records) {
        // THE COLLIDERS GO FIRST. A record inside a fixture is not indexed, so the car cannot hit
        // a trunk that is standing inside a loop even before the trees are replanted.
        if (!Number.isFinite(r.x) || r.spare) continue
        if (clearPolys.length && clearedAt(r.x, -r.z)) continue
        const k = `${Math.floor(r.x / tgCell)},${Math.floor(r.z / tgCell)}`
        const arr = treeGrid.get(k)
        const rec: [number, number, number] = [r.x, r.z, Math.max(0.25, r.h * 0.025)]
        if (arr) arr.push(rec)
        else treeGrid.set(k, [rec])
      }
    }
    indexTreeGrid()
    reindexTrees = indexTreeGrid
    treesNearWorld = (x, z, rad) => {
      const out: [number, number, number][] = []
      const cx = Math.floor(x / tgCell), cz = Math.floor(z / tgCell)
      const n = Math.ceil(rad / tgCell)
      for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
        const arr = treeGrid.get(`${cx + a},${cz + b}`)
        if (arr) for (const r of arr) if (Math.hypot(r[0] - x, r[1] - z) <= rad + r[2] && !trunkClipped(r[0], r[1])) out.push(r)
      }
      return out
    }
    trees = new THREE.Group()
    trees.name = 'trees'
    treeCount = t.count
    group.add(trees)
    // near field: real (procedural) tree models around the eye
    status('growing…')
    const near = await detail('growing: tree variants', () => new NearTrees(t.records, lite, flora, latLonOf(manifest), mapped.points.length || manifest.vt?.cells?.length ? [...mapped.kinds(), ...URBAN.map(([id]) => id)] : [], year).grow())
    nearRef = near
    near.canopy = (x, z) => canopyOf(x, -z)
    treeRecords = t.records
    treePlantingRef = () => ({ ...t.stats(), replants: replantStats.replants, lastMs: replantStats.lastMs, parts: { ...replantStats.parts } })
    trees.add(near.group)
    // grass on the verge: open ground (no canopy), off the pavement, mown near the shoulder
    // the same sampler the trees were planted from: grass rejection and the strip's forest floor
    const canopyAt = canopyOf
    canopyAtRef = canopyAt
    const grassAdj = { ...NEUTRAL_ADJ }
    // kept or rural (zoning.ts): the landuse polygon the point is in, else the nearest road's class
    const zoneAtWorld = (x: number, z: number) => {
      const lu = luIndex.zoneAt(x, -z)
      // carriageways only: the nearest station beside a house is its driveway, which has no class
      const e = edgeDistance(x, z, -1, true)
      // BESIDE A CITY STREET THE STREET DECIDES, as it does for the ground itself (the strip's
      // pavedAt). A downtown block lies in a `commercial` polygon, whose answer is a kept lawn, and
      // blades grew out of the paving from the kerb to the office wall.
      const cityStreet = T.URBAN_STREETS >= 0.5 && e.d < T.BRANCH_VERGE && ((e.who === 0 && urbanSpine) || !!(e.who >= branchWho0 && branchAts[e.who - branchWho0]?.urban))
      if (cityStreet) return luIndex.greenAt(x, -z) ? 'kept' : 'paved'
      // a highway's own ground is mown, its median with it, whatever field the map says it runs through
      const wayClass = e.who === 0 ? segAt(e.s)?.tags?.highway : e.who >= branchWho0 ? branchAts[e.who - branchWho0]?.highway : null
      if (lu !== 'paved' && e.d < 14 && /^(motorway|trunk|primary|secondary)/.test(wayClass ?? '')) return 'kept'
      if (lu) return lu
      if (!Number.isFinite(e.d) || e.d > 60) return null
      // a city street's ground past the kerb is PAVED whatever its class — a lawn only inside a
      // green landuse polygon (streetsection.ts, zoning.GREEN; W1)
      // The ground's own verdict first (beside a city street's paved verge the nearest carriageway
      // can be a cross street that is not urban), then the road's.
      const urbanHere = T.URBAN_STREETS >= 0.5 && (urbanIx.urbanAt(x, -z) || urbanIx.downtownAt(x, -z) || (e.who === 0 && urbanSpine) || (e.who >= branchWho0 && branchAts[e.who - branchWho0]?.urban))
      if (urbanHere) return luIndex.greenAt(x, -z) ? 'kept' : 'paved'
      const hw = e.who === 0 ? segAt(e.s)?.tags?.highway : e.who >= branchWho0 ? branchAts[e.who - branchWho0]?.highway : null
      return zoneOfRoad(hw)
    }
    zoneAtOut = zoneAtWorld
    roadAtOut = (x, z, from) => {
      let e: { d: number; who: number; s: number } = edgeDistance(x, z, -1, true, from !== undefined) // carriageways only: a driveway has no name
      if (from !== undefined) for (const [k, o] of up.over(x, z).entries()) { const y = decksAt(x, z)[k]; if (y <= from + STEP_UP_M && y > (groundAtWorld(x, z, -Infinity) ?? -Infinity) + 1) e = o }
      if (!Number.isFinite(e.d) || e.d > 40) return null
      if (e.who === 0) {
        const seg = segAt(e.s)
        return { name: seg?.tags?.name ?? null, ref: (seg?.tags as { ref?: string } | undefined)?.ref ?? null, highway: seg?.tags?.highway ?? null, d: e.d }
      }
      // branchAts, not manifest.branches: the viewer skips branches under a metre, so the two
      // lists are not index-aligned and `who` counts the ones that were actually built
      const b = branchAts[e.who - branchWho0]
      if (b) return { name: b.name === 'branch' ? null : b.name, ref: null, highway: b.highway, d: e.d }
      return null
    }
    const grass = new Grass((x, z) => gradedHeight(x, z) ?? drawnGround(x, z) ?? NaN, lookNow(), lite, fog)
    // NOT a child of `trees`: the trees checkbox would turn off all ground cover with them. Its own group,
    // its own layer toggle.
    group.add(grass.mesh)
    leaveOutOfWater([grass.mesh])
    grassRef = grass
    /** What may grow at a spot (flora/undergrowth.ts FloorMap): how much of it is grass, and how tall. */
    // how the land is kept there, by its use and the road beside it
    const keptBy = (x: number, z: number) => {
      const e = edgeDistance(x, z, -1, true)
      return placeOf({ use: luIndex.useAt(x, -z), road: e.who === 0 ? segAt(e.s)?.tags?.highway : e.who >= branchWho0 ? branchAts[e.who - branchWho0]?.highway : null, d: e.d })
    }
    const keptAt = (x: number, z: number, base: number) => upField.at(x, z, base)
    growthAt = (x, z) => {
      const kept = keptBy(x, z)
      if ((clearPolys.length && clearedAt(x, -z)) || inWater(x, z)) return [0, 0, kept]
      const zone = zoneAtWorld(x, z)
      if (zone === 'paved') return [0, 0, kept]
      // the editor's local corrections: a crop is its own mesh
      const a = adjustments.active ? adjustments.at(x, -z, grassAdj) : null
      const share = a ? (a.cover === 'crop' ? 0 : Math.min(1, a.grass_density)) : 1, high = a && a.cover !== 'crop' ? a.grass_height : 1
      return [share, zone === 'kept' ? 0 : Math.min(1, (zone === 'rural' ? 1 : 0.75) * high), kept]
    }

    const under = new Undergrowth({
      ground: groundNear,
      canopy: canopyAt,
      road: (x, z) => { if ((clearPolys.length && clearedAt(x, -z)) || footprints.inside(x, -z, 0.7) || inWater(x, z)) return -1; const d = grassRoadDistance(x, z); return Number.isFinite(d) ? d : 1e4 },
      zone: zoneAtWorld,
      cover: (x, y) => flora?.at(x, y)?.ground ?? null,
      beds: (x0, z0, x1, z1) => beds.within(x0, z0, x1, z1),
      strays: (x0, z0, x1, z1) => (upkeepNow.joints <= 0 || T.UPKEEP_WEEDS <= 0 ? [] : strays.within(x0, z0, x1, z1,
        (x, z) => localAmount(upkeepNow.joints, keptAt(x, z, keptBy(x, z)), upkeepNow.spread),
        (x, z) => edgeDistance(x, z).d > 0.12 && !(clearPolys.length && clearedAt(x, -z)) && !footprints.inside(x, -z, 0.02) && !channels.at(x, z, 0.4), T.UPKEEP_WEEDS)),
    }, lite)
    underAgain = (x0, z0, x1, z1) => under.invalidateWithin(x0, z0, x1, z1)
    strayAgain = (box) => { if (box && upkeepNow.joints > 0) under.invalidateWithin(...box) }
    const litter = new Litter({
      amount: (x, z) => localAmount(upkeepNow.litter, keptAt(x, z, keptBy(x, z)), upkeepNow.spread),
      keeps: (x, z) => {
        const d = edgeDistance(x, z).d
        // the wheels blow it out of the lanes and the kerb stops it
        if (d < -0.75 || footprints.inside(x, -z, 0.05) || channels.at(x, z, 0.4) || (clearPolys.length && clearedAt(x, -z))) return 0
        if (d < 1.1) return 1
        const lot = lotCover.at(x, z), paved = lot || grassBlockedOut(x, z)
        if (!paved) return d < 4 ? 0.2 : 0.04
        // and a wall stops it as well as a kerb does, and so does the edge of an island among the cars
        if (footprints.inside(x, -z, 1.3)) return 0.95
        const open = (a: number, b: number) => !lotCover.at(x + a, z + b) && !grassBlockedOut(x + a, z + b)
        return open(0.8, 0) || open(-0.8, 0) || open(0, 0.8) || open(0, -0.8) ? 0.95 : 0.36
      },
      height: (x, z) => {
        const e = edgeDistance(x, z)
        if (e.d < 0.05) return e.y
        const g = groundNear(x, -z)
        return grassBlockedOut(x, z) && !lotCover.at(x, z) ? g + (e.d < T.SIDEWALK_KERB_MAX_FROM_ROAD ? T.SIDEWALK_KERB_H : T.SIDEWALK_SLAB) : g
      },
    })
    group.add(litter.group)
    litterRef = litter
    let upkeepWas = upkeepVersion, weedsWere = T.UPKEEP_WEEDS
    upkeepMoved = () => { upkeepWas = upkeepVersion; litter.invalidate(); under.invalidate(); grass.maps.invalidate() }
    const sward = (l: ReturnType<typeof lookNow>) => swardMean(forestFloorMap.uniforms.uSward.value, l.grass)
    forestFloorMap.uniforms.uPhotoTint.value.copy(lookNow().ground)
    sward(lookNow())
    under.setDay(lookNow(), currentDay, near.shift)
    setBloom(...bloomOn(currentDay, near.shift.spring))
    group.add(under.group)
    underRef = under
    plantsRef = () => ({ near, under, cards: impRef, uniforms: plantUniforms })

    // --- crop fields ---------------------------------------------------------------------------
    // Two sources, as main's 009 sets out: OSM farmland rings from the bake, and the editor's
    // authored `cover: 'crop'` areas, which win where they overlap because a person looked.
    const fields: CropField[] = []
    const asCrop = (v: string | null): CropType | null => (v && (CROP_TYPES as string[]).includes(v) ? (v as CropType) : null)
    // a field's rows are never random and almost never due north; the road is the one direction we
    // know, so the default heading is the bearing of the spine nearest the field (editor-knobs, 900)
    const headingNear = (cx: number, cy: number): number => {
      let best = Infinity, bestS = 0
      for (let s = 0; s <= curveLen; s += 25) {
        const p = spineAt(s)
        const d = (p.pos.x - cx) ** 2 + (-p.pos.z - cy) ** 2
        if (d < best) { best = d; bestS = s }
      }
      const dir = spineAt(bestS).dir
      return (Math.atan2(dir.x, -dir.z) * 180) / Math.PI
    }
    const centroidOf = (ring: [number, number][]): [number, number] => {
      let x = 0, y = 0
      for (const [px, py] of ring) { x += px; y += py }
      return [x / ring.length, y / ring.length]
    }
    /**
     * The crop fields OSM farmland implies. Used both for the resident rings at build and, per cell,
     * for the farmland that streams in on a tiled world (`addLanduseCell`).
     */
    const fieldsFromLanduse = (list: NonNullable<Manifest['landuse']>): CropField[] => {
      const out: CropField[] = []
      if (!(T.CROP_AUTO_FARMLAND > 0)) return out
      for (const lu of list ?? []) {
        if (lu.class !== 'farmland') continue
        const ring = lu.ring as [number, number][]
        if (ring.length < 3) continue
        const [cx, cy] = centroidOf(ring)
        // nothing in the bake says which crop; corn is the mid-Atlantic default and the editor
        // overrides it per polygon. Alternating by ring keeps a run of fields from being uniform.
        const crop: CropType = hash2(cx, cy) < 0.5 ? 'corn' : 'soy'
        out.push({ polygon: ring, crop, headingDeg: headingNear(cx, cy), spacing: 0 })
      }
      return out
    }
    if (T.CROP_AUTO_FARMLAND > 0) {
      for (const f of fieldsFromLanduse(manifest.landuse ?? [])) fields.push(f)
    }
    for (const ar of adjustments.list) {
      const a = ar.adjust ?? {}
      if (a.cover !== 'crop') continue
      const ring = ar.polygon as [number, number][]
      const [cx, cy] = centroidOf(ring)
      fields.push({
        polygon: ring,
        crop: asCrop(a.crop ?? null) ?? 'corn',
        headingDeg: a.row_heading_deg ?? headingNear(cx, cy),
        spacing: a.row_spacing_m ?? 0,
      })
    }
    {
      const tCrops = performance.now()
      // Crops were the single largest build cost (crofton: 43 farmland rings, 35 k rows, 6.5 s) and
      // the whole county was generated in one call. Build the fields around the visit and queue the
      // rest as grade units, like the strips and the buildings: what the car can see now, the rest
      // as it drives. `buildCrops` already splits each field into 400 m meshes, so a unit is just
      // the fields whose centre falls in that kilometre.
      const near: CropField[] = []
      const far = new Map<string, CropField[]>()
      const CELL = 1000
      for (const f of fields) {
        const [cx, cy] = centroidOf(f.polygon)
        if (!local || !focus) { near.push(f); continue }
        const dx = cx - focus.x
        const dz = -cy - focus.z
        if (dx * dx + dz * dz <= HOME_M * HOME_M) near.push(f)
        else {
          const k = `${Math.floor(cx / CELL)},${Math.floor(cy / CELL)}`
          const arr = far.get(k)
          if (arr) arr.push(f)
          else far.set(k, [f])
        }
      }
      // One group with FLAT children: tickCrops, setCropLight and the 650 m cull all walk
      // `group.children` and would miss a nested group. Made even with no resident farmland: a
      // tiled world streams its fields in per cell, below.
      crops = buildCrops([], currentSeason, groundAtWorld, edgeDistanceWorld)
      group.add(crops.group)
      const addCropGroup = async (fs: CropField[], budget: Budget, hold?: Hold) => {
        if (!fs.length || !crops) return
        const c = await paced(buildCropsSteps(fs, currentSeason, groundAtWorld, edgeDistanceWorld), () => budget.tick())
        c.setSeason(currentSeason) // it may have turned meanwhile
        for (const ch of [...c.group.children]) hang(hold, crops.group, ch)
        const count = (by: number) => { for (const [k, v] of Object.entries(c.counts)) crops!.counts[k] = (crops!.counts[k] ?? 0) + by * v }
        count(1)
        hold?.also(() => count(-1))
      }
      await addCropGroup(near, new Budget(T.STREAM_BUDGET_MS))
      for (const [k, fs] of far) {
        const [cx, cy] = k.split(',').map(Number)
        gradeUnits.push({ key: `crops:${k}`, x: cx * CELL + CELL / 2, z: -(cy * CELL + CELL / 2), r: CELL * 0.75, done: false, run: (budget) => addCropGroup(fs, budget, keep.at(`crops:${k}`)) })
      }
      // Farmland that arrives with a vector tile becomes its own crop unit, so a streamed cell's
      // rows are built on the pump's budget rather than inside the unit that fetched the tile.
      addLanduseCell = (list, key) => {
        const fs = fieldsFromLanduse(list)
        if (!fs.length) return
        const [cx, cy] = key.split(',').map(Number)
        gradeUnits.push({ key: `crops:${key}`, x: cx * CELL + CELL / 2, z: -(cy * CELL + CELL / 2), r: CELL * 0.75, done: false, run: (budget) => addCropGroup(fs, budget, keep.at(`crops:${key}`)) })
      }
      bootDetail.push({ phase: 'growing: crops', ms: Math.round(performance.now() - tCrops) })
    }

    // --- weather -------------------------------------------------------------------------------
    const tWeather = performance.now()
    precip = new Precipitation(lite ? 18_000 : 60_000, fog)
    group.add(precip.mesh)
    precip.follow(terrainWeather)
    for (const st of liveStrips) precip.follow(st.weatherUniforms) // later ones follow as they are built
    precip.follow(grass.weatherUniforms)
    bootDetail.push({ phase: 'growing: weather', ms: Math.round(performance.now() - tWeather) })
    // what grows on this verge, read off the bake; GRASS_TYPE overrides it from the F6 panel
    const bakedGrassType = cover.grass
    grass.setType(bakedGrassType, GROUND_COVER[cover.open].blades)
    let imp: PlantImpostors | null = null
    let reseat = () => {}
    /**
     * The budget is spent around the eye, so driving out of it has to replant. The lattice is
     * world-aligned and every jitter is a hash of the cell, so the trees that were already there
     * stay exactly where they were; what changes is which cells are in the set. Everything that
     * indexes the records — the near set's grid, the collision grid, the impostor slots — is
     * rebuilt from the same array, which is mutated in place.
     */
    const replantStats = { replants: 0, lastMs: 0, count: 0, centre: [0, 0] as [number, number], parts: { plant: 0, grid: 0, reindex: 0, reseat: 0, near: 0, far: 0 } }
    const replantTrees = (eye: THREE.Vector3, fwd?: THREE.Vector3, pitch = 0) => {
      const t0 = performance.now()
      const parts = replantStats.parts
      treeCount = t.plant(eye.x, -eye.z)
      const t1 = performance.now()
      /*
       * THE TREES THAT LEFT, NOT THE WHOLE INDEX. A plant that moved the centre frees the records
       * outside the new ring and queues the crescent; the trees that stay keep their slots. The
       * collision grid and the near set's grid used to be rebuilt from every record here — 3.0
       * and 3.3 ms over the Beltway's tens of thousands, on one frame every 350 m — when all
       * that changed is the freed slots, and the pump adds the new ones as it measures them.
       */
      const note = t.patch()
      if (note.rebuilt || note.removed.length * 2 !== note.removedAt.length) {
        indexTreeGrid()
        near.reindex()
      } else {
        for (let k = 0; k < note.removed.length; k++) {
          const x = note.removedAt[k * 2], z = note.removedAt[k * 2 + 1]
          const key = `${Math.floor(x / tgCell)},${Math.floor(z / tgCell)}`
          const arr = treeGrid.get(key)
          if (arr) {
            for (let a = arr.length - 1; a >= 0; a--) if (arr[a][0] === x && arr[a][1] === z) { arr[a] = arr[arr.length - 1]; arr.pop() }
            if (!arr.length) treeGrid.delete(key)
          }
          near.forget(note.removed[k], x, z)
        }
      }
      const t2 = performance.now()
      const t3 = t2
      reseat()
      const t4 = performance.now()
      near.update(eye, true, fwd, pitch)
      const t5 = performance.now()
      // the coarse lollipops are only in the scene when there is no renderer (no impostors);
      // writing 120k instance matrices for a mesh nobody draws is the replant's whole cost
      if (t.crowns.parent && t.crowns.visible) t.refresh(near.near)
      const t6 = performance.now()
      parts.plant = t1 - t0
      parts.grid = t2 - t1
      parts.reindex = t3 - t2
      parts.reseat = t4 - t3
      parts.near = t5 - t4
      parts.far = t6 - t5
      replantStats.replants++
      replantStats.lastMs = Math.round(performance.now() - t0)
      replantStats.count = treeCount
      replantStats.centre = [+eye.x.toFixed(0), +(-eye.z).toFixed(0)]
    }
    const lastEye = new THREE.Vector3()
    forgetCanopy = () => t.forget()
    cullTrees = (box) => {
      if (T.TREE_BUILDING_CLEAR_M < 0) return
      const pad = T.TREE_BUILDING_CLEAR_M
      const n = t.cull(box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad, (x, y) => footprints.inside(x, y, mapped.near(x, y, 0.01) ? 0 : pad))
      // the slots go out with the next plant's patch, which drops them from the grids too
      if (n) replantDue = true
    }
    cullLots = (box) => { if (t.cull(...box, (x, y) => channels.at(x, -y, BANK_M) || (lotCover.at(x, -y) && !mapped.near(x, y, 0.01)))) replantDue = true }
    canopyArrived = (box) => t.recheck(box[0], box[1], box[2], box[3])
    treeDecided = (x, z) => t.decided(x, -z)
    treeDiagnoseRef = (x, y, r) => t.diagnose(x, y, r)
    replantAt = replantTrees
    replantNow = () => replantTrees(lastEye)
    const replantIfMoved = (eye: THREE.Vector3, fwd?: THREE.Vector3, pitch = 0) => {
      lastEye.copy(eye)
      if (replantDue) {
        replantDue = false
        replantTrees(eye, fwd, pitch)
      } else if (T.TREE_REPLANT_M > 0 && T.TREE_PLANT_RADIUS_M > 0) {
        const c = t.stats().centre
        if (Math.hypot(eye.x - c[0], -eye.z - c[1]) >= (farWoods ? Math.min(120, T.TREE_REPLANT_M) : T.TREE_REPLANT_M)) replantTrees(eye, fwd, pitch)
      }
      // The crescent fills a few ms a frame, and the first look walks it from the far side in.
      // A tree that lands inside the model radius or the shadow box has to be seated this frame.
      // Waiting for the 15 m gate is what left the road in cards until the car rolled forward.
      const p0 = performance.now()
      const pumped = t.pump(scaledMs(T.TREE_PLANT_BUDGET_MS))
      nearPerf.treesPump = performance.now() - p0
      nearPerf.treesPatch = 0
      if (!pumped) return
      const note = t.patch()
      const touch = (Math.max(T.TREE_NEAR_RADIUS, T.SHADOW_REACH) + 40) ** 2
      let close = false
      for (const i of note.changed) {
        near.remember(i)
        const r = t.records[i]
        if (!r || !Number.isFinite(r.x) || r.spare) continue
        const dx = r.x - eye.x, dz = r.z - eye.z
        if (dx * dx + dz * dz <= touch) close = true
        if (clearPolys.length && clearedAt(r.x, -r.z)) continue
        const k = `${Math.floor(r.x / tgCell)},${Math.floor(r.z / tgCell)}`
        const arr = treeGrid.get(k)
        const rec: [number, number, number] = [r.x, r.z, Math.max(0.25, r.h * 0.025)]
        if (arr) arr.push(rec)
        else treeGrid.set(k, [rec])
      }
      if (close) near.invalidate()
      reseat()
      nearPerf.treesPatch = performance.now() - p0 - nearPerf.treesPump
    }
    if (renderer) {
      // far field: the SAME models as impostors, one quad a tree, re-assigned as the eye moves
      status('baking impostors…')
      near.setDay(currentDay)
      imp = new PlantImpostors(renderer, near.sources(), treeBudget, lite ? 128 : 256)
      impRef = imp
      trees.add(imp.mesh)
      if (T.FAR_WORLD > 0 && !opts.plantWhole && T.STREAM_LOCAL > 0 && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
        const P = pyrSet ? L.pyramid : undefined, tiles = (P?.list ?? []).filter((e) => e.z === P!.zmax && !e.empty && e.dem)
        const sheet = (f: Field) => ({ data: f.data, size: f.layer.size, res: f.layer.res, bbox: f.layer.bbox, geo: f.layer.geo ?? null })
        const { k, z0 } = relief(), tb = flora?.table() ?? null
        try {
          far = new FarWorld({ kind: 'start', land: { anchor: anchor ? [anchor.lon, anchor.lat, anchor.h] : null, dem: sheet(dem), chm: chm ? sheet(chm) : null, tiles: tiles.map(({ z, x, y }) => ({ z, x, y })) }, base: P ? new URL(`${DATA_BASE}${base}${P.dir}`, location.href).href : '', codes: tiles.map((e) => e.dem!), chmScale: 0.25, relief: [k, z0], chooser: plainChooser(near), flora: tb })
        } catch (err) { console.warn('no far world', err) }
        // a site of flat tiles has its fine canopy where the worker does not look, and a site with adjustment areas its own; both keep the planter's ring
        farWoods = !!far && !tileSet && !adjustments.active && !!chm
        if (far) {
          group.add(far.group)
          if (farWoods) {
            far.plant(imp, lite ? 0.5 : 1)
            far.addMapped(mapped.points, null)
            farGround(manifest.parking, manifest.water)
          }
          let n = 0
          const planter: NearPlanter = { centre: [0, 0], radius: 0, undecided: t.undecided }
          farUpdate = (eye, cone) => {
            if (farWoods && n++ % 30 === 0) far!.setRule({ cellM: Math.max(1, T.TREE_CELL_M || 6), minH: Math.max(0.2, T.TREE_MIN_H), density: T.TREE_DENSITY, heightScale: T.TREE_HEIGHT_SCALE }, plainChooser(near), [T.TREE_ROAD_CLEAR_M, T.TREE_BUILDING_CLEAR_M], seaRule())
            if (laid.length && farWoods) { far!.addRoads(laid, laidAfresh); laid = []; laidAfresh = false }
            const s = t.stats()
            planter.centre = s.centre
            planter.radius = s.radius
            far!.woodsGroup.visible = trees!.userData.layerOn !== false && T.TREE_LOLLIPOP < 0.5
            far!.housesGroup.visible = built.group.visible
            far!.roadsGroup.visible = road.userData.layerOn !== false
            far!.update(eye, cone, farWoods ? planter : null)
          }
        }
      }
      near.onHandOver = (i, stamp, cast) => imp!.handOver(i, stamp, cast)
      // every tree gets its impostor slot ONCE (slot = tree index); the near set only toggles
      const sizes = new Float32Array(treeBudget)
      /** slots whose card is parked: a spare tree past the draw radius */
      const shown = new Set<number>()
      const writeSlot = (i: number, ranged: boolean) => {
        const r = t.records[i]
        if (!r || !Number.isFinite(r.x)) return
        const v = near.variantFor(r, i)
        const pose = near.poseOf(r, v)
        sizes[i] = imp!.scaleFor(v, r.h)
        if (ranged) imp!.place(i, r.x, r.y, r.z, r.h, v, pose.yaw, pose.wide, near.standOf(r))
        else imp!.set(i, r.x, r.y, r.z, r.h, v, pose.yaw, pose.wide, near.standOf(r))
      }
      const hideSlot = (i: number) => {
        imp!.setVisible(i, false, sizes[i] || 1)
        shown.add(i)
      }
      // the patch note is about the last change only, and trees were planted all through the baking:
      // the first seating writes every card, or the first few hundred trees never get one
      let seated = false
      const seatImpostors = () => {
        const note = t.patch()
        const usePatch = seated && T.TREE_PATCH > 0.5 && !note.rebuilt
        seated = true
        if (!usePatch) {
          // a full seat rewrites every matrix. `commit` tells the upload bookkeeping so a
          // partial upload pending beside it is carried by the full one, not the other way round.
          t.records.forEach((r, i) => {
            if (!Number.isFinite(r.x)) {
              imp!.setVisible(i, false, sizes[i] || 1)
              return
            }
            writeSlot(i, false)
          })
          imp!.commit(t.records.length)
          shown.clear()
          // spare trees were just written at full size; hide them. The pending full upload
          // carries the scale of zero, so they are on the GPU and not drawn.
          for (let i = 0; i < t.records.length; i++) if (t.records[i].spare) hideSlot(i)
          return
        }
        const reveal = (i: number) => {
          // a reused slot can have been hidden with its size cleared. Restoring scale 0 leaves
          // the card invisible; write the tree again before showing it.
          if (!(sizes[i] > 1e-3)) writeSlot(i, true)
          imp!.setVisible(i, true, sizes[i])
          shown.delete(i)
        }
        // spare flags alone: the matrices are already uploaded, only the scale changes. A full
        // commit here would push every card because nothing was "dirty".
        if (note.changed.length === 0 && note.removed.length === 0) {
          for (const i of note.hidden) hideSlot(i)
          for (const i of note.shown) reveal(i)
          return
        }
        const dirty = note.changed.length + note.removed.length
        const ranged = dirty > 0 && dirty <= 600
        if (ranged) {
          for (const i of note.removed) {
            imp!.setVisible(i, false, sizes[i] || 1)
            sizes[i] = 0
            shown.delete(i)
          }
          for (const i of note.changed) {
            writeSlot(i, true)
            shown.delete(i)
            if (t.records[i]?.spare) hideSlot(i)
          }
          for (const i of note.hidden) hideSlot(i)
          for (const i of note.shown) reveal(i)
          imp!.mesh.count = t.records.length
          return
        }
        // enough slots moved that one upload of the buffer is cheaper than hundreds of ranges.
        // Hide freed slots first, then write the new trees, so a slot that was emptied and
        // reused in the same replant is not zeroed after its new matrix was written.
        const changedSet = new Set(note.changed)
        for (const i of note.removed) {
          if (changedSet.has(i)) continue
          imp!.setVisible(i, false, sizes[i] || 1)
          sizes[i] = 0
          shown.delete(i)
        }
        for (const i of note.changed) writeSlot(i, false)
        imp!.commit(t.records.length)
        for (const i of note.changed) if (t.records[i]?.spare) hideSlot(i)
        for (const i of note.hidden) hideSlot(i)
        for (const i of note.shown) reveal(i)
      }
      seatImpostors()
      reseat = seatImpostors
      /*
       * THE LOLLIPOPS ARE IN THE SCENE TOO, hidden, for `TREE_LOLLIPOP`: the editor's crowns and
       * trunks, shown instead of the cards and the models when the knob is on. Their matrices are
       * written only while they are shown — `refresh` walks every tree, and writing 16k matrices
       * for a mesh nobody draws was once the whole cost of a replant.
       */
      t.crowns.visible = false
      t.trunks.visible = false
      trees.add(t.crowns, t.trunks)
      let lollyWas = false
      const lollipops = () => {
        const lolly = T.TREE_LOLLIPOP >= 0.5
        if (lolly === lollyWas) return
        lollyWas = lolly
        t.crowns.visible = lolly
        t.trunks.visible = lolly
        imp!.mesh.visible = !lolly
        if (lolly) t.refresh(new Set())
      }
      // Which pixels a card owns is the shader's business (flora/impostor.ts): nothing to hide here.
      treeCardsRef = () => ({ nearSet: near.near.size, cards: t.records.length - shown.size, inBand: 0, doubled: 0, band: 0, replants: replantStats.replants, uploads: imp!.uploadState(), near: near.stats() })
      updateNear = (eye: THREE.Vector3, time: number, fwd?: THREE.Vector3, pitch = 0) => {
        const n0 = performance.now()
        replantIfMoved(eye, fwd, pitch)
        lollipops()
        const na = performance.now()
        const reseated = near.update(eye, false, fwd, pitch)
        const nb = performance.now()
        void reseated
        // with the far woods beyond, no tree here shrinks at a rim: the tile it stands on is handed over whole
        imp!.setReach(farWoods && !far?.broken ? 1e6 : T.TREE_PLANT_RADIUS_M, T.SHADOW_CARDS >= 0.5 ? T.SHADOW_REACH : 0)
        imp!.follow(eye)
        const nc = performance.now()
        const n1 = performance.now()
        nearPerf.treesPlant = na - n0
        nearPerf.treesNear = nb - na
        nearPerf.treesFar = nc - nb
        nearPerf.treesShadow = n1 - nc
        under.density = T.UNDERGROWTH
        under.group.visible = T.UNDERGROWTH > 0
        if (upkeepWas !== upkeepVersion || T.UPKEEP_WEEDS !== weedsWere || T.UPKEEP_LITTER !== litter.density) { weedsWere = T.UPKEEP_WEEDS; litter.density = T.UPKEEP_LITTER; upkeepMoved() }
        if (T.UNDERGROWTH > 0) under.update(eye, scaledMs(T.UNDERGROWTH_MS))
        forestFloorMap.update(eye, canopyAt, growthAt, keptAt)
        litter.update(eye, upkeepNow.litter > 0)
        if (forestFloorMap.version !== floorSeen) { floorSeen = forestFloorMap.version; grass.maps.invalidate() }
        grass.update(eye, renderer)
        grass.tick(time)
        const n2 = performance.now()
        if (crops) tickCrops(crops.group, time)
        precip?.tick(eye, time)
        const n3 = performance.now()
        nearPerf.trees = n1 - n0
        nearPerf.grass = n2 - n1
        nearPerf.other = n3 - n2
      }
    } else {
      // no renderer (tests): lollipops for everything
      trees.add(t.crowns, t.trunks)
      updateNear = (eye: THREE.Vector3, time: number, fwd?: THREE.Vector3, pitch = 0) => {
        replantIfMoved(eye, fwd, pitch)
        if (near.update(eye, false, fwd, pitch)) t.refresh(near.near)
        grass.update(eye, null)
        grass.tick(time)
        if (crops) tickCrops(crops.group, time)
        precip?.tick(eye, time)
      }
    }
    applySurfaces = (doc) => {
      surfacesDoc = doc
      roadSets = resolveSurfaceSets(surfaceSets!, doc)
      applyTerrainFallback(roadSets)
      void rebuildRoad()
    }
    retune = () => {
      // Lighting, impostor grade and the shadow toggles are uniforms. Reseating here is what
      // rebuilt the grass and dropped the models back to pale cards on every visuals slider.
      const seat = seatSignature()
      if (seat !== seatSig) {
        seatSig = seat
        near.invalidate()
      }
      // F6 → trees. Planting knobs replant where the eye is; shape and palette knobs have to
      // regrow the species (~100 ms) and re-bake the impostor atlas off them, so both
      // are debounced the way the road's cross-section knobs are.
      const plantSig = plantSignature()
      const shapeSig = shapeSignature()
      if (plantSig !== treeSig || shapeSig !== treeShapeSig) {
        const replantWanted = plantSig !== treeSig
        const regrowWanted = shapeSig !== treeShapeSig
        treeSig = plantSig
        treeShapeSig = shapeSig
        clearTimeout(treeTimer)
        treeTimer = setTimeout(() => {
          void (async () => {
            if (regrowWanted) {
              await near.regrow()
              // Season BEFORE the bake: `regrow` rebuilds the variants with the full green leaf set
              // and the season's tint lives on the materials. Baking first left the atlas a summer
              // tree while the near models beside it wore autumn, and the cards never caught up
              // because only a later season change rebakes (Rich, 2026-10-05).
              near.setDay(currentDay)
              imp?.rebake(near.sources())
            }
            if (replantWanted || regrowWanted) replantTrees(lastEye)
          })()
        }, 250)
      }
      const wantType = T.GRASS_TYPE < 0 ? bakedGrassType : GRASS_TYPES[Math.min(GRASS_TYPES.length - 1, Math.max(0, Math.round(T.GRASS_TYPE)))]
      grass.setType(wantType, T.GRASS_TYPE < 0 ? GROUND_COVER[cover.open].blades : 1)
      grass.invalidate()
      if (roadSignature() !== roadSig) {
        roadSig = roadSignature()
        clearTimeout(roadTimer)
        roadTimer = setTimeout(() => {
          void rebuildRoad().then(() => {
            // a wider lane or a new taper is new pavement under standing trees: measure them again
            t.invalidateAll()
            far?.reopened(-Infinity, -Infinity, Infinity, Infinity)
            replantNow()
          })
          grass.invalidate()
        }, 250)
      }
    }
    setDay = (day, force = false) => {
      if (day === currentDay && !force) return
      currentDay = day
      const season = seasonOn(day), turned = season !== currentSeason
      currentSeason = season
      // the SITE's palette for this season, not the reference one: siteLook shifts it by how much
      // drier or greener this place is than the piedmont the four palettes were drawn against
      const lk = lookNow()
      const stale = near.setDay(day)
      under.setDay(lk, day, near.shift)
      setBloom(...bloomOn(day, near.shift.spring))
      forestFloorMap.uniforms.uPhotoTint.value.copy(lk.ground)
      sward(lk)
      grass.setLook(lk)
      if (turned) crops?.setSeason(season)
      for (const st of liveStrips) {
        st.setTint(imagery ? WHITE : bare)
        st.setImageryDesat(STYLE[currentStyle].desaturate)
      }
      for (const m of terrainMats) m.color.copy(m.map ? WHITE : bare)
      if (horizonMat?.map) horizonMat.color.copy(lk.ground)
      if (imp && stale.length) imp.rebake(near.sources(), stale)
    }
  }
  // the photo: a ring on the road and an arrow along the recorded heading
  const photo = spineAt(manifest.spine.photo_s)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(6, 0.5, 8, 48), new THREE.MeshBasicMaterial({ color: 0xffffff }))
  ring.rotation.x = Math.PI / 2
  ring.position.copy(photo.pos).add(new THREE.Vector3(0, 0.8, 0))
  const heading = manifest.photos.find((p) => p.heading_deg != null)?.heading_deg
  if (heading != null) {
    const h = (heading * Math.PI) / 180
    const dir = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h))
    spine.add(new THREE.ArrowHelper(dir, ring.position.clone().add(new THREE.Vector3(0, 2, 0)), 25, 0xffffff, 6, 3))
  }
  group.add(spine)

  // --- structures and crossings ----------------------------------------------------------------
  const structures = new THREE.Group()
  structures.name = 'structures'
  const yaw = (d: THREE.Vector3) => Math.atan2(d.x, d.z)
  const markers = new THREE.Group()
  markers.name = 'markers'
  for (const st of manifest.structures) {
    const mid = spineAt((st.s_start + st.s_end) / 2)
    let mesh: THREE.Mesh
    if (st.kind === 'bridge') continue // world/bridges/
    if (st.kind === 'gantry') {
      // NOT SCENERY. A "gantry" is the lidar's overhead detector finding a planar span under 5 m
      // long, 4.5 m up, and on a suburban road that is a tree limb: crofton-triangle carries four,
      // two of them 22 m apart on the main road. They were drawn as 24 m translucent cyan slabs
      // across the carriageway, which Rich read as "big blue water seams between tiles"
      // (2026-09-26). The record is still worth keeping — a real sign gantry on a motorway is in
      // the same list — so it lives with the analysis markers, visible when they are, and no
      // longer stands in the world as a piece of glass.
      const deck = st.deck_z_min ?? mid.pos.y + (st.clearance_m ?? 6)
      mesh = new THREE.Mesh(new THREE.BoxGeometry(24, 0.3, Math.max(1, st.length_m)), new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.6 }))
      mesh.position.set(mid.pos.x, deck + 0.15, mid.pos.z)
      mesh.rotation.y = yaw(mid.dir)
      mesh.userData = { structure: st }
      markers.add(mesh)
      continue
    } else {
      // the road up there has a bridge of its own
      if ((bridgeRecords ?? []).some((r) => r.road !== 'spine' && Math.hypot(r.at[0] - mid.pos.x, r.at[1] + mid.pos.z) < (r.length ?? 0) / 2 + 12)) continue
      const deck = st.deck_z_min ?? mid.pos.y + (st.clearance_m ?? 6)
      const width = pavedHalfAt((st.s_start + st.s_end) / 2) * 2
      const op = overpassMesh({ pos: mid.pos, dir: mid.dir.clone().setY(0).normalize(), s: 0 }, deck, st.length_m, width, bareAt, undefined, (x, z) => edgeDistanceWorld(x, z) < 0.5)
      op.traverse((o) => { o.userData = { structure: st } })
      structures.add(op)
      continue
    }
    mesh.rotation.y = yaw(mid.dir)
    mesh.userData = { structure: st }
    structures.add(mesh)
  }
  for (const c of manifest.crossings) {
    if (c.relation === 'merge' || c.relation === 'grade') continue
    const at = spineAt(c.s)
    const over = c.relation === 'over'
    const m = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 8), new THREE.MeshBasicMaterial({ color: over ? 0xff4040 : 0x4080ff }))
    m.position.copy(at.pos).add(new THREE.Vector3(0, over ? 9 : -0.5, 0))
    m.userData = { crossing: c }
    markers.add(m)
  }
  // the photo ring and heading arrow are analysis, not scenery: they live with the markers
  markers.add(ring)
  for (const o of [...spine.children]) if (o instanceof THREE.ArrowHelper) { spine.remove(o); markers.add(o) }
  markers.visible = false
  structures.add(branchBridges)
  group.add(structures)
  group.add(markers)

  // placed assets from the editor. The streamed path builds the ones in the first kilometre
  // and queues the rest beside the roads, one cell at a time.
  status('placing…')
  const catalog = await loadCatalog()
  const inDisc = (x: number, y: number) => {
    if (!local || !focus) return true
    const dx = x - focus.x
    const dz = -y - focus.z
    return dx * dx + dz * dz <= HOME_M * HOME_M
  }
  const lineInDisc = (coords: [number, number, number?][] | undefined) =>
    !local || !focus || !coords?.length || branchTouches(coords, focus.x, focus.z, HOME_M)
  const placedItems = await loadPlacements(manifest.slug)
  const placementsGroup = await buildPlacements(
    local ? placedItems.filter((it) => inDisc(it.x, it.y)) : placedItems,
    catalog,
    groundAtWorld,
  )
  group.add(placementsGroup)
  if (local) {
    const CELL = 1000
    const buckets = new Map<string, typeof placedItems>()
    for (const it of placedItems) {
      if (inDisc(it.x, it.y)) continue
      const k = `${Math.floor(it.x / CELL)},${Math.floor(it.y / CELL)}`
      const arr = buckets.get(k)
      if (arr) arr.push(it)
      else buckets.set(k, [it])
    }
    for (const [k, items] of buckets) {
      const [cx, cy] = k.split(',').map(Number)
      gradeUnits.push({
        key: `placements:${k}`,
        x: cx * CELL + CELL / 2,
        z: -(cy * CELL + CELL / 2),
        r: CELL * 0.75,
        done: false,
        run: async () => { placementsGroup.add(await buildPlacements(items, catalog, groundAtWorld)) },
      })
    }
  }
  // the buildings the bake already knew about, as massing under whatever the catalogue places
  status('raising buildings…')
  // per 500 m cell, built around the eye like the strips (a cell after the strips that cross it,
  // by distance order: the strips' units carry a larger radius). `built` keeps the shape the rest
  // of the file and the probes expect; its stats accumulate as cells arrive.
  const buildingsGroup = new THREE.Group()
  buildingsGroup.name = 'buildings'
  // the ones near the player can be walked into (interiors/interiors.ts)
  const interiors = new Interiors({ ground: (x, y) => { const g = groundAtWorld(x, -y), d = rimGround(x, -y); return g === null || d === null ? g ?? d : Math.max(g, d) }, inside: (x, y) => footprints.inside(x, y), street: (x, y) => roads.nearest(x, y), pois: () => manifest.pois ?? [], lamps: (k, l) => lightGrid.setGroup(k, l) })
  group.add(interiors.root)
  const builtParts: { recolour: (walls: [number, number, number][] | null, roofs: [number, number, number][] | null) => void }[] = []
  let palette: { walls: [number, number, number][] | null; roofs: [number, number, number][] | null } | null = null
  const built = {
    group: buildingsGroup,
    stats: { count: 0, gabled: 0, fromLidar: 0, dressed: 0, signs: 0, lamps: [] },
    recolour: (walls: [number, number, number][] | null, roofs: [number, number, number][] | null) => {
      palette = walls || roofs ? { walls, roofs } : null // null palettes: as built, nothing to re-apply to a new cell
      interiors.reset()
      for (const p of builtParts) p.recolour(walls, roofs)
      far?.recolour(walls, roofs)
    },
  }
  // a streamed world's worker reads the roads and houses off the same files itself
  if (!farWoods || manifest.vt?.cells?.length) { laying = false; laid = [] }
  // Cut-face and outcrop rock streams with the cell that owns it. `buildRocks` is pure — it makes a
  // group and reads only the cut/rock arrays it is handed — so a cell can build its own with no
  // global state, and a world with no tiles builds the lot in one call below. The group and the
  // running counts are the same objects the rest of the file already reads (`layers.rocks`,
  // `rockCounts`), so nothing downstream knows the difference.
  const rocksGroup = new THREE.Group()
  rocksGroup.name = 'rocks'
  const rocksParts: RocksResult[] = []
  const rocksBuilt = new Set<string>()
  const buildRocksInto = async (cuts: Manifest['cuts'], rock: Manifest['rock']) => {
    const r = await buildRocks(cuts, rock, catalog, groundAtWorld, edgeDistanceWorld)
    if (r.faces || r.polygons || Object.keys(r.counts).length) {
      rocksGroup.add(r.group)
      rocksParts.push(r)
    }
  }
  const addRocksCell = (key: string, cuts: Manifest['cuts'], rock: Manifest['rock']) => {
    if (rocksBuilt.has(key)) return
    if (!(cuts?.faces?.length) && !(rock?.polygons?.length)) return
    rocksBuilt.add(key)
    void buildRocksInto(cuts, rock)
  }
  const rocks: RocksResult = {
    group: rocksGroup,
    get counts() {
      const out: Record<string, number> = {}
      for (const r of rocksParts) for (const [k, v] of Object.entries(r.counts)) out[k] = (out[k] ?? 0) + v
      return out
    },
    get faces() { return rocksParts.reduce((s, r) => s + r.faces, 0) },
    get polygons() { return rocksParts.reduce((s, r) => s + r.polygons, 0) },
  }
  // Water streams the same way (`add` in water.ts). Held here, before `buildWater`, so a cell's
  // channels can be handed over from `hydrateCell`; the home furniture cells hydrate synchronously
  // during this build (before the builder exists), so their water waits in `pendingWater` and is
  // drained the moment the builder is ready. An untiled world arrives whole in the call below.
  let waterStream: ReturnType<typeof buildWater> | null = null
  const pendingWater: NonNullable<Manifest['water']>[] = []
  // A tiled world streams its roads with its vector tiles. The index starts as the spine and grows
  // as each tile arrives; the running manifest arrays (`siblings`, `driveways`, `stubs`) grow with
  // it, so the once-only readers (the minimap, the editor) still see what is loaded. `addDriveways`
  // lays each tile's ribbons as it comes. Idempotent per cell, because the building pump and the
  // furniture pump both fetch the same tile (`loadVectorTile` caches it).
  const roads = buildRoadIndex(manifest)
  const hydrated = new Set<string>()
  const hydrateCell = async (key: string, files: Record<string, unknown>, budget?: Budget) => {
    if (!manifest.vt?.cells?.length) return
    // (one that was let go of and fetched again has to be lifted again; what was learnt from it is still known)
    if (hydrated.has(key)) { relieveCell(files); return }
    hydrated.add(key)
    await budget?.tick()
    relieveCell(files)
    await budget?.tick()
    const sibs = (files.siblings ?? []) as NonNullable<Manifest['siblings']>
    const dws = (files.driveways ?? []) as NonNullable<Manifest['driveways']>
    const sts = (files.stubs ?? []) as NonNullable<Manifest['stubs']>
    const lots = (files.parking ?? []) as NonNullable<Manifest['parking']>
    lotCover.add(lots)
    farGround(lots, undefined)
    for (const l of lots) if (l.ring?.length) {
      const xs = l.ring.map((p) => p[0]), ys = l.ring.map((p) => p[1]), box: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
      cullLots(box)
      paved(box[0], -box[3], box[2], -box[1])
    }
    // cut faces and outcrops arrive with the cell; `relieveCell` above already lifted them
    addRocksCell(key, files.cuts as Manifest['cuts'], files.rock as Manifest['rock'])
    await budget?.tick()
    // channels too; `_load_tiled` wrote `water` as `{lines, areas}` and `relieveCell` lifted them
    const w = files.water as Manifest['water'] | undefined
    if (w) {
      addBeds(w)
      if (waterStream) waterStream.add(w); else pendingWater.push(w)
      const run = channels.add(w.lines, w.areas)
      farGround(undefined, w)
      if (run) {
        cullLots([run[0], -run[3], run[2], -run[1]])
        paved(...run)
        // the picture of what grows, too, if the water reaches into it
        if (Math.max(run[0] - gradeEye.x, gradeEye.x - run[2], run[1] - gradeEye.z, gradeEye.z - run[3]) < 500) forestFloorMap.again()
      }
    }
    // land use: feed the zoning index now and queue this cell's farmland for the crop builder. Keep
    // `manifest.landuse` a running view of what is loaded, as with buildings, for the editor.
    const lu = files.landuse as NonNullable<Manifest['landuse']> | undefined
    if (lu?.length) {
      luIndex.add(lu)
      ;(manifest.landuse ??= []).push(...lu)
      addLanduseCell?.(lu, key)
    }
    // points of interest: no viewer reader needs them live, but the editor's autogen does, so keep a
    // running view of what is loaded, as with buildings.
    const pois = files.pois as NonNullable<Manifest['pois']> | undefined
    if (pois?.length) (manifest.pois ??= []).push(...pois)
    for (const s of sibs) { (manifest.siblings ??= []).push(s); roads.addLine(s) }
    for (const d of dws) { (manifest.driveways ??= []).push(d); roads.addLine(d.coords) }
    for (const st of sts) { (manifest.stubs ??= []).push(st); roads.addLine(st.coords) }
    await budget?.tick()
    addDrivewaysBatch(dws, sts)
    if ((files.sidewalks as unknown[] | undefined)?.length) walkCovers.push(sidewalkCover({ ...manifest, sidewalks: files.sidewalks as Manifest['sidewalks'] }, 0.2))
    const homes = (files.buildings ?? []) as NonNullable<Manifest['buildings']>
    for (const bd of homes) bd.height_m = guessedHeight(bd)
    addHousesTo(homes as unknown as Footprint[])
    // junction facts, so a branch that meets here learns who has priority even though it was taken
    // before this tile arrived (the meet re-runs when branches stream — see the branch pump)
    const ixs = (files.intersections as Manifest['intersections'] | undefined)?.list ?? []
    for (const x of ixs) for (const n of x.nodes ?? []) xByNode.set(n, x)
  }
  {
    // one index for the whole site, not one per cell: the cells slice the BUILDINGS, and a house
    // in the last cell still needs to know about the road in the first
    const build = async (all: NonNullable<Manifest['buildings']>, cx: number, cy: number, budget: Budget, key: string) => {
      const hold = keep.at(key)
      let list = all
      if (bridges?.known) { list = []; for (const b of all) { await budget.tick(); if (!b.ring?.length || fitsUnder(b)) list.push(b) } }
      // the footprints first: a tree planted here before the tile arrived is standing in a lobby
      const box = footprints.add(list)
      if (box) cullTrees(box)
      if (upField.add(list)) forestFloorMap.redraw()
      // (`box` is null for one that is built again: all that was learnt from it is still known)
      if (box) { for (const bd of list) if (bd.ring?.length > 2) strays.add(bd.ring, 'wall', true); strayAgain([box[0] - 1, -box[3] - 1, box[2] + 1, -box[1] + 1]) }
      // a garage door is hung where the driveway comes to the house, so the driveways are settled first
      if (box) homesAt.set(key, box)
      const at = homesAt.get(key)
      if (at && T.DRIVEWAYS >= 0.5) await settleWorld((at[0] + at[2]) / 2, -(at[1] + at[3]) / 2, Math.hypot(at[2] - at[0], at[3] - at[1]) / 2, budget)
      const b = await buildBuildings({ ...manifest, buildings: list }, beneath, T.STREAM_BUDGET_MS, { roads, pool: poolOf(surfacesDoc), facades, budget, logos })
      b.group.userData.enuX = cx
      b.group.userData.enuY = cy
      if (hold) hold.first = () => far?.houseAgain(key) ?? true
      hang(hold, buildingsGroup, b.group)
      interiors.addCell(b.group, b.stood)
      // (the last undone first: an open house is shut before its walls go)
      hold?.also(() => interiors.removeCell(b.group))
      // a covered walk is ground nothing grows on, like the shops behind it
      const paved = box && footprints.add(b.walks.map((ring) => ({ ring })))
      if (paved) { cullTrees(paved); underRef?.invalidateWithin(...paved) }
      const planted = box && beds.add(b.houses)
      if (planted) underRef?.invalidateWithin(...planted)
      builtParts.push(b)
      if (palette) b.recolour(palette.walls, palette.roofs)
      const count = (by: number) => {
        for (const k of ['count', 'gabled', 'fromLidar', 'dressed', 'signs'] as const) built.stats[k] += by * b.stats[k]
        gradeStats.buildings += by * b.stats.count
      }
      count(1)
      // the light from the shop windows, on the pavement outside them
      lightGrid.setGroup(`shops:${cx},${cy}`, b.stats.lamps)
      hold?.also(() => { count(-1); builtParts.splice(builtParts.indexOf(b), 1); lightGrid.setGroup(`shops:${cx},${cy}`, null) })
    }
    /** the ground each block covers (site metres) */
    const homesAt = new Map<string, [number, number, number, number]>()
    /** `manifest.buildings` is a view of what is loaded: these are now, until their unit goes */
    const here = (list: NonNullable<Manifest['buildings']>, key: string) => {
      ;(manifest.buildings ??= []).push(...list)
      keep.at(key)?.also(() => { const gone = new Set(list); manifest.buildings = manifest.buildings!.filter((b) => !gone.has(b)) })
    }
    const homeCells = new Map<string, NonNullable<Manifest['buildings']>>()
    if (manifest.vt?.buildings?.length) {
      // A tiled world: one unit per 1 km vector tile, fetched when the pump reaches it. The manifest
      // no longer carries the footprints, and load no longer buckets them all — see export._vector_tiles.
      const size = manifest.vt.size_m || 1000
      const dir = manifest.vt.dir
      console.info(`[boot] ${manifest.slug}: ${manifest.vt.buildings.length} building tiles, ${manifest.vt.count ?? '?'} footprints — streamed, not resident`)
      for (const t of manifest.vt.buildings) {
        const cx = t.x * size + size / 2
        const cy = t.y * size + size / 2
        const key = `buildings:${t.x},${t.y}`
        let kept: NonNullable<Manifest['buildings']> | null = null
        gradeUnits.push({ key, x: cx, z: -cy, r: size * 0.71 + 10, block: [t.x * size, -(t.y + 1) * size, (t.x + 1) * size, -t.y * size], done: false, warm: () => { void loadVectorTile(manifest.slug, dir, t.x, t.y) }, run: async (budget) => {
          const again = kept
          if (again) { here(again, key); await build(again, cx, cy, budget, key); return }
          const files = await budget.waiting(loadVectorTile(manifest.slug, dir, t.x, t.y))
          await hydrateCell(`${t.x},${t.y}`, files, budget)
          const list = (files.buildings ?? []) as NonNullable<Manifest['buildings']>
          for (const bd of list) bd.height_m = guessedHeight(bd)
          if (!list.length) return
          // keep `manifest.buildings` a running view of what is loaded, so physics/attribution and
          // the editor see the near-eye footprints without a second pass
          kept = list
          here(list, key)
          await build(list, cx, cy, budget, key)
        } })
      }
    } else {
      const CELL = FAR_CELL_M, cells = homeCells
      for (const bd of manifest.buildings ?? []) {
        const p0 = bd.ring?.[0]
        if (!p0) continue
        const k = `${Math.floor(p0[0] / CELL)},${Math.floor(p0[1] / CELL)}`
        const arr = cells.get(k)
        if (arr) arr.push(bd)
        else cells.set(k, [bd])
      }
      for (const [k, list] of cells) {
        const [cx, cy] = k.split(',').map(Number)
        gradeUnits.push({ key: `buildings:${k}`, x: cx * CELL + CELL / 2, z: -(cy * CELL + CELL / 2), r: CELL * 0.71 + 10, done: false, run: (budget) => build(list, cx * CELL + CELL / 2, cy * CELL + CELL / 2, budget, `buildings:${k}`) })
      }
    }
    if (far) {
      const vt = manifest.vt?.cells?.length ? manifest.vt : null, size = vt ? vt.size_m || 1000 : FAR_CELL_M
      const rule: RoadRule = { lane: T.LANE_WIDTH, shoulderOut: T.SHOULDER_OUT, shoulderIn: T.SHOULDER_IN, gutter: T.KERB_GUTTER, centred: T.ROAD_ONEWAY_CENTRE >= 0.5, lift: rules.lift }
      // the roads the page holds whole, under each cell they cross; a streamed world's are read by the worker
      const roadCells = new Map<string, Set<RoadLine>>()
      const across = (l: RoadLine) => { for (const p of l.pts) { const k = `${Math.floor(p[0] / size)},${Math.floor(p[1] / size)}`, had = roadCells.get(k); if (had) had.add(l); else roadCells.set(k, new Set([l])) } }
      const spine = manifest.spine
      if (windowedSpine && spine.coords.length > 1) { const s = curveLen / 2; across({ id: 'spine', pts: spine.coords, half: pavedHalfAt(s), off: pavedOffsetAt(s), twoWay: twoWayAt(s), kerbed: kerbedAt(s), lanes: lanesAt(s) }) }
      if (!vt) for (const br of manifest.branches ?? []) { const l = branchLine(br, rule, T.URBAN_STREETS >= 0.5 && !!br.coords && urbanIx.branch(br.coords)); if (l) across(l) }
      const there = new Set(vt ? [...vt.cells!, ...(vt.buildings ?? []), ...(vt.branch ?? [])].map((c) => `${c.x},${c.y}`) : homeCells.keys())
      for (const k of roadCells.keys()) there.add(k)
      far.settle({
        how: { size, vt: vt ? new URL(`${DATA_BASE}/sites/${manifest.slug}/web/${vt.dir}`, location.href).href : null, sites: siteRule(facades), roads: rule, streets: vt ? undefined : streetLines(manifest) },
        has: (k) => there.has(k),
        facts: (k) => ({ list: vt ? [] : (homeCells.get(k) ?? []) as unknown as SiteFacts[], lines: [...(roadCells.get(k) ?? [])] }),
        pool: () => massPool(facades, poolOf(surfacesDoc)),
        material: (m) => massMaterial(m, facades, poolOf(surfacesDoc)),
        finished: (id, f0, f1) => farFinished(id, f0, f1),
      })
      // begun now, while the rest of the world loads, so that it stands when the player may first move
      farUpdate(farStart.set(homePt.x, homePt.y, homePt.z), OPEN_CONE)
    }
  }
  group.add(built.group)
  // Poles, signs, lots, walks and the junction paint. The streamed path does the kilometre
  // around the start now; each other kilometre is a unit the pump runs when the car reaches it,
  // parented under the same layer groups so a toggle still hides the late ones.
  const roadSurfaceAt = (x: number, z: number, level?: number): number | null => {
    const e = paintedRoad(x, z, level)
    return e ? e.y + 0.02 : null
  }
  const paintedEdge = (x: number, z: number, level?: number) => (level === undefined ? edgeDistanceWorld(x, z) : paintedRoad(x, z, level)?.d ?? Infinity)
  status('junction facts…')
  const facts = await loadJunctionFacts(manifest.slug, `${DATA_BASE}/sites`)
  mark('street furniture…')
  const proj = manifest.frame ? siteProjector(manifest.frame as Parameters<typeof siteProjector>[0]) : null
  const crossingNodes = proj ? facts.crossings.map((c) => { const [x, y] = proj(c.lon, c.lat); return { x, y, marked: c.marked } }) : []
  const streetSlice = (home: boolean): Manifest => {
    if (!local || !focus) return manifest
    const keep = (x: number, y: number) => inDisc(x, y) === home
    const sig = manifest.signals
    const ix = manifest.intersections
    return {
      ...manifest,
      signals: sig ? {
        masts: sig.masts.filter((p) => keep(p.x, p.y)),
        signs: sig.signs.filter((p) => keep(p.x, p.y)),
        bars: (sig.bars ?? []).filter((p) => keep(p.x, p.y)),
      } : sig,
      parking: (manifest.parking ?? []).filter((p) => (p.ring[0] ? keep(p.ring[0][0], p.ring[0][1]) : false)),
      barriers: (manifest.barriers ?? []).filter((b) => lineInDisc(b.coords) === home),
      sidewalks: (manifest.sidewalks ?? []).filter((b) => lineInDisc(b.coords) === home),
      trails: (manifest.trails ?? []).filter((b) => lineInDisc(b.coords) === home),
      rail: (manifest.rail ?? []).filter((b) => lineInDisc(b.coords) === home),
      driveways: (manifest.driveways ?? []).filter((d) => lineInDisc(d.coords) === home),
      power: manifest.power ? {
        lines: manifest.power.lines.filter((l) => lineInDisc(l.coords) === home),
        supports: manifest.power.supports.filter((s) => keep(s.x, s.y)),
      } : null,
      intersections: ix ? { ...ix, list: ix.list.filter((n) => keep(n.x, n.y) || n.corners.some((c) => keep(c.x, c.y))) } : ix,
      street: (manifest.street ?? []).filter((p) => keep(p.x, p.y)),
    }
  }
  // A branch-segment grid, built ONCE, so an OSM crossing node only tests the few segments near it
  // instead of every branch vertex on the site. The old scan was ~2e10 ops on dc-metro and showed
  // up as 244 s of "street: crosswalks" at load — and again for every far cell the pump reached.
  const SEG_M = 250
  type Seg = { ax: number; ay: number; az: number; dx: number; dy: number; dz: number; l2: number }
  const segGrid = new Map<number, Seg[]>()
  const indexedBranchSegs = new Set<string>()
  const addBranchSegments = (b: NonNullable<Manifest['branches']>[number]) => {
    const c = b.coords
    if (!c) return
    // A way is now in every tile it crosses, so the pump meets the same branch more than once.
    // Index its segments once — same key `takeBranch` dedupes on.
    const c0 = c[0]
    const key = b.id ?? `${c0?.[0]},${c0?.[1]},${c.length},${b.name ?? ''}`
    if (indexedBranchSegs.has(key)) return
    indexedBranchSegs.add(key)
    for (let k = 1; k < c.length; k++) {
      const ax = c[k - 1][0], ay = c[k - 1][1], bx = c[k][0], by = c[k][1]
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1
      const gx0 = Math.floor(Math.min(ax, bx) / SEG_M), gx1 = Math.floor(Math.max(ax, bx) / SEG_M)
      const gy0 = Math.floor(Math.min(ay, by) / SEG_M), gy1 = Math.floor(Math.max(ay, by) / SEG_M)
      const seg: Seg = { ax, ay, az: c[k - 1][2] ?? 0, dx, dy, dz: (c[k][2] ?? 0) - (c[k - 1][2] ?? 0), l2 }
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        const kk = gx * 100000 + gy
        const arr = segGrid.get(kk)
        if (arr) arr.push(seg)
        else segGrid.set(kk, [seg])
      }
    }
  }
  // A tiled world's far branches arrive later and add their own segments (`indexBranchSegment`); the
  // ones taken at load (home) are already in `branchRaw`. An untiled world is complete in `branches`.
  indexBranchSegment = addBranchSegments
  if (branchTiled) { for (const b of branchRaw) addBranchSegments(b.br) }
  else { for (const b of manifest.branches ?? []) addBranchSegments(b) }
  const nearestBranchDir = (x: number, y: number): { dir: THREE.Vector3; level: number } | null => {
    const gx = Math.floor(x / SEG_M), gy = Math.floor(y / SEG_M)
    let best = Infinity, near: { dir: THREE.Vector3; level: number } | null = null
    for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iy = gy - 1; iy <= gy + 1; iy++) {
      const arr = segGrid.get(ix * 100000 + iy)
      if (!arr) continue
      for (const s of arr) {
        const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (y - s.ay) * s.dy) / s.l2))
        const d = Math.hypot(s.ax + t * s.dx - x, s.ay + t * s.dy - y)
        if (d < best) { best = d; near = { dir: new THREE.Vector3(s.dx, 0, -s.dy).normalize(), level: s.az + t * s.dz } }
      }
    }
    return best <= 15 ? near : null
  }
  const wetExtra: THREE.Object3D[] = []
  let streetRoot: {
    power: Awaited<ReturnType<typeof buildPower>>
    furniture: Awaited<ReturnType<typeof buildFurniture>>
    parking: import('./parking').ParkingResult
    barriers: Awaited<ReturnType<typeof buildBarriers>>
    sidewalks: Awaited<ReturnType<typeof buildSidewalks>>
    signals: Awaited<ReturnType<typeof buildSignals>>
    stopbars: import('./intersections').BarsResult
    blades: Awaited<ReturnType<typeof buildBlades>>
    crosswalks: Awaited<ReturnType<typeof buildCrosswalks>>
    arrows: Awaited<ReturnType<typeof buildLaneArrows>>
    /** the street's objects from OSM nodes (streetkit.ts, W2) */
    kit: ReturnType<typeof buildStreetKit>
  } | null = null
  /**
   * One cell's street furniture, on the pump's budget.
   *
   * This whole path used to run synchronously inside the `loadVectorTile` continuation, so a tile
   * arriving while the car was moving was one long task — measured at 1.5–2.1 s through the dev
   * bridge, with input dead and no paint. It was never GC and never the budgeted builders: the
   * per-tile walks (180 ms), masts and crosswalks simply had no `Budget`. Now every builder that
   * can be long takes the budget as a bare yield and the whole cell is interruptible, like the
   * building and strip units it sits beside.
   */
  const walks = new WalkNet()
  // people walk where the walks are drawn, and on a bridge where it has its own
  walks.lay = (pts, half) => {
    const at = pts.map(([x, y]) => ({ x, z: -y })), by = T.STREET_KERBS >= 0.5 ? behindKerb(at, at.map((p) => kerbInfo(p.x, p.z)), (half + 0.35) * 2) : []
    return pts.map(([x, y], i) => bridges?.onWalk(x, y) ?? (by[i] ? [x + by[i]![0], y - by[i]![1]] : [x, y]))
  }
  /** what the parts of one tile share: made for the first of them */
  const coverOf = new WeakMap<object, ReturnType<typeof sidewalkCover>>()
  const walkCoverOf = (walks: NonNullable<Manifest['sidewalks']>) => { let c = coverOf.get(walks); if (!c) coverOf.set(walks, (c = sidewalkCover({ ...manifest, sidewalks: walks }, 1.0))); return c }
  let legsMade: { n: number; legs: Legs } | null = null
  const legsNow = (): Legs => { const n = manifest.branches?.length ?? 0; return (legsMade?.n === n ? legsMade : (legsMade = { n, legs: new Legs(manifest, (x, z, ex) => edgeInfoOut(x, z, ex, true)) })).legs }
  /** the parts that were built before, and the trees that were added to their rows then */
  const sown = new Map<string, NonNullable<Manifest['street']>>()
  const addStreet = async (m: Manifest, xnodes: typeof crossingNodes, budget: Budget, part: StreetPart<(typeof crossingNodes)[number]> | null = null, key = '') => {
    const first = !streetRoot, hold = keep.at(key)
    /** built before and taken down since: what was learnt from it then is still known */
    const again = !!key && sown.has(key)
    if (again) {
      // its tile may have been fetched anew since
      const rows = sown.get(key)!
      if (rows.length && !m.street?.includes(rows[0])) { m.street = [...(m.street ?? []), ...rows]; part?.survey.street.push(...rows) }
    } else if (key) sown.set(key, [])
    if (!again) { walks.add(m.sidewalks); walks.add(m.trails) }
    const yieldFn = () => budget.tick()
    const wrap = async <T>(name: string, fn: () => T | Promise<T>): Promise<T> => {
      await yieldFn()
      if (!first) return fn()
      const t0 = performance.now()
      const r = await fn()
      bootDetail.push({ phase: name, ms: Math.round(performance.now() - t0) })
      return r
    }
    // THE ROADS FIRST. A walk is clipped to the streets it meets, a lot stays off the carriageway and
    // a sign stands at a kerb: asked before the street had arrived, the field said there was none, and
    // the concrete ran straight over it.
    let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity
    const seen = (p: readonly number[]) => { bx0 = Math.min(bx0, p[0]); bx1 = Math.max(bx1, p[0]); bz0 = Math.min(bz0, -p[1]); bz1 = Math.max(bz1, -p[1]) }
    for (const w of m.sidewalks ?? []) for (const p of w.coords) seen(p)
    for (const w of m.signals?.signs ?? []) seen([w.x, w.y])
    if (bx1 >= bx0) await settleWorld((bx0 + bx1) / 2, (bz0 + bz1) / 2, Math.hypot(bx1 - bx0, bz1 - bz0) / 2, budget)
    // the trees before their pits: both read these points. Rows only for a cell whose survey is all here
    stepBack(m.street ?? [], roadInfoWorld)
    const survey = part?.survey
    if (part && survey && T.URBAN_STREETS >= 0.5 && !again) {
      const [x0, y0, x1, y1] = part.plant
      const known = new StreetTrees(survey.street)
      const streets = branchAts.flatMap((b, i) => (b.urban && b.bounds[0] < x1 && b.bounds[2] > x0 && b.bounds[1] < -y0 && b.bounds[3] > -y1 ? [{ ...b, who: firstBranch + i }] : []))
      const things = [...survey.street, ...(m.signals?.masts ?? []).map((p) => ({ kind: 'mast', x: p.x, y: p.y })), ...(m.signals?.signs ?? []).map((p) => ({ kind: 'sign', x: p.x, y: p.y }))]
      const rows = await fillRows(things, streets, {
        road: roadInfoWorld,
        near: (x, y, r) => known.near(x, y, r),
        inside: (x, z) => x > x0 && x < x1 && -z > y0 && -z < y1,
        tick: () => budget.tick(),
        open: (_x, _z, out) => [0, 2.6].every((d) => { const [a, b] = out(d); return zoneAtOut(a, b) === 'paved' && !footprints.inside(a, -b, 0.8) }),
      })
      const added = rows.map((p) => ({ ...p, z: groundAtWorld(p.x, -p.y) ?? 0 }))
      m.street = [...(m.street ?? []), ...added]
      survey.street.push(...added)
      if (key) sown.set(key, added)
    }
    mapTrees?.(m.street ?? [])
    // each kind is seen as soon as it is built, and not when the last of them is: a quarter in the town centre is seconds
    const show = (kind: Exclude<keyof NonNullable<typeof streetRoot>, 'crosswalks' | 'arrows'>, g: THREE.Object3D) => { if (streetRoot) hang(hold, streetRoot[kind].group, g) }
    const powerG = await wrap('street: power', () => buildPower(m, groundAtWorld))
    show('power', powerG.group)
    const furnitureG = await wrap('street: furniture', () => buildFurniture(m, groundAtWorld, kerbDistance, yieldFn))
    show('furniture', furnitureG.group)
    const signalsG = await wrap('street: signals', () => buildSignals(m, furnitureG.placed))
    show('signals', signalsG.group)
    signalTicks.push(signalsG.tick)
    const parkingG = await wrap('street: parking', () => paced(buildParkingSteps(survey ? { ...m, driveways: survey.driveways } : m, beneath, edgeDistanceWorld, (x, z) => roadInfoWorld(x, z).d, (x, z, pad) => footprints.inside(x, -z, pad), { block: (_, ...a) => climbs.block(key || _, ...a) }), yieldFn))
    const rims = parkingG.group.children.filter((o) => o.name === 'parking:surface').map((o) => (o as THREE.Mesh).geometry)
    const bank = rims.length ? await paced(bankGeometrySteps(rims, besideAt, (x, z) => edgeDistanceWorld(x, z) < -0.2), yieldFn) : null
    if (bank) parkingG.group.add(bankMesh(bank))
    show('parking', parkingG.group)
    wetExtra.push(parkingG.group)
    // the planted islands' trees, with the surveyed ones: the lot itself grows none
    if (parkingG.lamps.length) lightGrid.setGroup(`street-lamps:lot:${parkingG.lamps[0].x},${parkingG.lamps[0].z}`, parkingG.lamps)
    if (parkingG.trees.length) mapTrees?.(parkingG.trees)
    if (!again) for (const b of m.barriers ?? []) if (b.kind !== 'hedge') strayAgain(strays.add(b.coords, b.kind === 'guard_rail' ? 'rail' : 'fence'))
    if (!again) for (const p of m.parking ?? []) strayAgain(strays.add(p.ring, 'lot', true))
    if (!again) for (const p of [...(m.signals?.signs ?? []), ...(m.signals?.masts ?? []), ...(m.power?.supports ?? []), ...(m.street ?? []).filter((q) => q.kind === 'hydrant')]) strayAgain(strays.addPole(p.x, p.y))
    const barriersG = await wrap('street: barriers', () => buildBarriers(m, beneath, (x, z, y) => { const e = edgeInfoOut(x, z, undefined, true, !!bridges?.known); return e.d < -0.4 && Math.abs(e.y - y) < 2 }, (x, z, dx, dz) => !!bridges?.known && alongDeck(x, z, dx, dz)))
    show('barriers', barriersG.group)
    const legs = legsNow()
    const crosswalksG = await wrap('street: crosswalks', () => buildCrosswalks(m, roadSurfaceAt, paintedEdge, ((onWalk) => (x: number, z: number) => onWalk(x, z) || zoneAtOut(x, z) === 'paved')(survey ? walkCoverOf(survey.sidewalks) : sidewalkCover(m, 1.0)), xnodes, nearestBranchDir, yieldFn, legs, facts.lanes))
    const endsWere = survey?.walkEnds.length ?? 0
    const walkGround = (x: number, z: number, dx?: number, dz?: number) => bridges?.deckAt(x, -z, dx, dz === undefined ? undefined : -dz) ?? beneath(x, z)
    const sidewalksG = await wrap('street: sidewalks', () => buildSidewalks(m, walkGround, kerbDistance, kerbInfo, yieldFn, (x, z) => zoneAtOut(x, z) === 'paved', { roadAt: roadSurfaceAt, edgeAt: paintedEdge, painted: crosswalksG.covers, paint: roadPaint(), overDeck: bridges?.touches, ofBridge: bridges?.ownWalk, deckAt: bridges ? (x, z, dx, dz) => bridges.deckAt(x, -z, dx, -dz) : undefined, survey }))
    const ends = new Set(survey?.walkEnds.slice(endsWere))
    await wrap('street: tree pits', () => paced(buildTreePitsSteps(m, sidewalksG.group, groundAtWorld, roadInfoWorld, (x, z) => zoneAtOut(x, z) === 'paved'), yieldFn))
    show('sidewalks', sidewalksG.group)
    wetExtra.push(sidewalksG.group)
    const stopbarsG = await wrap('street: stopbars', () => paced(buildStopBarsSteps(m, roadSurfaceAt, paintedEdge, facts.lanes, legs), yieldFn))
    const arrowsG = await wrap('street: arrows', () => buildLaneArrows(m, roadSurfaceAt, facts.lanes, legs))
    stopbarsG.group.add(crosswalksG.group)
    stopbarsG.group.add(arrowsG.group)
    show('stopbars', stopbarsG.group)
    const bladesG = await wrap('street: blades', () => buildBlades(m, groundAtWorld, kerbDistance))
    show('blades', bladesG.group)
    // W2: lamps, benches, bins, hydrants, bollards, bus stops, Metro entrances… at their OSM positions
    const kitG = await wrap('street: kit', () => buildStreetKit(m, groundAtWorld, (x, z) => edgeInfoOut(x, z, -1, true)))
    if (first && Object.keys(kitG.counts).length) console.info(`[street] kit: ${Object.entries(kitG.counts).map(([k, n]) => `${n} ${k}`).join(', ')}; no shape yet for ${Object.entries(kitG.skipped).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing'}`)
    // the mapped lamps light the pavement under them (visuals/lightgrid.ts); a key per cell
    if (kitG.lamps.length) lightGrid.setGroup(`street-lamps:kit:${kitG.lamps[0].x},${kitG.lamps[0].z}`, kitG.lamps)
    show('kit', kitG.group)
    hold?.also(() => {
      signalTicks.splice(signalTicks.indexOf(signalsG.tick), 1)
      for (const g of [parkingG.group, sidewalksG.group]) { const i = wetExtra.indexOf(g); if (i >= 0) wetExtra.splice(i, 1) }
      if (parkingG.lamps.length) lightGrid.setGroup(`street-lamps:lot:${parkingG.lamps[0].x},${parkingG.lamps[0].z}`, null)
      if (kitG.lamps.length) lightGrid.setGroup(`street-lamps:kit:${kitG.lamps[0].x},${kitG.lamps[0].z}`, null)
      if (survey) survey.walkEnds = survey.walkEnds.filter((e) => !ends.has(e))
      forgetTrails(sidewalksG.group)
      climbs.clear(key)
    })
    // a way is built whole by the quarter its middle is in, and may run on for a kilometre
    if (hold) {
      for (const l of [m.power?.lines, m.sidewalks, m.trails, m.barriers, m.rail]) for (const w of l ?? []) for (const p of w.coords) hold.reaches(p[0], -p[1])
      for (const p of m.parking ?? []) for (const q of p.ring) hold.reaches(q[0], -q[1])
    }
    if (!streetRoot) {
      streetRoot = {
        power: powerG, furniture: furnitureG, parking: parkingG, barriers: barriersG, sidewalks: sidewalksG,
        signals: signalsG, stopbars: stopbarsG, blades: bladesG, crosswalks: crosswalksG, arrows: arrowsG, kit: kitG,
      }
      furnitureG.group.add(roadside)
      group.add(powerG.group, furnitureG.group, parkingG.group, barriersG.group, sidewalksG.group, signalsG.group, stopbarsG.group, bladesG.group)
      furnitureG.group.add(kitG.group) // in the furniture layer, so it is solid
    }
  }
  // --- street furniture: where a cell's comes from ---------------------------------------------
  // `sidewalks`, `parking`, `barriers`, `power` and `signals` are consumed only by the builders
  // `addStreet` runs, so a tiled bake moves them into the per-1 km vector tiles (`vt.cells`) and the
  // viewer fetches a cell's furniture when the pump reaches it — no longer 100 MB resident for one
  // disc. `driveways` and `intersections` stay inline: `makeDriveways` lays every driveway as a
  // road-group ribbon at load, and junction paint (`junctionPaintCut`) and the junction-meet pass
  // (`xByNode`) need the whole intersection list. They are bucketed here — once — and merged with
  // the tile, so a far cell still gets the driveways and junctions that fall in it.
  const CELL = 1000
  type Bucket = { masts: NonNullable<Manifest['signals']>['masts']; signs: NonNullable<Manifest['signals']>['signs']; bars: NonNullable<NonNullable<Manifest['signals']>['bars']>; parking: NonNullable<Manifest['parking']>; barriers: NonNullable<Manifest['barriers']>; sidewalks: NonNullable<Manifest['sidewalks']>; trails: NonNullable<Manifest['trails']>; rail: NonNullable<Manifest['rail']>; driveways: NonNullable<Manifest['driveways']>; lines: NonNullable<Manifest['power']>['lines']; supports: NonNullable<Manifest['power']>['supports']; intersections: NonNullable<Manifest['intersections']>['list']; street: NonNullable<Manifest['street']> }
  const buckets = new Map<string, Bucket>()
  const bucket = (x: number, y: number): Bucket => {
    const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`
    let b = buckets.get(k)
    if (!b) {
      b = { masts: [], signs: [], bars: [], parking: [], barriers: [], sidewalks: [], trails: [], rail: [], driveways: [], lines: [], supports: [], intersections: [], street: [] }
      buckets.set(k, b)
    }
    return b
  }
  const tiledFurniture = manifest.vt?.cells?.length ? manifest.vt : null
  const tiledCells = tiledFurniture?.cells ?? []
  if ((local && focus) || tiledFurniture) {
    // Tiled: every cell owns its inline driveways/junctions, home included, so bucket the whole
    // array. Inline: only the far half is bucketed; the home disc is built eagerly below.
    const spread = tiledFurniture ? manifest : streetSlice(false)
    for (const p of spread.signals?.masts ?? []) bucket(p.x, p.y).masts.push(p)
    for (const p of spread.signals?.signs ?? []) bucket(p.x, p.y).signs.push(p)
    for (const p of spread.signals?.bars ?? []) bucket(p.x, p.y).bars.push(p)
    for (const p of spread.parking ?? []) { const q = p.ring[0]; if (q) bucket(q[0], q[1]).parking.push(p) }
    for (const p of spread.barriers ?? []) { const q = p.coords[0]; if (q) bucket(q[0], q[1]).barriers.push(p) }
    for (const p of spread.sidewalks ?? []) { const q = p.coords[0]; if (q) bucket(q[0], q[1]).sidewalks.push(p) }
    for (const p of spread.trails ?? []) { const q = p.coords[0]; if (q) bucket(q[0], q[1]).trails.push(p) }
    for (const p of spread.rail ?? []) { const q = p.coords[0]; if (q) bucket(q[0], q[1]).rail.push(p) }
    for (const p of spread.driveways ?? []) { const q = p.coords[0]; if (q) bucket(q[0], q[1]).driveways.push(p) }
    for (const p of spread.power?.lines ?? []) { const q = p.coords[0]; if (q) bucket(q[0], q[1]).lines.push(p) }
    for (const p of spread.power?.supports ?? []) bucket(p.x, p.y).supports.push(p)
    for (const p of spread.intersections?.list ?? []) bucket(p.x, p.y).intersections.push(p)
    for (const p of spread.street ?? []) bucket(p.x, p.y).street.push(p)
  }
  // Crossing nodes are bucketed on the same 1 km grid, so a cell only tests the crossings in its own
  // cell rather than all 20k — half of the "street: crosswalks" freeze before the nearestDir fix.
  const crossingsByCell = new Map<string, typeof crossingNodes>()
  for (const n of crossingNodes) {
    const k = `${Math.floor(n.x / CELL)},${Math.floor(n.y / CELL)}`
    const a = crossingsByCell.get(k)
    if (a) a.push(n)
    else crossingsByCell.set(k, [n])
  }
  /** A cell's Manifest: the bucket's inline arrays, a tiled bake's arrays fetched over the top (a
   *  tiled bake ships the bucket's copies empty, so the tile is their only source). */
  const cellManifest = (k: string, tiled: Record<string, unknown> | null): Manifest => {
    const b = buckets.get(k)
    return {
      ...manifest,
      signals: (tiled?.signals as Manifest['signals']) ?? { masts: b?.masts ?? [], signs: b?.signs ?? [], bars: b?.bars ?? [] },
      parking: (tiled?.parking as Manifest['parking']) ?? b?.parking ?? [],
      barriers: (tiled?.barriers as Manifest['barriers']) ?? b?.barriers ?? [],
      sidewalks: (tiled?.sidewalks as Manifest['sidewalks']) ?? b?.sidewalks ?? [],
      trails: (tiled?.trails as Manifest['trails']) ?? b?.trails ?? [],
      rail: (tiled?.rail as Manifest['rail']) ?? b?.rail ?? [],
      power: (tiled?.power as Manifest['power']) ?? (manifest.power ? { lines: b?.lines ?? [], supports: b?.supports ?? [] } : null),
      driveways: (tiled?.driveways as Manifest['driveways']) ?? b?.driveways ?? [],
      intersections: (tiled?.intersections as Manifest['intersections']) ?? (manifest.intersections ? { ...manifest.intersections, list: b?.intersections ?? [] } : null),
      street: (tiled?.street as Manifest['street']) ?? b?.street ?? [],
    }
  }
  const builtStreet = new Set<string>()
  // A way is in every tile it crosses, and is built whole by the first of them that comes: built again by the next, a
  // tenth of the walks and four tenths of the rails were drawn twice and stood twice in the physics.
  const builtWays = new Set<string>()
  const once = <W extends { coords: readonly (readonly number[])[] }>(what: string, ways: W[], mine: string[]): W[] => ways.filter(({ coords }) => {
    if (coords.length < 2) return false
    const a = coords[0], b = coords[coords.length - 1], k = `${what}${coords.length}:${a[0]},${a[1]}:${b[0]},${b[1]}`
    if (builtWays.has(k)) return false
    builtWays.add(k)
    mine.push(k)
    return true
  })
  /** a tile is built in this many parts each way (streetparts.ts), the nearest first: 250 m, so that what one stands before does not wait for what is half a kilometre off */
  const STREET_PARTS = 4
  const streetPartsOf = (cx: number, cy: number, size: number, tiled: Record<string, unknown> | null, n: number) => {
    const k = `${cx},${cy}`
    builtStreet.add(k)
    const m = cellManifest(k, tiled), mine: string[] = []
    m.sidewalks = once('w', m.sidewalks ?? [], mine)
    m.trails = once('t', m.trails ?? [], mine)
    m.barriers = once('b', m.barriers ?? [], mine)
    m.rail = once('r', m.rail ?? [], mine)
    m.driveways = once('d', m.driveways ?? [], mine)
    const parts = streetParts(m, crossingsByCell.get(k) ?? [], cx * size, cy * size, size, n)
    // the wires and what carries them are one thing, and soon built: with the first of them
    let power = m.power ? { ...m.power, lines: once('p', m.power.lines ?? [], mine) } : null
    const forget = () => { for (const w of mine) builtWays.delete(w) }
    return Object.assign(async (i: number, budget: Budget) => {
      const p = parts[i]
      if (power) { p.m.power = power; power = null } else if (p.empty) return
      await addStreet(p.m, p.nodes, budget, p, `street:${k}:${i}`)
    }, { forget })
  }
  const queueStreet = (cx: number, cy: number, size: number, load?: () => Promise<Record<string, unknown>>) => {
    const k = `${cx},${cy}`, n = STREET_PARTS, w = size / n
    let build: ReturnType<typeof streetPartsOf> | null = null, up = 0
    for (let i = 0; i < n * n; i++) {
      const x0 = cx * size + (i % n) * w, y0 = cy * size + Math.floor(i / n) * w
      gradeUnits.push({ key: `street:${k}:${i}`, x: x0 + w / 2, z: -(y0 + w / 2), r: w * 0.75, box: [x0, -(y0 + w), x0 + w, -y0], done: false, warm: load && (() => { void load() }), run: async (budget) => {
        // with the last quarter of a tile that goes, what was read of it goes too (the first thing said is the last undone)
        up++
        keep.at(`street:${k}:${i}`)?.also(() => { if (!--up && load) { build?.forget(); build = null } })
        const files = load && !build ? await budget.waiting(load()) : null
        if (files) await hydrateCell(k, files, budget)
        await (build ??= streetPartsOf(cx, cy, size, files, n))(i, budget)
      } })
    }
  }
  if (tiledFurniture) {
    const size = tiledFurniture.size_m || CELL
    const dir = tiledFurniture.dir
    const fc = tiledFurniture.counts
    console.info(`[boot] ${manifest.slug}: ${tiledCells.length} furniture tiles${fc ? ` (${fc.sidewalks ?? 0} walks, ${fc.masts ?? 0} masts, ${fc.parking ?? 0} lots, ${fc.street ?? 0} street objects)` : ''} — streamed, not resident`)
    // The home tiles NOW, so `streetRoot` exists for everything below; the rest through the pump,
    // nearest first, exactly as the building tiles are. The home disc spans at most a 2x2 of tiles.
    const home = local && focus
      ? { x0: Math.floor((focus.x - HOME_M) / size), x1: Math.floor((focus.x + HOME_M) / size), y0: Math.floor((-focus.z - HOME_M) / size), y1: Math.floor((-focus.z + HOME_M) / size) }
      : { x0: tiledCells[0].x, x1: tiledCells[0].x, y0: tiledCells[0].y, y1: tiledCells[0].y }
    const homeStreetBudget = new Budget(() => LOAD_SLICE_MS)
    for (let cx = home.x0; cx <= home.x1; cx++) for (let cy = home.y0; cy <= home.y1; cy++) {
      const files = await loadVectorTile(manifest.slug, dir, cx, cy)
      await hydrateCell(`${cx},${cy}`, files, homeStreetBudget)
      await streetPartsOf(cx, cy, size, files, 1)(0, homeStreetBudget)
    }
    for (const c of tiledCells) {
      const k = `${c.x},${c.y}`
      if (builtStreet.has(k)) continue
      queueStreet(c.x, c.y, size, () => loadVectorTile(manifest.slug, dir, c.x, c.y))
    }
  } else {
    await addStreet(local ? streetSlice(true) : manifest, local ? crossingNodes.filter((n) => inDisc(n.x, n.y)) : crossingNodes, new Budget(() => LOAD_SLICE_MS))
    if (local && focus) {
      for (const [k] of buckets) {
        const [cx, cy] = k.split(',').map(Number)
        queueStreet(cx, cy, CELL)
      }
    }
  }
  const power = streetRoot!.power
  for (const g of [road, markers, streetRoot!.power.group, streetRoot!.parking.group, streetRoot!.sidewalks.group, streetRoot!.barriers.group, streetRoot!.stopbars.group, streetRoot!.blades.group]) still(g)
  if (manifest.walls?.length) road.add(buildRetaining(manifest.walls))
  // The radio masts, whole: they are landmarks. Stood on the ground as it is known now, and again when the ground
  // round one has settled; nothing grows in a compound.
  for (const m of manifest.masts ?? []) {
    let up = buildMast(m, groundAtWorld)
    if (up) power.group.add(up)
    const half = compoundHalf(m) + 1
    if (half > 1) footprints.add([{ ring: [[m.x - half, m.y - half], [m.x + half, m.y - half], [m.x + half, m.y + half], [m.x - half, m.y + half]] }])
    gradeUnits.push({ key: `mast:${m.id ?? m.x}`, x: m.x, z: -m.y, r: 60, done: false, run: async (budget) => {
      await settleWorld(m.x, -m.y, 30, budget)
      const again = buildMast(m, groundAtWorld)
      if (!again) return
      if (up) { power.group.remove(up); up.traverse((o) => (o as THREE.Mesh).geometry?.dispose()) }
      power.group.add((up = again))
    } })
  }
  const furniture = streetRoot!.furniture
  const parking = streetRoot!.parking
  const barriers = streetRoot!.barriers
  const sidewalks = streetRoot!.sidewalks
  const signals = streetRoot!.signals
  const stopbars = streetRoot!.stopbars
  const blades = streetRoot!.blades
  const crosswalks = streetRoot!.crosswalks
  const arrows = streetRoot!.arrows
  const registerWet = () => {
    canBeWet(road)
    for (const g of wetExtra) canBeWet(g)
    for (const s of Object.values(surfaceSets ?? {})) canBeWet(new THREE.Mesh(undefined, s.material))
  }
  registerWet()
  mark('furniture: signs, masts, lots, barriers, walks, signals, stop bars, blades')
  structures.add(await buildBridges(overrides, catalog, spineAt, groundAtWorld, (s) => pavedHalfAt(s) * 2))
  mark('furniture: bridges')

  // terrain features (terrain-and-data agent): rock on the measured cut faces and outcrops, water in
  // the measured channels. Both stand on groundAt; the water's ripples tick with the near update.
  status('dressing…')
  // A tiled world's rock was built per cell as each arrived (see `addRocksCell`). An untiled world,
  // or one tiled before rock streamed, still carries the arrays in the manifest — build those here,
  // keyed on the data rather than the tile index so either schema draws.
  if (manifest.cuts?.faces?.length || manifest.rock?.polygons?.length) {
    await buildRocksInto(manifest.cuts, manifest.rock)
  }
  group.add(rocks.group)
  streamRocks = new StreamRocks(catalog, () => (lite ? T.STREAM_ROCKS_MAX / 3 : T.STREAM_ROCKS_MAX))
  rocks.group.add(streamRocks.group)
  const water = buildWater(manifest.water, groundAtWorld, lowestGround, manifest.frame.kind === 'enu', (x, z) => heightAt(x, -z), !!outerIx, dryRoads)
  // what the grass is planted from (flora/groundmap.ts): the ground as drawn, and everything that lies on it
  if (grassRef) grassRef.roots = {
    ground: [...group.children.filter((o) => o.name.startsWith('terrain')), road, parking.group],
    hard: [road, parking.group, sidewalks.group, built.group, water.group, structures],
    covers: (o) => !/^(strip|bank|road:markings|parking:paint|buildings:dressing)/.test(o.name),
  }
  waterStream = water
  seaShown = () => water.seaShown
  for (const w of pendingWater) water.add(w)
  pendingWater.length = 0
  /**
   * A style is the season re-applied (trees, grass, strips, terrain, horizon and impostors all
   * read the styled look), plus the four things a season never touched: the photo's
   * desaturation, the building palettes, the water, and the road paint.
   */
  const setStyle = (style: Style) => {
    currentStyle = style
    const def = STYLE[style]
    setDay(currentDay, true)
    terrainDesat.value = def.desaturate
    built.recolour(def.walls, def.roofs)
    water.setColours(def.water.stream, def.water.still, def.water.sea, def.water.opacityBias)
    water.setLook(def.water.look ?? null)
    paintNow = { centre: def.paint.centre, edge: def.paint.edge }
    repaintMarkings(road, def.paint.centre, def.paint.edge)
  }
  if (initialStyle !== 'realistic') setStyle(initialStyle)
  group.add(water.group)
  {
    const inner = updateNear
    let canopyLevel = -2
    let overviewTurn = 0
    // the per-road / per-block visibility pass below is 1.1 ms a frame over the DC Beltway's
    // children (2026-10-08); it only has an answer to change when the level under the eye does,
    // the eye has moved a way, or tiles have had time to land — so that is when it runs
    const lodPass = { here: -99 as number | null, x: NaN, z: NaN, frame: 0 }
    let lodFrame = 0
    // the pass itself is spread over frames: the road and house lists grow with every cell the
    // drive adopts, and over the Beltway the whole walk had reached 3.5–4 ms by the time it fired
    // every 40 m at speed (2026-10-08) — a dropped frame each time. A cursor walks ~200 a frame.
    const lodCursor = { roads: 0, houses: 0, active: false, here: null as number | null, zAt: null as ((x: number, north: number) => number | null) | null }
    const LOD_PER_FRAME = 200
    const nearReach = new NearReach(() => [streetRoot?.furniture.group, streetRoot?.barriers.group, streetRoot?.power.group, streetRoot?.sidewalks.group, streetRoot?.parking.group, streetRoot?.stopbars.group], furnitureReach)
    // the bulbs and drives are one group each for a whole town, so each of theirs is asked by itself
    const roadReach = new NearReach(() => road.children.filter((c) => c.name === 'culdesacs' || c.name === 'driveways'), () => T.ROAD_REACH_M)
    // the eye's velocity, from its own motion between calls, and the focus the builders rank by
    const prevEye = new THREE.Vector3(NaN, NaN, NaN)
    let prevTime = NaN
    const focus = new THREE.Vector3()
    const velocity = new THREE.Vector3()
    updateNear = (eye, time, fwd, pitch, vel) => {
      const m0 = performance.now()
      {
        const dt = time - prevTime
        if (vel) {
          // the car's own velocity, when the caller has it: the camera's motion includes its
          // own swing round the car, and a free camera has no car
          velocity.set(vel.x, 0, vel.z)
        } else if (Number.isFinite(prevEye.x) && dt > 1e-3 && dt < 1) {
          velocity.subVectors(eye, prevEye).divideScalar(dt)
          velocity.y = 0
          // a teleport is not a speed: a jump of hundreds of metres in one frame. (This used to be
          // a speed limit of 150 m/s, which zeroed the lead for any car past 335 mph — exactly the
          // drive Rich tests at.)
          if (velocity.length() * dt > 300) velocity.set(0, 0, 0)
        } else velocity.set(0, 0, 0)
        if (Number.isFinite(prevEye.x) && prevEye.distanceTo(eye) > 300) {
          landedAt = performance.now()
          // what lies round the landing is asked for at once, and not a tile when the builder comes to it
          const vt = manifest.vt, size = vt?.size_m || 1000
          if (vt?.cells?.length) for (const c of vt.cells) if (Math.hypot(...toBox([c.x * size, c.y * size, (c.x + 1) * size, (c.y + 1) * size], eye.x, -eye.z)) < T.STREAM_BUILD_M) void loadVectorTile(manifest.slug, vt.dir, c.x, c.y)
        }
        prevEye.copy(eye)
        prevTime = time
        // the tiles' focus: two seconds out at most — further and the tile under the car would
        // load after the ones ahead of it. The pump takes the whole lead (gradeNear).
        focus.copy(eye).addScaledVector(velocity, Math.max(0, Math.min(2, T.STREAM_LEAD_S)))
      }
      // THE TRAVEL CONE for this frame (lod/travelcone.ts): the pump, the tiles and (through
      // T.lodDistance) the near trees all rank by it from here on
      const cone = T.setTravelCone(velocity.x, velocity.z, fwd?.x ?? 1, fwd?.z ?? 0)
      // the pyramid walks in the site frame (x east, z north): the cone's axis flips with it
      const pyrCone: TravelCone = { ...cone, dirZ: -cone.dirZ }
      lastEyeSeen.copy(eye)
      if (fwd) { const l = Math.hypot(fwd.x, fwd.z) || 1; gradeLook.x = fwd.x / l; gradeLook.z = fwd.z / l }
      roadCover?.refresh(road, eye)
      // the plain roads far off too (farroads.ts): nothing has cut the earth for them
      const fine: THREE.Object3D[] = streetRoot ? [road, streetRoot.parking.group, streetRoot.sidewalks.group] : [road]
      if (far?.roadsGroup.visible) fine.push(far.roadsGroup)
      roadCover?.refreshGround(fine, eye)
      const m1 = performance.now()
      inner(eye, time, fwd, pitch)
      const m2 = performance.now()
      water.tick(time, eye, fwd)
      const m3 = performance.now()
      stream?.update(eye.x, -eye.z) // site frame: y = -z
      const m4 = performance.now()
      const ground = heightAt(eye.x, -eye.z)
      const agl = Number.isFinite(ground) ? Math.max(0, eye.y - ground) : 0
      groundStream?.update(eye.x, -eye.z, false, fwd ? { agl, fx: fwd.x, fy: fwd.y, fz: fwd.z, focusX: focus.x, focusNorth: -focus.z, cone: pyrCone } : { agl, fx: 0, fy: -1, fz: 0, focusX: focus.x, focusNorth: -focus.z, cone: pyrCone })
      streamGround.tick(eye)
      const m5 = performance.now()
      // Roads, houses, trees and grass leave with the coarse tiles. Houses are one group per
      // block, so a z10 patch drops its own. A long road follows the tile under the camera.
      if (pyrSet) {
        // A leaf that is wanted but still loading must not blank the road: the parent is what
        // is resident for that moment, and it is the same ground the leaf is about to replace.
        const zAt = (x: number, north: number) => {
          const resident = pyrSet.levelAt(x, north)
          const wanted = pyr?.wantedZ(x, north) ?? null
          if (resident == null) return wanted
          if (wanted == null) return resident
          return Math.max(resident, wanted)
        }
        const here = zAt(eye.x, -eye.z)
        const layerOn = (obj: THREE.Object3D) => {
          if (obj.userData.layerOn === undefined) obj.userData.layerOn = obj.visible
          return !!obj.userData.layerOn
        }
        const show = (obj: THREE.Object3D | null | undefined, minZ: number) => {
          if (!obj) return
          obj.visible = layerOn(obj) && (minZ <= 0 || here == null || here >= minZ)
        }
        // the far woods hand their nearest tiles to these trees, so nobody else would draw the ones under a high camera
        show(trees, farWoods && !far?.broken ? 0 : T.PYR_TREE_Z)
        show(grassRef?.mesh, T.PYR_GRASS_Z)
        road.visible = layerOn(road)
        built.group.visible = layerOn(built.group)
        lodFrame++
        nearReach.step(eye.x, eye.z, LOD_PER_FRAME)
        bridges?.follow(eye.x, eye.z)
        tunnels?.follow(eye.x, eye.z)
        dryRoads.follow(eye.x, eye.z)
        roadReach.step(eye.x, eye.z, 60)
        const due = here !== lodPass.here || !(Math.hypot(eye.x - lodPass.x, eye.z - lodPass.z) < 40) || lodFrame - lodPass.frame >= 20
        if (due && !lodCursor.active) {
          lodPass.here = here
          lodPass.x = eye.x
          lodPass.z = eye.z
          lodPass.frame = lodFrame
          lodCursor.active = true
          lodCursor.roads = 0
          lodCursor.houses = 0
          lodCursor.here = here
          lodCursor.zAt = zAt
        }
        if (lodCursor.active) {
          const hereP = lodCursor.here
          const zAtP = lodCursor.zAt!
          let n = LOD_PER_FRAME
          const roads = road.children
          for (; lodCursor.roads < roads.length && n > 0; lodCursor.roads++, n--) {
            const c = roads[lodCursor.roads]
            // a stunt's holed copy stands in its place
            if (c.userData.replaced) { c.visible = false; continue }
            if (T.PYR_ROAD_Z <= 0 || hereP == null) { c.visible = true; continue }
            const nc = c.children.length
            if (c.userData.lodN !== nc) { c.userData.lodN = nc; c.userData.lodCover = undefined }
            let cover = c.userData.lodCover as { x: number; north: number; wide: boolean; r: number } | undefined
            if (!cover) {
              const bounds = new THREE.Box3().setFromObject(c)
              if (bounds.isEmpty()) { c.visible = true; continue }
              const center = bounds.getCenter(new THREE.Vector3())
              const size = bounds.getSize(new THREE.Vector3())
              cover = { x: center.x, north: -center.z, wide: Math.hypot(size.x, size.z) > 700, r: Math.hypot(size.x, size.z) / 2 }
              c.userData.lodCover = cover
            }
            const z = cover.wide ? hereP : zAtP(cover.x, cover.north), was = c.visible
            // past its reach the plain ribbon does, where there is one
            const close = cover.wide || !far || far.broken || within(Math.hypot(cover.x - eye.x, cover.north + eye.z) - cover.r, T.ROAD_REACH_M, was) || !far.roadAt(cover.x, cover.north)
            c.visible = close && (z == null || z >= T.PYR_ROAD_Z)
            if (c.visible !== was && c.userData.farRoad) far?.roadChanged(c.userData.farRoad as string)
          }
          const houses = built.group.children
          for (; lodCursor.houses < houses.length && n > 0; lodCursor.houses++, n--) {
            const c = houses[lodCursor.houses]
            if (T.PYR_HOUSE_Z <= 0) { c.visible = true; continue }
            const x = c.userData.enuX as number | undefined
            const y = c.userData.enuY as number | undefined
            if (x === undefined || y === undefined) { c.visible = true; continue }
            if (far && !far.broken) {
              // a finished block took the plain one's place, so it stays: from afar with its walls and roofs only, like the plain ones round it
              c.visible = true
              const trim = Math.hypot(x - eye.x, y + eye.z) < T.DRESS_REACH_M
              for (const m of c.children) if (m.name !== 'buildings:massing') m.visible = trim
              continue
            }
            const z = zAtP(x, y)
            c.visible = z == null || z >= T.PYR_HOUSE_Z
          }
          if (lodCursor.roads >= roads.length && lodCursor.houses >= houses.length) lodCursor.active = false
        }
      }
      // The overview is the ground until tiles cover it. Drawing both shades the same neighbourhood twice,
      // which is most of the fill rate; hiding it whole once the eye was covered left a hole wherever the
      // bake has no tiles, and past the Beltway houses stood in the sky's colour (2026-12-27). So each
      // piece of it is asked by itself, a few a frame.
      const pieces = overview.children
      if (!pyrSet) overview.visible = true
      else if (!pieces.length) overview.visible = !pyrSet.covers(eye.x, -eye.z)
      else {
        overview.visible = true
        for (let n = 0; n < Math.min(4, pieces.length); n++) {
          const m = pieces[overviewTurn++ % pieces.length] as THREE.Mesh
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox()
          const b = m.geometry.boundingBox!, held = pyrSet
          m.visible = !coveredWhole(b.min.x, -b.max.z, b.max.x, -b.min.z, (x, y) => held.covers(x, y))
        }
      }
      // Crop rows are full detail, and a county of them is in the frustum from anywhere in it.
      // Past this the photograph already shows the field.
      if (crops) {
        const keep = 650
        for (const ch of crops.group.children) {
          const mesh = ch as THREE.Mesh
          const sphere = mesh.geometry.boundingSphere
          if (!sphere) continue
          mesh.visible = Math.hypot(sphere.center.x - eye.x, sphere.center.z - eye.z) - sphere.radius < keep
        }
      }
      if (pyrSet) {
        const lvl = pyrSet.levelAt(eye.x, -eye.z) ?? -1
        if (lvl !== canopyLevel) {
          canopyLevel = lvl
          forgetCanopy()
          replantAt(eye, fwd, pitch ?? 0)
        }
      }
      const m6 = performance.now()
      signalClock.now = time * T.SIGNAL_RATE
      for (const tick of signalTicks) tick(time)
      gradeNear(eye, cone)
      farUpdate(eye, cone)
      const went = keep.stats.gone
      keep.step(performance.now(), letGo, { far: T.KEEP_M, after: T.KEEP_S * 1000, ms: scaledMs(T.KEEP_MS) })
      if (keep.stats.gone !== went) {
        openTurn++
        const vt = manifest.vt, size = vt?.size_m || 1000
        if (vt?.dir) dropVectorTiles(manifest.slug, vt.dir, (x, y) => Math.hypot(...toBox([x * size, y * size, (x + 1) * size, (y + 1) * size], eye.x, -eye.z)) > T.KEEP_M)
      }
      const m7 = performance.now()
      veg?.update(eye.x, -eye.z)
      const m8 = performance.now()
      nearPerf.roadCover = m1 - m0
      nearPerf.water = m3 - m2
      nearPerf.stream = m4 - m3
      nearPerf.pyr = m5 - m4
      nearPerf.lod = m6 - m5
      nearPerf.grade = m7 - m6
      nearPerf.veg = m8 - m7
      nearPerf.total = m8 - m0
    }
  }

  await bridgesFirst(new Budget(() => LOAD_SLICE_MS))
  // the nearest ring stands before anybody can drive off from it
  if (far) { status('looking further…'); await far.standing(FAR_FIRST_M, 5000); mark('far world: nearest ring') }
  mark('done')
  const bootMs = buildProfile.reduce((s, p) => s + p.ms, 0)
  const bootSlow = buildProfile.filter((p) => p.ms >= 50).sort((a, b) => b.ms - a.ms)
  console.info(`[boot] ${manifest.slug} build ${bootMs} ms`, bootSlow.map((p) => `${p.phase.replace(/…$/, '')} ${p.ms}`).join(' · '))
  const detailSlow = bootDetail.filter((p) => p.ms >= 5).sort((a, b) => b.ms - a.ms)
  if (detailSlow.length) console.info(`[boot:detail] ${manifest.slug}`, detailSlow.map((p) => `${p.phase} ${p.ms}`).join(' · '))

  return {
    manifest,
    group,
    layers: { imagery: terrain, trees, grass: grassRef?.mesh, crops: crops?.group, road, horizon, structures, spine, markers, placements: placementsGroup, buildings: built.group, power: power.group, furniture: furniture.group, parking: parking.group, barriers: barriers.group, sidewalks: sidewalks.group, rocks: rocks.group, water: water.group, signals: signals.group, stopbars: stopbars.group, blades: blades.group },
    buildingStats: built.stats,
    interiors,
    /** for probes (probes/groundcover.mjs) */
    roadCover,
    adjustments,
    treeCount,
    treePlanting: () => ({ ...treePlantingRef() }),
    treeDiagnose: (x, y, r) => {
      const d = treeDiagnoseRef(x, y, r)
      return d ? { ...d, footprints: footprints.count } : null
    },
    treeCards: () => treeCardsRef(),
    plants: () => plantsRef(),
    grass: grassRef,
    buildProfile,
    furnitureCounts: furniture.counts,
    parkingCounts: parking.counts,
    barrierCounts: barriers.counts,
    sidewalkCounts: sidewalks.counts,
    walks,
    /** how the place is kept, for the probes and the tests: litter lying about, lines weeds may follow, lots known */
    upkeepStats: () => ({ litter: litterRef?.drawn ?? 0, runs: strays.runs, lots: upField.count }),
    signalCounts: signals.counts,
    stopBarCounts: stopbars.counts,
    bladeCounts: blades.counts,
    rockCounts: rocks.counts,
    waterStats: { lines: water.lines, areas: water.areas, falls: water.falls, length_m: water.length_m },
    junctionPaint: { bars: stopbars.counts, crosswalks: crosswalks.counts, arrows: arrows.counts },
    setStyle,
    setLight: (level: number, tint: THREE.Color, sun?: THREE.Vector3) => {
      grassRef?.setLight(level, tint)
      if (sun) grassRef?.setSun(sun)
      if (sun) impRef?.setSun(sun)
      if (crops) setCropLight(crops.group, level, tint, sun)
    },
    setWet: (wet: number) => {
      const w = Math.min(1, Math.max(0, wet))
      // a road rebuilt by a knob change brings new materials with it, and so does every cell that comes while it rains
      const now = performance.now(), had = wettable.size
      if (Math.abs(w - wetNow) >= 0.005 || (w > 0 && now > wetLook)) { wetLook = now + 1500; registerWet() }
      if (Math.abs(w - wetNow) < 0.005 && wettable.size === had) return
      wetNow = w
      for (const [m, base] of wettable) {
        // What drinks the water (`soaks`: turf and soil all of it, concrete most) darkens and has little film on
        // it to shine. With a whole one lawns mirrored the sky, and in the rain a verge was as white as in snow
        const film = w * (1 - ((m.userData.soaks as number | undefined) ?? 0))
        m.roughness = base.roughness * (1 - film) + T.WET_ROUGHNESS * film
        m.metalness = base.metalness * (1 - film) + 0.12 * film
        m.envMapIntensity = base.env * (1 + (T.WET_REFLECT - 1) * film)
        m.color.copy(base.colour).multiplyScalar(1 - T.WET_DARKEN * w)
      }
    },
    canopyAt: canopyAtRef,
    // what grows here, for probes and the console
    flora,
    cover,
    treePalette: () => nearRef?.palette ?? [],
    /**
     * The silhouette every measured tree drew, as a histogram — the whole species assignment,
     * counted. `legacy` replays the rule this replaced (canopy height and a hash over five fixed
     * hardwood presets, trees.ts before 2026-09-21) over the same trees, so a probe can print the
     * before and the after side by side rather than describing the change.
     */
    treeSpecies: (legacy = false) => {
      const pal = nearRef?.palette ?? []
      const n: Record<string, number> = {}
      const LEGACY = ['Oak Medium', 'Ash Medium', 'Aspen Medium', 'Oak Large', 'Ash Small']
      if (legacy) for (const k of LEGACY) n[k] = 0
      else for (const p of pal) n[p.id] = 0
      for (let i = 0; i < treeRecords.length; i++) {
        const t = treeRecords[i]
        let id: string
        if (legacy) {
          const hash = (i * 2654435761) >>> 0
          id = LEGACY[t.h > 22 ? (hash % 2 === 0 ? 3 : 0) : t.h < 8 ? 4 : hash % 3]
        } else id = pal[nearRef?.variantFor(t, i) ?? 0]?.id ?? '?'
        n[id] = (n[id] ?? 0) + 1
      }
      return n
    },
    cropRows: crops?.counts ?? {},
    setWeather: (w: Falling, look?: WeatherLook) => precip?.set(w, look),
    setFalling: (share) => { if (precip) precip.aloft = share },
    weatherLook: () => precip?.presented() ?? WEATHER[precip?.current ?? 'clear'],
    weatherBlending: () => precip?.blending ?? false,
    get weather() {
      return { current: precip?.current ?? ('clear' as Falling), settled: precip?.settled ?? 0, particles: precip?.count ?? 0, wetness: precip?.wetness ?? 0 }
    },
    updateNear,
    nearPerf,
    retune,
    setSurfaces: (doc) => applySurfaces(doc),
    surfaces: () => surfacesDoc,
    facades: () => facades,
    setSeason,
    setDay: (day) => setDay(localDay(day, year.turn)),
    foliage: () => nearRef?.foliage() ?? 1,
    groundAt: groundAtWorld,
    terrainCut: (level, x, z) => { if (!pyr) return false; const c = sheetCellAt(x, groundAtWorld(x, z) ?? 0, z); return pyr.cover.levelAt(c[0], c[1]) > Math.max(-1, level) },
    physGroundAt: (x, z) => physGroundAtOut(x, z),
    groundFine: (x, z) => {
      if (!pyrSet || !pyr) return true
      const want = pyr.wantedZ(x, -z), has = pyrSet.levelAt(x, -z)
      return want !== null && has !== null && has >= want
    },
    waterAt: (x, z) => water.at(x, -z),
    drawnAt: drawnGround,
    waveAt: (x, z) => water.wave(x, -z),
    // a room that can be stood in is not the inside of a solid building
    insideBuilding: (x, z, pad = 0) => (footprints.inside(x, -z, pad) && !(pad === 0 && interiors.roomAt(x, -z))) || (pad > 0 && early.inside(x, -z, pad)),
    buildingTall: (x, z) => footprints.tallAt(x, -z),
    outlines,
    outlined,
    decksNear: (x, z, r) => decksNearOut(x, z, r),
    bridges,
    climbsNear: (x, z, r) => climbs.near(x, z, r),
    climbVersion: () => climbs.version,
    streamRocksNear: (x, z, r) => streamRocks?.near(x, z, r) ?? [],
    streamRocksVersion: () => streamRocks?.version ?? 0,
    edgeDistance: edgeDistanceWorld,
    setSplatMask: (u) => {
      let n = 0
      const seen = new Set<THREE.Material>()
      group.traverse((o) => {
        const m = (o as THREE.Mesh).material
        if (!m) return
        for (const mm of Array.isArray(m) ? m : [m]) {
          if (seen.has(mm)) continue
          seen.add(mm)
          // a self-lighting shader already owns its fragment shader; give it the uniforms and it
          // calls splatDissolve itself (grass.ts, impostors.ts, retro.ts)
          const sh = mm as THREE.ShaderMaterial
          if (sh.uniforms) {
            Object.assign(sh.uniforms, u)
            n++
            continue
          }
          makeSplatFading(mm, u)
          n++
        }
      })
      return { materials: n }
    },
    grassRoadDistance: (x, z) => grassRoadDistanceOut(x, z),
    grassBlocked: (x, z) => grassBlockedOut(x, z),
    edgeInfo: (x, z, exclude, roadsOnly) => edgeInfoOut(x, z, exclude, roadsOnly),
    edgeLevels: (x, z) => edgeLevelsOut(x, z),
    levelsProbe: (x, y, r) => levelsProbeOut(x, y, r),
    zoneAt: (x, z) => zoneAtOut(x, z),
    roadAt: (x, z, from) => roadAtOut(x, z, from),
    junctionMeet,
    vegCover: () => ({ loaded: veg?.loaded ?? 0, total: veg?.total ?? 0, inFlight: veg?.inFlightCount ?? 0, failed: veg?.failedCount ?? 0, lastMs: veg?.lastMs ?? null }),
    treesNear: treesNearWorld,
    terrain,
    /** tiled sites only: imagery streaming counts, for probes and the console */
    tiles: stream ? () => stream.counts : null,
    tileStream: stream,
    pyramid: groundStream ? () => groundStream.counts : null,
    pyramidStream: groundStream,
    /** how far the ground goes past the map, metres; 0: it ends there */
    outerReach: outerIx ? (L.outer?.reach_m ?? 0) : 0,
    /** the resident pyramid tiles, for a probe to ask which level is under the car */
    pyramidSet: pyrSet,
    /** how many parsed vector tiles are cached; the LRU cap bounds this on a long drive */
    vtileCache: () => vectorTileCacheSize(),
    /** the far woods and plain buildings: tiles made, what the worker and the main thread spent on them, ms */
    farWorld: () => far?.readout() ?? null,
    /** where the building build time went: massing loop, dressing loop, final normals pass */
    buildingsTiming: () => buildTiming,
    heightAt,
    bareAt,
    gradedBake,
    lowestGround,
    standsBy: (x, z) => { standsBy.x = x; standsBy.z = z },
    graded: () => ({
      built: gradeStats.built, held: keep.held, gone: keep.stats.gone, goneMs: Math.round(keep.stats.ms), goneWorstMs: +keep.stats.worstMs.toFixed(1), total: gradeUnits.length, pendingNear: pendingNear(), strips: gradeStats.strips, buildings: gradeStats.buildings, ms: Math.round(gradeStats.ms), worstMs: Math.round(gradeStats.worstMs), worst: gradeStats.worst, long: [...gradeStats.long],
      // READINESS: units whose circle covers the eye and are not built yet — the ground the car
      // is standing on is still being made. A run at speed wants this at zero every frame.
      unfinishedHere: (() => { let n = 0; for (const u of gradeUnits) if (!u.done && Math.hypot(u.x - lastEyeSeen.x, u.z - lastEyeSeen.z) <= u.r) n++; return n })(),
      focus: { x: Math.round(gradeEye.x + gradeCone.dirX * gradeCone.reach), z: Math.round(gradeEye.z + gradeCone.dirZ * gradeCone.reach) },
      // the travel cone the pump ranks by: speed (m/s), half-angle (deg) and the ahead credit (m)
      cone: { speed: Math.round(gradeCone.speed), halfDeg: Math.round(gradeCone.halfDeg), reach: Math.round(gradeCone.reach) },
      recent: [...gradeStats.recent],
    }),
    roadReady: (x: number, z: number) => roadReadyOut(x, z),
    roadStands,
    tunnelNear: (x, z, r) => tunnels?.near(x, z, r) ?? 0,
    roadField: (x: number, z: number, who: number, whole: boolean) => roadFieldOut(x, z, who, whole),
    sliceWatch,
    presence,
    roadStream: () => {
      const near: { key: string; d: number }[] = []
      let nearBranch = 0, nearStreet = 0, nearBuildings = 0
      for (const u of gradeUnits) {
        if (u.done) continue
        const d = Math.hypot(u.x - gradeEye.x, u.z - gradeEye.z) - u.r
        if (d > T.STREAM_BUILD_M) continue
        near.push({ key: u.key, d: Math.round(d) })
        if (u.key.startsWith('branch')) nearBranch++
        else if (u.key.startsWith('street')) nearStreet++
        else if (u.key.startsWith('buildings')) nearBuildings++
      }
      near.sort((a, b) => a.d - b.d)
      return {
        pumping: gradePumping,
        current: currentUnitKey,
        pendingNear: pendingNear(),
        nearBranch,
        nearStreet,
        nearBuildings,
        nearest: near.slice(0, 10),
        branches: branchAts.length,
        meet: { calls: meetStats.calls, lastMs: Math.round(meetStats.lastMs), worstMs: Math.round(meetStats.worstMs), totalMs: Math.round(meetStats.totalMs), branches: meetStats.branches },
        spineWin: {
          windowed: windowedSpine,
          homeS: Math.round(homeS),
          pavedS: Math.round(pavedS),
          lo: Math.round(spineLo),
          hi: Math.round(spineHi),
          mainSt: mainSt.length,
          done: gradeUnits.find((u) => u.key === 'spine-window')?.done ?? null,
          eye: { x: Math.round(gradeEye.x), z: Math.round(gradeEye.z) },
          nearest: (() => { const n = nearestSpine(gradeEye.x, gradeEye.z); return { s: Math.round(n.s), dist: +n.dist.toFixed(1) } })(),
          vis: { base: roadBase.filter((o) => o.visible).length, holed: roadHoled.filter((o) => o.visible).length, skip: !!roadSkip },
        },
      }
    },
    spineAt,
    chains: () => {
      // the spine's tags are per segment; its middle stands for the whole for these numbers
      const mid = curveLen / 2
      const tg = segAt(mid)?.tags ?? {}
      return [
        { index: 0, id: String((manifest.spine as { id?: string } | undefined)?.id ?? manifest.slug), name: tg.name ?? 'spine', ref: tg.ref ?? null, length_m: curveLen, lanes: lanesAt(mid), twoWay: twoWayAt(mid), half: pavedHalfAt(mid), urban: urbanSpine, highway: tg.highway ?? null, at: spineAt },
        ...branchAts.map((b, i) => ({ index: i + 1, id: String(branchRaw[i].br.id), name: b.name, ref: b.ref, length_m: b.len, lanes: b.lanes, twoWay: b.twoWay, half: b.half, urban: b.urban, highway: b.highway, at: b.at })),
      ]
    },
    /**
     * Hide the baked road over these stations, and rebuild it.
     *
     * The seam for stunt fixtures. Passing null puts the whole road back, which is what happens
     * when the last fixture on a site is deleted.
     */
    setSceneryClear: (polys: [number, number][][]) => {
      clearPolys = polys ?? []
      // the colliders go at once; the visible trees follow on the next replant, which this asks for
      reindexTrees()
      replantNow()
    },
    sceneryCleared: clearedAt,
    setRoadSkip: (fn: ((chain: number, s: number) => boolean) | null) => {
      roadSkip = fn
      buildRoads()
    },
    setImagery: (on) => {
      // A tile's map is its own — streamed 1 m NAIP, or the overview standing in until it lands —
      // so turning imagery off clears them all and turning it back on restores what each had.
      for (const m of terrainMats) {
        if (!on) m.map = null
        else if (m === terrainMat) m.map = imagery
        // a tile: its own streamed texture if resident, else its placeholder (the overview through
        // uv1), else bare — never the raw overview, which the first cut of this handed out and
        // which put the whole site's photo on every tile the overview did not reach
        else m.map = (m.userData.own as THREE.Texture | undefined) ?? (m.userData.placeholder as THREE.Texture | null) ?? null
        m.color.copy(on && m.map ? WHITE : bare)
        m.needsUpdate = true
      }
    },
    setWire: (on) => {
      for (const m of terrainMats) m.wireframe = on
    },
    /** the canopy blanket is built on the first tick, not on load — see `makeCanopy` */
    setCanopy: (on) => {
      if (on && !canopy && makeCanopy) canopy = makeCanopy()
      if (canopy) canopy.visible = on
      return canopy
    },
  }
}

export function describe(st: Structure): string {
  const span = `${st.s_start.toFixed(0)}–${st.s_end.toFixed(0)} m (${st.length_m} m)`
  if (st.kind === 'bridge') return `bridge we are on, ${span}, deck ${st.height_above_ground_m ?? '?'} m above the ground below`
  if (st.kind === 'gantry') return `gantry, ${span}, ${st.clearance_m ?? '?'} m clearance`
  return `overpass, ${span}, ${st.clearance_m ?? '?'} m clearance (deck at ${st.deck_z_min ?? '?'} m)`
}

/** Stable 0..1 hash of a site-frame position, for density thinning. */
function hash2(x: number, y: number): number {
  let h = (Math.floor(x * 4) * 73856093) ^ (Math.floor(y * 4) * 19349663)
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

function cutHorizon(geo: THREE.BufferGeometry, demBbox: [number, number, number, number], cell: number, heightAt: (x: number, y: number) => number, covered?: (x: number, y: number) => boolean) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const [x0, y0, x1, y1] = demBbox
  // A road-band site's near terrain fills its whole bbox, so "inside" is that rectangle. A tiled
  // NETWORK is different twice over: the hull is mostly empty, so cutting it whole would punch
  // holes in the horizon between the road bands, and the same cut is used again to take the 8 m
  // overview out from under the 2 m tiles. Both cases are "wherever this other surface covers".
  const inside = covered ?? ((x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1)
  const removed = new Uint8Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = -pos.getZ(i) // site frame
    if (!inside(x, y)) continue
    // deep = this point and its neighbourhood are covered, so no rim of the finer surface is close
    // enough for the coarse one to show through
    const d = cell * 1.5
    const deep = inside(x - d, y) && inside(x + d, y) && inside(x, y - d) && inside(x, y + d)
    if (deep) removed[i] = 1
    else pos.setY(i, heightAt(x, y) - 3.0)
  }
  const idx = geo.getIndex()!
  const keep: number[] = []
  for (let t = 0; t < idx.count; t += 3) {
    const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2)
    if (removed[a] || removed[b] || removed[c]) continue
    keep.push(a, b, c)
  }
  geo.setIndex(keep)
  pos.needsUpdate = true
  geo.computeVertexNormals()
}

/** Free the GPU side of a subtree (geometry only: materials are shared surface sets). */
function disposeDeep(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh
    if (m.geometry) m.geometry.dispose()
  })
}
