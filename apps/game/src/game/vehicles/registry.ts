// Every vehicle there is, by id: the one place that knows.
//
// A definition (def.ts) goes in through `define`, whoever wrote it: the engine's own files (library/), the asset
// library, the world, a level's program. They lie in layers, the later over the earlier, so a world may put its
// own `atv` over the engine's, and the engine's is back when that world is left.
//
// NOTHING HERE THROWS AND NOTHING IS REFUSED IN SILENCE. A definition with a mistake in it is still there under
// its name, as a striped cart that drives, with what is wrong in `problems`: a world with one bad vehicle is a
// world with one odd-looking vehicle.
//
// Definitions are worked out when they are asked for and not when they arrive, so the order of files does not
// matter, nor whether a movement model comes before or after the vehicle that is moved by it.
import { recipeFaults, type EngineRecipe } from '../vehicle/enginerecipe'
import { DRIVE_PROFILE_NUMBER_KEYS } from '@apex/engine/physics/profiles'
import type { VehicleDoc } from '../vehicle/vehicles'
import { SCHEMA, checkVehicle, nearest, resolveVehicle, unpackVehicles } from './check.mjs'
import type { CheckContext, MovementInfo, WholeVehicle } from './types'
import type { ModeRow } from '../modes/registry'
import { docOf, rowOf } from './compile'
import type { VehicleDef } from './def'

/** who a definition came from; a later one lies over an earlier one of the same id */
export const LAYERS = ['builtin', 'library', 'world', 'program'] as const
export type Layer = (typeof LAYERS)[number]
/** definitions one layer may hold */
const MOST = 1000

/** a vehicle, ready for use. Look it up when you need it: another may take its place */
export interface Vehicle {
  id: string
  layer: Layer
  /** as it was written */
  raw: VehicleDef
  /** with everything filled in: plain data, and all that a core needs */
  def: WholeVehicle
  /** what the game asks about it */
  row: ModeRow
  /** a car's physics and sound; null for what is not on the car model */
  doc: VehicleDoc | null
  /** why it is a striped cart; empty when nothing is wrong */
  problems: string[]
  /** what is odd about it and does not stop it */
  warnings: string[]
}
export interface Defined { ok: boolean; id: string; errors: string[]; warnings: string[] }

interface Held { raw: VehicleDef; layer: Layer; owner: string }

/** what stands in for one that cannot be used: it drives, and nobody takes it for finished */
const cart = (id: string, name: string): VehicleDef => ({
  vehicle: 1, id, name, note: 'something is wrong with this vehicle: see the console or the editor', tab: false, mass: 300,
  size: { length: 2.2, width: 1.2, height: 1.3 }, enter: 'Get on', seats: [{ at: [-0.3, 0.75, 0], pose: 'sit' }], movement: { model: 'wheels', lean: 0, top: 20, cruise: 12 },
  model: {
    parts: [
      ...[-0.75, -0.25, 0.25, 0.75].map((x, i) => ({ shape: 'block' as const, at: [x, 0.5, 0] as [number, number, number], size: [0.5, 0.3, 1] as [number, number, number], colour: i % 2 ? '#111111' : '#ff00cc' })),
      ...[[0.7, 0.55], [0.7, -0.55], [-0.7, 0.55], [-0.7, -0.55]].map(([x, z]) => ({ shape: 'wheel' as const, at: [x, 0.3, z] as [number, number, number], radius: 0.3, width: 0.14, does: x > 0 ? 'steer-roll' as const : 'roll' as const })),
    ],
  },
})

const said = (v: unknown, most = 60) => (typeof v === 'string' && v.trim() ? v.slice(0, most) : '')

export class VehicleRegistry {
  /** by id, the definitions that have it, the uppermost last */
  private readonly held = new Map<string, Held[]>()
  private readonly made = new Map<string, Vehicle>()
  /** what was worked out before the last change: an unchanged vehicle stays the same object */
  private readonly before = new Map<string, Vehicle>()
  private readonly models = new Map<string, { info: MovementInfo; owner: string }>()
  private readonly fns = new Set<() => void>()
  /** the carts for names nobody has defined */
  private readonly missing = new Map<string, Vehicle>()
  private sorted: Vehicle[] | null = null

