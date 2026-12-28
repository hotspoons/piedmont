// Magic, weapons and things to pick up, as a program is offered them: `api.magic`, `api.weapons` and
// `api.pickups`. The rules are game/powers; this is the boundary every call crosses, so numbers that
// are not numbers are refused and nothing here throws. A dry run has all of it, on its flat field.
import { WEAPON_PRESETS, weaponPresetDoc } from '../combat/weaponpresets'
import type { WeaponDoc, WeaponKind } from '../combat/weapons'
import { Pickups, type Pickup, type PickupGives, type PickupSpec, type PlacedPickup } from '../powers/pickups'
import { type CastAnswer, type Holder, type PowerEvent, type PowerEventKind, type Powers } from '../powers/powers'
import { SPELLS, type Spell, type SpellDoes, type SpellSpec } from '../powers/spells'
import type { RunPeople, Who } from './peopleapi'
import type { Vec3 } from './program'

/** What the app gives a program for these. Absent: the run's own, on a flat field. */
export interface PowersHost {
  pickups: () => Pickups
  /** the rows the Pick-ups tab placed for this level, there or waiting */
  placed: () => PlacedPickup[]
  place: (id: string) => string | null
  listen: (fn: (e: PowerEvent) => void) => () => void
  taken: (fn: (e: PickupTaken) => void) => () => void
  /** what a driver with nothing in hand has; undefined: what the world says */
  sidearm?: (id: string | null | undefined) => boolean
  /** may aircraft shoot; undefined: what the world says */
  aircraft?: (on: boolean | undefined) => void
}

/** The player took something. */
export interface PickupTaken {
  id: string
  name: string
  gives: PickupGives
  item: string
  x: number
  y: number
  z: number
}

/** A spell somebody knows, as it stands this frame. */
export interface SpellState {
  id: string
  name: string
  note: string
  does: SpellDoes
  cost: number
  /** 0 is ready, 1 has only just been cast */
  cooling: number
  /** the one the cast key casts */
  picked: boolean
}

/** What somebody holds and what is left in it. `rounds` is null for what never runs out. */
export interface WeaponState {
  id: string
  kind: WeaponKind
  rounds: number | null
  spare: number
  reloading: boolean
  held: boolean
}

/**
 * MAGIC. A spell is a row of numbers: start from one of ours, or say what it does and what it costs.
 * T casts the one that is picked, Z picks the next.
 *
 *     api.magic.teach('spark')
 *     api.magic.teach({ id: 'thunder', name: 'Thunder', base: 'nova', radius: 14, cost: 70, colour: '#9fd8ff' })
 *     api.magic.teach({ id: 'wings', name: 'Wings', does: 'call', cost: 35, cool: 3 })
 *     api.magic.on('cast', (e) => { if (e.what === 'wings') api.modes.set('winged') })
 *
 * `who` is the player unless said; anybody in `api.npcs` can be taught, and casts by themselves.
 */
export interface MagicApi {
  /** the ones to start from */
  spells(): Spell[]
  teach(spell: string | SpellSpec, who?: Who): boolean
  /** one, or all of them */
  forget(id?: string, who?: Who): void
  known(who?: Who): SpellState[]
  pick(id: string, who?: Who): boolean
  /** cast now, at a place, at somebody, or straight ahead. What came of it: 'ok', or why not */
  cast(id: string, at?: Vec3 | Who | null, who?: Who): CastAnswer
  /** what is left to cast with, the most there can be, and what comes back a second */
  breath(who?: Who): { now: number; max: number; regen: number }
  /** change any of the three */
  tune(set: { now?: number; max?: number; regen?: number }, who?: Who): void
  /** take breath for something of the program's own. False, and nothing taken, when there is not enough */
  spend(amount: number, who?: Who): boolean
  /**
   * 'cast', 'charge' (somebody is about to), 'burst' (one went off, at e.x e.y e.z), 'ended' (a ward or
   * a haste is over), 'refused' (`e.why`), 'learnt'. `e.what` is the spell, `e.id` who: 'player' or theirs.
   */
  on(event: PowerEventKind, fn: (e: PowerEvent) => void): void
}

/** WEAPONS in the hand, the player's unless `who` is said. The strike key uses what is held; Y takes the next. */
export interface WeaponsApi {
  list(): { id: string; name: string; note: string; kind: WeaponKind }[]
  /** carry one and hold it. `rounds` is what comes with it beside a full magazine */
  give(id: string, rounds?: number, who?: Who): boolean
  /** one, or everything */
  drop(id?: string, who?: Who): void
  /** put one carried into the hand; null is bare hands */
  hold(id: string | null, who?: Who): boolean
  held(who?: Who): WeaponState | null
  carried(who?: Who): WeaponState[]
  /** one shot of what is held, at a place, at somebody, or straight ahead */
  fire(at?: Vec3 | Who | null, who?: Who): CastAnswer
  reload(who?: Who): boolean
  /**
   * What the player has to hold out of the window of a vehicle with no weapons of its own, when they
   * carry no gun: a weapon's id, or null for nothing. Theirs only while they are in the vehicle, and it
   * does not run out. Without this the world's own setting holds, which is nothing unless its author chose one.
   */
  sidearm(id: string | null): boolean
  /** may helicopters and planes fire their guns in this game */
  aircraft(on: boolean): void
  /** 'fired', 'reload', 'burst', 'refused' */
  on(event: PowerEventKind, fn: (e: PowerEvent) => void): void
}

