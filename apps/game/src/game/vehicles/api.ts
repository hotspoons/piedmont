// THE PUBLIC SURFACE for vehicles: what a program has as `api.vehicles`. What it brings goes with it when it ends.
import type { ModePlace, ModesApi } from '../modes/api'
import type { Checked, MovementInfo, WholeVehicle } from './types'
import type { VehicleDef } from './def'
import { dropHooks, setHooks, setStep, type MovementStep, type VehicleHooks } from './hooks'
import { VEHICLES, type Defined } from './registry'

export type { VehicleDef } from './def'
export type { MovementStep, VehicleGauge, VehicleHooks, VehicleNow } from './hooks'

export interface VehicleInfo { id: string; name: string; note: string; class: string; model: string; /** what is wrong with it: then a striped cart stands in */ problems: string[] }

export interface VehiclesApi {
  /**
   * Bring a vehicle, as plain data (docs/guide/vehicles.md), with what it does beside that. From now on it is in Tab's
   * round, the menu, `api.modes` and points like any other. The answer says what is wrong with it, in words.
   */
  define(def: VehicleDef, hooks?: VehicleHooks): Defined
  /** only the hooks, for one that is there already */
  hook(id: string, hooks: VehicleHooks): boolean
  /** a movement model of your own: its name, the numbers it takes, and a step. Then say `movement: { model: '<name>' }` */
  movement(name: string, info: MovementInfo, step: MovementStep): string | null
  /** every vehicle there is, whoever brought it */
  list(): VehicleInfo[]
  /** all of one, every field filled in; a copy */
  get(id: string): WholeVehicle | null
  /** what is wrong with a definition, without bringing it */
  check(def: VehicleDef): Checked
  /** put the player in it, here or at a place */
  ride(id: string, at?: ModePlace): boolean
}

let count = 0
/** one program's hold on it. `run` calls the program's own functions, so that one that throws stops it and says so */
export function programVehicles(modes: () => ModesApi, cleanups: (() => void)[], run: (fn: () => void) => void, note: (line: string) => void = () => {}): VehiclesApi {
  const owner = `program-${++count}`
  let held = false
  const hold = () => { if (!held) { held = true; cleanups.push(() => { VEHICLES.remove('program', { owner }); VEHICLES.removeMovement({ owner }); dropHooks(owner) }) } }
  return {
    define(def, hooks) {
      hold()
      const r = VEHICLES.define(def, 'program', owner)
      for (const e of r.errors) note(`vehicle ${r.id || '?'}: ${e}`)
      if (hooks && r.id) setHooks(r.id, hooks, owner, run)
      return r
    },
    hook(id, hooks) { if (!VEHICLES.has(id)) return false; hold(); setHooks(id, hooks, owner, run); return true },
    movement(name, info, step) {
      hold()
      const no = VEHICLES.addMovement(name, info, owner)
      if (no) note(no)
      else setStep(name, step, owner, run)
      return no
    },
    list: () => VEHICLES.list().map((v) => ({ id: v.id, name: v.def.name, note: v.def.note, class: v.def.class, model: v.def.movement.model, problems: [...v.problems] })),
    get: (id) => { const v = VEHICLES.get(id); return v ? structuredClone(v.def) : null },
    check: (def) => VEHICLES.check(def),
    ride: (id, at) => VEHICLES.has(id) && modes().set(id, at),
  }
}