  private changed(): void {
    for (const [id, v] of this.made) this.before.set(id, v)
    this.made.clear()
    this.missing.clear()
    this.sorted = null
    for (const fn of [...this.fns]) try { fn() } catch (e) { console.warn('vehicles:', e) }
  }
  /** told after every change; returns the way to stop */
  onChange(fn: () => void): () => void {
    this.fns.add(fn)
    return () => { this.fns.delete(fn) }
  }

  /* ---- putting in and taking out ---- */

  /**
   * Put a vehicle in. The answer says what is wrong with it; it is there either way, unless it has no usable id.
   * `owner` is who may take it out again: a program's id, a file's name.
   */
  define(raw: unknown, layer: Layer = 'program', owner = ''): Defined {
    const r = this.put(raw, layer, owner)
    if (r) return r
    this.changed()
    return this.report((raw as VehicleDef).id)
  }
  /** many at once, or a file of them: they may extend one another in any order */
  defineAll(from: unknown, layer: Layer = 'program', owner = ''): Defined[] {
    const { vehicles, error } = unpackVehicles(from), out: Defined[] = [], ids: string[] = []
    if (error) return [{ ok: false, id: '', errors: [error], warnings: [] }]
    for (const v of vehicles) { const bad = this.put(v, layer, owner); if (bad) out.push(bad); else ids.push(v.id) }
    if (ids.length) this.changed()
    return [...out, ...ids.map((id) => this.report(id))]
  }
  private put(raw: unknown, layer: Layer, owner: string): Defined | null {
    const id = (raw as VehicleDef | null)?.id
    const no = (e: string): Defined => ({ ok: false, id: said(id), errors: [e], warnings: [] })
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(id)) return no(checkVehicle(raw).errors.find((e) => /\bid\b/.test(e)) ?? 'A vehicle needs an id: small letters, digits and dashes.')
    let own: VehicleDef
    // a copy, so that nobody changes it from outside, and so that it really is plain data
    try { own = JSON.parse(JSON.stringify(raw)) } catch { return no(`${id} has to be plain data.`) }
    let n = 0
    for (const s of this.held.values()) for (const h of s) if (h.layer === layer) n++
    if (n >= MOST) return no(`There are ${MOST} vehicles here already.`)
    const rest = (this.held.get(id) ?? []).filter((h) => h.layer !== layer)
    rest.push({ raw: own, layer, owner })
    this.held.set(id, rest.sort((a, b) => LAYERS.indexOf(a.layer) - LAYERS.indexOf(b.layer)))
    return null
  }
  private report(id: string): Defined {
    const v = this.use(id)
    return { ok: !v.problems.length, id, errors: v.problems, warnings: v.warnings }
  }
  /** take out what a layer holds: one id, all of one owner's, or all of it */
  remove(layer: Layer, which: { id?: string; owner?: string } = {}): void {
    let any = false
    for (const [id, stack] of [...this.held]) {
      const left = stack.filter((h) => h.layer !== layer || (which.id !== undefined && which.id !== id) || (which.owner !== undefined && which.owner !== h.owner))
      if (left.length === stack.length) continue
      any = true
      if (left.length) this.held.set(id, left)
      else this.held.delete(id)
    }
    if (any) this.changed()
  }

  /* ---- movement models ---- */

  /** the engine's own movement models and those programs brought */
  movements(): Record<string, MovementInfo> {
    return { ...SCHEMA.models, ...Object.fromEntries([...this.models].map(([k, v]) => [k, v.info])) }
  }
  /** what a new movement model is called and the numbers it takes; how it moves is kept elsewhere (movement.ts) */
  addMovement(name: string, info: MovementInfo, owner = ''): string | null {
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(name)) return 'A movement model needs a name of small letters, digits and dashes.'
    if (Object.hasOwn(SCHEMA.models, name)) return `"${name}" is one of the engine's own movement models: call yours something else.`
    this.models.set(name, { info, owner })
    this.changed()
    return null
  }
  removeMovement(which: { name?: string; owner?: string }): void {
    let any = false
    for (const [name, m] of [...this.models]) if ((which.name === undefined || which.name === name) && (which.owner === undefined || which.owner === m.owner)) any = this.models.delete(name) || any
    if (any) this.changed()
  }

  /* ---- asking ---- */

  has(id: string): boolean { return this.held.has(id) }
  /** the vehicle of that name, or null when nobody has defined one */
  get(id: string): Vehicle | null {
    const stack = this.held.get(id)
    if (!stack) return null
    let v = this.made.get(id)
    if (!v) {
      v = this.make(stack[stack.length - 1])
      const old = this.before.get(id)
      if (old && old.layer === v.layer && same(old.def, v.def) && same(old.problems, v.problems)) v = Object.assign(old, { raw: v.raw, warnings: v.warnings })
      this.made.set(id, v)
    }
    return v
  }
  /** the vehicle of that name, or the cart in its place: for a level or a save that names one that is gone */
  use(id: string): Vehicle {
    const v = this.get(id) ?? this.missing.get(id)
    if (v) return v
    const n = nearest(id, [...this.held.keys()])
    const cartFor = this.stand({ raw: cart(id, said(id) || 'Unknown'), layer: 'program', owner: '' }, [`There is no vehicle called "${id}".${n ? ` Did you mean ${n}?` : ''}`])
    this.missing.set(id, cartFor)
    return cartFor
  }
  /** all that can be driven, in their order; `abstract` ones, which are only there to be extended, on request */
  list(abstract = false): Vehicle[] {
    this.sorted ??= [...this.held.keys()].map((id) => this.get(id)!).sort((a, b) => a.def.order - b.def.order || (a.id < b.id ? -1 : 1))
    return abstract ? [...this.sorted] : this.sorted.filter((v) => !v.def.abstract)
  }
  /** what is wrong with one that is not in here yet, as `define` would find it */
  check(raw: unknown, layer: Layer = 'program'): Defined {
    const id = said((raw as VehicleDef | null)?.id)
    const r = checkVehicle(raw, this.context({ raw: raw as VehicleDef, layer, owner: '' }))
    return { ok: r.ok, id, errors: r.errors, warnings: r.warnings }
  }

  /* ---- working one out ---- */

  /** what a definition extends: another from the top down, one of its own name from beneath it */
  private context(h: Held): CheckContext {
    const taken = new Map<string, number>()
    return {
      get: (id) => {
        const stack = this.held.get(id) ?? [], under = id === h.raw?.id ? stack.filter((x) => LAYERS.indexOf(x.layer) < LAYERS.indexOf(h.layer)) : stack
        const n = taken.get(id) ?? 0
        taken.set(id, n + 1)
        // past the last of that name it goes round in a circle, and the resolver says so
        return under[under.length - 1 - n]?.raw ?? (id === h.raw?.id ? h.raw : under[0]?.raw) ?? null
      },
      ids: () => [...this.held.keys()].filter((id) => id !== h.raw?.id),
      movements: Object.fromEntries([...this.models].map(([k, v]) => [k, v.info])),
      handling: [...DRIVE_PROFILE_NUMBER_KEYS] as string[],
      programs: true,
    }
  }
  private make(h: Held): Vehicle {
    try {
      const r = checkVehicle(h.raw, this.context(h))
      if (!r.ok) return this.stand(h, r.errors, r.warnings)
      const w = resolveVehicle(h.raw, this.context(h))
      if (!w.def) return this.stand(h, [w.error], r.warnings)
      const engine = w.def.sounds?.recipe ? recipeFaults(w.def.sounds.recipe as EngineRecipe) : []
      if (engine.length) return this.stand(h, engine.map((e) => `sounds.recipe: ${e}.`), r.warnings)
      return this.vehicle(h, w.def, [], r.warnings)
    } catch (e) {
      return this.stand(h, [`It could not be read: ${e instanceof Error ? e.message : String(e)}`])
    }
  }
  private vehicle(h: Held, def: WholeVehicle, problems: string[], warnings: string[]): Vehicle {
    return { id: h.raw.id, layer: h.layer, raw: h.raw, def, row: rowOf(def, this.movements()[def.movement.model]), doc: docOf(def), problems, warnings }
  }
  private stand(h: Held, problems: string[], warnings: string[] = []): Vehicle {
    const w = resolveVehicle(cart(h.raw.id, said(h.raw.name) || h.raw.id))
    if (!w.def) throw new Error(w.error)
    return this.vehicle(h, w.def, problems, warnings)
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** the one the game uses; the engine's own are put into it by library.ts */
export const VEHICLES = new VehicleRegistry()
