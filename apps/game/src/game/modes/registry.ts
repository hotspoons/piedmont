// Every way of getting about, as rows.
//
// Tab goes through them; a world's definition says which it offers, and the tuning panel overrides it.
//
// A ROW, NOT A CLASS. A row names a motion model (motion.ts, air.ts, boat.ts), a figure, its size, its speeds
// and where its camera stands, and nothing else in the game knows one vehicle from another. A row is made from
// a DEFINITION, plain data that anybody can write (docs/guide/vehicles.md): the engine's own are the files in
// game/vehicles/library/, and those of worlds and programs come in by the same door.
//
// No THREE and no DOM: the program API, the tuning panel, the editor and the tests all read this.
import type { Roar } from '../audio/roar'
import type { EngineRecipe } from '../vehicle/enginerecipe'
import type { CraftSpec } from '../move/transport'
import type { BuiltinVehicle } from '../vehicles/def'
import { VEHICLES } from '../vehicles/library'

/** which keys a mode listens to (gamesettings.ts `SCHEME_ACTIONS`) and how they are meant */
export type Scheme = 'car' | 'foot' | 'ground' | 'boat' | 'rotor' | 'wing' | 'flap'

/** the body that meets the world: a standing capsule, metres */
export interface Body {
  radius: number
  height: number
  /** how high a step it takes in its stride (or a wheel climbs), m */
  step: number
}

export interface Camera {
  /** how far behind and above what it looks at, m */
  back: number
  up: number
  /** how much speed shows in the view (move/speedfeel.ts), 1 as usual */
  feel?: number
  /** the height it looks at, above the feet or wheels, m */
  look: number
  /** the eye for the first-person view: forward and up from the feet, m */
  eye: [number, number]
  /** the view a mode opens in; the view key swaps them */
  first?: boolean
}

/** walking on legs: two or four, it is the same arithmetic */
export interface LegSpec {
  model: 'legs'
  /** m/s: an easy pace, and flat out */
  walk: number
  run: number
  /** m/s² getting up to speed and stopping */
  accel: number
  /** how fast the body comes round to where it is going, rad/s */
  turn: number
  /** upward speed of a jump, m/s */
  jump: number
  /** ground covered by one full cycle of the legs at a walk and at a run, m */
  stride: [number, number]
  /** four legs: m between the fore feet and the hind, so that it lies along the slope and turns as one */
  base?: number
}

/** anything that rolls: a motorcycle, a trike, a skateboard */
export interface WheelSpec {
  model: 'wheels'
  /** top speed with the sprint key and without, m/s */
  top: number
  cruise: number
  /** m/s² from the engine or the legs, and from the brake */
  accel: number
  brake: number
  /** m/s², so a slope gives a push and a flat road takes it away */
  roll: number
  /** backwards, m/s */
  reverse: number
  /** m between the axles, and how far the front turns, rad */
  base: number
  steer: number
  /** m/s² across: what the tyres hold in a bend */
  grip: number
  /** what is left of the grip and the speed off the pavement, 0…1 */
  soft: number
  /** 1 leans into a bend like a motorcycle, 0 stays flat, below 0 rolls out of it */
  lean: number
  /** upward speed of a hop, m/s; 0 cannot */
  hop: number
  wheel: number
}

export interface AirSpec {
  model: 'air'
  craft: CraftSpec
  /** the bank it holds in a turn and the climb and dive it will take, rad */
  bank: number
  climb: number
  /** m/s straight up, for the craft that hover */
  rise: number
  /** metres above the ground it is put at when it cannot simply stand there */
  height: number
  /**
   * It rolls right round and loops: how fast it rolls and how fast its nose comes round, rad/s, and times
   * the lift its wings have while it does. Absent, it never goes past `bank` and `climb`.
   */
  stunts?: { roll: number; pitch: number; pull: number }
  /** m/s it is given when it is handed over in the air; else half as much again as it stalls at */
  start?: number
  /** how fast the lever goes from shut to open, per second; 0.45 without */
  spool?: number
  /** how many g it pulls in a turn with the stick right over, where its wings can: it banks as far as that takes, past `bank` */
  turnG?: number
  /** it has feet as well: it walks where it lands, and jumps into the air */
  legs?: LegSpec
}

