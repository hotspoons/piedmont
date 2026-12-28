// The words a level and a program may use, in one place an agent can ask.
//
// Rich, 2026-09-30, after a level was authored blind: nothing over MCP said which weather names
// exist, which seasons, which engine sounds a vehicle build may name, or which HUD parts and
// settings a program may switch off. Each list here is a COPY of the engine's own (weather.ts,
// season.ts, points.ts, gamepolicy.ts, program.ts) — the service has no bundler to import them
// through — and vocab.test.mjs holds every copy against its source, which is the only thing wrong
// with a copy.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MODES, PROFILES } from './levels.mjs'
import { builtinFacades } from './facades.mjs'
import { BOARDED, TAB } from './vehicletypes.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** the engine-sound catalog, committed with the wasm it belongs to */
const ENGINES = path.resolve(HERE, '../../vendor/arcade/packages/enginesim/wasm/engines.json')
/** the sampled effects bank, written by pipelines/sounds/build.py; its slots are what a document's `sounds` may name */
const SOUND_BANK = path.resolve(HERE, '../../apps/game/public/sounds/bank.json')

/** flights/system.ts FLIGHTS: the numbers of the FLIGHTS knob, in order */
export const FLIGHTS = ['off', 'simulated', 'live']
export const WEATHERS = ['clear', 'rain', 'sleet', 'snow', 'ice', 'cloudy', 'overcast', 'storm', 'simulated', 'real']
/** how well a place is kept (world/upkeep.ts): the variants, and what a table of one's own may set, 0 to 1 each */
export const UPKEEPS = ['idyllic', 'lived-in', 'worn', 'neglected']
export const UPKEEP_EFFECTS = ['lawn', 'mowing', 'weeds', 'joints', 'grit', 'litter', 'stains', 'walls', 'paint', 'roofs', 'rust', 'things', 'glass', 'cars', 'spread']
/** what is wrong with an upkeep, or null */
export function upkeepWrong(u) {
  if (typeof u === 'string') return UPKEEPS.includes(u) ? null : `must be one of ${UPKEEPS.join(', ')}, a number from 0 to 1, or { like, amounts }`
  if (typeof u === 'number') return u >= 0 && u <= 1 ? null : 'as a number goes from 0 (tidy) to 1 (neglected)'
  if (!u || typeof u !== 'object' || Array.isArray(u)) return `must be one of ${UPKEEPS.join(', ')}, a number from 0 to 1, or { like, amounts }`
  if (u.like !== undefined && (typeof u.like === 'object' || upkeepWrong(u.like))) return `like must be one of ${UPKEEPS.join(', ')}, or a number from 0 to 1`
  if (u.label !== undefined && typeof u.label !== 'string') return 'label must be a name'
  if (u.amounts !== undefined && (!u.amounts || typeof u.amounts !== 'object' || Array.isArray(u.amounts))) return 'amounts must be an object of effect -> 0 to 1'
  for (const [k, v] of Object.entries(u.amounts ?? {})) {
    if (!UPKEEP_EFFECTS.includes(k)) return `amounts.${k} is not an effect: ${UPKEEP_EFFECTS.join(', ')}`
    if (!(Number.isFinite(v) && v >= 0 && v <= 1)) return `amounts.${k} must be a number from 0 to 1`
  }
  return null
}
/** bridges (world/bridges/bridgetype.ts): the kinds, what stands at their edges, what they stand on, and their colours */
export const BRIDGE_TYPES = ['culvert', 'slab', 'beam', 'steel', 'box', 'haunched', 'truss', 'arch', 'cable', 'suspension', 'timber']
export const BRIDGE_RAILS = ['barrier', 'balustrade', 'guard', 'railing', 'none']
export const BRIDGE_PIERS = ['columns', 'wall', 'single']
export const BRIDGE_COLOURS = ['concrete', 'white', 'stone', 'green', 'blue', 'grey', 'rust', 'red', 'wood']
const BRIDGE_WORDS = { type: BRIDGE_TYPES, rail: BRIDGE_RAILS, pier: BRIDGE_PIERS, colour: BRIDGE_COLOURS }
/** what a stream runs over (apps/game/src/world/streambed.ts BEDS) */
export const STREAM_BEDS = ['muddy', 'sandy', 'gravel', 'rocky']
/** what is wrong with what a site's adjustments.json says of streams, one line each */
export function streamsWrong(name, doc) {
  const out = []
  if (name === 'adjustments.json') for (const a of Array.isArray(doc?.areas) ? doc.areas : []) {
    const bed = a?.adjust?.stream_bed, wide = a?.adjust?.stream_width
    if (bed != null && !STREAM_BEDS.includes(bed)) out.push(`${a?.id}: adjust.stream_bed must be one of ${STREAM_BEDS.join(', ')}, or null`)
    if (wide != null && !(Number.isFinite(wide) && wide >= 0.2 && wide <= 5)) out.push(`${a?.id}: adjust.stream_width must be a number from 0.2 to 5, times the width that was measured`)
  }
  return out
}
/** what is wrong with what a site's adjustments.json or structures.json says of bridges, one line each */
export function bridgesWrong(name, doc) {
  const out = []
  const words = (at, o, key) => { for (const [k, list] of Object.entries(BRIDGE_WORDS)) { const v = o?.[key(k)]; if (v != null && !list.includes(v)) out.push(`${at}.${key(k)} must be one of ${list.join(', ')}, or null`) } }
  const span = (at, v) => { if (v != null && v !== 0 && !(Number.isFinite(v) && v >= 4 && v <= 1600)) out.push(`${at} must be metres from 4 to 1600, or 0`) }
  if (name === 'adjustments.json') for (const a of Array.isArray(doc?.areas) ? doc.areas : []) {
    words(`${a?.id}: adjust`, a?.adjust, (k) => (k === 'type' ? 'bridge' : `bridge_${k}`))
    span(`${a?.id}: adjust.bridge_span_m`, a?.adjust?.bridge_span_m)
  }
  if (name === 'structures.json') for (const i of Array.isArray(doc?.items) ? doc.items : []) {
    if (i?.kind !== 'bridge_type') continue
    if (typeof i.bridge !== 'string' || !i.bridge) out.push(`${i.id}: bridge must be the id of a bridge in the map's web/bridges.json`)
    words(`${i.id}`, i, (k) => k)
    span(`${i.id}.span_m`, i.span_m)
  }
  return out
}
export const SEASONS = ['winter', 'spring', 'summer', 'autumn']
/** people on foot (npcspecs.ts): what kind of person, what they do, and what being hit makes them do */
export const NPC_KINDS = ['passer-by', 'jogger', 'player-character', 'sprinter', 'thug', 'guard', 'brute']
export const NPC_DOES = ['stand', 'wander', 'follow', 'guard', 'chase', 'fight', 'flee', 'talk', 'go']
export const NPC_TEMPERS = ['timid', 'steady', 'fierce']
/** magic, weapons and pick-ups (game/powers): what a spell does, the ones to start from, what a pick-up gives, the weapons a hand can hold */
export const SPELL_DOES = ['bolt', 'burst', 'push', 'pull', 'shield', 'haste', 'mend', 'call']
export const SPELLS = ['spark', 'flare', 'nova', 'gust', 'tether', 'ward', 'haste', 'mend']
export const PICKUP_GIVES = ['health', 'breath', 'weapon', 'spell', 'token']
export const WEAPONS = ['pistol', 'revolver', 'smg', 'rifle', 'battle-rifle', 'shotgun', 'sniper', 'minigun', 'rocket', 'grenade', 'crowbar', 'laser']
export const POINT_KINDS = ['home', 'start', 'finish', 'checkpoint', 'spot', 'vehicle']
export const POINT_MODES = ['drive', 'walk', 'fly']
export const HIDEABLE = ['street-names', 'minimap', 'hud', 'traffic', 'signals', 'buildings']
/** read from the game's vehicle definitions (vehicletypes.mjs); a world and the library may have more */
export const TRANSPORT = ['fly', ...TAB]
/** the ways of getting about that stand somewhere and can be got into: a point of the kind `vehicle` names one */
export const VEHICLES = BOARDED
export const HUD_PARTS = ['speed', 'gear', 'heading', 'road', 'elevation', 'objectives', 'waypoint', 'health']
export const FREEDOMS = ['developer', 'teleport', 'transport']
export const SETTING_TABS = ['display', 'layers', 'audio', 'controls', 'site', 'game']
export const SETTING_CONTROLS = [
  'display.season', 'display.style', 'display.relief', 'display.trees', 'display.time', 'display.weather', 'display.upkeep', 'display.perf', 'display.aa', 'display.detail', 'display.theme', 'display.interface', 'display.units', 'display.hud',
  'layers.imagery', 'layers.horizon', 'layers.canopy', 'layers.trees', 'layers.splats', 'layers.grass', 'layers.rocks', 'layers.water',
  'layers.road', 'layers.structures', 'layers.barriers', 'layers.sidewalks', 'layers.parking',
  'layers.buildings', 'layers.power', 'layers.furniture', 'layers.signals', 'layers.stopbars', 'layers.blades',
  'layers.spine', 'layers.markers', 'layers.wire',
  'audio.master', 'audio.engine', 'audio.sfx', 'audio.world', 'audio.weather', 'audio.vehicles', 'audio.weapons', 'audio.interface', 'audio.mute',
  'controls.bindings', 'controls.gamepad', 'controls.haptics', 'controls.recover', 'controls.reset', 'controls.map',
  'game.tuning', 'game.developer', 'game.restart', 'game.levels', 'game.transport', 'game.worlds', 'game.dodge', 'game.physics',
]
/** what a vehicle build's `spec.drive` may be */
export const DRIVES = ['fwd', 'rwd', 'awd']
/** the building classes a footprint is drawn as (src/world/facades.ts FACADE_CLASS_IDS) */
export const BUILDING_CLASSES = ['house', 'townhouse', 'apartments', 'commercial', 'skyscraper', 'industrial', 'civic', 'farm', 'shed']
/** the vehicle template kinds vehicle_template takes */
export const VEHICLE_KINDS = ['hero-car', 'traffic', 'van', 'truck', 'bus', 'motorcycle']

