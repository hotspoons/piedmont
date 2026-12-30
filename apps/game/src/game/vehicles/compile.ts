// From a whole definition (check.mjs `resolveVehicle`) to what the engine steps, draws and asks about: a row
// of the ways of getting about (modes/registry.ts) and, for the car model, the document its physics are built
// from (vehicle/vehicles.ts). Arithmetic only: data in, data out.
import type { AirSpec, BoatSpec, LegSpec, ModeRow, Scheme, WheelSpec } from '../modes/registry'
import type { EngineRecipe } from '../vehicle/enginerecipe'
import type { VehicleDoc } from '../vehicle/vehicles'
import { SCHEMA } from './check.mjs'
import type { MovementInfo, WholeVehicle } from './types'

/** the numbers of a movement model a program brought, by its name */
export interface OtherSpec { model: string; [name: string]: unknown }

const some = <T extends object>(o: T): T => { for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]; return o }
type Numbers = Record<string, number | undefined>

/** its own clips by slot. A horn is one name and not a list, and takes the place of whichever horn it would have had */
function clipsOf(d: WholeVehicle): ModeRow['sounds'] {
  const s = d.sounds, horn = s?.horn
  return (horn ? { 'horn.car': [horn], 'horn.truck': [horn], 'horn.boat': [horn], 'bell.bicycle': [horn], ...s.slots } : s?.slots) as ModeRow['sounds']
}

function motionOf(d: WholeVehicle, info: MovementInfo): ModeRow['motion'] {
  const { model, ...m } = d.movement as { model: string } & Record<string, unknown>
  if (model === 'car') return null
  if (model === 'wheels') return { model, ...m } as unknown as WheelSpec
  if (model === 'legs') return { model, ...m } as unknown as LegSpec
  if (model === 'boat') return some({ model, ...m, hum: d.sounds?.hum }) as unknown as BoatSpec
  if (info.flight && SCHEMA.models[model]) {
    const { thrustN, rate, drag, lift, stallMs, damping, clearance, thins, yaw, legs, ...rest } = m as Numbers & { rate?: { pitch: number; roll: number; yaw: number }; thins?: { scale: number; least: number }; legs?: object }
    // a saucer has neither weight nor thrust: it is moved
    const free = info.flight === 'ufo'
    const craft = some({
      flight: info.flight, name: d.name.toLowerCase(), note: d.note, massKg: free ? 1 : d.mass, thrustN: free ? 1 : thrustN,
      rate: rate ?? { pitch: 0, roll: 0, yaw }, drag: drag ?? 0, lift: lift ?? 0, stallMs: stallMs ?? 0, damping, clearance, hovers: !!info.hovers, thins,
    })
    return some({ model: 'air', craft, ...rest, bank: rest.bank ?? 0, climb: rest.climb ?? 0, legs: legs && { model: 'legs', ...legs } }) as unknown as AirSpec
  }
  return { model, ...m } as OtherSpec as unknown as ModeRow['motion']
}

/** what turns over in what is not a car: by its recipe, or one of the simulator's own */
function voiceOf(d: WholeVehicle): ModeRow['engine'] {
  const s = d.sounds, r = s?.recipe as EngineRecipe | undefined
  if (r) return { source: r, idle: r.idle_rpm, redline: r.redline_rpm }
  return s?.engine ? { source: s.engine, idle: s.revs?.[0] ?? 900, redline: s.revs?.[1] ?? 6000 } : undefined
}

/** the row of a vehicle: what every part of the game asks about it */
export function rowOf(d: WholeVehicle, info: MovementInfo): ModeRow {
  const c = d.camera ?? {}, b = d.body ?? {}, s = d.size, l = d.lamps, car = d.movement.model === 'car'
  const radius = b.radius ?? 1
  return some<ModeRow>({
    name: d.name,
    note: d.note,
    scheme: d.controls as Scheme,
    body: { radius, height: Math.max(car ? 0 : radius * 2, b.height ?? 1.5), step: b.step ?? 0.25 },
    camera: some({ back: c.back ?? 7.5, up: c.up ?? 2.6, look: c.look ?? 1, eye: c.eye ?? [0, 1.2], first: c.first || undefined, feel: c.feel }),
    motion: motionOf(d, info),
    medium: info.medium,
    figure: car ? '' : figureKey(d),
    mass: d.mass,
    board: d.enter ? { verb: d.enter, size: [s.length / 2, s.width / 2, s.height] } : undefined,
    animal: d.class === 'animal' || undefined,
    boards: d.person || undefined,
    fits: d.fits || undefined,
    lamps: l?.head && l.tail ? some({ head: l.head, tail: l.tail, power: l.power, noRed: l.noRed }) : undefined,
    engine: car ? undefined : voiceOf(d),
    roar: d.sounds?.roar as ModeRow['roar'],
    sounds: clipsOf(d),
    guns: d.guns && (some({ at: d.guns.at, cone: d.guns.cone ?? 0.2, hung: d.guns.hung }) as ModeRow['guns']),
    rockets: d.rockets && (some({ at: d.rockets.at, cone: d.rockets.cone ?? 0.2, hung: d.rockets.hung }) as ModeRow['rockets']),
    icon: d.icon,
    hud: d.hud,
  })
}
/** what tells one drawn model from another: a figure of the engine's by its name, anything else by whose it is */
export const figureKey = (d: WholeVehicle): string => (d.model?.figure && !d.model.parts && !d.model.gltf ? d.model.figure : `def:${d.id}`)

