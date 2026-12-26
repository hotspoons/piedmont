// Every way of getting about, as rows of one table.
//
// Tab goes through them; a world's definition says which it offers, and the tuning panel overrides it.
//
// A ROW, NOT A CLASS. A row names one of a few motion models (motion.ts, air.ts), a model builder
// (figures.ts), its size, its speeds and where its camera stands, and nothing else in the game knows
// one mode from another. Adding a mode is adding a row (docs/dev/modes.md); if a new mode needs an
// `if` on its id somewhere, the row is missing a field.
//
// Pure data, no THREE and no DOM: the program API, the tuning panel, the editor and the tests all
// read this table.
import { CRAFT, type CraftSpec } from '../move/transport'

/** which keys a mode listens to (gamesettings.ts `SCHEME_ACTIONS`) and how they are meant */
export type Scheme = 'car' | 'foot' | 'ground' | 'rotor' | 'wing' | 'flap'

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
}

/** how it is got into, and the room it takes up standing there with nobody on it */
export interface Board {
  /** what the prompt says: "Get in", "Get on", "Mount" */
  verb: string
  /** half its length, half its width, and its height, m: what is solid, not a rotor or a wingtip */
  size: readonly [number, number, number]
}

/** where the lamps sit on the model: forward, up, and to each side of the middle, m */
export interface LampPlace { head: readonly [number, number, number]; tail: readonly [number, number, number] }

export interface ModeRow {
  /** what the on-screen name, the menu and the panel call it */
  name: string
  /** one line for a picker */
  note: string
  scheme: Scheme
  body: Body
  camera: Camera
  /** null: the car, which has its own physics (game/vehicle) */
  motion: LegSpec | WheelSpec | AirSpec | null
  /** the builder in figures.ts */
  figure: string
  /** kg, for what it does to the things it runs into */
  mass: number
  /** it can be left standing and got into again; absent, it is the player's own body */
  board?: Board
  /** a person, who can get into things */
  boards?: boolean
  /** it drives at night: where its lamps are (game/vehicle/lamprig.ts) */
  lamps?: LampPlace
}

const person = { radius: 0.3, height: 1.8, step: 0.45 }
const onFoot: LegSpec = { model: 'legs', walk: 2.2, run: 6.4, accel: 14, turn: 10, jump: 3.6, stride: [1.5, 2.9] }

