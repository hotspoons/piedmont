// The player's own settings: bindings, volumes, haptics, units, and which interface they chose.
//
// Separate from the F6 tuning knobs on purpose. A knob is a fact about the WORLD (a preset may
// carry it, a site's tuning.json may set it); a setting is a fact about the PERSON at the keyboard,
// kept in this browser and never written into a level. `ENGINE_MASTER` used to be the only
// volume, and it sat in a `scope: 'world'` section — which is how a level could have shipped
// somebody's volume.
//
// The engine's `SettingsStore` deep-merges what is saved over the defaults, so a field added
// later arrives with its default for everyone who already played. Bindings are the exception it
// documents: a NEW default key never reaches a saved binding list, hence `KEYS_VERSION`.
import { SettingsStore } from '@apex/engine/app/SettingsStore'
import { mergeMissingKeys, type KeyBindings, type PadBindings } from '@apex/engine/input/bindings'
import type { HudPart, UiMode } from './gamepolicy'
import type { Scheme } from '../modes/registry'

/**
 * The rebindable actions. Everything the viewer's keydown handler used to switch on by key code,
 * plus the held driving inputs. P, H, X, F6, F7 and Shift+R stay fixed: they are the developer's
 * keys, and rebinding "copy a link to this view" is not a thing a player wants.
 */
export type Action =
  | 'throttle' | 'brake' | 'steerLeft' | 'steerRight' | 'handbrake'
  | 'drive' | 'freefly' | 'walk' | 'enter' | 'gear' | 'recover' | 'lights' | 'horn' | 'camera' | 'map' | 'fire' | 'gun' | 'interface'
  | 'sprint' | 'run' | 'jump' | 'turnLeft' | 'turnRight' | 'rise' | 'sink' | 'noseUp' | 'noseDown' | 'rollLeft' | 'rollRight'
  | 'yawLeft' | 'yawRight' | 'airFire' | 'airRocket' | 'airLights'
  | 'strike' | 'heavy' | 'guard' | 'dodge' | 'poop' | 'leap'
  | 'cast' | 'nextSpell' | 'nextWeapon'
  | 'objPrev' | 'objNext' | 'objList'
  | 'mapIn' | 'mapOut' | 'mapReset'
  | 'pause' | 'confirm'