/** One thing lying about, as it is this frame. `there` is false while it waits to come back. */
export interface PickupState extends PickupTaken { there: boolean }

/**
 * THINGS TO PICK UP: health, breath, weapons, spells, and tokens that only tell the program. Taken by
 * going there, on foot or in anything unless `afoot` is set; `again` brings one back after so many seconds.
 *
 *     api.pickups.add({ gives: 'health', x, y, again: 30 })
 *     api.pickups.add({ id: 'key', gives: 'token', x, y, z: roof.z, beam: true })
 *     api.pickups.on('taken', (e) => { if (e.id === 'key') api.finish('win') })
 */
export interface PickupsApi {
  /** its id, or null when it is not one */
  add(spec: PickupSpec): string | null
  /** the rows the Pick-ups tab placed for this level, there already or waiting */
  placed(): PlacedPickup[]
  /** bring in a waiting row */
  place(id: string): string | null
  get(id: string): PickupState | null
  list(): PickupState[]
  remove(id: string): boolean
  /** somewhere else, this frame: one that runs away, or drifts. With no z it stays at the height it is told by the ground */
  move(id: string, to: { x: number; y: number; z?: number | null }): boolean
  clear(): void
  on(event: 'taken', fn: (e: PickupTaken) => void): void
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const vec = (v: unknown): v is Vec3 => !!v && typeof v === 'object' && finite((v as Vec3).x) && finite((v as Vec3).y) && finite((v as Vec3).z)

export const takenOf = (p: Pickup): PickupTaken => ({ id: p.id, name: p.name, gives: p.gives, item: p.item, x: p.x, y: p.y, z: p.z })

export class RunPowers {
  readonly magic: MagicApi
  readonly weapons: WeaponsApi
  readonly pickups: PickupsApi
  private readonly host: PowersHost | undefined
  private readonly people: RunPeople
  private readonly guard: (fn: () => void) => void
  private own: Pickups | null = null
  private was: { x: number; y: number; z: number } | null = null
  private readonly offs: (() => void)[] = []
  private hears = false
  private lends = false
  private readonly fns = new Map<PowerEventKind, ((e: PowerEvent) => void)[]>()
  private readonly takes: ((e: PickupTaken) => void)[] = []