/** every engine-sound setup a build's `audio.setup` may name, with its group and name */
export async function engineSounds() {
  try {
    const list = JSON.parse(await readFile(ENGINES, 'utf8'))
    return list.map((e) => ({ setup: e.path, group: e.group, name: e.name }))
  } catch {
    return []
  }
}

/**
 * Every sound slot a vehicle's or actor's `sounds` may override, with what it is for and the
 * bank's own clips (which an override may also name, as `<folder>/<clip>`).
 */
export async function soundSlots() {
  try {
    const bank = JSON.parse(await readFile(SOUND_BANK, 'utf8'))
    return Object.entries(bank.slots).map(([slot, s]) => ({ slot, desc: s.desc, loop: !!s.loop, clips: s.clips.map((c) => c.file.replace(/\.ogg$/, '')) }))
  } catch {
    return []
  }
}

/** the whole vocabulary, as `level_vocab` answers */
export async function vocab() {
  const engines = await engineSounds()
  const sounds = await soundSlots()
  const facades = await builtinFacades().catch(() => [])
  return {
    level: {
      keys: 'see level_validate — a key outside its list is warned about',
      weather: WEATHERS,
      season: SEASONS,
      flights: { values: FLIGHTS, note: 'look.flights of a world: the aircraft over it' },
      upkeep: { variants: UPKEEPS, effects: UPKEEP_EFFECTS, note: 'defaults.upkeep of a level, look.upkeep of a world and api.upkeep() of a program take a variant, a number from 0 (tidy) to 1 (neglected), or { label, like, amounts }' },
      mode: MODES,
      profile: PROFILES,
      time: 'HH:MM, local to the site',
      physics: 'not a key: a level with a traffic simulation runs physics, and its player drives the physics car',
    },
    bridges: {
      type: BRIDGE_TYPES, rail: BRIDGE_RAILS, pier: BRIDGE_PIERS, colour: BRIDGE_COLOURS,
      note: 'the game chooses a kind for every bridge of a map. To choose for all bridges in a place, give an area of adjustments.json `adjust: { bridge, bridge_rail, bridge_pier, bridge_colour, bridge_span_m }`; the smallest area wins. For one bridge, add to structures.json `items: { id, name, kind: "bridge_type", bridge, x, y, type, rail, pier, colour, span_m }`, where bridge is its id in sites/<slug>/web/bridges.json. What is left out stays the game’s choice',
    },
    streams: {
      bed: STREAM_BEDS,
      note: 'the bake measures every stream: its width, its banks and what it runs over. To say otherwise for the streams in a place, give an area of adjustments.json `adjust: { stream_bed, stream_width }`; stream_width is times the measured width, and the smallest area wins. A stream takes its bed from the area its middle is in. It shows when the map is loaded again.',
    },
    points: { kind: POINT_KINDS, mode: POINT_MODES, vehicle: VEHICLES },
    people: { kind: NPC_KINDS, does: NPC_DOES, temper: NPC_TEMPERS, team: "'player', 'neutral', or any word: a side that is every other side's foe unless api.npcs.stance says otherwise" },
    pickups: { gives: PICKUP_GIVES, weapon: WEAPONS, spell: SPELLS },
    spells: { ids: SPELLS, does: SPELL_DOES, note: 'a person’s `spells` and a pick-up’s `spell` take an id, or an object: { id, base, name, does, power, range, radius, speed, drop, homing, force, lasts, cost, cool, colour }; `base` is one of these ids to start from' },
    vehicle: { kinds: VEHICLE_KINDS, drive: DRIVES, audio_setup: engines.map((e) => e.setup), engines },
    sounds: {
      note: 'a vehicle or actor document may carry `sounds: { <slot>: [clips] }`; a clip is a bank clip below, `slot:<other slot>`, `asset:<id>/<file>` (PUT /assetsvc/catalog/<id>/sound/<file>) or a URL. An empty list is silence. Programs: api.audio.play(slot, { at, gain, rate }), api.audio.override(slot, clips)',
      slots: sounds,
    },
    buildings: {
      note: 'every footprint is one of these classes and draws one wall and one roof from its class\u2019s pools (building_class_list / building_class_set); metalness is its reflectiveness',
      classes: BUILDING_CLASSES.map((id) => {
        const c = facades.find((x) => x.id === id)
        return { id, label: c?.label ?? id, osm: c?.osm ?? [], ...(c?.min_height_m !== undefined ? { min_height_m: c.min_height_m } : {}) }
      }),
      fields: { walls: '[{ material, weight }]', roofs: '[{ material, weight }]', metalness: '0…1', roughness: '0…1', glass: 'boolean' },
    },
    program: {
      hideable: HIDEABLE,
      transport: TRANSPORT,
      hud_parts: HUD_PARTS,
      freedoms: FREEDOMS,
      setting_tabs: SETTING_TABS,
      setting_controls: SETTING_CONTROLS,
      weather: WEATHERS,
    },
    ...(engines.length ? {} : { warning: `no engine list at ${ENGINES} — the vehicle audio setups are unknown here` }),
  }
}