export const ACTIONS: Action[] = [
  'throttle', 'brake', 'steerLeft', 'steerRight', 'handbrake',
  'drive', 'freefly', 'walk', 'enter', 'gear', 'recover', 'lights', 'horn', 'camera', 'map', 'fire', 'gun', 'interface',
  'sprint', 'run', 'jump', 'turnLeft', 'turnRight', 'rise', 'sink', 'noseUp', 'noseDown', 'rollLeft', 'rollRight',
  'yawLeft', 'yawRight', 'airFire', 'airRocket', 'airLights',
  'strike', 'heavy', 'guard', 'dodge', 'poop', 'leap',
  'cast', 'nextSpell', 'nextWeapon',
  'objPrev', 'objNext', 'objList',
  'mapIn', 'mapOut', 'mapReset',
  'pause', 'confirm',
]
export const ACTION_LABELS: Record<Action, string> = {
  throttle: 'Accelerate; in a plane, more throttle',
  brake: 'Brake / reverse; in a plane, less throttle, then the brake',
  steerLeft: 'Steer left',
  steerRight: 'Steer right',
  handbrake: 'Handbrake',
  drive: 'Next way of getting about (Shift: previous); held on a vehicle: a new one',
  freefly: 'Fly free of the body / back to it',
  walk: 'On foot / back',
  enter: 'Get in, on or out',
  gear: 'Beside a car, what is in it for you to put on (hold on the pad)',
  recover: 'Reset the vehicle, or get unstuck (hold, where it shares a button)',
  lights: 'Headlights',
  horn: 'Horn, a bell or a boat’s horn; an animal has a word of its own',
  camera: 'First person / from behind',
  map: 'The whole map (holds the game still)',
  fire: 'Driving: missile; with no weapons aboard, gun out of the window (hold)',
  gun: 'Driving: machine gun, or shoot out of the window (hold)',
  interface: 'Hide the interface',
  sprint: 'Hold: run; out of the car, full throttle and the afterburner',
  run: 'On foot and as an animal: running on, and off again',
  jump: 'Out of the car: jump, brake, air brake',
  turnLeft: 'On foot: turn left',
  turnRight: 'On foot: turn right',
  rise: 'In the air: up',
  sink: 'In the air: down',
  noseUp: 'In the air: nose up / back',
  noseDown: 'In the air: nose down / forward',
  rollLeft: 'In the air: roll, bank or slide left',
  rollRight: 'In the air: roll, bank or slide right',
  yawLeft: 'In the air: turn left, or left rudder',
  yawRight: 'In the air: turn right, or right rudder',
  airFire: 'In the air: guns (hold)',
  airRocket: 'In the air: a rocket',
  airLights: 'In the air: lights',
  strike: 'Fighting on foot: strike, or fire what is in the hand (or click). As an animal: bite, or graze where there is nothing to bite',
  heavy: 'Fighting on foot: heavy blow (or middle click)',
  guard: 'Fighting on foot: guard, hold (or right click)',
  dodge: 'Fighting on foot: dodge',
  poop: 'As an animal: leave a heap',
  leap: 'As an animal, in a fight: dodge',
  cast: 'Cast the spell in hand',
  nextSpell: 'Next spell',
  nextWeapon: 'Next weapon carried',
  objPrev: 'Previous objective',
  objNext: 'Next objective',
  objList: 'Objectives: open or fold the list',
  mapIn: 'Small map: closer',
  mapOut: 'Small map: further out',
  mapReset: 'Small map: back to its own zoom',
  pause: 'Pause menu',
  confirm: 'Confirm',
}
export const DEFAULT_KEYS: KeyBindings = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  steerLeft: ['KeyA', 'ArrowLeft'],
  steerRight: ['KeyD', 'ArrowRight'],
  handbrake: ['ShiftLeft'],
  drive: ['Tab'],
  freefly: ['KeyV'],
  walk: ['KeyB'],
  enter: ['KeyG'],
  gear: ['KeyU'],
  recover: ['KeyR'],
  lights: ['KeyL'],
  // nothing else has it on the road or the water; in the air it is the way down, and nothing there has a horn
  horn: ['KeyF'],
  camera: ['KeyC'],
  map: ['KeyN'],
  fire: ['ControlLeft'],
  gun: ['Space'],
  interface: ['KeyM'],
  sprint: ['ShiftLeft'],
  // on the keyboard running is held; a key given to this switches it, as the pad's click does
  run: [],
  jump: ['Space'],
  turnLeft: ['KeyQ'],
  turnRight: ['KeyE'],
  rise: ['KeyR'],
  sink: ['KeyF'],
  noseUp: ['ArrowDown'],
  noseDown: ['ArrowUp'],
  rollLeft: ['ArrowLeft'],
  rollRight: ['ArrowRight'],
  yawLeft: ['KeyQ'],
  yawRight: ['KeyE'],
  airFire: ['ControlLeft'],
  airRocket: ['KeyX'],
  // the lights' own key does it in the air as well
  airLights: [],
  strike: ['KeyJ'],
  heavy: ['KeyK'],
  guard: ['KeyI'],
  dodge: ['KeyX'],
  // for a person the same key is the dodge (ANIMAL_ACTIONS)
  poop: ['KeyX'],
  leap: ['ControlLeft'],
  // on foot and in anything: the same hand does it
  cast: ['KeyT'],
  nextSpell: ['KeyZ'],
  nextWeapon: ['KeyY'],
  // the objective list pages with Q / E on the keyboard; the D-pad on a pad (Rich, 2026-09-30)
  objPrev: ['KeyQ'],
  objNext: ['KeyE'],
  objList: ['KeyO'],
  mapIn: ['Equal', 'NumpadAdd'],
  mapOut: ['Minus', 'NumpadSubtract'],
  mapReset: ['Digit0', 'Numpad0'],
  pause: ['Escape'],
  confirm: ['Enter'],
}
/** the controls that mean something only out of the car: in it their keys are the car's */
export const MODE_ACTIONS: readonly Action[] = ['sprint', 'run', 'jump', 'turnLeft', 'turnRight', 'rise', 'sink', 'noseUp', 'noseDown', 'rollLeft', 'rollRight', 'yawLeft', 'yawRight', 'airFire', 'airRocket', 'airLights', 'strike', 'heavy', 'guard', 'dodge', 'poop', 'leap']
/** what an animal does instead of a person's strike and dodge (game/modes/mouth.ts): bites or grazes with the strike, leaves a heap where a person dodges, and dodges elsewhere */
export const ANIMAL_ACTIONS: readonly Action[] = ['poop', 'leap']
/** fighting on foot (game/npc): they mean something only while there is anybody to fight */
export const FIGHT_ACTIONS: readonly Action[] = ['strike', 'heavy', 'guard', 'dodge']
/** magic and weapons (game/powers): on foot or in anything, while the player has some */
export const POWER_ACTIONS: readonly Action[] = ['cast', 'nextSpell', 'nextWeapon']
/** whatever is on its own feet: a person, an animal, and what has wings while it stands (`ModePlayer.afoot`) */
export const WALK_ACTIONS: readonly Action[] = ['run']
const AIR: readonly Action[] = MODE_ACTIONS.filter((a) => !FIGHT_ACTIONS.includes(a) && !ANIMAL_ACTIONS.includes(a) && !WALK_ACTIONS.includes(a) && a !== 'turnLeft' && a !== 'turnRight')
/**
 * Which of those each kind of mode listens to. While it does, they come before anything else on the
 * same key: Q turns a walker and pages the objectives for a driver, and the arrows are a pilot's
 * stick and a driver's pedals. The pad's buttons go by the same rule (`GameInput.padHotkey`): X is a
 * driver's lights and a pilot's trigger. A new scheme is one more row here.
 */
