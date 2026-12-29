// People and fighting, as a program is offered them: `api.npcs`, `api.health` and `api.fight`.
//
// The crowd itself is game/npc. This is the boundary every program call crosses: ids and entities are
// both accepted, numbers that are not numbers are refused, and nothing here throws.
//
// A DRY RUN HAS THE SAME PEOPLE. With no host behind it a run makes a crowd of its own on an endless
// flat field and steps it, so a program with a fight in it can be played through in a test.
import type { ActorWorld } from '../actors/actorworld'
import { weaponPresetDoc } from '../combat/weaponpresets'
import type { WeaponDoc } from '../combat/weapons'
import { Crowd, type Ground, type NpcEvent, type NpcEventKind } from '../npc/crowd'
import { Powers } from '../powers/powers'
import type { Act, FightRules, FightTuning } from '../npc/fight'
import { NPC_KINDS, kindNote, type Does, type NpcKind, type NpcSpec, type PlacedNpc } from '../npc/npcspecs'

/** What the app gives a program for people. Absent: a crowd of the run's own on a flat field. */
export interface PeopleHost {
  /** the crowd, made when it is first asked for */
  crowd: () => Crowd
  /** the crowd if there is one already */
  peek: () => Crowd | null
  /** the rows the editor placed for this level, there or waiting */
  placed: () => PlacedNpc[]
  /** put a waiting row there; the entities it came to */
  place: (id: string) => number[]
  listen: (fn: (e: NpcEvent) => void) => () => void
  /** the player may fight on foot; null: whenever there is anybody there */
  allow: (on: boolean | null) => void
  /** seconds until a knocked-out player gets up unasked; null: never */
  rise: (seconds: number | null) => void
  /** a weapon by build or preset id */
  weapon?: (id: string) => WeaponDoc | null
  /** everything a program did to the people, undone */
  reset: () => void
}

/** Somebody: an entity, the id they were given, or 'player'. */
export type Who = number | string

/** Somebody as they are this frame. Site metres; `heading_deg` is a compass bearing. */
export interface NpcState {
  entity: number
  id: string
  name: string
  kind: NpcKind
  team: string
  x: number
  y: number
  z: number
  heading_deg: number
  /** m/s */
  speed: number
  health: number
  max: number
  /** what they are told to do, and what their body is in the middle of */
  does: Does
  act: Act
  /** knocked out: there, and doing nothing until revived */
  out: boolean
  /** who they are fighting, or 0 */
  foe: number
  /** m from the player */
  distance: number
  weapon: string | null
}

/** What somebody is told to do: `{ does: 'guard', radius: 12 }`. */
export type NpcTask = Pick<NpcSpec, 'does' | 'who' | 'to' | 'radius'>

export interface NpcFilter {
  team?: string
  does?: Does
  /** within this many metres of `near`, or of the player */
  within?: number
  near?: { x: number; y: number }
  /** true: only those on their feet; false: only the knocked out */
  standing?: boolean
}

/**
 * EVERYBODY ON FOOT WHO IS NOT THE PLAYER. One figure in any colours, with a thing to do and a side to
 * be on. The ones the People tab placed are there already; a program adds its own, tells any of them
 * to do something else, and hears what becomes of them.
 *
 *     const wick = api.npcs.add({ x, y, name: 'Wick', does: 'talk', says: ['Evening.', 'Mind the grey ones.'] })
 *     for (let i = 0; i < 4; i++) api.npcs.add({ x: x + i, y: y + 40, kind: 'thug', team: 'grey', does: 'fight' })
 *     api.npcs.on('out', (e) => { if (e.id !== 'player') api.award(100) })
 *
 * A place inside a wall or a pond becomes the nearest place that is not. Every member takes an entity
 * or an id. Safe anywhere: a dry run has a flat field and the same people.
 */
