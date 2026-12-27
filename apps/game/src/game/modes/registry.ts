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
import type { Roar } from '../audio/roar'
import { CRAFT, type CraftSpec } from '../move/transport'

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
  /** the noise it makes, where that is a jet's (audio/roar.ts) */
  roar?: Roar
  /** its own guns, where a world has them (sitetuning.ts `look.arms`) */
  guns?: Guns
}
/** the muzzles on the model, forward, up and right, m; how far off the nose they swing after the view, rad; and are they hung outside to be seen */
export interface Guns { at: readonly (readonly [number, number, number])[]; cone: number; hung?: boolean }

const person = { radius: 0.3, height: 1.8, step: 0.45 }
const onFoot: LegSpec = { model: 'legs', walk: 2.2, run: 6.4, accel: 14, turn: 10, jump: 3.6, stride: [1.5, 2.9] }

const beast = (o: { walk: number; run: number; accel: number; turn: number; jump: number; stride: [number, number]; base: number }): LegSpec => ({ model: 'legs', ...o })
/** a red-tailed hawk, and a person who has been given an eagle's wings: they fly as the ornithopter does */
const HAWK: CraftSpec = {
  flight: 'flap', name: 'hawk', note: 'beats, glides and lands on its feet',
  massKg: 1.2, thrustN: 32, rate: { pitch: 3, roll: 3.4, yaw: 1.6 }, drag: 0.013, lift: 1.05, stallMs: 5, damping: 3, clearance: 0.05, hovers: false,
}
const WINGED: CraftSpec = {
  flight: 'flap', name: 'winged person', note: 'walks, runs, and flies',
  massKg: 85, thrustN: 2300, rate: { pitch: 2.2, roll: 2.5, yaw: 1.2 }, drag: 0.8, lift: 38, stallMs: 7, damping: 2.6, clearance: 0.05, hovers: false,
}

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
  atv: {
    name: 'ATV', note: 'four fat tyres: as happy in a field as on a road', scheme: 'ground', figure: 'atv', mass: 340,
    board: { verb: 'Get on', size: [0.95, 0.55, 1] }, lamps: { head: [0.9, 0.63, 0.17], tail: [-0.96, 0.66, 0.2] },
    body: { radius: 0.55, height: 1.65, step: 0.4 },
    camera: { back: 5, up: 1.6, look: 1.1, eye: [-0.05, 1.55] },
    motion: { model: 'wheels', top: 27, cruise: 18, accel: 6, brake: 9, roll: 0.5, reverse: 4, base: 1.2, steer: 0.6, grip: 8, soft: 0.92, lean: -0.12, hop: 0, wheel: 0.29 },
  },
  bicycle: {
    name: 'Bicycle', note: 'leans, coasts down the hills and has to be pedalled up them', scheme: 'ground', figure: 'bicycle', mass: 90,
    board: { verb: 'Get on', size: [0.85, 0.25, 1] }, lamps: { head: [0.45, 0.8, 0.02], tail: [-0.36, 0.8, 0.02], power: 0.4 },
    body: { radius: 0.34, height: 1.75, step: 0.25 },
    camera: { back: 4, up: 1.1, look: 1.2, eye: [0.15, 1.62] },
    motion: { model: 'wheels', top: 12, cruise: 7.5, accel: 2.6, brake: 5.5, roll: 0.09, reverse: 1, base: 1.03, steer: 0.7, grip: 8, soft: 0.6, lean: 1, hop: 2.3, wheel: 0.34 },
  },
  tricycle: {
    name: 'Tricycle', note: 'two wheels behind, a basket between them, and no hurry', scheme: 'ground', figure: 'tricycle', mass: 100,
    board: { verb: 'Get on', size: [0.9, 0.36, 1] }, lamps: { head: [0.45, 0.72, 0.02], tail: [-0.82, 0.6, 0.02], power: 0.4 },
    body: { radius: 0.4, height: 1.75, step: 0.2 },
    camera: { back: 4, up: 1.1, look: 1.2, eye: [0.05, 1.6] },
    motion: { model: 'wheels', top: 7.5, cruise: 5, accel: 1.8, brake: 4.5, roll: 0.14, reverse: 1, base: 1.16, steer: 0.7, grip: 4.5, soft: 0.6, lean: 0, hop: 0, wheel: 0.3 },
  },
  scooter: {
    name: 'Kick scooter', note: 'one foot on, the other pushes', scheme: 'ground', figure: 'scooter', mass: 85,
    board: { verb: 'Get on', size: [0.5, 0.25, 1] }, lamps: { head: [0.38, 0.92, 0.02], tail: [-0.5, 0.2, 0.02], power: 0.3 },
    body: { radius: 0.32, height: 1.9, step: 0.15 },
    camera: { back: 3.8, up: 1, look: 1.25, eye: [0.05, 1.72] },
    motion: { model: 'wheels', top: 9, cruise: 5.5, accel: 2.4, brake: 5, roll: 0.16, reverse: 1, base: 0.85, steer: 0.6, grip: 6.5, soft: 0.25, lean: 0.8, hop: 2, wheel: 0.1 },
  },
  skateboard: {
    name: 'Skateboard', note: 'push, carve and hop: a hill does the rest', scheme: 'ground', figure: 'skateboard', mass: 80,
    board: { verb: 'Step on', size: [0.42, 0.12, 0.2] },
    body: { radius: 0.32, height: 1.85, step: 0.16 },
    camera: { back: 3.8, up: 1, look: 1.15, eye: [0.05, 1.62] },
    motion: { model: 'wheels', top: 11, cruise: 5.5, accel: 2.4, brake: 4, roll: 0.1, reverse: 1, base: 0.9, steer: 0.5, grip: 6, soft: 0.15, lean: 0.75, hop: 3.3, wheel: 0.03 },
  },
  skates: {
    name: 'Skates', note: 'long strokes, quick turns and a jump', scheme: 'ground', figure: 'skates', mass: 82, boards: true,
    body: { radius: 0.32, height: 1.9, step: 0.18 },
    camera: { back: 3.6, up: 0.9, look: 1.4, eye: [0.08, 1.72] },
    motion: { model: 'wheels', top: 11.5, cruise: 6.5, accel: 3, brake: 5, roll: 0.12, reverse: 2, base: 0.6, steer: 0.5, grip: 7, soft: 0.2, lean: 0.85, hop: 3.4, wheel: 0.04 },
  },
  jetski: {
    name: 'Jet ski', note: 'leans into a turn, slides, and leaves the crests', scheme: 'boat', figure: 'jetski', mass: 400,
    board: { verb: 'Get on', size: [1.5, 0.55, 0.85] },
    body: { radius: 0.6, height: 1.7, step: 0.3 },
    camera: { back: 6, up: 1.7, look: 0.95, eye: [0, 1.38] },
    motion: { model: 'boat', length: 3.1, beam: 1.15, draft: 0.31, top: 29, cruise: 18, reverse: 3, accel: 8, brake: 7, drag: 0.22, keel: 2.1, turn: 1.75, grip: 11, helm: 0.5, lean: 0.62, plane: 6.5, lift: 0.2, bow: 0.17, hum: 74 },
  },
  motorboat: {
    name: 'Motor boat', note: 'an outboard: the bow comes up, and then she planes', scheme: 'boat', figure: 'motorboat', mass: 1300,
    board: { verb: 'Get in', size: [2.8, 1.08, 1.05] }, lamps: { head: [2.55, 0.67, 0.2], tail: [-2.75, 0.64, 0.5], power: 0.45, noRed: true },
    body: { radius: 1.05, height: 2.15, step: 0.3 },
    camera: { back: 10, up: 3, look: 1.2, eye: [-0.05, 1.51] },
    motion: { model: 'boat', length: 5.7, beam: 2.15, draft: 0.45, floor: [0.14, 2.6, 0.9], top: 21, cruise: 13, reverse: 3, accel: 3.6, brake: 3.4, drag: 0.16, keel: 1.5, turn: 0.95, grip: 6, helm: 0.55, lean: 0.4, plane: 7, lift: 0.24, bow: 0.13, hum: 46 },
  },
  rowboat: {
    name: 'Rowing boat', note: 'two oars and your back to where you go', scheme: 'boat', figure: 'rowboat', mass: 190,
    board: { verb: 'Get in', size: [1.85, 0.68, 0.5] },
    body: { radius: 0.66, height: 1.35, step: 0.3 },
    camera: { back: 6, up: 1.9, look: 0.7, eye: [0.05, 0.96] },
    motion: { model: 'boat', length: 3.7, beam: 1.35, draft: 0.25, floor: [0.07, 1.6, 0.5], top: 3, cruise: 2, reverse: 1.3, accel: 1.3, brake: 1.6, drag: 0.28, keel: 1.8, turn: 0.75, grip: 4, helm: 0.6, lean: 0, plane: 6, lift: 0, bow: 0.05, strokes: 0.5, oars: true },
  },
  kayak: {
    name: 'Kayak', note: 'a paddle, and quiet; it floats in a hand of water', scheme: 'boat', figure: 'kayak', mass: 110,
    board: { verb: 'Get in', size: [1.7, 0.36, 0.35] },
    body: { radius: 0.36, height: 1.15, step: 0.3 },
    camera: { back: 4.8, up: 1.4, look: 0.65, eye: [0.05, 0.88] },
    motion: { model: 'boat', length: 3.6, beam: 0.74, draft: 0.15, top: 3.6, cruise: 2.3, reverse: 1.4, accel: 1.7, brake: 2, drag: 0.24, keel: 2.2, turn: 1.15, grip: 4, helm: 0.6, lean: 0.35, plane: 6, lift: 0, bow: 0.05, strokes: 0.72 },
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
  horse: {
    name: 'Horse', note: 'walk, trot, gallop, and over the fence', scheme: 'foot', figure: 'horse', mass: 560,
    board: { verb: 'Mount', size: [1.15, 0.32, 1.7] },
    body: { radius: 0.5, height: 2.4, step: 0.6 },
    camera: { back: 6, up: 1.3, look: 1.9, eye: [0.25, 2.5] },
    motion: beast({ walk: 3.4, run: 13.5, accel: 5.5, turn: 2.6, jump: 5.4, stride: [1.9, 5.6], base: 1.15 }),
  },
  deer: {
    name: 'Deer', note: 'a whitetail buck: quick away, and nothing is too high', scheme: 'foot', figure: 'deer', mass: 90,
    body: { radius: 0.32, height: 1.3, step: 0.5 },
    camera: { back: 4.2, up: 0.9, look: 1, eye: [0.75, 1.45] },
    motion: beast({ walk: 1.8, run: 14, accel: 9, turn: 4, jump: 6.3, stride: [1.3, 4.6], base: 0.78 }),
  },
  fox: {
    name: 'Fox', note: 'small, quick, and gone through the hedge', scheme: 'foot', figure: 'fox', mass: 7,
    body: { radius: 0.13, height: 0.45, step: 0.3 },
    camera: { back: 2, up: 0.45, look: 0.38, eye: [0.33, 0.5] },
    motion: beast({ walk: 1.3, run: 11, accel: 11, turn: 6, jump: 4.3, stride: [0.62, 2.1], base: 0.36 }),
  },
  bird: {
    name: 'Hawk', note: 'beats up, glides down, and lands where it likes', scheme: 'flap', figure: 'bird', mass: 1.2,
    body: { radius: 0.12, height: 0.34, step: 0.12 },
    camera: { back: 2.1, up: 0.5, look: 0.25, eye: [0.22, 0.32] },
    motion: { model: 'air', craft: HAWK, bank: 0.95, climb: 0.8, rise: 4, height: 12, legs: { model: 'legs', walk: 0.35, run: 1.1, accel: 6, turn: 5, jump: 3.2, stride: [0.16, 0.3] } },
  },
  winged: {
    name: 'Winged person', note: 'walks like a person and flies like an eagle', scheme: 'flap', figure: 'winged', mass: 85,
    body: { radius: 0.35, height: 1.8, step: 0.45 },
    camera: { back: 5.6, up: 1.3, look: 1.2, eye: [0.35, 1.55] },
    motion: { model: 'air', craft: WINGED, bank: 0.9, climb: 0.8, rise: 5, height: 15, legs: { ...onFoot, jump: 5.5 } },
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
    guns: { at: [[1.75, 0.42, 0.95], [1.75, 0.42, -0.95]], cone: 1.1, hung: true },
    body: { radius: 1.1, height: 2.6, step: 0.3 },
    camera: { back: 13, up: 3.6, look: 1.4, eye: [1.1, 1.45] },
    motion: { model: 'air', craft: CRAFT.helicopter, bank: 0.45, climb: 0.5, rise: 9, height: 12 },
  },
  plane: {
    name: 'Prop plane', note: 'wings: it needs speed to fly, and stalls without it', scheme: 'wing', figure: 'plane', mass: 1100,
    board: { verb: 'Get in', size: [2.6, 1.2, 1.9] }, lamps: { head: [2.2, 0.95, 0.4], tail: [-4.9, 1.7, 0.1] },
    guns: { at: [[2.6, 1.3, 1.6], [2.6, 1.3, -1.6]], cone: 0.2 },
    body: { radius: 1, height: 2.2, step: 0.3 },
    camera: { back: 15, up: 3.6, look: 1.2, eye: [0.2, 1.75] },
    motion: { model: 'air', craft: CRAFT.plane, bank: 1, climb: 0.45, rise: 0, height: 90, stunts: { roll: 2.6, pitch: 1.7, pull: 3 } },
  },
  jet: {
    name: 'Jet', note: 'the same wings and an enormous engine', scheme: 'wing', figure: 'jet', mass: 12000,
    board: { verb: 'Get in', size: [7, 2, 2.6] }, lamps: { head: [4.6, 1.1, 0.25], tail: [-7.2, 2.4, 1.2] },
    guns: { at: [[6.2, 1.2, 0.7]], cone: 0.2 }, roar: { body: 900, burner: 75 },
    body: { radius: 1.3, height: 3, step: 0.3 },
    camera: { back: 26, up: 5, look: 1.8, eye: [3.6, 2.5] },
    motion: { model: 'air', craft: CRAFT.jet, bank: 1.25, climb: 1.1, rise: 0, height: 220, start: 170, spool: 0.9, turnG: 7, stunts: { roll: 3.6, pitch: 1.6, pull: 1.4 } },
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