export const SCHEME_ACTIONS: Record<Scheme, readonly Action[]> = {
  car: [],
  foot: ['sprint', ...WALK_ACTIONS, 'jump', 'turnLeft', 'turnRight', ...FIGHT_ACTIONS],
  ground: ['sprint', 'jump'],
  boat: ['sprint', 'jump'],
  rotor: AIR,
  wing: AIR,
  flap: AIR,
}
/**
 * Standard-mapping pad, laid out the way a driving game is (Rich, 2026-09-30, with an Xbox-style
 * pad in hand; Y, the shoulders and the D-pad as he asked on 2026-12-27):
 *
 *   RT / LT        accelerate / brake            A   handbrake        Y   get in or out; held: reset
 *   left stick     steer                         X   headlights       RB  missile   LB  machine gun
 *   right stick    look round the car (main.ts)  LS  nothing
 *                                                 Start  pause
 *   D-pad          the game's own (api.ui); what it leaves alone: ◀ ▶ go through the vehicles, ▼ the whole map
 *                                               View (the left centre button)  chase / cockpit
 *
 * In a vehicle with no weapons of its own RB holds the driver's gun out of the window and LB fires it.
 * In the air LB and RB turn it, or are the rudder, X is the guns, B a rocket and a click of the left stick the lights. The stick of the plane
 * and the jet is a real one: over rolls, for as long as it is held, and back pulls.
 *
 * B is the menus' "back" and is left free on the road. Changing how you get about is NOT on the pad by
 * default (Rich: "flight modes should not be a button at all"); it can be bound, and the Escape menu
 * has the list. On foot and as an animal the sticks move and look, a click of the left one switches running
 * on and off (Rich, 2026-12-27, as GTA 6 has it), RB is the next weapon, A jumps, and the triggers do nothing.
 * An animal bites or grazes with X and leaves a heap with B; in a fight it dodges with RB. In the air the
 * triggers are up and down for what hovers and the throttle for what has wings.
 */
export const DEFAULT_PAD: PadBindings = {
  throttle: ['b7'],
  brake: ['b6'],
  steerLeft: ['a0-'],
  steerRight: ['a0+'],
  handbrake: ['b0'],
  drive: [],
  freefly: [],
  walk: [],
  enter: ['b3'],
  // held beside a car, out of a fight (modes/gear.ts); it is the guard and the rudder everywhere else
  gear: ['b4'],
  recover: ['b3'],
  lights: ['b2'],
  // not on the pad until somebody puts it there: every button of it is spoken for
  horn: [],
  camera: ['b8'],
  // D-pad down and nothing else, in every mode (main.ts; Rich, 2026-12-28): a click of the stick you steer with opened
  // it in every hard turn, and the left trigger did on foot and as an animal
  map: [],
  fire: ['b5'],
  gun: ['b4'],
  interface: [],
  sprint: [],
  run: ['b10'],
  jump: ['b0'],
  turnLeft: [],
  turnRight: [],
  rise: [],
  sink: [],
  noseUp: [],
  noseDown: [],
  rollLeft: [],
  rollRight: [],
  yawLeft: ['b4'],
  yawRight: ['b5'],
  airFire: ['b2'],
  airRocket: ['b1'],
  airLights: ['b10'],
  strike: ['b2'],
  heavy: ['b3'],
  guard: ['b4'],
  dodge: ['b1'],
  poop: ['b1'],
  leap: ['b5'],
  cast: ['b11'],
  nextSpell: [],
  // on foot; in a vehicle that button is the vehicle's
  nextWeapon: ['b5'],
  // the D-pad is the game's; a game with a list has ◀ and ▶ page it unless it binds them (program.ts)
  objPrev: [],
  objNext: [],
  objList: [],
  mapIn: [],
  mapOut: [],
  mapReset: [],
  pause: ['b9'],
  confirm: ['b0'],
}