/** the document a car's physics, its engine's sound and its lamps are made from; null for what is not a car */
export function docOf(d: WholeVehicle): VehicleDoc | null {
  if (d.movement.model !== 'car') return null
  const m = d.movement as unknown as { drive: 'rwd' | 'fwd' | 'awd'; wheelbase: number; track: number; cgHeight: number; wheelRadius: number; rideHeight?: number; weightFront?: number; tyreFront_mm?: number; tyreRear_mm?: number; steer_deg: number; nose?: 'auto' | 'keep' | 'flip'; engine: VehicleDoc['engine']; handling: VehicleDoc['profile'] }
  const s = d.sounds ?? {}, a = d.finish
  return some<VehicleDoc>({
    spec: some({
      mass: d.mass, wheelbase: m.wheelbase, track: m.track, cgHeight: m.cgHeight, wheelRadius: m.wheelRadius, drive: m.drive, length: d.size.length, width: d.size.width, height: d.size.height,
      rideHeight: m.rideHeight, weightFront: m.weightFront, tyreFront_mm: m.tyreFront_mm, tyreRear_mm: m.tyreRear_mm, nose: m.nose, headlights: d.lamps?.headCount, taillights: d.lamps?.tailCount,
    }),
    profile: some({ base: m.handling.base, overrides: { ...m.handling.overrides }, blendWith: m.handling.blendWith, blend: m.handling.blend }),
    engine: some({ ...m.engine, gears: [...m.engine.gears] }),
    audio: { setup: s.engine ?? '', gain: s.gain ?? 0.8, lowpass_hz: s.lowpass_hz ?? 9000, cabin_mix: s.cabin_mix ?? 0.35, ...(s.recipe && { recipe: s.recipe as EngineRecipe }) },
    wheels: { from_rig: !!d.model?.nodes?.wheels?.length, steer_max_deg: m.steer_deg },
    finish: a && { ...a },
    mounts: d.mounts?.map((x) => ({ ...x })),
    turret: d.turret && { ...d.turret },
    sounds: clipsOf(d) as VehicleDoc['sounds'],
    mesh: d.model?.mesh,
    rig: d.rig as VehicleDoc['rig'],
  })
}

/** a document of the library's (a build, a saved car) as a definition, so that it goes through the same door */
export function defOfDoc(id: string, name: string, doc: VehicleDoc, asset?: string | null): WholeVehicle | Record<string, unknown> {
  const { spec: s, profile: p, engine, audio, wheels } = doc
  const { mass, length, width, height, headlights, taillights, ...chassis } = s
  const lamps = some({ headCount: headlights, tailCount: taillights }), gltf = asset ? `asset:${asset}` : undefined
  return some({
    vehicle: 1, id, name, mass, size: { length: length ?? s.wheelbase * 1.6, width: width ?? s.track * 1.2, height: height ?? 1.4 },
    movement: { model: 'car', ...chassis, steer_deg: wheels?.steer_max_deg ?? 34, engine: { ...engine, gears: [...engine.gears] }, handling: some({ ...p, overrides: { ...p.overrides } }) },
    rig: doc.rig,
    model: gltf || doc.mesh ? some({ gltf, mesh: doc.mesh }) : undefined,
    finish: doc.finish && { ...doc.finish },
    lamps: Object.keys(lamps).length ? lamps : undefined,
    sounds: some({ engine: audio?.setup, gain: audio?.gain, lowpass_hz: audio?.lowpass_hz, cabin_mix: audio?.cabin_mix, recipe: audio?.recipe, slots: doc.sounds as Record<string, string[]> | undefined }),
    mounts: doc.mounts?.map((x) => ({ ...x })),
    turret: doc.turret && { ...doc.turret },
  })
}