  constructor(host: PowersHost | undefined, people: RunPeople, guard: (fn: () => void) => void) {
    this.host = host
    this.people = people
    this.guard = guard
    const P = () => this.powers()
    const one = (who: Who | undefined) => people.entity(who)
    const holder = (who: Who | undefined): Holder | null => { const e = one(who); return e === null ? null : P().of(e) }
    const place = (at: Vec3 | Who | null | undefined): { at: Vec3 | null; target: number } => {
      if (vec(at)) return { at, target: 0 }
      const e = at === undefined || at === null || typeof at === 'object' ? null : one(at), s = e === null ? null : people.crowd().soul(e)
      return s ? { at: { x: s.x, y: s.y, z: s.z + 1 }, target: s.e } : { at: null, target: 0 }
    }
    const on = (event: PowerEventKind, fn: (e: PowerEvent) => void) => {
      if (typeof fn !== 'function') return
      this.fns.set(event, [...(this.fns.get(event) ?? []), fn])
      if (host && !this.hears) { this.hears = true; people.crowd(); this.offs.push(host.listen((e) => this.tell(e))) }
    }

    this.magic = {
      spells: () => structuredClone(SPELLS) as Spell[],
      teach: (s, who) => { const e = one(who); return e !== null && !!P().teach(e, s) },
      forget: (id, who) => { const e = one(who); if (e !== null) P().forget(e, id) },
      known: (who) => { const h = holder(who); return h ? h.spells.map((s, i) => ({ id: s.id, name: s.name, note: s.note, does: s.does, cost: s.cost, cooling: P().cooling(h.e, s.id), picked: i === h.picked })) : [] },
      pick: (id, who) => { const e = one(who); return e !== null && P().pick(e, id) },
      cast: (id, at, who) => { const e = one(who), to = place(at); return e === null ? 'unknown' : P().cast(e, id, to.at, to.target) },
      breath: (who) => { const h = holder(who); return { now: h?.breath ?? 0, max: h?.max ?? 0, regen: h?.regen ?? 0 } },
      tune: (set, who) => {
        const h = holder(who)
        if (!h || !set) return
        if (finite(set.max)) h.max = Math.max(1, set.max)
        if (finite(set.regen)) h.regen = Math.max(0, set.regen)
        h.breath = Math.min(h.max, Math.max(0, finite(set.now) ? set.now : h.breath))
      },
      spend: (n, who) => {
        const h = holder(who)
        if (!h || !finite(n) || n < 0 || h.breath < n) return false
        h.breath -= n
        if (n > 0) h.spentAt = P().t
        return true
      },
      on,
    }

    const doc = (id: string): WeaponDoc | null => people.weaponDoc(id)
    const state = (h: Holder, i: number): WeaponState => {
      const a = h.arms[i]
      return { id: a.id, kind: a.doc.kind, rounds: Number.isFinite(a.rounds) && a.doc.magazine > 0 ? a.rounds : null, spare: a.spare, reloading: a.reloadAt > 0, held: i === h.held }
    }
    this.weapons = {
      sidearm: (id) => {
        if (id !== null && typeof id !== 'string') return false
        if (host?.sidearm && !this.lends) { this.lends = true; this.offs.push(() => host.sidearm?.(undefined)) }
        return host?.sidearm ? host.sidearm(id) : id === null || (people.weaponDoc(id) ?? { kind: 'melee' }).kind !== 'melee'
      },
      aircraft: (ok) => { host?.aircraft?.(!!ok); this.offs.push(() => host?.aircraft?.(undefined)) },
      list: () => WEAPON_PRESETS.map((w) => ({ id: w.id, name: w.name, note: w.note, kind: weaponPresetDoc(w.id)!.kind })),
      give: (id, rounds, who) => { const e = one(who), d = typeof id === 'string' ? doc(id) : null; return e !== null && !!d && P().give(e, id, d, finite(rounds) ? Math.max(0, rounds) : undefined) },
      drop: (id, who) => { const e = one(who); if (e !== null) P().drop(e, id) },
      hold: (id, who) => { const e = one(who); return e !== null && P().hold(e, id) },
      held: (who) => { const h = holder(who); return h && h.arms[h.held] ? state(h, h.held) : null },
      carried: (who) => { const h = holder(who); return h ? h.arms.map((_, i) => state(h, i)) : [] },
      fire: (at, who) => { const e = one(who), to = place(at); return e === null ? 'unknown' : P().fire(e, to.at, to.target) },
      reload: (who) => { const e = one(who); return e !== null && P().reload(e) },
      on,
    }

    const lying = () => this.lying()
    const seen = (p: Pickup): PickupState => ({ ...takenOf(p), there: !p.backAt })
    this.pickups = {
      add: (spec) => { people.crowd(); return lying().add(spec)?.id ?? null },
      placed: () => structuredClone(host?.placed() ?? []),
      place: (id) => (typeof id === 'string' && host ? (people.crowd(), host.place(id)) : null),
      get: (id) => { const p = lying().find(id); return p && seen(p) },
      list: () => lying().list.map(seen),
      remove: (id) => (people.crowd(), lying().remove(id)),
      move: (id, to) => {
        const p = lying().find(id)
        if (!p || !to || !finite(to.x) || !finite(to.y)) return false
        p.x = to.x
        p.y = to.y
        p.loose = !finite(to.z)
        if (finite(to.z)) p.z = to.z
        return true
      },
      clear: () => { people.crowd(); lying().clear() },
      on: (event, fn) => {
        if (event !== 'taken' || typeof fn !== 'function') return
        if (host && !this.takes.length) { people.crowd(); this.offs.push(host.taken((e) => this.took(e))) }
        this.takes.push(fn)
      },
    }
  }

  private powers(): Powers { return this.people.crowd().powers! }
  private lying(): Pickups { return this.host ? this.host.pickups() : (this.own ??= new Pickups(() => 0)) }
  private tell(e: PowerEvent): void { for (const fn of this.fns.get(e.kind) ?? []) this.guard(() => fn({ ...e })) }
  private took(e: PickupTaken): void { for (const fn of this.takes) this.guard(() => fn({ ...e })) }

  /** a dry run's own, by the run's clock; the app steps its own */
  tick(dt: number): void {
    if (this.host) return
    const c = this.people.dry
    if (!c?.powers) return
    for (let left = Math.min(5, dt); left > 1e-6; left -= 0.05) c.powers.step(Math.min(0.05, left))
    for (const e of c.powers.drain()) this.tell(e)
    if (!this.own?.list.length) return
    const { me } = c, at = { x: me.x, y: me.y, z: me.z }
    const got = this.own.step(dt, { ...at, girth: me.girth, afoot: true }, this.was, (p) => c.powers!.take(me.e, p, (id) => this.people.weaponDoc(id)))
    this.was = at
    for (const p of got) this.took(takenOf(p))
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off()
    this.fns.clear()
    this.takes.length = 0
    this.own = null
    this.was = null
    this.hears = false
  }
}