/** what floats (boat.ts): pushed by a jet, a propeller or a paddle, on the waves the water is drawn with */
export interface BoatSpec {
  model: 'boat'
  /** m of hull that lies in the water, and how deep it lies there */
  length: number
  beam: number
  draft: number
  /** an open boat's floor: how high over the waterline, and how far it runs from the middle, fore and aft and to a side, m.
   *  The drawn water is one flat sheet, so a hull that tilts is held up as far as keeps it out of there */
  floor?: [up: number, along: number, across: number]
  /** m/s with the sprint key and without, and backwards */
  top: number
  cruise: number
  reverse: number
  /** m/s² from the engine or the arms, and against the way it goes */
  accel: number
  brake: number
  /** per second: what the water takes of its speed with the throttle shut */
  drag: number
  /** per second: how fast the keel stops it going sideways. Low slides */
  keel: number
  /** how fast it comes round at best, rad/s, and m/s² across it will stand for */
  turn: number
  grip: number
  /** how far the bars, the wheel or the paddle go over, rad */
  helm: number
  /** 1 leans into a turn like a motorcycle, 0 stays flat */
  lean: number
  /** m/s it gets up on top of the water at, how far that lifts it, m, and how high the bow comes on the way, rad */
  plane: number
  lift: number
  bow: number
  /** paddled or rowed: strokes a second, a left and a right being one; `oars` pull both at once */
  strokes?: number
  oars?: boolean
  /** the engine's note at idle, Hz; absent, there is none to hear */
  hum?: number
}

/** how it is got into, and the room it takes up standing there with nobody on it */
export interface Board {
  /** what the prompt says: "Get in", "Get on", "Mount" */
  verb: string
  /** half its length, half its width, and its height, m: what is solid, not a rotor or a wingtip */
  size: readonly [number, number, number]
}

/** where the lamps sit on the model: forward, up, and to each side of the middle, m */
export interface LampPlace { head: readonly [number, number, number]; tail: readonly [number, number, number]; /** against a car's, 0…1; 1 without it */ power?: number; /** no red lamps at the back: a boat has none */ noRed?: boolean }

export interface ModeRow {
  /** what the on-screen name, the menu and the panel call it */
  name: string
  /** one line for a picker */
  note: string
  scheme: Scheme
  body: Body
  camera: Camera
  /** null: the car, which has its own physics (game/vehicle) */
  motion: LegSpec | WheelSpec | AirSpec | BoatSpec | null
  /** what it goes on or in. Ask this and not for a movement model by name: a program's own model has one too */
  medium: 'ground' | 'water' | 'air'
  /** its picture (ui/gamepics.ts), when the usual one does not suit */
  icon?: string
  /** the instruments it shows; absent, all it has */
  hud?: string[]
  /** what is drawn: a builder in figures.ts by name, or `def:<id>` for a model of the vehicle's own (vehicles/figure.ts) */
  figure: string
  /** kg, for what it does to the things it runs into */
  mass: number
  /** it can be left standing and got into again; absent, it is the player's own body */
  board?: Board
  /** an animal: it bites, grazes and leaves heaps (mouth.ts) */
  animal?: boolean
  /** a person, who can get into things */
  boards?: boolean
  /** worn or ridden by somebody who may get into a car with it (modes/gear.ts) */
  fits?: boolean
  /** it drives at night: where its lamps are (game/vehicle/lamprig.ts) */
  lamps?: LampPlace
  /** the noise it makes, where that is a jet's (audio/roar.ts) */
  roar?: Roar
  /** its piston engine (vehicle/enginesound.ts), one of the simulator's by name or a recipe; rpm */
  engine?: { source: string | EngineRecipe; idle: number; redline: number }
  /** clips of its own for slots of the sound bank */
  sounds?: Record<string, string[]>
  /** its own guns, where a world has them (sitetuning.ts `look.arms`) */
  guns?: Guns
  /** its rockets, under the same setting; they go one at a time from each rail in turn */
  rockets?: Guns
}
/** the muzzles on the model, forward, up and right, m; how far off the nose they swing after the view, rad; and are they hung outside to be seen */
export interface Guns { at: readonly (readonly [number, number, number])[]; cone: number; hung?: boolean }

