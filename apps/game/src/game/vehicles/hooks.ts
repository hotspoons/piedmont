// What TypeScript does beside a vehicle's data: its hooks, and movement models a program brings.
//
// The data says what a vehicle IS and can be loaded by anything. A hook says what it DOES beyond that, and only
// ever lives here: a core written in another language steps the numbers and calls out to these.
//
// A hook that throws is told to whoever brought it (`guard`), and the vehicle goes on without it.
import type { Around, Intent, ModeState } from '../modes/motion'
import type { ModeRow } from '../modes/registry'

/** a vehicle somebody is in, as a hook sees it */
export interface VehicleNow {
  /** the vehicle's id */
  id: string
  /**
   * Where it is and how it moves: x east, y up, z SOUTH, metres; yaw 0 is north and grows to the east. Yours to change,
   * but for the car model, whose body belongs to the physics: there it is a copy to read, and `push` is how to move it.
   */
  state: ModeState
  /** what the player is asking for, -1 to 1; change it in `before` and the vehicle does that instead */
  keys: Intent
  /** the ground, the walls and the water about it; null for the car model */
  around: Around | null
  /** seconds since it was got into */
  time: number
  /** a push: m/s added to its speed, east, up, south */
  push(x: number, y: number, z: number): void
  /** yours to keep things in from one step to the next; empty when it is got into */
  own: Record<string, unknown>
}
export interface VehicleGauge { label: string; value: string | number }
export interface VehicleHooks {
  /** somebody has got in, or been given it */
  spawn?: (v: VehicleNow) => void
  /** before it moves: change `v.keys` and it is as if the player had pressed that */
  before?: (v: VehicleNow, dt: number) => void
  /** in place of its movement model. Return false to let the model do this step after all. Not for the car model */
  step?: (v: VehicleNow, dt: number) => boolean | void
  /** after it has moved */
  after?: (v: VehicleNow, dt: number) => void
  /** they have got out */
  leave?: (v: VehicleNow) => void
  /** what the dashboard shows besides the usual */
  gauges?: (v: VehicleNow) => VehicleGauge[]
}

/** a movement model: moves the state on by `dt`. `spec` is the vehicle's `movement` group, every field filled in */
export type MovementStep = (v: VehicleNow, spec: Record<string, unknown>, dt: number) => void

type Guard = (fn: () => void) => void
interface HeldHooks { hooks: VehicleHooks; owner: string; guard: Guard }
const HOOKS = new Map<string, HeldHooks>()
const STEPS = new Map<string, { step: MovementStep; owner: string; guard: Guard }>()

const plain: Guard = (fn) => { try { fn() } catch (e) { console.warn('vehicle hook:', e) } }

export function setHooks(id: string, hooks: VehicleHooks, owner = '', guard: Guard = plain): void { HOOKS.set(id, { hooks, owner, guard }) }
export function setStep(name: string, step: MovementStep, owner = '', guard: Guard = plain): void { STEPS.set(name, { step, owner, guard }) }
export function dropHooks(owner: string): void {
  for (const [k, h] of [...HOOKS]) if (h.owner === owner) HOOKS.delete(k)
  for (const [k, h] of [...STEPS]) if (h.owner === owner) STEPS.delete(k)
}
export const hooksOf = (id: string): VehicleHooks | null => HOOKS.get(id)?.hooks ?? null

/** One vehicle with somebody in it, and the hooks it has. Made when they get in, ended when they get out. */
export class Ridden {
  readonly now: VehicleNow
  private readonly pushes: (x: number, y: number, z: number) => void
  constructor(id: string, state: ModeState, keys: Intent, around: Around | null, push?: (x: number, y: number, z: number) => void) {
    this.pushes = push ?? ((x, y, z) => { const v = this.now.state.vel; v.x += x; v.y += y; v.z += z })
    this.now = { id, state, keys, around, time: 0, own: {}, push: (x, y, z) => { if ([x, y, z].every(Number.isFinite)) this.pushes(x, y, z) } }
    this.call('spawn', 0)
  }
  /** true when it was there and went well; a hook that threw is taken off, so that it is told once and not every frame */
  private call(name: Exclude<keyof VehicleHooks, 'gauges'>, dt: number): boolean {
    const h = HOOKS.get(this.now.id), fn = h?.hooks[name]
    if (!h || !fn) return false
    let ok = false
    const said: { is?: unknown } = {}
    h.guard(() => { said.is = fn(this.now, dt); ok = true })
    if (!ok) { const { [name]: _gone, ...rest } = h.hooks; h.hooks = rest }
    return ok && said.is !== false
  }
  /** once a frame, before anything moves; what the player is asking for as the hook leaves it */
  before(state: ModeState, keys: Intent, dt: number): Intent {
    this.now.state = state
    this.now.keys = HOOKS.has(this.now.id) ? { ...keys } : keys
    this.now.time += dt
    this.call('before', dt)
    return this.now.keys
  }
  /** a step of the hook's own in place of the model's; false: the model is to do it */
  step(dt: number): boolean { return this.call('step', dt) && sound(this.now.state) }
  after(dt: number): void { if (this.call('after', dt)) sound(this.now.state) }
  leave(): void { this.call('leave', 0) }
  gauges(): VehicleGauge[] {
    const h = HOOKS.get(this.now.id), fn = h?.hooks.gauges
    let out: VehicleGauge[] = []
    if (h && fn) h.guard(() => { const g = fn(this.now); if (Array.isArray(g)) out = g.slice(0, 6).map((x) => ({ label: String(x.label).slice(0, 24), value: String(x.value).slice(0, 24) })) })
    return out
  }
}

/** the last state that made sense, for a hook that divides by nothing */
const good = new WeakMap<ModeState, { at: ModeState['at']; yaw: number }>()
function sound(s: ModeState): boolean {
  if ([s.at.x, s.at.y, s.at.z, s.vel.x, s.vel.y, s.vel.z, s.yaw, s.pitch, s.roll, s.speed].every(Number.isFinite)) { good.set(s, { at: { ...s.at }, yaw: s.yaw }); return true }
  const g = good.get(s)
  Object.assign(s, { at: { ...(g?.at ?? { x: 0, y: 0, z: 0 }) }, vel: { x: 0, y: 0, z: 0 }, yaw: g?.yaw ?? 0, pitch: 0, roll: 0, speed: 0 })
  return false
}

const kept = new WeakMap<ModeState, Record<string, unknown>>()
/** the step of a movement model that is not the engine's; false when no program has brought it */
export function stepOther(row: ModeRow, s: ModeState, c: Intent, dt: number, world: Around): boolean {
  const spec = row.motion as unknown as Record<string, unknown> & { model: string }, m = STEPS.get(spec.model)
  if (!m) return false
  let own = kept.get(s)
  if (!own) kept.set(s, (own = {}))
  const v: VehicleNow = { id: '', state: s, keys: c, around: world, time: 0, own, push: (x, y, z) => { s.vel.x += x; s.vel.y += y; s.vel.z += z } }
  let ok = false
  m.guard(() => { m.step(v, spec, dt); ok = true })
  if (!ok) STEPS.delete(spec.model)
  return ok && sound(s)
}