export interface NpcApi {
  /** the kinds there are, and what each is like */
  kinds(): { id: NpcKind; note: string }[]
  /** put somebody in the world. Their entity, or null when the world is full or the place is no place */
  add(spec: NpcSpec): number | null
  /** the rows the People tab placed for this level, there already or waiting */
  placed(): PlacedNpc[]
  /** bring in a waiting row by its id; the entities it came to (a row may be several people) */
  place(id: string): number[]
  /** the entity behind an id, or null */
  find(id: string): number | null
  get(who: Who): NpcState | null
  /** everybody, nearest first, or the ones a filter lets through */
  list(filter?: NpcFilter): NpcState[]
  /** something else to do. False when there is no such person or no such thing to do */
  tell(who: Who, task: NpcTask): boolean
  /** words over their head */
  say(who: Who, text: string, seconds?: number): boolean
  /** change sides */
  join(who: Who, team: string): boolean
  /** how two sides stand to each other; with a third argument, how they do from now on */
  stance(a: string, b: string, is?: 'friend' | 'neutral' | 'foe'): 'friend' | 'neutral' | 'foe'
  remove(who: Who): boolean
  /** everybody gone */
  clear(): void
  /**
   * Hear what happens to them, and to the player (`e.id === 'player'`): 'hurt', 'down' (off their
   * feet), 'out' (knocked out), 'up', 'caught' (a chaser reached you), 'arrived' (a `go` got there),
   * 'talk' (somebody said their line), 'spotted' (a foe was seen).
   */
  on(event: NpcEventKind, fn: (e: NpcEvent) => void): void
}

/** HEALTH, the player's when nobody is named. Nought is knocked out, not dead: `revive` brings them round. */
export interface HealthApi {
  get(who?: Who): number
  max(who?: Who): number
  /** what is left, and optionally the most there can be */
  set(hp: number, max?: number, who?: Who): number
  hurt(amount: number, who?: Who): number
  heal(amount: number, who?: Who): number
  /** on their feet again, whole or with this much */
  revive(who?: Who, hp?: number): boolean
  out(who?: Who): boolean
}

/** HAND TO HAND. The keys work on foot whenever there is anybody about. */
export interface FightApi {
  /** the rules in force; pass only what changes: `rules({ chain: 4, heavy: { damage: 3 } })`. Null: the defaults */
  rules(set?: FightTuning | null): FightRules
  /** may the player fight on foot: true or false whoever is about, null for "whenever there is somebody" */
  allow(on: boolean | null): void
  /** seconds a knocked-out player lies before getting up unasked (4); null: until `health.revive` */
  rise(seconds: number | null): void
  /** how many may go for one target at a time; the others wait their turn. 2 unless you say */
  attackers(n: number): void
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const FLAT: Ground = { floor: () => 0, wall: () => null, open: () => true, room: (x, y, z) => ({ x, y, z }) }

/** One run's hold on the people: the three groups of calls, and what to undo when it stops. */
export class RunPeople {
  readonly npcs: NpcApi
  readonly health: HealthApi
  readonly fight: FightApi
  private readonly host: PeopleHost | undefined
  private readonly actors: ActorWorld
  private readonly guard: (fn: () => void) => void
  private own: Crowd | null = null
  private touched = false
  private off: (() => void) | null = null
  private readonly fns = new Map<NpcEventKind, ((e: NpcEvent) => void)[]>()
  private rises: number | null = 4
  private outFor = 0