export interface AudioSettings {
  /** 0..1, over everything */
  master: number
  /** the engine bus */
  engine: number
  /** every sound that is not an engine: over the four below and the menus' blips */
  sfx: number
  /** a family of effects each (game/audio/soundbank.ts), 0..1: birds, water, people, feet; wind, rain and thunder; tyres, wind past the car, crashes; guns and what they do */
  world: number
  weather: number
  vehicles: number
  weapons: number
  /** the menus' own blips */
  interface: number
  /** the player's own mute — combined with the tab-hidden mute, never replaced by it */
  muted: boolean
}

import type { Detail } from './detail'

export interface GameSettingsData {
  keysV?: number
  padV?: number
  audio: AudioSettings
  keys: KeyBindings
  pad: PadBindings
  /** the gamepad is read at all */
  gamepad: boolean
  /** rumble strength 0..1 */
  haptics: number
  units: 'mph' | 'kmh'
  /** the physics world in the plain viewer: the world's own default, or forced on or off */
  physics: 'world' | 'on' | 'off'
  /** the small map keeps north at the top; otherwise ahead is up */
  mapNorth: boolean
  /** the map seen from straight above; otherwise it leans back */
  mapFlat: boolean
  /** a long press on the whole map puts the player there, where the game allows it (`api.ui.teleport`) */
  mapTeleport: boolean
  mapSize: 'small' | 'medium' | 'large'
  /** Screen ▸ what is on it: each piece of the readout and the small map, on or off */
  hud: Record<HudPart | 'map', boolean>
  /** the interface the player chose in the Escape menu; null = the deployment's default */
  ui: UiMode | null
  /** Display ▸ Detail: how much geometry traffic, the car and props draw with (game/session/detail.ts) */
  detail: Detail | 'auto'
  /** Display ▸ Puddles: standing water in the streets in any weather, not only while they dry */
  puddles?: boolean
  /** how well places are kept: a variant's id, or 'world' for what each world says itself (world/upkeep.ts) */
  upkeep?: string
  /** the street in every window, pool and door (visuals/ssr.ts), or the sky alone; auto goes by the detail level */
  reflections?: 'auto' | 'full' | 'simple'
  /** Display ▸ Renderer: WebGL unless the player asks for WebGPU (gpu/choice.ts) */
  renderer?: 'webgl' | 'webgpu'
}

export const SETTINGS_KEY = 'piedmont.settings.v1'
/** bump when a NEW default key arrives: saved key lists gain it (a player's own stay) */
const KEYS_VERSION = 11
/**
 * Bump when the default pad LAYOUT changes: the saved pad is replaced by the new defaults.
 *
 * Replaced, not merged, because a pad layout is one thing rather than a list of extras — moving
 * the throttle to the trigger is not a new binding to add beside the shoulder button. The
 * deep-merge in SettingsStore kept an earlier session's pad under the new defaults, which is how
 * the accelerator was still on the right shoulder after the defaults said trigger
 * (Rich, 2026-09-30).
 *
 * From 3 on only what is still the old default moves (`movePad`): a button the player chose stays.
 */
const PAD_VERSION = 8
/** what versions 3 and 4 had where version 5 has something else */
const PAD_WAS: PadBindings = { enter: ['b12'], nextSpell: ['b13'], objPrev: ['b14'], objNext: ['b15'], sprint: ['b5'], nextWeapon: ['b10'] }

const same = (a: string[] | undefined, b: string[]) => !!a && a.length === b.length && a.every((k, i) => k === b[i])

