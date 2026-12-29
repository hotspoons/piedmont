// What goes into a car with its driver, and comes out again when it is asked for.
//
// Rich, 2026-12-28: any human may get into a car, on a skateboard or with wings as well as on foot. What they wore or
// rode stays in that car. They get out wearing nothing, and beside the car they may put any of it on again: "if it fits
// in a car and you wore it getting into your car, you can wear it when you get out".
//
// What fits is the vehicle's own say (`fits` in its definition). Pure: no DOM, no car. A car is only a key here.
import type { ModeId } from './registry'

/** m from the car's side: as far as somebody goes and is still "at the car" */
export const GEAR_REACH = 6
/** s the shared button is held before the list comes up */
export const GEAR_HOLD_S = 0.35

export class CarGear {
  private readonly held = new WeakMap<object, ModeId[]>()
  /** what was put on out of a car and then left standing about, by the thing itself */
  private readonly lent = new WeakMap<object, object>()

  /** got into this car with it. It is in the car from now on */
  stow(car: object, id: ModeId): void {
    const has = this.held.get(car) ?? []
    if (!has.includes(id)) this.held.set(car, [...has, id])
  }
  of(car: object | null | undefined): readonly ModeId[] { return (car && this.held.get(car)) || [] }

  /** it came out of this car and lies about: put on again from the car, it is this one and not a second */
  leftOut(thing: object, car: object): void { this.lent.set(thing, car) }
  isFrom(thing: object, car: object): boolean { return this.lent.get(thing) === car }
}

export interface GearRow { id: string; label: string; detail?: string; off?: boolean }
/** back on the feet: the row that puts away what is worn */
export const BARE = 'bare'

/** the list beside a car: what is in it, and out of what is worn now. Empty: there is nothing to choose */
export function gearRows(inCar: readonly ModeId[], wearing: ModeId | null, name: (id: ModeId) => string): GearRow[] {
  if (!inCar.length) return []
  return [
    ...(wearing ? [{ id: BARE, label: 'On foot', detail: `${name(wearing)} in the car` }] : []),
    ...inCar.map((id) => ({ id, label: name(id), ...(id === wearing ? { detail: 'on you', off: true } : {}) })),
  ]
}