  constructor(host: PeopleHost | undefined, actors: ActorWorld, guard: (fn: () => void) => void) {
    this.host = host
    this.actors = actors
    this.guard = guard
    const crowd = () => this.crowd(), peek = () => this.peek()
    const known = (who: Who | undefined) => this.entity(who)

    this.npcs = {
      kinds: () => NPC_KINDS.map((id) => ({ id, note: kindNote(id) })),
      add: (spec) => {
        if (!spec || typeof spec !== 'object' || !finite(spec.x) || !finite(spec.y)) return null
        const e = crowd().add(spec)
        // a build of the library's own, which the crowd does not know by name
        if (e && typeof spec.weapon === 'string' && spec.weapon && !weaponPresetDoc(spec.weapon)) this.arm(e, spec.weapon)
        return e || null
      },
      placed: () => structuredClone(host?.placed() ?? []),
      place: (id) => (typeof id === 'string' && host ? (crowd(), host.place(id)) : []),
      find: (id) => (typeof id === 'string' ? peek()?.find(id)?.e ?? null : null),
      get: (who) => { const e = known(who); return e === null ? null : this.state(e) },
      list: (f) => {
        const c = peek()
        if (!c) return []
        const at = f?.near && finite(f.near.x) && finite(f.near.y) ? f.near : c.me
        const far = (n: { x: number; y: number }) => Math.hypot(n.x - at.x, n.y - at.y)
        return c.list
          .filter((n) => (!f?.team || n.team === f.team) && (!f?.does || n.task.does === f.does) && (!finite(f?.within) || far(n) <= f!.within!) && (typeof f?.standing !== 'boolean' || (n.f.act !== 'out') === f.standing))
          .sort((a, b) => far(a) - far(b))
          .map((n) => this.state(n.e)!)
      },
      tell: (who, task) => { const e = known(who); return e !== null && !!task && typeof task === 'object' ? crowd().assign(e, task) : false },
      say: (who, text, s) => { const e = known(who); return e !== null && typeof text === 'string' ? crowd().speak(e, text, finite(s) ? s : undefined) : false },
      join: (who, team) => { const e = known(who); return e !== null && typeof team === 'string' ? crowd().setTeam(e, team.trim()) : false },
      stance: (a, b, is) => {
        if (typeof a !== 'string' || typeof b !== 'string') return 'neutral'
        return crowd().stance(a, b, is === 'friend' || is === 'neutral' || is === 'foe' ? is : undefined)
      },
      remove: (who) => { const e = known(who); return e !== null ? crowd().remove(e) : false },
      clear: () => { const c = peek(); if (c) { crowd(); for (const n of [...c.list]) c.remove(n.e) } },
      on: (event, fn) => {
        if (typeof fn !== 'function') return
        this.fns.set(event, [...(this.fns.get(event) ?? []), fn])
        this.hear()
      },
    }

    const fighter = (who?: Who) => { const e = known(who); return e === null ? null : peek()?.soul(e)?.f ?? null }
    this.health = {
      // before there is anybody at all the player is simply whole
      get: (who) => fighter(who)?.hp ?? 0,
      max: (who) => fighter(who)?.max ?? 0,
      set: (hp, max, who) => {
        if (!finite(hp)) return 0
        const c = crowd(), e = known(who), s = e === null ? null : c.soul(e)
        if (!s) return 0
        if (finite(max)) s.f.max = Math.max(1, max)
        if (hp <= 0) return c.hurt(s.e, 1e9)
        if (s.f.act === 'out') c.revive(s.e, hp)
        else s.f.hp = Math.min(s.f.max, hp)
        c.mirror(s)
        return s.f.hp
      },
      hurt: (amount, who) => { const c = crowd(), e = known(who); return e !== null && finite(amount) ? c.hurt(e, amount) : 0 },
      heal: (amount, who) => { const c = crowd(), e = known(who); return e !== null && finite(amount) ? c.heal(e, amount) : 0 },
      revive: (who, hp) => { const c = crowd(), e = known(who); return e !== null ? c.revive(e, finite(hp) ? hp : undefined) : false },
      out: (who) => fighter(who)?.act === 'out',
    }

    this.fight = {
      rules: (set) => (set === undefined ? structuredClone(crowd().rules) : crowd().tune(set)),
      allow: (on) => { crowd(); host?.allow(typeof on === 'boolean' ? on : null) },
      rise: (s) => { crowd(); this.rises = finite(s) ? Math.max(0, s) : null; host?.rise(this.rises) },
      attackers: (n) => { if (finite(n)) crowd().limits.attackers = Math.max(1, Math.min(20, Math.floor(n))) },
    }
  }