export function movePad(pad: PadBindings, from = 3): void {
  // 8: the map on foot had a button of its own, the left trigger
  delete (pad as Record<string, string[]>).footMap
  // 7: B is the rockets in the air (Rich, 2026-12-28), so the lights move
  if (from < 7 && same(pad.airLights, ['b1'])) pad.airLights = [...DEFAULT_PAD.airLights]
  // 6: the map leaves the left stick
  if (same(pad.map, ['b10'])) pad.map = [...DEFAULT_PAD.map]
  if (from >= 5) return
  // Y may be something of theirs by now: then the door stays where they are used to it
  const theirs = Object.entries(pad).some(([a, b]) => a !== 'enter' && a !== 'recover' && a !== 'heavy' && b.includes('b3'))
  for (const [a, was] of Object.entries(PAD_WAS)) if (same(pad[a], was) && !(a === 'enter' && theirs)) pad[a] = [...DEFAULT_PAD[a]]
}

export const DEFAULT_SETTINGS: GameSettingsData = {
  keysV: KEYS_VERSION,
  padV: PAD_VERSION,
  audio: { master: 0.8, engine: 1, sfx: 0.7, world: 1, weather: 1, vehicles: 1, weapons: 1, interface: 1, muted: false },
  keys: DEFAULT_KEYS,
  pad: DEFAULT_PAD,
  gamepad: true,
  haptics: 1,
  units: 'mph',
  physics: 'world',
  ui: null,
  mapNorth: false,
  mapFlat: false,
  mapTeleport: true,
  mapSize: 'medium',
  hud: { map: true, speed: true, gear: true, road: true, elevation: true, heading: true, objectives: true, waypoint: true, health: true },
  detail: 'auto',
  puddles: false,
  reflections: 'auto',
}

export class GameSettings extends SettingsStore<GameSettingsData> {
  constructor(key = SETTINGS_KEY) {
    const stored = SettingsStore.stored(key)
    const savedKeysV = Number(stored?.keysV ?? 0)
    const savedPadV = Number(stored?.padV ?? 0)
    super(key, DEFAULT_SETTINGS)
    let dirty = false
    if (savedKeysV < KEYS_VERSION) {
      // v5: V went through the aircraft, and now leaves the body to fly free; Tab goes through everything
      delete (this.data.keys as Record<string, string[]>).craft
      delete (this.data.pad as Record<string, string[]>).craft
      // v10: the map has one key everywhere. One they had put on it for walking opens it still
      const footMap = (this.data.keys as Record<string, string[]>).footMap
      delete (this.data.keys as Record<string, string[]>).footMap
      if (footMap?.length && this.data.keys.map) this.data.keys.map = [...new Set([...this.data.keys.map, ...footMap])]
      mergeMissingKeys(this.data.keys, DEFAULT_KEYS)
      // v4 moves the missile to Ctrl, the gun to Space, and the handbrake to Shift — but only
      // where the saved binding is still the old default. A key the player chose stays.
      if (savedKeysV < 4) {
        if (same(this.data.keys.fire, ['KeyM'])) this.data.keys.fire = ['ControlLeft']
        if (same(this.data.keys.gun, ['KeyG'])) this.data.keys.gun = ['Space']
        if (same(this.data.keys.handbrake, ['Space'])) this.data.keys.handbrake = ['ShiftLeft']
      }
      // v7: turning in the air is its own pair; whoever moved the old one moved this
      if (savedKeysV > 0 && savedKeysV < 7) {
        this.data.keys.yawLeft = [...(this.data.keys.turnLeft ?? [])]
        this.data.keys.yawRight = [...(this.data.keys.turnRight ?? [])]
      }
      this.data.keysV = KEYS_VERSION
      dirty = true
    }
    if (savedPadV < PAD_VERSION) {
      if (savedPadV < 3) this.data.pad = structuredClone(DEFAULT_PAD)
      else movePad(this.data.pad, savedPadV)
      this.data.padV = PAD_VERSION
      dirty = true
    }
    if (dirty) this.save()
  }

  resetBindings(): void {
    this.update((d) => {
      d.keys = structuredClone(DEFAULT_KEYS)
      d.pad = structuredClone(DEFAULT_PAD)
    })
  }
}

/** the volumes under `sfx`, in the order both settings screens show them */
export const SOUND_SLIDERS = [['world', 'Surroundings'], ['weather', 'Weather'], ['vehicles', 'Tyres and vehicles'], ['weapons', 'Weapons'], ['interface', 'Menus']] as const

/** the gain the engine bus actually gets: the player's two sliders, or nothing at all */
export function engineGain(a: AudioSettings): number {
  return a.muted ? 0 : clamp01(a.master) * clamp01(a.engine)
}

export function sfxGain(a: AudioSettings): number {
  return a.muted ? 0 : clamp01(a.master) * clamp01(a.sfx)
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)
