import { GiPass, giMover, installGiChunks } from './visuals/ssgi'
import { installLightGridChunks, lightGrid } from './visuals/lightgrid'
import { installSettledChunks } from './visuals/settled'
import { installUpkeepChunks, setUpkeepAmounts } from './visuals/upkeep'
import { UPKEEP, UPKEEP_DEFAULT, UpkeepAsk, resolveUpkeep } from './world/upkeep'
// game viewer: look at what bake baked, from above and from the driver's seat.
import { tickPavement } from './visuals/pavement'
import { SunCascades, installCascadeChunks } from './visuals/csm'
import { CloudVeilPass, Clouds } from './visuals/clouds'
import { WeatherSystem, weatherLabel } from './weather/system'
import { LightningShow } from './visuals/lightning'
import { tickBreeze } from './visuals/breeze'
import { loadClimate } from './world/climate'
import { AirTraffic } from './flights/traffic'
import { FLIGHTS, flightsLabel } from './flights/system'
import { balanceUniform, gradeUniform, installFilmCurve, setBalance, setGrade, setPunch } from './visuals/filmcurve'
import { airAbove, computeSky, dipAt, luminance, SKY_H, SKY_W, type SkyModel } from './visuals/atmosphere'
import { fallingAt, overcast, shutOff } from './weather/relations'
import { setSceneLight, setSceneShadow } from './visuals/scenelight'
import { registerBridgeContext, startDevBridge } from 'virtual:dev-bridge'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { carKind, parkedNear, parkedWithin, returnParked, setBeside, takeParked, tickParkedCars, type ParkedCar, type ParkedSpot } from './world/parkedcars'
import { buildSite, describe, type Site } from './world/scene'
import { buildPhysics, type WorldPhysics } from './game/world/physics'
import { fetchStuntDoc, makeStuntWorld, type StuntWorld } from './game/stunt/stuntworld'
import type { StuntDoc } from './game/stunt/stunts'
import { loadRaceWorld, type RaceWorld } from './game/race/raceworld'
import { nextGate } from './game/race/racerun'
import { PerfMeter, short } from './game/session/perf'
import { ktx2Loader } from './assets/textures'
import { GpuProfiler } from './game/session/gpuprofile'
import { assistAt, lookAhead, pullFor } from './game/stunt/stuntassist'
import { PerfHud } from './ui/perfhud'
import { LightPanel } from './ui/lightpanel'
import type { LightEntry, LightFamily, LightReport } from './ui/lightreport'
import { RapierCar } from './game/vehicle/rapiercar'
import { assetsvc } from './assets/assetsvc'
import { defaultVehicle, frontShare, toDriveProfile, vmaxFromProfile, type VehicleDoc } from './game/vehicle/vehicles'
import { loadCarModel, type CarModel } from './game/vehicle/carmodel'
import { Car, type CarInput, type DrivableCar } from './game/vehicle/car'
import { EngineSound, spawnPlayerEngine } from './game/vehicle/enginesound'
import { ActorWorld } from './game/actors/actorworld'
import { Transform } from './game/actors/actors'
import { flood, retro } from './visuals/retro'
import { SiteSearch } from './game/move/search'

/** 16-point compass, indexed by bearing/22.5 — N at 0, clockwise through E. */
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
import { FlyControls } from './game/move/fly'
import { Person } from './game/modes/figures'
import { ModePlayer } from './game/modes/player'
import { STILL, modeState, type Intent, type ModeState } from './game/modes/motion'
import { type ModeEvent, ModeEvents, type ModePlace, type ModesApi } from './game/modes/api'
import { StoodCars } from './game/vehicle/stoodcars'
import { LeftVehicles, STEP_OFF, apart, besideRoom, nearestRide, overSide, type Box, type Ride, type RideSource } from './game/modes/rides'
import { LampRig } from './game/vehicle/lamprig'
import { LightSwitch } from './game/vehicle/lightswitch'
import { driveStreetCar, isStreetCar, streetCarKey, streetCarOf } from './game/traffic/streetcar'
import type { Visitor } from './world/interiors/interiors'
import { isMode, modeIds, modeNow, modeRow, nextMode, offeredModes, wasFirst, type LampPlace, type ModeId } from './game/modes/registry'
import { keyLabel, padBindingLabel } from '@apex/engine/input/bindings'
import { Passersby } from './game/npc/passersby'
import { PeopleLayer, type PlayerBody } from './game/npc/npclayer'
import type { Mover as Passing } from './game/npc/crowd'
import { loadPeople } from './game/npc/npcspecs'
import type { Field } from './game/powers/powers'
import { loadPickups } from './game/powers/pickups'
import { placesOf } from './game/session/siteplaces'
import { PowersLayer } from './game/powers/powerslayer'
import { weaponPresetDoc } from './game/combat/weaponpresets'
import { waterRoom, type From } from './game/modes/place'
import { RidingEngine, type EngineLoad } from './game/vehicle/riding'
import { BoatSound } from './game/modes/boatsound'
import { Moorings, mooredKinds } from './game/modes/moorings'
import { VEHICLES } from './game/vehicles/library'
import { carBody, type CarBody } from './game/vehicles/cars'
import { Ridden, hooksOf } from './game/vehicles/hooks'
import { isBuild, openLibraryVehicles, openWorldVehicles } from './game/vehicles/store'
import { openTryout } from './game/vehicles/tryout'
import { Wake } from './game/modes/wake'
import { neverMirrored } from './visuals/unmirrored'
import { HoldSign, ModeName, RidePrompt } from './ui/modename'
import { ProgramMenuView } from './ui/programmenuview'
import { isPlace, type Landing } from './game/map/route'
import { FirmGround, floorBelow, type GroundHere } from './game/world/firmground'
import { GameMap } from './game/map/gamemap'
import { jobMarks } from './game/map/jobmarks'
import type { MapMark } from './game/map/mapink'
import { siteProjector } from './game/move/siteproj'
import { Sky } from './visuals/sky'
import { skyView } from './visuals/skyglow'
import { SkyByHeight, skyMoved, starsByDay } from './visuals/altitude'
import { Stars } from './visuals/stars'
import { MilkyWay } from './visuals/milkyway'
import { applyLevel, loadLevel, type LevelPlacement } from './game/world/level'
import { TrafficLayer, type TrafficSpec, type TrafficCrashEvent, type TrafficHitEvent } from './game/traffic/trafficlayer'
import { LooseCars, type Mover } from './game/traffic/loosecars'
import { FixtureLayer, loadFixtures, settingsOf, type FixtureDoc } from './game/world/fixtures'
import { EMPTY_POINTS, loadPoints, startOf, type Point, type PointsDoc } from './game/world/points'
import { ZoneMarks } from './game/world/markers'
import { AvatarBeacon } from './game/world/beacon'
import { setDetail } from './lod/simplify'
import { releaseCopies } from './visuals/release'
import { DETAILS, applyDetail, type Detail } from './game/session/detail'
import { Governor, startingDetail } from './game/session/governor'
import { TestRig } from './game/session/testrig'
import { setWakeLock, wakeLockState } from './game/session/wakelock'
import { easeIdle } from './world/buildqueue'
import { frameIdle, setFrameIdle, setStreamScale, streamScale } from './world/streamscale'
import { sliceStats } from './world/budget'
import { MissileLayer } from './game/combat/missiles'
import { GunLayer, builtinGun as aircraftGun, builtinMissile, mountWeapons, type Mounted } from './game/combat/weaponfx'
import { dentObject, flushDents, repairObject } from './game/vehicle/dents'
import { GameRun, type GameDef, type FinishResult, type FinishShow, type ModelHost, type ModelPose, type ObjectiveItem, type ProgramHost, type TrafficHitInfo, type WeaponTuning } from './game/session/program'
import { loadSpawnCatalog } from './assets/catalogmerge'
import { loadZones } from './editor/store/zonestore'
import type { ZoneDoc } from './game/world/zones'
import { defaultShow, formatAmount } from './game/session/finish'
import { FinishView, type FinishButton } from './ui/finishscreen'
import { loadGameModule } from './game/session/programload'
import { GAMES, builtinGame, isBuiltin } from './game/session/builtin'
import { composerTarget, createRenderer, depthRequestFromURL } from '@apex/engine/render/depth'
import { PROFILES, profile as driveProfile, type DriveProfile } from '@apex/engine/physics/profiles'
import { buildPlacements, fitModel, loadAssetModel, loadCatalog, type CatalogEntry } from './world/placements'
import { timeControls } from './ui/timecontrols'
import { celestialToWorld, julianDate, moonPosition, radecToVec } from './visuals/celestial'
import * as T from './tuning'
import { setLodView } from './flora/lodmath'
import { linearShadowDepth, setWetStreak, tickShading, type WetMark } from './visuals/shading'
import { renderWaterReflection } from './visuals/waterReflect'
import { streamMirror } from './visuals/streamMirror'
import { tickWaterProbes } from './visuals/waterProbes'
import { ageCarProbe, carProbeStats, tickCarProbe } from './visuals/carProbe'
import { ProbeSet } from './visuals/probeset'
import { TUNE_TABS } from './tuning'
import { applySiteTuning, clearSiteTuning, saveSiteTuning } from './world/sitetuning'
import { Presets, resolve, worldKnobs } from './game/session/presets'
import { loadPresets, savePresets } from './game/session/presetstore'

import { DATA_BASE, VIEW_FAR, fetchJSON, type IndexEntry, type Manifest, type Structure, type Crossing } from './world/site'
import { LOOK, SEASONS, type Season } from './visuals/season'
import { plantDay } from './flora/phenology'
import { plantUniforms } from './flora/plantmaterial'
import { STYLE, styled, isStyle, type Style } from './visuals/style'
import { setRelief, relief, clampRelief, spineDatum, reliefManifest } from './visuals/relief'
import { WorldClock, sunMoment, sunPosition, sunVector } from './visuals/sun'
import { placeZone } from './visuals/placezone'
import { readClockPin, saveClockPin, shortDate } from './visuals/clockpin'
import { SplatField, attachmentsFor } from './visuals/splats'
import { antialiasFor, bootSlug, noteCaptureAttached, postAAFor } from './visuals/render'
import * as url from './url'
import { GpuChoice, type Drawer } from './gpu/choice'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ToneOutputPass } from './visuals/localtone'
import { sceneSize, setSceneSize } from './visuals/scenesize'
import { setLampPixel } from './visuals/steadylamp'
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js'
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { SSRPass } from './visuals/ssr'
import { openGpu } from './gpu/open'
import { alone, warmup } from './gpu/warmup'
import { glassUniforms, installGlossChunk } from './visuals/gloss'
import { setPuddles } from './visuals/puddles'
import { setWindowKnobs, setWindowNight } from './visuals/windows'
import { installAerialFog, setAerialFog, setAerialSky } from './visuals/aerialfog'
import { setFacadeProc } from './visuals/facadeproc'
import { rasteriseEnvelope, splatMaskUniforms } from './visuals/splatmask'
import { Attribution } from './world/attribution'
import { loadSiteTuning } from './world/sitetuning'
import { TREE_BUDGET } from './world/treebudget'
import { fallingOf, lookOf, WEATHER, WEATHER_ALSO, WEATHERS, type Weather } from './visuals/weather'
import { ViewerUI, restoreTheme, perfWanted, setPerfWanted } from './ui/viewer'
import { TuneUI } from './ui/tune'
import { installShellKeys, toast, status, clearStatus } from './ui/shell'
import { LAYER_GROUPS, setTheme } from './ui/viewer'
import { aaMode, setAAMode, type AAMode } from './visuals/render'
import { STYLES } from './visuals/style'
import { settleLook } from './game/session/looksettle'
import { SpeedFeel } from './game/move/speedfeel'
import { modeHint } from './ui/modehints'
import { Heaps, Mouth, TALL, WIDE, biteForce, biteHarm, biteReach, heapSize, muzzleOf, type Aim } from './game/modes/mouth'
import { HeapsMesh } from './game/modes/heapsmesh'
import { FIGHT_ACTIONS, GameSettings, SCHEME_ACTIONS, MODE_ACTIONS, POWER_ACTIONS, engineGain, sfxGain, type Action } from './game/session/gamesettings'
import { GameInput, MENU_CONTROLS } from './game/move/gameinput'
import { chaseLook, tiltUp, upLimit, LOWEST } from './game/move/chaselook'
import { ArmOut, sidearm, type WorldArms } from './game/powers/armout'
import { heldOf } from './game/npc/held'
import { DoorButton, doorOrBlow, inFight } from './game/move/doorbutton'
import { NEW_HOLD_S, Spares, newSpot, type Spot } from './game/move/newcar'
import { BARE, CarGear, GEAR_HOLD_S, GEAR_REACH, gearRows } from './game/modes/gear'
import { ProgramMenus } from './game/session/programmenu'
import { GamePolicy, resolveUiMode, type HudPart, type UiMode } from './game/session/gamepolicy'
import { GameHud, type Waypoint } from './ui/gamehud'
import { markIcon, modeIcon } from './ui/gamepics'
import { GameMenu, clock as clockText, namePlaces, placeName } from './ui/gamemenu'
import { UiSound } from './ui/uisound'
import { Sfx } from './game/audio/sfx'
import { checkPage, isUnattended, onPageState } from './world/pageactive'
import type { WeaponDoc } from './game/combat/weapons'
import { crashSlot, type SoundOverrides } from './game/audio/soundbank'
import { carFacts, CarSounds, lockOf } from './game/audio/carsounds'
import { PassingSounds } from './game/audio/passing'
import { breakRate, breakSlot, RocketSounds } from './game/audio/things'
import { doorsOf, hornOf, rideFacts, rideKind, RideSounds, VOICES } from './game/audio/ride'
import { groundKind } from './game/audio/ground'
import { Feet, feetFacts, footGround, gaitOf, legsOf, underfoot, type Underfoot } from './game/audio/feet'
import { windAt } from './weather/state'
import { seasonOf } from './game/audio/surroundings'
import { clapOf, roadPoints, WorldSounds, type Flying, type Standing } from './game/audio/worldsounds'
import { downloadJSON, readJSONFile } from './ui/files'

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!

/*
 * THE ADDRESS IS `/#world?k=v&flag` AND NOTHING ELSE (url.ts). A hash typed into the bar (or a
 * probe's `goto` to this page with another hash) loads it: with the options in the hash, a change
 * to them is no longer a navigation by itself. The page's own writes are `replaceState`, which
 * never fires `hashchange`.
 */
addEventListener('hashchange', () => location.reload())

/*
 * WHEN THE PAGE IS LEFT, IT IS GONE. A browser keeps the last six pages of a tab alive for the Back
 * button, worlds and all: 1.3 GB each, in ONE heap with the page on the screen. A few trips between the
 * title page and the maps and it was past its limit, collecting garbage for 0.3 s out of every 0.7
 * (measured 2026-12-26: 7.7 GB). A kept page that is sent a message is let go, so a new one says it is
 * here; a page that is open in another tab hears it too, and takes no notice.
 */
{
  const here = new BroadcastChannel('piedmont-page')
  here.onmessage = () => {}
  here.postMessage('here')
}

const canvas = $<HTMLCanvasElement>('#gl')
// MSAA is a CONTEXT attribute, so it is decided here and nowhere else: it cannot be
// toggled on a live renderer. See render.ts for why a capture makes it expensive and
// why turning it off makes the grass sparkle.
const antialias = antialiasFor(bootSlug())
plantUniforms.uPlantSamples.value = antialias ? 4 : 1
/*
 * THE DEPTH BUFFER DECIDES WHETHER EARLY-Z EXISTS. three's logarithmic depth buffer writes
 * gl_FragDepth in every fragment shader, and a shader that writes depth cannot be depth-tested
 * before it runs: every overdrawn fragment — each leaf behind a leaf, the ground under the road,
 * a car behind a car — is shaded in full and then thrown away. Measured at Ultra on Rich's
 * 2560 × 1323 (2026-10-08): flat-shading everything saved 8–12 of ~16 ms, trees alone 4.8, and a
 * depth pre-pass had "made it worse" — because nothing could be rejected early.
 *
 * A REVERSED float depth buffer (`?depth=reversed`, three's `reversedDepthBuffer`, EXT_clip_control)
 * keeps the precision across 60 km without touching gl_FragDepth, so early-Z is back. The post
 * composer's render target carries a FloatType depth texture for it (a 24-bit fixed-point buffer
 * reversed is no more precise than it was forwards). Shadow maps, the mirror and the probes keep
 * their own buffers. THE DEFAULT since 2026-10-09 (Rich played a level through on it: GPU p50
 * 18 → 7.6 ms at Ultra, nothing wrong on screen); `?depth=log` is the old path, for an A/B.
 *
 * Where EXT_clip_control is missing (an old driver, some software GL) three would quietly draw with a
 * plain forward 24-bit buffer — 60 km of z-fighting — so the extension is asked for FIRST, on a
 * throwaway context, and the logarithmic path is kept where it is not there.
 *
 * All of that now lives in the engine (@apex/engine/render/depth, 2026-10-10: Rich, "make sure these
 * make it into the main game engine used by the other games"): the probe, the choice, the sorts.
 */
// the fog chunks are replaced before the first program is built (visuals/aerialfog.ts)
installAerialFog()
// the sun's shadow cascades and the film curve are chunk edits too (visuals/csm.ts, filmcurve.ts)
installCascadeChunks()
installFilmCurve()
installLightGridChunks()
installSettledChunks()
installUpkeepChunks()
installGiChunks()
installGlossChunk()
// the player's settings, here because one of them says what the world is drawn with
const settings = new GameSettings()
// WebGPU under the same renderer (gpu/gl.ts): Display > Renderer, or `#world?gpu` and `?gpu=off` for one page.
// Where there is none, or it will not start, or it was lost, WebGL as ever (gpu/choice.ts)
const drawer = new GpuChoice(typeof sessionStorage === 'undefined' ? null : sessionStorage)
const gpu = drawer.wants(settings.data.renderer, url.param('gpu')) ? await openGpu(canvas, { alpha: false, antialias, depth: true, stencil: false }) : null
if (gpu) {
  drawer.starting()
  releaseCopies(true)
  gpu.onShown = () => drawer.started()
  // left while it was loading is not a failure; left after half a minute of nothing is
  addEventListener('pagehide', () => { if (performance.now() < 30_000) drawer.started() })
  if (url.param('gpu') === 'blind') gpu.blind = true
  gpu.onLost = (why) => {
    drawer.failed(why)
    if (url.param('gpu') === null) location.reload()
  }
}
const { renderer } = createRenderer({
  canvas,
  ...(gpu ? { context: gpu as unknown as WebGL2RenderingContext, clipControl: () => true } : {}),
  antialias,
  // #world?depth=log (or reversed, standard) for an A/B; anything else is auto
  depthMode: depthRequestFromURL(url.query()) ?? 'auto',
  fallback: 'log',
  label: 'piedmont',
})
/*
 * THREE REVERSES THE WHOLE RENDER LIST under a reversed depth buffer — renderOrder and all — so
 * the sky dome's renderOrder −1000 drew LAST and, depth test off, painted over the world (the
 * sky-only frame, 2026-10-08). `createRenderer` installs the comparators that sort every key the
 * opposite way, so three's reverse() lands the list in the order it should have been.
 */
// Asking a shader whether it compiled waits until it has: 60 ms and more each time something new comes
// into view. Asked where somebody is there to read the answer.
renderer.debug.checkShaderErrors = !import.meta.env.PROD || url.param('ui') === 'dev'
renderer.setPixelRatio(Math.min(2, devicePixelRatio))
// which compressed pictures the GPU takes: asked now, for asked in the middle of a drive the answer waits for the GPU (0.7 s in DC)
ktx2Loader(renderer)
const scene = new THREE.Scene()
scene.background = new THREE.Color(0xbfd2ea)
scene.fog = new THREE.FogExp2(0xbfd2ea, 0.000018)
const camera = new THREE.PerspectiveCamera(60, 1, 0.5, VIEW_FAR)
const orbit = new OrbitControls(camera, canvas)
orbit.enableDamping = true
// You can look UP. The half-circle limit stopped the camera dropping below the target's own
// plane, which also meant the sky above the horizon was unreachable — no use at all now that
// there is a sun arc, a sunset and a sky full of stars to look at (2026-09-26).
orbit.maxPolarAngle = Math.PI - 0.05

const ambient = new THREE.HemisphereLight(0xe9eef2, 0x7a6a50, 0.75)
ambient.userData.family = 'ambient' // the lighting panel's per-light dump reads this
scene.add(ambient)
const sun = new THREE.DirectionalLight(0xfff0d8, 2.0)
sun.position.set(-3000, 4000, 2500)
sun.userData.family = 'sun'
scene.add(sun)
// A high sun on a flat road barely changes N·L, so the albedo and the height map only show when
// the light rakes — sunset, or the headlights. This one stays at 22° on the real sun's bearing
// and does not cast: it is there to read the surface, not to throw a second set of shadows.
const rake = new THREE.DirectionalLight(0xfff0d8, 0)
rake.position.set(-3000, 1600, 2500)
rake.userData.family = 'rake'
scene.add(rake)
const lastSunDir = new THREE.Vector3(-3000, 4000, 2500).normalize()
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
sun.castShadow = true
/** the sun's shadow, four boxes round the eye in one map (visuals/csm.ts) */
const cascades = new SunCascades(renderer, sun, camera)
scene.add(sun.target)
// the dome behind everything; `scene.background` stays as the colour under it for the one frame
// before the shader compiles and for anything that reads it
const skyDome = new Sky()
scene.add(skyDome.mesh)
/** clouds with height, drawn from the weather's state (visuals/clouds.ts) */
const clouds = new Clouds(scene, camera, skyDome.u)
/** lightning and thunder from the weather's cells (visuals/lightning.ts) */
const lightning = new LightningShow()
scene.add(lightning.mesh)
const calm = matchMedia('(prefers-reduced-motion: reduce)')
let cloudVeil: CloudVeilPass | null = null
/** the weather's state over the eye, from a preset or the simulation (src/weather) */
const weather = new WeatherSystem()
/** the aircraft over the map, real or simulated (src/flights) */
const flights = new AirTraffic(scene)
const flightsChoice = { get: (): string => FLIGHTS[Math.round(T.FLIGHTS)] ?? 'off', set: (v: string) => { tuneKey('FLIGHTS')?.set(Math.max(0, (FLIGHTS as string[]).indexOf(v))); onTuneChange() } }
/** how grey and how hazy it was when the sky was last worked out */
const weatherShown = { grey: 0, visibility: 1 }

let site: Site | null = null
/** the last TRAFFIC_DENSITY the tune surface saw, so a rebuild only happens when that knob moved */
let lastDensityKnob = Number.NaN
let lastRoamKnob = ''
const roamKey = () => `${T.TRAFFIC_ROAM}|${T.TRAFFIC_ROAM_MAX}`
/** are there cars about in a world whose level asks for none? */
const anyTraffic = () => T.TRAFFIC_DENSITY > 0 || (T.TRAFFIC_ROAM > 0 && T.TRAFFIC_ROAM_MAX > 0)
/**
 * The physics world, when `PHYS_ENABLED` is on — null otherwise, and null is the honest answer
 * rather than a live-looking object that simulates nothing (see physics.ts).
 */
let physics: WorldPhysics | null = null
/** holds the player after a jump until the ground is solid, and tells when they are under it */
const firm = new FirmGround()
/** this site's stunt fixtures, read before the physics so it knows whether it is needed */
let stuntDoc: StuntDoc | null = null
/** the world's loops and corkscrews, when it has any — for a probe and for a program */
let stuntWorld: StuntWorld | null = null
/** its circuits and stages, with the throbbers you drive into to start one */
let raceWorld: RaceWorld | null = null
/** the last race banner shown, so the same line is not re-posted every frame */
let lastRaceBanner: string | null = null
let minimap: GameMap | null = null
/**
 * The real sky, once loaded: 9,096 catalogue stars as one Points object turned by one matrix.
 *
 * Null until the asset arrives, and null for ever if it does not — in which case the dome's own
 * procedural stars stay on, which is a night sky rather than a crash.
 */
let stars: Stars | null = null
/**
 * And the galaxy they sit in: a real 4096 x 2048 image of it, on the same sphere and turned by
 * the same matrix. Null when the asset is absent, which is a sky with stars and no band in it.
 */
let galaxy: MilkyWay | null = null
/** what `applySky` last worked out, so the per-frame star turn matches the dome exactly */
let skyNight = 0
let skyCover = 0
/**
 * The iris: driving into a low sun, an eye or a camera stops down, and the road keeps its colour
 * instead of going to sand. Follows the view over about half a second, both ways.
 */
let irisAt = 0
let iris = 1
const irisView = new THREE.Vector3()
function sunStop(): number {
  camera.getWorldDirection(irisView)
  const facing = THREE.MathUtils.smoothstep(irisView.dot(lastSunDir), 0.35, 0.97)
  const low = 1 - THREE.MathUtils.smoothstep(lastSunDir.y, 0.25, 0.62)
  const want = 1 - 0.42 * facing * low * (1 - skyNight) * (1 - 0.7 * skyCover)
  const now = performance.now()
  const dt = Math.min(0.25, (now - irisAt) / 1000)
  irisAt = now
  iris += (want - iris) * (1 - Math.exp(-dt / 0.45))
  return iris
}
/** captured worlds attached to this site (splats.ts) */
let splats: SplatField[] = []
/**
 * A probe's direct hold on the seam's strength.
 *
 * Going through the knob would work and would also `retune()` — re-seeding the grass and
 * re-picking the trees between the two frames a difference image is comparing, so the measurement
 * would be of the vegetation rather than of the seam. Four rounds of exactly that were spent on
 * the splat depth test in September. This writes the uniform and nothing else.
 */
let splatFadeOverride: number | null = null
/** the seam: where a capture has taken over, as a texture the built world's shaders sample */
const splatMask = splatMaskUniforms()
let splatCover: { w: number; h: number; covered: number; segments: number } | null = null
/** the credits line: two of the sources require it, the rest deserve it */
const attribution = new Attribution(document.body)
flights.onCredit = (source) => attribution.live(source)

/**
 * THE WORLD'S CLOCK. It starts at the real now and keeps up with it (sun.ts WorldClock), so a
 * session opens at today's light without anyone choosing anything; the date and time controls move
 * an OFFSET from real time rather than an absolute instant, which is what lets a world left paused
 * yesterday still open on today. TIME_RATE is how fast it runs.
 */
const worldClock = new WorldClock()

/*
 * GAME MODE. Rich, 2026-09-30: "a game mode that is the default deployment style" — no bar, no
 * picker, no search box, no readout, no corner buttons; a HUD in the lower left and an Escape
 * menu instead, with the developer view an option in that menu. The pieces:
 *
 *   gamesettings.ts   the PLAYER's settings — bindings, volumes, rumble, units, which view
 *   gamepolicy.ts     what a PROGRAM allows — the developer view, the map teleport, the transport
 *                     switch, and which settings tabs and controls are shown at all
 *   gameinput.ts      keys and the gamepad → pedals, sticks, menu edges; haptics
 *   ui/gamehud.ts     the widget in the corner
 *   ui/gamemenu.ts    the Escape menu, on the engine's MenuStack (Turbo Radrun's)
 *
 * `?ui=game` and `?ui=dev` override everything; otherwise the player's choice, else a production
 * build is a game and the dev server is a workbench (`resolveUiMode`).
 */
const policy = new GamePolicy()
const input = new GameInput(settings.data.keys, settings.data.pad)
input.attach(window)
const sounds = new UiSound()
/**
 * THE SAMPLED EFFECTS: tyres, crashes, guns, missiles — the bank under public/sounds, placed in
 * the world (game/audio/sfx.ts). Its context is made from the same gesture as the engine's.
 */
const sfx = new Sfx()
void sfx.loadBank('/sounds/bank.json', (id, file) => assetsvc.fileUrl(id, `sounds/${file}`))
/** the player's car against the road (game/audio/carsounds.ts), and what it is told each frame */
const carSounds = new CarSounds(sfx)
const heardCar = carFacts()
/** and the rest of what one hears of what one is in: the road, the air, the springs, blades, wings (game/audio/ride.ts) */
const rideSounds = new RideSounds(sfx), heardRide = rideFacts()
/** the traffic going by, the rockets in the air */
const passers = new PassingSounds(sfx), rocketSounds = new RocketSounds(sfx), inTheWay = { x: 0, z: 0, speed: 0 }
/** the trees, the weather, the water, the town and the sky as they sound from where the camera is */
const worldSounds = new WorldSounds(sfx)
const feet = new Feet(sfx), heardFeet = feetFacts(), heardGround = footGround()
/** the air traffic, as sound asks for it */
const overhead = (): Iterable<Flying> => flights.system.shown.values()
/** what lightning.ts plays its thunder through: a recorded clap, or its own */
const thunderer = { sound: sfx.sound.bind(sfx), clap: clapOf(sfx) }
/** the ground in three's frame, for feet: the map's answers, and the floor of a house */
function footing(x: number, z: number, y: number): Underfoot {
  const g = heardGround
  if (!site) return 'concrete'
  g.ground = groundKind(site, x, z)
  g.wet = site.weather.wetness; g.snow = site.weather.settled
  const w = site.waterAt(x, z)
  g.boards = (!!w && !w.under && y > w.y + 0.25) || site.insideBuilding(x, z, 0.01)
  g.trees = g.ground === 'grass' ? site.treesNear(x, z, 6).length : 0
  g.autumn = season === 'autumn'
  g.sea = worldSounds.survey.water[4].d
  return underfoot(g)
}
/** what comes off as it is hit, at most a few a second: a blast in a row of signs is one crash and not thirty */
let brokenAt = 0
function hearBreaks(p: WorldPhysics): void {
  p.onBroken((kind, kg, at) => {
    const now = performance.now()
    if (now - brokenAt < 70) return
    brokenAt = now
    sfx.play(breakSlot(kind), { at: { x: at.x, y: at.y, z: at.z }, rate: breakRate(kg), gain: 0.9 })
    // a lamp has its glass
    if (/lamp|signal/.test(kind)) sfx.play('break.glass', { at: { x: at.x, y: at.y, z: at.z }, gain: 0.5 })
  })
}
/** once a frame: the traffic and the rockets */
function tickPassing(dt: number): void {
  const car = drive.on ? drive.car : null
  if (car) { inTheWay.x = car.pos.x; inTheWay.z = car.pos.z; inTheWay.speed = car.speed }
  passers.tick(paused ? 0 : dt, paused ? null : traffic, camera.position, site?.weather.wetness ?? 0, car ? inTheWay : null)
  rocketSounds.tick(paused ? null : missiles?.eachFlying ?? null)
}
/** once a frame: what one is in, against the road, the air or the water */
function tickRideSounds(dt: number): void {
  const car = drive.on ? drive.car : null, on = !car && me?.held && me.row ? me : null, f = heardRide, s = site
  if (paused || !s || !(car || on)) { rideSounds.tick(dt, null); return }
  if (car) {
    f.kind = 'car'; f.speed = car.speed; f.air = Math.abs(car.speed); f.tonnes = heardCar.tonnes
    f.down = heardCar.down; f.brake = drive.input.brake; f.effort = drive.input.throttle; f.parked = false
    f.climb = dt > 0 ? (car.pos.y - f.at.y) / dt : 0
    f.at.x = car.pos.x; f.at.y = car.pos.y; f.at.z = car.pos.z
    f.sounds = playerVehicle?.sounds
  } else {
    const st = on!.state, row = on!.row!
    f.kind = on!.afoot ? 'body' : rideKind(row.motion, row.mass)
    f.speed = st.speed; f.air = Math.hypot(st.vel.x, st.vel.y, st.vel.z); f.tonnes = row.mass / 1000
    f.down = st.grounded || (f.kind === 'body' && st.wet) ? 1 : 0; f.effort = st.effort; f.parked = st.parked; f.phase = st.phase
    f.brake = st.effort < 0.05 && Math.abs(st.speed) > 0.2 ? 0.3 : 0
    f.climb = st.vel.y
    // a hull has nothing to scrape: there it is how hard it is thrown round
    f.scrape = f.kind === 'boat' ? Math.min(1, Math.abs(st.slide) / 5) : 0
    f.at.x = st.at.x; f.at.y = st.at.y; f.at.z = st.at.z
    f.sounds = row.sounds
  }
  f.ground = groundKind(s, f.at.x, f.at.z)
  f.wet = s.weather.wetness
  rideSounds.tick(dt, f)
  // faster than its own noise
  const over = on?.row?.roar && f.air > 340
  if (over && !supersonic) sfx.play('sonic.boom', { gain: 0.9 })
  supersonic = !!over
}
let supersonic = false
const riding = new RidingEngine()
const ridden: EngineLoad = { how: 'wheels', speed: 0, top: 1, effort: 0, free: false, parked: false }
let rode = false
/** once a frame, after the ride's own sounds: whose engine is heard, and how fast it turns. The car's revs are set where it is driven */
function tickEngine(dt: number): void {
  const row = !drive.on && me?.held ? me.row : null, own = row?.engine
  if (row && own) {
    if (!playerEngine) { playerEngine = spawnPlayerEngine(actors.world); engineSound.setVoiced(playerEngine) }
    if (!rode) { rode = true; riding.reset(); void engineSound.start() }
    engineSound.use(own.source)
    engineSound.setOff(false)
    if (paused) return
    const f = heardRide, m = row.motion, r = ridden
    r.how = f.kind === 'boat' ? 'boat' : f.kind === 'wing' ? 'wing' : f.kind === 'car' ? 'wheels' : 'rotor'
    r.speed = r.how === 'wing' ? f.air : f.speed; r.effort = f.effort; r.parked = f.parked
    r.free = r.how === 'boat' || r.how === 'wheels' ? f.down === 0 : false
    r.top = m && 'top' in m && typeof m.top === 'number' ? m.top : m?.model === 'air' ? Math.sqrt(m.craft.thrustN / Math.max(0.01, m.craft.drag)) : 30
    riding.tick(dt, r, own.idle, own.redline)
    Transform.x[playerEngine] = f.at.x; Transform.y[playerEngine] = -f.at.z; Transform.z[playerEngine] = f.at.y
    engineSound.sync(playerEngine, riding.rpm, riding.pedal)
    return
  }
  if (!playerEngine) return
  if (drive.on) { rode = false; const r = playerVehicle?.audio?.recipe; engineSound.use(r ?? null, r ? playerVehicle : null); engineSound.setOff(false) }
  // whoever gets off turns it off. A car one has left stands idling
  else if (rode) engineSound.setOff(true)
  else engineSound.coast(playerEngine, dt)
}
/** null: nobody is walking, and no door is his */
let wasHoused: boolean | null = null
/** a car's door, a boat's nothing: heard when somebody gets in or out */
function doorSound(id: ModeId, at: { x: number; y: number; z: number }, starts: boolean): void {
  const row = modeRow(id), d = doorsOf(rideKind(row.motion, row.mass), row.mass / 1000, /motorcycle|bike|atv/.test(id)), was = { x: at.x, y: at.y, z: at.z }
  if (!d) return
  sfx.play(d.open, { at: was, gain: 0.7, ref: 6 })
  setTimeout(() => { sfx.play(d.shut, { at: was, gain: 0.8, ref: 6 }) }, 620)
  if (starts) setTimeout(() => { if (drive.on) sfx.play('engine.start', { at: was, gain: 0.45, ref: 6, scopes: [playerVehicle?.sounds] }) }, 1250)
}
/** the horn, the bell, or whatever the animal has to say */
function soundHorn(): boolean {
  const id = drive.on ? carId : me?.held ? me.id : null
  if (!id) return false
  const row = modeRow(id), slot = VOICES[id] ?? hornOf(rideKind(row.motion, row.mass), (drive.on ? playerVehicle?.spec.mass ?? row.mass : row.mass) / 1000)
  if (!slot) return false
  const now = performance.now()
  if (now < hornFrom) return true
  hornFrom = now + 450
  const at = playerPos()
  sfx.play(slot, { at, ref: slot.startsWith('horn') ? 16 : 8, vary: 0.01, rate: drive.on && (playerVehicle?.spec.mass ?? row.mass) < 900 ? 1.15 : 1, scopes: [playerVehicle?.sounds, row.sounds] })
  if (drive.on) traffic?.startle(at, 12)
  return true
}
let hornFrom = 0
/** once a frame, when the ears are placed */
function tickWorldSounds(dt: number): void {
  const s = site, quiet = paused || !s
  const legs = me?.held && me.row?.motion ? legsOf(me.row.motion) : null
  if (quiet || !legs) feet.tick(null, footing)
  else {
    const f = heardFeet, st = me!.state, w = s.waterAt(st.at.x, st.at.z)
    f.phase = st.phase; f.speed = st.speed; f.up = st.vel.y; f.effort = st.effort; f.grounded = st.grounded; f.swims = st.wet
    f.depth = w && !w.under ? Math.max(0, w.y - st.at.y) : 0
    f.gait = gaitOf(legs, me!.row!.mass)
    f.at.x = st.at.x; f.at.y = st.at.y; f.at.z = st.at.z
    f.sounds = me!.row!.sounds
    feet.tick(f, footing)
  }
  const crowd = people.crowd
  if (!quiet && crowd?.list.length) feet.passing(crowd.list, camera.position, footing)
  if (!worldSounds.isDue(dt)) return
  const eye = camera.position, inside = drive.on && drive.car && drive.cockpit ? 1 : 0
  // walls and shut windows, when it is in a house; and its door, going in or out of it on foot
  const housed = !inside && s?.insideBuilding(eye.x, eye.z, 0.01) && eye.y < (s.groundAt(eye.x, eye.z) ?? eye.y) + s.buildingTall(eye.x, eye.z)
  const walks = !!me?.held && !!me.row?.boards
  if (walks && wasHoused !== null && !!housed !== wasHoused) sfx.play('door.house', { gain: 0.7 })
  wasHoused = walks ? !!housed : null
  sfx.muffle(inside || (housed ? 0.75 : 0))
  if (!quiet) {
    const f = worldSounds.facts, air = weather.air, [wx, wz] = windAt(air, 10), p = camera.position
    outsideNow()
    f.hour = outHour.h; f.sun = sunNow().el; f.season = outHour.season
    f.temperature = air.temperature; f.wind = Math.hypot(wx, wz)
    f.rain = air.rainKind === 'snow' ? 0 : air.rain * fallingAt(air, weather.cells, p.x, p.z, Math.max(0, p.y - clouds.ground))
    f.leaf = s.foliage()
    f.up = Math.max(0, p.y - (s.groundAt(p.x, p.z) ?? p.y))
    f.inside = inside
    f.people = 0
    if (crowd) for (const n of crowd.list) if (Math.abs(n.x - p.x) < 40 && Math.abs(n.y + p.z) < 40) f.people++
    f.rails = !!s.manifest.rail?.length
  }
  worldSounds.tick(quiet ? null : s, camera.position, overhead())
}
/**
 * The mounted weapons' own voices: a weapon build's `audio.fire` (the Weapons tab's Fire sound)
 * laid AHEAD of the vehicle's `sounds` for `gun.fire`, so a car that mounts a shotgun sounds like
 * one without the vehicle document having to say so twice. Filled when the player's vehicle is.
 */
let playerWeaponSounds: SoundOverrides | null = null
const uiParam = url.param('ui')
let uiMode: UiMode = resolveUiMode({ param: uiParam, stored: settings.data.ui, prod: import.meta.env.PROD })
/**
 * The view actually shown. `?ui=` decided where this page STARTED (`resolveUiMode`); after that
 * the Developer view toggle is the player's — a `?ui=game` link whose menu offered a toggle that
 * did nothing was the first thing the probe found. A program that has taken the developer view
 * away wins over the toggle, except for `?ui=dev`, which is the developer's own hatch into a
 * level that forbids it.
 */
function effectiveUiMode(): UiMode {
  if (!policy.developer && uiParam !== 'dev') return 'game'
  return uiMode
}

/** a fact for whoever is building the world; a player is not told how many hertz the physics runs at */
function devNote(message: string): void {
  if (document.body.classList.contains('game-mode')) console.info(message)
  else toast(message, 'info', 4000)
}

/** the clock, set by hand and remembered in this browser */
function setWorldTime(date: string, time: string): void {
  // another hour of the same day is no other season: only a date picked lets go of one picked by hand
  if (date !== worldClock.parts(siteZone()).date) { seasonPinned = false; letSeasonKnobGo() }
  worldClock.setLocal(siteZone(), date, time)
  saveClockPin({ follow: 'set', date, time }, realDate(), localStorage, sessionStorage)
  applySky(season, false)
}
/** the clock back to the date and time it really is there */
function followRealClock(): void {
  worldClock.home()
  saveClockPin({ follow: 'now' }, realDate(), localStorage, sessionStorage)
  applySky(season, false)
}
/** the date it really is at the place */
const realDate = (): string => new WorldClock().parts(siteZone()).date

// The interface. Built before anything else touches a tunable, because TuneUI's constructor
// restores this browser's saved knobs and everything downstream reads them as its starting value.
restoreTheme()
const tuneUI = new TuneUI({
  context: () => (captureStance() ?? {}) as Record<string, unknown>,
  onChange: () => onTuneChange(),
  onSaveSite: () => void doSaveSiteTuning(),
  onClearSite: () => void doClearSiteTuning(),
  presets: {
    presets: () => presets,
    slug: () => site?.manifest.slug ?? null,
    onChange: () => onTuneChange(),
    refresh: () => {}, // TuneUI supplies this: it owns the tab it has to rebuild
    save: async () => {
      const slug = site?.manifest.slug
      if (!slug || !presets) return
      try {
        const r = await savePresets(slug, presets.toDoc(slug))
        toast(`Saved ${r.count} preset${r.count === 1 ? '' : 's'} to ${placeName(slug)}`, 'ok', 6000)
      } catch (e) {
        toast(`presets: ${(e as Error).message}`, 'danger')
      }
    },
    exportDoc: () => {
      const slug = site?.manifest.slug
      if (!slug || !presets) return
      downloadJSON(`${slug}-presets.<envelope>.json`, presets.toDoc(slug))
    },
    importDoc: async () => {
      if (!presets) return
      const doc = await readJSONFile()
      if (!doc) return
      if (doc.kind !== 'piedmont-presets') return toast(`that file is a "${String(doc.kind ?? 'unknown')}", not a presets library`, 'warn', 5000)
      // MERGED, not replaced: importing somebody's dusk into a world that already has a midwinter
      // should give you both. Same id replaces, which is how you take an updated one.
      const r = presets.load(doc as never, { merge: true })
      for (const d of r.dropped) toast(`presets: ${d}`, 'warn', 5000)
      toast(`Imported ${r.loaded.length} preset${r.loaded.length === 1 ? '' : 's'}. Press Save to keep them`, 'ok', 6000)
    },
  },
  extras: {
    // the clock is not a slider: a date and a time, running, that you can also set
    'time of day': () =>
      timeControls({
        read: () => {
          const p = worldClock.parts(siteZone())
          return { date: p.date, time: p.time, offsetMs: worldClock.offsetMs, rate: T.TIME_RATE, weather: weather.source }
        },
        setLocal: setWorldTime,
        home: followRealClock,
      }).el,
  },
})
// Display ▸ Detail ▸ auto: the level this machine starts at, and what holds its frame rate after that
const pixels = new Governor()
/** what the live reflection capture draws */
const probeSet = new ProbeSet()
scene.add(probeSet.sheet)
const autoStart: Detail = (() => {
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return startingDetail({
    coarse: matchMedia('(pointer: coarse)').matches,
    short: Math.min(screen.width, screen.height),
    gpu: String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ''),
  })
})()
pixels.maxDrop = DETAILS.indexOf(autoStart)
/** the level `auto` is at now: the starting one, less what the Governor has given up */
let autoDetail: Detail = autoStart
const isAuto = () => (settings.data.detail ?? 'auto') === 'auto'
/** Display ▸ Reflections: the street in everything that shines, or the sky alone */
const mirrorsStreet = () => T.SSR > 0 && ((settings.data.reflections ?? 'auto') === 'auto' ? DETAILS.indexOf(detailNow()) >= 2 : settings.data.reflections === 'full')
const detailNow = (): Detail => (isAuto() ? autoDetail : (settings.data.detail as Detail))
// the saved Display ▸ Detail level, into the LOD knobs this browser has not overridden in the panel
applyDetail(tuneUI, detailNow(), false)
// a browser that saved SCREEN_WAKE_LOCK on gets its lock back at boot, not at the first retune
void setWakeLock(T.SCREEN_WAKE_LOCK > 0)

/** the time zone of the map on screen (visuals/placezone.ts); without a map, the viewer's */
let zoneOf: { lat: number; lon: number; zone: string } | null = null
function siteZone(): string {
  const a = site?.manifest.frame?.anchor, own = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (a?.lon === undefined) return own
  if (zoneOf?.lon !== a.lon || zoneOf.lat !== a.lat) zoneOf = { lat: a.lat, lon: a.lon, zone: placeZone(a.lat, a.lon, own) }
  return zoneOf.zone
}
const ui = new ViewerUI({
  drawer: { why: drawer.why, get: () => (gpu ? 'webgpu' : 'webgl'), set: chooseDrawer },
  // Post-process AA can be rebuilt in place; MSAA is a context attribute and needs a
  // new context, so that one and only that one reloads.
  onAAChange: () => {
    const slug = site?.manifest.slug ?? bootSlug()
    if (antialiasFor(slug) !== renderer.getContext().getContextAttributes()?.antialias) {
      url.navigate({ set: { aa: null } })
      return
    }
    buildPostAA(postAAFor(slug))
  },
  onSite: (slug) => {
    url.write({ slug })
    void loadSite(slug)
  },
  onSeasonByDate: () => seasonByDate(),
  onSeason: (s) => setSeason(s),
  onStyle: (s) => setStyle(s),
  onOpenLevel: (id) => {
    // a stage over a bare world opens in place; leaving one, or swapping one for another, is a
    // fresh page — a level is not unloadable in place, and a half-unloaded one is worse than a reload
    if (!id || level) { url.navigate({ set: { level: id || null } }); return }
    url.write({ set: { level: id } })
    void openLevel(id)
  },
  onTrees: (t) => chooseTrees(t),
  onRelief: (k) => chooseRelief(k),
  onWeather: (w) => setWeatherSelection(w),
  onUpkeep: (v) => chooseUpkeep(v),
  flights: flightsChoice,
  upkeep: () => upkeepChoice(),
  onLayers: () => applyLayers(),
  onDrive: () => hotkey('drive'),
  onPhoto: () => toPhoto(),
  onTop: () => toTop(),
  onStance: () => void copyStance(),
  onTune: () => tuneUI.toggle(),
  // the performance panel, from Settings → Display. F7 does the same and remembers it too.
  onPerf: (on) => perfHud.show(on),
  onGoto: (h) => gotoHit(h),
  onStructure: (i) => site && goToStructure(site.manifest.structures[i]),
  // the game's pieces in the developer's dialog: the same policy, the same settings store
  allow: (id) => policy.allows(id),
  settings,
  onAudio: () => applyAudio(),
  onBindings: () => applyBindings(),
  now: () => ({ season: seasonPinned ? season : null, style, weather: WEATHERS[Math.round(T.WEATHER)] ?? WEATHERS[0], trees: T.TREE_SIMPLE > 0 ? 'cards' : T.TREE_LOLLIPOP > 0 ? 'lollipop' : 'realistic' }),
  onRebind: () => { ui.settings.close(); pause(); menu.showAt('controls') },
  uiMode: { get: () => effectiveUiMode(), set: (m) => chooseUiMode(m), offered: () => policy.developer || uiParam === 'dev' },
})
ui.describe = (s) => describe(s as Structure)
installShellKeys(() => ui.drawer)

// ---------------------------------------------------------------------------------------------
// game mode: the HUD, the Escape menu, pause
const gameHud = new GameHud()
document.body.append(gameHud.root)
/** the world stands still while the menu is up: no car, no traffic, no program clock */
let paused = false
const RELIEFS = ['1', '1.5', '2', '3', '5']
/** the stages set in the world on screen (refreshStages), for the menu's level select */
let stageList: { id: string; name?: string | null }[] = []
const menu = new GameMenu({
  settings,
  policy,
  input,
  sounds,
  where: () => ({ world: placeName(site?.manifest.slug ?? ''), level: level ? stageList.find((l) => l.id === level?.id)?.name || placeName(level.id) : builtinGame(url.param('game') ?? '')?.title ?? null }),
  time: {
    get: () => { const [h, m] = worldClock.parts(siteZone()).time.split(':').map(Number); return h * 60 + m },
    set: (min) => setWorldTime(worldClock.parts(siteZone()).date, clockText(min)),
    now: () => followRealClock(),
    real: () => T.TIME_RATE === 1 && Math.abs(worldClock.offsetMs) < 30_000,
  },
  resume: () => resumeGame(),
  restart: () => restartLevel(),
  mode: {
    options: [{ value: 'game', label: 'game' }, { value: 'dev', label: 'developer' }],
    get: () => effectiveUiMode(),
    set: (m) => chooseUiMode(m),
  },
  tuning: () => { resumeGame(); tuneUI.toggle() },
  transport: {
    list: () => [...modeIds().filter((id) => mayRide(id) && !(worldModes?.[id] === undefined && !modesOffered().includes(id) && VEHICLES.get(id)?.def.tab)).map((id) => ({ value: id as string, label: modeRow(id).name })), { value: 'fly', label: 'Free camera' }],
    get: () => currentMode() ?? 'fly',
    set: (id) => setMode(isMode(id) ? id : null),
  },
  worlds: {
    list: () => ui.worlds.map((s) => ({ id: s.slug, name: placeName(s.slug), about: `${(s.length_m / 1000).toFixed(1)} km of main road` })),
    current: () => site?.manifest.slug ?? '',
    // the page again, and not only the world: two big ones in one page are more than some machines have room for
    open: (slug) => url.navigate({ slug, set: { level: null, game: null } }),
  },
  dodge: { get: () => T.PEOPLE_DODGE, set: (v) => { tuneKey('PEOPLE_DODGE')?.set(v); onTuneChange() } },
  race: {
    active: () => { const ph = raceWorld?.state.phase; return ph === 'armed' || ph === 'countdown' || ph === 'running' },
    abandon: () => { raceWorld?.session.abandon(); toast('Race abandoned. Drive back into the ring to try again', 'info', 5000) },
  },
  display: {
    get season() { return dayChoice },
    date: { get: () => worldClock.parts(siteZone()).date, set: (d) => setWorldTime(d, worldClock.parts(siteZone()).time) },
    style: { options: STYLES.map((v) => ({ value: v, label: v })), get: () => style, set: (v) => setStyle(v as Style) },
    relief: {
      options: RELIEFS.map((k) => ({ value: k, label: k === '1' ? 'as measured' : `${k}× hills` })),
      get: () => (RELIEFS.includes(String(reliefWanted)) ? String(reliefWanted) : '1'),
      set: (v) => chooseRelief(Number(v)),
    },
    trees: {
      options: [{ value: 'realistic', label: 'realistic' }, { value: 'cards', label: 'cards' }, { value: 'lollipop', label: 'lollipops' }],
      get: () => (T.TREE_SIMPLE > 0 ? 'cards' : T.TREE_LOLLIPOP > 0 ? 'lollipop' : 'realistic'),
      set: (v) => chooseTrees(v as 'realistic' | 'cards' | 'lollipop'),
    },
    weather: { options: WEATHERS.map((v) => ({ value: v, label: weatherLabel(v) })), get: () => WEATHERS[Math.round(T.WEATHER)] ?? WEATHERS[0], set: (v) => setWeatherSelection(v as Weather) },
    weatherWhen: {
      options: [{ value: 'now', label: 'current' }, { value: 'clock', label: 'season date and time' }],
      get: () => (T.WEATHER_WHEN < 0.5 ? 'now' : 'clock'),
      set: (v) => { tuneKey('WEATHER_WHEN')?.set(v === 'clock' ? 1 : 0); onTuneChange() },
    },
    flights: { options: FLIGHTS.map((v) => ({ value: v, label: flightsLabel(v) })), ...flightsChoice },
    flightsMap: { get: () => T.FLIGHTS_MAP > 0, set: (on) => { tuneKey('FLIGHTS_MAP')?.set(on ? 1 : 0); onTuneChange() } },
    upkeep: { get options() { return upkeepChoice().options }, get: () => upkeepChoice().value, set: (v) => chooseUpkeep(v) },
    reflections: {
      options: [{ value: 'auto', label: 'auto' }, { value: 'full', label: 'full' }, { value: 'simple', label: 'simple' }],
      get: () => settings.data.reflections ?? 'auto',
      set: (v) => { settings.update((d) => (d.reflections = v as 'auto' | 'full' | 'simple')) },
    },
    renderer: {
      options: [{ value: 'webgl', label: 'WebGL' }, { value: 'webgpu', label: drawer.why ? 'WebGPU (stopped)' : 'WebGPU' }],
      get: () => (gpu ? 'webgpu' : 'webgl'),
      set: (v) => chooseDrawer(v as Drawer),
    },
    puddles: { get: () => !!settings.data.puddles, set: (v) => { settings.update((d) => (d.puddles = v)) } },
    perf: { get: () => perfHud.open, set: (v) => { perfHud.show(v); setPerfWanted(v) } },
    detail: {
      options: [{ value: 'auto', label: `auto (${autoDetail})` }, ...DETAILS.map((v) => ({ value: v, label: v }))],
      get: () => settings.data.detail ?? 'auto',
      set: (v) => {
        settings.update((d) => (d.detail = v as Detail | 'auto'))
        pixels.reset()
        autoDetail = autoStart
        // a chosen level resets every LOD knob it governs; the panel overrides again from here
        const n = applyDetail(tuneUI, detailNow(), true)
        toast(`Detail: ${v}${n ? `. ${n} detail knob${n === 1 ? '' : 's'} reset` : ''}`, 'ok', 1600)
      },
    },
    aa: {
      options: (['auto', 'msaa', 'fxaa', 'smaa', 'off'] as AAMode[]).map((v) => ({ value: v, label: v })),
      get: () => aaMode(),
      set: (v) => chooseAA(v as AAMode),
    },
    theme: {
      options: [{ value: 'dark', label: 'dark' }, { value: 'light', label: 'light' }],
      get: () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
      set: (v) => setTheme(v as 'dark' | 'light'),
    },
    interface: { get: () => document.body.classList.contains('chrome-off'), set: (v) => setChromeHidden(v) },
  },
  layers: {
    list: () => LAYER_GROUPS.flatMap((g) => g.layers.map((l) => ({ id: l.id, label: l.label, group: g.title }))),
    get: (id) => ui.layers()[id] ?? false,
    set: (id, on) => { ui.setLayers({ [id]: on }); applyLayers() },
  },
  recover: {
    options: [{ value: 'level', label: 'the level decides' }, { value: 'on', label: 'always' }, { value: 'off', label: 'never' }],
    get: () => { let p: string | null = null; try { p = localStorage.getItem('piedmont.recoverRepairs') } catch { /* no storage */ } return p === 'on' || p === 'off' ? p : 'level' },
    set: (v) => { try { localStorage.setItem('piedmont.recoverRepairs', v) } catch { /* no storage */ } },
  },
  applyAudio: () => applyAudio(),
  applyBindings: () => applyBindings(),
  applyHud: () => applyHud(),
  // the world's other stages: "Exit to menu" from the finish screen lands here, and so can a level select
  levels: {
    list: () => stageList.map((l) => ({ id: l.id, name: l.name || l.id })),
    current: () => level?.id ?? null,
    open: (id) => goToStage(id),
  },
  games: {
    list: () => GAMES,
    current: () => (level ? null : url.param('game')),
    // leaving one is a fresh page, like leaving a level: it has moved the clock, the player and the vehicles
    open: (id) => { if (!id || level) url.navigate({ set: { level: null, game: id } }); else { resumeGame(); void openGame(id) } },
  },
})
/** the finish screen: the car on a turntable, the winnings, the way on (ui/finishscreen.ts) */
const finishView = new FinishView({ sounds })
document.body.append(finishView.root)
/** the turntable's programs are compiling: the world keeps drawing (held still) until they are ready */
let finishCompiling = false
// the policy moved — a program hid a tab, took the developer view away — and everything that
// draws from it draws again
policy.onChange = () => {
  menu.policyChanged()
  ui.refreshSettings()
  applyUiMode()
}

/** the menu up and the world held still. Rendering goes on: the menu sits over the world. */
function pause() {
  if (paused) return
  paused = true
  input.suppressGameplay = true
  input.menuOpened()
  if (document.pointerLockElement) document.exitPointerLock()
  document.body.classList.add('paused')
  drive.input.throttle = drive.input.brake = drive.input.steer = 0
  drive.input.handbrake = false
  ui.drawer.set(false)
  menu.show()
  syncAudible()
}
function resumeGame() {
  if (!paused) return
  paused = false
  input.suppressGameplay = false
  // the key or button that chose Resume must not also be played
  input.swallowFrames = 2
  document.body.classList.remove('paused')
  menu.close()
  syncAudible()
}
/**
 * Restart: back to the start point, the car straightened, the race and the program from the top.
 * A level is not reloadable in place, so this restarts the RUN, not the level's data.
 */
function restartLevel() {
  resumeGame()
  raceWorld?.session.reset()
  if (playerModel) repairObject(playerModel.object)
  goToStart(level?.mode ?? null)
  people.reset()
  if (level?.program) void startProgram(level.program)
  else if (rerun) void rerun()
  else stopProgram()
  toast('Restarted', 'info', 1200)
}
/** the game's interface or the developer's, on the body and on the widgets */
function applyUiMode() {
  const m = effectiveUiMode()
  document.body.classList.toggle('game-mode', m === 'game')
  if (menu.open) menu.refresh()
  gameHud.show(true)
  applyHud()
  if (m === 'game') ui.drawer.set(false)
}
/** each piece of the readout is there while the player has it on and no program has taken it away */
let mapHidden = false
function applyHud() {
  const mine = settings.data.hud
  gameHud.setParts(Object.fromEntries(Object.entries(policy.hud).map(([k, on]) => [k, on && mine[k as HudPart] !== false])) as Record<HudPart, boolean>)
  const map = !mapHidden && mine.map !== false
  if (minimap && minimap.shown !== map) minimap.show(map)
}
/** the player chose, in the menu or the dialog: remembered in this browser */
function chooseUiMode(m: UiMode) {
  uiMode = m
  settings.update((d) => (d.ui = m))
  applyUiMode()
  if (menu.open) menu.refresh()
  toast(m === 'game' ? 'Game view. Esc opens the menu' : 'Developer view', 'info', 1800)
}
/** the player's volumes and mute, at the engine bus and the menu blips */
function applyAudio() {
  const a = settings.data.audio
  engineSound.setUserAudio(engineGain({ ...a, muted: false }), a.muted)
  sounds.gain = sfxGain(a) * a.interface
  sfx.setFamilies(a)
  sfx.setUserAudio(sfxGain({ ...a, muted: false }), a.muted)
}
/** the bindings, the pad switch and the rumble strength, at the input */
function applyBindings() {
  input.keys = settings.data.keys
  input.pad = settings.data.pad
  input.gamepadEnabled = settings.data.gamepad
  input.haptics.strength = settings.data.haptics
  mapOptions()
  if (menu.open) menu.refresh()
}
/** the map as the player and the knobs have it (game/map/gamemap.ts) */
function mapOptions() {
  const d = settings.data
  minimap?.setOptions({ headingUp: !d.mapNorth, tilted: !d.mapFlat && T.MAP_LEAN > 0, size: d.mapSize, lean: T.MAP_LEAN, zoom: T.MAP_ZOOM, sea: T.WATER_LEVEL_M, units: d.units })
}
/** the whole map: the game stands still under it as it does under the menu */
function openMap(on: boolean) {
  if (!minimap || minimap.open === on || (on && (paused || finishView.open))) return
  paused = on
  input.suppressGameplay = on
  document.body.classList.toggle('map-open', on)
  if (on) {
    if (document.pointerLockElement) document.exitPointerLock()
    drive.input.throttle = drive.input.brake = drive.input.steer = 0
    drive.input.handbrake = false
    ui.drawer.set(false)
  } else input.swallowFrames = 2
  minimap.setOpen(on)
  syncAudible()
}
/** Display → Relief, from the dialog or the menu: the world reloads at the new exaggeration */
function chooseRelief(k: number) {
  reliefWanted = clampRelief(k)
  url.write({ set: { relief: reliefWanted === 1 ? null : reliefWanted } })
  if (site) void loadSite(site.manifest.slug)
}
/** Display → Trees: two knobs, one choice — cards-only is TREE_SIMPLE, the editor's are TREE_LOLLIPOP */
function chooseTrees(t: 'realistic' | 'cards' | 'lollipop') {
  tuneKey('TREE_SIMPLE')?.set(t === 'cards' ? 1 : 0)
  tuneKey('TREE_LOLLIPOP')?.set(t === 'lollipop' ? 1 : 0)
  onTuneChange()
}
/** Display → Renderer. A canvas has one kind of context for life: the page starts again. */
function chooseDrawer(v: Drawer) {
  drawer.forget()
  settings.update((d) => (d.renderer = v))
  url.navigate({ set: { gpu: null } })
}
/** Display → Anti-aliasing. Post-process AA rebuilds in place; MSAA is a context attribute and reloads. */
function chooseAA(v: AAMode) {
  setAAMode(v)
  const slug = site?.manifest.slug ?? bootSlug()
  if (antialiasFor(slug) !== renderer.getContext().getContextAttributes()?.antialias) {
    url.navigate({ set: { aa: null } })
    return
  }
  buildPostAA(postAAFor(slug))
}
let dragging = false, lastX = 0, lastY = 0, downAt = 0
// drive mode: a real car (stuntin dynamics) on the road-band strip, chase camera behind it
const drive = { on: false, cockpit: false, yaw: 0, pitch: 0, run: 0, stickYaw: 0, stickPitch: 0, snapCam: false, car: null as DrivableCar | null, input: { throttle: 0, brake: 0, steer: 0, handbrake: false } as CarInput, steerKey: 0 }

/*
 * THE ENGINE YOU CAN HEAR.
 *
 * `enginesound.ts` runs Ange Yaghi's combustion simulator in an audio worklet and reads the two
 * numbers that decide what an engine sounds like off an `Engine` component. The game's car has a
 * speed and no crankshaft, so a gearbox in the package turns one into the other.
 *
 * The world here is a real bitECS world with exactly one entity in it. That is not ceremony for its
 * own sake: it is the join the traffic model already wants, so a car the player takes over keeps
 * making the right noise without anything being rewritten, and a traffic car can be voiced by
 * writing the same two fields.
 */
const actors = new ActorWorld()
const engineSound = new EngineSound()
let playerEngine = 0
let fly: FlyControls | null = null

/**
 * THE PLAYER, OUT OF THE CAR: on foot, on two wheels, in the air (game/modes). `fly` is not one of
 * these: it is the free camera a bake is looked at with, and nobody is there.
 */
let me: ModePlayer | null = null
/** what speed does to the view, in whatever the player is in */
const feel = new SpeedFeel()
/**
 * The collider of what the player is in, a car's or that of anything flown or ridden: nothing they fire meets it.
 * Only the car's was left out once, and every other rocket of the helicopter went off on its rail (2026-12-29).
 */
const ownBody = (): number | undefined => (drive.on ? (drive.car instanceof RapierCar ? drive.car.colliderHandle : undefined) : me?.held ? me.around.own : undefined)
/** what a spell or a round meets that is not a person (game/powers); site metres in, three's frame out */
const field: Field = {
  block: (x, y, z, dx, dy, dz, by) => {
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-4 || !site) return null
    const mine = by === people.crowd?.me.e ? ownBody() : undefined
    const hit = physics?.sweepHit({ x, y: z, z: -y }, { x: dx / len, y: dz / len, z: -dy / len }, len, 0.08, mine) ?? null
    let k = hit === null ? 1 : hit / len
    // past the ground's own colliders, which are only near the player, the ground is still there
    for (let i = 1, n = Math.min(12, Math.ceil(len / 12)); i <= n; i++) {
      const at = i / n
      if (at >= k) break
      const g = site.groundAt(x + dx * at, -(y + dy * at), z + dz * at)
      if (g !== null && z + dz * at < g - 0.05) { k = at; break }
    }
    return k < 1 || hit !== null ? k : null
  },
  knock: (at, way, force, harm) => {
    const p = { x: at.x, y: at.z, z: -at.y }, d = { x: way.x, y: way.z, z: -way.y }
    if (looseCars()?.shoot(p, d, force * 260, 0.35, harm) || traffic?.shoot(p, d, force * 260, 0.35, harm) || stood.shoot(p, d, force * 260, harm) || left.shoot(p, d, force * 260)) return
    physics?.explode(p, { radius: 0.8, impulse: 0.4 + force * 0.1, breakAt: 1 })
  },
  bang: (at, radius, force, harm) => { blastThings({ x: at.x, y: at.z, z: -at.y }, { radius, impulse: force, damage: harm }) },
  shove: (at, way, range, radius, force) => {
    // a ball of air from behind what is to be moved
    const k = Math.max(2, radius * 0.6)
    blastThings({ x: at.x + way.x * k, y: at.z + way.z * k, z: -(at.y + way.y * k) }, { radius: range * 0.8, impulse: force * 0.8, lift: 0.25, damage: 0.05 })
  },
}
// a program is made for the target that is bound: the post chain's, which the world is drawn into
warmup.by = (o) => {
  const was = renderer.getRenderTarget()
  if (composer) renderer.setRenderTarget(composer.readBuffer)
  try { renderer.compile(alone(o), camera, scene) } finally { renderer.setRenderTarget(was) }
}
/** the people about on foot, and the player's own fists (game/npc) */
const people = new PeopleLayer({
  scene, actors,
  physics: () => physics,
  site: () => site,
  play: (slot, o) => { sfx.play(slot, { at: o.at, gain: o.gain, rate: o.rate, ref: 8 }) },
  warm: (o) => { void warmup.add(o, true) },
  jolt: (k) => input.haptics.rumble(Math.min(1, k), k * 0.6, 140),
  field,
})
/** spells, weapons in the hand and things lying about (game/powers) */
const powers = new PowersLayer({
  scene, people,
  play: (slot, o) => { sfx.play(slot, { at: o.at, gain: o.gain, rate: o.rate, ref: 12 }) },
  warm: (o) => { void warmup.add(o, true) },
  say: (text) => toast(text, 'info', 1200),
})
/** everybody else who is out: on the sidewalks, while nothing is being played (game/npc/passersby.ts) */
const passersby = new Passersby()
people.listen((e) => { if (people.crowd) passersby.heard(e, people.crowd) })
const FRUSTUM = new THREE.Frustum(), SEEN = new THREE.Matrix4(), WHERE = new THREE.Sphere(new THREE.Vector3(), 1.5)
const outHour: { h: number; until: number; season: Season } = { h: 12, until: 0, season: 'summer' }
/** the hour and the season out of doors, asked of the calendar once in three seconds */
function outsideNow(): void {
  if (performance.now() < outHour.until) return
  const at = worldClock.parts(siteZone())
  outHour.h = at.hours; outHour.until = performance.now() + 3000
  // `season` is the look; the date turns the leaves without it, and the birds go by the leaves
  outHour.season = seasonPinned ? season : seasonOf(plantDay(at.date, T.WINTER_TREES > 0), sunNow().lat < 0)
}
function tickPassersby(dt: number): void {
  if (!passersby.due(dt)) return
  // (asking what time it is somewhere is dear)
  outsideNow()
  const b = playerBody()
  FRUSTUM.setFromProjectionMatrix(SEEN.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
  passersby.tick(site?.walks ?? null, () => people.need(), {
    x: b.x, y: b.y, perKm: game || !physics ? 0 : T.PEOPLE_ROAM, most: T.PEOPLE_ROAM_MAX, hour: outHour.h,
    foul: Math.min(1, weather.air.rain / 5 + Math.max(0, -weather.air.temperature - 2) / 25),
    seen: (x, y) => { WHERE.center.set(x, (site?.groundAt(x, -y) ?? b.z) + 1, -y); return FRUSTUM.intersectsSphere(WHERE) },
    traffic: (x, y) => (traffic?.carsNear(x, -y, 24, 6) ?? []).some((c) => c.speed > 2 && (x - c.x) * Math.cos(c.yaw) + (y + c.z) * Math.sin(c.yaw) > -2),
    signal: (ax, ay, bx, by) => traffic?.mayWalk(ax, ay, bx, by, Math.min(9, Math.hypot(bx - ax, by - ay) / 1.4)),
    shops: (x, y) => { let n = 0; for (const q of site?.manifest.pois ?? []) if (Math.abs(q.x - x) < 120 && Math.abs(q.y - y) < 120) n++; return n },
  })
}
/** where the player is and how they got there, as the crowd wants to know it: site metres */
function playerBody(): PlayerBody {
  if (drive.on && drive.car) {
    const c = drive.car, sp = c.speed
    return { x: c.pos.x, y: -c.pos.z, z: c.pos.y, vx: c.forward.x * sp, vy: -c.forward.z * sp, yaw: Math.atan2(-c.forward.z, c.forward.x), afoot: false }
  }
  if (me?.id) return { x: me.pos.x, y: -me.pos.z, z: me.pos.y, vx: me.vel.x, vy: -me.vel.z, yaw: Math.PI / 2 - me.state.yaw, afoot: me.row?.scheme === 'foot' }
  const p = drive.car?.pos ?? camera.position
  return { x: p.x, y: -p.z, z: p.y, vx: 0, vy: 0, yaw: 0, afoot: false }
}
/** what might run somebody over: the player's car or bike, and the traffic near anybody */
function passing(): Passing[] {
  const out: Passing[] = []
  const b = playerBody()
  if (!b.afoot && (drive.on ? !!drive.car : !!me?.held && me.state.grounded)) out.push({ x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, r: drive.on ? 2.2 : (me?.row?.body.radius ?? 1), mine: true })
  for (const c of traffic?.carsNear(camera.position.x, camera.position.z, 90, 30) ?? []) {
    if (!c.loose && c.speed > 2.5) out.push({ x: c.x, y: -c.z, z: c.y, vx: Math.cos(c.yaw) * c.speed, vy: Math.sin(c.yaw) * c.speed, r: 2.2, mine: false })
  }
  return out
}
/** what the free camera's key goes back to, and what the on-foot key does */
let lastMode: ModeId = 'drive'
let beforeWalk: ModeId = 'drive'
/** what this world's definition says about each mode (tuning.json `look.modes`) */
let worldModes: Record<string, boolean> | null = null
/** and about guns (`look.arms`): what a driver has with nothing in hand, and whether aircraft shoot */
let worldArms: WorldArms | null = null
/** a running game's word over that */
let gameArms: { hand?: string | null; aircraft?: boolean } = {}
const modeName = new ModeName()
document.body.append(modeName.root)
/** a program's list, in place of the world's, while it runs */
let programModes: readonly ModeId[] | null = null
/** a program may leave the player only what they can walk up to and get into: no Tab, V, B or menu */
let modeKeys = true
const mayPick = () => policy.transport && modeKeys
const modeEvents = new ModeEvents()
/** motorcycles, aircraft and animals somebody has got off (game/modes/rides.ts) */
const left = new LeftVehicles(() => physics)
/** what animals leave behind them */
const heaps = new Heaps(), heapsMesh = new HeapsMesh()
scene.add(heapsMesh.mesh)
/** the foam behind a boat, and what it throws up */
const wake = new Wake()
scene.add(wake.group)
neverMirrored.add(wake.group)
const boatSound = new BoatSound(sfx)
/** the boats lying at this world's shores */
const moorings = new Moorings({
  wet: (x, z) => !!site?.waterAt(x, z),
  decked: (x, z) => !!site?.waterAt(x, z)?.under,
  road: (x, z) => site?.edgeInfo(x, z, undefined, true).d ?? Infinity,
  room: (id, x, z) => (me ? waterRoom(modeRow(id), { x, z }, me.around, 9) : null),
  put: (id, at, yaw) => (me ? left.add(me.spare(id, at, yaw, Math.floor(at.x * 7 + at.z * 13)), true) : null),
  has: (b) => left.list.includes(b as (typeof left.list)[number]),
  remove: (b) => left.remove(b as (typeof left.list)[number]),
})
/** the vehicles the world's author put about (points of the kind `vehicle`), until somebody comes near enough to see them */
let toPlace: Point[] | null = null
let toPlaceAt = 0
/** everything left standing about goes, and the world's own are put out again */
function clearLeft(): void { heaps.clear(); spares.clear(); left.clear(); moorings.clear(); toPlace = null; for (const k of kerbed.splice(0)) { k.remove(); returnParked(k.spot) } }

/** the parked cars whose place a vehicle has that asks to be parked (`places.parked`), and those looked at already */
const kerbed: { spot: ParkedSpot; remove: () => void }[] = []
/**
 * Among the parked cars, whose bodies are drawn in one go and cannot be any other, a place is given over to a real
 * vehicle as the player comes near it. Which places those are comes from the place's own number, so they stay the same.
 */
function tickKerbed(p: { x: number; z: number }): void {
  for (let i = kerbed.length - 1; i >= 0; i--) {
    const k = kerbed[i]
    if (Math.hypot(k.spot.x - p.x, k.spot.z - p.z) < 260) continue
    k.remove()
    returnParked(k.spot)
    kerbed.splice(i, 1)
  }
  const kinds = VEHICLES.list().filter((v) => (v.def.places.parked ?? 0) > 0 && v.row.medium === 'ground' && v.row.board && mayRide(v.id))
  if (!kinds.length || !me || !site || kerbed.length >= 24) return
  const sum = kinds.reduce((n, v) => n + (v.def.places.parked ?? 0), 0)
  let next: { car: ParkedCar; id: ModeId; d: number } | null = null
  parkedWithin(p.x, p.z, 130, (car) => {
    const s = car.spot, d = Math.hypot(s.x - p.x, s.z - p.z), n = s.seed * 97.31
    // not under the player's eyes
    if (d < 25 || (next && next.d <= d)) return
    let r = (n - Math.floor(n)) * (100 + sum) - 100
    if (r < 0) return
    const v = kinds.find((k) => (r -= k.def.places.parked ?? 0) < 0)
    // on the ground, not on a deck of a car park; and no longer than the car whose place it is, but for a little
    if (v && v.def.size.length < car.spec.halfL * 2 + 1 && Math.abs((site!.groundAt(s.x, s.z, s.y) ?? Infinity) - s.y) < 0.5) next = { car, id: v.id, d }
  })
  const got = next as { car: ParkedCar; id: ModeId } | null
  if (!got) return
  // any of its colours, and the same one whenever somebody comes by
  const { spot } = got.car, coat = Math.floor(spot.seed * 9973)
  takeParked(got.car)
  setBeside(got.car, true)
  if (isCar(got.id)) {
    const o = definedCar(got.id, spot, -spot.yaw, coat)
    if (!o) return
    ;(o.car as RapierCar).stand(spot.x, spot.y, spot.z, -spot.yaw)
    ;(o.car as RapierCar).park(true)
    garage.push(o)
    kerbed.push({ spot, remove: () => { if (garage.includes(o)) dropCar(o) } })
  } else {
    const s = left.add(me.spare(got.id, spot, Math.PI / 2 - spot.yaw, coat), true)
    kerbed.push({ spot, remove: () => { if (left.list.includes(s)) left.remove(s) } })
  }
}
/** a definition has come, gone or changed: what is being ridden follows, at the next look round */
let vehiclesStale = false
VEHICLES.onChange(() => { vehiclesStale = true })
const madeFrom = new WeakMap<DrivableCar, unknown>()
function freshVehicles(): void {
  vehiclesStale = false
  me?.refresh()
  const car = drive.car, from = car && madeFrom.get(car)
  if (!car || !from || from === VEHICLES.use(carId).def) return
  const { x, y, z } = car.pos, yaw = car.yaw, was = drive.on, o = definedCar(carId, { x, z }, yaw)
  if (!o) return
  if (was) setDrive(false)
  useCar(o)
  const old = garage.find((g) => g.car === car)
  if (old) dropCar(old)
  ;(o.car as RapierCar).stand(x, y, z, yaw)
  if (was) setDrive(true)
}
function tickPlaced(): void {
  const now = performance.now()
  if (!site || now - toPlaceAt < 500) return
  toPlaceAt = now
  if (vehiclesStale) freshVehicles()
  toPlace ??= worldPoints.points.filter((p) => p.kind === 'vehicle' && isMode(p.vehicle ?? '') && !!modeRow(p.vehicle as ModeId).board)
  const p = playerPos()
  tickKerbed(p)
  toPlace = toPlace.filter((q) => {
    if (Math.hypot(q.at[0] - p.x, -q.at[1] - p.z) > 400) return true
    // the ground or the water there may not have been loaded yet: then it is tried again
    return !mayRide(q.vehicle as ModeId) || !placeVehicle(q.vehicle as ModeId, { x: q.at[0], y: q.at[1], yaw_deg: q.yaw_deg }, true)
  })
}
const ridePrompt = new RidePrompt(() => { hotkey('enter') })
document.body.append(ridePrompt.root)
/** the pad's button that is the door pressed and the reset held (move/doorbutton.ts) */
const door = new DoorButton()
const holdSign = new HoldSign()
/** the switch between vehicles, held for a new one (move/newcar.ts) */
const swap = new DoorButton(NEW_HOLD_S), spares = new Spares()
/** a game's own menu (api.ui.menu) */
const programMenu = new ProgramMenuView((i) => (ownMenu.open ? ownMenu : game?.menus)?.choose(i), () => (input.onPad ? { pick: 'A', back: 'B' } : { pick: 'Enter', back: 'Esc' }))
document.body.append(holdSign.root, programMenu.root)
/** the engine's own list in the same dress, beside a car (tickGear) */
const ownMenu = new ProgramMenus((fn) => fn())
ownMenu.changed = (v) => { input.claim('menu', v ? MENU_CONTROLS : null); programMenu.show(v) }
/** what has been taken into which car (modes/gear.ts), and the button that is held for it */
const gear = new CarGear(), gearHold = new DoorButton(GEAR_HOLD_S)
/** the car beside the player that has something for them, and the one that what they wear came out of */
let gearCar: DrivableCar | null = null, wornFrom: { car: DrivableCar; id: ModeId } | null = null
/** what the G key would do now */
let ride: Ride | null = null
let rideAt = 0
/** the headlights of whatever is not the car, on whatever that is */
let modeLamps: LampRig | null = null
/** the camera's last place as the player got in or out, so that the view goes over instead of jumping */
const seatChange = { t: 1, p: new THREE.Vector3(), q: new THREE.Quaternion() }
/** seconds an empty car is given to come to rest before it is parked for good */
let coasting = 0
/*
 * THE TWO BUILT-IN GAMES ARE GONE, and the hunt's bones are in `objectives.ts`.
 *
 * Rich, 2026-09-29: *"We should remove squishy hunt and parkour, they predate the game engine. Just
 * make sure some primitives for object hunting objectives with capture survive."* They did predate
 * it: each carried its own scoring, HUD, keys and idea of a level, none of which a program could
 * reach — three ways of saying the same thing and no way to author a fourth. What was worth keeping
 * — the spread across a town, the capture radius, the hints in words — is a module a program
 * imports, listed in the code editor as `@apex/objectives`.
 */

/*
 * THE PERFORMANCE PANEL. Rich, 2026-09-29: *"Can we add a setting to show a performance stats
 * display that includes FPS, memory, p95/p99 info, cpu time, etc.?"*
 *
 * The meter is cheap and always exists; the panel only samples while it is open, which is why the
 * frame loop asks `perfHud.open` before doing any of the work. A performance panel that costs a
 * frame is a performance panel that lies.
 */
/**
 * On a stunt fixture, the track decides which way is down.
 *
 * A ray-cast vehicle feels the road along its own down axis, so a level car cannot feel a loop that
 * has stood up in front of it — it drove straight through (Rich, 2026-09-29). Turn the body to face
 * the surface and the rays point into it, the suspension loads, and the wheels carry the car round.
 *
 * ONE FUNCTION, TWO CALLERS, and that is the point of it being one: the frame loop calls it, and so
 * does `apex.assist(dt)` on the bridge. A probe that steps the car itself — which is how every
 * driving measurement in this repo is made, because headless frames are far too slow — was
 * measuring a car with no assist at all and reporting that the assist did nothing.
 */
function holdToTrack(car: DrivableCar | null, dt: number): boolean {
  if (!car || !stuntWorld || !('hold' in car)) return false
  const at = { x: car.pos.x, y: -car.pos.z, z: car.pos.y }
  if (T.STUNT_ASSIST <= 0) return false
  const hit = stuntWorld.nearestPose(at)
  if (!hit) return false
  /*
   * AND WHERE THE CAR IS ABOUT TO BE — walked ALONG THE LANE, not searched for in space. A loop
   * passes over itself, so the nearest lane point to somewhere ten metres in front of you on the
   * run-in is the run-in, and an assist that samples space reads "flat" and holds the car flat into
   * the wall. Measured, with the car level and all four wheels down at the moment it stopped.
   */
  const f = car.forward
  const window = lookAhead(car.speed, { seconds: T.STUNT_AHEAD_S, min: 12, max: 90 })
  const up = stuntWorld.upAhead(hit, window, { x: f.x, y: -f.z })
  const reach = { hold_m: T.STUNT_HOLD_M, release_m: T.STUNT_RELEASE_M }
  const here = assistAt(hit, reach)
  if (!here) return false
  // site frame (z up) to three's (y up), the same conversion `upOf` does for a pose
  const a = { ...here, up: { x: up.x, y: up.z, z: -up.y } }
  // the pull is only wanted where gravity is not enough: none on the flat, all of it on a wall
  ;(car as RapierCar).hold(a.up, dt, {
    strength: a.strength,
    align: T.STUNT_ALIGN,
    pull: pullFor(a.up, T.STUNT_PULL),
  })
  return true
}

const perfMeter = new PerfMeter()
const perfHud = new PerfHud(perfMeter)
// The lighting report, hung under the perf panel and shown with it.
const lightHud = new LightPanel(perfHud.root)
perfHud.onVisibility = (on) => lightHud.show(on)

// GPU pass timings, created the first time the panel needs them — it takes the webgl context, and a
// context without the timer extension (swiftshader) makes every call a no-op and draws no line.
const GPU_LABELS = ['reflect', 'scene', 'ssr'] as const
let gpuProf: GpuProfiler | null = null
function gpuProfiler(): GpuProfiler {
  if (!gpuProf) gpuProf = new GpuProfiler(renderer, GPU_LABELS)
  return gpuProf
}

// Running averages for the world's own stages, sampled with the panel. The sources are
// instantaneous (this tile's generation time, that stream's residency), so the smoothing HERE is
// what turns them into a running average rather than a flicker.
const stagedEma = new Map<string, number>()
function avg(key: string, v: number): number {
  const prev = stagedEma.get(key)
  const n = prev === undefined ? v : prev * 0.75 + v * 0.25
  stagedEma.set(key, n)
  return n
}

// The light-budget ablation's latest result, filled by measureLights() below and kept on the
// lighting panel as a standing report rather than a button label that flashes past.
interface LightMeasure { all: number; head: number; tail: number; traffic: number; flood: number; at: number }
let lightMeasure: LightMeasure | null = null
let lightMeasureNote: string | null = null

// three's light `.type` strings to the short names the panel prints.
const LIGHT_TYPE: Record<string, string> = {
  DirectionalLight: 'dir', SpotLight: 'spot', PointLight: 'point',
  HemisphereLight: 'hemi', AmbientLight: 'ambient', RectAreaLight: 'area',
}

/**
 * Everything the lighting panel reports, read fresh off the scene.
 *
 * The inventory and the per-light dump come from a `traverse`, so they cannot drift from what is
 * really rendering — a lamp hidden by a mode change is `visible = false` and drops out of the loop
 * count at the same instant. The family COSTS come from the last ablation, because a forward light's
 * cost can only be attributed by removing it.
 */
function buildLightReport(): LightReport {
  const byType = new Map<string, { n: number; on: number }>()
  const entries: LightEntry[] = []
  let shadowCasters = 0
  let shadowMap = 0
  scene.traverse((o) => {
    const l = o as THREE.Light & { isLight?: boolean; shadow?: { mapSize: { width: number } } }
    if (!l.isLight) return
    const type = LIGHT_TYPE[l.type] ?? l.type
    const c = byType.get(type) ?? { n: 0, on: 0 }
    c.n += 1
    if (l.visible) c.on += 1
    byType.set(type, c)
    const spot = l as THREE.SpotLight
    const shadow = l.castShadow === true
    if (shadow) {
      shadowCasters += 1
      const w = l.shadow?.mapSize.width ?? 0
      if (w > shadowMap) shadowMap = w
    }
    entries.push({
      type,
      family: typeof l.userData.family === 'string' ? l.userData.family : '',
      on: l.visible,
      intensity: l.intensity,
      distance: typeof spot.distance === 'number' ? spot.distance : 0,
      angle: typeof spot.angle === 'number' ? (spot.angle * 180) / Math.PI : 0,
      shadow,
    })
  })
  const lampsOn = (prefix: string) => entries.filter((e) => e.family.startsWith(prefix) && e.on).length
  const word = (mode: number, merged: boolean): string =>
    mode === 0 ? 'off' : mode === 2 ? 'fake' : merged ? 'merged' : 'real'
  const families: LightFamily[] = [
    { name: 'head', mode: word(Math.round(T.HERO_HEADLIGHTS_MODE), Math.round(T.HERO_HEADLIGHTS_MERGE) === 1), lamps: lampsOn('hero-head'), cost: lightMeasure?.head ?? null },
    { name: 'tail', mode: word(Math.round(T.HERO_TAILLIGHTS_MODE), Math.round(T.HERO_TAILLIGHTS_MERGE) === 1), lamps: lampsOn('hero-tail'), cost: lightMeasure?.tail ?? null },
    { name: 'traffic', mode: word(Math.round(T.TRAFFIC_LIGHTS_MODE), false), lamps: lampsOn('traffic-'), cost: lightMeasure?.traffic ?? null },
    { name: 'flood', mode: T.FAKE_LAMPS > 0.001 ? 'on' : 'off', lamps: flood.count, cost: lightMeasure?.flood ?? null },
  ]
  return {
    counts: [...byType.entries()].map(([type, c]) => ({ type, n: c.n, on: c.on })),
    shadowCasters,
    shadowMap,
    programs: renderer.info.programs?.length ?? 0,
    families,
    all: lightMeasure?.all ?? null,
    measuredAt: lightMeasure?.at ?? null,
    note: lightMeasureNote,
    lights: entries,
  }
}

/**
 * WHY THIS STRETCH HAS THE TREES IT HAS. Rich, 2026-10-10: swaths with no trees where the photo
 * shows woods, and the trees there a tile over. The planter keeps a reason for every cell it asked
 * (props.ts `diagnose`); these rows count them in a disc around the car, once a second:
 *  canopy — cells whose canopy reaches TREE_MIN_H now; planted — cells holding a tree;
 *  then the cells that grew nothing, by reason: road, building (footprint mask), low, thinned,
 *  stale (cached as low before a finer canopy tile arrived — the recheck queue regrows them),
 *  unplanted (a tree the budget had no slot for), unasked (the cursor has not reached it).
 */
const TREE_WHY_R = 150
let treeWhy: { at: number; rows: string[] } = { at: 0, rows: [] }
function treeWhyRows(): string[] {
  const now = performance.now()
  if (now - treeWhy.at < 1000) return treeWhy.rows
  const p = drive.car ? drive.car.mesh.position : camera.position
  const d = site?.treeDiagnose?.(p.x, -p.z, TREE_WHY_R)
  if (!d) return (treeWhy = { at: now, rows: [] }).rows
  const why = Object.entries(d.why).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`)
  if (d.unmeasured) why.push(`unasked ${d.unmeasured}${d.unmeasuredCanopy ? ` (${d.unmeasuredCanopy} canopy)` : ''}`)
  const rows = [
    `trees ${TREE_WHY_R} m: canopy ${d.canopy}/${d.cells} · planted ${d.planted}${d.capped ? ' · CAPPED' : ''}${d.pending ? ' · walking' : ''}`,
    `  bare: ${why.join(' · ') || 'none'}`,
    `  recheck ${d.redo} queued · ${d.staleFixed} regrown · ${d.culled} out of buildings · ${short(d.footprints)} footprints`,
  ]
  treeWhy = { at: now, rows }
  return rows
}

// Which pyramid tile is under the car, and how many of the finest tiles the view is holding.
// The meter knows frames; the stream knows tiles. Read twice a second with the rest of the panel.
perfHud.detail = () => {
  const rows: string[] = []
  const stream = site?.pyramidStream
  if (stream) {
    const p = drive.car ? drive.car.mesh.position : camera.position
    rows.push(...stream.hudLines(p.x, -p.z))
  }
  if (site?.grass) {
    const g = site.grass.perf
rows.push(`grass ${avg('gen', g.ms).toFixed(1)} ms · ${short(avg('gtris', g.triangles))} tris · maps ${site.grass.counts.maps.join('/')}`)
  }
  if (splats.length) {
    let resident = 0, gauss = 0, mb = 0
    for (const f of splats) {
      const c = f.counts()
      resident += c.resident
      gauss += c.gaussians
      mb += c.MB
    }
    rows.push(`splats ${avg('sres', resident).toFixed(0)} resident · ${short(avg('sgauss', gauss))} gauss · ${avg('smb', mb).toFixed(0)} MB`)
  }
  const tb = TREE_BUDGET.stats()
  rows.push(`trees ${short(tb.count)} near · q ${tb.q.toFixed(2)} · med ${tb.medMs.toFixed(1)} ms`)
  rows.push(...treeWhyRows())
  if (gpuProf?.available) {
    rows.push('gpu ' + gpuProf.read().map((s) => `${s.label} ${s.ms.toFixed(1)}`).join(' · ') + ' ms')
  }
  return rows
}
perfHud.tilesLegend = () => site?.pyramidStream?.legend() ?? []
perfHud.onTiles = (on) => site?.pyramidStream?.setTint(on)
lightHud.report = buildLightReport
lightHud.onMeasure = () => { void measureLights() }

/**
 * What each light family actually costs, by switching it off and timing the GPU.
 *
 * The forward renderer evaluates every visible spot for every lit fragment, so a family's cost is
 * the difference its removal makes — there is no cheaper way to attribute it. Two things make the
 * number trustworthy, both learned measuring this by hand: a light toggling in or out changes the
 * light count and RECOMPILES every standard material, so the sampler waits for that to settle
 * before it starts; and frame time on this hardware is dominated by throttling, so it takes the
 * BEST of a run rather than the mean. The ablation is a button, not continuous, because doing the
 * settle-and-recompile every frame would cost more than it measures.
 */
let measuring = false
async function measureLights(): Promise<void> {
  if (measuring) return
  measuring = true
  lightHud.measureBusy(true, 'measuring…')
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
  try {
    const gl = renderer.getContext() as WebGL2RenderingContext
    const ext = gl.getExtension?.('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null
    if (!ext) { lightMeasure = null; lightMeasureNote = 'no gpu timer on this context'; return }
    const timedRender = (): Promise<number> => new Promise((resolve) => {
      const q = gl.createQuery()
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
      if (composer) composer.render()
      else renderer.render(scene, camera)
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      const poll = () => {
        if (gl.getParameter(ext.GPU_DISJOINT_EXT)) { gl.deleteQuery(q); resolve(-1); return }
        if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
          resolve((gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6)
          gl.deleteQuery(q)
        } else requestAnimationFrame(poll)
      }
      requestAnimationFrame(poll)
    })
    const sample = async (): Promise<number> => {
      await wait(1600)
      let best = Infinity
      for (let i = 0; i < 22; i++) {
        const ms = await timedRender()
        if (ms > 0 && ms < best) best = ms
      }
      return best
    }
    const setKnob = (name: string, v: number) => {
      if (tuneUI.access.set(name, v)) onTuneChange()
    }
    const saved = ['HERO_HEADLIGHTS_MODE', 'HERO_TAILLIGHTS_MODE', 'TRAFFIC_LIGHTS_MODE'].map((n) => tuneKey(n)?.get() ?? 0)
    const floodKnob = tuneKey('FAKE_LAMPS')?.get() ?? 0
    const all = await sample()
    setKnob('HERO_HEADLIGHTS_MODE', 0)
    const head = await sample()
    setKnob('HERO_HEADLIGHTS_MODE', saved[0])
    setKnob('HERO_TAILLIGHTS_MODE', 0)
    const tail = await sample()
    setKnob('HERO_TAILLIGHTS_MODE', saved[1])
    setKnob('TRAFFIC_LIGHTS_MODE', 0)
    const traffic = await sample()
    setKnob('TRAFFIC_LIGHTS_MODE', saved[2])
    setKnob('FAKE_LAMPS', 0)
    const fake = await sample()
    setKnob('FAKE_LAMPS', floodKnob)
    if (all > 0) {
      // keep each family's removal delta (never negative) as the standing report on the panel
      lightMeasure = {
        all,
        head: Math.max(0, all - head),
        tail: Math.max(0, all - tail),
        traffic: Math.max(0, all - traffic),
        flood: Math.max(0, all - fake),
        at: Date.now(),
      }
      lightMeasureNote = null
    } else {
      lightMeasure = null
      lightMeasureNote = 'timer unavailable under load'
    }
  } finally {
    measuring = false
    lightHud.measureBusy(false)
  }
}
// left on last time? then it comes back on, which is the whole point of remembering it
if (perfWanted()) perfHud.show(true)

/**
 * Post-process anti-aliasing, built only if a mode asks for it.
 *
 * The chain is RenderPass -> the AA pass -> OutputPass, and the ORDER is the
 * whole trick. EffectComposer renders into a linear half-float target, and
 * OutputPass is what converts that to sRGB for the screen -- so it has to be
 * LAST. Putting it earlier (which reads more naturally: "convert, then filter
 * what the viewer sees") makes the final pass convert an already-converted
 * frame, and the picture comes out uniformly brighter. Measured when this was
 * wrong: mean RGB 113.4/116.6/82.4 against 105.4/108.9/74.6 for the same view,
 * +8 on every channel.
 */
let composer: EffectComposer | null = null
/** the RENDER_SCALE the scene was last sized for; the frame loop resizes when the knob moves */
let renderScaleApplied = 1
/** the reflections (visuals/ssr.ts), when the chain has them; the frame loop feeds it the knobs */
let ssrPass: SSRPass | null = null
/** bounced light and occlusion (visuals/ssgi.ts), when GI_SLICES is not 0 */
let giPass: GiPass | null = null
/** the bloom (UnrealBloomPass), when BLOOM is on; the frame loop feeds it the knobs */
let bloomPass: UnrealBloomPass | null = null
/** the end of the chain (visuals/localtone.ts); the frame loop feeds it the knobs */
let toneOut: ToneOutputPass | null = null
/**
 * Every pass that was ever in the chain. A detail level that turns one off and on again rebuilds the chain, and a
 * pass thrown away takes its shaders with it: the next chain compiled all thirty again, a second of stopped frames
 * in the middle of a drive.
 */
const chainKept: { gi?: GiPass; ssr?: SSRPass; bloom?: UnrealBloomPass; smaa?: SMAAPass; fxaa?: FXAAPass; out?: ToneOutputPass; veil?: CloudVeilPass } = {}
/** the tone mapping the renderer was last set to, so a knob change is applied once */
let toneMappingApplied = -1
/**
 * The post chain: RenderPass -> the reflections (SSR, when on) -> the AA pass (when post
 * AA is the mode) -> OutputPass. The reflections need the composer even under MSAA, where there
 * was none before: the target is then multisampled (`samples`) and three resolves its colour and
 * its float depth, which is what the pass marches through. Under the logarithmic depth fallback
 * `composerTarget` has no float depth to give and the reflections stand down.
 */
function buildPostAA(mode: 'fxaa' | 'smaa' | null) {
  composer?.dispose()
  composer = null
  ssrPass = null
  cloudVeil = null
  giPass?.off()
  giPass = null
  bloomPass = null
  toneOut = null
  const wantSSR = mirrorsStreet()
  const wantBloom = T.BLOOM > 0
  const wantGi = T.GI_SLICES > 0
  if (!mode && !wantSSR && !wantBloom && !wantGi) return
  // with the reversed depth buffer the scene target needs float depth (see the renderer's note);
  // a forward buffer (`?depth=standard`, or a GPU without EXT_clip_control that was not sent to
  // the log fallback) gets an ordinary depth texture, which the reflections can read as well
  let target = composerTarget(renderer, innerWidth, innerHeight)
  if (!target && (wantSSR || wantGi) && !renderer.capabilities.logarithmicDepthBuffer) {
    target = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(innerWidth, innerHeight, THREE.UnsignedIntType) })
  }
  // bloom wants the linear half-float frame; with no float depth to hand (log depth) it still works
  if (!target && wantBloom) target = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType })
  if (!target && !mode) return // log depth and no post AA: nothing the chain can do
  if (target && antialias) target.samples = 4
  const c = new EffectComposer(renderer, target)
  c.addPass(new RenderPass(scene, camera))
  if (target) c.addPass((cloudVeil = chainKept.veil ??= new CloudVeilPass(clouds, () => camera)))
  // first: it reads the frame as the materials drew it, before anything is laid over it
  if (wantGi && target) {
    giPass = chainKept.gi ??= new GiPass(() => camera)
    c.addPass(giPass)
  }
  if (wantSSR && target) {
    ssrPass = chainKept.ssr ??= new SSRPass(scene, () => camera)
    c.addPass(ssrPass)
  }
  if (wantBloom) {
    if (!chainKept.bloom) {
      chainKept.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), T.BLOOM, T.BLOOM_RADIUS, T.BLOOM_THRESHOLD)
      // the sun is hundreds of times brighter than anything it lights: let in whole, the widest blur
      // turns it into a white plate with an edge. And a soft knee, so nothing pops as it crosses.
      const high = chainKept.bloom.materialHighPassFilter
      high.fragmentShader = high.fragmentShader.replace('mix( outputColor, texel, alpha )', 'mix( outputColor, vec4( min( texel.rgb, vec3( 7.0 ) ), texel.a ), alpha )')
      high.uniforms.smoothWidth.value = 0.9
    }
    bloomPass = chainKept.bloom
    c.addPass(bloomPass)
  }
  if (mode === 'smaa') c.addPass((chainKept.smaa ??= new SMAAPass()))
  else if (mode) c.addPass((chainKept.fxaa ??= new FXAAPass()))
  const out = (chainKept.out ??= new ToneOutputPass())
  toneOut = out
  ;(out as unknown as { uniforms: Record<string, unknown> }).uniforms.uGrade = gradeUniform
  ;(out as unknown as { uniforms: Record<string, unknown> }).uniforms.uBalance = balanceUniform
  c.addPass(out)
  c.setPixelRatio(sceneSize.ratio)
  composer = c
  renderScaleApplied = NaN // the canvas may have been standing in for it: sized again before the next frame
}

let dprApplied = devicePixelRatio
/** the page's size the canvas was last made for */
const canvasAt = [0, 0]
function resize() {
  const w = innerWidth, h = innerHeight
  // RENDER_SCALE (Display ▸ Detail): draw fewer pixels and stretch them
  renderScaleApplied = T.RENDER_SCALE * pixels.scale
  dprApplied = devicePixelRatio
  const screen = Math.min(2, devicePixelRatio), scene = screen * Math.max(0.25, Math.min(1, renderScaleApplied))
  setSceneSize(scene, w, h)
  // with a post chain it is the chain that shrinks, and the canvas is left alone (visuals/scenesize.ts)
  const canvas = composer ? screen : scene
  if (renderer.getPixelRatio() !== canvas || canvasAt[0] !== w || canvasAt[1] !== h) {
    canvasAt[0] = w
    canvasAt[1] = h
    renderer.setPixelRatio(canvas)
    renderer.setSize(w, h, false)
  }
  if (composer) {
    // both at once: the setters would make every target twice
    ;(composer as unknown as { _pixelRatio: number })._pixelRatio = scene
    composer.setSize(w, h)
  }
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
// A way BACK from a hidden interface. `M` toggles it, but a hidden interface hides the
// thing that told you about `M`, so a keyboard-only escape is a trap for anyone who hid
// it by clicking. This is the only chrome that survives chrome-off, and it fades to
// almost nothing until you go near it.
const chromeBack = document.createElement('button')
chromeBack.id = 'chrome-restore'
chromeBack.type = 'button'
chromeBack.title = 'Show the interface (M)'
chromeBack.setAttribute('aria-label', 'Show the interface')
chromeBack.textContent = '\u2261'
chromeBack.onclick = () => document.body.classList.remove('chrome-off')
document.body.append(chromeBack)

addEventListener('resize', resize)
// the last quarter-second is worth keeping too: a reload can land between ticks
addEventListener('pagehide', saveResume)
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveResume(); else pixels.back() })
addEventListener('focus', () => pixels.back())

/*
 * GO QUIET WHEN NOBODY IS LOOKING OR THE GAME IS HELD (Rich, 2026-09-27: "it would be great if we
 * muted the game UI when the tab isn't active. We do that for the other games here").
 *
 * BOTH SIGNALS, because they mean different things and the other games only listen for one.
 * stuntin and coast use window blur/focus, which catches switching tabs and switching apps but
 * NOT a minimised window on every browser; `visibilitychange` catches the tab going to the
 * background but not another application taking the foreground. The game wants both: hidden OR
 * unfocused is "nobody is listening".
 *
 * AND THE PAUSE MENU, which is a third reason the same bus should be down: the world is held still
 * and the engine would otherwise idle on under the menu. It rides the same mute so there is one
 * place that decides whether the engine bus is up, and the menu's own blips stay audible on their
 * separate context.
 *
 * `document.hasFocus()` rather than a flag we keep ourselves — a page loaded in a background tab
 * never fires `blur`, so a flag that starts false would be wrong from the first frame.
 */
const listening = () => !isUnattended() && !paused
const syncAudible = () => { const off = !listening(); engineSound.setMuted(off); sfx.setMuted(off) }
for (const ev of ['visibilitychange', 'blur', 'focus'] as const) {
  addEventListener(ev, syncAudible, ev === 'visibilitychange' ? undefined : true)
}
/*
 * AND A REGULAR POLL. The events miss transitions: a window manager moving focus, a background tab
 * restored without a blur/focus pair, a page that starts unfocused. Asking on a timer is the belt to
 * the events' braces — `applyMute` returns at once when the state has not moved, so this is cheap.
 */
setInterval(syncAudible, 1000)
// and the page-state poll (pageactive.ts), which also notices a page that paints nothing while it
// says it is visible — Rich, 2026-10-10: "when the tab reloads it doesn't detect if it is backgrounded"
onPageState(() => syncAudible())
resize()

// ---------------------------------------------------------------------------------------------
// loading
async function loadIndex() {
  const idx = await fetchJSON<{ sites: IndexEntry[] }>('/sites/index.json')
  namePlaces(idx.sites)
  const want = readStanceParam()?.site || url.worldSlug() || idx.sites[0]?.slug
  ui.setSites(idx.sites, want ?? '')
  if (want) await loadSite(want)
}

async function loadSite(slug: string) {
  url.write({ slug })
  ui.setSite(slug)
  if (site) {
    // the open doors have walls in the physics that goes with it
    site.interiors.reset()
    scene.remove(site.group)
    site.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose()
        const m = o.material as THREE.Material & { map?: THREE.Texture | null; alphaMap?: THREE.Texture | null }
        m.map?.dispose()
        m.alphaMap?.dispose()
        m.dispose()
      }
    })
    site = null
  }
  // whoever is out of the car has a body in there too
  me?.leave()
  lastMode = carId = 'drive'
  carMove = undefined
  clearLeft()
  dropCars()
  // THE CAR GOES BEFORE THE WORLD IT IS IN. A `RapierCar` holds rigid bodies that belong to the
  // physics world, so freeing the world first and the car second hands wasm-freed handles to
  // `vehicle.free()` — the order here is the whole of what stops that.
  if (drive.car) {
    scene.remove(drive.car.mesh)
    ;(drive.car as { free?: () => void }).free?.()
    drive.car = null
    carSounds.drop()
    rideSounds.drop()
  }
  // The physics world belongs to the SITE. A new site is a new world, not one carrying the old
  // world's heightfield tiles at the old site's origin — which would be ground in the right place
  // and the wrong bake.
  stopProgram()
  powers.dispose()
  people.dispose()
  traffic?.dispose()
  traffic = null
  loose?.dispose()
  loose = null
  missiles?.dispose()
  missiles = null
  gun?.dispose()
  gun = null
  mounted = null
  weaponModels = null
  offPlayerImpact?.()
  offPlayerImpact = null
  fixtures?.dispose()
  fixtures = null
  physics?.free()
  physics = null
  firm.reset()
  stuntDoc = null
  openMap(false)
  minimap?.dispose()
  minimap = null
  status(`Loading ${placeName(slug)}`)
  const manifest = await fetchJSON<Manifest>(`/sites/${slug}/web/manifest.json`)
  // terrain exaggeration is decided BEFORE anything decodes: the URL, else the stance, else the
  // world's own look (tuning.json, written by the world editor). It is a load-time transform on
  // every absolute height (relief.ts), so changing it reloads the site.
  {
    const q = url.param('relief')
    const fromUrl = q != null ? Number(q) : NaN
    const fromStance = readStanceParam()?.relief
    const fromWorld = Number.isFinite(fromUrl) || fromStance != null ? undefined : (await loadSiteTuning(slug))?.look?.relief
    reliefWanted = clampRelief(Number.isFinite(fromUrl) ? fromUrl : fromStance ?? fromWorld ?? reliefWanted)
    setRelief(reliefWanted, spineDatum(manifest))
    reliefManifest(manifest)
    ui.setRelief(reliefWanted)
  }
  if (!stars) {
    stars = await Stars.load()
    if (stars) {
      scene.add(stars.points)
      console.log(`sky: ${stars.count} catalogue stars`)
    }
  }
  if (!galaxy) {
    galaxy = await MilkyWay.load()
    if (galaxy) scene.add(galaxy.mesh)
  }
  retro.clear() // the previous site's paint and signs are gone
  ui.setSearch(null) // the old site's index is meaningless now
  // The start is known before the site is built, so the first kilometre is around the level's
  // point (else the world's home) and not around the bake's photo station.
  const levelIdEarly = url.param('level') ?? await publishedLaunch()
  const [pointsDoc, earlyLevel, vehicleFaults] = await Promise.all([
    loadPoints(slug),
    levelIdEarly ? loadLevel(levelIdEarly).catch(() => null) : Promise.resolve(null),
    // the vehicles this world and the library bring, before anything asks for one
    Promise.all([openWorldVehicles(slug), openLibraryVehicles()]).then((x) => x.flat()),
  ])
  const tryout = openTryout()
  for (const line of vehicleFaults) { console.warn(`vehicles: ${line}`); devNote(`vehicle ${line}`) }
  worldPoints = pointsDoc
  const startPt = startOf(worldPoints, earlyLevel?.start)
  // A STANCE IN THE URL IS WHERE THE CAR WILL BE PUT, so the first kilometre is built around it,
  // not around the level's point a town away: Rich (2026-10-29) opened a stance on 10th Street and
  // sat a full minute on raw ground, sunk below the kerb, while the pump built the home area first.
  const stanceCar = url.decodeStance<Stance>(url.param('stance'))?.car?.p
  const focus = stanceCar && Number.isFinite(stanceCar[0]) && Number.isFinite(stanceCar[2])
    ? { x: stanceCar[0], z: stanceCar[2] }
    : startPt ? { x: startPt.at[0], z: -startPt.at[1] } : null
  // `?knobs=FAR_WORLD:0,TREE_FINE_M:400`: tuning knobs for this page only, set before the world is built, for those that are read once
  for (const kv of url.param('knobs')?.split(',') ?? []) { const [name, v] = kv.split(':'); if (!tuneUI.access.forPage(name, Number(v))) console.warn(`no such knob: ${kv}`) }
  site = await buildSite(manifest, status, LITE, renderer, scene.fog as THREE.FogExp2, season, style, focus ? { focus } : {})
  {
    // the flags, the crossings' posts, and the big roads that are heard from afar
    const built = site, over = (q: { x: number; y: number; z: number }, h: number) => ({ x: q.x, y: (built.groundAt(q.x, -q.y) ?? q.z) + h, z: -q.y })
    const flags = (built.manifest.street ?? []).filter((q) => q.kind === 'flagpole').map((q): Standing => ({ slot: 'flag.loop', ...over(q, (q.h_m ?? 9) - 1) }))
    const posts = (built.manifest.signals?.masts ?? []).map((q): Standing => ({ slot: 'signal.walk', ...over(q, 1.2) }))
    worldSounds.setMap([...flags, ...posts], roadPoints(built.chains()))
  }
  // Built AFTER the site and awaited, because it is bound to `site.groundAt` and because the first
  // thing it does is a 4.3 MB dynamic import. A failure here must not take the world with it: a
  // viewer with no physics is the viewer as it has always been, and a viewer that failed to load
  // is nothing at all.
  // `?phys=1` / `?phys=0` beats the knob, because the knob is read once and this is the only hook
  // that runs before that happens. Same shape as the `relief` block above.
  const physParam = url.param('phys')
  /*
   * A WORLD WITH STUNTS TURNS THE PHYSICS ON BY ITSELF.
   *
   * Rich, 2026-09-29: *"stunts still not drivable"*. They were solid in a probe and scenery in the
   * game, and the reason is here: `PHYS_ENABLED` is 0, so there was no physics world, so a
   * fixture's trimesh had nowhere to go — and the hand-written car follows `groundAt`, which is one
   * height per column and cannot describe a loop at all.
   *
   * So the document decides. If somebody stood a loop up in this world, the world needs the
   * machinery that can hold one; if nobody did, nothing changes and the viewer is as it was.
   * `?phys=0` still wins, because an explicit flag must always beat an inference.
   */
  stuntDoc = await fetchStuntDoc(site.manifest.slug)
  const stuntsNeedPhysics = !!stuntDoc?.fixtures?.length
  /*
   * AND SO DOES A LEVEL WITH TRAFFIC IN IT. The level opens after the site is built, but whether
   * it wants traffic has to be known now — a traffic car is a kinematic body the player can hit,
   * and a jam you drive straight through is not a jam. So the level named in the URL is read
   * here, once, for that one fact; `openLevel` reads it again for everything else.
   */
  const levelId = url.param('level')
  const early = levelId && earlyLevel?.id === levelId ? earlyLevel : levelId ? await loadLevel(levelId).catch(() => null) : null
  const trafficNeedsPhysics = !!early?.simulations?.some((x) => x.kind === 'traffic') || anyTraffic()
  physics = await buildPhysics(site, {
    // `?phys=` first, then the player's own choice (Escape menu → Physics), then what the world
    // needs, then the world's PHYS_ENABLED knob (its tuning.json) — Rich, 2026-09-30: a world may
    // default physics on for the plain viewer, and the menu may overrule it
    enabled: physParam != null ? Number(physParam) > 0 : settings.data.physics === 'on' ? true : settings.data.physics === 'off' ? false : stuntsNeedPhysics || trafficNeedsPhysics || (!!tryout && isCar(tryout)) || undefined,
  }).catch((e) => {
    console.warn('physics: not started —', e)
    return null
  })
  if (physics) { devNote(`physics: ${physics.phys.hz} Hz`); hearBreaks(physics) }
  // the restored PHYS_GRAVITY knob, before anything falls
  applyPhysicsCarTune()
  applySky(season)
  scene.add(site.group)
  armShadows(site.group)
  /*
   * STUNT FIXTURES: the tarmac you see AND the surface you drive on.
   *
   * After the physics, because a fixture's collider is a trimesh in that world — a heightfield
   * cannot hold a loop, since it is one height per column and a loop is above itself. After the
   * site, because the ribbon is stood on the ground and hooked to the road.
   *
   * A site with no `stunts.json` resolves to null and nothing else happens; that is most worlds.
   */
  /*
   * RACES. The throbber on the ground, the gates of whichever race you are in, and the clock.
   *
   * Loaded beside the stunts and for the same reasons: after the site, because the rings are laid
   * on the ground, and tolerant of a world that has none, which is most of them.
   */
  /*
   * THE FIXTURES FIRST, THEN THE RACES: a race gate may be a chosen model, and the model is the
   * fixture layer's to load. Whatever the world wears for its signs, signals and poles is applied
   * here too, on top of the procedural ones the site just drew.
   */
  fixtures = new FixtureLayer(site)
  showWorldPoints()
  scene.add(fixtures.group)
  void loadFixtures(site.manifest.slug)
    .then(async (doc) => {
      await fixtures!.apply(doc)
      for (const p of fixtures!.problems) toast(`fixtures: ${p}`, 'warn', 6000)
      return loadRaces()
    })
    .catch((e) => console.warn('fixtures:', e))

  /*
   * The document was already fetched, above, to decide about physics — building from it here
   * rather than fetching it again is not only a saved request: two fetches can disagree, and a
   * physics world started for fixtures that then fail to load is the worst of both.
   */
  const stuntsHere = makeStuntWorld(site, physics, stuntDoc)
  if (stuntsHere) {
    stuntWorld = stuntsHere
    scene.add(stuntsHere.group)
    devNote(`stunts: ${stuntsHere.count} fixture${stuntsHere.count === 1 ? '' : 's'}${physics ? '' : ' — no physics, so they are scenery'}`)
  }
  // for probes and the console. `tune` is the same knob table the F6 panel drives, so a probe can
  // sweep a knob exactly as Rich would and see the same rebuild — the module's `export let`s
  // cannot be written from outside, and a dynamic import of tuning.ts under HMR is a dead copy.
  // The address index, from the site's own OSM extract. Built after the world is up rather than
  // before it, because it is a convenience and the world is not — and `force-cache` means the
  // file is usually already local, the minimap having asked for it first.
  const searchIndex = new SiteSearch()
  void searchIndex
    .load(manifest)
    .then(() => {
      ui.setSearch((q) => searchIndex.find(q), `${searchIndex.counts.address} addresses`)
    })
    .catch((e) => console.warn('address index:', e))
  ;(window as unknown as { piedmont: unknown }).piedmont = {
    site,
    /**
     * The physics world, or null when `PHYS_ENABLED` is off.
     *
     * A getter, not a value: this object is built once per site load and `physics` is assigned
     * after `buildSite` returns, so a plain property here would be permanently null and every
     * probe would conclude the physics never started.
     */
    get physics() {
      return physics
    },
    /** the level's traffic, or null: `count`, `problems`, `zones`, `entities` */
    get traffic() {
      return traffic
    },
    /** the parked cars somebody has hit */
    get loose() { return loose },
    /** the vehicles left standing about */
    get left() { return left.list },
    /** the boats lying at the shores, and the foam behind the one under way */
    moorings,
    wake,
    setDrive: (on: boolean) => setDrive(on),
    boom,
    scene,
    camera,
    /** the analytic lamp pool (retro.ts), for probes of the FAKE lighting path */
    flood,
    /** every lamp that is not the sun (visuals/lightgrid.ts): `setGroup(key, lamps)`, `stats` */
    /** the detail level in force and the resolution `auto` has settled on; `use` tries one without saving it */
    detail: { now: detailNow, pixels, use: (v: Detail) => { applyDetail(tuneUI, v, false, true); return v } },
    lightGrid,
    /** the shadow cascades and the bounced-light pass, for a probe */
    cascades,
    // probes that need to read PIXELS must render and call gl.readPixels in the same turn: the
    // viewer's renderer has no preserveDrawingBuffer, so a drawImage a frame later reads a
    // cleared buffer and every measurement comes back black
    renderer,
    // the orbit controls re-derive the camera from their own target every frame, so a probe that
    // only writes camera.position gets dragged back; set orbit.target too, as applyStance does
    orbit,
    drive,
    /**
     * The free camera, so a probe can step it by a known dt.
     *
     * Driving it through the real frame loop measures the RENDERER: under swiftshader the loop
     * stalls for seconds while tiles stream, and a "hold W for 1.2 s" probe read 138 m on its
     * first pass and 0 m on the next two. Speed is metres per second of simulation, and this is
     * how you ask for exactly that.
     */
    get fly() { return fly },
    /** the car itself, so a probe can check what the HUD claims against what the car is doing */
    get car() { return drive.car },
    /**
     * lon/lat to the site's PLAN coordinates (east, north metres about the frame anchor) — the
     * same projector the minimap draws with. World is (east, up, -north), so plan y is -worldZ.
     * Exposed because it is the only honest way for a probe to ask which way is north.
     */
    project: (lon: number, lat: number) => siteProjector(site!.manifest.frame as Parameters<typeof siteProjector>[0])(lon, lat),
    tuneDialog: tuneUI.dialog, // probes drive the panel's dock/float through this
    /** the level's program run, or null: `goalText`, `score`, `currency`, `outcome`, `result`, `facts()` */
    get game() { return game },
    /**
     * The finish screen: `open`, `result` (what the program ended with), `buttons` (ids on screen),
     * `choose(id)` presses one as the player would, `draws` the last frame's calls and triangles.
     */
    finish: {
      get open() { return finishView.open && !finishView.capturePending },
      get result() { return game?.result ?? null },
      get buttons() { return [...finishView.root.querySelectorAll<HTMLButtonElement>('.fin-btn')].map((b) => b.dataset.id ?? '') },
      get draws() { return { calls: finishView.lastCalls, triangles: finishView.lastTriangles } },
      choose: (id: string) => { finishView.root.querySelector<HTMLButtonElement>(`.fin-btn[data-id="${id}"]`)?.click() },
    },
    /**
     * GAME MODE, for probes: which view is on, what the program has allowed, the player's
     * settings, the Escape menu and the pause it holds. `chrome.mode` is what is SHOWN
     * (`?ui=`, then the program, then the player's choice).
     */
    chrome: {
      get mode() { return effectiveUiMode() },
      set: (m: UiMode) => chooseUiMode(m),
      policy,
      settings,
      input,
      menu,
      hud: gameHud,
      pause: () => pause(),
      resume: () => resumeGame(),
      get paused() { return paused },
      teleport: (x: number, y: number) => teleportTo(x, y),
    },
    /**
     * THE PRESETS API, which is also the scripting API a program layer calls:
     *
     *   __apex.preset('dusk-rain', { over: 8 })        // tween over eight real seconds
     *   __apex.preset('midwinter', { over: 60 })       // during a cutscene
     *   __apex.preset(__apex.presets.ground)           // back to where the world started
     *
     * `presets` is the library itself — list, snapshot, put, remove, export — and `preset` is the
     * one call a story tells it to make.
     */
    /** get about some other way: `piedmont.mode('helicopter')`, null for the free camera; with nothing, what it is */
    mode: (id?: ModeId | null) => {
      if (id !== undefined) setMode(id)
      return { mode: currentMode(), offered: modesOffered(), ...(me?.id ? me.readout() : {}) }
    },
    get me() { return me },
    /** the ways of getting about, as a program has them (game/modes/api.ts) */
    modes: modesApi,
    /** every vehicle there is: `piedmont.vehicles.define({ ... })` brings one, `.list()` shows them (game/vehicles) */
    vehicles: VEHICLES,
    get people() { return people },
    get powers() { return powers },
    /** run a program from its JavaScript, with no service to build it: `piedmont.runProgram(js)` */
    runProgram: (js: string) => runProgram(js),
    get presets() { return presets },
    preset: (target: string | Record<string, number>, opts?: { over?: number; ease?: 'linear' | 'in' | 'out' | 'inOut'; done?: () => void }) => {
      if (!presets) return null
      const t = presets.apply(target, opts)
      // an instant apply has already written every knob and nothing will tick; a tween re-derives
      // from the loop, one frame at a time
      if (!t) onTuneChange()
      return t ? { over: t.over, stepped: presets.stepped(target) } : { over: 0, stepped: presets.stepped(target) }
    },
    /** the map (game/map/gamemap.ts): open it, zoom it, mark a place, and what it costs (`map.stats()`) */
    get map() { return minimap },
    openMap: (on = true) => openMap(on),
    /** the address index, for probes: `search('1053 route 3')` */
    search: (q: string) => (searchIndex.ready ? searchIndex.find(q) : null),
    searchCounts: () => ({ ready: searchIndex.ready, ...searchIndex.counts }),
    /** the retroreflection rig: what the paint and the signs were told this frame */
    retro: () => ({
      ...retro.count,
      night: +retro.uniforms.uNight.value.toFixed(3),
      lampOn: +retro.uniforms.uLampOn.value.toFixed(3),
      lampPos: retro.uniforms.uLampPos.value.map((v) => [+v.x.toFixed(1), +v.y.toFixed(1), +v.z.toFixed(1)]),
      lampDir: retro.uniforms.uLampDir.value.map((v) => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)]),
      range: retro.uniforms.uLampRange.value,
      cosOuter: +retro.uniforms.uCosOuter.value.toFixed(3),
    }),
    /**
     * Where the engine is, as the spatialiser last decided it: distance to the ears, how much of
     * the cabin bus is in the mix, and the gain the distance curve is holding it to. Exposed
     * because "does the sound come from the car" is not answerable from a screenshot.
     */
    audio: () => ({
      state: engineSound.state, error: engineSound.error,
      muted: engineSound.isMuted, ctx: engineSound.contextState,
      ...engineSound.placement,
    }),
    splats: () => splats.map((f) => f.counts()),
    /** show/hide the captured world WITHOUT a retune — a knob change re-seeds the grass and
     * re-picks the trees, so a probe comparing two frames would be measuring that instead */
    splatsVisible: (on: boolean) => { for (const f of splats) f.group.visible = on },
    splatWeight: (x: number, y: number, z?: number) => splats.reduce((w, f) => Math.max(w, f.weightAt(x, y, z)), 0),
    /**
     * The seam as the shaders see it: sample the coverage raster at a world point.
     *
     * Not `splatWeight`, which also asks whether the tile is resident — that is right for a point
     * query and wrong as a description of what is being drawn, because the raster is geometric
     * and does not move when a tile streams in or out.
     */
    splatSeamAt: (x: number, z: number) => {
      const t = splatMask.uSplatMap.value as THREE.DataTexture | null
      if (!t || !splatCover) return 0
      const b = splatMask.uSplatBox.value
      const u = (x - b.x) / Math.max(1e-3, b.z - b.x)
      const v = (z - b.y) / Math.max(1e-3, b.w - b.y)
      if (u < 0 || u > 1 || v < 0 || v > 1) return 0
      const i = Math.min(splatCover.w - 1, Math.max(0, Math.floor(u * splatCover.w)))
      const j = Math.min(splatCover.h - 1, Math.max(0, Math.floor(v * splatCover.h)))
      return (t.image.data as Uint8Array)[j * splatCover.w + i] / 255
    },
    /** set the seam's strength directly, with no retune — see `splatFadeOverride` */
    splatFade: (v: number | null) => {
      splatFadeOverride = v
    },
    /** the level in force, if `?level=` named one: what a scenario and a simulation will read */
    level: () => level,
    openLevel: (id: string) => openLevel(id),
    /** the rasterised seam: its size and how much of the site a capture covers */
    splatCover: () => (splatCover ? { ...splatCover, cellM: T.SPLAT_MASK_CELL_M, fade: splatMask.uSplatFade.value } : null),
    /** what the canopy overhead is doing to the ambient light, and the numbers behind it */
    light: () => ({ canopyShade: +canopyShade.toFixed(3), baseAmbient: +baseAmbient.toFixed(3), baseEnv: +baseEnv.toFixed(3), foliage: +foliageFraction().toFixed(2), ambient: +ambient.intensity.toFixed(3), env: +scene.environmentIntensity.toFixed(3) }),
    /*
     * DRAW A FRAME THE WAY THE APP DRAWS ONE.
     *
     * Every probe that reads pixels used to call `renderer.render(scene, camera)` itself. Since
     * post-process anti-aliasing arrived that is the WRONG CALL: with a composer the final pass
     * owns the default framebuffer, a bare `renderer.render` draws somewhere else, and
     * `gl.readPixels` then reads a buffer nobody just wrote. It does not throw and it does not
     * come back black — splatseam.mjs reported the capture seam "leaking" 17.6% of a
     * frame at a point whose mask reads zero, with every changed pixel BRIGHTER, which is a very
     * convincing bug report about nothing.
     *
     * So the app exposes its own draw, and probes use it instead of reaching for the renderer.
     */
    /** what the last frame's processor time went on, by section */
    get framePerf() { return framePerf },
    drawFrame: (cam?: THREE.Camera) => {
      if (!composer) return renderer.render(scene, cam ?? camera)
      // a probe that points its own camera somewhere (the sky, a junction) has to point the
      // composer's RenderPass too, or the composer draws the app's view and the probe measures
      // a frame it did not ask for
      if (cam) for (const p of composer.passes) if (p instanceof RenderPass) p.camera = cam
      composer.render()
      if (cam) for (const p of composer.passes) if (p instanceof RenderPass) p.camera = camera
    },
    clouds,
    weather,
    flights,
    lightning,
    /** what is heard: the effects, the surroundings and what they found of the place, the engine */
    sfx,
    worldSounds,
    engineSound,
    THREE, // probes need Raycaster/Vector3 in the page, and there is no other handle on it
    // the world's clock: probes and the console drive time of day through this
    time: {
      get ms() { return worldClock.ms },
      /*
       * MOVING THE CLOCK DOES NOT REBUILD THE ENVIRONMENT MAP HERE.
       *
       * It is owed and the frame loop pays for it under its own budget. A probe that steps the
       * clock hour by hour looking for night -- which is the right way to find night, since
       * headless Chromium runs in UTC -- asked for twenty-four PMREM renders in one tick and
       * crashed the tab.
       */
      set ms(v: number) { worldClock.ms = v; applySky(season, false) },
      home: () => { worldClock.home(); applySky(season, false) },
      parts: (tz = Intl.DateTimeFormat().resolvedOptions().timeZone) => worldClock.parts(tz),
      setLocal: (date?: string, time?: string, tz = Intl.DateTimeFormat().resolvedOptions().timeZone) => {
        worldClock.setLocal(tz, date, time)
        if (date) seasonPinned = false
        applySky(season, false)
      },
      sun: () => sunNow(),
    },

    /** the test rig, from the console as well as the bridge: `piedmont.rig.start()` */
    rig,
    /** the post chain, or null when neither post AA nor the puddle reflections are on */
    get composer() { return composer },
    /** the reflections pass (visuals/ssr.ts), or null while they are simple or the depth is logarithmic */
    get ssr() { return ssrPass },
    probe: carProbeStats,
    tune: {
      tabs: TUNE_TABS,
      names: () => TUNE_TABS.flatMap((t) => t.sections.flatMap((sec) => sec.keys.map((k) => k.name))),
      get: (name: string) => tuneKey(name)?.get(),
      set: (name: string, v: number) => {
        // through the PANEL's own setter, so the slider, its readout, the off-neutral mark and the
        // section's changed dot all follow — a knob set from a probe or from a site's tuning.json
        // has to look exactly like one that was dragged
        if (!tuneUI.access.set(name, v)) return false
        onTuneChange()
        return true
      },
    },
  }
  buildPostAA(postAAFor(slug))
  applyLayers()
  fillInfo(manifest)
  fly ??= new FlyControls(camera, orbit, canvas, (x, z, from) => site?.groundAt(x, z, from) ?? null)
  me ??= new ModePlayer({ behind: () => feel.back, camera, orbit, canvas, scene, physics: () => physics, ground: () => site })
  me.overlay = people.overlay

  // the captured world, if this site has one attached (or ?splats=<world> named one). It is a
  // skin over the bake, never the ground: see docs/dev/specs/PLAN-SPLAT-ROUTES.md.
  for (const f of splats) f.dispose()
  splats = []
  {
    const anchor = manifest.frame?.anchor
    if (anchor) {
      for (const att of await attachmentsFor(slug)) {
        noteCaptureAttached(slug)
        const f = await SplatField.attach(att, anchor, renderer)
        if (!f) continue
        scene.add(f.group)
        splats.push(f)
        toast(`splats: ${att.id} attached`, 'ok', 2500)
      }
    }
    /*
     * THE SEAM. Rasterise every attached capture's envelope into one coverage texture in site
     * metres, and hand it to the built world so it can get out of the way.
     *
     * Once, here, rather than per frame: `weightAt` walks every segment of every capture pass --
     * 7,703 of them on arrowhead-2026-09 -- which is fine a few times and impossible per fragment.
     * The raster IS `weightAt`, sampled on a lattice, so what the shaders draw and what a probe
     * measures cannot drift apart.
     */
    splatCover = null
    if (splats.length && site) {
      const b = manifest.bbox // site metres, (east, north)
      const box = { x0: b[0], z0: -b[3], x1: b[2], z1: -b[1] }
      const env = splats.map((f) => f.envelope())
      const r = rasteriseEnvelope(
        box,
        Math.max(1, T.SPLAT_MASK_CELL_M),
        env.flatMap((e) => e.passes),
        Math.max(...env.map((e) => e.core)),
        Math.max(...env.map((e) => e.fade)),
      )
      // the NUMBERS only: `r` carries the DataTexture, and a probe that prints this should not
      // get six megabytes of pixel data back
      splatCover = { w: r.w, h: r.h, covered: r.covered, segments: r.segments }
      splatMask.uSplatMap.value = r.tex
      splatMask.uSplatBox.value.copy(r.box)
      const pct = (100 * r.covered) / (r.w * r.h)
      console.log(`splats: seam ${r.w}x${r.h} at ${T.SPLAT_MASK_CELL_M} m from ${r.segments} pass segments, ${pct.toFixed(1)}% of the site inside a capture envelope`)
      site.setSplatMask(splatMask)
    }
  }
  attribution.set(manifest)
  minimap = new GameMap(document.body, manifest, placeName(manifest.slug))
  applyHud()
  minimap.onTeleport = (x, y, road) => teleportTo(x, y, road)
  minimap.teleportAllowed = () => policy.teleport && settings.data.mapTeleport
  minimap.onNoWay = () => toast('No way there by road', 'warn', 3500)
  minimap.onArrive = () => toast('You are there', 'ok', 1800)
  minimap.onHold = (k, at) => holdSign.show(k, 'Hold: go there', at)
  minimap.onWant = (on) => openMap(on)
  mapOptions()
  // Per-site knob overrides FIRST — before the car is built, because a knob read at spawn
  // (`PHYS_CAR_SOURCE`, `PHYS_PROFILE`) would otherwise keep the old value until a reload. Still
  // AFTER the panels restored this browser's values so the committed file wins, and still undoing
  // whatever the previous site's file had set.
  {
    const at = manifest.frame?.anchor, place = { lat: at?.lat ?? 39, lon: at?.lon ?? -77 }
    weather.setPlace(place)
    flights.open(slug, place)
    void loadClimate(slug).then((climate) => { if (climate && site?.manifest.slug === slug) { site.manifest.climate = climate; weather.setPlace({ ...place, climate }) } })
  }
  // the last world's upkeep is not this one's; a knob moved in the panel stays moved, as every knob does
  const upkeepHeld = siteTuneAccess.touched?.().has('UPKEEP') ?? false
  if (!upkeepHeld) tuneKey('UPKEEP')?.set(resolveUpkeep(UPKEEP_DEFAULT)!.level)
  const tuned = await applySiteTuning(slug, siteTuneAccess)
  worldModes = tuned.look?.modes ?? null
  worldArms = tuned.look?.arms ?? null
  // the player's Display ▸ Detail outranks the world's own look file on the knobs it governs
  // (DC's tuning.json sets the hero lamp modes, for one); the panel's own overrides still win
  applyDetail(tuneUI, detailNow(), false, true)
  const urlQ = url.read().params
  const st = readStanceParam()
  const resume = st && st.site === slug ? null : readResume(slug)
  if (st && st.site === slug) {
    applyStance(st)
    // park the applied frame as this site's resume point, then take the link out of the address bar
    // so a reload resumes it instead of re-reading it (see `clearStanceParam`)
    saveResume()
    clearStanceParam()
  } else if (resume) applyStance(resume)
  else if (startOf(worldPoints, null)) goToStart(null)
  else toPhoto()
  // the world's own look (tuning.json `look`, written by the world editor): the URL's ?style and
  // ?season win, so a shared link keeps saying what it said. Applied AFTER the stance, so a saved
  // or shared view's style gives way to the world's, as before.
  if (tuned.look?.style && !urlQ.get('style') && isStyle(tuned.look.style) && tuned.look.style !== style) setStyle(tuned.look.style)
  if (tuned.look?.season && !urlQ.get('season') && SEASONS.includes(tuned.look.season as Season) && tuned.look.season !== season) setSeason(tuned.look.season as Season)
  // how well it is kept: the world's own word, then the player's (Display > Upkeep), then the link's; a level's comes after
  worldUpkeep = resolveUpkeep(tuned.look?.upkeep) ? tuned.look!.upkeep : T.UPKEEP
  const mineUpkeep = settings.data.upkeep ?? 'world'
  if (!upkeepHeld) setUpkeep(mineUpkeep === 'world' ? worldUpkeep : mineUpkeep, false)
  if (urlQ.get('upkeep')) setUpkeep(Number.isFinite(Number(urlQ.get('upkeep'))) ? Number(urlQ.get('upkeep')) : urlQ.get('upkeep'), false)
  // when it opens; a shared view keeps its own hour, a level's comes after this, and so does the player's own
  if (tuned.look?.time && !(st && st.site === slug)) { setClock(undefined, tuned.look.time); applySky(season, false) }
  if (tuned.applied || tuned.unknown.length || tuned.kept.length) {
    onTuneChange()
    toast(`${slug}: ${tuned.applied} site knobs applied${tuned.kept.length ? `, ${tuned.kept.length} left as you set them (${tuned.kept.slice(0, 3).join(', ')})` : ''}${tuned.unknown.length ? `, ${tuned.unknown.length} unknown (${tuned.unknown.slice(0, 3).join(', ')})` : ''}`, 'ok', 4000)
  } else clearStatus()

  /*
   * THE LEVEL, LAST. `?level=<id>` dresses the world that was just loaded: its time and weather,
   * the assets in it, the captures over it. Last because everything it sets is a setting ON the
   * site, so it has to win over the site's own tuning.json rather than be overwritten by it.
   */
  /*
   * THE PRESETS LIBRARY, and the GROUND STATE it comes home to.
   *
   * The ground state is computed from the DOCUMENTS — the code defaults for every world-scope
   * knob, then the world's tuning.json — and not read off the live knobs, because by the time
   * this runs the panel has already restored whatever this browser was last playing with, and a
   * ground state that includes somebody's scratch values is not a ground state. See
   * docs/dev/specs/PLAN-GAME-PIPELINE.md.
   */
  {
    const doc = await loadSiteTuning(slug)
    const codeWorld: Record<string, number> = {}
    for (const k of worldKnobs(TUNE_TABS)) codeWorld[k.name] = k.default
    const worldValues: Record<string, number> = {}
    for (const [k, v] of Object.entries(doc?.values ?? {})) if (k in codeWorld) worldValues[k] = v
    presets = new Presets(TUNE_TABS, siteTuneAccess, resolve(codeWorld, worldValues))
    const lib = await loadPresets(slug)
    const r = presets.load(lib)
    for (const d of r.dropped) toast(`presets: ${d}`, 'warn', 5000)
    // the tab is built once and cached; without this the previous world's library stays on screen
    tuneUI.invalidatePresets()
  }

  const wantLevel = url.param('level')
  if (wantLevel) await openLevel(wantLevel)
  else {
    const id = await publishedLaunch()
    if (id) await openLevel(id)
  }
  if (!level) { people.open(await loadPeople(slug), null); powers.open(await loadPickups(slug), null) }
  // there will be passers-by: their bodies and shaders are made now and not on the first street
  if (site?.walks && T.PEOPLE_ROAM > 0) people.need()
  // a BARE world with the knob already on: the switch is a world setting, so bring traffic up
  // without waiting for the slider to move (a stage's own openLevel call has handled it above)
  if (!level && !traffic && anyTraffic() && site) {
    lastDensityKnob = T.TRAFFIC_DENSITY
    lastRoamKnob = roamKey()
    void buildTraffic({ kind: 'traffic' })
  }
  // after the level, so "now" wins over the level's saved clock and a pinned time wins over both
  applyClockPin()
  // last of all, because a game keeps its own hours
  const wantGame = url.param('game')
  if (wantGame && !level) await openGame(wantGame)
  if (tryout) setMode(tryout)
  void refreshStages()
}

/** a time of day as a world or a level writes it: by the clock of the place ("17:40"), or by its sun ("sunset-45m") */
function setClock(date: string | undefined, time: string | undefined): void {
  if (date) worldClock.setLocal(siteZone(), date, undefined)
  const s = sunNow(), at = time ? sunMoment(time, worldClock.ms, s.lat, s.lon) : null
  if (at !== null) worldClock.ms = at
  else if (time) worldClock.setLocal(siteZone(), undefined, time)
}
function applyClockPin() {
  const pin = readClockPin(localStorage, sessionStorage)
  if (!pin || !site) return
  if (pin.follow === 'now') worldClock.home()
  else worldClock.setLocal(siteZone(), pin.date ?? realDate(), pin.time)
  applySky(season, false)
}

/** The stage a published game opens on. The editor does not serve this file, so a 404 or an HTML page is "no launch". */
async function publishedLaunch(): Promise<string | null> {
  try {
    const r = await fetch('/game.json', { cache: 'no-cache' })
    const type = r.headers.get('content-type') ?? ''
    if (!r.ok || !/json/i.test(type)) return null
    const j = await r.json() as { launch?: string | null }
    return j.launch || null
  } catch {
    return null
  }
}

/**
 * The stages set in the world on screen, for the drawer. `/api/levels` is the world editor's
 * list (and a static object at the same path in a deployed bundle); no service is no stages,
 * not an error.
 */
async function refreshStages() {
  const slug = site?.manifest.slug
  if (!slug) return
  let levels: { id: string; world: string; name?: string | null; launch?: boolean; home?: boolean }[] = []
  try {
    const r = await fetch(`${DATA_BASE}/api/levels`, { cache: 'no-cache' })
    if (r.ok) levels = (((await r.json()) as { levels?: { id: string; world: string; name?: string | null; launch?: boolean; home?: boolean }[] }).levels ?? []).filter((l) => l.world === slug)
    launchLevelId = levels.find((l) => l.launch)?.id ?? levels.find((l) => l.home)?.id ?? null
    stageList = levels
  } catch {
    /* no editor behind this page */
  }
  ui.setStages(levels, level?.id ?? null)
}

/**
 * The world's named look snapshots, and the animator that moves between them.
 *
 * Rebuilt per site, because the library, the ground state and the knobs it may touch all belong
 * to the world. Null before the first site has loaded, which is the only state the scripting API
 * has to guard for.
 */
let presets: Presets | null = null

/** Apply a level to the site on screen, and say plainly what did not apply. */
async function openLevel(id: string) {
  const lvl = await loadLevel(id)
  if (!lvl) return toast(`no level "${id}"`, 'warn', 4000)
  /*
   * THE CAR THE LEVEL NAMES. Fetched here, before anything can press Tab.
   *
   * Every way this can fail is ordinary — no `player`, no asset service, an asset that has no
   * dynamics document yet — and every one of them means "the default chassis" rather than "no car".
   * Refusing to drive because a catalog entry is missing would be the worst of the options.
   */
  /*
   * PHYSICS, IF THE LEVEL NEEDS IT AND THE SITE DID NOT. The site starts physics for a level named
   * in the URL; a level opened from the menu arrived after the site was built, with no physics —
   * so its traffic had no bodies and the player drove the kinematic car through it (Rich,
   * 2026-09-30: "traffic has no collisions for some reason, I drive right through other cars").
   */
  const needsPhysics = !!lvl.simulations?.some((x) => x.kind === 'traffic')
  if (needsPhysics && !physics && site) {
    physics = await buildPhysics(site, { enabled: true }).catch((e) => { console.warn('physics: not started —', e); return null })
    if (physics) { devNote(`physics: ${physics.phys.hz} Hz`); hearBreaks(physics) }
  }
  playerVehicle = null
  playerModel = null
  // a level may name any vehicle there is; it is given to the player at the start, below
  const named = lvl.player?.vehicle && VEHICLES.has(lvl.player.vehicle) && !isBuild(lvl.player.vehicle) ? lvl.player.vehicle : null
  if (lvl.player?.vehicle && !named) {
    /*
     * A BUILD FIRST, THEN A CATALOG ITEM. `player.vehicle` may name a vehicle build — a model plus
     * the dynamics somebody tuned for it, which is what the vehicles screen and the `vehicle_save`
     * tool make — or a bare catalog id, whose dynamics (if any) sit on the item itself. The build
     * wins because it is the thing that was configured on purpose.
     */
    let modelId = lvl.player.vehicle
    try {
      const build = (await assetsvc.builds<{ id: string; asset: string | null; doc?: VehicleDoc }>('vehicles')).find((b) => b.id === lvl.player!.vehicle)
      if (build) {
        playerVehicle = build.doc ?? null
        if (build.asset) modelId = build.asset
      } else {
        const item = await assetsvc.get(lvl.player.vehicle)
        playerVehicle = (item?.vehicle as VehicleDoc | undefined) ?? null
      }
      if (!playerVehicle) toast(`${lvl.player.vehicle} has no dynamics saved — driving the default chassis`, 'warn', 5000)
      playerWeaponSounds = null
      if (playerVehicle?.mounts?.length) {
        const ids = new Set(playerVehicle.mounts.map((m) => m.weapon))
        const fires = (await assetsvc.builds<{ id: string; doc?: WeaponDoc }>('weapons').catch(() => []))
          .filter((w) => ids.has(w.id) && w.doc?.audio?.fire).map((w) => w.doc!.audio.fire!)
        if (fires.length) playerWeaponSounds = { 'gun.fire': fires }
      }
    } catch {
      toast(`could not read ${lvl.player.vehicle} — driving the default chassis`, 'warn', 5000)
    }
    // The MODEL, fitted to whatever chassis we ended up with. Null for every ordinary reason — no
    // mesh on the asset, a file that will not decode — and the wedge is the fallback, never no car.
    const spec = (playerVehicle ?? defaultVehicle('hero-car')).spec
    playerModel = await loadCarModel(modelId, spec, playerVehicle?.mesh, playerVehicle?.finish)
    if (playerModel) devNote(`car: ${lvl.player.vehicle} (${playerModel.variant}, ×${playerModel.scale.toFixed(2)}, ${playerModel.glazed} glazed)`)
    else toast(`${lvl.player.vehicle} has no usable model — driving the default body`, 'warn', 5000)
  }
  levelCar = { vehicle: playerVehicle, model: playerModel }
  levelBody = playerModel?.object.clone(true) ?? null
  const report = await applyLevel(lvl, {
    world: site?.manifest.slug ?? '',
    setTimeLocal: (date, time) => {
      setClock(date, time)
      applySky(season, false)
    },
    setWeather: (w) => setWeatherSelection(w as Weather),
    setUpkeep: (u) => setUpkeep(u, false),
    applyPreset: (p) => {
      if (!presets) return null
      if (typeof p === 'string' && !presets.get(p)) return null
      presets.apply(p)
      onTuneChange()
      const n = typeof p === 'string' ? Object.keys(presets.get(p)?.values ?? {}).length : Object.keys(p).length
      return n
    },
    setSeason: (x) => { if (SEASONS.includes(x as Season)) setSeason(x as Season) },
    place: async (items: LevelPlacement[]) => {
      if (!site) return 0
      const catalog = await loadCatalog()
      // the level's own frame: [x, y] in site metres, y north, which is what placements.json uses
      const mapped = items.map((p) => ({ asset: p.asset, x: p.at[0], y: p.at[1], z: p.at.length > 2 ? p.at[2] : undefined, yaw: p.yaw ?? 0 }))
      const g = await buildPlacements(mapped as never, catalog, (x: number, z: number) => site?.groundAt(x, z) ?? 0)
      site.layers.placements.add(...g.children.slice())
      return mapped.filter((m) => catalog.has(m.asset)).length
    },
    attachSplats: async (names) => {
      const anchor = site?.manifest.frame?.anchor
      if (!anchor) return 0
      let n = 0
      for (const att of await attachmentsFor(site!.manifest.slug)) {
        if (!names.includes(att.id)) continue
        if (splats.some((f) => f.id === att.id)) { n++; continue }
        const f = await SplatField.attach(att, anchor, renderer)
        if (!f) continue
        scene.add(f.group)
        splats.push(f)
        n++
      }
      return n
    },
    say: (m) => toast(m, 'ok', 4000),
  })
  level = lvl
  void refreshStages()
  for (const s of report.skipped) toast(`${lvl.id}: ${s.part} — ${s.why}`, 'warn', 6000)
  /*
   * THE TRAFFIC THE LEVEL ASKS FOR. Built here, after the site and after the level's own
   * placements, because a car needs a road to stand on and a set to be made of. Physics was
   * started for it at site build (see `trafficNeedsPhysics`); without it the cars still drive,
   * they just cannot be hit.
   */
  const levelTraffic = lvl.simulations?.find((x) => x.kind === 'traffic') as TrafficSpec | undefined
  // the TRAFFIC_DENSITY knob can put traffic on the roads of ANY level, whether or not it asked
  const wantTraffic = levelTraffic ?? (anyTraffic() ? ({ kind: 'traffic' } as TrafficSpec) : undefined)
  if (wantTraffic) await buildTraffic(wantTraffic)
  else {
    traffic?.dispose()
    traffic = null
  }
  /*
   * THE CAR IS REBUILT FOR THE LEVEL. `drive.car` is made once and kept, so a car built before the
   * level opened — the default wedge, on the kinematic model — stayed after it, wearing nothing
   * the level said. Throw it away; the next Tab (or the program's `transport('drive')`) makes the
   * level's car, on the level's physics.
   */
  clearLeft()
  dropCars()
  if (drive.car) {
    const wasDriving = drive.on
    if (wasDriving) setDrive(false)
    scene.remove(drive.car.mesh)
    ;(drive.car as { free?: () => void }).free?.()
    drive.car = null
    carId = 'drive'
    carMove = undefined
    playerVehicle = levelCar.vehicle
    playerModel = levelCar.model
    carSounds.drop()
    if (wasDriving) setDrive(true)
  }
  // the level's start (its point, else the world's home) in its mode — the level's `mode` was
  // validated and stored and never applied; a point's own mode wins over it
  if (lvl.start || lvl.mode || startOf(worldPoints, null)) goToStart(lvl.mode ?? null)
  if (named) setMode(named, whereFrom(), false)
  // whoever the editor placed for this level, where the player can be found
  people.open(await loadPeople(site!.manifest.slug), lvl.id)
  powers.open(await loadPickups(site!.manifest.slug), lvl.id)
  // and the program, last: it may read the traffic and the races, so both are in place first
  if (lvl.program) await startProgram(lvl.program)
  else { rerun = null; stopProgram() }
}

/** the level in force, for the probe surface and for whatever runs simulations later */
let level: Awaited<ReturnType<typeof loadLevel>> = null
/** the stage a finished or failed run returns to, when the level says `home` */
let launchLevelId: string | null = null

/** the stage this outcome leads to (the level's `next`, or `onFail`), or null to stay */
function stageAfter(outcome: 'win' | 'lose' | 'abandoned'): string | null {
  if (outcome === 'abandoned' || !level) return null
  const raw = outcome === 'win' ? level.next : (level.onFail ?? level.next)
  const go = raw === 'home' || raw === '' ? launchLevelId : typeof raw === 'string' ? raw : null
  return !go || go === level.id ? null : go
}
function goToStage(id: string): void {
  url.navigate({ set: { level: id } })
}
/** a run that ended with no finish screen moves on by itself, as it always did */
function advanceStage(outcome: 'win' | 'lose' | 'abandoned'): void {
  const go = stageAfter(outcome)
  if (go) window.setTimeout(() => goToStage(go), 1400)
}
/** the level's traffic, once a level with a traffic simulation has opened */
let traffic: TrafficLayer | null = null

/**
 * (Re)build the traffic layer from a spec.
 *
 * Called when a level opens, and again live when `TRAFFIC_DENSITY` is raised on a world that had no
 * traffic simulation to begin with — the knob is the switch that puts cars on every road. The
 * layer owns the streets, the models, the bodies and the meshes; this only decides when one exists.
 */
async function buildTraffic(want: TrafficSpec): Promise<void> {
  traffic?.dispose()
  traffic = null
  if (!site) return
  traffic = new TrafficLayer(site, actors, physics)
  scene.add(traffic.group)
  // each car model's shaders, compiled in the background as the model loads rather than on the
  // frame its first car is drawn (KHR_parallel_shader_compile where the driver has it)
  traffic.warm = (o) => { void warmup.add(o) }
  // every hit on a car goes to whatever program is listening, in the program's frame (site metres)
  traffic.onHit(tellHit)
  /*
   * THE TRAFFIC'S CRASHES, placed where they happen, in each car's own voice, and rationed: a
   * pile-up reports hundreds of contacts a second and SFX_TRAFFIC_CRASH_PER_S of them are heard.
   * The player's own contacts are left to `watchPlayerImpacts`, which already plays them —
   * anything within three metres of the player's car is taken to be one of those.
   */
  traffic.onCrash(hearCrash)
  try {
    const n = await traffic.load(site.manifest.slug, want, camera.position)
    // cars going about their day are not news
    if (!traffic.roaming) devNote(`traffic: ${n} cars`)
    for (const p of traffic.problems) toast(`traffic: ${p}`, 'warn', 6000)
    if (!n && !traffic.roaming) toast(`${level?.id ?? 'level'}: traffic asked for, but no zone or density put a car anywhere`, 'warn', 6000)
  } catch (e) {
    toast(`traffic: ${String((e as Error).message ?? e)}`, 'warn', 8000)
  }
}
function tellHit(ev: TrafficHitEvent): void {
  if (!trafficHitFns.size) return
  const info: TrafficHitInfo = { entity: ev.e, effect: ev.effect, force: ev.force, weapon: ev.weapon, at: { x: ev.at.x, y: -ev.at.z, z: ev.at.y } }
  for (const fn of trafficHitFns) fn(info)
}
let crashTokens = 0
let crashTokensAt = 0
function hearCrash(ev: TrafficCrashEvent): void {
  const now = performance.now()
  crashTokens = Math.min(T.SFX_TRAFFIC_CRASH_PER_S, crashTokens + ((now - crashTokensAt) / 1000) * T.SFX_TRAFFIC_CRASH_PER_S)
  crashTokensAt = now
  if (crashTokens < 1) return
  const c = crashSlot(ev.peak, T.CRASH_LIGHT_NS, T.CRASH_HEAVY_NS)
  if (!c) return
  const p = drive.car?.pos
  if (p && Math.hypot(p.x - ev.at.x, p.z - ev.at.z) < 3) return
  crashTokens -= 1
  sfx.play(c.slot, { at: ev.at, gain: c.gain, scopes: [ev.sounds], ref: c.slot === 'crash.heavy' ? 25 : undefined })
  if (c.glass) sfx.play('crash.glass', { at: ev.at, gain: 0.6, scopes: [ev.sounds] })
}

/** the parked cars somebody has hit: bodies of their own, with or without traffic about (game/traffic/loosecars.ts) */
let loose: LooseCars | null = null
let looseFor: object | null = null
function looseCars(): LooseCars | null {
  if (loose && looseFor === physics) return loose
  loose?.dispose()
  loose = physics ? new LooseCars(physics) : null
  looseFor = physics
  if (loose) { scene.add(loose.group); loose.onHit(tellHit); loose.onCrash(hearCrash) }
  return loose
}
/** the player's cars with nobody in them (game/vehicle/stoodcars.ts) */
const stood = new StoodCars(() => physics, () => {
  const mine = drive.on || coasting > 0 ? null : thisCar(), out: ReturnType<StoodCars['cars']> = []
  for (const o of mine ? [mine, ...garage] : garage) if (o.car instanceof RapierCar) out.push({ car: o.car, box: carBox(o.car, o.vehicle), kg: o.vehicle?.spec.mass ?? 1500, body: o.car === drive.car ? null : o.model?.object ?? null })
  return out
})
/** what is heavy and on the move this frame */
let heavies: Mover[] = []
/** Before the physics steps: who is about to be run into has a body by then. */
function tickLoose(dt: number): void {
  heavies = []
  const l = looseCars()
  if (!l || !physics) return
  const movers: Mover[] = []
  if (drive.on && drive.car instanceof RapierCar && !rig.on) {
    const p = drive.car.pos, v = physics.phys.world.getRigidBody(drive.car.bodyHandle)?.linvel()
    if (v) movers.push({ x: p.x, y: p.y, z: p.z, vx: v.x, vz: v.z, r: 1 })
  }
  // a motorcycle wakes a parked car as a car does; a walker does not move one
  if (me?.held && me.row && me.row.mass > 150) movers.push({ x: me.pos.x, y: me.pos.y + 0.6, z: me.pos.z, vx: me.vel.x, vz: me.vel.z, r: me.row.body.radius, long: me.row.board?.size[0], carried: me.row.mass })
  traffic?.movers((x, y, z, vx, vz) => movers.push({ x, y: y + 0.6, z, vx, vz, r: 1.6 }))
  l.tick(dt, camera.position, movers, streetLights())
  stood.tick(dt, camera.position, movers)
  heavies = movers
  if (traffic) { const s: { x: number; y: number }[] = []; l.each((x, z) => s.push({ x, y: -z }))
    // what somebody got out of in the middle of the road is in the way as well
    for (const v of left.list) s.push({ x: v.box.at.x, y: -v.box.at.z })
    for (const o of garage) s.push({ x: o.car.pos.x, y: -o.car.pos.z })
    if (!drive.on && drive.car) s.push({ x: drive.car.pos.x, y: -drive.car.pos.z })
    traffic.strays = s
  }
}
/** what the player fires (M), and the bang where it lands */
let missiles: MissileLayer | null = null
/**
 * The test rig (game/session/testrig.ts): drives the spine and shoots the traffic on its own, so a
 * probe can hold the frame against a repeatable worst case. `apex.rig.start()` / `.stop()`.
 */
const rig = new TestRig({
  path: () => site?.manifest.spine.coords.map(([x, y]) => [x, -y] as [number, number]) ?? null,
  car: () => drive.car,
  ensureDriving: () => { if (!drive.on) setDrive(true) },
  // the traffic's yaw is the site's (atan2(north, east)); the car's is atan2(z, x), its mirror
  trafficNear: (x, z, r) => (traffic?.carsNear(x, z, r, 400) ?? []).filter((c) => !c.loose).map((c) => ({ x: c.x, z: c.z, yaw: -c.yaw })),
  targetAhead: (from, forward, r) => {
    let best: THREE.Vector3 | null = null
    let bestD = Infinity
    for (const c of traffic?.carsNear(from.x, from.z, r, 60) ?? []) {
      if (c.loose) continue
      const dx = c.x - from.x, dz = c.z - from.z
      const d = Math.hypot(dx, dz)
      if (d < 6) continue
      // within 35° of the nose
      if ((dx * forward.x + dz * forward.z) / d < 0.82) continue
      if (d < bestD) { bestD = d; best = new THREE.Vector3(c.x, c.y + 0.7, c.z) }
    }
    return best
  },
  fire: (dir) => fireMissile(dir),
  ghost: (on) => { if (drive.car instanceof RapierCar) drive.car.setGhost(on) },
})
/** the machine gun (weaponfx.ts): tracers, flashes, and the hits handed to the traffic */
let gun: GunLayer | null = null
/** the hardware on the player's car, and where its muzzles are */
let mounted: Mounted | null = null
/** the fixture overrides for the weapons, resolved when the car is armed; null = the built-ins */
let weaponModels: { launcher: THREE.Object3D | null; gun: THREE.Object3D | null; missile: THREE.Object3D | null } | null = null

/**
 * Hang the launcher and the guns on a freshly built car. The Fixtures tab may have chosen a
 * generated model for any of the three classes; otherwise the built-ins from weaponfx.ts.
 */
async function armCar(car: DrivableCar): Promise<void> {
  const s = (playerVehicle ?? defaultVehicle('hero-car')).spec
  const spec = { length: s.length ?? 4.5, width: s.width ?? 1.9, height: s.height ?? 1.5 }
  if (!weaponModels) {
    const [launcher, gunModel, missile] = await Promise.all([
      fixtures?.fixtureModel('missile-launcher') ?? null,
      fixtures?.fixtureModel('machine-gun') ?? null,
      fixtures?.fixtureModel('missile') ?? null,
    ])
    weaponModels = { launcher, gun: gunModel, missile }
  }
  if (drive.car !== car) return // rebuilt while the models loaded
  mounted?.root.removeFromParent()
  mounted = mountWeapons(spec, weaponModels)
  car.mesh.add(mounted.root)
}

/** The gun's world muzzles this frame, from each gun's own pivot: a turned gun fires where it points. */
function muzzlesNow(): THREE.Vector3[] {
  if (!mounted || !drive.car) return []
  return mounted.muzzles.map((m) => { m.pivot.updateWorldMatrix(true, false); return m.pivot.localToWorld(m.offset.clone()) })
}

/**
 * How far a kind of mount may turn: the panel's knob, capped further by the vehicle document's
 * `turret` block when it has one. 0 is a fixed mount.
 */
function turretLimits(kind: 'gun' | 'missile'): { yaw: number; pitch: number } {
  const doc = (playerVehicle ?? defaultVehicle('hero-car')).turret
  const yawKnob = kind === 'gun' ? T.GUN_TURRET_YAW_DEG : T.MISSILE_TURRET_YAW_DEG
  const pitchKnob = kind === 'gun' ? T.GUN_TURRET_PITCH_DEG : T.MISSILE_TURRET_PITCH_DEG
  const yawDoc = kind === 'gun' ? doc?.gun_yaw_deg : doc?.missile_yaw_deg
  const pitchDoc = kind === 'gun' ? doc?.gun_pitch_deg : doc?.missile_pitch_deg
  const yaw = Math.min(yawKnob, yawDoc ?? 180), pitch = Math.min(pitchKnob, pitchDoc ?? 180)
  return { yaw: (Math.max(0, yaw) * Math.PI) / 180, pitch: (Math.max(0, pitch) * Math.PI) / 180 }
}

/**
 * The turret's angles for a kind of mount, in the car's frame (yaw right-positive, pitch
 * up-positive), from the camera's look-around and clamped to the mount's limits. At neutral both
 * are zero: the nose.
 */
function turretAngles(kind: 'gun' | 'missile'): { yaw: number; pitch: number } {
  const lim = turretLimits(kind)
  // the camera's look-around yaw is positive to the LEFT (a rotation about up takes the nose that
  // way) and its pitch positive DOWN; the turret counts right and up
  const yaw = THREE.MathUtils.clamp(-(drive.yaw + drive.stickYaw), -lim.yaw, lim.yaw)
  const pitch = THREE.MathUtils.clamp(-Math.max(-0.8, Math.min(0.8, drive.pitch + drive.stickPitch)), -lim.pitch, lim.pitch)
  return { yaw, pitch }
}

/** where a mount's rounds go this frame: its turret angles, in the world */
function aimOf(car: DrivableCar, kind: 'gun' | 'missile'): THREE.Vector3 {
  const { yaw, pitch } = turretAngles(kind)
  const cp = Math.cos(pitch)
  // the car mesh's frame: +X forward, +Y up, +Z right
  return new THREE.Vector3(cp * Math.cos(yaw), Math.sin(pitch), cp * Math.sin(yaw)).applyQuaternion(car.mesh.quaternion).normalize()
}

/** Swing the mounts toward their aim, TURRET_SLEW radians a second. Every frame the car is driven. */
function aimTurrets(dt: number): void {
  if (!mounted) return
  const k = 1 - Math.exp(-T.TURRET_SLEW * dt)
  for (const t of mounted.turrets) {
    const want = turretAngles(t.kind)
    // yaw about the mount's up (a positive three rotation about +Y turns +X toward -Z, our left),
    // then pitch about the turned right axis: order YZX
    const e = t.pivot.rotation
    e.order = 'YZX'
    e.y += (-want.yaw - e.y) * k
    e.z += (want.pitch - e.z) * k
  }
}

/** the layer every mounted machine gun fires through, a car's or a helicopter's */
function gunLayer(): GunLayer | null {
  if (!physics || !site) return null
  if (!gun) {
    gun = new GunLayer({
      hitTest: (from, to) => {
        const d = to.clone().sub(from)
        const len = d.length()
        if (len < 1e-4) return null
        d.divideScalar(len)
        const toi = physics!.sweepHit(from, d, len, 0.12, ownBody())
        const who = people.crowd?.along(from.x, -from.z, from.y, d.x, -d.z, d.y, toi ?? len, 0.12)
        return who ? from.clone().addScaledVector(d, who.t) : toi === null ? null : from.clone().addScaledVector(d, toi)
      },
      groundAt: (x, z) => site?.groundAt(x, z) ?? null,
      lowerAt: (x, z) => site?.physGroundAt(x, z) ?? null,
      // a round that lands on a car knocks it loose and shoves it; one on a soft prop breaks it
      onHit: ({ at, dir }) => {
        const w = weaponsNow()
        const c = people.crowd, who = c?.along(at.x - dir.x * 0.4, -(at.z - dir.z * 0.4), at.y - dir.y * 0.4, dir.x, -dir.z, dir.y, 1.2, 0.2)
        if (c && who) c.hurt(who.e, 100 * w.gunDamage, { by: c.me.e, how: 'gun', force: 2, from: { x: at.x - dir.x * 3, y: -(at.z - dir.z * 3) } })
        else if (looseCars()?.shoot(at, dir, w.gunImpulse, 0.35, w.gunDamage) || traffic?.shoot(at, dir, w.gunImpulse, 0.35, w.gunDamage) || stood.shoot(at, dir, w.gunImpulse, w.gunDamage) || left.shoot(at, dir, w.gunImpulse)) {
          sfx.play('gun.hit', { at })
          if (Math.random() < 0.2) sfx.play('gun.ricochet', { at, gain: 0.7 })
        } else {
          physics?.explode(at, { radius: 0.8, impulse: 0.5, breakAt: 1 })
          // the road, or something standing on it: a round within a hand of the ground is dirt
          const g = site?.groundAt(at.x, at.z, at.y) ?? null
          const low = g !== null && at.y - g < 0.35
          sfx.play(low ? 'gun.hit.ground' : 'gun.hit', { at, gain: 0.8 })
          if (Math.random() < (low ? 0.08 : 0.25)) sfx.play('gun.ricochet', { at, gain: 0.7 })
        }
      },
      // the report is the player's own: unplaced, at the gain the knob says, in this car's voice
      onFire: () => { sfx.play('gun.fire', { gain: T.SFX_GUN_GAIN, scopes: [playerWeaponSounds, playerVehicle?.sounds] }); gunfire() },
    })
    scene.add(gun.group)
  }
  return gun
}
/** Hold the trigger: the gun fires at its rate from alternating muzzles, along the nose. */
function fireGun(dt: number): void {
  const gun = drive.on && drive.car ? gunLayer() : null
  if (!gun || !drive.car) return
  const muzzles = muzzlesNow()
  const from = muzzles.length ? muzzles : [drive.car.pos.clone().add(drive.car.forward.clone().multiplyScalar(2.2)).add(new THREE.Vector3(0, 0.6, 0))]
  gun.fire(from, playerAim(drive.car, 'gun'), dt)
}
/*
 * A GUN HELD OUT, where a vehicle has none of its own (game/powers/armout.ts): RB, Ctrl or the right mouse
 * button holds it out of the driver's window or in a rider's left hand and turns the look into the aim;
 * LB, Space, J or a click fires it. What is in the hand is what fires; with nothing there, what the
 * program, the panel or the world lends a driver, which is nothing unless one of them says so.
 */
const armOut = new ArmOut()
scene.add(armOut.group)
/** cars off the street, and builds with nothing mounted: the driver's own gun is all there is */
const bare = new WeakSet<DrivableCar>()
const mouseAim = { on: false, fire: false }
/** `state`: held out now; `on`: there was a vehicle for it last frame; `said`: when it was said that there is none */
const armNow = { out: false, seat: false, said: 0, sight: 0 }
const inBare = () => drive.on && !!drive.car && bare.has(drive.car)
/** what this vehicle has to hold a gun out of: a car's window, somebody's own hand, or nothing */
function gunSeat(): 'car' | 'rider' | null {
  if (drive.on) return inBare() ? 'car' : null
  if (!me?.held || !me.row || me.row.scheme === 'foot') return null
  return (me.row.scheme === 'ground' || me.row.scheme === 'flap') && me.row.name !== modeRow('bird').name && me.id !== 'winged' && !(me.row.guns && airGuns()) ? 'rider' : null
}
const airGuns = () => gameArms.aircraft ?? worldArms?.aircraft !== false
/** once a frame, before the look is read: is it out, and is there anything to hold */
function tickArm(dt: number): void {
  const seat = gunSeat()
  if (!seat) {
    if (armNow.seat) { powers.putBack(); mouseAim.on = mouseAim.fire = false }
    armNow.seat = armNow.out = false
    if (me) me.aiming = false
    armOut.drop()
    return
  }
  armNow.seat = true
  const scheme = drive.on ? 'car' : me!.row!.scheme
  const held = (a: Action) => (seat === 'car' ? input.held(a) : input.heldBeside(a, scheme))
  const air = scheme === 'flap', shoot = air ? input.held('airFire') : held('gun') || radHold.gun
  let out = !paused && !menu.open && (shoot || mouseAim.on || (!air && held('fire')))
  if (out && !powers.driversGun(sidearm(gameArms.hand, T.DRIVER_GUN, worldArms))) {
    out = false
    if (performance.now() - armNow.said > 6000) { armNow.said = performance.now(); toast('No gun to hand', 'info', 1200) }
  }
  armNow.out = out
  if (me) me.aiming = out && seat === 'rider'
  if (!paused) armOut.step(dt, out)
}
/** after the camera is where it is: the arm along the view, and the shot */
function placeArm(): void {
  const seat = gunSeat(), crowd = people.crowd
  if (!seat || !crowd || armOut.k <= 0) return
  const arm = crowd.powers?.gun(crowd.me.e) as { doc: Parameters<typeof heldOf>[0] } | null | undefined, held = heldOf(arm?.doc ?? null)
  const at = powers.viewAim(camera, field)
  if (!held || !at) return
  const way = new THREE.Vector3(at.at.x, at.at.z, -at.at.y)
  if (seat === 'car' && drive.car && !drive.cockpit) {
    const s = (playerVehicle ?? defaultVehicle('hero-car')).spec, h = s.height ?? 1.5, half = (s.width ?? 1.9) / 2
    const from = drive.car.mesh.localToWorld(new THREE.Vector3(0.1, h * 0.8, -half))
    armOut.car(drive.car.mesh, { x: (s.length ?? 4.5) * 0.03, sill: h * 0.64, roof: h, half }, way.sub(from), held)
  } else if (seat === 'rider' && me?.aboard) armOut.rider(me.aboard, way.sub(me.pos).add(new THREE.Vector3(0, -1.3, 0)), held)
  else armOut.eye(camera, way.sub(camera.position), held)
  const trigger = !paused && !menu.open && armNow.out && armOut.k > 0.85
    && (mouseAim.fire || radHold.gun || (seat === 'car' ? input.held('gun') || input.held('strike') : me!.row!.scheme === 'flap' ? input.held('airFire') : input.heldBeside('gun', me!.row!.scheme) || input.heldBeside('strike', me!.row!.scheme)))
  if (trigger && powers.fireFrom(armOut.muzzle, camera, field)) {
    armOut.fired((arm!.doc as { recoil?: number }).recoil ?? 0.3)
    input.haptics.rumble(0.25, 0.5, 70)
    gunfire()
  }
}
/** from a muzzle or a rail of what the player flies to where the view looks, as far off the nose as it swings */
function airAim(from: THREE.Vector3, cone: number): THREE.Vector3 {
  const nose = me!.nose(), eye = camera.getWorldDirection(new THREE.Vector3())
  const to = camera.position.clone().addScaledVector(eye, 60 + camera.position.distanceTo(me!.pos)).sub(from).normalize()
  const off = nose.angleTo(to)
  if (off > cone) to.copy(nose.multiplyScalar(Math.sin(off - cone)).addScaledVector(to, Math.sin(cone)).normalize())
  return to
}
/** the guns of a helicopter or a plane, while the trigger is held */
function fireAirGuns(dt: number): void {
  const g = me?.held ? me.row?.guns : undefined, on = me?.model, layer = g && on && airGuns() ? gunLayer() : null
  if (!g || !on || !layer || !me) return
  armNow.sight = performance.now() + 1500
  on.updateWorldMatrix(true, false)
  const from = g.at.map(([x, y, z]) => on.localToWorld(new THREE.Vector3(x, y, z)))
  layer.fire(from, airAim(from[0], g.cone), dt)
}
/** its rockets: one a press, from each rail in turn (Rich, 2026-12-28). False where it has none */
let rail = 0, rocketAt = 0
function fireRocket(): boolean {
  const r = me?.held && !me.afoot ? me.row?.rockets : undefined, on = me?.model, layer = r && on && airGuns() ? ensureMissiles() : null
  if (!r || !on || !layer || !me) return false
  const now = performance.now()
  if (now - rocketAt < 220) return true
  rocketAt = now
  armNow.sight = now + 1500
  on.updateWorldMatrix(true, false)
  const from = on.localToWorld(new THREE.Vector3(...r.at[rail++ % r.at.length])), dir = airAim(from, r.cone)
  layer.fire(from, dir, Math.max(0, dir.dot(me.vel)), 3000, ownBody())
  sfx.play('missile.launch', {})
  input.haptics.rumble(0.3, 0.5, 90)
  gunfire()
  return true
}
/** the guns and rockets that hang outside, on what the player is in, where this world has them */
function showAirGuns(): void {
  const on = me?.model, g = me?.row?.guns, r = me?.row?.rockets
  if (!on || !(g?.hung || r?.hung)) return
  let hung = on.getObjectByName('air guns')
  if (!hung && airGuns()) {
    hung = new THREE.Group()
    hung.name = 'air guns'
    if (g?.hung) for (const [x, y, z] of g.at) { const m = aircraftGun(); m.position.set(x - 0.85, y - 0.12, z); hung.add(m) }
    if (r?.hung) for (const [x, y, z] of r.at) { const m = builtinMissile(); m.position.set(x, y, z); m.children.at(-1)!.visible = false; hung.add(m) }
    on.add(hung)
  }
  if (hung) hung.visible = airGuns()
}
/** shots by the player: whoever is on foot runs from them and whoever drives gets out of there */
let shotHeard = 0
function gunfire(): void {
  const now = performance.now(), c = people.crowd
  if (now - shotHeard < 400) return
  shotHeard = now
  const at = playerPos()
  if (c) passersby.alarm(at.x, -at.z, c.me.e, 38, c)
  traffic?.startle(at, 45)
}
let offPlayerImpact: (() => void) | null = null
let lastPlayerCrashAt = 0

/**
 * A blast at a point: the traffic within reach is knocked loose first — a car on rails ignores an
 * impulse — then the physics world throws everything dynamic and breaks what breaks. The number
 * is how many bodies moved. The program's `api.physics.explode` and a landing missile both end here.
 */
function boom(at: { x: number; y: number; z: number }, opts: { radius: number; impulse: number; lift?: number; breakAt?: number; damage?: number; weapon?: string }): number {
  // two layers: the crack, heard to a street away, and the low roll that carries across the map
  // a dent of 1 is about what flattens a person
  people.crowd?.blast(at.x, -at.z, at.y, opts.radius, opts.impulse, 100 * (opts.damage ?? 0.6), people.crowd.me.e)
  sfx.play('explosion', { at, ref: 35 })
  sfx.play('explosion.far', { at, ref: 150, gain: 0.7 })
  // what it threw up comes down; and against a house, some of the house
  const there = { x: at.x, y: at.y, z: at.z }, k = Math.min(1, opts.radius / 8)
  if (site?.insideBuilding(at.x, at.z, Math.min(6, opts.radius))) { sfx.play('break.stone', { at: there, gain: k, ref: 16 }); sfx.play('break.glass', { at: there, gain: 0.8 * k, ref: 14 }) }
  setTimeout(() => { sfx.play('debris', { at: there, gain: 0.8 * k, ref: 14 }) }, 450)
  return blastThings(at, opts)
}
/** the same for whatever is not a person, and without the noise */
function blastThings(at: { x: number; y: number; z: number }, opts: { radius: number; impulse: number; lift?: number; breakAt?: number; damage?: number; weapon?: string }): number {
  // the traffic first, and with no physics too: a car on rails can still swerve
  const how = { damage: opts.damage, weapon: opts.weapon }
  const cars = (traffic?.blast(at, opts.radius, opts.impulse, opts.lift, how) ?? 0) + (looseCars()?.blast(at, opts.radius, opts.impulse, opts.lift, how) ?? 0)
  // under the test rig the player's own body feels nothing: it fires every half second at the
  // car in front, and a blast under its own bonnet would end the drive it exists to repeat
  const exclude = rig.on && rig.shield && drive.car instanceof RapierCar ? drive.car.bodyHandle : undefined
  const moved = physics ? physics.explode(at, { ...opts, exclude }) : 0
  // and what stands about nailed down, which that passes over: it is let go and thrown
  return cars + moved + left.blast(at, opts.radius, opts.impulse, opts.lift) + stood.blast(at, opts.radius, opts.impulse, opts.lift, opts.damage)
}

/**
 * THE PLAYER'S WEAPONS AS THE LEVEL WANTS THEM. The tuning panel's GUN_ / MISSILE_ knobs are the
 * defaults; a program's `api.physics.weapons({...})` lays its own over them until it stops.
 */
let weaponOverride: WeaponTuning = {}
function weaponsNow(): Required<WeaponTuning> {
  return {
    gunImpulse: T.GUN_IMPULSE,
    gunDamage: T.GUN_DAMAGE,
    missileImpulse: T.MISSILE_IMPULSE,
    missileRadius: T.MISSILE_RADIUS,
    missileLift: T.MISSILE_LIFT,
    missileDamage: T.MISSILE_DAMAGE,
    ...weaponOverride,
  }
}

/** a program's hit listeners; they outlive a traffic rebuild, which re-subscribes them (`buildTraffic`) */
const trafficHitFns = new Set<(e: TrafficHitInfo) => void>()

/**
 * Build the missile layer once, for the first car or aircraft that fires one.
 */
function ensureMissiles(): MissileLayer | null {
  if (!physics || !site) return null
  if (!missiles) {
    missiles = new MissileLayer({
      hitTest: (from, to, own) => {
        const d = to.clone().sub(from)
        const len = d.length()
        if (len < 1e-4) return null
        d.divideScalar(len)
        // a 0.45 m ball: fat enough to catch a car it grazes, thin enough to clear the road it
        // is launched 0.7 m above — a 0.9 m one touched the ground at the muzzle and landed there
        const toi = physics!.sweepHit(from, d, len, 0.45, own)
        // a parked car has a box only near the player, and a missile goes further than that
        const t = looseCars()?.along(from, to, 0.45) ?? null, far = t === null ? null : t * len
        const who = people.crowd?.along(from.x, -from.z, from.y, d.x, -d.z, d.y, len, 0.45)?.t ?? Infinity
        let solid = toi === null ? far : far === null ? toi : Math.min(toi, far)
        // what is solid is round the player, and a rocket from the air goes far beyond it: there a building is its outline and its height
        if (solid === null && camera.position.distanceTo(to) > T.PHYS_RADIUS_M * 0.8) {
          const tall = site!.buildingTall(to.x, to.z)
          if (tall > 0 && to.y < (site!.groundAt(to.x, to.z) ?? -Infinity) + tall) solid = len
        }
        const first = who < (solid ?? Infinity) ? who : solid
        return first === null ? null : from.clone().addScaledVector(d, first)
      },
      groundAt: (x, z) => site?.groundAt(x, z) ?? null,
      lowerAt: (x, z) => site?.physGroundAt(x, z) ?? null,
      onHit: (at) => {
        const w = weaponsNow()
        boom(at, { radius: w.missileRadius, impulse: w.missileImpulse, lift: w.missileLift, breakAt: 1, damage: w.missileDamage, weapon: 'missile' })
      },
    })
    // the round: the Fixtures tab's choice, else the built-in finned missile
    missiles.model = () => weaponModels?.missile?.clone(true) ?? builtinMissile()
    scene.add(missiles.group)
  }
  return missiles
}

/**
 * WHERE THE PLAYER IS LOOKING IS WHERE THE PLAYER SHOOTS. The gun and the missiles fired along the
 * nose; the right stick (or a drag) turned the chase camera round the car and the rounds still
 * went straight on. Rich, 2026-10-09: "make it so the direction that missiles and guns go is in
 * relation to the camera's orientation, with neutral/default being the current default direction
 * of gun travel" — the turret the ghost car has. So the aim is the nose turned by the camera's
 * look-around yaw, pitched by its look-around pitch (positive is down, as the camera reads it); at
 * neutral it is exactly the nose.
 */
function playerAim(car: DrivableCar, kind: 'gun' | 'missile'): THREE.Vector3 {
  return aimOf(car, kind)
}

/**
 * Fire a missile from the player's bonnet, along the nose (or along `aim`, the test rig's shot at
 * the car ahead), at the missile speed plus the car's.
 */
function fireMissile(aim?: THREE.Vector3): boolean {
  if (!drive.on || !drive.car) return false
  const layer = ensureMissiles()
  if (!layer) return false
  const car = drive.car
  // from the bonnet, not the roof: the body origin is already a metre up, and a traffic car's box
  // tops out at a metre and a half — a missile launched from two metres sailed over every one
  const dir = aim ? aim.clone().normalize() : playerAim(car, 'missile')
  // from the launcher's pivot a metre along the aim when the car has one, else the bonnet: the body
  // origin is already a metre up, and a traffic car's box tops out at a metre and a half
  const launcher = mounted?.turrets.find((t) => t.kind === 'missile')?.pivot
  let from: THREE.Vector3
  if (launcher) { launcher.updateWorldMatrix(true, false); from = launcher.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 1.0) }
  else from = car.pos.clone().add(car.forward.clone().multiplyScalar(2.6)).add(new THREE.Vector3(0, 0.15, 0))
  layer.fire(from, dir, Math.max(0, car.speed), undefined, ownBody())
  sfx.play('missile.launch', { scopes: [playerVehicle?.sounds] })
  return true
}

/** The player's own dents: every impact on the chassis crumples the model where it was hit. */
function watchPlayerImpacts(): void {
  offPlayerImpact?.()
  offPlayerImpact = null
  if (!physics || !(drive.car instanceof RapierCar)) return
  const mine = drive.car.colliderHandle
  offPlayerImpact = physics.onImpact((im) => {
    if (!drive.car) return
    const ours = im.a.handle === mine || im.b.handle === mine
    if (!ours) return
    // the pad shakes with the hit: a kerb is a tap, a wall at speed is the whole controller.
    // 6 kN·s is about the car into a wall at 30 mph — everything above that is 'all of it'
    const hit = Math.min(1, im.peak / 6000)
    rideSounds.touch(im.peak)
    if (hit > 0.04) input.haptics.rumble(hit, Math.min(1, hit * 1.5), 90 + hit * 260)
    // the sound of it, graded off the same impulse. A scrape along a wall reports a contact
    // every step; one tap a sixth of a second is a scrape, sixty is a drum roll. A wreck always plays.
    const c = crashSlot(im.peak, T.CRASH_LIGHT_NS, T.CRASH_HEAVY_NS)
    const now = performance.now()
    if (c && (c.slot === 'crash.heavy' || now - lastPlayerCrashAt > 160)) {
      lastPlayerCrashAt = now
      const scopes = [playerVehicle?.sounds]
      sfx.play(c.slot, { gain: c.gain, scopes })
      if (c.glass) sfx.play('crash.glass', { gain: 0.7, scopes })
    }
    if (!playerModel) return
    if (im.a.handle === mine) dentObject(playerModel.object, im, false)
    else dentObject(playerModel.object, im, true)
  })
}
/** the level's program, running: goal, score, outcome. Null when the level names none */
let game: GameRun | null = null
let gameLine = ''
let hudHidden = false
// the beacon that finds the car while you are flying: an arrow over it in view, a tick toward it
// off the edge of the screen (beacon.ts)
const beacon = new AvatarBeacon()
scene.add(beacon.object)
let programWaypoint: Waypoint | null = null
// the player's settings and the chosen view, applied once everything they touch exists
applyAudio()
applyBindings()
applyUiMode()

/**
 * Where the arrow points this frame. A program that set one owns it. Otherwise the races: before
 * you commit, the nearest entry ring and where it is; in a race, the gate you are being sent to.
 */
function raceWaypoint(at: { x: number; y: number }): Waypoint | null {
  if (!raceWorld || !site) return null
  const st = raceWorld.state
  if (st.phase === 'finished' || st.phase === 'abandoned') return null
  if (st.phase === 'idle' || st.phase === 'armed') {
    let best: { m: { course: { id: string; name: string; intro?: string }; x: number; y: number }; d: number } | null = null
    for (const m of raceWorld.markers) {
      const d = Math.hypot(m.x - at.x, m.y - at.y)
      if (!best || d < best.d) best = { m, d }
    }
    if (!best) return null
    const road = site.roadAt(best.m.x, -best.m.y)
    const where = road?.name ? ` on ${road.name}${road.ref ? ` (${road.ref})` : ''}` : ''
    return { x: best.m.x, y: best.m.y, text: st.phase === 'armed' ? `${best.m.course.name}: cross the start line` : `${best.m.course.name} starts at the ring${where}` }
  }
  const g = st.next
  if (!g) return null
  return { x: (g.a[0] + g.b[0]) / 2, y: (g.a[1] + g.b[1]) / 2, text: `${g.name}${st.course ? ` — ${st.course.name}` : ''}` }
}

/**
 * Run the program a level names.
 *
 * THE VIEWER RUNS IT, and this is the piece the plan called "wiring ProgramHost.layers": until now
 * a program could be written, checked, built and dry-run against a stub, and never driven. The
 * JavaScript comes from the world editor (`?js=1`, the same TypeScript the repo builds with), the
 * module loads through the same shims the Program pane uses, and the host below is the real one —
 * the car, the clock, the presets, the races, the traffic zones and the stunts of the world on
 * screen. Every failure is a toast and a null `game`, never a broken world.
 */
async function startProgram(path: string): Promise<boolean> {
  stopProgram()
  if (isBuiltin(path)) {
    const g = builtinGame(path)
    if (g) return runDef(g.def, path)
    toast(`program ${path}: no game of that name comes with the engine`, 'warn', 8000)
    return false
  }
  // the catalog a program may spawn from, fresh: the library grows while the editor is open. The
  // SPAWN catalog, not the placement one — every asset with a model and every build by its id,
  // which is the list the editor's Program pane offers beside the code (catalogmerge.ts)
  placeCatalog = await loadSpawnCatalog().then((l) => new Map(l.map((e) => [e.id, e as CatalogEntry]))).catch(() => placeCatalog)
  // the painted zones as OUTLINES, so `on('enters', 'z-01')` works in a level with no traffic
  // simulation running — the traffic layer only loads them when it has cars to put in them
  const slugNow = site?.manifest.slug
  programZones = slugNow ? await loadZones(slugNow).catch(() => null) : null
  let js = ''
  try {
    const r = await fetch(`/api/programs/${path.split('/').map(encodeURIComponent).join('/')}?js=1`)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const body = (await r.json()) as { js: string; errors: { message: string; line: number | null }[] }
    if (body.errors?.length) throw new Error(body.errors.map((e) => `${e.line ?? '?'}: ${e.message}`).join('; '))
    js = body.js
  } catch (e) {
    toast(`program ${path}: could not build — ${String((e as Error).message ?? e)}`, 'warn', 8000)
    return false
  }
  return runProgram(js, path)
}
/** a game that comes with the engine, on the world as it is */
async function openGame(id: string): Promise<boolean> {
  const g = builtinGame(id)
  if (!g) { toast(`there is no game called ${id}`, 'warn', 6000); return false }
  url.write({ set: { game: g.id } })
  const ok = await runDef(g.def, g.id)
  if (ok) rerun = () => openGame(g.id)
  return ok
}
/** runs a program again that no level names: the console's, or a game opened from the menu */
let rerun: (() => Promise<boolean>) | null = null
/** run a program that is already JavaScript: what `startProgram` built, or what the console was handed */
async function runProgram(js: string, path = 'console'): Promise<boolean> {
  // over a finish screen, which holds the world still: that run is done with
  if (finishView.open) { closeFinish(); resumeGame() }
  stopProgram()
  let def
  try {
    def = await loadGameModule(js)
  } catch (e) {
    toast(`program ${path}: ${String((e as Error).message ?? e)}`, 'warn', 8000)
    return false
  }
  const ok = await runDef(def, path)
  if (ok && path === 'console') rerun = () => runProgram(js)
  return ok
}
/** counts the games asked for, so that a slow one does not start over the next */
let starting = 0
async function runDef(def: GameDef, path: string): Promise<boolean> {
  if (finishView.open) { closeFinish(); resumeGame() }
  stopProgram()
  // the people in it are its own
  passersby.clear(people.crowd)
  // it deals its places in `setup`, so the houses about must be known by then: a car was left in somebody's bedroom.
  // (a map server that does not answer is no reason not to play)
  const here = playerBody(), mine = ++starting
  await Promise.race([site?.outlines(here.x, here.y, 700), new Promise((r) => setTimeout(r, 8000))])
  // another was asked for meanwhile
  if (mine !== starting) return false
  const run = new GameRun(programHost(), def)
  const ok = await run.start()
  if (!ok) {
    toast(`program ${path}: setup threw — ${run.error}`, 'warn', 8000)
    return false
  }
  game = run
  rerun = null
  gameLine = ''
  showGame()
  return true
}

function stopProgram() {
  if (finishView.open) closeFinish()
  programWaypoint = null
  // a program's restrictions end with it: the developer view, the map, the settings all come back
  policy.reset()
  programModes = null
  gameArms = {}
  modeKeys = true
  gameHud.setObjective(null)
  gameHud.setObjectives([], null)
  mapJobs.items = []
  mapJobs.selected = null
  clearProgramModels()
  if (!game) return
  try { game.stop() } catch (e) { console.warn('program stop:', e) }
  game = null
  gameLine = ''
  hudHidden = false
  if (!drive.on) clearStatus()
}

/*
 * THE FINISH SCREEN. Rich, 2026-10-10: *"when the mission is complete we should have a finish screen
 * that defaults to showing the hero car or main character depending on game mode, along with a
 * representation of winnings (cash for our simple game), and an option to restart or exit to menu."*
 *
 * The program's ending (`api.finish`, `win`, `lose`) arrives at `onFinish` with a result; when the
 * result says `screen`, the world is held still the way the menu holds it — no car, no traffic, no
 * clock — and the screen goes up over a blurred copy of the last frame (ui/finishscreen.ts). The
 * next stage, when the level names one, is a button now rather than a reload 1.4 s after the line.
 */
async function showFinish(r: FinishResult): Promise<void> {
  if (finishView.open) return
  if (menu.open) menu.close()
  document.body.classList.remove('paused')
  paused = true
  input.suppressGameplay = true
  // whatever is held as the line is crossed (the handbrake is Space) is not a press on the screen
  input.menuOpened()
  drive.input.throttle = drive.input.brake = drive.input.steer = 0
  drive.input.handbrake = false
  ui.drawer.set(false)
  syncAudible()
  const onFoot = !!me?.row?.boards
  let kind: FinishShow = r.show ?? defaultShow({ driving: drive.on && !!drive.car, onFoot, hasCar: !!drive.car || !!playerModel })
  const subject = await finishSubject(kind, r.model)
  // a car was asked for and there is none anywhere: the figure, rather than an empty stage
  if (kind === 'car' && !subject) kind = 'character'
  const buttons: FinishButton[] = []
  const next = stageAfter(r.outcome)
  if (next) buttons.push({ id: 'next', label: 'Next stage', hint: stageList.find((l) => l.id === next)?.name ?? next, run: () => { closeFinish(); goToStage(next) } })
  if (policy.allows('game.restart')) buttons.push({ id: 'restart', label: 'Restart', hint: 'the level from the top', run: () => { closeFinish(); restartLevel() } })
  buttons.push({ id: 'exit', label: 'Exit to menu', run: () => exitFinishToMenu() })
  document.body.classList.add('finished')
  finishView.show(r, { kind, subject, buttons, pad: input.padConnected })
  finishCompiling = true
  await finishView.prepare(renderer)
  finishCompiling = false
}

/** take the screen down; the world stays held until whoever called this lets it go */
function closeFinish(): void {
  finishView.close()
  finishCompiling = false
  document.body.classList.remove('finished')
}

/** "Exit to menu": the Escape menu's root, over the world where the run ended */
function exitFinishToMenu(): void {
  closeFinish()
  paused = false
  pause()
}

/** the player's own figure at ease, facing the way the turntable expects */
let finishFigure: THREE.Object3D | null = null
function playerFigure(): THREE.Object3D {
  const p = new Person(), g = new THREE.Group()
  p.set({})
  p.root.rotation.y = -Math.PI / 2
  return g.add(p.root)
}

/**
 * What stands on the turntable. A catalog model when the program named one; the car AS IT IS ON
 * SCREEN — the level's model, the build's paint, the run's dents — cloned with its geometry and
 * materials shared; the player's own figure; nothing at all for 'none'.
 */
async function finishSubject(kind: FinishShow, model: string | null): Promise<THREE.Object3D | null> {
  if (kind === 'none') return null
  if (model) {
    const catalog = placeCatalog ?? (await loadCatalog().catch(() => null))
    const entry = catalog?.get(model)
    const m = entry ? await loadAssetModel(entry).catch(() => null) : null
    if (entry && m) return fitModel(m, entry, entry.height_m)
    toast(`finish screen: no model "${model}" in the library — showing the ${kind}`, 'warn', 5000)
  }
  if (kind === 'character') return (finishFigure ??= playerFigure())
  if (kind !== 'car') return null
  const car = drive.car
  let copy: THREE.Object3D | null = null
  if (car) {
    // from the outside: the cockpit view hides the body and shows the dash
    car.setCockpit(false)
    copy = car.mesh.clone(true)
    car.setCockpit(drive.cockpit)
  } else if (playerModel) {
    copy = playerModel.object.clone(true)
    copy.visible = true
  }
  if (!copy) return null
  // the headlamps and the tail lamps are the world's lights; the turntable brings its own
  const lights: THREE.Object3D[] = []
  copy.traverse((o) => { if ((o as THREE.Light).isLight) lights.push(o) })
  for (const l of lights) l.removeFromParent()
  return copy
}

/** the score as the HUD writes it: money when the program named a currency, points otherwise */
function scoreText(g: GameRun): string {
  return formatAmount(g.score, g.currency ?? '')
}

/**
 * The objective block of the game HUD, every frame: the program's goal, score and outcome, and
 * the race in progress. `setObjective` writes the DOM only when something changed.
 */
function updateObjective() {
  const st = raceWorld?.state
  const race = st && (st.phase === 'countdown' || st.phase === 'running')
    ? `${st.course?.name ?? 'race'} · ${st.time.toFixed(1)} s${st.laps > 1 ? ` · lap ${st.lap}/${st.laps}` : ''}`
    : null
  if ((!game || hudHidden) && !race) { gameHud.setObjective(null); return }
  gameHud.setObjective({ goal: hudHidden ? '' : (game?.goalText ?? ''), score: hudHidden ? 0 : (game?.score ?? 0), scoreText: game && !hudHidden ? scoreText(game) : undefined, outcome: hudHidden ? null : (game?.outcome ?? null), race })
}

/**
 * The score when it changes, briefly; the outcome, once. NOT the goal: the goal used to sit on the
 * bottom readout as well, which with the waypoint's message in the corner was the same sentence
 * twice, one of them flashing (Rich, 2026-09-30). The waypoint carries the words; a program that
 * wants its goal on screen says it with `api.say`.
 */
function showGame() {
  if (!game || hudHidden) return
  const line = game.outcome
    ? `${game.outcome === 'win' ? 'WIN' : game.outcome === 'lose' ? 'LOSE' : 'abandoned'} · ${scoreText(game)}`
    : scoreText(game)
  if (line !== gameLine) {
    const first = gameLine === ''
    gameLine = line
    // the finish screen says it bigger; the toast is for an ending that has none
    if (game.outcome) { if (!game.result?.screen) toast(line, game.outcome === 'win' ? 'ok' : 'warn', 8000) }
    else if (!first && game.score) toast(line, 'info', 2000)
  }
}

/*
 * THE PROGRAM'S OWN MODELS. `api.models.spawn('pizza-stack', { x, y })` puts a catalog asset in
 * the world under an id the program moves it by; the model arrives when it has loaded, the holder
 * is there at once. Site metres in, three's frame here — (x, up, -y), once, in `poseModel`.
 *
 * Rich, 2026-09-30: the pizza level had to reach `window.piedmont.site.layers.placements` to hide a
 * stack and clone a wad of cash, because the API could name a placed thing and not make one.
 */
const zoneMarks = new ZoneMarks()
scene.add(zoneMarks.group)
/** what the map shows, and where it finds a way to: the race's gate, or what the program sends the player to */
function syncMap(): void {
  if (!minimap) return
  const marks: MapMark[] = []
  let goal: { x: number; y: number } | null = null
  const gate = raceWorld ? nextGate(raceWorld.state) : null
  if (gate) {
    goal = { x: (gate.a[0] + gate.b[0]) / 2, y: (gate.a[1] + gate.b[1]) / 2 }
    marks.push({ id: 'gate', ...goal, kind: 'race', icon: 'p-flag', label: gate.name, pin: true })
  } else if (raceWorld) for (const m of raceWorld.markers) marks.push({ id: `race:${m.course.id}`, x: m.x, y: m.y, kind: 'race', icon: 'p-flag', label: m.course.name })
  if (!goal && programWaypoint) goal = { x: programWaypoint.x, y: programWaypoint.y }
  marks.push(...jobMarks({ marks: zoneMarks.list(), items: mapJobs.items, selected: mapJobs.selected, goal, text: programWaypoint?.text, icon: markIcon }))
  // standing at it, the player's own arrow says enough
  if (!drive.on && drive.car && playerPos().distanceTo(drive.car.pos) > 15 && site?.groundAt(drive.car.pos.x, drive.car.pos.z) !== null) marks.push({ id: 'car', x: drive.car.pos.x, y: -drive.car.pos.z, kind: 'yours', icon: 'm-car', label: 'Your car' })
  if (T.FLIGHTS_MAP > 0) marks.push(...flights.marks(camera.position.x, camera.position.z))
  minimap.setMarks(marks)
  minimap.setGoal(goal)
}
/** the program's list as it last gave it, for the map */
const mapJobs: { items: ObjectiveItem[]; selected: string | null } = { items: [], selected: null }

function showWorldPoints(): void {
  for (const id of zoneMarks.list().map((m) => m.id)) if (id.startsWith('point:')) zoneMarks.remove(id)
  if (!site) return
  for (const p of worldPoints.points) {
    if (p.kind === 'spot' || p.kind === 'vehicle') continue
    const z = site.groundAt(p.at[0], -p.at[1]) ?? 0
    zoneMarks.set(`point:${p.id}`, { x: p.at[0], y: p.at[1] }, p.kind, z + (p.lift_m ?? 0))
  }
}

const programModelGroup = new THREE.Group()
programModelGroup.name = 'program-models'
scene.add(programModelGroup)
const programModels = new Map<string, { holder: THREE.Group; entry: CatalogEntry; pose: ModelPose; fade?: THREE.Material[]; shown: boolean; compiling: boolean }>()
/** the assets whose shaders have been compiled once: the next spawn of one draws at once */
const warmedAssets = new Set<string>()

/**
 * A model that fades near the camera gets materials of its own — the catalog's are shared by every
 * copy — made transparent once, so the per-frame fade is an opacity write and never a recompile.
 *
 * POOLED, NEVER DISPOSED. Disposing a wad's materials when it landed released their shader
 * programs (nothing else held that key), and the next wad compiled them again: four programs,
 * 29 ms, on the frame after every few hits (2026-10-08). A landed wad's materials go back to the
 * pool, keyed on the catalog material they were cloned from, and the next spawn takes them.
 */
const fadeMaterialPool = new Map<string, THREE.Material[]>()
function ownFadeMaterials(holder: THREE.Object3D): THREE.Material[] {
  const out: THREE.Material[] = []
  holder.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const one = (m: THREE.Material) => {
      const pool = fadeMaterialPool.get(m.uuid)
      let c = pool?.pop()
      if (!c) {
        c = m.clone()
        c.transparent = true
        c.userData.fadeSource = m.uuid
      }
      out.push(c)
      return c
    }
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material)
  })
  return out
}
/** a landed model's fade materials, back to the pool for the next one */
function returnFadeMaterials(mats: THREE.Material[]): void {
  for (const m of mats) {
    const src = m.userData.fadeSource as string | undefined
    if (!src) { m.dispose(); continue }
    m.opacity = 1
    m.depthWrite = true
    const pool = fadeMaterialPool.get(src)
    if (pool) pool.push(m)
    else fadeMaterialPool.set(src, [m])
  }
}

/** what the hero car's detail was last set to, so it is only re-applied on a change */
const heroDetail: { mesh: THREE.Object3D | null; ratio: number } = { mesh: null, ratio: 1 }

/** the camera position, reused by the fade */
const fadeEye = new THREE.Vector3()
const fadeAt = new THREE.Vector3()

/**
 * Fade every program model that asked for it (`ModelPose.nearFade`) by its distance from the camera:
 * opaque beyond `nearFade`, down to REWARD_FADE_FLOOR at REWARD_FADE_INNER of it; the F6
 * REWARD_* knobs override the distance and scale every such model. Depth writes stop once it is see-through,
 * so what is behind it — the road, the car — draws through.
 */
function fadeProgramModels(): void {
  if (!programModels.size) return
  camera.getWorldPosition(fadeEye)
  const floor = Math.max(0, Math.min(1, T.REWARD_FADE_FLOOR))
  const inner = Math.max(0, Math.min(0.95, T.REWARD_FADE_INNER))
  /*
   * THE CAR IS WHERE THE CASH STOPS, NOT THE LENS. Rewards fly at the player's car, and the chase
   * camera sits ~8-10 m behind it, so a fade keyed to the camera alone never reached its floor: the
   * cash ended its flight at ~40% opacity right in front of the view, and no floor setting touched
   * it (Rich, 2026-10-08: "the tuning knobs still don't make the cash any more transparent"). So the
   * floor starts REWARD_FADE_PAST_CAR metres beyond the car — anything at the car or between you and
   * it is a ghost — and the fade runs from there out to the fade distance.
   */
  const carCam = currentMode() ? fadeEye.distanceTo(playerPos()) : 0
  for (const m of programModels.values()) {
    const asked = m.pose.nearFade ?? 0
    if (!m.fade || !(asked > 0)) continue
    // the panel's distance wins over the level's when it is set (REWARD_FADE_M)
    let near = T.REWARD_FADE_M > 0 ? T.REWARD_FADE_M : asked
    const innerM = Math.max(near * inner, carCam > 0 ? carCam + T.REWARD_FADE_PAST_CAR : 0)
    // a fade distance inside the car's own leaves nothing to fade over: keep a ramp beyond it
    if (near < innerM + 6) near = innerM + 6
    // REWARD_SIZE on top of the level's own scale, applied here so the knob is live mid-flight
    m.holder.scale.setScalar((m.pose.scale || 1) * T.REWARD_SIZE)
    m.holder.getWorldPosition(fadeAt)
    const k = THREE.MathUtils.smoothstep(fadeEye.distanceTo(fadeAt), innerM, near)
    const opacity = floor + (1 - floor) * k
    for (const mat of m.fade) {
      mat.opacity = opacity
      mat.depthWrite = opacity > 0.98
    }
  }
}
let programModelSeq = 0
/** what a program may spawn — the kit, the library, the builds — read when a program starts */
let placeCatalog: Map<string, CatalogEntry> | null = null
/** the world's painted zones, read when a program starts: what `on('enters', 'z-01')` tests against */
let programZones: ZoneDoc | null = null

function poseModel(holder: THREE.Group, pose: ModelPose, entry: CatalogEntry): void {
  // `z` is metres above the datum as the world draws it (what `api.ground` and `api.player` say)
  const y = typeof pose.z === 'number' ? pose.z : (site?.groundAt(pose.x, -pose.y) ?? 0)
  holder.position.set(pose.x, y, -pose.y)
  holder.rotation.y = -(((pose.yaw_deg ?? 0) + (entry.yaw_offset_deg ?? 0)) * Math.PI) / 180
  holder.scale.setScalar(pose.scale || 1)
}

const modelsHost: ModelHost = {
  spawn: (asset, pose) => {
    const entry = placeCatalog?.get(asset)
    if (!entry) return null
    const id = `m-${++programModelSeq}`
    const holder = new THREE.Group()
    holder.name = id
    poseModel(holder, pose, entry)
    programModelGroup.add(holder)
    programModels.set(id, { holder, entry, pose: { ...pose }, shown: true, compiling: false })
    void loadAssetModel(entry).then((m) => {
      // removed while it was loading: nothing to add it to
      const rec = programModels.get(id)
      if (!m || rec?.holder !== holder) return
      holder.add(fitModel(m, entry, entry.height_m))
      if ((rec.pose.nearFade ?? 0) > 0) {
        rec.fade = ownFadeMaterials(holder)
        // A REWARD IS SMALL ON SCREEN AND GONE IN A SECOND: the prop detail (Display ▸ Detail, or
        // LOD_PROP_RATIO) draws it from a simplified copy made once per asset in a worker. The cash
        // wad is 116,680 triangles; its cost is vertex work (5 near the camera: 1.1 ms of GPU).
        setDetail(holder, T.LOD_PROP_RATIO)
      }
      // THE FIRST OF ITS KIND COMPILES OFF THE FRAME. A model's programs used to compile on the
      // frame it was first drawn: the first cash wad after a load was four programs and 29 ms
      // (2026-10-08). It stays hidden for the frame or two the background compile takes; every
      // later spawn of the same asset finds the programs and draws at once.
      const key = `${entry.id}:${rec.fade ? 'fade' : 'plain'}`
      if (!warmedAssets.has(key)) {
        rec.compiling = true
        holder.visible = false
        void warmup.add(holder).then(() => {
          warmedAssets.add(key)
          rec.compiling = false
          holder.visible = rec.shown
        })
      }
    })
    return id
  },
  move: (id, pose) => {
    const m = programModels.get(id)
    if (!m) return false
    m.pose = { ...m.pose, ...pose }
    poseModel(m.holder, m.pose, m.entry)
    return true
  },
  show: (id, on) => {
    const m = programModels.get(id)
    if (!m) return false
    m.shown = on
    m.holder.visible = on && !m.compiling
    return true
  },
  remove: (id) => {
    const m = programModels.get(id)
    if (!m) return false
    programModelGroup.remove(m.holder)
    returnFadeMaterials(m.fade ?? [])
    programModels.delete(id)
    return true
  },
  where: (id) => {
    const m = programModels.get(id)
    return m ? { x: m.holder.position.x, y: -m.holder.position.z, z: m.holder.position.y } : null
  },
}

function clearProgramModels(): void {
  for (const m of programModels.values()) {
    programModelGroup.remove(m.holder)
    returnFadeMaterials(m.fade ?? [])
  }
  programModels.clear()
}

function programHost(): ProgramHost {
  const siteAt = (): { x: number; y: number; z: number } | null => {
    // in the free camera the player is still wherever the body was left
    const p = drive.on ? playerPos() : me?.id ? me.pos : drive.car ? drive.car.pos : camera.position
    return { x: p.x, y: -p.z, z: p.y }
  }
  return {
    actors,
    hide: (what, hidden) => {
      switch (what) {
        case 'minimap': mapHidden = hidden; applyHud(); break
        case 'street-names': {
          tuneKey('HUD_ROAD_NAME')?.set(hidden ? 0 : 1)
          if (site?.layers.blades) site.layers.blades.visible = !hidden
          break
        }
        case 'hud': hudHidden = hidden; if (hidden) clearStatus(); else showGame(); break
        case 'traffic': if (traffic) traffic.group.visible = !hidden; break
        case 'signals': if (site?.layers.signals) site.layers.signals.visible = !hidden; break
        case 'buildings': if (site?.layers.buildings) { site.layers.buildings.userData.layerOn = !hidden; site.layers.buildings.visible = !hidden } break
      }
    },
    modes: modesApi,
    transport: (mode) => {
      // the level's word, whatever the world offers the player
      if (mode === 'fly') setMode(null, undefined, false)
      else if (mode !== currentMode()) setMode(mode)
    },
    preset: (id, opts) => {
      if (!presets) return
      const t = presets.apply(id, opts)
      if (!t) onTuneChange()
    },
    say: (text, kind) => { toast(text, kind ?? 'info', 4000); gameHud.note(text, kind ?? 'info') },
    waypoint: (at, text) => {
      if (at && !isPlace(at)) return
      programWaypoint = at ? { x: at.x, y: at.y, text } : null
      if (!at) zoneMarks.remove('goal')
      else zoneMarks.set('goal', at, 'goal', site?.groundAt(at.x, -at.y) ?? 0)
    },
    mark: (id, at, kind) => isPlace(at) && zoneMarks.set(`mark:${id}`, at, kind || 'pickup', site?.groundAt(at.x, -at.y) ?? 0),
    unmark: (id) => zoneMarks.remove(`mark:${id}`),
    // the finish screen when the program's ending asks for one; otherwise on to the next stage as before
    onFinish: (outcome, result) => { if (result?.screen) void showFinish(result); else advanceStage(outcome) },
    ui: {
      // a program's choice of view is for this run: not remembered as the player's
      mode: (m) => { uiMode = m; applyUiMode() },
      allow: (what, ok) => policy.allow(what, ok),
      settings: (ids, hidden) => {
        if (hidden) policy.hide(...ids)
        else policy.show(...ids)
        if (policy.unknown.length) toast(`program: no such setting: ${policy.unknown.join(', ')}`, 'warn', 6000)
      },
      hud: (part, on) => policy.setHud(part, on),
      menu: (v) => { if (v) ownMenu.clear(); input.claim('menu', v ? MENU_CONTROLS : null); programMenu.show(v) },
    },
    people: {
      crowd: () => people.need(),
      peek: () => people.crowd,
      placed: () => people.placed(),
      place: (id) => people.place(id),
      listen: (fn) => people.listen(fn),
      allow: (on) => { people.allowed = on },
      rise: (s) => { people.rise = s },
      weapon: weaponPresetDoc,
      reset: () => { people.reset(); powers.reset() },
    },
    powers: {
      pickups: () => powers.lying,
      placed: () => powers.placed(),
      place: (id) => powers.place(id),
      listen: (fn) => powers.listen(fn),
      sidearm: (id) => { const ok = !id || sidearm(id, 0, null) !== null; if (ok) { gameArms.hand = id; powers.putBack() } return ok },
      aircraft: (on) => { gameArms.aircraft = on },
      taken: (fn) => powers.taken(fn),
    },
    ...(site ? { places: placesOf(site) } : {}),
    playerAt: siteAt,
    playerSpeed: () => (me?.id ? Math.hypot(me.vel.x, me.vel.y, me.vel.z) : Math.abs(drive.car?.speed ?? 0)),
    // a compass bearing: three's x is east and -z is north
    playerHeading: () => {
      if (me?.id) return ((me.from().yaw * 180) / Math.PI + 360) % 360
      const f = drive.car ? drive.car.forward : camera.getWorldDirection(new THREE.Vector3())
      return ((Math.atan2(f.x, -f.z) * 180) / Math.PI + 360) % 360
    },
    ground: (x, y) => site?.groundAt(x, -y) ?? null,
    models: modelsHost,
    // the Points tab's places, at the height they stand: the ground plus a lift, or absolute
    points: () => worldPoints.points.map((p) => ({ id: p.id, name: p.name, kind: p.kind, x: p.at[0], y: p.at[1], z: site ? pointHeight(p) : null, yaw_deg: p.yaw_deg, ...(p.note ? { note: p.note } : {}) })),
    objectives: { show: (items, selected) => {
      gameHud.setObjectives(items, selected)
      mapJobs.items = items
      mapJobs.selected = selected
      for (const id of zoneMarks.list().map((m) => m.id)) if (id.startsWith('obj:')) zoneMarks.remove(id)
      for (const item of items) if (item.at && !item.done) zoneMarks.set(`obj:${item.id}`, item.at, 'dropoff', site?.groundAt(item.at.x, -item.at.y) ?? 0)
    } },
    setTime: (when) => { setClock(undefined, when); applySky(season, false) },
    setWeather: (w) => setWeatherSelection(w as Weather),
    upkeep: (u) => { if (u !== undefined) setUpkeep(u, false); const n = upkeepAsk.at(T.UPKEEP); return { id: n.id, level: n.level } },
    // THE PROGRAM SPEAKS SITE METRES here as well: x east, y north, z up → three's x, z = -y, y = z
    audio: {
      play: (slot, o) => sfx.play(slot, { gain: o?.gain, rate: o?.rate, at: o?.at ? { x: o.at.x, y: o.at.z, z: -o.at.y } : undefined }),
      loop: (slot) => {
        const h = sfx.loop(slot)
        return { set: (l, at) => h.set(l, at ? { x: at.x, y: at.z, z: -at.y } : undefined), stop: () => h.stop() }
      },
      override: (slot, clips) => {
        const w = { ...(sfx.worldScope ?? {}) } as Record<string, string[] | undefined>
        if (clips === null) delete w[slot]; else w[slot] = clips
        sfx.worldScope = Object.keys(w).length ? (w as typeof sfx.worldScope) : null
      },
      slots: () => sfx.bank?.slots() ?? [],
    },
    physics: {
      setProfile: (id, overrides) => {
        if (drive.car instanceof RapierCar) drive.car.setProfile(driveProfile(id, overrides))
      },
      // THE PROGRAM SPEAKS SITE METRES (x east, y north, z up); `boom` is the world frame (y up,
      // z south). Passed through as it was, a program's bomb went off with its height and its
      // northing swapped.
      explode: (at, opts) => boom({ x: at.x, y: at.z, z: -at.y }, { radius: opts.radius, impulse: opts.impulse, lift: opts.lift, breakAt: opts.breakAt, damage: opts.damage, weapon: 'blast' }),
      weapons: (set) => {
        weaponOverride = set === null ? {} : { ...weaponOverride, ...set }
        return weaponsNow()
      },
      car: () => (drive.car ? { speed: drive.car.speed, slide: drive.car.slide ?? 0, airborne: false, damage: 0 } as never : null),
    },
    layers: {
      raceIds: () => raceWorld?.courses.map((c) => c.id) ?? [],
      race: (id) => {
        const c = raceWorld?.courses.find((x) => x.id === id)
        return c ? { id: c.id, name: c.name, kind: c.kind, laps: c.laps ?? 1, gates: c.gates.length } : null
      },
      startRace: (id) => raceWorld?.session.start(id) ?? false,
      abandonRace: () => raceWorld?.session.abandon(),
      raceState: () => {
        const st = raceWorld?.state
        return st ? { phase: st.phase, course: st.course?.id ?? null, time: st.time, penalties: st.penalties, lap: st.lap, laps: st.laps } : null
      },
      trafficIds: () => traffic?.zones.list.map((z) => z.id) ?? [],
      trafficPolygon: (id) => (traffic?.zones.list ?? programZones?.zones ?? []).find((z) => z.id === id)?.polygon ?? null,
      trafficDensity: (id) => {
        const i = traffic?.zones.list.findIndex((z) => z.id === id) ?? -1
        return i >= 0 ? (traffic!.zones.rolled[i]?.density ?? null) : null
      },
      setTraffic: (id, density) => {
        const i = traffic?.zones.list.findIndex((z) => z.id === id) ?? -1
        if (i < 0) return false
        traffic!.zones.setDensity(i, density)
        return true
      },
      trafficAt: (x, y) => traffic?.zones.densityAt(x, y) ?? 0,
      trafficCars: (near, radius, max) => {
        const me = near ?? (() => { const p = playerPos(); return { x: p.x, y: -p.z } })()
        return (traffic?.carsNear(me.x, -me.y, radius, max) ?? []).map((c) => ({
          entity: c.e, x: c.x, y: -c.z, z: c.y,
          // the site's yaw is anticlockwise from east; a compass bearing is clockwise from north
          heading_deg: (((90 - (c.yaw * 180) / Math.PI) % 360) + 360) % 360,
          speed: c.speed, loose: c.loose,
        }))
      },
      trafficHit: (entity, h) => {
        if (!traffic) return null
        const p = playerPos()
        const from = h.from ? { x: h.from.x, y: h.from.z ?? p.y, z: -h.from.y } : { x: p.x, y: p.y, z: p.z }
        return traffic.hitEntity(entity, {
          force: h.force, lift: h.lift, damage: h.damage, weapon: 'program',
          ...(h.dir ? { dir: { x: h.dir.x, y: h.dir.z, z: -h.dir.y } } : { from }),
        })
      },
      onTrafficHit: (fn) => {
        trafficHitFns.add(fn)
        return () => trafficHitFns.delete(fn)
      },
      stuntIds: () => stuntWorld?.fixtures.map((f) => f.id) ?? [],
      showStunt: () => false,
      stuntVisible: (id) => (stuntWorld?.fixtures.some((f) => f.id === id) ? true : null),
      stuntAt: (id) => {
        const f = stuntWorld?.fixtures.find((x) => x.id === id)
        return f ? { x: f.at[0], y: f.at[1], z: 0 } : null
      },
    },
  }
}
/**
 * The dynamics of the car the open level names, fetched when the level opens.
 *
 * Held here rather than fetched in `setDrive` because `setDrive` is synchronous and a car that
 * appears one network round-trip after you press Tab is a car you have already tried to drive. A
 * level with no `player`, a level whose asset has no dynamics, and no asset service at all are all
 * the same state as far as this is concerned: null, and the engine's default chassis.
 */
/** the world's fixtures — the variants it wears for signs, signals, poles, gates and markers */
let fixtures: FixtureLayer | null = null
/** the world's named places (points.ts): where it opens, where a level starts */
let worldPoints: PointsDoc = { ...EMPTY_POINTS, points: [] }

/**
 * Where the car is put when driving begins: the level's start point, else the world's home, else
 * the bake's photo station in the right-hand lane — which is where every world opened before
 * points existed. Three.js frame: x east, z south, yaw as `Car.place` takes it.
 */
function startPose(): { x: number; z: number; yaw: number; point: Point | null } {
  const pt = startOf(worldPoints, level?.start)
  if (pt) return { x: pt.at[0], z: -pt.at[1], yaw: -(pt.yaw_deg * Math.PI) / 180, point: pt }
  // the right-hand lane is where the asphalt is, not a fixed step from the survey line: that line can
  // run down a median, or beside a road that has been smoothed since. Look along it for a spot with a
  // car's width of pavement, nearest first.
  const s0 = site!.manifest.spine.photo_s
  const put = (ds: number, off: number) => {
    const p = site!.spineAt(s0 + ds)
    const side = p.dir.clone().cross(up).multiplyScalar(off)
    return { x: p.pos.x + side.x, z: p.pos.z + side.z, yaw: Math.atan2(p.dir.z, p.dir.x), point: null }
  }
  for (const room of [2.6, 1.3]) for (const ds of [0, 8, -8, 16, -16, 30, -30, 50, -50, 80, -80]) for (const off of [1.83, 2.8, 4, 5.5, 7.5, 10, 0.5]) {
    const at = put(ds, off)
    if (site!.edgeDistance(at.x, at.z) < -room && !site!.treesNear(at.x, at.z, 3).length && !parkedNear(at.x, at.z, 5)) return at
  }
  return put(0, 1.83)
}

/** the height a point is at: the ground here, lifted, or an absolute height */
function pointHeight(pt: Point): number {
  if (typeof pt.z === 'number') return pt.z
  const g = site?.groundAt(pt.at[0], -pt.at[1]) ?? site?.heightAt(pt.at[0], pt.at[1]) ?? 0
  return g + (pt.lift_m ?? 0)
}

/**
 * Take the level (or the world) to its start: the car placed there and driving, or the camera
 * hovering there for a flying start, or walking from there. `how` is the point's own mode, else
 * the level's, else driving. Rich: "driving or walking or flying (in 3 dimensions so we can
 * support flying levels, default to ground)".
 */
function goToStart(how?: string | null) {
  if (!site) return
  const pose = startPose()
  const pt = pose.point
  const mode = pt?.mode ?? how ?? 'drive'
  if (mode === 'drive') {
    if (!drive.on) setDrive(true)
    drive.car?.place(pose.x, pose.z, pose.yaw)
    return
  }
  freeCamera()
  const y = pt ? pointHeight(pt) + (pt.lift_m || typeof pt.z === 'number' ? 0 : 1.8) : (site.groundAt(pose.x, pose.z) ?? 0) + 30
  const look = new THREE.Vector3(Math.cos(pose.yaw), 0, Math.sin(pose.yaw))
  camera.position.set(pose.x, y, pose.z)
  orbit.target.copy(camera.position).add(look.multiplyScalar(40))
  orbit.update()
  if (mode !== 'fly' && isMode(mode)) setMode(mode)
}

/** (Re)build the races from courses.json with the fixtures' gate and marker settings and models. */
async function loadRaces(): Promise<void> {
  if (!site) return
  const slug = site.manifest.slug
  const doc = fixtures?.document ?? null
  const [gateModel, markerModel] = await Promise.all([fixtures?.raceModel('race-gate') ?? null, fixtures?.raceModel('race-marker') ?? null])
  const gate = settingsOf(doc, 'race-gate') as { height_m?: number; colour?: string; stripe?: boolean }
  const marker = settingsOf(doc, 'race-marker') as { arch?: boolean; colour?: string }
  try {
    const w = await loadRaceWorld(slug, {
      groundAt: (x, y) => site!.groundAt(x, -y) ?? site!.heightAt(x, y) ?? 0,
      countdown: 3,
      gateModel, markerModel, gate, marker,
    })
    if (raceWorld) { scene.remove(raceWorld.group); raceWorld.dispose(); raceWorld = null }
    if (!w) return
    raceWorld = w
    scene.add(w.group)
    devNote(`races: ${w.courses.length}`)
  } catch (e) {
    console.warn('races:', e)
  }
}

/** Apply a fixtures document live: the layer, then the races that draw from it. */
async function applyFixtureDoc(doc: FixtureDoc): Promise<void> {
  if (!site || !fixtures) return
  await fixtures.apply(doc)
  for (const p of fixtures.problems) toast(`fixtures: ${p}`, 'warn', 6000)
  await loadRaces()
}

let playerVehicle: VehicleDoc | null = null
/**
 * The profile the player's Rapier car spawned on, as the id `spawnCar` resolved.
 *
 * Kept so a live `PHYS_CAR_SOURCE` change can rebuild the same base without a respawn: the level
 * still decides the game (its `player.profile`, or `stunts` for a loop world), and only the
 * document-vs-preset part moves with the knob.
 */
let playerSpawnBase: string | undefined = undefined
/** the last `PHYS_CAR_SOURCE` the car was built for; a change re-adopts, a redraw does not */
let lastCarSource = -1
/** the level's car as a MODEL, loaded beside its numbers. Null = the procedural wedge */
let playerModel: CarModel | null = null
/** does R straighten the car's dents: the settings say, else the level, else yes */
function recoverRepairs(): boolean {
  let pref: string | null = null
  try { pref = localStorage.getItem('piedmont.recoverRepairs') } catch { /* no storage */ }
  if (pref === 'on') return true
  if (pref === 'off') return false
  return level?.recoverRepairs ?? true
}

// ---------------------------------------------------------------------------------------------
// layers
function applyLayers() {
  if (!site) return
  const state = ui.layers()
  const on = (name: string) => state[name] ?? false
  site.setImagery(on('imagery'))
  site.setWire(on('wire'))
  site.setCanopy(on('canopy'))
  // the captured world is a knob (it drops and reloads tiles), so the layer drives the knob
  {
    const k = tuneKey('SPLAT_ENABLED')
    const want = on('splats') ? 1 : 0
    if (k && k.get() !== want) { k.set(want); onTuneChange() }
  }
  site.layers.buildings.userData.layerOn = on('buildings')
  site.layers.buildings.visible = on('buildings')
  if (site.layers.power) site.layers.power.visible = on('power')
  if (site.layers.trees) { site.layers.trees.userData.layerOn = on('trees'); site.layers.trees.visible = on('trees') }
  if (site.layers.grass) { site.layers.grass.userData.layerOn = on('grass'); site.layers.grass.visible = on('grass') }
  site.layers.road.userData.layerOn = on('road')
  site.layers.road.visible = on('road')
  if (site.layers.horizon) site.layers.horizon.visible = on('horizon')
  site.layers.structures.visible = on('structures')
  if (site.layers.furniture) site.layers.furniture.visible = on('furniture')
  if (site.layers.parking) site.layers.parking.visible = on('parking')
  if (site.layers.barriers) site.layers.barriers.visible = on('barriers')
  if (site.layers.sidewalks) site.layers.sidewalks.visible = on('sidewalks')
  // street-spice's derived intersection control. The Site carries these but nothing toggled them:
  // their branch declared the checkboxes in index.html, and that markup no longer exists — layers
  // are declared in ui/viewer.ts LAYER_GROUPS now, so the wiring has to be here.
  if (site.layers.signals) site.layers.signals.visible = on('signals')
  if (site.layers.stopbars) site.layers.stopbars.visible = on('stopbars')
  if (site.layers.blades) site.layers.blades.visible = on('blades')
  if (site.layers.rocks) site.layers.rocks.visible = on('rocks')
  if (site.layers.water) site.layers.water.visible = on('water')
  site.layers.spine.visible = on('spine') && currentMode() === null
  site.layers.markers.visible = on('markers') && currentMode() === null
}

// ---------------------------------------------------------------------------------------------
// info panel
/**
 * Hand the settings dialog what the bake measured.
 *
 * Everything this used to build by hand — a table of innerHTML, a nested <dialog> for the geology
 * and a strip of <img> — is now built by ui/viewer.ts from the manifest, so the markup lives with
 * the rest of the interface and this function is the seam: the two counts below are the only
 * things the scene knows and the manifest does not.
 */
function fillInfo(m: Manifest) {
  ui.setManifest(m, {
    'Stand-ins': `${site?.treeCount ?? 0} trees from the canopy, road from ${m.spine.segments.length} OSM segments`,
    Buildings: site
      ? `${site.buildingStats.count} footprints (${site.buildingStats.fromLidar} measured, ${site.buildingStats.gabled} gabled)`
      : '—',
  })
}
// ---------------------------------------------------------------------------------------------
// cameras
/** the mode the player is in, or null in the free camera */
function currentMode(): ModeId | null {
  return drive.on ? carId : me?.held ? me.id : null
}
const modesOffered = (): ModeId[] => (programModes?.length ? modeIds().filter((id) => programModes!.some((p) => modeNow(p) === id)) : offeredModes(worldModes, T.modeOverride))
/** may the player get into this where it stands, or pick it in the menu? Also what is not in Tab's round */
const mayRide = (id: ModeId): boolean => (programModes?.length ? programModes.some((p) => modeNow(p) === modeNow(id)) : T.modeOverride(id) ? T.modeOverride(id) > 0 : worldModes?.[id] !== false)
/** on the car model, with a body in the physics; everything else is the figure's (game/modes/player.ts) */
const isCar = (id: ModeId): boolean => modeRow(id).motion === null
/** where the player is: the car, the body they are in, or the free camera */
/** what is drawn where the player is: their own reflection does without it. Of a jet ski it was the hull from inside, in every river */
function playerShape(): THREE.Object3D | null {
  return !drive.on && me?.held && me.model ? me.model : drive.car?.mesh ?? null
}
function playerPos(): THREE.Vector3 {
  return drive.on && drive.car ? drive.car.pos : me?.held ? me.pos : camera.position
}
/** where a mode starts from: the last one's place, heading and speed, or the free camera's */
function whereFrom(): From {
  if (drive.on && drive.car) {
    const { pos, forward: f, speed, yaw } = drive.car
    return { at: { x: pos.x, y: pos.y, z: pos.z }, yaw: yaw + Math.PI / 2, vel: { x: f.x * speed, y: f.y * speed, z: f.z * speed } }
  }
  if (me?.held) return me.from()
  const d = camera.getWorldDirection(new THREE.Vector3()), p = camera.position
  return { at: { x: p.x, y: p.y, z: p.z }, yaw: Math.atan2(d.x, -d.z), vel: { x: 0, y: 0, z: 0 } }
}
/**
 * CHANGE HOW THE PLAYER GETS ABOUT: Tab, the menu, a program and the console all come through here.
 * `null` is the free camera, which leaves the body where it is. Only one thing at a time moves the
 * camera, so whatever had it lets go first.
 */
function setMode(id: ModeId | null, from: From = whereFrom(), tell = true): void {
  if (!site || !me) return
  const was = currentMode()
  // the old name of walking in first person, or a game that knows no other
  if (id && wasFirst(id)) { id = modeNow(id); me.seeFrom(id, 'first') }
  else if (id && programModes?.some((p) => p !== id && modeNow(p) === id && wasFirst(p)) && !programModes.includes(id)) me.seeFrom(id, 'first', true)
  changeMode(id, from, tell)
  const now = currentMode()
  if (now !== was) modeEvents.tell('change', { mode: now, was, ...sitePos() })
}
const sitePos = () => { const p = playerPos(); return { x: p.x, y: -p.z } }
/** can this be got about in from here: a boat wants water, everything else will do anywhere */
const hasRoom = (id: ModeId, at: From['at']): boolean => modeRow(id).medium !== 'water' || (!!me && !!waterRoom(modeRow(id), at, me.around))
/** what Tab goes round: a world on dry land has its boats in the menu and not under the thumb */
function modesHere(at: From['at']): ModeId[] {
  let water: boolean | null = null
  return modesOffered().filter((id) => modeRow(id).medium !== 'water' || (water ??= hasRoom('kayak', at)))
}
function changeMode(id: ModeId | null, from: From, tell: boolean): void {
  if (!site || !me) return
  if (id && !hasRoom(id, from.at)) { toast(`no water near here for a ${modeRow(id).name.toLowerCase()}`, 'info', 1800); return }
  if (id === null) { freeCamera(); if (tell) modeName.show('Free camera', 'nobody is here: V goes back', '', '', modeIcon(null)); return }
  if (isCar(id)) {
    if (!bePlayersCar(id, from)) return
    setDrive(true)
    // the seat, when it is a step away; else the car comes to the player
    if (drive.car && Math.hypot(drive.car.pos.x - from.at.x, drive.car.pos.z - from.at.z) > 8) bringCar(from)
  } else {
    if (drive.on) setDrive(false)
    me.enter(id, from)
    embody()
  }
  if (tell) {
    const on = modesHere(from.at), row = modeRow(id)
    const hint = modeHint(row, { onPad: input.onPad, keys: settings.data.keys, pad: settings.data.pad })
    modeName.show(row.name, hint || row.note, on.length > 1 ? modeRow(nextMode(on, id, true)).name : '', on.length > 1 ? modeRow(nextMode(on, id)).name : '', modeIcon(id, row))
  }
}
/** the figure has the controls and the camera */
function embody(): void {
  if (fly) fly.enabled = false
  orbit.enabled = false
  if (me?.id) lastMode = me.id
  ui.setMode(me?.row?.name ?? null, false)
  applyLights()
  showOverlays()
}
function freeCamera(): void {
  if (drive.on) setDrive(false)
  else if (me?.held) {
    me.release()
    if (fly) fly.enabled = true
    orbit.enabled = true
  }
  // look where the last mode looked, from where it looked
  orbit.target.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 25)
  ui.setMode(null, false)
  showOverlays()
}
/** out of the free camera and into the body where it was left */
function backToBody(): void {
  if (me?.id) { me.take(); embody() } else setMode(carId, drive.car ? { ...whereFrom(), at: drive.car.pos } : undefined)
}
/** the car to where the player is: on the road when there is one near, along it, with the speed they had */
function bringCar(from: From): void {
  const car = drive.car
  if (!car || !site) return
  let { x, z } = from.at
  let yaw = from.yaw - Math.PI / 2
  // the way to the road is only roughly the gradient from far off, so it is asked again on the way
  for (let i = 0; i < 5; i++) {
    const edge = site.edgeInfo(x, z, undefined, true)
    if (edge.who < 0 || edge.d < -1.2 || edge.d > 60) break
    x -= edge.gx * (edge.d + 1.8)
    z -= edge.gz * (edge.d + 1.8)
    const along = Math.atan2(edge.gx, -edge.gz)
    yaw = Math.cos(along - yaw) >= 0 ? along : along + Math.PI
  }
  car.place(x, z, yaw)
  const v = Math.max(0, Math.min(45, Math.cos(yaw) * from.vel.x + Math.sin(yaw) * from.vel.z))
  if (car instanceof RapierCar) car.push(v)
  else car.speed = v
  drive.snapCam = true
}
/* ---- in and out (game/modes/rides.ts) --------------------------------------------------------- */

/** a car of the player's: what drives, what it looks like, and what is bolted to it */
interface OwnCar { car: DrivableCar; vehicle: VehicleDoc | null; model: CarModel | null; base: string | undefined; mounted: Mounted | null; /** which vehicle it is (game/vehicles); `drive` is the car the player came with, or one off the street */ id: ModeId; /** what turns its wheels, where the model does not */ move?: CarBody['move'] }
/** which vehicle the car being driven is, what turns its wheels, and how far it has rolled */
let carId: ModeId = 'drive'
let carMove: CarBody['move']
let carRolled = 0
/** the car and what its hooks do to it (game/vehicles/hooks.ts), while somebody drives it */
let carRidden: Ridden | null = null
/** the car the level gave the player, for when they come back to it from another */
let levelCar: { vehicle: VehicleDoc | null; model: CarModel | null } = { vehicle: null, model: null }
/** its body as it came, without a dent: what a new one is copied from */
let levelBody: THREE.Object3D | null = null
/** the ones that are not being driven, standing where they were left */
const garage: OwnCar[] = []
/** more of them than this and the furthest goes, once it is out of sight */
const GARAGE = 6
const thisCar = (): OwnCar | null => (drive.car ? { car: drive.car, vehicle: playerVehicle, model: playerModel, base: playerSpawnBase, mounted, id: carId, move: carMove } : null)

/** the player's car stays where it stands, and is one of those standing about */
function standCarDown(): void {
  const old = thisCar()
  if (!old) return
  old.car.setCockpit(false)
  old.car.setLights(0)
  if (old.car instanceof RapierCar) old.car.park(true)
  garage.push(old)
}
/** is the player's car this vehicle now, taken from those standing about or built? */
function bePlayersCar(id: ModeId, from: From): boolean {
  if (drive.car && carId === id) return true
  const near = garage.filter((o) => o.id === id).sort((a, b) => Math.hypot(a.car.pos.x - from.at.x, a.car.pos.z - from.at.z) - Math.hypot(b.car.pos.x - from.at.x, b.car.pos.z - from.at.z))[0]
  const drove = drive.on
  if (drove) setDrive(false)
  if (near) { useCar(near); return true }
  // the new one takes the place of the one they sat in, and two cars do not fit in one place
  const sat = drive.car && Math.hypot(drive.car.pos.x - from.at.x, drive.car.pos.z - from.at.z) < 6 ? drive.car : null
  const gone = () => { const o = garage.find((g) => g.car === sat); if (o) dropCar(o) }
  if (id === 'drive') {
    // the one they came with is built when it is first driven (setDrive)
    standCarDown()
    drive.car = null
    carId = 'drive'
    carMove = undefined
    mounted = null
    playerVehicle = levelCar.vehicle
    playerModel = levelCar.model
    gone()
    return true
  }
  const o = definedCar(id, from.at, from.yaw - Math.PI / 2)
  if (!o) { toast(`${modeRow(id).name} needs the physics, and this world has none`, 'warn', 2500); if (drove) setDrive(true); return false }
  useCar(o)
  gone()
  // one that came from nowhere, not out of another's place, comes by the road as the level's own does
  if (!sat) bringCar(from)
  if (o.vehicle?.mounts?.length) { bare.delete(o.car); void armCar(o.car) }
  return true
}
/** a car as a definition has it (docs/guide/vehicles.md), standing here */
function definedCar(id: ModeId, at: { x: number; z: number }, yaw: number, paint = 0): OwnCar | null {
  if (!physics || !site) return null
  const v = VEHICLES.use(id), { doc, object, ownLamps, lamps, move } = carBody(v, paint)
  const surface = { heightAt: site.groundAt, edgeDistance: site.edgeDistance, treesNear: site.treesNear }
  // the vehicle's own handling: only the car the level gives the player goes by the level's
  const car = new RapierCar(physics.spawnCar({ x: at.x, z: at.z, yaw }, doc.profile.base, doc), surface, object, ownLamps)
  car.place(at.x, at.z, yaw)
  madeFrom.set(car, v.def)
  if (lamps) car.lights.place(lamps)
  scene.add(car.mesh)
  bare.add(car)
  const s = v.def.size
  return { car, vehicle: doc, model: object && { object, variant: 'finished', rawSize: { x: s.length, y: s.height, z: s.width }, scale: 1, glazed: 0 }, base: doc.profile.base, mounted: null, id, move }
}
/** the player's car is this one from now on; the one before stays where it stands */
function useCar(o: OwnCar): void {
  if (drive.car && drive.car !== o.car) standCarDown()
  if (garage.includes(o)) garage.splice(garage.indexOf(o), 1)
  coasting = 0
  carSounds.drop()
  drive.car = o.car
  playerVehicle = o.vehicle
  playerModel = o.model
  playerSpawnBase = o.base
  mounted = o.mounted
  carId = o.id
  carMove = o.move
  carRolled = 0
  T.setCarModel(o.car instanceof RapierCar ? 'physics' : 'arcade')
  if (o.car instanceof RapierCar) { T.adoptPhysCar(playerSourceProfile()); lastCarSource = T.PHYS_CAR_SOURCE }
  tuneUI.invalidateTab('car')
  applyPhysicsCarTune()
  watchPlayerImpacts()
  drive.snapCam = true
  if (garage.length <= GARAGE) return
  const p = playerPos(), far = [...garage].sort((a, b) => b.car.pos.distanceToSquared(p) - a.car.pos.distanceToSquared(p))[0]
  if (far.car.pos.distanceTo(p) > 250) dropCar(far)
}
/** in something there can be another of: not on foot, not an animal, and not up in the air */
function inVehicle(): boolean {
  if (drive.on) return drive.car instanceof RapierCar
  const row = me?.held ? me.row : null
  return !!row?.board && !row.animal && !row.boards && (row.medium === 'water' || me!.state.grounded)
}
/** the switch has gone down: what it landed on may be held for a new one */
function swapPress(code: string): void { if (mayPick() && inVehicle()) swap.press(code); else swap.drop() }
function tickSwap(dt: number): void {
  if (swap.button && !inVehicle()) swap.drop()
  if (swap.button && swap.step(dt, input.isDown(swap.button)) === 'hold') freshOne()
}
/** a new one of what the player is in, on the nearest road with them in it; the old one stays where it stands */
function freshOne(): boolean {
  const id = currentMode()
  if (!id || !site || !me || !inVehicle()) return false
  const from = whereFrom(), row = modeRow(id), at: Spot = { x: from.at.x, z: from.at.z, yaw: from.yaw - Math.PI / 2 }, need = Math.max(6, 2 * (row.board?.size[0] ?? 2) + 2)
  const standing = [{ x: at.x, z: at.z }, ...garage.map((o) => o.car.pos), ...left.list.map((l) => l.box.at)]
  const free = (x: number, z: number) => {
    const y = site!.groundAt(x, z)
    return y !== null && standing.every((p) => Math.hypot(p.x - x, p.z - z) >= need) && !site!.insideBuilding(x, z) && !site!.treesNear(x, z, 2).length && !parkedNear(x, z, 4.5) && (traffic?.entityNear({ x, y: y + 0.6, z }, 5) ?? null) === null
  }
  let to: Spot | null
  if (row.medium === 'water') {
    // clear of the old one, on whichever side there is water
    const side = [1, -1].map((k) => waterRoom(row, { x: at.x - Math.sin(at.yaw) * need * k, z: at.z + Math.cos(at.yaw) * need * k }, me!.around, 60)).find((p) => p && Math.hypot(p.x - at.x, p.z - at.z) >= need * 0.7)
    to = side ? { x: side.x, z: side.z, yaw: at.yaw } : null
  } else to = newSpot(at, (x, z) => besideRoad(x, z, 400), free)
  if (!to) { toast('no room for a new one here', 'info', 1600); return false }
  if (drive.on) {
    const old = drive.car!, o = id === 'drive' ? null : definedCar(id, to, to.yaw)
    if (id !== 'drive' && !o) return false
    setDrive(false)
    if (o) useCar(o)
    else {
      // the level's own is built as it is first driven (setDrive)
      standCarDown()
      drive.car = null
      carMove = undefined
      mounted = null
      playerVehicle = levelCar.vehicle
      playerModel = levelCar.model && levelBody ? { ...levelCar.model, object: levelBody.clone(true) } : levelCar.model
    }
    setDrive(true)
    drive.car!.place(to.x, to.z, to.yaw)
    if (o?.vehicle?.mounts?.length) { bare.delete(o.car); void armCar(o.car) }
    drive.snapCam = true
    spares.add(() => { const g = garage.find((x) => x.car === old); if (g) dropCar(g) })
  } else {
    const l = me.getOff()
    if (!l) return false
    const s = left.add(l)
    // the new one may wear the same model, and nobody has worked its switch
    lightSwitch.forget()
    me.enter(id, { at: { x: to.x, y: (site.groundAt(to.x, to.z) ?? from.at.y) + 0.5, z: to.z }, yaw: to.yaw + Math.PI / 2, vel: { x: 0, y: 0, z: 0 } })
    embody()
    spares.add(() => { if (left.list.includes(s)) left.remove(s) })
  }
  modeName.show(row.name, 'a new one; the old one stays where it is', '', '', modeIcon(id, row))
  return true
}
function dropCar(o: OwnCar): void {
  if (garage.includes(o)) garage.splice(garage.indexOf(o), 1)
  scene.remove(o.car.mesh)
  ;(o.car as { free?: () => void }).free?.()
}
/** who the doors open for (world/interiors): the player's body, wherever the camera has gone */
const comer: Visitor = { x: 0, y: 0, z: 0, vx: 0, vz: 0, half: 0, height: 0, vehicle: false }
function atTheDoor(): Visitor | null {
  const row = me?.id ? me.row : null, car = drive.car
  if (row && me) {
    const p = me.pos, v = me.vel
    return Object.assign(comer, { x: p.x, y: p.y, z: p.z, vx: v.x, vz: v.z, half: row.body.radius, height: row.body.height, vehicle: row.medium === 'ground' && row.scheme !== 'foot' })
  }
  if (!car) return null
  return Object.assign(comer, { x: car.pos.x, y: car.pos.y, z: car.pos.z, vx: car.forward.x * car.speed, vz: car.forward.z * car.speed, half: modeRow(carId).board!.size[1], height: modeRow(carId).board!.size[2], vehicle: true })
}
/** what has been left about, that no door may shut on */
function standingAbout(): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = left.list.map((l) => l.box.at)
  for (const o of garage) out.push(o.car.pos)
  if (me?.id && drive.car) out.push(drive.car.pos)
  return out
}
/** the people about who are close enough to come to a door that can open */
function peopleAtDoors(): Visitor[] {
  const at = playerBody(), out: Visitor[] = []
  for (const n of people.crowd?.list ?? []) if (Math.hypot(n.x - at.x, n.y - at.y) < 60) out.push({ x: n.x, y: n.z, z: -n.y, vx: n.vx, vz: -n.vy, half: 0.3, height: 1.8, vehicle: false })
  return out
}
function dropCars(): void { for (const o of [...garage]) dropCar(o) }

/** a car off the street that somebody can drive: its own body and paint on its own wheels */
function streetCarAt(kind: number, paint: number, spec: ParkedCar['spec'], object: THREE.Object3D, at: { x: number; y: number; z: number }, yaw: number): OwnCar | null {
  if (!physics || !site) return null
  const doc = structuredClone(streetCarOf(kind, paint, spec).doc)
  doc.spec = { ...doc.spec, wheelbase: spec.axleF - spec.axleR, wheelRadius: spec.wheelR, track: spec.halfW * 1.7 }
  const surface = { heightAt: site.groundAt, edgeDistance: site.edgeDistance, treesNear: site.treesNear }
  const car = new RapierCar(physics.spawnCar({ x: at.x, z: at.z, yaw }, undefined, doc), surface, object, true)
  car.stand(at.x, at.y, at.z, yaw)
  car.lights.place({ head: [spec.halfL - 0.12, 0.7, spec.halfW * 0.6], tail: [-spec.halfL + 0.05, 0.75, spec.halfW * 0.6] })
  scene.add(car.mesh)
  bare.add(car)
  return { car, vehicle: doc, model: { object, variant: 'finished', rawSize: { x: spec.halfL * 2, y: spec.roofY, z: spec.halfW * 2 }, scale: 1, glazed: 0 }, base: undefined, mounted: null, id: 'drive' }
}
/** the same for a build a level has on its roads: the model as it drove there, on the build's own numbers */
function builtCarAt(from: VehicleDoc, object: THREE.Object3D, at: { x: number; y: number; z: number }, yaw: number): OwnCar | null {
  if (!physics || !site) return null
  const doc = structuredClone(from), s = doc.spec
  const surface = { heightAt: site.groundAt, edgeDistance: site.edgeDistance, treesNear: site.treesNear }
  const car = new RapierCar(physics.spawnCar({ x: at.x, z: at.z, yaw }, undefined, doc), surface, object, true)
  car.stand(at.x, at.y, at.z, yaw)
  scene.add(car.mesh)
  bare.add(car)
  return { car, vehicle: doc, model: { object, variant: 'finished', rawSize: { x: s.length ?? 4.5, y: s.height ?? 1.5, z: s.width ?? 1.9 }, scale: 1, glazed: 0 }, base: undefined, mounted: null, id: 'drive' }
}
/** what a car's hooks are shown, and what they make of the keys and of the car (game/vehicles/hooks.ts) */
function carHooks(car: DrivableCar, dt: number): void {
  if (!carRidden && !hooksOf(carId)) return
  const i = drive.input, p = car.mesh.position, up = new THREE.Vector3(0, 1, 0).applyQuaternion(car.mesh.quaternion)
  const v = car instanceof RapierCar ? car.velocity : { x: car.forward.x * car.speed, y: 0, z: car.forward.z * car.speed }
  const s = modeState({ x: p.x, y: p.y, z: p.z }, car.yaw + Math.PI / 2)
  Object.assign(s, { vel: { ...v }, speed: car.speed, slide: car.slide, steer: i.steer * 0.45, effort: i.throttle, phase: carRolled, pitch: Math.asin(THREE.MathUtils.clamp(car.forward.y, -1, 1)), roll: Math.atan2(-car.right.y, up.y) })
  s.grounded = !(car instanceof RapierCar) || car.state.grounded > 0
  const asked = { ...STILL, fwd: i.throttle - i.brake, side: i.steer, jump: i.handbrake }
  carRidden ??= new Ridden(carId, s, asked, null, (x, y, z) => { if (drive.car instanceof RapierCar) drive.car.shove(x, y, z) })
  const c = carRidden.before(s, asked, dt), n = (k: number, lo: number, was: number) => (Number.isFinite(k) ? THREE.MathUtils.clamp(k, lo, 1) : was)
  if (c.fwd !== asked.fwd) { i.throttle = Math.max(0, n(c.fwd, -1, asked.fwd)); i.brake = Math.max(0, -n(c.fwd, -1, asked.fwd)) }
  i.steer = n(c.side, -1, asked.side)
  i.handbrake = !!c.jump
}
/** out of the traffic with a car, and out of the car with whoever drove it. How it was; null when it is gone */
function takeFromTraffic(e: number): 'driven' | 'empty' | null {
  const got = traffic?.claim(e)
  if (!got) return null
  const key = streetCarKey(got.object), type = got.object.userData.vehicle as string | undefined
  const typed = type && VEHICLES.has(type) ? definedCar(type, got.at, -got.yaw, got.object.userData.paint as number | undefined) : null
  if (typed) (typed.car as RapierCar).stand(got.at.x, got.at.y, got.at.z, -got.yaw)
  const o = typed ?? (key ? streetCarAt(key.kind, key.paint, key.spec, got.object, got.at, -got.yaw) : builtCarAt(got.doc, got.object, got.at, -got.yaw))
  if (!o) return null
  useCar(o)
  setDrive(true)
  if (got.driven) turnedOut(got, (got.doc.spec.width ?? 1.8) / 2 + 0.7)
  return got.driven ? 'driven' : 'empty'
}
/** what people say who have just lost their car */
const LOST = ['Hey! That’s my car!', 'What are you doing?!', 'Take it, just take it!', 'Somebody call the police!', 'My groceries are in there!', 'I just washed that!', 'Not again!']
/** those who were turned out of their cars, until they are out of the way */
const turned: { e: number; until: number }[] = []
function turnedOut(car: { at: { x: number; y: number; z: number }; yaw: number }, beside: number): void {
  const c = people.need()
  // out by the driver's door, on the left
  const x = car.at.x - Math.sin(car.yaw) * beside, y = -car.at.z + Math.cos(car.yaw) * beside
  const e = c.add({ x, y, z: car.at.y, yaw_deg: (car.yaw * 180) / Math.PI + 90, team: 'neutral', does: 'flee', who: 'player', temper: 'timid', sight: 45 })
  if (!e) return
  c.get(e)!.extra = true
  c.speak(e, LOST[Math.floor(Math.random() * LOST.length)], 4)
  turned.push({ e, until: performance.now() + 120_000 })
}
/** they are gone once they are far off, or have been about long enough and nobody is near */
function tickTurned(): void {
  for (let i = turned.length - 1; i >= 0; i--) {
    const t = turned[i], n = people.crowd?.get(t.e)
    const d = n ? Math.hypot(n.x - camera.position.x, n.y + camera.position.z) : Infinity
    if (n && d < 90 && (d < 35 || performance.now() < t.until)) continue
    if (n) people.crowd!.remove(t.e)
    turned.splice(i, 1)
  }
}
/** their wheels turn and their lamps are lit: a car from the street does that for itself */
function tickStreetCars(dt: number): void {
  const time = performance.now() / 1000
  const one = (car: DrivableCar, object: THREE.Object3D | undefined, driven: boolean) => {
    if (!object || !isStreetCar(object)) return
    driveStreetCar(object, {
      dist2: camera.position.distanceToSquared(car.mesh.position), speed: driven ? car.speed : 0, dt, braking: driven && (drive.input.brake > 0.05 || drive.input.handbrake),
      signal: 0, hazards: false, night: driven ? lightsLevel() : 0, time, loose: false,
    })
  }
  if (drive.car) one(drive.car, playerModel?.object, drive.on)
  for (const o of garage) one(o.car, o.model?.object, false)
}

const carBox = (car: DrivableCar, doc: VehicleDoc | null): Box => {
  const s = (doc ?? defaultVehicle('hero-car')).spec, p = car.mesh.position
  return { at: { x: p.x, y: p.y, z: p.z }, yaw: car.yaw + Math.PI / 2, halfL: (s.length ?? 4.5) / 2, halfW: (s.width ?? 1.9) / 2, height: s.height ?? 1.5 }
}
const bodyBox = (id: ModeId, s: ModeState): Box => {
  const [halfL, halfW, height] = modeRow(id).board!.size
  return { at: { ...s.at }, yaw: s.yaw, halfL, halfW, height }
}
/** in it: the mode changes, the view goes over, and whoever wants to know is told. `want` null: any car will do */
function boarded(want: ModeId | null, go: () => void, how: () => Pick<ModeEvent, 'parked' | 'traffic'> = () => ({})): void {
  const was = currentMode()
  keepView()
  go()
  const id = currentMode()
  if (!id || (want ? id !== want : !drive.on)) return
  // what they had on goes in with them
  if (drive.on && drive.car && was && modeRow(was).fits) gear.stow(drive.car, was)
  modeName.show(modeRow(id).name, modeHint(modeRow(id), { onPad: input.onPad, keys: settings.data.keys, pad: settings.data.pad }), '', '', modeIcon(id, modeRow(id)))
  doorSound(id, playerPos(), drive.on)
  modeEvents.tell('enter', { mode: id, was, vehicle: id, ...how(), ...sitePos() })
  modeEvents.tell('change', { mode: id, was, vehicle: id, ...how(), ...sitePos() })
}
function keepView(): void { seatChange.t = 0; seatChange.p.copy(camera.position); seatChange.q.copy(camera.quaternion) }

/**
 * WHAT THERE IS TO GET INTO, nearest first. One source a kind.
 */
/** the lift of a tall building, from any storey with its doors to the roof, and down again to the lobby */
const liftSource: RideSource = (at, reach) => {
  const l = site?.interiors.liftNear(at.x, -at.z, at.y, reach)
  if (!l) return null
  return { d: l.d, verb: 'Lift', name: l.up ? 'up to the roof' : 'down to the lobby', board: () => blink(() => {
    if (!me?.held || !me.row?.boards) return
    me.enter(me.id!, { at: { x: l.to.at[0], y: l.to.z + 0.05, z: -l.to.at[1] }, yaw: l.to.yaw, vel: { x: 0, y: 0, z: 0 }, exact: true })
    embody()
  }) }
}
/** dark for as long as something takes that is not to be seen */
function blink(go: () => void): void {
  const d = document.createElement('div')
  d.style.cssText = 'position:fixed;inset:0;background:#000;opacity:0;transition:opacity .3s;pointer-events:none;z-index:5'
  document.body.append(d)
  requestAnimationFrame(() => { d.style.opacity = '1' })
  setTimeout(() => { go(); setTimeout(() => { d.style.opacity = '0'; setTimeout(() => d.remove(), 400) }, 450) }, 320)
}
/** its name in the middle of a sentence: the horse, the ATV */
const inWords = (name: string): string => name.split(' ').map((w) => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase())).join(' ')
/** what somebody got off */
const leftSource: RideSource = (at, reach) => {
  const n = left.near(at)
  if (!n || n.d > reach || !mayRide(n.left.id)) return null
  const row = modeRow(n.left.id)
  return { d: n.d, verb: row.board!.verb, name: `the ${inWords(row.name)}`, board: () => boarded(n.left.id, () => { const l = left.take(n.left); me!.enter(l.id, me!.from(), l); embody() }) }
}
const rideSources: RideSource[] = [
  // the player's own, and those driven before
  (at, reach) => {
    let best: Ride | null = null
    const mine = thisCar()
    for (const o of mine ? [mine, ...garage] : garage) {
      if (!mayRide(o.id)) continue
      const d = apart(at, carBox(o.car, o.vehicle))
      if (d <= reach && (!best || d < best.d)) best = { d, verb: modeRow(o.id).board?.verb ?? 'Get in', name: o.id === 'drive' ? 'the car' : `the ${inWords(modeRow(o.id).name)}`, board: () => boarded(o.id, () => { if (o.car !== drive.car) useCar(o); setDrive(true) }) }
    }
    return best
  },
  leftSource,
  // parked at the kerb or in a lot, or knocked out of there
  (at, reach) => {
    const n = looseCars()?.near(at, reach)
    if (!n) return null
    return { d: n.d, verb: modeRow('drive').board!.verb, name: 'this car', board: () => boarded('drive', () => {
      const c = n.car, got = looseCars()!.claim(c), o = streetCarAt(c.kind, c.paint, c.spec, got.object, got.at, -got.yaw)
      if (o) { useCar(o); setDrive(true) }
    }, () => ({ parked: true })) }
  },
  // in the traffic, while it stands or crawls: at a light, in a jam, stopped for whoever is in its way
  (at, reach) => {
    const n = traffic?.within(at, reach)
    if (!n) return null
    return { d: n.d, verb: modeRow('drive').board!.verb, name: 'this car', board: () => {
      let was: ReturnType<typeof takeFromTraffic> = null
      boarded(null, () => { was = takeFromTraffic(n.e) }, () => ({ traffic: was ?? undefined }))
    } }
  },
]

/** out of whatever this is, onto your feet beside it; false when that is not to be */
function getOut(): boolean {
  if (!site || !me) return false
  const no = (why: string) => { toast(why, 'info', 1400); return false }
  // nobody gets out with anything on: it is in the car (tickGear)
  const feet = modesOffered().filter((id) => modeRow(id).boards && !modeRow(id).fits)
  const foot = feet.includes(lastFoot) ? lastFoot : feet[0]
  const car = drive.on ? drive.car : null, id = car ? carId : me.held ? me.id : null
  if (!id || !modeRow(id).board) return false
  if (!foot) return no('this world is not for walking')
  const box = car ? carBox(car, playerVehicle) : bodyBox(id, me.state)
  if (!car && !me.state.grounded) return no('land first')
  if (Math.abs(car ? car.speed : me.state.speed) > STEP_OFF) return no('stop first')
  me.around.ignore = car instanceof RapierCar ? car.colliderHandle : null
  const spot = (modeRow(id).medium === 'water' ? overSide : besideRoom)(modeRow(foot), box, me.around, (x, z) => site!.insideBuilding(x, z))
  me.around.ignore = null
  if (!spot) return no('no room to get out here')
  doorSound(id, box.at, false)
  keepView()
  if (car) setDrive(false)
  else { const l = me.getOff(); if (l) { left.add(l); if (wornFrom?.id === l.id) gear.leftOut(l, wornFrom.car) } }
  me.enter(foot, { at: spot, yaw: box.yaw, vel: { x: 0, y: 0, z: 0 }, exact: true })
  embody()
  modeName.show(modeRow(foot).name, '', '', '', modeIcon(foot, modeRow(foot)))
  modeEvents.tell('exit', { mode: foot, was: id, vehicle: id, ...sitePos() })
  modeEvents.tell('change', { mode: foot, was: id, vehicle: id, ...sitePos() })
  return true
}
/** the way of walking last used */
let lastFoot: ModeId = 'walk-third'
modeEvents.on('change', (e) => { if (e.mode && modeRow(e.mode).boards && !modeRow(e.mode).fits) lastFoot = e.mode; if (e.mode !== wornFrom?.id) wornFrom = null })

/** standing about as a human, with nothing on that keeps them out of a car */
const asHuman = (): boolean => !drive.on && !!me?.held && (!!me.row?.boards || !!me.row?.fits) && me.state.grounded
/** the nearest car within reach that has something in it for the player; null in a fight, where the button is the guard */
function carWithGear(): DrivableCar | null {
  if (!policy.transport || paused || !asHuman() || brawling()) return null
  let best: DrivableCar | null = null, near = GEAR_REACH
  const mine = thisCar()
  for (const o of mine ? [mine, ...garage] : garage) {
    if (!gear.of(o.car).length) continue
    const d = apart(me!.state.at, carBox(o.car, o.vehicle))
    if (d < near) { near = d; best = o.car }
  }
  return best
}
function openGear(): boolean {
  const car = gearCar = carWithGear()
  if (!car || ownMenu.open || game?.menus.open) return false
  const wearing = me!.row!.fits ? me!.id! : null
  ownMenu.show({ title: 'In the car', items: gearRows(gear.of(car).filter(mayRide), wearing, (id) => modeRow(id).name), pick: (id) => { if (car === carWithGear()) putOn(id === BARE ? null : id, car) } })
  return ownMenu.open
}
/** out of the car and on; `null`: back into it, and on foot */
function putOn(id: ModeId | null, car: DrivableCar): void {
  const feet = modesOffered().filter((m) => modeRow(m).boards && !modeRow(m).fits)
  const to = id ?? (feet.includes(lastFoot) ? lastFoot : feet[0])
  if (!to || !me) return
  // what lies about from the last time is what is put on now
  if (id) for (const l of left.list.filter((q) => q.id === id && gear.isFrom(q, car))) left.remove(l)
  keepView()
  setMode(to)
  wornFrom = id && currentMode() === id ? { car, id } : null
}
/** the pad's button, held beside the car, and the list that goes when the player does */
function tickGear(dt: number): void {
  if (ownMenu.open && !carWithGear()) ownMenu.clear()
  if (!gearHold.button && gearCar) for (const b of settings.data.pad.gear ?? []) if (input.wentDown(b) && !input.claimed(b) && carWithGear()) { gearHold.press(b); input.claim('gear', [b]) }
  const what = gearHold.button ? gearHold.step(dt, input.isDown(gearHold.button)) : null
  if (!gearHold.button) input.claim('gear', null)
  if (what === 'hold') openGear()
}

/** what is within reach, five times a second, and what the key would do about it */
function tickRide(): void {
  const now = performance.now()
  if (now - rideAt < 200) return
  rideAt = now
  const id = currentMode(), row = id ? modeRow(id) : null
  const free = policy.transport && !paused && !!me
  // on a board or with wings there are the cars, which it fits into; for anything else they get off first
  const cars = modesOffered().includes('drive') ? rideSources : rideSources.slice(0, 2)
  const sources = row?.boards && !row.fits ? [...cars, liftSource] : row?.fits ? cars.filter((s) => s !== leftSource) : null
  ride = free && sources && asHuman() ? nearestRide(sources, me!.state.at) : null
  gearCar = free ? carWithGear() : null
  // on the pad the button may be the blow just now, and then it is not the door
  const blow = input.onPad && blowOrDoor() === 'blow'
  const key = input.onPad ? padBindingLabel((settings.data.pad.enter ?? [])[0] ?? '') : keyLabel((settings.data.keys.enter ?? [])[0] ?? '')
  // the way out is said only to a hand that has no key for it
  const out = free && !ride && row?.board && coarse.matches && Math.abs(drive.on ? drive.car?.speed ?? 0 : me!.state.speed) < 1
  const hold = input.onPad ? `Hold ${padBindingLabel((settings.data.pad.gear ?? [])[0] ?? '')}` : keyLabel((settings.data.keys.gear ?? [])[0] ?? '')
  ridePrompt.show(ride && !blow ? { key: coarse.matches ? '' : key, text: `${ride.verb}: ${ride.name}` } : out ? { key: '', text: 'Get out' } : null,
    gearCar && !ownMenu.open ? { key: coarse.matches ? '' : hold, text: 'What is in the car', press: () => { openGear() } } : null)
}
const coarse = matchMedia('(pointer: coarse)')
/** somebody is at the player, at arm's length */
function brawling(): boolean {
  const c = people.crowd
  return !!c && people.allowed !== false && inFight(c.list.map((n) => ({ gap: n.gap, foe: n.foe === c.me.e || n.grudge === c.me.e, out: n.f.act === 'out' })), c.me.f.since)
}
/** what the shared pad button is just now, on foot (move/doorbutton.ts); anywhere else it is the door */
function blowOrDoor(): 'door' | 'blow' {
  const c = people.crowd
  if (!c || !me?.held || me.row?.scheme !== 'foot' || !(settings.data.pad.heavy ?? []).some((b) => (settings.data.pad.enter ?? []).includes(b))) return 'door'
  return doorOrBlow({ fight: brawling(), door: !!ride, hands: people.fighting })
}
/** the pad's way in and out and its reset, which are one button unless the player has parted them */
function tickDoor(dt: number): void {
  const enter = settings.data.pad.enter ?? [], reset = settings.data.pad.recover ?? []
  for (const b of new Set([...enter, ...reset])) {
    if (!input.wentDown(b) || input.claimed(b)) continue
    if (enter.includes(b)) { rideAt = 0; tickRide() }
    if (enter.includes(b) && blowOrDoor() === 'blow') continue
    if (enter.includes(b) && reset.includes(b)) { door.press(b); input.claim('door', [b]) } else hotkey(enter.includes(b) ? 'enter' : 'recover')
  }
  const what = door.button ? door.step(dt, input.isDown(door.button)) : null
  if (!door.button) input.claim('door', null)
  if (what) hotkey(what === 'press' ? 'enter' : 'recover')
  if (swap.progress > 0) holdSign.show(swap.progress, 'Hold: a new one')
  else holdSign.show(door.progress, me?.held && me.row?.boards ? 'Hold: set free' : 'Hold: reset')
}
/** the G key: into what is nearest, or out of what you are in */
function inOrOut(): boolean {
  if (!policy.transport) { toast('This level keeps you where you are', 'info', 1200); return true }
  rideAt = 0
  tickRide()
  if (ride) { const r = ride; ride = null; ridePrompt.show(null); r.board(); return true }
  if (drive.on || me?.row?.board) getOut()
  else if (me?.held && me.row?.boards) toast('nothing here to get into', 'info', 1000)
  return true
}

/** a vehicle put down for the player to find: its number, or 0 */
function placeVehicle(id: ModeId, at: ModePlace, keep = false): number {
  const row = modeRow(id)
  if (!site || !me || !row.board || !isPlace(at)) return 0
  const x = at.x, z = -at.y, y = site.groundAt(x, z)
  if (y === null) return 0
  const yaw = Math.PI / 2 - ((at.yaw_deg ?? 0) * Math.PI) / 180
  if (id === 'drive') {
    const { kind, paint, spec } = carKind(Math.random(), Math.random())
    const o = streetCarAt(kind, paint, spec, streetCarOf(kind, paint, spec).object.clone(true), { x, y, z }, yaw - Math.PI / 2)
    if (!o) return 0
    ;(o.car as RapierCar).park(true)
    garage.push(o)
    placed.set(++placedCount, () => { if (garage.includes(o)) dropCar(o) })
    return placedCount
  }
  if (isCar(id)) {
    const o = definedCar(id, { x, z }, yaw - Math.PI / 2)
    if (!o) return 0
    ;(o.car as RapierCar).park(true)
    garage.push(o)
    placed.set(++placedCount, () => { if (garage.includes(o)) dropCar(o) })
    return placedCount
  }
  // a boat goes on the water that is nearest
  const spot = row.medium === 'water' ? waterRoom(row, { x, z }, me.around, 60) : { x, y, z }
  if (!spot) return 0
  const s = left.add(me.spare(id, spot, yaw), keep)
  placed.set(++placedCount, () => { if (left.list.includes(s)) left.remove(s) })
  return placedCount
}
let placedCount = 0
const placed = new Map<number, () => void>()

/** the stable surface (game/modes/api.ts) */
const modesApi: ModesApi = {
  current: () => currentMode(),
  offered: () => modesOffered(),
  set: (id, at) => {
    if (!site || !me || (at && !isPlace(at))) return false
    const from = at ? { at: { x: at.x, y: Math.max(site.groundAt(at.x, -at.y) ?? 0, site.interiors.floorAt(at.x, at.y) ?? -Infinity) + 0.5, z: -at.y }, yaw: Math.PI / 2 - ((at.yaw_deg ?? 0) * Math.PI) / 180, vel: { x: 0, y: 0, z: 0 } } : undefined
    setMode(id, from, false)
    if (id && isCar(id) && at) drive.car?.place(at.x, -at.y, (-(at.yaw_deg ?? 0) * Math.PI) / 180)
    return currentMode() === (id && modeNow(id))
  },
  offer: (ids) => { programModes = ids },
  lock: (on) => policy.allow('transport', !on),
  keys: (on) => { modeKeys = on; if (on) policy.show('game.transport'); else policy.hide('game.transport') },
  enter: () => { rideAt = 0; tickRide(); if (!ride) return false; const r = ride; ride = null; r.board(); return true },
  exit: () => getOut(),
  place: placeVehicle,
  remove: (n) => { placed.get(n)?.(); placed.delete(n) },
  on: (kind, fn) => modeEvents.on(kind, fn),
}

/** the centreline and the photo ring are for looking at a map: on the ground they read as paint */
function showOverlays(): void {
  if (!site) return
  const free = currentMode() === null
  site.layers.spine.visible = free && ui.layers().spine
  site.layers.markers.visible = free && ui.layers().markers
}
function setDrive(on: boolean) {
  if (on) { me?.leave(); lastMode = carId }
  carRidden?.leave()
  carRidden = null
  // an empty car comes to rest and is then a parked one: it must not roll off, nor drop through
  // the world when the ground under it is put away
  if (drive.car instanceof RapierCar) drive.car.park(false)
  if (!on) carMove?.({ phase: carRolled, steer: 0, effort: 0, rider: false }, 0)
  coasting = on ? 0 : 6
  // left while it still waits for its ground: it stays nailed down
  if (!on && firm.held && drive.car instanceof RapierCar) { drive.car.park(true); coasting = 0 }
  drive.on = on
  // the chase camera may have rolled with the car; everything else expects the horizon
  chaseUp.set(0, 1, 0)
  camera.up.set(0, 1, 0)
  if (on) {
    // Entering drive mode is always a click or a keypress, which is the gesture the browser wants
    // before it will let an AudioContext make a sound. Starting anywhere else gets a context that
    // is created already suspended and never recovers.
    if (!playerEngine) {
      playerEngine = spawnPlayerEngine(actors.world)
      engineSound.setVoiced(playerEngine)
    }
    void engineSound.start()
    sfx.unlock()
    // decode what this car is about to need, before the first shot rather than 30 ms after it
    sfx.warm(['gun.fire', 'gun.hit', 'gun.hit.ground', 'missile.launch', 'explosion', 'explosion.far', 'crash.light', 'crash.medium', 'crash.heavy', 'crash.glass', 'tire.squeal.loop'], [playerVehicle?.sounds])
  }
  orbit.enabled = !on
  ui.setMode(on ? modeRow(carId).name : null, on)
  if (fly) fly.enabled = !on
  if (on && site) {
    if (!drive.car) {
      const surface = { heightAt: site.groundAt, edgeDistance: site.edgeDistance, treesNear: site.treesNear }
      /*
       * WHICH MODEL IS DRIVING.
       *
       * `PHYS_CAR` picks, and it only has a choice when there is a physics world at all (`?phys=1`).
       * Both models stay: the Stunts profile is a port of the kinematic one and the only real test
       * of the port is driving them back to back. Everything downstream talks to `DrivableCar` and
       * cannot tell which it has.
       */
      // `?car=rapier` beats the knob, for the same reason `?phys=1` does: this is read once, when
      // drive mode is first entered, and `tune.set` persists nothing across a reload.
      const carParam = url.param('car')
      /*
       * AND A WORLD WITH STUNTS DRIVES THE PHYSICS CAR, for the same reason it starts the physics
       * at all: the kinematic car samples the terrain height under itself, so it drives THROUGH a
       * loop rather than round it. Nobody who has just placed a loop wants to be told to set a
       * knob, and `?car=` still wins.
       */
      // …and so does a level with traffic in it: the kinematic car cannot touch a traffic car, and a
      // jam you drive through as if it were fog is not the game anybody authored
      const wantRapier = carParam
        ? /^(rapier|physics|1)$/i.test(carParam)
        : T.PHYS_CAR > 0 || (stuntWorld?.count ?? 0) > 0 || (traffic?.count ?? 0) > 0
      if (physics && wantRapier) {
        // Spawned at the photo station, which is where `place` below puts it anyway — a car that
        // exists half a kilometre away for one frame is a heightfield tile built somewhere nobody
        // is ever going to drive.
        const at = startPose()
        /*
         * The level's choice of game, the asset's own engine — see `spawnCar`.
         *
         * AND A STUNT WORLD GETS THE STUNT CAR when nothing else has said. Rich, 2026-09-29:
         * *"that car needs a lot more power… can't get it fast enough to do a loop de loop"*. The
         * `street` profile is 7.5 m/s² per kilo and 58 m/s; `stunts` is 11 and 82, and a loop is
         * held by speed. A level that names a profile, or a knob somebody has moved off its
         * default, still wins — an explicit choice always beats an inference.
         */
        const stuntish = (stuntWorld?.count ?? 0) > 0 && T.physProfileId() === 'street'
        const wantProfile = level?.player?.profile ?? (stuntish ? 'stunts' : undefined)
        /*
         * WHICH HANDLING THE WORLD'S CAR STARTS ON — `PHYS_CAR_SOURCE`.
         *
         * A level that names a vehicle always drives that document. With none named, the world
         * chooses: the physics preset (`PHYS_PROFILE`, the default), or the authored car — which for
         * the base game is the hero-car template, the one place `HERO_HANDLING` lives. `spawnCar`
         * lays the document over the preset base, so the world still picks the game and the car
         * keeps its own engine, grip and aero. Either way the F6 `PHYS_CAR_*` sliders override on top.
         */
        const playerDoc = playerVehicle ?? (T.PHYS_CAR_SOURCE > 0 ? defaultVehicle('hero-car') : undefined)
        // remembered so a live `PHYS_CAR_SOURCE` change rebuilds the same base: see `playerSourceProfile`
        playerSpawnBase = wantProfile
        drive.car = new RapierCar(
          physics.spawnCar({ x: at.x, z: at.z, yaw: at.yaw }, wantProfile, playerDoc),
          surface,
          playerModel?.object,
        )
        devNote(`driving: rapier, ${wantProfile ?? T.physProfileId()}${playerDoc ? `, ${level?.player?.vehicle ?? 'hero-car'}` : ''}`)
        watchPlayerImpacts()
      } else {
        const car = new Car(surface)
        // the level's car on the kinematic model too — it was only ever hung on the physics one,
        // so a level opened without physics drove the default red wedge (Rich, 2026-09-30)
        if (playerModel) car.setBodyMesh(playerModel.object)
        drive.car = car
      }
      /*
       * THE CAR TAB FOLLOWS THE CAR. The physics pane seeds itself from the profile this actor
       * actually spawned with (level's profile, then the document's own engine), and the tab is
       * invalidated so the next open rebuilds with the right pane rather than whichever model was
       * current the first time somebody opened it.
       */
      T.setCarModel(drive.car instanceof RapierCar ? 'physics' : 'arcade')
      if (drive.car instanceof RapierCar) {
        T.adoptPhysCar(drive.car.profile)
        lastCarSource = T.PHYS_CAR_SOURCE
      }
      tuneUI.invalidateTab('car')
      applyPhysicsCarTune()
      scene.add(drive.car.mesh)
      void armCar(drive.car)
      ensureMissiles() // the flash-light pool joins the scene now, not on the first shot
      // at the level's start, the world's home, or the right-hand lane at the photo (startPose)
      const p = startPose()
      drive.car.place(p.x, p.z, p.yaw)
    }
    drive.yaw = 0
    drive.pitch = 0
    drive.car.setCockpit(drive.cockpit)
  }
  // leaving the seat: the body shell comes back, or the car is a dashboard floating in a field
  if (!on) drive.car?.setCockpit(false)
  applyLights()
  showOverlays()
}

/** P was pressed from the seat or the saddle: the next P goes back there rather than to the photo again */
let photoFromBody = false

function toPhoto() {
  if (!site) return
  freeCamera()
  const p = site.spineAt(site.manifest.spine.photo_s)
  const back = p.dir.clone().multiplyScalar(-140)
  camera.position.copy(p.pos).add(back).add(new THREE.Vector3(0, 60, 0))
  orbit.target.copy(p.pos).add(p.dir.clone().multiplyScalar(80))
  orbit.update()
}

function toTop() {
  if (!site) return
  freeCamera()
  const mid = site.spineAt(site.manifest.spine.length_m / 2)
  camera.position.copy(mid.pos).add(new THREE.Vector3(0, 4500, 1))
  orbit.target.copy(mid.pos)
  orbit.update()
}

function goToStructure(st: Structure) {
  if (!site) return
  freeCamera()
  const p = site.spineAt(st.s_start - 60)
  camera.position.copy(p.pos).add(new THREE.Vector3(0, 12, 0)).add(p.dir.clone().multiplyScalar(-20))
  orbit.target.copy(site.spineAt((st.s_start + st.s_end) / 2).pos).add(new THREE.Vector3(0, st.kind === 'bridge' ? 0 : (st.clearance_m ?? 6), 0))
  orbit.update()
  toast(describe(st), 'info', 6000)
}

// phone: bottom-sheet panel and on-screen drive buttons. LITE is also how the scene builder
// knows to hand a phone GPU a quarter of the vertices and a 4k texture instead of a 22 MP one.
export const LITE = matchMedia('(pointer: coarse)').matches || innerWidth < 900 || url.hasParam('lite')
document.getElementById('menubtn')?.addEventListener('click', (e) => { (e.currentTarget as HTMLElement).blur(); if (!menu.open) pause() })
document.addEventListener('fullscreenchange', () => applyUiMode())

/** phone tilt, degrees, and the zero a tap of TILT sets */
let tiltGamma = 0
let tiltZero = 0
const radHold = { gun: false }
addEventListener('deviceorientation', (e) => {
  if (e.gamma == null) return
  tiltGamma = e.gamma
})
for (const b of document.querySelectorAll<HTMLButtonElement>('#radpad button')) {
  const act = b.dataset.act
  if (act === 'missile') {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!drive.on) setDrive(true); fireMissile() })
    continue
  }
  if (act === 'tilt') {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      const ask = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission
      void (ask ? ask().catch(() => 'denied') : Promise.resolve('granted')).then(() => { tiltZero = tiltGamma })
    })
    continue
  }
  const set = (on: boolean) => {
    if (act === 'gas') { if (on && !currentMode()) setDrive(true); drive.input.throttle = on ? 1 : 0 }
    else if (act === 'brake') drive.input.brake = on ? 1 : 0
    else if (act === 'gun') radHold.gun = on
  }
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); set(true) })
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => set(false))
}

for (const b of document.querySelectorAll<HTMLButtonElement>('#drivepad button')) {
  // + and − are hold-to-throttle / hold-to-brake while driving
  if (b.dataset.act === 'faster' || b.dataset.act === 'slower') {
    const key = b.dataset.act === 'faster' ? 'throttle' : 'brake'
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!currentMode()) setDrive(true); drive.input[key] = 1 })
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { drive.input[key] = 0 })
  }
  b.onclick = () => {
    switch (b.dataset.act) {
      case 'drive': hotkey('drive'); break
      case 'faster': if (!currentMode()) setDrive(true); break
      case 'slower': break
      case 'photo': toPhoto(); break
    }
  }
}
// one finger drag looks around in drive mode; OrbitControls already handles touch when orbiting
canvas.addEventListener('touchstart', (e) => { if (drive.on && e.touches.length === 1) { dragging = true; lastX = e.touches[0].clientX; lastY = e.touches[0].clientY } }, { passive: true })
canvas.addEventListener('touchmove', (e) => {
  if (!drive.on || !dragging || e.touches.length !== 1) return
  drive.yaw -= (e.touches[0].clientX - lastX) * 0.005
  drive.pitch = Math.max(-0.8, Math.min(0.8, drive.pitch - (e.touches[0].clientY - lastY) * 0.004))
  lastX = e.touches[0].clientX; lastY = e.touches[0].clientY
}, { passive: true })
canvas.addEventListener('touchend', () => { dragging = false }, { passive: true })

// hold-to-move pad (phone). Velocity in the camera's horizontal frame; distance-scaled so it is
// a stroll at street level and a glide from the air.
const move = { fwd: 0, side: 0, up: 0 }
/** the gamepad's share of the same motion (gameinput.ts `fly`), added to the pad's */
const padMove = { fwd: 0, side: 0, up: 0 }
for (const b of document.querySelectorAll<HTMLButtonElement>('#movepad button')) {
  const set = (on: boolean) => {
    const v = on ? 1 : 0
    switch (b.dataset.move) {
      case 'fwd': move.fwd = v; drive.input.throttle = currentMode() ? v : 0; break
      case 'back': move.fwd = -v; drive.input.brake = currentMode() ? v : 0; break
      case 'left': move.side = -v; drive.steerKey = on ? -1 : 0; break
      case 'right': move.side = v; drive.steerKey = on ? 1 : 0; break
      case 'up': move.up = v; break
      case 'down': move.up = -v; break
    }
  }
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); set(true) })
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => set(false))
}
function applyMove(dt: number) {
  const mf = move.fwd + padMove.fwd, ms = move.side + padMove.side, mu = move.up + padMove.up
  if (currentMode() || (!mf && !ms && !mu)) return
  const dist = camera.position.distanceTo(orbit.target)
  const speed = Math.max(4, dist * 0.6) * dt
  const fwd = new THREE.Vector3()
  camera.getWorldDirection(fwd)
  fwd.y = 0
  fwd.normalize()
  const side = fwd.clone().cross(up)
  const d = fwd.multiplyScalar(mf * speed).add(side.multiplyScalar(ms * speed)).add(new THREE.Vector3(0, mu * speed, 0))
  camera.position.add(d)
  orbit.target.add(d)
}

// season: sky, fog, ground tint here; leaves and grass in the scene
let season: Season = (url.param('season') as Season) || 'summer'
if (!SEASONS.includes(season)) season = 'summer'
// style: realistic is the bake as measured; ?style=fantasy is the first palette that is not Crofton
const styleParam = url.param('style')
let style: Style = isStyle(styleParam) ? styleParam : 'realistic'
/** terrain exaggeration for the next load; 1 is the world as measured (see relief.ts) */
let reliefWanted = 1
/**
 * Sky, fog and LIGHT for the season, then the weather pulled over the top of it. Both in one place
 * because weather is a modifier on a season and not a state of its own: snow under a winter sun is
 * a different scene from snow under a summer one.
 */
/** where the sun is for this site, right now on the world's clock */
function sunNow(): { el: number; az: number; dir: THREE.Vector3; moon: THREE.Vector3; phase: number; jd: number; lat: number; lon: number } {
  const a = site?.manifest.frame?.anchor
  const lat = a?.lat ?? 39, lon = a?.lon ?? -76.7
  const s = sunPosition(worldClock.ms, lat, lon)
  const v = sunVector(s.elevation, s.azimuth, T.SUN_ARC)
  /*
   * THE MOON IS A REAL MOON NOW.
   *
   * It used to run the sun's arc fifty minutes later each day with a sawtooth phase, and the note
   * beside it said "a real one is Meeus chapter 47 if it ever matters". It matters: Rich asked for
   * the moon and the stars to move as they really do, and a moon that follows the sun's arc is in
   * the wrong part of the sky for most of the month — it never rides high in winter or skims the
   * horizon in summer, which is the thing you notice.
   *
   * So it comes from the same celestial machinery as the stars: an abridged lunar theory for its
   * right ascension and declination, and the observer's own equatorial-to-horizon rotation. The
   * phase is the angle between the Sun and the Moon as seen from here, not a 29.53-day counter —
   * so it cannot drift, and a gibbous moon is lit on the side the Sun is actually on.
   */
  const jd = julianDate(worldClock.ms)
  const mp = moonPosition(jd)
  const mv = radecToVec(mp.ra, mp.dec).applyMatrix4(celestialToWorld(lat, lon, jd))
  return {
    el: s.elevation,
    az: s.azimuth,
    dir: new THREE.Vector3(v.x, v.y, v.z),
    moon: mv,
    phase: mp.phase,
    jd,
    lat,
    lon,
  }
}

/**
 * THE SKY IS THE LIGHT. A hemisphere light is two colours and a constant, which is why a night
 * road still read as pitch black however far the ambient was turned up: nothing in the scene knew
 * what the sky above it actually looked like (Rich, 2026-09-26 — "we need ambient light, probably
 * sampled from what is going on in the sky").
 *
 * So the dome is rendered into a small environment map and handed to the scene: every physical
 * material then picks up the real sky — blue overhead at noon, orange along one side at sunset,
 * deep blue with a moon at night. It is the same shader the dome draws, so the light and the sky
 * can never disagree, and it costs one 128 px cube render each time the light changes materially.
 */
/**
 * WHAT THE CANOPY TAKES OUT OF THE SKY.
 *
 * Ambient light IS sky light, so standing under a closed canopy there is simply less of it — and
 * how much less depends on the season and on what the trees are (Rich, 2026-09-26: "heavy canopy
 * in summer would be much darker than a field in winter … would need to take into account if the
 * trees are evergreens or deciduous"). Every piece of that is already measured and in the viewer:
 *
 *   how much canopy   the bake's CHM, sampled around the eye (2 m from the tiles where resident)
 *   leaf or no leaf   the season palette's own per-leaf-kind DENSITY — winter oak is 0.08, ash 0
 *   which trees       the species palette this site built, each archetype flagged evergreen
 *
 * So the transmittance under a wood is 1 − cover · foliage · CANOPY_SHADE, where `foliage` is the
 * site's own mix of evergreen (always 1) and deciduous (the season's density). A pine wood in
 * February is as dark as it is in July; an oak wood is not. It is smoothed over a few tenths of a
 * second because driving out of a wood should be a change in the light, not a step.
 */
let baseAmbient = 1
let baseEnv = 1
let canopyShade = 1
function foliageFraction(): number {
  return site?.foliage() ?? 1
}
/** 0 = pitch under the trees, 1 = open sky, sampled in a small kernel around the eye */
function canopyTransmittance(eye: THREE.Vector3): number {
  if (!site || !(T.CANOPY_SHADE > 0)) return 1
  // WHAT YOU ARE SAMPLING IS THE SKY YOU CAN SEE, NOT THE TREE YOU ARE UNDER. So the kernel is
  // the hemisphere's worth of ground around the eye — two rings out to 10 m — rather than a few
  // metres: a 2 m CHM has real gaps between crowns, and standing in one of them under a wood does
  // not put you in a field, because the crowns either side still close over you.
  let cover = 0, n = 0
  for (const r of [0, 5, 10]) {
    const steps = r === 0 ? 1 : 6
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2
      const h = site.canopyAt(eye.x + Math.cos(a) * r, -(eye.z + Math.sin(a) * r))
      cover += h > 2 ? Math.min(1, (h - 2) / 6) : 0   // an 8 m crown is already a closed roof
      n++
    }
  }
  return 1 - (cover / n) * foliageFraction() * T.CANOPY_SHADE
}
function applyCanopyShade() {
  const g = Math.max(0.05, T.AMBIENT_GAIN)
  // (lightning is over before the sky is worked out again: it goes straight on the lamp)
  ambient.intensity = (baseAmbient + lightning.light) * canopyShade * g
  scene.environmentIntensity = baseEnv * canopyShade * g
}

const pmrem = new THREE.PMREMGenerator(renderer)
const skyScene = new THREE.Scene()
let envRT: THREE.WebGLRenderTarget | null = null
/**
 * The environment map: the sky, prefiltered, as the thing that lights everything.
 *
 * This is the EXPENSIVE half of applySky -- a PMREM render and a fresh render target every call,
 * everything else in there being scalar colour work. So it is timed, and `frame()` uses the
 * measurement to decide how often it can afford to run (see `envCostMs`). Do not call it in a
 * loop without that guard: at TIME_RATE 3600 the sky wants rebuilding every frame, and that is
 * how the tab used to stop answering.
 */
let envCostMs = 0
function skyEnvironment() {
  const t0 = performance.now()
  // the dome lives in the main scene; borrow it for the capture and put it straight back
  const parent = skyDome.mesh.parent
  skyScene.add(skyDome.mesh)
  skyDome.capture(true, clouds.around)
  const next = pmrem.fromScene(skyScene, 0, 0.1, 100)
  skyDome.capture(false)
  if (parent) parent.add(skyDome.mesh)
  envRT?.dispose()
  envRT = next
  scene.environment = next.texture
  ageCarProbe() // the cube the cars and the puddles read has a sky in it as well
  // a rolling measure, so one hitch does not shut the sky down for a second
  envCostMs = envCostMs === 0 ? performance.now() - t0 : envCostMs * 0.7 + (performance.now() - t0) * 0.3
}

/** set when the light has moved but the environment map has not been rebuilt for it yet */
let envDue = false
let skyHasClouds = false
/** the glow of the lamps round about, 0 to 1, now; and the one the sky was last worked out with */
const townGlow = () => Math.min(1, lightGrid.stats.lamps / 260)
let skyTown = 0
/**
 * `env` false does everything but the environment map, leaving it owed: the sun, the sky colour,
 * the dome and every light move on the frame the clock moves them, and only the prefiltered
 * irradiance lags — which is the one term that can lag without anyone seeing it.
 */
/** The knobs onto the cascades, and the light's map onto the shaders that read it themselves. */
let lastArmed = 0
function followShadow() {
  sun.castShadow = T.SHADOW > 0.02
  cascades.dir.copy(lastSunDir)
  cascades.settings.count = Math.max(1, Math.min(4, T.SHADOW_CASCADES))
  cascades.settings.tile = Math.max(512, Math.min(renderer.capabilities.maxTextureSize / 2, T.SHADOW_TILE))
  cascades.settings.strength = Math.min(1, Math.max(0, T.SHADOW))
  setSceneShadow(sun)
  if (!sun.castShadow) {
    sun.position.copy(sun.target.position).addScaledVector(lastSunDir, 1000)
    return
  }
  // the world streams in for minutes after the first walk, and what arrives has to cast as well
  const now = performance.now()
  if (site && now - lastArmed > 700) {
    lastArmed = now
    armShadows(site.group)
  }
}

const SHADOW_CAST = new Set(['buildings', 'near-trees', 'car', 'traffic', 'furniture', 'props', 'street', 'streetkit', 'signals', 'poles', 'signs', 'power', 'barriers', 'bridges', 'fences', 'landmarks', 'structures', 'placements', 'rocks'])


/**
 * Mark the meshes that should cast or catch the sun. A card, a blade and a field do neither.
 *
 * Everything else CATCHES it. That used to be a list of names, and whatever was built after the list
 * (sidewalks, car parks, crosswalks, signs) stood in full sun under a tree and beside a tower.
 */
function armShadows(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    // the plants know which of their draws are for the sun: a draw of nothing still costs its setup, a cascade
    if (mesh.userData.casts !== undefined) { mesh.castShadow = mesh.userData.casts as boolean; return }
    let cast = false
    for (let p: THREE.Object3D | null = o; p; p = p.parent) {
      if (p.name === 'impostors' || p.name === 'grass' || p.name === 'crops') return
      if (p.name === 'tree-shadows') { cast = true; break }
      if (SHADOW_CAST.has(p.name) || p.name === 'parked-cars' || p.name.startsWith('car')) cast = true
    }
    // a car across the car park is too small to owe a shadow
    if (mesh.name.startsWith('parked-car:speck')) cast = false
    mesh.castShadow = cast
    mesh.receiveShadow = true
    // a regrown tree and the shadow cards bring their own depth material. Overwriting it with the
    // shared one is what made a tree-detail change stop casting.
    if (cast && !mesh.customDepthMaterial) mesh.customDepthMaterial = linearShadowDepth
  })
}

/**
 * Shift a colour in HSV. Hue is degrees, saturation and value are multiples of the colour as
 * passed in, so 0 / 1 / 1 gives it back and value 0 is black.
 */
function shiftHsv(out: THREE.Color, hueDeg: number, sat: number, val: number): THREE.Color {
  if (hueDeg === 0 && sat === 1 && val === 1) return out
  const hsl = { h: 0, s: 0, l: 0 }
  out.getHSL(hsl)
  const l = hsl.l
  const v = l + hsl.s * Math.min(l, 1 - l)
  const sv = v <= 0 ? 0 : 2 * (1 - l / v)
  const v2 = THREE.MathUtils.clamp(v * val, 0, 1)
  const s2 = THREE.MathUtils.clamp(sv * sat, 0, 1)
  const l2 = v2 * (1 - s2 / 2)
  const sHsl = l2 <= 0 || l2 >= 1 ? 0 : (v2 - l2) / Math.min(l2, 1 - l2)
  out.setHSL((hsl.h + hueDeg / 360 + 1) % 1, THREE.MathUtils.clamp(sHsl, 0, 1), l2)
  return out
}

/** The night blue (0x05080f), shifted by the night-sky knobs. */
function nightSkyColor(out: THREE.Color): THREE.Color {
  out.setHex(0x05080f)
  return shiftHsv(out, T.SKY_NIGHT_HUE, T.SKY_NIGHT_SAT, T.SKY_NIGHT_VAL)
}

/**
 * Which cumulus deck is up. The three weights meet at the horizon, so sunrise and sunset share
 * one setting and noon and midnight do not borrow it.
 */
function skyClouds(el: number): number {
  const up = THREE.MathUtils.smoothstep(el, -2, 10)
  const down = 1 - THREE.MathUtils.smoothstep(el, -8, 2)
  const twi = Math.max(0, 1 - up - down)
  const sum = up + down + twi || 1
  return (up * T.SKY_CLOUDS_DAY + twi * T.SKY_CLOUDS_TWILIGHT + down * T.SKY_CLOUDS_NIGHT) / sum
}

/** Noise-space travel for one cloud layer. Heading is clockwise from north; speed 1 is `base`. */
function cloudWind(headingDeg: number, speed: number, base: number, out: THREE.Vector2): THREE.Vector2 {
  const rad = headingDeg * Math.PI / 180
  return out.set(Math.sin(rad), -Math.cos(rad)).multiplyScalar(base * speed)
}

const cirrusWind = new THREE.Vector2()
const cumulusWind = new THREE.Vector2()

/** the air for this sun, kept until the sun or the haze has moved enough to see */
let air: { model: SkyModel; el: number; mie: number } | null = null
function airNow(el: number, mie: number): SkyModel {
  if (!air || Math.abs(air.el - el) > (el < 12 ? 0.08 : 0.25) || Math.abs(air.mie - mie) > 0.04) air = { model: computeSky(el, mie), el, mie }
  return air.model
}
/** the same sky from where the eye is, once that is a way up (visuals/altitude.ts) */
const skyAloft = new SkyByHeight()
/** the eye's height above the ground at the map's middle, km, and the one the sky on screen was made for */
const eyeKm = () => Math.max(0, camera.position.y - (site?.groundAt(0, 0) ?? 0)) / 1000
let skyKm = 0
/** how much of the light on level ground goes back up: grass, asphalt and roofs, on average */
const BOUNCE = [0.13, 0.125, 0.085]

/**
 * THE DAYLIGHT, in the renderer's units, from the computed air (visuals/atmosphere.ts).
 *
 * The exposure is folded into the light here rather than put on the camera: the scene is full of
 * things with their own brightness (windows, lamps, signals, the HUD's map) that were set against
 * a day whose sunlit white is about 1. So the total on level ground is scaled to that, less a
 * share as the sun drops (an eye adapts, but not all the way), and the RATIO between sun and sky,
 * which is what gives a scene its shape, is left exactly as the air makes it.
 */
/** 0…1, how much of an evening (or an early morning) it is: the sun low and still up */
const lowSun = (el: number): number => (1 - THREE.MathUtils.smoothstep(el, 8, 26)) * THREE.MathUtils.smoothstep(el, -3, 2)
function daylight(el: number, overcast: number, tint: THREE.Color) {
  // (`sunE` is what reaches the ground on the whole; `sunTop` what there is above the cloud)
  const mie = 3.6 + 1.6 * overcast, m = airNow(el, mie)
  // the light is the ground's, whoever looks at it; what the dome shows is the sky from here
  const seen = skyAloft.at(skyKm, m, el, mie)
  const sinEl = Math.max(0, Math.sin((el * Math.PI) / 180))
  const total = [0, 1, 2].map((c) => m.sun[c] * sinEl + m.sky[c])
  // A wall that faces a low sun gets ten times what the ground does, and it was set white-hot by an exposure
  // that only looked at the ground: a camera sees both
  const wall = 0.15 * THREE.MathUtils.smoothstep(el, 0, 6) * (1 - THREE.MathUtils.smoothstep(el, 14, 34)) * (1 - overcast)
  const lum = Math.max(1e-5, luminance(total) + wall * luminance(m.sun))
  // the camera's white balance: most of the way to neutral at midday, none at sunset
  const wbAmt = 0.6 * THREE.MathUtils.smoothstep(el, 3, 28)
  const level = Math.min(1.08, Math.pow(lum / 0.5, 0.34)) * (1 - 0.3 * overcast)
  const k = (level * Math.PI) / lum
  const grey0 = Math.max(1e-5, luminance(total))
  const gain = total.map((t) => k * Math.pow(grey0 / Math.max(1e-5, t), wbAmt))
  const grey = (level * 0.8) as number
  const tl = Math.max(0.05, luminance([tint.r, tint.g, tint.b]))
  // light through cloud is nearly white: a third of the tint, or everything far off in a storm goes blue
  const cloudy = [tint.r, tint.g, tint.b].map((c) => (0.35 * (c / tl) + 0.65) * grey)
  /** a shut sky is brightest overhead, where the cloud is looked through the short way */
  const dim = (up: number) => 1 - 0.2 * Math.exp(-up / 9)
  const mix = (a: number, b: number, t: number) => a + (b - a) * t
  // where the clouds are drawn over it, the sky in their gaps is still blue; only a shut one is grey
  // (and the rim of the sky shuts first: `shutOff`)
  const veil = (up: number) => (clouds.on ? shutOff(overcast, up) : overcast)
  const veiled = veil(90), rim = veil(0)
  const table = new Float32Array(seen.table.length)
  let shut = 0, dark = 1
  for (let i = 0; i < table.length; i += 3) {
    if (i % (SKY_W * 3) === 0) { const up = (i / (SKY_W * 3) / (SKY_H - 1)) ** 2 * 90; shut = veil(up); dark = dim(up) }
    let r = mix(seen.table[i] * gain[0], cloudy[0] * dark, shut)
    let g = mix(seen.table[i + 1] * gain[1], cloudy[1] * dark, shut)
    let b = mix(seen.table[i + 2] * gain[2], cloudy[2] * dark, shut)
    if (T.SKY_DAY_SAT !== 1 || T.SKY_DAY_VAL !== 1) {
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      r = Math.max(0, l + (r - l) * T.SKY_DAY_SAT) * T.SKY_DAY_VAL
      g = Math.max(0, l + (g - l) * T.SKY_DAY_SAT) * T.SKY_DAY_VAL
      b = Math.max(0, l + (b - l) * T.SKY_DAY_SAT) * T.SKY_DAY_VAL
    }
    table[i] = r; table[i + 1] = g; table[i + 2] = b
  }
  const rgb = (v: ArrayLike<number>, over: number, grey = veiled) => new THREE.Color(mix(v[0] * gain[0], cloudy[0] * over, grey), mix(v[1] * gain[1], cloudy[1] * over, grey), mix(v[2] * gain[2], cloudy[2] * over, grey))
  const through = 1 - 0.94 * overcast
  /** the sun's irradiance, square on */
  const sunE = new THREE.Color(m.sun[0] * gain[0] * through, m.sun[1] * gain[1] * through, m.sun[2] * gain[2] * through)
  const sunTop = new THREE.Color(m.sun[0] * gain[0], m.sun[1] * gain[1], m.sun[2] * gain[2])
  const skyE = rgb(m.sky, Math.PI, overcast)
  // the light in the shade is not clear-sky blue alone: a third of the sky is lit cloud, and what
  // the sunlit ground and walls throw back is warm
  // (less of it when the sun is low: the walls it reaches are few, and the shade is the sky's)
  const low = lowSun(el)
  skyE.lerp(new THREE.Color(1, 1, 1).multiplyScalar(luminance([skyE.r, skyE.g, skyE.b])), (0.68 - 0.3 * low) * (1 - overcast)).multiplyScalar(1.35 - 0.2 * low * (1 - overcast))
  const ground = new THREE.Color(
    (BOUNCE[0] * (sunE.r * sinEl + skyE.r)) / Math.PI,
    (BOUNCE[1] * (sunE.g * sinEl + skyE.g)) / Math.PI,
    (BOUNCE[2] * (sunE.b * sinEl + skyE.b)) / Math.PI,
  )
  // What the sky gives a cloud. With the sun low the rim of the sky is red and very bright, and there is little of
  // it: a cloud sees the whole of the sky, which is blue then, and its shaded side is blue-grey, not brown
  const dome = rgb(m.zenith, 1).lerp(rgb(m.horizonAway, 1), 0.45), whole = rgb(m.sky, Math.PI)
  dome.lerp(whole.multiplyScalar(luminance([dome.r, dome.g, dome.b]) / Math.max(1e-5, luminance([whole.r, whole.g, whole.b]))), low)
  return { table, sunE, sunTop, skyE, dome, ground, zenith: rgb(seen.zenith, 1), horizonSun: rgb(seen.horizonSun, dim(0), rim), horizonAway: rgb(seen.horizonAway, dim(0), rim) }
}

/** do the clouds shade the ground themselves? Without a sun shadow the lamp is dimmed for all of it, as before */
const cloudShadows = () => clouds.on && T.SHADOW > 0.02

/** how much of the grey is below the camera, 0…1: an aircraft climbs out of it into the blue */
let skyOpen = 0
function openAbove(): number {
  const h = camera.position.y - clouds.ground
  if (h < 150 || weather.grey < 0.02) return 0
  const at = [weather.air, weather.cells, camera.position.x, camera.position.z] as const
  return Math.max(0, 1 - overcast(...at, h) / Math.max(1e-3, overcast(...at)))
}
function applySky(s: Season, env = true) {
  followDate()
  const look = styled(LOOK[s], style)
  const def = STYLE[style]
  weather.choose(weatherNow())
  site?.setWeather(fallingOf(weather.air), lookOf(weather.air, weather.grey))
  weatherShown.grey = weather.grey
  weatherShown.visibility = weather.air.visibility
  const under = site?.weatherLook() ?? WEATHER.clear
  skyOpen = openAbove()
  skyKm = eyeKm()
  // over the cloud it is a clear day
  const w = skyOpen > 0 ? { ...under, skyMix: under.skyMix * (1 - skyOpen), fogScale: THREE.MathUtils.lerp(under.fogScale, Math.min(1, under.fogScale), skyOpen) } : under
  const sunAt = sunNow()
  // day 1 → night 0, across civil twilight: the light changes fastest right at the horizon, which
  // is why the band is −6° to +4° and not something symmetric and tidy
  const day = THREE.MathUtils.smoothstep(sunAt.el, -6, 4)
  const night = 1 - day
  // the golden hour is a fact about elevation, not a time: low sun, long air, red light
  // SUNSET_BOLD is a postcard knob: 1 is what the air really does, higher widens the band the low
  // sun paints in and deepens it
  const golden = Math.max(0, 1 - Math.abs(sunAt.el - 4) / (10 * Math.max(0.3, T.SUNSET_BOLD))) * day * Math.min(1.6, T.SUNSET_BOLD)
  // the season's daylight palette, then dusk pulled over it and night under that
  // These mixes happen in the renderer's LINEAR working space (three converts on setHex), so a
  // mix of 0.92 toward a dark blue still reads as a mid slate once it is written back out to
  // sRGB. The numbers are chosen against what the screen shows, not against the arithmetic.
  /** a style that paints its own sky keeps the palettes below; the realistic day is computed */
  const painted = !!def.sky
  // it keeps its painted clouds too
  clouds.on = T.CLOUDS >= 0.5 && !painted
  const air = daylight(sunAt.el, w.skyMix, w.skyTint)
  const dayMix = painted ? 0 : day
  const NIGHT_SKY = nightSkyColor(new THREE.Color())
  const DUSK = shiftHsv(new THREE.Color(0xe8a765), T.SKY_SUNSET_HUE, T.SKY_SUNSET_SAT, T.SKY_SUNSET_VAL)
  const SUNSET = shiftHsv(new THREE.Color(0xff6b2a), T.SKY_SUNSET_HUE, T.SKY_SUNSET_SAT, T.SKY_SUNSET_VAL)
  const SUNSET_LAMP = shiftHsv(new THREE.Color(0xff8a3d), T.SKY_SUNSET_HUE, T.SKY_SUNSET_SAT, T.SKY_SUNSET_VAL)
  const dayBase = shiftHsv(look.sky.clone(), T.SKY_DAY_HUE, T.SKY_DAY_SAT, T.SKY_DAY_VAL)
  const sky = dayBase.lerp(w.skyTint, w.skyMix).lerp(DUSK, Math.min(0.9, golden * 0.45 * T.SUNSET_BOLD)).lerp(NIGHT_SKY, night * 0.985)
  ;(scene.background as THREE.Color).copy(sky)
  ;(scene.fog as THREE.FogExp2).color.copy(sky)
  // per metre, through Beer's law (aerialfog.ts): 0.06 of a kilometre's light on a clear autumn day
  ;(scene.fog as THREE.FogExp2).density = look.fog * w.fogScale * 2.2
  // the dome reads the same two inputs: the season's blue overhead, the fog colour at the horizon,
  // the weather's cover — a clear day is a third cumulus, an overcast one (skyMix ~0.9) is shut
  // the sun is a direction now, not a fixed corner of the sky; the light is 3 km out along it so
  // shadows and specular agree with the disc the dome draws
  // once it is down, the lamp is the moon: it stands where the moon does and throws its shadows
  const lampDir = sunAt.el < -4 && sunAt.moon.y > 0.05 ? sunAt.moon : sunAt.dir
  lastSunDir.copy(lampDir)
  if (lastSunDir.y < 0.02) lastSunDir.y = 0.02
  if (lastSunDir.lengthSq() > 1e-8) lastSunDir.normalize()
  // the fill stays low even at noon, and drops out once the real sun is already oblique
  {
    const horiz = Math.hypot(sunAt.dir.x, sunAt.dir.z) || 1
    const rakeEl = 22 * Math.PI / 180
    rake.position.set(
      (sunAt.dir.x / horiz) * Math.cos(rakeEl),
      Math.sin(rakeEl),
      (sunAt.dir.z / horiz) * Math.cos(rakeEl),
    ).multiplyScalar(5000)
  }
  skyNight = night
  // the windows light up with the night (visuals/windows.ts)
  setWindowNight(night)
  skyCover = Math.min(1, 0.3 + (def.sky?.cloudBias ?? 0) + 0.7 * w.skyMix)
  const zenith = shiftHsv(def.sky ? def.sky.zenith.clone() : look.sky.clone().lerp(new THREE.Color(0x4f86d2), 0.55), T.SKY_DAY_HUE, T.SKY_DAY_SAT, T.SKY_DAY_VAL).lerp(w.skyTint, w.skyMix).lerp(NIGHT_SKY, night * 0.99)
  // The wash is the air at the horizon. By day it is its own colour. At night it is too, except
  // while the sun is near the horizon: there it follows the zenith, which is already moving
  // through the sunset, and eases back to the night colour as the sun drops.
  const dayAtten = shiftHsv(new THREE.Color(0xc5daf2), T.SKY_DAY_ATTEN_HUE, T.SKY_DAY_ATTEN_SAT, T.SKY_DAY_ATTEN_VAL)
  const nightAtten = shiftHsv(new THREE.Color(0x1a2844), T.SKY_NIGHT_ATTEN_HUE, T.SKY_NIGHT_ATTEN_SAT, T.SKY_NIGHT_ATTEN_VAL)
  const track = Math.exp(-(sunAt.el * sunAt.el) / (2 * 7 * 7))
  const atten = dayAtten.lerp(nightAtten.lerp(zenith, track), night)
  const attenAmt = THREE.MathUtils.lerp(T.SKY_DAY_ATTEN, T.SKY_NIGHT_ATTEN, night)
  const attenSlope = THREE.MathUtils.lerp(T.SKY_DAY_ATTEN_SLOPE, T.SKY_NIGHT_ATTEN_SLOPE, night)
  const horizonFog = sky.clone().lerp(atten, attenAmt)
  horizonFog.lerp(air.horizonAway, dayMix)
  ;(scene.background as THREE.Color).copy(horizonFog)
  ;(scene.fog as THREE.FogExp2).color.copy(horizonFog)
  const skySunColour = look.sun.colour.clone().lerp(SUNSET, Math.min(0.95, golden * 0.8 * T.SUNSET_BOLD))
  const skyHaze = Math.min(1, 0.35 + w.skyMix * 0.6)
  // the far field fades into this same sky (visuals/aerialfog.ts)
  setAerialSky({
    zenith: zenith.clone().lerp(air.zenith, dayMix),
    horizon: sky.clone().lerp(air.horizonAway, dayMix),
    haze: skyHaze,
    atten: sky.clone().lerp(air.horizonSun, dayMix),
    attenSlope,
    attenAmt,
    sunDir: sunAt.dir,
    sunColour: painted ? skySunColour : air.sunE.clone().multiplyScalar(day / Math.PI),
    air: painted ? 0 : T.LOW_SUN_AIR * lowSun(sunAt.el) * (1 - w.skyMix),
  }, T.AERIAL_SUN_GLOW * (1 - w.skyMix))
  setGrade(painted ? 0 : T.LOW_SUN_GRADE * lowSun(sunAt.el) * (1 - w.skyMix))
  // open ground under this sun and sky is the camera's grey; an evening keeps its gold, and a night its lamps
  setBalance(air.sunE.clone().multiplyScalar(Math.max(0, sunAt.dir.y)).add(air.skyE), painted ? 0 : T.WHITE_BALANCE * day * (1 - 0.75 * lowSun(sunAt.el)))
  const inPi = 1 / Math.PI
  skyDome.set({
    table: air.table,
    dip: dipAt(skyKm),
    air: airAbove(skyKm),
    space: painted ? 0 : starsByDay(skyKm),
    tableMix: dayMix,
    cloudSun: air.sunE.clone().multiplyScalar(inPi),
    cloudSky: air.skyE.clone().multiplyScalar(inPi),
    ground: painted ? sky.clone().multiplyScalar(0.5) : air.ground.clone().multiplyScalar(day).add(NIGHT_SKY.clone().multiplyScalar(night * 0.5)),
    zenith,
    horizon: sky,
    cover: skyCover,
    haze: skyHaze,
    sunDir: sunAt.dir,
    sunColour: painted ? skySunColour : skySunColour.clone().lerp(air.sunE.clone().multiplyScalar(inPi), dayMix),
    night,
    // the dome's procedural stars are the FALLBACK: a hash has no Orion in it, so once the real
    // catalogue is loaded the dome draws none and `stars.ts` owns them
    stars: stars ? 0 : T.SKY_STARS,
    cirrus: clouds.on ? 0 : T.SKY_CIRRUS * (1 - w.skyMix * 0.6),
    cirrusAmt: T.SKY_CIRRUS_AMOUNT,
    cirrusWind: cloudWind(T.SKY_CIRRUS_HEADING, T.SKY_CIRRUS_SPEED, 0.001709, cirrusWind),
    clouds: clouds.on ? 0 : skyClouds(sunAt.el),
    cumulusAmt: T.SKY_CUMULUS_AMOUNT,
    cumulusWind: cloudWind(T.SKY_CUMULUS_HEADING, T.SKY_CUMULUS_SPEED, 0.004272, cumulusWind),
    atten,
    attenSlope,
    attenAmt,
    moonDir: sunAt.moon,
    moonPhase: sunAt.phase,
  })
  // the sun's own colour reddens as it drops, and it hands over to the moon below the horizon
  const moonUp = THREE.MathUtils.smoothstep(sunAt.moon.y, -0.05, 0.25)
  sun.color.copy(look.sun.colour).lerp(SUNSET_LAMP, Math.min(0.95, golden * 0.85 * T.SUNSET_BOLD)).lerp(new THREE.Color(0x9fb4de), night)
  // overcast: the sun goes down and the sky comes up, which is what a grey day actually is
  const moonlight = T.MOON_LIGHT * sunAt.phase * moonUp
  sun.intensity = look.sun.intensity * (1 - 0.72 * w.skyMix) * (day + night * moonlight)
  if (!painted) {
    // irradiance: three wants a colour and a strength, and the panel reads both
    const night3 = sun.color.clone().multiplyScalar(look.sun.intensity * night * moonlight)
    // where the clouds throw their own shadow (visuals/clouds.ts), the lamp is the sun above them
    const e = (cloudShadows() ? air.sunTop : air.sunE).clone().multiplyScalar(day).add(night3)
    const peak = Math.max(1e-4, e.r, e.g, e.b)
    sun.color.copy(e).multiplyScalar(1 / peak)
    sun.intensity = peak
  }
  rake.color.copy(sun.color)
  rake.intensity = sun.intensity * (cloudShadows() ? 1 - 0.94 * w.skyMix : 1) * 0.42 * THREE.MathUtils.smoothstep(sunAt.el, 18, 50) * day * T.RAKE
  // at night the light comes from the whole sky, not from a lamp: the ambient carries it, cold and
  // dim, and the ground bounce all but disappears
  // A NIGHT YOU CAN SEE. There is no such thing as a black night outdoors — there is airglow, the
  // moon, and in a neighbourhood a sky full of other people's lights. At 0.10 the road went
  // genuinely pitch black (Rich, 2026-09-26); NIGHT_AMBIENT is the floor, and the moon adds to it.
  // THE TOWN'S OWN GLOW: light thrown up by every lamp around and handed back by the haze. Downtown
  // it is brighter than a full moon and the colour of the lamps; in the woods there is none
  const town = skyTown = townGlow()
  // and never less than the sky above is seen to give: a ground four times darker than the sky over
  // it reads as a hole, not as night
  const floor = T.NIGHT_AMBIENT * (5.2 + 0.9 * town)
  ambient.color.copy(look.ambient.sky).lerp(new THREE.Color(0x3d4f76).lerp(new THREE.Color(0x7d6a58), 0.7 * town), night)
  ambient.groundColor.copy(look.ambient.ground).lerp(new THREE.Color(0x141b2b).lerp(new THREE.Color(0x4a3d30), 0.7 * town), night)
  ambient.intensity = look.ambient.intensity * (1 + 0.5 * w.skyMix) * ((painted ? day : 0) + night * (floor + 1.2 * moonlight))
  // and the image-based half: the sky itself, as an environment map. Its intensity carries the
  // night floor, so what lights the car at midnight is a dark blue sky with a moon in it rather
  // than a grey constant.
  // the shaders that light themselves — grass, tree impostors — take the same day/night level as
  // everything else, or they glow in the dark
  site?.setLight(
    Math.max(0.03, day + night * (T.NIGHT_AMBIENT * 1.8 + 1.6 * moonlight)) * Math.max(0.05, T.AMBIENT_GAIN),
    new THREE.Color(1, 1, 1).lerp(new THREE.Color(0x7f93c4), night * 0.85),
    lastSunDir,
  )
  {
    // the same light for the shaders that do their own (visuals/scenelight.ts), as radiance off white
    const gain = Math.max(0.05, T.AMBIENT_GAIN) * T.SKY_LIGHT
    const hemi = ambient.intensity * inPi
    const up = air.skyE.clone().multiplyScalar(inPi * (painted ? 0 : day) * 1.15).add(ambient.color.clone().multiplyScalar(hemi)).multiplyScalar(gain)
    const down = air.ground.clone().multiplyScalar(painted ? 0 : day).add(ambient.groundColor.clone().multiplyScalar(hemi)).multiplyScalar(gain)
    setSceneLight({ sunDir: lastSunDir, sun: sun.color.clone().multiplyScalar(sun.intensity * inPi), sky: up, side: up.clone().add(down).multiplyScalar(0.5), ground: down })
  }
  if (clouds.on) {
    const night3 = NIGHT_SKY.clone().multiplyScalar(night)
    clouds.setLight({ dir: lastSunDir, sun: sun.color.clone().multiplyScalar((sun.intensity * inPi) / (cloudShadows() ? 1 : 1 - 0.94 * w.skyMix)), sky: air.dome.clone().multiplyScalar(day).add(night3), ground: air.ground.clone().multiplyScalar(day) })
    clouds.setAir(weather.air, weather.cells, camera.position.x, camera.position.z)
    clouds.ground = site?.groundAt(0, 0) ?? 0
  }
  baseAmbient = ambient.intensity
  baseEnv = T.SKY_LIGHT * (day + night * (floor * 1.2 + 1.5 * moonlight))
  applyCanopyShade()
  if (env) skyEnvironment()
  else envDue = true
  // headlights follow the night, not the clock: they come on as the sun goes and off as it returns
  // — unless L has said otherwise, until the night changes (`lightsLevel`)
  applyLights()
  // and the retroreflectors take the same day/night level as the grass and the impostors, so the
  // paint and the signs go dark with everything else and come back only in the beam (retro.ts)
  retro.setLight(
    Math.max(0.02, day + night * (T.NIGHT_AMBIENT * 1.1 + 1.6 * moonlight)) * Math.max(0.05, T.AMBIENT_GAIN),
    new THREE.Color(1, 1, 1).lerp(new THREE.Color(0x7f93c4), night * 0.85),
  )
  // the knob is the single source of truth for road-and-car: vehicle/weathertyres.ts reads T.WEATHER_GRIP_SCALE
  tuneKey('WEATHER_GRIP_SCALE')?.set(w.grip)
}

/** the L key's say over the lamps of the vehicle it was pressed in, and nobody else's (vehicle/lightswitch.ts) */
const lightSwitch = new LightSwitch()
/** whose lamps are the player's now: the machine they are on, else their car */
const lampsOf = (): object | null => (me?.id && me.row?.lamps && me.model) || drive.car
/** how lit everybody else's are, 0…1. The player's switch has no say over them */
const streetLights = (): number => skyNight * (drive.on || (me?.held && me.row?.lamps) ? 1 : 0.6)
/** how lit the player's headlamps should be, 0…1: the night, or the L key while the night it was pressed in lasts */
function lightsLevel(): number {
  return lightSwitch.level(lampsOf(), skyNight > 0.5, streetLights())
}
function applyLights() {
  traffic?.setNight(streetLights())
  // one set of beams is lit at a time (lamprig.ts): the machine's while somebody is on it, else the car's
  const at: LampPlace | undefined = me?.id ? me.row?.lamps : undefined, on = me?.model
  if (at && on) {
    modeLamps ??= new LampRig(at)
    if (modeLamps.root.parent !== on) { on.add(modeLamps.root); modeLamps.place(at) }
    drive.car?.setLights(0)
    modeLamps.set(lightsLevel() * (at.power ?? 1))
  } else {
    modeLamps?.set(0)
    modeLamps?.root.removeFromParent()
    drive.car?.setLights(lightsLevel())
  }
}
/** whichever set of lamps is the player's just now */
const litLamps = (): Pick<LampRig, 'lamps' | 'streaks' | 'floodLamps'> & { level: number } | null =>
  modeLamps?.root.parent ? modeLamps : drive.car ? { lamps: () => drive.car!.lamps(), streaks: () => drive.car!.streaks(), floodLamps: () => drive.car!.floodLamps(), level: drive.car.lampLevel } : null

/** the moment whose weather it is. Real weather is what is outside now, unless it is asked for the world's own date and time */
const weatherMs = (): number => (weather.choice === 'real' && T.WEATHER_WHEN < 0.5 ? Date.now() : worldClock.ms)
/** the weather the WEATHER knob selects */
function weatherNow(): Weather {
  return WEATHERS[Math.min(WEATHERS.length - 1, Math.max(0, Math.round(T.WEATHER)))]
}
/** a season picked by hand holds until the date is set again; otherwise what grows follows the clock's date */
let seasonPinned = !!url.param('season')
function followDate() {
  if (!seasonPinned) site?.setDay(plantDay(worldClock.parts(siteZone()).date, T.WINTER_TREES > 0))
}
/** somebody is choosing the date, though it may still be today's */
let datePicked = false
/** which day it is made to be, for the menu and the settings: today, one that was picked, or a season whatever the day */
const dayChoice = {
  get options() {
    const bare = T.WINTER_TREES > 0 ? '' : ', no winter'
    return [{ value: 'date', label: `today (${shortDate(realDate())}${bare})` }, { value: 'pick', label: 'pick a date' }, ...SEASONS.map((v) => ({ value: v as string, label: v as string }))]
  },
  get: () => (seasonPinned ? season : datePicked || worldClock.parts(siteZone()).date !== realDate() ? 'pick' : 'date'),
  set: (v: string) => {
    datePicked = v === 'pick'
    if (v !== 'date' && v !== 'pick') { setSeason(v as Season); return }
    const now = worldClock.parts(siteZone())
    if (v === 'date' && now.date !== realDate()) setWorldTime(realDate(), now.time)
    seasonByDate()
  },
}
/** the season back to what the date says: the leaves turn as the days go by */
function seasonByDate(): void {
  letSeasonKnobGo()
  seasonPinned = false
  applySky(season, false)
}
function setSeason(s: Season, byKnob = false) {
  if (!byKnob) letSeasonKnobGo()
  season = s
  seasonPinned = true
  applySky(s)
  site?.setSeason(s)
  toast(s, 'info', 1200)
}
function setStyle(s: Style) {
  style = s
  applySky(season)
  site?.setStyle(s)
  toast(s, 'info', 1200)
}

/**
 * The weather picker writes the WEATHER knob rather than a variable of its own, because the knob
 * is what `weatherNow()` reads and what a stance and a site's tuning.json already carry. One
 * source of truth, and the tuning dialog and this select stay in step for free.
 */
function setWeatherSelection(w: Weather) {
  const i = WEATHERS.indexOf(WEATHER_ALSO[w] ?? w)
  if (i < 0) return
  tuneKey('WEATHER')?.set(i)
  onTuneChange()
  toast(w, 'info', 1200)
}
/** what is asked of the upkeep (world/upkeep.ts), and what the world by itself would ask */
const upkeepAsk = new UpkeepAsk()
let worldUpkeep: unknown = UPKEEP_DEFAULT
/** by name, by number or by a table of its own; false where that means nothing */
function setUpkeep(c: unknown, say = true): boolean {
  const u = upkeepAsk.ask(c)
  if (!u) return false
  tuneKey('UPKEEP')?.set(u.level)
  onTuneChange()
  if (say) toast(u.label, 'info', 1200)
  return true
}
/** the player's: kept for every world until they say "as the world has it" */
function chooseUpkeep(v: string) {
  settings.update((d) => (d.upkeep = v))
  setUpkeep(v === 'world' ? worldUpkeep : v)
}
const upkeepChoice = () => ({
  value: settings.data.upkeep ?? 'world',
  options: [{ value: 'world', label: `As the world has it (${resolveUpkeep(worldUpkeep)?.label ?? ''})` }, ...UPKEEP.map((v) => ({ value: v.id, label: v.label }))],
})
/** the F6 season knob (tuning.ts SEASON, -1 = leave the selector alone) */
let seasonKnob = -1
function applySeasonKnob() {
  // only when IT was moved: any other knob, upkeep's too, used to put this one's season back over a date picked since
  if (T.SEASON === seasonKnob) return
  seasonKnob = T.SEASON
  if (T.SEASON < 0) return
  const want = SEASONS[Math.min(3, Math.max(0, Math.round(T.SEASON)))]
  setSeason(want, true)
}
/** a season or a date chosen anywhere else is the last word: the knob goes back to "use the selector" */
function letSeasonKnobGo(): void {
  if (T.SEASON < 0) return
  seasonKnob = -1
  tuneUI.access.release('SEASON')
}
/**
 * A knob moved. The F6 panel and `window.piedmont.tune.set` both come through here, so a probe
 * sweeping a knob gets exactly what Rich gets from the slider — the first version of the probe
 * hook called `retune()` alone and the season knob silently did nothing under it.
 */
function onTuneChange() {
  // the screen stays on while the knob says so (a soak test); released the moment it is off
  void setWakeLock(T.SCREEN_WAKE_LOCK > 0)
  sfx.refreshGain()
  // TRAFFIC_DENSITY is a switch as well as a level: raised on a world with no traffic simulation,
  // it builds one on the spot. Lowering it, or nudging any other knob, leaves the layer alone.
  if (roamKey() !== lastRoamKnob && site) {
    // everyday traffic is counted when it is made: more or fewer cars is a new lot of them
    lastRoamKnob = roamKey()
    if (traffic?.roaming || !traffic) {
      if (anyTraffic()) void buildTraffic((level?.simulations?.find((x) => x.kind === 'traffic') as TrafficSpec | undefined) ?? { kind: 'traffic' })
      else { traffic?.dispose(); traffic = null }
    }
  }
  if (T.TRAFFIC_DENSITY !== lastDensityKnob) {
    lastDensityKnob = T.TRAFFIC_DENSITY
    // the level is optional: a bare world (no stage opened) still has roads, and the knob is meant
    // to put cars on every one of them. Only the site is required.
    if (!traffic && T.TRAFFIC_DENSITY > 0 && site) {
      const lt = level?.simulations?.find((x) => x.kind === 'traffic') as TrafficSpec | undefined
      void buildTraffic(lt ?? { kind: 'traffic' })
    }
  }
  applySeasonKnob()
  applySky(season) // the WEATHER knob lives here: sky, fog, sun, grip and what is falling
  // Gravity and the car profile, and — with the auto-gear switch on — the sound's final drive. It
  // runs BEFORE `applyTuning`, which is what reads that final drive.
  applyPhysicsCarTune()
  // The engine tab is live: the gearbox and the voicing take effect while you are driving, and
  // swapping ENGINE_INDEX recompiles in the audio thread. Cheap when nothing engine-shaped moved.
  engineSound.applyTuning()
  site?.retune()
}

/**
 * When `ENGINE_AUTO_GEAR` is on, gear the engine SOUND to the physics car's estimated top speed.
 *
 * The wall moves with the whole profile — power, grip and drag together (`vmaxFromProfile`) — and
 * this reads the knobs' profile, which is exactly what the actor is driving. The estimate is
 * memoised (see `vmaxFromProfile`), so a tuning change that does not touch the profile is one string
 * compare.
 */
function applyAutoGear() {
  if (!(T.ENGINE_AUTO_GEAR > 0) || !(drive.car instanceof RapierCar)) return
  // `physCarProfile` is the knobs' profile — the same value `applyPhysicsCarTune` is about to hand
  // the actor — so a knob moved this frame is read now, not on the next one.
  const profile = T.physCarProfile()
  const front = frontShare((playerVehicle ?? defaultVehicle('hero-car')).spec)
  const vmax = vmaxFromProfile(profile, front)
  // No drag means no terminal speed in the model at all — the 15% engine floor keeps pushing, so
  // vmax is unbounded and gearing to it is meaningless. The only ceiling left is the engine's own
  // taper top, so gear for that instead of silently doing nothing.
  T.autoGearToVmax(vmax > 0 ? vmax : profile.topSpeed)
}

/**
 * The base handling profile the player car should start from for the world's current
 * `PHYS_CAR_SOURCE` — the same choice `spawnCar` makes, recomputed so a source change can be
 * adopted without a respawn.
 *
 * A level that names a vehicle always drives it, whatever the knob says. With none named, source 0
 * is the `PHYS_PROFILE` preset and source 1 lays the authored hero-car document over the same
 * preset base — the level still picks the game, the car keeps its own engine, grip and aero.
 */
function playerSourceProfile(): DriveProfile {
  const fromUrl = url.param('profile')
  const id = playerSpawnBase ?? (fromUrl && PROFILES[fromUrl] ? fromUrl : T.physProfileId())
  const doc = playerVehicle ?? (T.PHYS_CAR_SOURCE > 0 ? defaultVehicle('hero-car') : null)
  return doc
    ? toDriveProfile({ ...doc, profile: { ...doc.profile, base: PROFILES[id] ? id : doc.profile.base } })
    : (PROFILES[id] ? driveProfile(id) : driveProfile('street'))
}

/**
 * Push the physics knobs at the running world and car. Cheap and idempotent, so it runs on every
 * tune change rather than trying to work out whether one of ours moved.
 *
 * The gravity is the Rapier world's, so it applies whether or not a car exists; the profile is
 * the hero actor's, and `setProfile` re-derives the suspension and grip without a respawn. It also
 * carries the auto-gear, so a car spawned while the switch is on gets the sound's gearing set before
 * the audio ever starts.
 *
 * A change of `PHYS_CAR_SOURCE` is a change of the car's whole STARTING handling, not one slider:
 * re-adopt the source profile so the panel's per-knob defaults and the overrides-on-top both move
 * with it, then `setProfile` hands the result to the actor in place — driving the authored car and
 * back stays a knob move rather than a reload.
 */
function applyPhysicsCarTune() {
  const w = physics?.phys.world
  if (w) w.gravity = { x: 0, y: -T.PHYS_GRAVITY, z: 0 }
  if (drive.car instanceof RapierCar) {
    if (T.PHYS_CAR_SOURCE !== lastCarSource) {
      lastCarSource = T.PHYS_CAR_SOURCE
      T.adoptPhysCar(playerSourceProfile())
      tuneUI.invalidateTab('car')
    }
    drive.car.setProfile(T.physCarProfile())
  }
  applyAutoGear()
}

// A STANCE is everything needed to reproduce what is on screen: site, season, mode, camera (or
// car), layer toggles, lite. C copies the current one as a URL; a URL with ?stance= restores it
// on load, and probes/stance.mjs renders it headlessly. Rich pastes the URL, I see his
// exact frame — no more guessing at a screenshot.
interface Stance {
  v: 1
  site: string
  season: Season
  style?: Style
  /** terrain exaggeration the frame was made with; absent means 1 */
  relief?: number
  mode: 'fly' | 'drive'
  cam?: { p: number[]; t: number[] }
  car?: { /** which vehicle, when it is not the player's own */ id?: string; p: number[]; yaw: number; speed: number; look: number[] }
  /** out of the car: which way of getting about, where its feet or wheels are, its heading, and the view's height */
  on?: { id: string; p: number[]; yaw: number; pitch: number }
  layers: Record<string, boolean>
  lite: boolean
  /** the world's clock, ms: a shared frame is also its light. A reload's resume point leaves it out */
  clock?: number
}
function captureStance(): Stance | null {
  if (!site) return null
  const layers: Record<string, boolean> = {}
  Object.assign(layers, ui.layers())
  const st: Stance = { v: 1, site: site.manifest.slug, season, style, mode: drive.on ? 'drive' : 'fly', layers, lite: LITE }
  if (relief().k !== 1) st.relief = relief().k
  const r3 = (v: THREE.Vector3) => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)]
  if (drive.on && drive.car) st.car = { ...(carId === 'drive' ? {} : { id: carId }), p: r3(drive.car.pos), yaw: +drive.car.yaw.toFixed(4), speed: +drive.car.speed.toFixed(2), look: [+drive.yaw.toFixed(3), +drive.pitch.toFixed(3)] }
  else {
    st.cam = { p: r3(camera.position), t: r3(orbit.target) }
    if (me?.held && me.id) st.on = { id: me.id === modeNow('walk') && me.firstPerson ? 'walk' : me.id, p: r3(me.pos), yaw: +me.from().yaw.toFixed(4), pitch: +me.state.look.pitch.toFixed(3) }
  }
  return st
}
/**
 * WHERE YOU WERE, KEPT ACROSS A RELOAD.
 *
 * A stance is already everything needed to reproduce a frame, so parking one in localStorage a
 * couple of times a second is all "don't dump me back at the start" takes — and an HMR reload
 * while driving (which is every edit I make while Rich is in the car) lands back on the same
 * stretch of road at the same speed instead of at the photo point. Per site, so switching sites
 * returns to where you last were in THAT one.
 *
 * Order of authority on load: `?stance=` in the URL (a shared link must mean what it says), then
 * the saved stance, then the photo point. `?fresh` skips the saved one.
 */
const RESUME_KEY = 'piedmont-resume'
const RESUME_MS = 400
let resumeAt = 0
function saveResume() {
  const st = captureStance()
  if (!st) return
  try {
    const all = JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, Stance & { t?: number }>
    all[st.site] = { ...st, t: Date.now() }
    localStorage.setItem(RESUME_KEY, JSON.stringify(all))
  } catch { /* private window, or the quota is full: losing the resume point is not worth a throw */ }
}
function readResume(slug: string): Stance | null {
  if (url.hasParam('fresh')) return null
  try {
    const all = JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, Stance>
    const st = all[slug]
    return st && st.v === 1 && st.site === slug ? st : null
  } catch {
    return null
  }
}
function stanceUrl(st: Stance): string {
  return url.href({
    slug: st.site,
    set: {
      stance: btoa(JSON.stringify(st)),
      // only a season somebody chose: otherwise the plants go by the frame's own date
      season: seasonPinned ? st.season : null,
      style: st.style && st.style !== 'realistic' ? st.style : null,
      relief: st.relief && st.relief !== 1 ? st.relief : null,
    },
  })
}
function applyStance(st: Stance) {
  if (typeof st.clock === 'number' && Number.isFinite(st.clock)) { worldClock.ms = st.clock; applySky(season) }
  ui.setLayers(st.layers)
  applyLayers()
  if (st.style && isStyle(st.style) && st.style !== style) setStyle(st.style)
  if (st.mode === 'drive' && st.car) {
    // a vehicle that is gone since then is the car the player came with
    if (st.car.id && VEHICLES.has(st.car.id) && isCar(st.car.id)) setMode(st.car.id, { at: { x: st.car.p[0], y: st.car.p[1], z: st.car.p[2] }, yaw: st.car.yaw + Math.PI / 2, vel: { x: 0, y: 0, z: 0 } }, false)
    setDrive(true)
    if (drive.car) {
      /*
       * `place`, not `pos.set`. A RapierCar's `pos` is read back from the rigid body every tick
       * (`sync`), so writing it moved nothing and a shared drive link always dropped you at the
       * world's spawn — Rich, 2026-10-06. `place` is the DrivableCar seam that moves the body on
       * both car models. The stance's own `p[1]` is the ride height `place` recomputes from the
       * ground, so only x/z/heading are taken from the link.
       */
      drive.car.place(st.car.p[0], st.car.p[2], st.car.yaw)
      drive.car.yaw = st.car.yaw
      drive.car.speed = st.car.speed
      drive.yaw = st.car.look[0]
      drive.pitch = st.car.look[1]
      // settle the camera immediately so the first frame is the stance, not a lerp toward it
      const back = drive.car.forward.set(Math.cos(st.car.yaw), 0, Math.sin(st.car.yaw)).clone().applyAxisAngle(up, drive.yaw).multiplyScalar(-7.5)
      camera.position.copy(drive.car.pos).add(back).add(new THREE.Vector3(0, 2.6, 0))
    }
  } else if (st.on && isMode(st.on.id) && me) {
    const [x, y, z] = st.on.p
    setMode(st.on.id, { at: { x, y, z }, yaw: st.on.yaw, vel: { x: 0, y: 0, z: 0 } }, false)
    me.state.look.pitch = st.on.pitch
  } else if (st.cam) {
    freeCamera()
    camera.position.set(st.cam.p[0], st.cam.p[1], st.cam.p[2])
    orbit.target.set(st.cam.t[0], st.cam.t[1], st.cam.t[2])
    orbit.update()
  }
}
function readStanceParam(): Stance | null {
  return url.decodeStance<Stance>(url.param('stance'))
}
/**
 * Strip `?stance=` once it has been applied.
 *
 * The link has done its job the moment the car is placed. Leaving it in the address bar means every
 * reload — and every HMR reload while Rich is in the car — re-applies the shared frame and snaps him
 * back to the link's position. The world hash and the `season`/`style`/`relief` look params stay:
 * they describe the site, not the frame, and `saveResume` has already parked the applied frame as
 * the per-site resume point, so a plain reload lands where the link did.
 */
function clearStanceParam(): void {
  if (url.hasParam('stance')) url.write({ set: { stance: null } })
}
async function copyStance() {
  const st = captureStance()
  if (!st) return
  const link = stanceUrl({ ...st, clock: Math.round(worldClock.ms) })
  // The clipboard only. This used to also rewrite the address bar, so the page's own URL changed
  // under you every time you pressed C — Rich: "copy a link to this view replaces the URL for no
  // reason" (2026-09-26). The address bar is left alone; if the clipboard is blocked the link is
  // printed to the console instead, which is where a blocked clipboard's caller is looking anyway.
  try {
    await navigator.clipboard.writeText(link)
    toast('Link to this view copied', 'ok')
  } catch {
    console.log(link)
    toast('The browser would not copy. The link is in the console', 'warn')
  }
}

// M hides the whole interface, for looking at the picture rather than at the furniture.
function setChromeHidden(hidden: boolean) {
  document.body.classList.toggle('chrome-off', hidden)
}

// Tuning is its own dialog now (ui/tune.ts): the same knob table, the same localStorage keys as
// the old F6 panel so this browser's saved values survive, Copy JSON with the stance as context,
// Reset, and "save to site". F6 opens it.

/** How sitetuning.ts reaches the knobs, without it needing to know about TUNE_TABS. */
const siteTuneAccess = tuneUI.access

/**
 * The code defaults — the baseline a per-site tuning.json is a diff against. Read from each
 * TuneKey's own `default`, which `tune()` captures when tuning.ts is first evaluated, so it is the
 * committed number and not whatever this browser had restored over it.
 */
const TUNE_BASELINE = tuneUI.baseline

/** Write the knobs that differ from the code defaults into this site's tuning.json. */
async function doSaveSiteTuning() {
  if (!site) return
  try {
    const r = await saveSiteTuning(site.manifest.slug, siteTuneAccess, TUNE_BASELINE)
    toast(`Saved ${r.count} knobs to ${placeName(site.manifest.slug)}`, 'ok', 6000)
  } catch (e) {
    toast(`site tuning: ${(e as Error).message}`, 'danger')
  }
}

async function doClearSiteTuning() {
  if (!site) return
  const slug = site.manifest.slug
  try {
    const r = await clearSiteTuning(slug, siteTuneAccess)
    onTuneChange()
    toast(r.cleared ? `Cleared ${r.cleared} saved knobs, ${r.restored} put back` : 'This world had no saved tuning', r.cleared ? 'ok' : 'info', 6000)
  } catch (e) {
    toast(`clearing ${slug}/tuning.json: ${(e as Error).message}`, 'danger')
  }
}
// Tab toggles drive/fly. Driving: W/S throttle/brake, A/D steer, Shift handbrake, Space gun, Ctrl missile, R backs you out (Shift+R resets to the
// road. Flying: see fly.ts (WASD move, Q/E rotate, R/F dolly, T/G lift, right-drag look). P and
// H (home = top) are shared.
/** one knob of the F6 panel by name, wherever its tab is; undefined if there is no such knob */
function tuneKey(name: string) {
  for (const t of TUNE_TABS) for (const sec of t.sections) for (const k of sec.keys) if (k.name === name) return k
  return undefined
}

/**
 * THE HOTKEYS, BY ACTION. The keyboard arrives here from the keydown handler below through
 * `input.actionOf(code)`, the gamepad from the frame loop through `input.padHotkey(action)` — so
 * a key rebound in the Escape menu and a pad button both land on the same switch. Returns true
 * when the action was taken (the key event is then swallowed). The held actions — throttle,
 * brake, steer, handbrake — are not here: the frame loop reads them.
 */
const VIEW_NAMES = { behind: 'From behind', locked: 'Locked to the aircraft', first: 'First person' } as const
function hotkey(action: Action, shift = false): boolean {
  switch (action) {
    case 'drive':
      // Rich: the transport switch is "disablable" by the program, and on by default
      if (!mayPick()) { toast('This level keeps you where you are', 'info', 1200); return true }
      {
        const on = modesHere(playerPos()), at = currentMode()
        setMode(at ? nextMode(on, at, shift) : on.includes(lastMode) ? lastMode : on[0])
      }
      return true
    case 'freefly':
      if (!mayPick()) { toast('This level keeps you where you are', 'info', 1200); return true }
      if (currentMode()) setMode(null)
      else backToBody()
      return true
    case 'walk': {
      if (!mayPick()) return true
      const at = currentMode(), afoot = !!at && !!modeRow(at).boards
      if (!afoot && at) beforeWalk = at
      const to = afoot ? beforeWalk : modesOffered().find((id) => modeRow(id).boards && modeRow(id).scheme === 'foot')
      if (to) setMode(to)
      else toast('You cannot walk in this world', 'info', 1200)
      return true
    }
    case 'enter':
      return inOrOut()
    case 'camera':
      if (me?.held) {
        const view = me.nextView()
        if (me.row?.medium === 'air') toast(VIEW_NAMES[view], 'info', 1000)
        return true
      }
      if (!drive.on) return false
      drive.cockpit = !drive.cockpit
      drive.car?.setCockpit(drive.cockpit)
      // A mouse drag leaves yaw and pitch where they were, and nothing else puts them back.
      // Switching chase and cockpit is the moment the view should sit straight behind the car
      // again, looking down the nose.
      drive.yaw = 0
      drive.pitch = 0
      drive.stickYaw = 0
      drive.stickPitch = 0
      drive.snapCam = true
      return true
    case 'map':
      openMap(!minimap?.open)
      return true
    case 'mapIn':
    case 'mapOut':
      minimap?.zoom(action === 'mapIn' ? 1 : -1)
      return true
    case 'mapReset':
      minimap?.reset()
      return true
    case 'objList':
      gameHud.toggleList()
      return true
    case 'fire':
      // held, it is the driver's own gun (tickArm)
      if (inBare()) return true
      return fireMissile()
    case 'horn':
      return soundHorn()
    case 'interface':
      if (drive.on) return false
      setChromeHidden(!document.body.classList.contains('chrome-off'))
      return true
    // L: the lights, on or off, over the automatic ones — which take over again at the next dusk
    // or dawn. Rich: "keep automatic lights at night, but add a key shortcut, L".
    case 'lights': {
      // on foot or as a fox they are not the player's to work, whatever is parked near by (Rich, 2026-12-28)
      if (!litLamps() || (me?.held && !modeLamps?.root.parent)) return false
      const lit = lightsLevel() > 0.05
      lightSwitch.say(lampsOf(), skyNight > 0.5, lit ? 0 : 1)
      applyLights()
      toast(lit ? 'Lights off' : 'Lights on', 'info', 1000)
      return true
    }
    // R backs you out the way you came (stuntin's recover); Shift+R is the old teleport to the
    // photo station, kept for getting back to the start of the road band
    case 'recover':
      if (me?.held) { me.recover(); return true }
      if (!(drive.on && site && drive.car)) return false
      if (shift) { const p = startPose(); drive.car.place(p.x, p.z, p.yaw) }
      else {
        drive.car.recover(T.CAR_RECOVER_BACK)
        // Rich: "make recover car (r key) reset the damage (optionally, this should be per game but
        // overridable in the options)". The level says; the settings dialog can overrule it.
        if (recoverRepairs() && playerModel && repairObject(playerModel.object)) toast('Repaired', 'info', 900)
      }
      return true
    // (the key is a developer's own elsewhere: in the air it is this, rockets or none)
    case 'airRocket':
      fireRocket()
      return true
    case 'airLights':
      return hotkey('lights')
    case 'pause':
      pause()
      return true
    case 'gear':
      return openGear()
    // the objective list pages: D-pad left / right, Q / E (Rich, 2026-09-30)
    case 'objPrev':
    case 'objNext':
      if (!game) return false
      game.cycleObjective(action === 'objNext' ? 1 : -1)
      return true
    default:
      return false
  }
}
/*
 * The menu button is for a mouse or a finger. While a key is down or the pad is in use it goes; it comes back
 * when the mouse is moved with no key held, or the screen is touched.
 */
let handsNow = false
function handsOn(on?: boolean) {
  const gp = input.gamepad
  if (on === undefined && !input.keyboard.down.size && !(input.padConnected && (gp.lastPressed !== '' || ['a0+', 'a0-', 'a1+', 'a1-', 'a2+', 'a2-', 'b6', 'b7'].some((a) => gp.value(a) > 0.35)))) return
  const now = on ?? true
  if (now !== handsNow) document.body.classList.toggle('hands-on', (handsNow = now))
}
addEventListener('pointermove', (e) => { if (handsNow && (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) && !input.keyboard.down.size && !document.pointerLockElement) handsOn(false) }, { passive: true })
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') handsOn(false) }, { passive: true })
/** the pad buttons that are hotkeys; the frame loop polls these */
const PAD_HOTKEYS: Action[] = ['drive', 'lights', 'horn', 'airLights', 'airRocket', 'camera', 'map', 'fire', 'freefly', 'walk', 'interface', 'objPrev', 'objNext', 'objList', 'mapIn', 'mapOut', 'mapReset']
const HELD_ACTIONS: Action[] = ['throttle', 'brake', 'steerLeft', 'steerRight', 'handbrake', 'gun', ...MODE_ACTIONS.filter((a) => a !== 'airLights' && a !== 'airRocket'), ...POWER_ACTIONS]
/** somebody has put an action of their own on this pad button */
const padTaken = (code: string) => Object.values(settings.data.pad).some((codes) => codes?.includes(code))
/** the keys of a fight are its keys while there is anybody to fight, or something in the hand to fire */
const handsUp = () => people.fighting || powers.trigger

/* ---- the player as an animal (game/modes/mouth.ts) ---- */
const mouth = new Mouth()
/** an animal, whose strike is a bite. With a weapon in hand that shoots, the button is its trigger as everybody's */
const beast = () => !!me?.held && !!me.row?.animal
const bites = () => beast() && !powers.trigger
/** the pad's buttons an animal has of its own, on top of those of its scheme */
const beastPad = (): string[] => (beast() ? (['strike', 'poop', ...(people.fighting ? ['leap' as const] : [])] as const).flatMap((a) => input.pad[a] ?? []) : [])
interface Bitten { d: number; aim: Aim; land: () => boolean }
/** what is close in front, the nearest first: people, vehicles, other animals */
function toBite(): Bitten[] {
  if (!me?.row || !site) return []
  const at = me.state.at, row = me.row, yaw = me.state.yaw, reach = biteReach(row), out: Bitten[] = [], kg = row.mass
  const off = (x: number, z: number) => { const a = Math.atan2(x - at.x, at.z - z) - yaw; return Math.atan2(Math.sin(a), Math.cos(a)) }
  const c = people.crowd
  for (const n of c?.list ?? []) {
    const d = Math.hypot(n.x - at.x, -n.y - at.z) - n.girth, turn = off(n.x, -n.y)
    if (d > reach || Math.abs(turn) > WIDE || Math.abs(n.z - at.y) > TALL || n.f.act === 'out' || c!.stance(c!.me.team, n.team) === 'friend') continue
    out.push({ d, aim: { y: Math.max(0.35, n.z - at.y + 1), yaw: turn }, land: () => { c!.hurt(n.e, biteHarm(kg), { by: c!.me.e, how: 'bite', force: biteForce(kg), from: { x: at.x, y: -at.z } }); sfx.play('crash.soft', { at: { x: n.x, y: n.z + 1, z: -n.y }, gain: 0.35, rate: 1.4, ref: 6 }); return true } })
  }
  if (physics) for (const turn of [0, -0.3, 0.3, -0.6, 0.6, -0.95, 0.95]) for (const h of [0.55, Math.min(0.9, Math.max(0.3, row.body.height * 0.55))]) {
    const dir = { x: Math.sin(yaw + turn), y: 0, z: -Math.cos(yaw + turn) }, d = physics.rayHit({ x: at.x, y: at.y + h, z: at.z }, dir, reach, me.around.own)
    if (d === null) continue
    const p = { x: at.x + dir.x * (d + 0.05), y: at.y + h, z: at.z + dir.z * (d + 0.05) }, aim = { y: h, yaw: turn }, l = left.at(p)
    if (l && modeRow(l.id).motion?.model === 'legs') out.push({ d, aim, land: () => { sfx.play('crash.soft', { at: p, gain: 0.35, rate: 1.4, ref: 6 }); return left.startle(l, at) || left.shoot(p, dir, 1) } })
    else if (l || looseCars()?.has(p) || (traffic?.entityNear(p, 2.8) ?? null) !== null || stood.at(p))
      out.push({ d, aim, land: () => { const hit = looseCars()?.shoot(p, dir, 1, 0.05, 0.15) || traffic?.shoot(p, dir, 1, 0.05, 0.15) || stood.shoot(p, dir, 1, 0.15) || left.shoot(p, dir, 1); if (hit) sfx.play('crash.light', { at: p, gain: 0.6, ref: 8 }); return !!hit } })
  }
  return out.sort((a, b) => a.d - b.d)
}
/** once a frame, before the feet: the bite, the grass and the heap */
function tickBeast(dt: number, want: Intent): void {
  if (!me?.row) return
  const s = me.state, row = me.row, act = people.crowd?.me.f.act, down = act === 'down' || act === 'out' || act === 'stagger'
  const pressed = mouseFists.strike || input.tapped('strike')
  if (bites()) mouseFists.strike = false
  if (pressed && bites() && !down) {
    const found = toBite()[0]
    mouth.press(found?.aim ?? null, s.grounded && !s.wet && s.speed < 1.5 && Math.hypot(want.fwd, want.side) < 0.2)
  }
  const said = mouth.step(dt, down || !s.grounded || s.wet || want.jump || Math.hypot(want.fwd, want.side) > 0.2)
  if (said === 'snap') { for (const b of toBite()) if (b.land()) { input.haptics.rumble(0.25, 0.2, 80); break } }
  else if (said === 'crop') sfx.play('step.grass', { at: me.pos, gain: 0.25, rate: 1.5, ref: 4 })
  if (mouth.act === 'bite') { want.fwd *= 0.25; want.side *= 0.25; want.boost = false }
  s.mouth = mouth.pose()
  if (input.tapped('poop') && !down && !s.wet) {
    const back = muzzleOf(row) * 0.75, x = s.at.x - Math.sin(s.yaw) * back, z = s.at.z + Math.cos(s.yaw) * back, y = s.at.y + row.body.height * 0.4, floor = me.around.support(x, z, y) ?? s.at.y
    // into the water it is gone
    const w = site?.waterAt(x, z)
    if (!(w && w.y > floor + 0.05)) heaps.drop({ x, y, z, floor, r: heapSize(row.mass), yaw: s.yaw + heaps.list.length * 2.4, white: row.scheme === 'flap' })
  }
}

// THE FIRST GESTURE STARTS THE SOUND. A level that puts the player in the car at load builds the
// engine's AudioContext before any click or key, and the browser holds it suspended until one
// (Rich, 2026-09-30: "no sound"). Any key or pointer, anywhere, is the gesture.
for (const ev of ['pointerdown', 'keydown'] as const) addEventListener(ev, () => { engineSound.unlock(); sfx.unlock() }, { capture: true, passive: true })

addEventListener('keydown', (e) => {
  const tgt = e.target as HTMLElement
  const inField = tgt.tagName === 'SELECT' || tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA'
  // focus management: while driving, a slider or select that still has focus must not eat the
  // arrow keys (Rich: "arrow keys move around inside the frame while you are driving")
  if (inField && currentMode() && (e.code.startsWith('Arrow') || ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'Tab'].includes(e.code))) {
    tgt.blur()
    e.preventDefault()
  } else if (inField && !(tgt.tagName === 'INPUT' && (tgt as HTMLInputElement).type === 'range' && e.code === 'Tab')) return
  /*
   * ESCAPE. The shell's capture-phase handler has already closed a dialog or the drawer if one was
   * open and stopped the event; what reaches here is an Escape with nothing else to close.
   *
   *   the menu is up      back out one screen, or resume from the root
   *   the map is up       it shuts, and the game goes on
   *   game view           the pause menu (a race in progress gets "Abandon the race" in it)
   *   developer view      LEAVE THE RACE first (Rich, 2026-09-29: "the ability to exit the race"),
   *                       then the results are cleared, then the menu
   */
  // the finish screen reads its keys by polling, like the menu; Escape is its "Exit to menu"
  if (finishView.open) {
    if (e.code === 'Escape') { e.preventDefault(); finishView.back(); return }
    if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Enter' || e.code === 'Tab') e.preventDefault()
    return
  }
  if (e.code === 'Escape' && !menu.open && ownMenu.open) { e.preventDefault(); ownMenu.press('back'); return }
  if (e.code === 'Escape' && !menu.open && game?.menus.open) { e.preventDefault(); game.menus.press('back'); return }
  if (e.code === 'Escape') {
    if (menu.open) { e.preventDefault(); menu.escape(); return }
    if (minimap?.open) { e.preventDefault(); openMap(false); return }
    if (effectiveUiMode() === 'dev' && raceWorld) {
      const phase = raceWorld.state.phase
      if (phase === 'armed' || phase === 'countdown' || phase === 'running') {
        e.preventDefault()
        raceWorld.session.abandon()
        toast('Race abandoned. Drive back into the ring to try again', 'info', 5000)
        return
      }
      if (phase === 'finished' || phase === 'abandoned') {
        e.preventDefault()
        raceWorld.session.reset()
        status('')
        return
      }
    }
    e.preventDefault()
    pause()
    return
  }
  if (menu.open) {
    // the menu reads its keys by polling (gameinput.ts); the page must not scroll under it
    if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Enter' || e.code === 'Tab') e.preventDefault()
    return
  }
  if (minimap?.open) {
    // the map reads its keys by polling as well; the one that opened it shuts it
    if (e.code.startsWith('Arrow') || ['Space', 'Enter', 'Tab', 'PageUp', 'PageDown', 'Home', 'Backspace'].includes(e.code)) e.preventDefault()
    if (!e.repeat && settings.data.keys.map?.includes(e.code)) openMap(false)
    return
  }
  if (e.code === 'F6') { e.preventDefault(); tuneUI.toggle(); return }
  // Ctrl+W closes the tab. While driving, Ctrl is the missile and W is still the throttle.
  if (drive.on && e.ctrlKey && e.code === 'KeyW') e.preventDefault()
  if (e.repeat) return
  const action = input.actionOf(e.code, { driving: drive.on, scheme: me?.held ? me.row?.scheme : null })
  // an animal's own keys, whatever else they are for others
  if (beast() && !input.claimed(e.code) && (['strike', 'poop', ...(people.fighting ? ['leap' as const] : [])] as const).some((a) => settings.data.keys[a]?.includes(e.code))) { e.preventDefault(); return }
  // the fighting keys are fighting keys while there is anybody to fight; otherwise they are nothing's
  if (action && HELD_ACTIONS.includes(action) && !(FIGHT_ACTIONS.includes(action) && !handsUp()) && !(POWER_ACTIONS.includes(action) && !powers.armed)) {
    if (currentMode()) e.preventDefault()
    return
  }
  if (action && hotkey(action, e.shiftKey)) { if (action === 'drive') swapPress(e.code); e.preventDefault(); return }
  // a menu of the game's has these to itself, and a key a program named is its own where the player has bound nothing
  if (input.claimed(e.code)) { e.preventDefault(); return }
  if ((!action || action === 'gear') && game?.menus.key(e.code)) { e.preventDefault(); return }
  // the developer's own keys, not rebindable
  switch (e.code) {
    // P leaves the car for the photo view — and, since the game kept the glitch (Rich, 2026-10-08,
    // "I kind of love that"), P again puts you back in the car, where you left it
    case 'KeyP':
      if (!currentMode() && photoFromBody) { photoFromBody = false; if (me?.id) backToBody(); else setDrive(true) }
      else { photoFromBody = currentMode() !== null; toPhoto() }
      break
    case 'KeyH': toTop(); break
    case 'KeyC': if (!currentMode()) void copyStance(); break
    case 'KeyX': void copyStance(); break
    case 'F7': {
      e.preventDefault()
      const on = perfHud.toggle()
      setPerfWanted(on)
      toast(on ? 'Performance stats on' : 'Performance stats off', 'info', 1200)
      break
    }
  }
})

/*
 * THE MOUSE AS TWO FISTS. On foot the first click takes hold of the view (player.ts); after that the
 * left button strikes, the middle one swings hard and the right one is the guard, while there is
 * anybody to fight.
 */
const mouseFists = { strike: false, heavy: false, guard: false, down: false }
canvas.addEventListener('pointerdown', (e) => {
  if (!(handsUp() || bites()) || e.pointerType !== 'mouse' || document.pointerLockElement !== canvas) return
  if (e.button === 0) mouseFists.strike = mouseFists.down = true
  else if (e.button === 1) { mouseFists.heavy = true; e.preventDefault() }
  else if (e.button === 2) mouseFists.guard = true
})
addEventListener('pointerup', (e) => { if (e.button === 2) mouseFists.guard = false; else if (e.button === 0) mouseFists.down = false })
addEventListener('blur', () => { mouseFists.guard = mouseFists.down = false })
canvas.addEventListener('contextmenu', (e) => { if (document.pointerLockElement === canvas || gunSeat()) e.preventDefault() })
// in a vehicle with no weapons of its own the right button holds the gun out and the left one fires it
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || !gunSeat()) return
  if (e.button === 2) mouseAim.on = true
  else if (e.button === 0 && armNow.out) mouseAim.fire = true
})
// (a second button pressed or let go while one is down arrives as a move)
for (const ev of ['pointermove', 'pointerup', 'blur'] as const) addEventListener(ev, (e) => {
  const b = ev === 'blur' ? 0 : (e as PointerEvent).buttons
  if (!(b & 2)) mouseAim.on = false
  mouseAim.fire = (b & 1) !== 0 && (mouseAim.fire || mouseAim.on)
})
function fistsNow() {
  const h = {
    // with a weapon that shoots, the same key is its trigger
    strike: !powers.trigger && !beast() && (mouseFists.strike || input.tapped('strike')),
    heavy: mouseFists.heavy || input.tapped('heavy'),
    guard: mouseFists.guard || input.held('guard'),
    dodge: input.tapped(beast() ? 'leap' : 'dodge'),
  }
  mouseFists.strike = mouseFists.heavy = false
  return h
}

// drag to look around while driving; click a structure or crossing for its numbers
canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; downAt = performance.now() })
canvas.addEventListener('pointerup', (e) => {
  const wasDrag = Math.abs(e.clientX - lastX) + Math.abs(e.clientY - lastY) > 6
  dragging = false
  if (performance.now() - downAt >= 250 || wasDrag || !site) return
  // out of the car a click takes hold of the view (player.ts); with a gun held out it was a shot
  if (me?.held || armNow.out) return
  // in the air, a left click is "drive here"; a click on a structure still reads it out
  if (!drive.on && e.button === 0 && !pick(e)) driveHere(e)
  else pick(e)
})
// let go outside the canvas, or with the window gone: it is still let go
for (const ev of ['pointerup', 'pointercancel', 'blur'] as const) addEventListener(ev, () => { dragging = false })
canvas.addEventListener('pointermove', (e) => {
  if (!drive.on || (!dragging && !(armNow.out && e.pointerType === 'mouse'))) return
  if (!dragging) { lastX = e.clientX - e.movementX; lastY = e.clientY - e.movementY }
  drive.yaw -= (e.clientX - lastX) * 0.004
  drive.pitch = Math.max(-0.8, Math.min(0.8, drive.pitch - (e.clientY - lastY) * 0.003))
  lastX = e.clientX; lastY = e.clientY
})
const ray = new THREE.Raycaster()
/**
 * DRIVE HERE. A left click in fly mode puts the car where you pointed (Rich, 2026-09-26): ray the
 * ground, drop the car there, and take the seat. If the point is beside a road the car is snapped
 * into the near lane facing along it — clicking a street should put you ON the street, pointing
 * the way it goes, not askew in a verge — and anywhere else it simply lands facing away from the
 * camera, which is where you were looking.
 */
function driveHere(e: PointerEvent): boolean {
  if (!site) return false
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera)
  const ground = [site.terrain, ...site.layers.road.children, ...(site.layers.imagery ? [site.layers.imagery] : [])]
  let hit = ray.intersectObjects(ground, true)[0]?.point ?? null
  if (!hit) {
    // nothing under the cursor (the sky, or a gap between meshes): fall back to where the ray
    // crosses the ground's own height, walked forward until it is under the terrain
    const o = ray.ray.origin, d = ray.ray.direction
    for (let s = 5; s < 4000; s += 5) {
      const p = o.clone().addScaledVector(d, s)
      const g = site.groundAt(p.x, p.z, p.y)
      if (g !== null && p.y <= g) { hit = p.setY(g); break }
    }
  }
  if (!hit) return false
  const edge = site.edgeInfo(hit.x, hit.z)
  let x = hit.x, z = hit.z
  let yaw = Math.atan2(camera.getWorldDirection(viewDir).x, camera.getWorldDirection(viewDir).z)
  if (Number.isFinite(edge.d) && edge.d < 30 && edge.who >= 0) {
    // the gradient points away from the road, so stepping back along it lands on the pavement; the
    // road's own direction is across that
    const back = Math.min(edge.d + 1.8, 30)
    x = hit.x - edge.gx * back
    z = hit.z - edge.gz * back
    // the road runs at right angles to the gradient: forward = (-gz, gx), and a yaw is
    // atan2(forward.z, forward.x) because the car's forward is (cos yaw, 0, sin yaw)
    const along = Math.atan2(edge.gx, -edge.gz)
    // keep whichever way down the road is closer to where the camera was looking
    const camYaw = Math.atan2(camera.getWorldDirection(viewDir).x, camera.getWorldDirection(viewDir).z)
    const d1 = Math.abs(((along - camYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI)
    yaw = d1 < Math.PI / 2 ? along : along + Math.PI
  }
  if (!drive.on) setDrive(true)
  drive.car?.place(x, z, yaw)
  drive.yaw = 0
  drive.pitch = 0
  toast(edge.d < 30 ? 'Starting here, on the road' : 'Starting here', 'info', 2000)
  return true
}
/** on the nearest road the game knows, along it; no further off than `most` metres. The yaw is a car's */
function besideRoad(x: number, z: number, most = 60): { x: number; z: number; yaw: number; d: number } | null {
  let e = site!.edgeInfo(x, z)
  if (e.who < 0) e = site!.edgeInfo(x, z, -1, true)
  if (!Number.isFinite(e.d) || e.who < 0) return null
  // step back along the gradient onto the pavement; the road runs across it
  const back = Math.min(e.d + 1.8, most)
  return { x: x - e.gx * back, z: z - e.gz * back, yaw: Math.atan2(e.gx, -e.gz), d: e.d }
}
const groundHere: GroundHere = {
  low: (x, z) => site?.physGroundAt(x, z) ?? null,
  top: (x, z, from) => site?.groundAt(x, z, from) ?? null,
  floor: (x, y, z) => (physics ? floorBelow(physics.phys, x, y, z) : null),
  fine: (x, z) => site?.groundFine(x, z) ?? false,
}
/** after a jump the player waits for the ground, and out from under it they are put back on the nearest road (world/firmground.ts) */
function keepFirm(dt: number): void {
  const car = drive.on && drive.car instanceof RapierCar ? drive.car : null
  if (!site || !physics || !(car || (me?.held && me.row))) { firm.reset(); return }
  firm.bounds = level?.bounds ?? null
  if (car) { if (firm.car(dt, car, groundHere) === 'lost') putBack(car.pos.x, car.pos.z); return }
  const s = me!.state, row = me!.row!
  const say = firm.step(dt, { x: s.at.x, foot: s.at.y, z: s.at.z, speed: Math.hypot(s.vel.x, s.vel.y, s.vel.z), flying: row.medium === 'air' && !s.grounded }, groundHere)
  if (say === 'lost') { putBack(s.at.x, s.at.z); return }
  if (say === 'go') return
  // the ground came up; and if it went down they step or drop onto it
  const top = groundHere.top(s.at.x, s.at.z, s.at.y)
  if (top !== null && s.at.y < top) s.at.y = top
}
function putBack(x: number, z: number): void {
  if (!Number.isFinite(x + z) || site!.groundAt(x, z) === null) { const g = firm.good ?? startPose(); x = g.x; z = g.z }
  // out of a level's bounds in the air: back over the last place inside, as high and as fast, and facing the other way
  const b = firm.bounds, g = firm.good, s = me?.state
  if (b && g && s && me?.id && !drive.on && me.row?.medium === 'air' && !s.grounded && Number.isFinite(s.at.x + s.at.y + s.at.z)) {
    const yaw = Math.atan2((b[0] + b[2]) / 2 - g.x, (b[1] + b[3]) / 2 + g.z), v = Math.hypot(s.vel.x, s.vel.z)
    setMode(me.id, { at: { x: g.x, y: s.at.y, z: g.z }, yaw, vel: { x: Math.sin(yaw) * v, y: 0, z: -Math.cos(yaw) * v } }, false)
    return
  }
  if (b && g && (x < b[0] || x > b[2] || -z < b[1] || -z > b[3])) { x = g.x; z = g.z }
  const boat = me?.held && me.row?.medium === 'water', to = (boat ? null : besideRoad(x, z, 400)) ?? { x, z, yaw: drive.car?.yaw || 0 }
  if (drive.on && drive.car) { drive.car.place(to.x, to.z, to.yaw); drive.snapCam = true }
  else if (me?.id) setMode(me.id, { at: { x: to.x, y: (site!.groundAt(to.x, to.z) ?? 0) + 1, z: to.z }, yaw: to.yaw + Math.PI / 2, vel: { x: 0, y: 0, z: 0 } }, false)
}
/**
 * PUT THE PLAYER HERE, from the whole map (Rich, 2026-09-30 and 2026-12-28). Site metres in. What goes by road or on
 * foot stands on the nearest road, along it; `road` is that place where the map has found it, since the game itself
 * knows only the roads about the player. What was in the air stays in the air, as high over the ground there and as
 * fast. `teleportAllowed` is asked by the map before this is ever called.
 */
function teleportTo(sx: number, sy: number, road: Landing | null = null): boolean {
  if (!site || !isPlace({ x: sx, y: sy }) || (road && !isPlace(road))) return false
  const x = sx, z = -sy
  const aloft = !!me?.held && me.row?.medium === 'air' && !me.state.grounded
  if (!aloft && site.groundAt(x, z) === null) { toast('There is no ground there', 'warn', 1800); return false }
  if (me?.held && me.id) {
    const from = me.from(), medium = me.row?.medium, up = me.pos.y - (site.groundAt(me.pos.x, me.pos.z) ?? me.pos.y)
    const flying = medium === 'air' && !me.state.grounded && up > 2, on = road && medium !== 'water' && !flying ? road : null
    const px = on?.x ?? x, pz = on ? -on.y : z
    setMode(me.id, { at: { x: px, y: (site.groundAt(px, pz) ?? 0) + (flying ? Math.max(30, up) : 1), z: pz }, yaw: on ? Math.PI / 2 - on.heading : from.yaw, vel: flying ? from.vel : { x: 0, y: 0, z: 0 } }, false)
    openMap(false)
    return true
  }
  if (!drive.on) setDrive(true)
  if (!drive.car) return false
  let px = x, pz = z, yaw = drive.car.yaw, onRoad = !!road
  if (road) { px = road.x; pz = -road.y; yaw = -road.heading }
  else {
    const near = besideRoad(x, z)
    if (near) { px = near.x; pz = near.z; yaw = near.yaw; onRoad = near.d < 30 }
  }
  drive.car.place(px, pz, yaw)
  drive.yaw = 0
  drive.pitch = 0
  drive.snapCam = true
  openMap(false)
  toast(onRoad ? 'Moved to the road' : 'Moved here', 'ok', 1600)
  return true
}
/**
 * Go to a search result.
 *
 * Rich, 2026-09-26: "picking the address flies you to it." Which is what happens on foot or in
 * the air. Driving, flying the camera away from the car would be a worse answer than moving the
 * car, so the car goes instead — and it goes to the nearest ROAD, using the same gradient step as
 * `driveHere`, because a house's centroid is the middle of a building and nobody parks there.
 */
function gotoHit(h: { label: string; x: number; z: number; kind: string }) {
  if (!site) return
  const g = site.groundAt(h.x, h.z) ?? 0
  if (drive.on && drive.car) {
    const to = besideRoad(h.x, h.z) ?? { x: h.x, z: h.z, yaw: drive.car.yaw }
    drive.car.place(to.x, to.z, to.yaw)
    drive.yaw = 0
    drive.pitch = 0
    toast(`${h.label}, on the road`, 'ok', 2200)
    return
  }
  if (me?.held && me.id) {
    setMode(me.id, { at: { x: h.x, y: g + 1, z: h.z }, yaw: me.from().yaw, vel: { x: 0, y: 0, z: 0 } }, false)
    toast(h.label, 'ok', 2200)
    return
  }
  // in the air: stand off and look down at it, far enough to see the thing and its surroundings
  const back = h.kind === 'road' ? 220 : 90
  const up = h.kind === 'road' ? 140 : 55
  camera.position.set(h.x - back * 0.55, g + up, h.z + back * 0.83)
  orbit.target.set(h.x, g + 2, h.z)
  orbit.update()
  toast(h.label, 'ok', 2200)
}

function pick(e: PointerEvent): boolean {
  if (!site) return false
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera)
  const hit = ray.intersectObjects([...site.layers.structures.children, ...site.layers.markers.children], true)[0]
  if (!hit) return false
  const st = hit.object.userData.structure as Structure | undefined
  const c = hit.object.userData.crossing as Crossing | undefined
  if (st) toast(describe(st), 'info', 6000)
  else if (c) toast(`${c.kind ?? 'way'} ${c.name ?? ''} crosses ${c.relation} us at ${c.s.toFixed(0)} m${c.inferred ? ' (inferred from OSM)' : ''}`, 'info', 6000)
  else return false
  return true
}

// ---------------------------------------------------------------------------------------------
// frame loop
const clock = new THREE.Clock()
const up = new THREE.Vector3(0, 1, 0)
/** the chase camera's own up: the horizon on a road, the car's roof through a loop (CHASE_ROLL) */
const chaseUp = new THREE.Vector3(0, 1, 0)
const viewDir = new THREE.Vector3()
/** the car's ground velocity this frame, for the world's travel cone (scene.updateNear) */
const carVel = new THREE.Vector3()
/**
 * STANDING WATER, 0 … 1: rises with the rain as fast as the wet film does and drains much more
 * slowly, so the pools are what is left on the street after the rain (Rich, 2026-10-29: "don't need
 * puddles on a sunny day, but could definitely use the effect during drying after a storm").
 */
let puddleLevel = 0
let puddleAt = NaN
// The camera's ears. Reused rather than allocated, because this is every frame.
const earDir = new THREE.Vector3()
const earUp = new THREE.Vector3()
const UP_LOCAL = new THREE.Vector3(0, 1, 0)
/**
 * THE FRAME GOVERNOR. The frame's cost, just measured (its own CPU plus the builders' off-frame
 * slices), against STREAM_TARGET_MS. The builders' budgets (world/streamscale.ts) are scaled to
 * the HEADROOM: what the frame costs without them, taken from the target, over what they would
 * spend at full scale. A hunt — halve when over, creep up when under — oscillated: twenty-five good
 * frames took the scale back to 1, the grass took its 4 ms on top of a 10 ms frame, and the next
 * frame halved it again. `governor` is what a probe reads.
 */
const lodVP = new THREE.Matrix4()
const governor = { cpuMs: 0, scale: 1, over: 0, headroom: 0, idle: 0 }
/**
 * What the last frame's CPU went on, by section of `frame()`, ms. A dozen clock reads a frame,
 * so it is always on; `apex.framePerf` reads it, and `site.nearPerf` splits `world` further.
 */
const framePerf: Record<string, number> = { weapons: 0, traffic: 0, game: 0, waypoint: 0, physics: 0, dents: 0, sky: 0, world: 0, map: 0, shading: 0, render: 0, sound: 0, offFrame: 0 }
let fpLast = 0
const fpMark = (k: string) => {
  const n = performance.now()
  framePerf[k] = n - fpLast
  fpLast = n
}
function governFrame(cpuMs: number, budgetedMs: number, gapMs: number): void {
  governor.cpuMs = cpuMs
  setFrameIdle(easeIdle(frameIdle, gapMs, cpuMs - budgetedMs))
  governor.idle = frameIdle
  if (T.STREAM_GOVERNOR <= 0) {
    if (streamScale !== 1) setStreamScale(1)
    governor.scale = 1
    return
  }
  const target = Math.max(1, T.STREAM_TARGET_MS)
  if (cpuMs > target) governor.over++
  // what the builders could spend at full scale: the tree pump and one grading slice
  const full = Math.max(1, T.TREE_PLANT_BUDGET_MS + T.STREAM_BUDGET_MS)
  const fixed = Math.max(0, cpuMs - budgetedMs)
  const headroom = target - fixed
  governor.headroom = headroom
  const want = Math.min(1, Math.max(T.STREAM_SCALE_MIN, headroom / full))
  // eased, so one odd frame does not swing it; down faster than up
  const k = streamScale + (want - streamScale) * (want < streamScale ? 0.5 : 0.15)
  setStreamScale(k)
  governor.scale = streamScale
}
/** the simulated instant the sky was last built for; 20 s of world time is well under a degree of sun */
let lastSkyMs = -1e15
let lastSkyReal = -1e15
function frame() {
  const real = clock.getDelta()
  const dt = Math.min(0.1, real)
  /*
   * THE INPUT, ONCE. Keys and the pad are polled here (the keyboard's hotkeys arrive by event, see
   * the keydown handler); while the menu is up it gets the edges and the world gets nothing.
   */
  input.poll(dt)
  if (finishView.open) finishView.handle(input.ui)
  else if (menu.open) menu.handle(input.ui)
  else if (minimap?.open) {
    minimap.handle(input, dt)
    // the pad button that opened it shuts it; on foot that is a trigger, which zooms once it is open, and B shuts it
    if (minimap.open && input.padConnected && [...(settings.data.pad.map ?? []), ...(padTaken('b13') ? [] : ['b13'])].some((b) => input.gamepad.pressed(b))) openMap(false)
  } else if (input.ui.pause) pause()
  handsOn()
  if (!menu.open && !finishView.open && !minimap?.open) {
    // a button that is a blow in a fight, or a helicopter's pedal, is not also the headlights or the missile
    const scheme = me?.held ? me.row?.scheme ?? null : null, afoot = !!me?.held && me.afoot, own = new Set([...input.ownPad(scheme, handsUp(), afoot), ...beastPad()])
    for (const a of PAD_HOTKEYS) if (a === 'airLights' || a === 'airRocket' ? !!scheme && !afoot && !(a === 'airRocket' && beast()) && SCHEME_ACTIONS[scheme].includes(a) && input.padHotkey(a) : input.padHotkey(a, own)) { hotkey(a); if (a === 'drive') swapPress((settings.data.pad.drive ?? []).find((b) => input.isDown(b)) ?? '') }
    tickSwap(real)
    tickDoor(real)
    tickGear(real)
    // the D-pad is the game's (api.ui.on); under it, what a game has whose program bound nothing
    if (!paused) for (const b of input.game()) {
      if (ownMenu.open) { ownMenu.press(b); continue }
      if (game?.menus.press(b) || menu.open) continue
      if (b === 'down' && game && me?.afoot && powers.choosesSpell) powers.hands({ cast: false, nextSpell: true, nextWeapon: false, fire: false }, camera, field)
      // and under that, down is the whole map, left and right the vehicle before and the next, as Tab does (Rich, 2026-12-28)
      else if (b === 'down' && !padTaken('b13')) { if (minimap) { openMap(true); break } }
      else if ((b === 'left' || b === 'right') && mayPick() && !padTaken(b === 'left' ? 'b14' : 'b15')) { hotkey('drive', b === 'left'); swapPress(b === 'left' ? 'b14' : 'b15') }
    }
  } else { door.drop(); swap.drop(); gearHold.drop(); input.claim('door', null); input.claim('gear', null); if (!minimap?.open) holdSign.show(0, '') }
  // the frame's own clock, for the performance panel: `real` is the gap between frames, and the
  // work we do inside this function is measured separately so the two can be compared
  const cpu0 = performance.now()
  fpLast = cpu0
  // the adaptive near-tree budget's clock: `dt` is the frame gap, capped, and the loop ignores a
  // zero or non-finite delta (a tab that was hidden) so a stall cannot slam the trim
  TREE_BUDGET.frame(dt * 1000)
  /*
   * The physics world, once a frame.
   *
   * The eye is the CAR when there is one, not the camera: the tiles have to be solid where the
   * wheels are, and the chase camera sits eight metres behind and four above, which at the edge of
   * the radius is the difference between ground and a hole. One frame of lag on tile placement is
   * nothing at 180 m; one tile of lag under the car is the car falling through the world.
   *
   * `real`, not `dt`: the accumulator inside the physics world does its own capping, and handing it
   * an already-capped delta would make the simulation quietly run slow through every hitch.
   */
  if (missiles && !paused) missiles.tick(dt)
  if (rig.on && !paused && drive.on) rig.tickFire(dt)
  tickArm(dt)
  if (!paused && !menu.open && drive.on && !inBare() && (input.held('gun') || radHold.gun)) fireGun(dt)
  if (!paused && !menu.open && !drive.on && me?.held && (me.row?.guns || me.row?.rockets)) { showAirGuns(); if (input.held('airFire')) fireAirGuns(dt) }
  if (gun && !paused) gun.tick(dt)
  fpMark('weapons')
  // the traffic steps before the physics, so its bodies are where the cars are when the player hits one
  if (traffic && !paused) {
    // the density knob, fed every frame; the layer applies it on a throttle, not per frame
    traffic.setWorldDensity(T.TRAFFIC_DENSITY)
    // the drivers see the player: where he is and how fast, in the site frame
    if (drive.on && drive.car) {
      const c = drive.car
      const sp = c.speed
      traffic.player = { x: c.pos.x, y: -c.pos.z, vx: c.forward.x * sp, vy: -c.forward.z * sp, length: 4.6 }
    } else if (me?.id) traffic.player = me.state.grounded && me.row?.medium !== 'water' ? { x: me.pos.x, y: -me.pos.z, vx: me.vel.x, vy: -me.vel.z, length: Math.max(1, (me.row?.body.radius ?? 0.5) * 2.4), afoot: me.row?.scheme === 'foot' } : null
    else traffic.player = null
    traffic.people = people.afoot(playerBody())
    traffic.tick(real, camera.position)
  }
  if (!paused) tickLoose(real)
  fpMark('traffic')
  if (turned.length) tickTurned()
  if (!paused) tickPassersby(real)
  if (people.crowd && !paused) {
    if (powers.armed && currentMode() && !menu.open && !finishView.open) {
      const foot = !!me?.held && me.row?.scheme === 'foot'
      // a vehicle's shoulder buttons are its own, and so is the click that rolls a plane: they do not also change what is in the hand
      const own = new Set([...input.ownPad(me?.held ? me.row?.scheme : null, handsUp(), !!me?.held && me.afoot), ...beastPad()])
      if (!foot) for (const a of ['fire', 'gun'] as const) for (const b of input.pad[a] ?? []) own.add(b)
      powers.hands({ cast: input.tapped('cast', own), nextSpell: input.tapped('nextSpell', own), nextWeapon: input.tapped('nextWeapon', own), fire: foot && powers.trigger && (mouseFists.down || input.held('strike')) }, camera, field)
    }
    const who = playerBody()
    if (people.crowd) people.crowd.dodges = T.PEOPLE_DODGE
    people.step(real, who, camera.position, passing())
    powers.step(dt, who)
  }
  fpMark('people')
  if (game && !paused) {
    // never more than a tenth of a second at once: a hitch, or a while in another tab, is not time that was played
    game.tick(dt)
    showGame()
    if (game.error) { toast(`program: ${game.error}`, 'warn', 8000); game = null }
  }
  updateObjective()
  fpMark('game')
  // the waypoint arrow, from wherever the player is and whichever way they face
  if (site && currentMode()) {
    const here = playerPos(), at = { x: here.x, y: -here.z }
    const mine = minimap?.waypoint
    const want: Waypoint | null = mine ? { ...mine, text: 'The place you marked' } : (programWaypoint ?? raceWaypoint(at))
    const now = gameHud.current
    if (want?.x !== now?.x || want?.y !== now?.y || want?.text !== now?.text) gameHud.setWaypoint(want)
    // from the camera's heading, not the car's: twist the camera round the car and the arrow turns with it
    if (want) {
      const look = camera.getWorldDirection(new THREE.Vector3())
      gameHud.point(at.x, at.y, Math.atan2(-look.z, look.x), minimap?.nav?.left ?? null, settings.data.units)
    }
  } else if (gameHud.current) {
    gameHud.setWaypoint(null)
  }
  gameHud.tick()
  fpMark('waypoint')
  if (physics && !paused) {
    keepFirm(real)
    // the tiles ahead first: the car's own velocity, STREAM_LEAD_S of travel out
    const c = drive.car
    const leadS = Math.min(2, T.STREAM_LEAD_S)
    const lead = me?.held ? { x: me.pos.x + me.vel.x * leadS, z: me.pos.z + me.vel.z * leadS }
      : c && drive.on ? { x: c.pos.x + c.forward.x * c.speed * leadS, z: c.pos.z + c.forward.z * c.speed * leadS } : undefined
    // nobody at the wheel: it rolls to a stop, and then it is parked
    if (!drive.on && coasting > 0 && c instanceof RapierCar) {
      coasting -= dt
      c.tick(dt, { throttle: 0, brake: 0, steer: 0, handbrake: true })
      if (coasting <= 0 || (coasting < 5 && Math.abs(c.speed) < 0.15)) { coasting = 0; c.park(true) }
    }
    physics.update(me?.id ? me.pos : c?.pos ?? camera.position, real, lead)
  }
  if (site && !paused) { site.interiors.on = T.DOORS > 0.5; site.interiors.update(Math.min(dt, 0.1), atTheDoor(), standingAbout(), physics, peopleAtDoors()) }
  fpMark('physics')
  // the dents the steps just made, to the GPU — a couple of meshes a frame, the rest wait a frame
  flushDents()
  fpMark('dents')
  // the world's clock, and the light that follows from it. applySky is cheap (no geometry), so it
  // runs whenever the sun has moved enough to see — a degree of elevation is about four minutes of
  // a real day, and far less than that at a high TIME_RATE.
  // a preset transition in flight, on REAL seconds: TIME_RATE is itself a knob a preset may tween,
  // and driving the animator off simulated time makes a transition that speeds up as it changes
  // the clock it is being measured against
  // the same cost as dragging a slider, and only while a transition is in flight
  if (!paused && presets?.tick(real)) onTuneChange()
  worldClock.rate = T.TIME_RATE
  worldClock.tick(real) // real time, not the capped physics step: the sun does not care about hitches
  /*
   * THE SKY, AT ANY TIME RATE.
   *
   * The cheap half runs whenever the simulated clock has moved twenty seconds, so at 3600x the sun
   * slides across the sky continuously. The environment MAP is a PMREM render, and it is allowed
   * at most an eighth of real time: `envCostMs` is measured, so this is the same rule on Rich's
   * GPU (a rebuild every few frames) and on a software rasteriser (a rebuild every second or two)
   * without a constant that means different things on each. Before this, twenty simulated seconds
   * arrived every five real milliseconds at 3600x, the map was rebuilt every frame, and the tab
   * stopped drawing entirely -- measured at 0 frames in 5 s.
   */
  const nowReal = performance.now()
  // the lamps are counted a frame after they light: a jump into the night had its town glow twenty seconds late
  if (weather.tick(weatherMs(), real, camera.position.x, camera.position.z, nowReal / 1000)) {
    site?.setWeather(fallingOf(weather.air), lookOf(weather.air, weather.grey))
    clouds.setAir(weather.air, weather.cells, camera.position.x, camera.position.z)
  }
  site?.setFalling(fallingAt(weather.air, weather.cells, camera.position.x, camera.position.z, Math.max(0, camera.position.y - clouds.ground)))
  if (!paused) {
    tickBreeze(weather.air, real)
    lightning.tick(real, clouds.on ? weather.cells : [], { camera, height: innerHeight, ground: clouds.ground, visibility: weather.air.visibility, clouds, sfx: thunderer, much: T.LIGHTNING, soft: calm.matches })
  }
  const weatherMoved = Math.abs(weather.grey - weatherShown.grey) > 0.012 || Math.abs(Math.log(weather.air.visibility / weatherShown.visibility)) > 0.04
  if (site?.weatherBlending() || weatherMoved || Math.abs(openAbove() - skyOpen) > 0.03 || skyMoved(skyKm, eyeKm()) || Math.abs(worldClock.ms - lastSkyMs) > 20000 || (skyNight > 0 && Math.abs(townGlow() - skyTown) > 0.08)) {
    lastSkyMs = worldClock.ms
    applySky(season, false)
  }
  if (envDue && nowReal - lastSkyReal > Math.max(120, envCostMs * 8)) {
    lastSkyReal = nowReal
    envDue = false
    skyEnvironment()
  }
  fpMark('sky')
  if (site && drive.on && drive.car) {
    const car = drive.car
    // keys and the pad are read fresh each frame; the phone pads have already set throttle/brake/steer
    const padT = drive.input.throttle, padB = drive.input.brake
    {
      const r = input.drive()
      drive.input.throttle = Math.max(padT, r.throttle)
      drive.input.brake = Math.max(padB, r.brake)
      const tilt = matchMedia('(pointer: coarse)').matches ? Math.max(-1, Math.min(1, (tiltGamma - tiltZero) / 28)) : 0
      drive.input.steer = THREE.MathUtils.clamp(r.steer || drive.steerKey || tilt, -1, 1)
      drive.input.handbrake = r.handbrake
    }
    // the test rig's hands on the wheel, over whatever the keys said
    if (rig.on && !paused) rig.drive(car, drive.input, dt)
    // the mounts follow the camera's look-around, within their limits
    if (!paused) aimTurrets(dt)
    // fixed-step sim at 120 Hz like stuntin, so speed does not depend on the frame rate
    if (!paused) carHooks(car, dt)
    if (!paused) for (let acc = dt; acc > 0; acc -= 1 / 120) car.tick(Math.min(acc, 1 / 120), drive.input)
    if (!paused) { carRidden?.after(dt); carRolled += car.speed * dt; carMove?.({ phase: carRolled, steer: drive.input.steer * 0.45, effort: drive.input.throttle, wheels: car instanceof RapierCar ? car.wheels : null, rider: !drive.cockpit }, dt) }
    /*
     * ON A STUNT FIXTURE, THE TRACK DECIDES WHICH WAY IS DOWN.
     *
     * A ray-cast vehicle feels the road along its own down axis, so a level car cannot feel a loop
     * that has stood up in front of it — it drove straight through (Rich, 2026-09-29). Turn the
     * body to face the surface and the rays point into it, the suspension loads, and the wheels
     * carry the car round. Nothing happens anywhere else: `nearestPose` answers null off a fixture,
     * and on the flat run-in the correction is zero because the surface already agrees with gravity.
     */
    if (!paused) holdToTrack(car, dt)
    drive.input.throttle = padT
    drive.input.brake = padB
    // Site metres — x east, y north, z up — not three's axes. The conversion happens here, once.
    if (playerEngine) {
      Transform.x[playerEngine] = car.pos.x
      Transform.y[playerEngine] = -car.pos.z
      Transform.z[playerEngine] = car.pos.y
      engineSound.syncFromCar(playerEngine, car, drive.input.throttle, dt)
    }
    /*
     * THE TYRES, by what the car is doing: how far past the grip the corner is, how fast it really slides, wheels
     * spinning or locked, on what, how wet, how heavy. tyres.ts turns it into sound. The arcade car has no
     * wheels that spin, and its `slip` is all it says.
     */
    {
      const st = (car as { state?: { slip: number; wheelslip: number; slide: number; grounded: number; event: string } }).state, f = heardCar
      f.speed = car.speed
      f.slide = st?.slide ?? car.slide
      f.slip = st?.slip ?? (car as { slip?: number }).slip ?? 0
      f.spin = st?.wheelslip ?? 0
      f.lock = lockOf(drive.input.brake, drive.input.handbrake, car.speed)
      f.down = (st?.grounded ?? 4) / 4
      f.landed = st?.event === 'land'
      f.ground = groundKind(site, car.pos.x, car.pos.z)
      f.wet = site.weather.wetness
      f.tonnes = ((playerVehicle ?? defaultVehicle('hero-car')).spec.mass ?? 1400) / 1000
      f.sounds = playerVehicle?.sounds
      f.bike = carId !== 'drive' && /motorcycle/.test(carId)
      f.at.x = car.pos.x; f.at.y = car.pos.y; f.at.z = car.pos.z
      carSounds.tick(dt, paused ? null : f)
    }
    /*
     * WHICH WAY IS UP FOR THE CAMERA. Rich, 2026-09-29, first time round the loop: *"when the car
     * went upside down the camera stayed right side up and I got disoriented and drove off the
     * loop."* So the camera's up follows the CAR's up — `CHASE_ROLL` of it, smoothed by
     * `CHASE_ROLL_LAG` — and the rig is built in that frame: behind the car along its own floor,
     * above it along its own roof. At 0 the old horizon-locked camera is back. The blend passes
     * through zero length half way to inverted at 0.5, so a degenerate blend keeps the last frame's.
     */
    const carUp = car.right.clone().cross(car.forward).normalize()
    const wantUp = up.clone().lerp(carUp, T.CHASE_ROLL)
    if (wantUp.lengthSq() > 1e-4) chaseUp.lerp(wantUp.normalize(), 1 - Math.exp(-T.CHASE_ROLL_LAG * dt)).normalize()
    camera.up.copy(chaseUp)
    /*
     * THE RIGHT STICK LOOKS ROUND THE CAR AND LETS GO. Rich, 2026-09-30: *"right stick should be
     * view pan, but lock on car, not in front of car like current with the mouse, and releasing
     * the stick should return the view direction back to default."* So the stick's deflection is
     * a yaw (a full push is most of the way round) and a pitch, eased toward with a short lag,
     * and eased back to zero when the stick is centred — on top of the mouse's own drag, which
     * stays where it was put. The camera's aim moves from the road ahead to the car itself as
     * the stick comes off centre (below), which is the "lock on car" half.
     */
    if (!paused) {
      const look = input.look()
      // a gun out of the window: the look is the aim, and stays where it is put
      if (armNow.out) {
        drive.yaw += drive.stickYaw - (look.active ? look.x * 2.3 * dt : 0)
        drive.pitch = THREE.MathUtils.clamp(drive.pitch + drive.stickPitch + (look.active ? look.y * 1.5 * dt : 0), -upLimit(), 0.5)
        drive.stickYaw = drive.stickPitch = 0
      }
      const wantYaw = look.active && !armNow.out ? -look.x * Math.PI * 0.85 : 0
      const wantPitch = look.active && !armNow.out ? look.y * (look.y < 0 && !drive.cockpit ? upLimit() : 0.6) : 0
      const k = 1 - Math.exp(-(look.active ? 14 : 6) * dt)
      drive.stickYaw += (wantYaw - drive.stickYaw) * k
      drive.stickPitch += (wantPitch - drive.stickPitch) * k
      if (Math.abs(drive.stickYaw) < 1e-3) drive.stickYaw = 0
      if (Math.abs(drive.stickPitch) < 1e-3) drive.stickPitch = 0
    }
    // and the mouse's own look comes home once the car has driven on (looksettle.ts)
    if (!paused) settleLook(drive, dt, car.speed, dragging || armNow.out, T.LOOK_RETURN_M, T.LOOK_RETURN_RATE)
    const lookYaw = drive.yaw + drive.stickYaw
    const lookPitch = Math.max(-0.8, Math.min(0.8, drive.pitch + drive.stickPitch))
    // chase camera: behind and above, looking over the bonnet; drag adds a look-around yaw
    const own = carId === 'drive' ? null : modeRow(carId).camera, far = { back: own ? own.back / 7.5 : 1, up: own ? own.up / 2.6 : 1 }
    if (drive.cockpit) {
      // cockpit: eye at the driver's head, looking down the nose (stuntin's C view); drive.yaw/pitch look around.
      // NO EARLY RETURN HERE. It used to `return` out of frame(), which skipped everything below —
      // site.updateNear (the grass, the trees, the tile stream and the grading pump all take the
      // eye from it) and the minimap. Pressing C stopped the world (Rich, 2026-09-26): the frames
      // kept coming, but nothing was ever told where the camera had got to.
      // the head sits in the car, so it is the car's up — COCKPIT_ROLL of it — that lifts it off the seat
      const headUp = up.clone().lerp(carUp, T.COCKPIT_ROLL).normalize()
      const eye = car.pos.clone().add(headUp.clone().multiplyScalar(T.COCKPIT_EYE_UP)).add(car.forward.clone().multiplyScalar(T.COCKPIT_EYE_FWD))
      if (own) eye.copy(car.mesh.position).addScaledVector(headUp, own.eye[1]).addScaledVector(car.forward, own.eye[0])
      camera.position.copy(eye)
      camera.up.copy(headUp)
      const ahead = car.forward.clone().applyAxisAngle(headUp, lookYaw)
      camera.lookAt(eye.clone().add(ahead.multiplyScalar(30)).add(headUp.multiplyScalar(-Math.tan(lookPitch) * 30 + T.COCKPIT_LOOK_UP)))
    } else {
      const back = car.forward.clone().applyAxisAngle(chaseUp, lookYaw).multiplyScalar(-T.CHASE_BACK * far.back)
      const { height, tilt } = chaseLook(lookPitch, T.CHASE_UP * far.up)
      const want = car.pos.clone().add(back).add(chaseUp.clone().multiplyScalar(height))
      // the ground clamp is for a camera under the road, which only means something while up is up
      const gy = chaseUp.y > 0.5 ? site.groundAt(want.x, want.z, car.pos.y) : null
      if (gy !== null && want.y < gy + 1.2) want.y = gy + 1.2
      // a gun out of the window: in close over the roof, looking where it points
      const aim = THREE.MathUtils.smoothstep(armOut.k, 0, 1), sight = car.forward.clone().applyAxisAngle(chaseUp, lookYaw)
      if (aim > 0) {
        const p = -THREE.MathUtils.clamp(lookPitch, -upLimit(), 0.5)
        sight.multiplyScalar(Math.cos(p)).addScaledVector(chaseUp, Math.sin(p))
        want.lerp(car.pos.clone().addScaledVector(sight, -4.6).addScaledVector(chaseUp, (playerVehicle?.spec.height ?? 1.5) + 0.75).addScaledVector(car.right, -0.35), aim)
      }
      camera.position.lerp(want, drive.snapCam ? 1 : 1 - Math.exp(-(T.CHASE_LAG + aim * 12) * dt))
      // however it got there: never under the road, and never under the car
      const over = camera.position.clone().sub(car.pos).dot(chaseUp), under = Math.min(LOWEST, T.CHASE_UP) - over
      if (under > 0) camera.position.addScaledVector(chaseUp, under)
      const floor = chaseUp.y > 0.5 ? site.groundAt(camera.position.x, camera.position.z, car.pos.y) : null
      if (floor !== null && camera.position.y < floor + 0.6) camera.position.y = floor + 0.6
      drive.snapCam = false
      // the aim: the road ahead, or the car itself as the stick turns the view off the nose
      const onCar = Math.min(1, Math.abs(drive.stickYaw) / 0.35)
      const target = car.pos.clone().add(car.forward.clone().multiplyScalar(T.CHASE_LOOK_AHEAD * (1 - onCar))).add(chaseUp.clone().multiplyScalar(1.0))
      if (tilt > 0) tiltUp(camera.position, target, chaseUp, tilt)
      if (aim > 0) { const m = target.distanceTo(camera.position); target.lerp(camera.position.clone().addScaledVector(sight, m), aim) }
      camera.lookAt(target)
    }
    if (car.event === 'bump') { input.haptics.rumble(0.45, 0.3, 120) }
    // the pad buzzes on the grass, quietly, the way the wheel would
    if (car.onGrass && Math.abs(car.speed) > 3) input.haptics.rumble(0.04, 0.22, 80)
    // what road is this? The name comes from the same station grid the car stands on, so the
    // readout and the physics can never disagree about which road you are on (Rich, 2026-09-26).
    const on = T.HUD_ROAD_NAME > 0 ? site.roadAt(car.pos.x, car.pos.z, car.pos.y) : null
    const road = on ? (on.ref && on.name ? `${on.name} (${on.ref})` : on.name ?? on.ref ?? null) : null
    // Elevation and heading (Rich, 2026-09-27: "the ground elevation (e.g. 121 feet) and heading
    // (e.g. e/ne) at the current position of the car").
    //
    // The number is real rather than decorative: the road-band DEM is NAVD88 metres and the bake
    // anchors the frame at h = 0, so world Y IS height above the vertical datum. Feet, because
    // the line already reads in mph. It follows the GROUND under the car, not the car body, so
    // it does not jump when you land.
    //
    // Heading is a true bearing. World is (east, up, −north), so north is −z and the bearing is
    // atan2(east, north) — not atan2 of the raw x and z, which would read 90° out.
    let tele = ''
    const gy = site.groundAt(car.pos.x, car.pos.z, car.pos.y)
    const brg = (Math.atan2(car.forward.x, -car.forward.z) * (180 / Math.PI) + 360) % 360
    if (T.HUD_TELEMETRY > 0) {
      const ft = Math.round((gy ?? car.pos.y) * 3.28084)
      const pt = COMPASS[Math.round(brg / 22.5) % 16]
      tele = ` · ${ft} ft · ${pt} ${brg.toFixed(0).padStart(3, '0')}°`
    }
    ui.setPos(`${(Math.abs(car.speed) * 2.237).toFixed(0)} mph · ${car.onGrass ? 'grass' : 'pavement'}${Math.abs(car.slide) > 1 ? ' · sliding' : ''}${road ? ` · ${road}` : ''}${tele}`)
    // the game's dashboard: the same numbers, drawn for a player (ui/gamehud.ts)
    if (gameHud.visible) {
      const dtn = engineSound.drivetrain
      const tags: string[] = []
      if (car.onGrass) tags.push('grass')
      if (Math.abs(car.slide) > 1) tags.push('sliding')
      for (const g of carRidden?.gauges() ?? []) tags.push(`${g.label} ${g.value}`)
      gameHud.setTelemetry({
        speed: car.speed,
        units: settings.data.units,
        gear: playerEngine ? dtn.gear + 1 : null,
        rpm: playerEngine ? dtn.rpm : null,
        redline: playerEngine ? dtn.spec.redlineRpm : null,
        heading: brg,
        road,
        elevation: gy ?? car.pos.y,
        air: false,
        afoot: false,
        tags,
        icon: modeIcon(carId, modeRow(carId)),
        craft: modeRow(carId).name,
        only: modeRow(carId).hud,
      })
    }

  } else if (site && me?.held && me.row) {
    const row = me.row
    const want = input.intent(row.scheme, me.afoot)
    // the phone's pads are the same hands
    want.fwd = THREE.MathUtils.clamp(want.fwd + drive.input.throttle - drive.input.brake, -1, 1)
    want.side = THREE.MathUtils.clamp(want.side + drive.steerKey, -1, 1)
    want.lift = THREE.MathUtils.clamp(want.lift + move.up, -1, 1)
    const look = input.look()
    if (look.active && !paused) me.lookBy(look.x * 2.6 * dt, -look.y * 1.9 * dt)
    if (row.animal && !paused) tickBeast(dt, want)
    if (row.scheme === 'foot' && !paused) people.hands(dt, want, fistsNow(), me)
    me.update(dt, want, !paused && !firm.held)
    if (me.state.bump > 2 && !paused) input.haptics.rumble(Math.min(0.7, me.state.bump / 12), 0.3, 120)
    const r = me.readout()
    const air = row.medium === 'air' && !r.grounded
    const on = air || T.HUD_ROAD_NAME <= 0 ? null : site.roadAt(me.pos.x, me.pos.z, me.pos.y)
    const road = on ? (on.name ?? on.ref ?? null) : null
    ui.setPos(`${r.name} · ${(r.speed * 2.237).toFixed(0)} mph${air ? ` · ${r.altitude.toFixed(0)} m up` : ''}${r.stalled ? ' · STALLED' : ''}${road ? ` · ${road}` : ''}`)
    if (gameHud.visible) {
      gameHud.setTelemetry({
        speed: r.speed, units: settings.data.units, gear: null, rpm: null, redline: null,
        heading: ((me.from().yaw * 180) / Math.PI + 720) % 360,
        road, elevation: me.pos.y, air, afoot: row.scheme === 'foot', tags: [...(r.stalled ? ['stalled'] : []), ...(me.state.lit && me.row.roar ? ['afterburner'] : []), ...me.gauges().map((g) => `${g.label} ${g.value}`)], icon: modeIcon(me.id, row), craft: r.name, only: row.hud,
      })
    }
  } else {
    // the pad's sticks on the free camera: the left one moves it, the right one looks
    const pf = input.fly()
    padMove.fwd = pf.fwd
    padMove.side = pf.side
    padMove.up = pf.up
    if (pf.lookYaw || pf.lookPitch) fly?.look(-pf.lookYaw * 2.4 * dt, -pf.lookPitch * 1.8 * dt)
    if (!paused) fly?.update(dt)
    if (!paused) applyMove(dt)
    orbit.update()
    ui.setPos('')
    if (gameHud.visible) gameHud.setTelemetry(null)
  }
  placeArm()
  if (seatChange.t < 1) {
    // from where the view was to where the seat, or the pavement, has it
    seatChange.t = Math.min(1, seatChange.t + real / 0.55)
    const k = 1 - THREE.MathUtils.smootherstep(seatChange.t, 0, 1)
    if (seatChange.p.distanceTo(camera.position) < 40) { camera.position.lerp(seatChange.p, k); camera.quaternion.slerp(seatChange.q, k) }
  }
  {
    // speed: the view, and a jet's own noise. Before the ears are placed and after the camera is
    const on = me?.held && me.row ? me : null, car = drive.on ? drive.car : null, still = paused || menu.open
    const at = on ? on.pos : car?.pos, v = on ? on.vel.length() : car ? Math.abs(car.speed) : 0
    const floor = at && v > 60 ? site?.groundAt(at.x, at.z, at.y) ?? at.y : at?.y ?? 0
    if (!paused) feel.step(dt, at ? { speed: v, boost: !!on?.state.lit, height: at.y - floor } : null, calm.matches)
    feel.apply(camera, still)
    const roar = on?.row?.roar ?? null
    sfx.roar(paused ? null : roar, on?.state.lever ?? 0, !!on?.state.lit)
  }
  if (site && me) {
    if (!paused) { heaps.step(dt, (h) => sfx.play('step.dirt', { at: h, gain: 0.3, rate: 0.75, ref: 4 })); heapsMesh.show(heaps.list) }
    left.tick(paused ? 0 : dt, camera.position, (l, d) => me!.pose(l, d), me.around, heavies)
    const hull = me.held ? me.row?.motion : null, boat = hull?.model === 'boat' ? { s: me.state, m: hull, line: site.waterAt(me.pos.x, me.pos.z)?.y ?? me.pos.y } : null
    wake.tick(paused ? 0 : dt, boat)
    boatSound.tick(dt, paused ? null : boat, !me.row?.engine)
    tickRideSounds(dt)
    if (!paused) {
      const p = playerPos()
      moorings.tick(p, T.MOORED_BOATS, () => mooredKinds(mayRide), performance.now())
      tickPlaced()
    }
    tickStreetCars(paused ? 0 : dt)
    tickRide()
  }
  /*
   * WHERE THE ENGINE IS, from wherever the camera ended up.
   *
   * AFTER the mode branches, not inside the driving one. The car keeps existing when you fly away
   * from it, and it used to keep sounding exactly as it did the instant you left — frozen at the
   * last listener position, so walking or flying a hundred metres away changed nothing (Rich,
   * 2026-09-27: "it just keeps the audio for the engine where you were last driving"). The engine
   * is a thing in the world; the ears belong to whoever is looking, in every mode.
   *
   * After, also, because the camera is PLACED by those branches. Voicing before they run pans
   * every frame to where you were looking last frame, which is inaudible as anything but a vague
   * sense that the audio lags.
   *
   * Site metres, x east, y north, z up. Three's world is (east, up, −north), so y = −z and z = y
   * — the same conversion Transform gets, applied to a direction as well as a point. The up
   * vector comes off the quaternion rather than being assumed to be world up: the game does not
   * roll today, and a camera that does is then right for free.
   */
  camera.getWorldDirection(earDir)
  earUp.copy(UP_LOCAL).applyQuaternion(camera.quaternion)
  // the effects hear from the camera too, in three's frame — no conversion, the impacts are in it
  const soundFrom = performance.now()
  sfx.setListener(camera.position, earDir, earUp)
  tickWorldSounds(dt)
  tickPassing(dt)
  if (!(drive.on && drive.car)) carSounds.tick(dt, null)
  // (a part of 'world')
  framePerf.sound = performance.now() - soundFrom
  tickEngine(dt)
  if (playerEngine) {
    engineSound.update(actors.world, {
      position: { x: camera.position.x, y: -camera.position.z, z: camera.position.y },
      forward: { x: earDir.x, y: -earDir.z, z: earDir.y },
      up: { x: earUp.x, y: -earUp.z, z: earUp.y },
    })
  }
  if (raceWorld) {
    /*
     * THE PLAYER'S POSITION IN SITE METRES. `drive.car.pos` and the camera are both three vectors —
     * x east, y up, z SOUTH — and every course is authored with y north. One conversion, here.
     */
    const p = playerPos()
    const out = raceWorld.tick({ x: p.x, y: -p.z }, dt)
    if (out.banner && out.banner !== lastRaceBanner) {
      lastRaceBanner = out.banner
      status(out.banner)
    }
    if (!out.banner) lastRaceBanner = null
  }
  if (site) {
    // the canopy overhead changes as you drive; the light under it follows, smoothed
    const eye = playerPos()
    const want = canopyTransmittance(eye)
    canopyShade += (want - canopyShade) * Math.min(1, dt * 3)
    applyCanopyShade()
  }
  if (site && clock.elapsedTime * 1000 - resumeAt > RESUME_MS) {
    resumeAt = clock.elapsedTime * 1000
    saveResume()
  }
  if (site) {
    const fwd = camera.getWorldDirection(viewDir)
    const pitch = Math.max(0, -Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1))) // 0 level, +down
    // the car's own velocity when driving: the streamers' travel cone (lod/travelcone.ts) is
    // aimed down the road at the car's speed, not at the camera swinging round it
    const vel = drive.on && drive.car ? carVel.copy(drive.car.forward).multiplyScalar(drive.car.speed) : me?.held ? me.vel : undefined
    // what the plants' level of detail is measured in: pixels a metre, in the view about to be drawn.
    // A sharper screen than 1.25 does not buy trees; it would cost four times as many of them
    camera.updateMatrixWorld()
    lodVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    setLodView(camera.position, lodVP.elements, renderer.domElement.clientHeight * Math.min(1.25, sceneSize.ratio), camera.fov, camera.zoom)
    { const p = playerPos(); site.standsBy(p.x, p.z) }
    site.updateNear(camera.position, clock.elapsedTime, fwd, pitch, vel)
    tickParkedCars(camera.position.x, camera.position.z)
    // splat tiles stream by locality like the imagery; site frame is x east, y north = -z
    for (const f of splats) {
      f.update(camera.position.x, -camera.position.z)
      // and the ordering, which is asked for only when the camera has moved enough to need one
      f.step(camera, scene)
    }
    // the world looks wet while it is wet: the weather ramps it, the surfaces follow
    site.setWet(site.weather.wetness)
    // and how well it is kept: the shaders read the amounts, and what is planted by them is planted again when they move
    setUpkeepAmounts(upkeepAsk.at(T.UPKEEP).amounts)
    // and the standing water in the pavement (puddles.ts): PUDDLES is the dry-day floor, the rain
    // fills the pools at the film's rate and they drain at PUDDLE_DRY_RATE, long after the film
    {
      const now = clock.elapsedTime
      const dtp = Number.isFinite(puddleAt) ? Math.max(0, Math.min(1, now - puddleAt)) : 0
      puddleAt = now
      const wet = site.weather.wetness
      const rate = wet > puddleLevel ? T.WEATHER_WET_RATE : T.PUDDLE_DRY_RATE
      puddleLevel += Math.max(-rate * dtp, Math.min(rate * dtp, wet - puddleLevel))
      setPuddles(settings.data.puddles ? Math.max(T.PUDDLES, T.PUDDLES_ALWAYS) : T.PUDDLES, T.PUDDLE_SCALE, puddleLevel)
    }
    setWindowKnobs(T.WINDOW_LIT_SHARE, T.WINDOW_LIGHTS, T.WINDOW_ROOMS)
    setFacadeProc(T.FACADE_PROC)
    // the haze layer is measured from the ground under the eye
    skyDome.u.uEye.value.set(camera.position.x, eyeKm() * 1000, camera.position.z, (scene.fog as THREE.FogExp2).density * T.FOG_HEIGHT_M)
    setAerialFog(T.AERIAL_FOG > 0, T.FOG_HEIGHT_M, site.groundAt(camera.position.x, camera.position.z) ?? camera.position.y)
    // THE SKY TURNS. One matrix for nine thousand stars, rebuilt each frame from the clock — so
    // time acceleration moves the stars exactly as it moves the sun, because it is the same
    // rotation of the same Earth (celestial.ts).
    if (stars) {
      const a = site.manifest.frame?.anchor
      stars.setTransform(celestialToWorld(a?.lat ?? 39, a?.lon ?? -76.7, julianDate(worldClock.ms)))
      const view = skyView(site.manifest.nightSky, worldClock.ms, T.SKY_BORTLE, T.SKY_GLOW_STARS, T.SKY_GLOW_MILKYWAY, airAbove(skyKm))
      // from high enough the night's sky is there by day, and no cloud is over it
      const up = STYLE[style].sky ? 0 : starsByDay(skyKm), dark = Math.max(skyNight, up), cover = skyCover * (1 - up)
      stars.setLook(dark, T.SKY_STARS * view.stars, cover, view.limit, dipAt(skyKm), airAbove(skyKm))
      stars.tick(clock.elapsedTime, sceneSize.height, T.STAR_PIXELS, T.STAR_SIZE, T.STAR_MAG_LIMIT)
      // the galaxy takes the same rotation: it is the same sky, and any second copy of that
      // arithmetic is a copy that can disagree with the first one
      galaxy?.setTransform(stars.points.matrix)
      galaxy?.setLook({
        night: dark,
        gain: T.SKY_MILKYWAY * view.milkyWay,
        cover,
        dip: dipAt(skyKm),
        sharp: T.SKY_MILKYWAY_SHARP,
        contrast: T.SKY_MILKYWAY_CONTRAST,
        blur: T.SKY_MILKYWAY_BLUR,
      })
    }
    // where the headlamps are pointing THIS frame, straight off the car's own spot lights, so the
    // retro cone and the visible beam cannot drift apart (retro.ts, car.lamps)
    // how hard the built world yields to a capture: 0 leaves it alone, 1 hands the ground over
    // ONLY where a seam was actually drawn. `splats.length` is not the test: a capture with no
    // usable <envelope>.json attaches fine and rasterises to nothing, and dissolving the built world
    // against an empty seam is how the site went dark (Rich, 2026-09-27).
    splatMask.uSplatFade.value = splatFadeOverride ?? (splatCover && splatCover.covered > 0 ? T.SPLAT_WORLD_FADE : 0)
    const lit = litLamps(), lamps = lit?.lamps()
    retro.setLamps(lamps?.each ?? [], lamps?.on ?? 0)
    retro.tick()
    /*
     * THE ANALYTIC FLOOD (retro.ts). Every standard material in the built world — asphalt, kerbs,
     * buildings, poles — carries `floodDiffuse`, so this is where the FAKE lamps (mode 2) light it.
     * The hero car's lamps first, then the nearest traffic, nearest-first; the pool is fixed, so a
     * jam costs the same as an empty road. All real-mode lamps are real spots and never land here,
     * so a fragment is only ever lit once.
     */
    flood.begin()
    lightGrid.begin()
    setLampPixel(camera.fov, camera.zoom, sceneSize.height)
    lightGrid.level = skyNight
    missiles?.light(lightGrid)
    {
      const level = lit?.level ?? 0
      if (lit && level > 0.02) {
        const headFake = Math.round(T.HERO_HEADLIGHTS_MODE) === 2 && T.HEADLIGHT > 0.001
        const tailFake = Math.round(T.HERO_TAILLIGHTS_MODE) === 2 && T.TAILLIGHT > 0.001
        if (headFake || tailFake) {
          const head = level * Math.min(1, Math.max(0, T.HEADLIGHT))
          const tail = level * (T.TAILLIGHT / 0.025)
          // the headlight cone is the beam's own, widened like the retro cone; the tail keeps its
          // own wide angle so TAILLIGHT_ANGLE still means what it says in fake mode
          const headAngle = Math.min(1.45, T.HEADLIGHT_ANGLE * T.RETRO_SPREAD)
          for (const l of lit.floodLamps()) {
            if (l.tail) {
              if (tailFake) flood.add(l.pos, l.dir, tail, tail * 0.06, tail * 0.03, T.TAILLIGHT_RANGE, T.TAILLIGHT_ANGLE)
            } else if (headFake) {
              flood.add(l.pos, l.dir, head, head * 0.96, head * 0.87, T.HEADLIGHT_RANGE, headAngle)
            }
          }
        }
      }
      if (Math.round(T.TRAFFIC_LIGHTS_MODE) === 2) traffic?.feedFlood(flood, camera.position, Math.max(0, Math.round(T.TRAFFIC_LIGHTS)))
    }
    lightGrid.end(camera.position)
    fpMark('world')
    // wet tarmac mirrors the lamps that are on: a vertical streak from each one down to the camera
    const wetMarks: WetMark[] = []
    if ((site?.weather.wetness ?? 0) > 0.02) {
      for (const s of lit?.streaks() ?? []) {
        const gain = s.tail ? T.TAILLIGHT / 0.025 : T.HEADLIGHT / 2.7
        if (gain < 0.02) continue
        const p = s.pos
        wetMarks.push({
          x: p.x, y: p.y, z: p.z,
          dx: s.dir.x, dz: s.dir.z,
          r: 1, g: s.tail ? 0.06 : 0.93, b: s.tail ? 0.03 : 0.72,
          gain,
        })
      }
      traffic?.fillWet(wetMarks, 8, camera.position)
    }
    setWetStreak(site?.weather.wetness ?? 0, wetMarks, camera)
    // the inset map follows the car when driving, the camera when flying; site frame is x east, y north = -z
    syncMap()
    if (minimap) {
      if (minimap.options.lean !== T.MAP_LEAN || minimap.options.zoom !== T.MAP_ZOOM || minimap.options.sea !== T.WATER_LEVEL_M) mapOptions()
      if (drive.on && drive.car) minimap.update({ x: drive.car.pos.x, y: -drive.car.pos.z, yaw: Math.atan2(-drive.car.forward.z, drive.car.forward.x), speed: Math.abs(drive.car.speed), up: 0, road: true }, dt)
      else if (me?.held) minimap.update({ x: me.pos.x, y: -me.pos.z, yaw: Math.PI / 2 - me.from().yaw, speed: Math.hypot(me.vel.x, me.vel.z), up: me.state.grounded ? 0 : Math.max(0, me.readout().altitude), road: me.row?.scheme === 'ground' || me.row?.scheme === 'foot' }, dt)
      else minimap.update({ x: camera.position.x, y: -camera.position.z, yaw: Math.atan2(-fwd.z, fwd.x), speed: 0, up: Math.max(0, camera.position.y - (site?.groundAt(camera.position.x, camera.position.z, camera.position.y) ?? 0)), road: false }, dt)
    }
  }
  fpMark('map')
  tickShading()
  tickPavement()
  followShadow()
  skyDome.tick(performance.now() / 1000)
  clouds.settings.steps = T.CLOUD_STEPS
  clouds.settings.lightSteps = T.CLOUD_LIGHT_STEPS
  clouds.settings.scale = T.CLOUD_SCALE
  clouds.tick(performance.now() / 1000)
  // the sky's light has clouds in it from the first frame there is a picture of them
  if (clouds.around !== skyHasClouds) { skyHasClouds = clouds.around; envDue = true }
  if (cloudVeil) cloudVeil.enabled = clouds.aloft(camera)
  flights.frame({
    choice: STYLE[style].sky ? 0 : T.FLIGHTS, amount: T.FLIGHTS_AMOUNT, contrails: T.FLIGHTS_CONTRAILS, camera, width: sceneSize.width, height: sceneSize.height, night: skyNight, air: weather.air,
    // live traffic is of this moment, so it follows the choice real weather has: now, or the world's own date and time
    ms: FLIGHTS[Math.round(T.FLIGHTS)] === 'live' && T.WEATHER_WHEN < 0.5 ? Date.now() : worldClock.ms, dt: Math.min(real, 1), clock: performance.now() / 1000,
    ground: clouds.ground, groundAt: (x, z) => site?.groundAt(x, z) ?? null, relief: { by: relief().k, from: relief().z0 }, clouds: clouds.on ? clouds : null, veil: !!cloudVeil?.enabled,
  })
  fpMark('shading')
  // the finish screen is up and its backdrop copied: the world is not drawn at all, nor its probes
  const finishing = finishView.open && !finishView.capturePending
  // the car's own reflection probe: one cube render at the car, at most once a frame, and none
  // unless CAR_PROBES > 0. The car is hidden from its own capture.
  if (!finishing && site) tickCarProbe(renderer, scene, playerPos(), playerShape(), probeSet, site.group, site.groundAt, mirrorsStreet() ? T.CAR_PROBE_REFRESH : Math.max(1, T.CAR_PROBE_REFRESH))
  fpMark('carProbe')
  // per-body reflection probes, at most one capture a frame and none unless WATER_PROBES > 0
  if (!finishing) tickWaterProbes(renderer, scene, camera)
  fpMark('waterProbes')
  // where the car is, for whoever is not in it (fly, walk, or a craft). The camera is settled by
  // now, so the on-screen/off-screen test is against the frame about to be drawn.
  people.draw(paused ? 0 : dt, camera, me)
  // in a vehicle the sight is there while something is being aimed
  powers.draw(paused ? 0 : dt, camera, !!me?.held && me.firstPerson, drive.on || (me?.held && me.row?.scheme !== 'foot') ? armOut.k > 0.6 || performance.now() < armNow.sight : null)
  if (gameHud.visible) { const fight = people.danger; gameHud.setHealth(people.health, fight); gameHud.setPowers(powers.hud(), fight) }
  beacon.update(camera, !drive.on && drive.car && !(me?.held && me.pos.distanceTo(drive.car.pos) < 18) ? drive.car.pos : null, dt)
  // `auto` holds the frame rate: resolution first, and a lower level when that has run out
  if (site && isAuto()) {
    pixels.frame(real * 1000)
    const want = DETAILS[pixels.maxDrop - pixels.drop]
    if (want !== autoDetail) {
      autoDetail = want
      applyDetail(tuneUI, autoDetail, false, true)
    }
  } else if (pixels.scale !== 1 || pixels.drop) pixels.reset()
  // the screen's own density too: a display that slept or changed need not send a `resize`
  if (T.RENDER_SCALE * pixels.scale !== renderScaleApplied || devicePixelRatio !== dprApplied) resize()
  // THE LOOK: tone mapping and exposure are the renderer's (the composer's OutputPass applies the
  // same ones), read every frame so the F6 knobs are live; bloom and the puddle reflections are
  // passes, so a toggle rebuilds the chain and their knobs are read every frame
  {
    const tm = T.TONEMAP >= 4 ? THREE.CustomToneMapping : T.TONEMAP >= 3 ? THREE.NeutralToneMapping : T.TONEMAP >= 2 ? THREE.AgXToneMapping : T.TONEMAP >= 1 ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping
    if (tm !== toneMappingApplied) {
      renderer.toneMapping = tm
      toneMappingApplied = tm
    }
    renderer.toneMappingExposure = T.EXPOSURE * sunStop()
    // by night the dark is the picture: it is not pressed further down, nor brought up to meet the lamps
    setPunch(1 + (T.CONTRAST - 1) * (1 - 0.7 * skyNight), T.SATURATION, T.SKY_BLUE)
    toneOut?.amount.set(T.LOCAL_LIGHT * (1 - skyNight), T.LOCAL_DETAIL, 0, 0)
  }
  if (site && (mirrorsStreet() !== (ssrPass !== null) || (T.BLOOM > 0) !== (bloomPass !== null) || (T.GI_SLICES > 0) !== (giPass !== null))) buildPostAA(postAAFor(site.manifest.slug))
  if (giPass) {
    giMover(drive.on || me?.held ? playerPos() : null, drive.on ? 9 : me?.row?.scheme === 'foot' ? 3 : 8)
    giPass.settings.slices = T.GI_SLICES
    giPass.settings.steps = T.GI_STEPS
    giPass.settings.radius = T.GI_RADIUS
    giPass.settings.bounce = T.GI_BOUNCE
  }
  if (bloomPass) {
    bloomPass.strength = T.BLOOM
    bloomPass.radius = T.BLOOM_RADIUS
    bloomPass.threshold = T.BLOOM_THRESHOLD
  }
  streamMirror.camera = ssrPass && !renderer.capabilities.logarithmicDepthBuffer ? camera : null
  if (ssrPass) {
    ssrPass.settings.scale = T.SSR_SCALE
    ssrPass.settings.steps = T.SSR_STEPS
    ssrPass.settings.maxDistance = T.SSR_DIST
    ssrPass.settings.thickness = T.SSR_THICK
    ssrPass.settings.intensity = T.SSR_GAIN
    ssrPass.settings.probeReach = T.SSR_PROBE_REACH
    glassUniforms.uGlassF0.value = T.GLASS_MIRROR
  }
  // program models that asked to fade near the camera (the money flying at the car)
  fadeProgramModels()
  // the player's car at its detail (LOD_HERO_RATIO): applied when the knob or the car changes
  if (drive.car && !isStreetCar(playerModel?.object ?? drive.car.mesh) && (heroDetail.mesh !== drive.car.mesh || heroDetail.ratio !== T.LOD_HERO_RATIO)) {
    heroDetail.mesh = drive.car.mesh
    heroDetail.ratio = T.LOD_HERO_RATIO
    setDetail(drive.car.mesh, T.LOD_HERO_RATIO)
  }
  fpMark('look')
  // mirrored scene render for the water, before the frame itself; a no-op when WATER_REFLECT is 0
  if (finishing) {
    finishView.render(renderer, real)
  } else if (minimap?.open) {
    // the map covers the screen and the world stands still under it: it keeps its last picture
  } else if (perfHud.open) {
    // Time each pass as it is submitted. `poll` first collects whatever the GPU finished since last
    // frame. The profiler skips a pass whose previous query has not landed, so it never stalls here.
    const prof = gpuProfiler()
    prof.poll()
    prof.begin('reflect')
    renderWaterReflection(renderer, scene, camera)
    prof.end('reflect')
    prof.begin('scene')
    if (composer) composer.render()
    else renderer.render(scene, camera)
    prof.end('scene')
  } else {
    renderWaterReflection(renderer, scene, camera)
    if (composer) composer.render()
    else renderer.render(scene, camera)
  }
  // THE LAST FRAME OF THE WORLD, copied in the same task it was drawn in (the canvas is not kept
  // after it is presented), then the finish screen over it from this frame on
  if (finishView.open && finishView.capturePending && !finishCompiling) {
    gpu?.present() // WebGPU: the frame is on the canvas once its commands are handed in
    finishView.capture(renderer.domElement)
    finishView.render(renderer, 0)
  }
  /*
   * MEASURED AFTER THE RENDER CALL, which is the honest place: `renderer.info` holds the counts of
   * the frame that has just been submitted, and the CPU time covers everything this function did
   * including submitting it. What it does NOT include is the GPU actually finishing — the gap
   * between `cpuMs` and the frame time is where that shows up.
   */
  fpMark('render')
  // the budgeted builders' slices since the last frame (world/budget.ts): main-thread time this
  // frame paid for and this function never saw
  framePerf.offFrame = sliceStats.ms
  sliceStats.ms = 0
  sliceStats.slices = 0
  const cpuMs = performance.now() - cpu0
  // what the builders spent this frame: the grass, the tree pump, the off-frame slices
  const np = site?.nearPerf
  governFrame(cpuMs + framePerf.offFrame, framePerf.offFrame + (np ? np.treesPump : 0), real * 1000)
  if (perfHud.open) {
    const info = renderer.info
    perfMeter.frame(real * 1000, cpuMs, {
      calls: info.render.calls,
      triangles: info.render.triangles,
      lines: info.render.lines,
      points: info.render.points,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
    })
  }
  requestAnimationFrame(frame)
}

// the stack matters: `status()` shows only the message, and a load failure here is usually a
// shader or a missing layer several files down
loadIndex().then(frame).catch((e) => {
  console.error('piedmont: load failed', e)
  status(`Could not start: ${e.message}`)
})

// --- dev operator shell ---------------------------------------------------------------------
// Inert unless the dev server was started with APEX_BRIDGE set, and it cannot reach a build at
// all — the virtual module resolves to empty no-ops otherwise, so not a byte of it, and no handle
// onto the scene, exists at runtime. `just bridge-dev`, then `just bridge '<js>'`.
//
// This exists because the agent box has no GPU. Every frame-time number in this app's commits so
// far is swiftshader's, which falls off a cliff at a few hundred thousand triangles and says
// nothing about a real card. `apex.perf()` reads `renderer.info` — the DRAW CALLS and TRIANGLES
// the GPU was actually given — plus measured frame times, from the machine that has one.
startDevBridge()
registerBridgeContext({
  get site() {
    return site
  },
  /**
   * The world's stunt fixtures, or null when it has none.
   *
   * `stuntSurfaces()` on the physics beside it is the pair that answers the only question that
   * matters about a loop: is the thing you can see also a thing you can hit.
   */
  get stunts() {
    return stuntWorld
  },
  /** the level's traffic layer, or null: `count`, `problems`, `zones`, `entities`, `tick(dt, eye)` */
  get traffic() {
    return traffic
  },
  /** the parked cars somebody has hit */
  get loose() {
    return loose
  },
  /** the level's program run, or null: `goalText`, `score`, `outcome`, `error`, `messages` */
  get game() {
    return game
  },
  /** the world's fixtures layer: `document`, `placed`, `problems`; `applyFixtures(doc)` applies one live */
  get fixtures() {
    return fixtures
  },
  /** a blast at a point (three frame): wakes the traffic in reach and throws everything dynamic */
  boom: (at: { x: number; y: number; z: number }, opts: { radius: number; impulse: number; lift?: number; breakAt?: number }) => boom(at, opts),
  /** fire a missile from the player's car, as Ctrl does */
  fire: () => fireMissile(),
  /** hold the gun's trigger for one frame of `dt` seconds, as Space does — a probe's way to fire it */
  shoot: (dt = 1 / 60) => fireGun(dt),
  get gun() {
    return gun
  },
  /**
   * JPEG of the frame on screen. The bridge used to cut every string at 4000 characters, which
   * made this useless; data-URL images now come back whole, and `scripts/bridge.mjs` writes them
   * to a file instead of printing them.
   */
  /**
   * THE FRAME LOOP'S OWN NEXT FRAME, read back inside its render call. A render made from the
   * bridge, between frames, inherits whatever the last probe or mirror pass left in the renderer
   * — a scissor, a viewport, a target — and drew a sky and nothing else under the reversed depth
   * buffer while the screen was fine (2026-10-08). The loop's frame is what the screen shows.
   */
  screenshot(quality = 0.72): Promise<string> {
    return new Promise((resolve) => {
      const orig = renderer.render
      renderer.render = function (this: THREE.WebGLRenderer, s: THREE.Object3D, cam: THREE.Camera) {
        const out = orig.call(this, s, cam)
        if (s === scene && cam === camera && !this.getRenderTarget()) {
          renderer.render = orig
          gpu?.present()
          resolve(renderer.domElement.toDataURL('image/jpeg', quality))
        }
        return out
      } as typeof renderer.render
    })
  },
  /** the post-processing composer, or null when post AA is off */
  get composer() {
    return composer
  },
  get missiles() {
    return missiles
  },
  applyFixtures: (doc: FixtureDoc) => applyFixtureDoc(doc),
  /** run a program by path, the way a level does — for a probe, and for trying one without a level */
  startProgram: (path: string) => startProgram(path),
  /** run a program from its JavaScript, with no service to build it: for a preview */
  runProgram: (js: string) => runProgram(js),
  /**
   * The world's races: the session, its courses and its markers.
   *
   * `races.session.start(id)` begins one without driving into its throbber, which is how a probe
   * and a program both do it.
   */
  get races() {
    return raceWorld
  },
  scene,
  camera,
  orbit,
  renderer,
  drive,
  // the car itself, so a probe can check what the HUD says against what the car is doing
  get car() {
    return drive.car
  },
  /** the fly-mode beacon that finds the car, so a probe can hold it against the camera */
  get beacon() {
    return beacon
  },
  /**
   * The physics world, or null when it is switched off.
   *
   * `groundUnder` is the interesting one: it ray-casts the heightfield the wheels will stand on, so
   * a probe can hold it against `site.groundAt` — the surface everything else is built from — and
   * find out whether the two agree. They must, to a centimetre, or the car floats and sinks in ways
   * nothing else explains. probes/physground.mjs is that comparison.
   */
  get physics() {
    return physics
  },
  /**
   * lon/lat to the site's PLAN coordinates (east, north metres about the frame anchor) — the
   * same projector the minimap draws with. World is (east, up, -north), so plan y is -worldZ.
   * Exposed because it is the only honest way for a probe to ask which way is north.
   */
  project: (lon: number, lat: number) => (site ? siteProjector(site.manifest.frame as Parameters<typeof siteProjector>[0])(lon, lat) : null),
  THREE,
  tune: TUNE_TABS,
  /**
   * The presets library, over the bridge as well as on `window.piedmont`.
   *
   * Because this is the surface that reaches Rich's GPU browser, and "make it night over eight
   * seconds and tell me what snapped" is a thing to ask of a real card rather than of swiftshader.
   */
  get presets() {
    return presets
  },
  preset: (target: string | Record<string, number>, opts?: { over?: number; ease?: 'linear' | 'in' | 'out' | 'inOut' }) => {
    if (!presets) return null
    const t = presets.apply(target, opts)
    if (!t) onTuneChange()
    return { over: t?.over ?? 0, stepped: presets.stepped(target) }
  },
  /**
   * What the renderer really did, and what the frames really cost.
   *
   * 30 frames is half a second on a real card and fits inside the bridge's 5 s eval timeout; ask
   * for more with `apex.perf(120)` and pass `--timeout 30000` to the client.
   */
  /**
   * The performance panel's own meter and its panel, for probes and the console.
   *
   * `perf()` below is the bridge's one-shot frame sampler and predates this; the METER is the live
   * window the panel reads — `apex.perfMeter.read()` is exactly what is on screen.
   */
  /**
   * Hold the car to whatever stunt surface it is on, for one step.
   *
   * The frame loop does this every frame; a probe that steps the car itself has to call it too, or
   * it is driving a car the game does not have.
   */
  assist: (dt = 1 / 60) => holdToTrack(drive.car, dt),

  /** the lamps in the grid (visuals/lightgrid.ts) */
  lightGrid,
  get perfMeter() {
    return perfMeter
  },
  /** the adaptive near-tree budget's live state — `count`, `feed`, `trim`, `q`, `radius`, frame times */
  get treeBudget() {
    return TREE_BUDGET.stats()
  },
  get perfHud() {
    return perfHud
  },
  /** the lighting report panel, hung under the perf panel — `text()` is what is on screen */
  get lightHud() {
    return lightHud
  },

  /** the test rig: `rig.start({ speed, fireEvery, lane })`, `rig.stop()`, `rig.stats()` */
  get rig() {
    return rig
  },
  /** is the page backgrounded or unfocused, read now (pageactive.ts): `{ backgrounded, unfocused, hidden, sinceFrameMs }` */
  page: () => checkPage(),
  /** the sampled effects: `sfx.stats()`, `sfx.play('crash.heavy')`, `sfx.bank?.slots()` */
  get sfx() {
    return sfx
  },
  /** the screen wake lock's state: wanted (the knob), held (the browser agreed), supported */
  wakeLock: () => wakeLockState(),
  /** the frame governor: the frame's last CPU ms, the builders' budget scale, frames over target */
  get governor() {
    return governor
  },
  /** the last frame's CPU by section of `frame()`, ms */
  get framePerf() {
    return framePerf
  },
  /** the page's own KTX2 loader (transcoder + detectSupport done), so a probe can time an upload the way the stream does */
  ktx2Loader: () => ktx2Loader(renderer),
  perf: (frames = 30) =>
    new Promise<unknown>((resolve) => {
      const t: number[] = []
      let last = performance.now()
      let i = 0
      const tick = () => {
        const n = performance.now()
        t.push(n - last)
        last = n
        if (++i < frames) return requestAnimationFrame(tick)
        const s = [...t].sort((a, b) => a - b)
        const at = (p: number) => Math.round((s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0) * 100) / 100
        const r = renderer.info.render
        resolve({
          site: site?.manifest.slug ?? null,
          frames: t.length,
          fps: Math.round(1000 / (t.reduce((a, b) => a + b, 0) / t.length)),
          ms: { median: at(0.5), p90: at(0.9), p99: at(0.99), max: Math.round(Math.max(...t) * 100) / 100 },
          drawCalls: r.calls,
          triangles: r.triangles,
          programs: renderer.info.programs?.length ?? null,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          drive: drive.on,
          mode: currentMode(),
        })
      }
      requestAnimationFrame(tick)
    }),
})