  /** the player's entity */
  get me(): number { return this.crowd().me.e }

  private peek(): Crowd | null { return this.host ? this.host.peek() : this.own }

  /** the crowd, for something that may change it: from here on there is something to undo */
  crowd(): Crowd {
    this.touched = true
    if (this.host) return this.host.crowd()
    if (!this.own) { this.own = new Crowd(this.actors, FLAT); new Powers(this.own) }
    return this.own
  }
  /** the dry run's own crowd, once there is one */
  get dry(): Crowd | null { return this.own }

  /** a weapon by build or preset id */
  weaponDoc(id: string): WeaponDoc | null { return this.host?.weapon?.(id) ?? weaponPresetDoc(id) }

  private hear(): void {
    if (!this.host || this.off) return
    this.touched = true
    this.off = this.host.listen((e) => this.tellAll(e))
  }

  private tellAll(e: NpcEvent): void {
    for (const fn of this.fns.get(e.kind) ?? []) this.guard(() => fn({ ...e }))
  }

  entity(who: Who | undefined): number | null {
    if (who === undefined || who === 'player') return this.crowd().me.e
    const c = this.peek()
    if (typeof who === 'string') return c?.find(who)?.e ?? null
    return finite(who) && c?.soul(who) ? who : null
  }

  private state(e: number): NpcState | null {
    const c = this.peek(), n = c?.get(e)
    if (!c || !n) return null
    return {
      entity: e, id: n.id, name: n.spec.name, kind: n.spec.kind, team: n.team, x: n.x, y: n.y, z: n.z,
      heading_deg: (((90 - (n.yaw * 180) / Math.PI) % 360) + 360) % 360, speed: Math.hypot(n.vx, n.vy),
      health: n.f.hp, max: n.f.max, does: n.task.does, act: n.f.act, out: n.f.act === 'out', foe: n.foe,
      distance: Math.hypot(n.x - c.me.x, n.y - c.me.y), weapon: n.weapon,
    }
  }

  /** is this entity one of the people, the player among them */
  knows(e: number): boolean { return !!this.peek()?.soul(e) }

  arm(e: number, id: string): boolean {
    const doc = this.weaponDoc(id)
    return doc ? this.crowd().equip(e, id, doc) : false
  }

  /** a shot that way, of what they hold */
  shoot(e: number, dir: { x: number; y: number; z: number }): void {
    const c = this.crowd(), s = c.soul(e)
    if (s) c.powers?.fire(e, { x: s.x + dir.x * 50, y: s.y + dir.y * 50, z: s.z + 1.35 + dir.z * 50 })
  }

  armed(e: number): string | null {
    const c = this.peek()
    return e === c?.me.e ? c.meWeapon : (c?.get(e)?.weapon ?? null)
  }

  hurt(e: number, amount: number): number { return this.crowd().hurt(e, amount) }

  /** a dry run's own people live by the run's clock; the app steps its own */
  tick(dt: number, at: { x: number; y: number; z: number } | null): void {
    const c = this.own
    if (!c) return
    if (at) { c.me.x = at.x; c.me.y = at.y; c.me.z = at.z; c.me.afoot = true }
    // the crowd takes a frame at a time and a test may hand over a second
    for (let left = Math.min(5, dt); left > 1e-6; left -= 0.05) {
      c.step(Math.min(0.05, left))
      if (c.me.f.act === 'out') { this.outFor += Math.min(0.05, left); if (this.rises !== null && this.outFor > this.rises) c.revive(c.me.e) } else this.outFor = 0
    }
    for (const e of c.drain()) this.tellAll(e)
  }

  stop(): void {
    this.off?.()
    this.off = null
    this.fns.clear()
    if (this.touched) this.host?.reset()
    this.own?.dispose()
    this.own = null
    this.touched = false
  }
}