/** in the order Tab goes through them */
export const MODES = {
  drive: {
    name: 'Car', note: 'the car', scheme: 'car', figure: '', mass: 1400, motion: null, board: { verb: 'Get in', size: [2.2, 0.95, 1.4] },
    body: { radius: 1, height: 1.5, step: 0.25 },
    camera: { back: 7.5, up: 2.6, look: 1, eye: [0, 1.2] },
  },
  motorcycle: {
    name: 'Motorcycle', note: 'leans into a bend; quick, and light on its wheels', scheme: 'ground', figure: 'motorcycle', mass: 270,
    board: { verb: 'Get on', size: [1, 0.3, 1.1] }, lamps: { head: [0.6, 0.86, 0.1], tail: [-0.96, 0.8, 0.08] },
    body: { radius: 0.42, height: 1.6, step: 0.28 },
    camera: { back: 5, up: 1.5, look: 1.1, eye: [0.15, 1.5] },
    motion: { model: 'wheels', top: 62, cruise: 40, accel: 8.5, brake: 10, roll: 0.25, reverse: 2, base: 1.42, steer: 0.62, grip: 10.5, soft: 0.6, lean: 1, hop: 0, wheel: 0.31 },
  },
  walk: {
    name: 'On foot', note: 'first person', scheme: 'foot', figure: 'person', mass: 80, motion: onFoot, boards: true,
    body: person,
    camera: { back: 3.4, up: 0.7, look: 1.45, eye: [0.08, 1.66], first: true },
  },
  'walk-third': {
    name: 'On foot, third person', note: 'the same person, seen from behind', scheme: 'foot', figure: 'person', mass: 80, motion: onFoot, boards: true,
    body: person,
    camera: { back: 3.4, up: 0.7, look: 1.45, eye: [0.08, 1.66] },
  },
  ornithopter: {
    name: 'Ornithopter', note: 'flaps: lift arrives in beats and it sinks between them', scheme: 'flap', figure: 'ornithopter', mass: 100, board: { verb: 'Get on', size: [1.6, 0.8, 1.6] },
    body: { radius: 1.1, height: 2.2, step: 0.3 },
    camera: { back: 11, up: 3, look: 1, eye: [0.3, 1.35] },
    motion: { model: 'air', craft: CRAFT.ornithopter, bank: 0.8, climb: 0.7, rise: 5, height: 25 },
  },
  helicopter: {
    name: 'Helicopter', note: 'hovers; it goes where it is tilted', scheme: 'rotor', figure: 'helicopter', mass: 620,
    board: { verb: 'Get in', size: [1.9, 1.05, 2.3] }, lamps: { head: [1.7, 0.75, 0.2], tail: [-5.4, 2, 0.05] },
    body: { radius: 1.1, height: 2.6, step: 0.3 },
    camera: { back: 13, up: 3.6, look: 1.4, eye: [1.1, 1.45] },
    motion: { model: 'air', craft: CRAFT.helicopter, bank: 0.45, climb: 0.5, rise: 9, height: 12 },
  },
  plane: {
    name: 'Prop plane', note: 'wings: it needs speed to fly, and stalls without it', scheme: 'wing', figure: 'plane', mass: 1100,
    board: { verb: 'Get in', size: [2.6, 1.2, 1.9] }, lamps: { head: [2.2, 0.95, 0.4], tail: [-4.9, 1.7, 0.1] },
    body: { radius: 1, height: 2.2, step: 0.3 },
    camera: { back: 15, up: 3.6, look: 1.2, eye: [0.2, 1.75] },
    motion: { model: 'air', craft: CRAFT.plane, bank: 1, climb: 0.45, rise: 0, height: 90 },
  },
  jet: {
    name: 'Jet', note: 'the same wings and an enormous engine', scheme: 'wing', figure: 'jet', mass: 12000,
    board: { verb: 'Get in', size: [7, 2, 2.6] }, lamps: { head: [4.6, 1.1, 0.25], tail: [-7.2, 2.4, 1.2] },
    body: { radius: 1.3, height: 3, step: 0.3 },
    camera: { back: 26, up: 5, look: 1.8, eye: [3.6, 2.5] },
    motion: { model: 'air', craft: CRAFT.jet, bank: 1.25, climb: 1.1, rise: 0, height: 220 },
  },
  omnicopter: {
    name: 'Drone', note: 'pushes any way it likes without tilting', scheme: 'rotor', figure: 'drone', mass: 4,
    body: { radius: 0.35, height: 0.7, step: 0.1 },
    camera: { back: 3.2, up: 0.9, look: 0.2, eye: [0.35, 0.1] },
    motion: { model: 'air', craft: CRAFT.omnicopter, bank: 0.35, climb: 0.5, rise: 7, height: 4 },
  },
  ufo: {
    name: 'UFO', note: 'no inertia, no gravity: it simply is where you put it', scheme: 'rotor', figure: 'ufo', mass: 5000, board: { verb: 'Get in', size: [2.6, 2.6, 2.4] },
    body: { radius: 2.6, height: 5.2, step: 0.5 },
    camera: { back: 17, up: 5, look: 1.2, eye: [0, 1.8] },
    motion: { model: 'air', craft: CRAFT.ufo, bank: 0, climb: 0, rise: 27, height: 15 },
  },
} as const satisfies Record<string, ModeRow>

export type ModeId = keyof typeof MODES
export const MODE_IDS = Object.keys(MODES) as ModeId[]
export const isMode = (id: string): id is ModeId => Object.hasOwn(MODES, id)
export const modeRow = (id: ModeId): ModeRow => MODES[id]

/** the panel's three positions: the world decides, or this browser does */
export type Override = -1 | 0 | 1

/**
 * The modes a world offers, in Tab's order: every one, less those its definition turns off
 * (`look.modes` in the site's tuning.json), with the tuning panel's word last. A world that leaves
 * nothing still has its car, since something has to be under the player.
 */
export function offeredModes(world: Partial<Record<string, boolean>> | null | undefined, override: (id: ModeId) => number = () => 0): ModeId[] {
  const out = MODE_IDS.filter((id) => {
    const o = Math.round(override(id))
    return o ? o > 0 : world?.[id] !== false
  })
  return out.length ? out : ['drive']
}

/** the one after (or before) the one you are in; from one that is not offered, the nearest in the table's order */
export function nextMode(offered: readonly ModeId[], at: ModeId, back = false): ModeId {
  const order = back ? [...MODE_IDS].reverse() : MODE_IDS
  const from = order.indexOf(at)
  for (let i = 1; i <= order.length; i++) {
    const id = order[(from + i) % order.length]
    if (offered.includes(id)) return id
  }
  return at
}

/** the tuning panel's knob for a mode */
export const modeKnob = (id: ModeId): string => `MODE_${id.toUpperCase().replace(/-/g, '_')}`