/**
 * The name of a vehicle: one of the engine's, or one a world, a program or the library brought. They all come out of one
 * registry (game/vehicles/registry.ts), and this file is how the ways of getting about read it.
 */
export type ModeId = BuiltinVehicle | (string & {})
/** the engine's own that Tab goes through, in its order: the tuning panel has a knob for each */
export const MODE_IDS: readonly BuiltinVehicle[] = VEHICLES.list().filter((v) => v.def.tab).map((v) => v.id as BuiltinVehicle)
/**
 * Names a way of getting about used to have, and the view that went with it. Walking in first person was one of its own
 * until the view key could do it (Rich, 2026-12-28). A world that defines a vehicle of that name has its own.
 */
const WAS: Record<string, { id: ModeId; first: boolean }> = { walk: { id: 'walk-third', first: true } }
const was = (id: string) => (Object.hasOwn(WAS, id) && VEHICLES.get(id)?.def.abstract ? WAS[id] : null)
/** the name it goes by now */
export const modeNow = (id: ModeId): ModeId => was(id)?.id ?? id
/** does the name mean the view through its own eyes? */
export const wasFirst = (id: ModeId): boolean => !!was(id)?.first
/** can it be driven? */
export const isMode = (id: string): id is ModeId => !!VEHICLES.get(id) && (!!was(id) || !VEHICLES.get(id)!.def.abstract)
/** what the game asks about it; for a name nobody has defined, the cart that stands in. Look it up, do not keep it */
export const modeRow = (id: ModeId): ModeRow => VEHICLES.use(id).row
/** everything there is to get about in now, in order */
export const modeIds = (): ModeId[] => VEHICLES.list().map((v) => v.id)

/** the panel's three positions: the world decides, or this browser does */
export type Override = -1 | 0 | 1

/**
 * The modes a world offers, in Tab's order: every one that is in Tab's round, less those its definition turns off,
 * with those it turns on (`look.modes` in the site's tuning.json), with the tuning panel's word last. A world that leaves
 * nothing still has its car, since something has to be under the player.
 */
export function offeredModes(world: Partial<Record<string, boolean>> | null | undefined, override: (id: ModeId) => number = () => 0): ModeId[] {
  const out = VEHICLES.list().filter(({ id, def }) => {
    const o = Math.round(override(id)), old = Object.keys(WAS).find((k) => was(k)?.id === id)
    // a world that offered it by its old name offers it
    const says = old && world?.[old] !== undefined ? world[old] || world[id] : world?.[id]
    return o ? o > 0 : says ?? def.tab
  }).map((v) => v.id)
  return out.length ? out : ['drive']
}

/** the one after (or before) the one you are in; from one that is not offered, the nearest in the table's order */
export function nextMode(offered: readonly ModeId[], at: ModeId, back = false): ModeId {
  const order = back ? modeIds().reverse() : modeIds()
  const from = order.indexOf(at)
  for (let i = 1; i <= order.length; i++) {
    const id = order[(from + i) % order.length]
    if (offered.includes(id)) return id
  }
  return at
}

/** the tuning panel's knob for a mode */
export const modeKnob = (id: ModeId): string => `MODE_${id.toUpperCase().replace(/-/g, '_')}`
