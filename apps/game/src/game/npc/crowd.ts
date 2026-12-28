// Everybody on foot who is not the player: where they are, what they are doing, and who hits whom.
//
// NO THREE AND NO PHYSICS ENGINE. What the world is made of arrives through `Ground`, in site metres
// (x east, y north, z up), so a test hands it a flat field with a wall in it and the game hands it the
// same questions the player's own feet ask (npclayer.ts). Every person is an entity in the actors'
// ECS world as well, with a Transform, a Velocity and a Health, so a program that queries it sees them.
//
// COST IS RATIONED, not hoped for. Each frame has so many thoughts and so many looks at the ground to
// give out; whoever has waited longest for their distance is served first. Between looks a body
// walks on what it last knew: the height it was coming to and the wall in front of it.
import { heldOf } from './held'
import { addComponent, addEntity, entityExists, hasComponent, removeComponent, removeEntity } from 'bitecs'
import { Health, Hostile, Human, Transform, Velocity, Visual } from '../actors/actors'
import type { ActorWorld } from '../actors/actorworld'
import { weaponPresetDoc } from '../combat/weaponpresets'
import type { WeaponDoc } from '../combat/weapons'
import { think, type Npc, type Soul, type Task, type View } from './brain'
import { RULES, able, blow, fighter, floored, hurt, land, lower, order, reaches, revive, struck, tick, withRules, type Between, type FightRules, type FightTuning, type Landing } from './fight'
import { resolveNpc, steadyOf, type NpcSpec } from './npcspecs'
import type { Powers } from '../powers/powers'

export interface Ground {
  /** the highest thing to stand on at x, y that is no higher than z; null where nothing is known */
  floor(x: number, y: number, z: number): number | null
  /** what a body standing at a place meets on the way along dx, dy: how much of it was made, and out of the wall */
  wall(x: number, y: number, z: number, dx: number, dy: number, girth: number): { t: number; nx: number; ny: number } | null
  /** somewhere to stroll: dry, outdoors and off the road */
  open(x: number, y: number): boolean
  /** the nearest place somebody could stand */
  room(x: number, y: number, z: number): { x: number; y: number; z: number } | null
}

/** Something with wheels, or anything else that does not stop for people. */
export interface Mover { x: number; y: number; z: number; vx: number; vy: number; r: number; /** the player's */ mine: boolean }

export type NpcEventKind = 'hurt' | 'down' | 'out' | 'up' | 'caught' | 'arrived' | 'talk' | 'spotted'
export interface NpcEvent {
  kind: NpcEventKind
  /** who it happened to; the player is `me` */
  who: number
  id: string
  /** who did it, or who they caught, spotted or are talking to; 0 nobody */
  by: number
  /** what did it: 'light', 'heavy', 'car', 'blast', 'gun', 'program' */
  how: string
  /** what became of the blow */
  landed: Landing | null
  amount: number
  text: string
  x: number
  y: number
  z: number
}

export interface CrowdLimits { max: number; thoughts: number; looks: number; attackers: number }
export const LIMITS: CrowdLimits = { max: 250, thoughts: 10, looks: 8, attackers: 2 }

/** m: within `near` everything runs in full, past `far` a body only drifts along */
const NEAR = 55, FAR = 170
const CELL = 2.5

/** the player's own side of a fight */
const ME = { hp: 140, armour: 0, damage: 16, reach: 1.15, steady: 85 }

interface Body extends Npc {
  /** the floor where it stands and where it is going, and how far between it is */
  floor: number
  /** how steeply the ground rises from the feet of somebody lying on it to their head, radians */
  lie: number
  vz: number
  aloft: boolean
  /** the walls it last saw: a point on each and the way out of it, good until the next look */
  walls: { x: number; y: number; nx: number; ny: number; until: number }[]
  lookAt: number
  stuck: number
  gap: number
  /** the stride, 0…1, for the legs */
  phase: number
  weapon: string | null
  bare: { damage: number; reach: number; every: number }
  barUntil: number
  say: { text: string; until: number } | null
  gone: boolean
  /** going round something, the way `side` says, until then */
  roundUntil: number
  /** one of the everyday people (passersby.ts): nobody a level or a program put here */
  extra: boolean
  /** no more turns at anybody until then */
  restUntil: number
}
export type { Body }

export class Crowd implements View {
  readonly list: Body[] = []
  private readonly byE = new Map<number, Body>()
  private readonly byId = new Map<string, Body>()
  private readonly aw: ActorWorld
  ground: Ground
  readonly me: Soul
  t = 0
  rules: FightRules = structuredClone(RULES)
  limits: CrowdLimits = { ...LIMITS }
  /** what came of everything since the last `drain` */
  private events: NpcEvent[] = []
  private readonly stances = new Map<string, 'friend' | 'neutral' | 'foe'>()
  private readonly turns = new Map<number, { n: number; until: number }[]>()
  private readonly grid = new Map<number, Body[]>()
  /** the hit-stop: both fighters hold for a few hundredths, so a blow looks as if it met something */
  private readonly held = new Map<number, number>()
  /** spells and weapons, when anything here has them (game/powers); it sets this itself */
  powers: Powers | null = null
  private seq = 0
  private seed: number
  /** main-thread ms of the last tick, its thoughts and its looks */
  stats = { ms: 0, thoughts: 0, looks: 0, people: 0 }
  /** where the camera is, when that is not where the player is: people near either are worked in full */
  eye: { x: number; y: number } | null = null

  constructor(aw: ActorWorld, ground: Ground, seed = 1) {
    this.aw = aw
    this.ground = ground
    this.seed = seed >>> 0 || 1
    const e = addEntity(aw.world)
    addComponent(aw.world, e, Transform)
    addComponent(aw.world, e, Health)
    this.me = { e, team: 'player', x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, girth: 0.32, afoot: false, f: fighter(ME) }
    this.mirror(this.me)
  }

  rand(): number {
    // mulberry32: the same seed is the same crowd
    this.seed = (this.seed + 0x6d2b79f5) >>> 0
    let t = this.seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  reseed(seed: number): void { this.seed = Math.floor(seed) >>> 0 || 1 }

  /* ---- who is there ------------------------------------------------------------------------- */

  add(s: NpcSpec): number {
    if (this.list.length >= this.limits.max || !Number.isFinite(s?.x) || !Number.isFinite(s?.y)) return 0
    const spec = resolveNpc(s, () => this.rand())
    const w = this.aw.world, e = addEntity(w)
    for (const c of [Transform, Velocity, Human, Visual, Health]) addComponent(w, e, c)
    Velocity.x[e] = Velocity.y[e] = Velocity.z[e] = 0
    Visual.asset[e] = 0
    Visual.scale[e] = 1
    const z0 = Number.isFinite(s.z) ? (s.z as number) : (this.ground.floor(s.x, s.y, 1e5) ?? 0)
    const at = this.ground.room(s.x, s.y, z0) ?? { x: s.x, y: s.y, z: z0 }
    const yaw = ((Number.isFinite(s.yaw_deg) ? s.yaw_deg! : this.rand() * 360) * Math.PI) / 180
    const a = spec.actor
    const bare = { damage: a.combat.damage, reach: Math.max(0.6, a.combat.reach_m * 0.75), every: a.combat.attack_s }
    let id = typeof s.id === 'string' && s.id ? s.id : `npc-${++this.seq}`
    while (this.byId.has(id)) id = `${id}+`
    const task: Task = { does: spec.does, who: this.whoOf(s.who), to: s.to && Number.isFinite(s.to.x) && Number.isFinite(s.to.y) ? { x: s.to.x, y: s.to.y } : undefined, radius: spec.radius }
    const n: Body = {
      e, id, spec, team: spec.team, ...at, yaw, vx: 0, vy: 0, girth: 0.3 * (a.body.height / 1.75), afoot: true,
      f: fighter({ hp: a.body.health, armour: a.body.armour, ...bare, steady: steadyOf(a) }),
      base: task, task: { ...task }, home: { ...at, yaw }, grudge: 0, grudgeUntil: 0, foe: 0, goal: null, pace: 0, gaze: null, side: this.rand() < 0.5 ? -1 : 1, jumpAt: 0, carAt: -9,
      thinkAt: this.t + this.rand() * 0.3, idleUntil: this.t + this.rand() * 4, guardUntil: 0, seen: -1, line: 0, saidAt: -99, caught: false,
      floor: at.z, lie: 0, vz: 0, aloft: false, walls: [], lookAt: 0, stuck: 0, gap: Infinity, phase: this.rand(), weapon: null, bare, barUntil: 0, say: null, gone: false, extra: false, roundUntil: 0, restUntil: 0,
    }
    this.list.push(n)
    this.byE.set(e, n)
    this.byId.set(id, n)
    this.mirror(n)
    this.markHostile(n)
    if (typeof s.weapon === 'string' && s.weapon) this.equip(e, s.weapon, weaponPresetDoc(s.weapon))
    if (Array.isArray(s.spells)) for (const x of s.spells) this.powers?.teach(e, x)
    return e
  }

  remove(e: number): boolean {
    const n = this.byE.get(e)
    if (!n) return false
    n.gone = true
    this.byE.delete(e)
    this.byId.delete(n.id)
    this.list.splice(this.list.indexOf(n), 1)
    this.turns.delete(e)
    this.held.delete(e)
    this.powers?.lose(e)
    if (entityExists(this.aw.world, e)) removeEntity(this.aw.world, e)
    return true
  }

  clear(): void {
    for (const n of [...this.list]) this.remove(n.e)
    this.events.length = 0
    this.stances.clear()
    this.turns.clear()
    this.held.clear()
    this.powers?.clear()
    this.rules = structuredClone(RULES)
    this.limits = { ...LIMITS }
  }

  /** the player as a run begins: whole, bare-handed and on their own side */
  restore(): void {
    this.me.team = 'player'
    this.me.f.max = ME.hp
    this.meBare = { damage: ME.damage, reach: ME.reach, every: 0 }
    this.arm(this.me.e, null, null)
    revive(this.me.f)
    this.me.f.act = 'ready'
    this.me.f.lasts = Infinity
    this.mirror(this.me)
  }

  /** nobody left at all, the player's own entity too */
  dispose(): void {
    this.clear()
    removeEntity(this.aw.world, this.me.e)
  }

  get(e: number): Body | null { return this.byE.get(e) ?? null }
  find(id: string): Body | null { return this.byId.get(id) ?? null }
  soul(e: number): Soul | null { return e === this.me.e ? this.me : (this.byE.get(e) ?? null) }

  private whoOf(who: number | string | undefined): number | undefined {
    if (who === undefined) return undefined
    if (who === 'player') return this.me.e
    const e = typeof who === 'string' ? this.byId.get(who)?.e : who
    return e && this.soul(e) ? e : undefined
  }

  /** Give somebody something else to do. False when there is no such person or no such thing to do. */
  assign(e: number, s: Pick<NpcSpec, 'does' | 'who' | 'to' | 'radius'>): boolean {
    const n = this.byE.get(e)
    if (!n || !s.does) return false
    const fresh = resolveNpc({ does: s.does, radius: s.radius })
    if (fresh.does !== s.does) return false
    const task: Task = { does: s.does, who: this.whoOf(s.who), to: s.to && Number.isFinite(s.to.x) && Number.isFinite(s.to.y) ? { x: s.to.x, y: s.to.y } : undefined, radius: fresh.radius }
    // a go is an errand: afterwards they take up again what they were at
    if (s.does !== 'go') {
      n.base = task
      n.home = { x: n.x, y: n.y, z: n.z, yaw: n.yaw }
    }
    n.task = { ...task }
    n.goal = null
    n.foe = 0
    n.caught = false
    n.idleUntil = 0
    n.thinkAt = 0
    return true
  }

  /* ---- sides -------------------------------------------------------------------------------- */

  stance(a: string, b: string, is?: 'friend' | 'neutral' | 'foe'): 'friend' | 'neutral' | 'foe' {
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`
    if (is) { this.stances.set(key, is); for (const n of this.list) this.markHostile(n) }
    return this.stances.get(key) ?? (a === b ? 'friend' : a === 'neutral' || b === 'neutral' ? 'neutral' : 'foe')
  }

  foes(a: Soul, b: Soul): boolean { return a !== b && this.stance(a.team, b.team) === 'foe' }

  setTeam(e: number, team: string): boolean {
    const n = this.soul(e)
    if (!n || !team) return false
    n.team = team
    const b = this.byE.get(e)
    if (b) { b.spec.team = team; b.foe = 0; b.grudge = 0; this.markHostile(b) } else for (const x of this.list) this.markHostile(x)
    return true
  }

  /** the ECS's own word for it, for a program's queries */
  private markHostile(n: Body): void {
    const w = this.aw.world, hostile = this.foes(n, this.me)
    if (hostile && !hasComponent(w, n.e, Hostile)) { addComponent(w, n.e, Hostile); Hostile.faction[n.e] = 0; Hostile.aggression[n.e] = 1 }
    else if (!hostile && hasComponent(w, n.e, Hostile)) removeComponent(w, n.e, Hostile)
  }

  nearestFoe(of: Soul, sight: number, x = of.x, y = of.y): Soul | null {
    let best: Soul | null = null, bd = sight * sight
    const see = (s: Soul) => {
      if (s.f.act === 'out' || !this.foes(of, s)) return
      const d = (s.x - x) ** 2 + (s.y - y) ** 2
      // whoever they are already on counts as a little nearer, so they do not dither between two
      const k = (of as Npc).foe === s.e ? d * 0.6 : d
      if (d <= sight * sight && k < bd) { bd = k; best = s }
    }
    see(this.me)
    for (const n of this.list) see(n)
    return best
  }

  turn(n: Npc, target: Soul): boolean {
    const list = (this.turns.get(target.e) ?? []).filter((x) => x.until > this.t && this.byE.has(x.n))
    const mine = list.find((x) => x.n === n.e)
    if (mine) { this.turns.set(target.e, list); return true }
    if (list.length >= this.limits.attackers || (n as Body).restUntil > this.t) { this.turns.set(target.e, list); return false }
    list.push({ n: n.e, until: this.t + 2.2 + this.rand() * 1.8 })
    // having had a go they give somebody else one
    ;(n as Body).restUntil = this.t + 5
    this.turns.set(target.e, list)
    return true
  }

  stroll(n: Npc, radius: number): { x: number; y: number } | null {
    for (let i = 0; i < 6; i++) {
      const a = this.rand() * Math.PI * 2, r = Math.sqrt(this.rand()) * radius
      const x = n.home.x + Math.cos(a) * r, y = n.home.y + Math.sin(a) * r
      if (this.ground.open(x, y)) return { x, y }
    }
    return null
  }

  tell(kind: 'caught' | 'arrived' | 'talk' | 'spotted', n: Npc, other: Soul | null, text = ''): void {
    if (text) this.speak(n.e, text, 4)
    this.emit(kind, n, other?.e ?? 0, '', null, 0, text)
  }

  speak(e: number, text: string, seconds = 4): boolean {
    const n = this.byE.get(e)
    if (!n) return false
    n.say = text ? { text: text.slice(0, 160), until: this.t + Math.max(0.5, seconds) } : null
    return true
  }

  private emit(kind: NpcEventKind, on: Soul, by: number, how: string, landed: Landing | null, amount = 0, text = ''): void {
    if (this.events.length < 400) this.events.push({ kind, who: on.e, id: this.byE.get(on.e)?.id ?? 'player', by, how, landed, amount, text, x: on.x, y: on.y, z: on.z })
  }

  /** everything that has happened since this was last asked */
  drain(): NpcEvent[] {
    if (!this.events.length) return []
    const out = this.events
    this.events = []
    return out
  }

  /* ---- being hurt ----------------------------------------------------------------------------- */

  private after(on: Soul, by: number, how: string, r: { how: Landing; damage: number }): void {
    if (r.how === 'missed') return
    this.emit('hurt', on, by, how, r.how, r.damage)
    if (r.how === 'down') this.emit('down', on, by, how, r.how)
    if (r.how === 'out') this.emit('out', on, by, how, r.how)
    const n = this.byE.get(on.e)
    if (n) {
      n.barUntil = this.t + 6
      n.thinkAt = Math.min(n.thinkAt, this.t + 0.12)
      if (by && by !== n.e && this.soul(by)?.team !== n.team) { n.grudge = by; n.grudgeUntil = this.t + 12 }
      if (r.how === 'out') { n.goal = null; n.gaze = null; n.say = null }
    }
    this.mirror(on)
  }

  /** Take health off somebody, whatever they are doing. Answers what is left. */
  hurt(e: number, amount: number, o: { by?: number; how?: string; force?: number; from?: { x: number; y: number } } = {}): number {
    const s = this.soul(e)
    if (!s || !(amount >= 0) || !Number.isFinite(amount)) return s?.f.hp ?? 0
    const by = o.by ? (this.soul(o.by)?.e ?? 0) : 0
    const from = o.from ?? (by ? this.soul(by) : null)
    if (o.force && from) {
      const a = Math.atan2(s.y - from.y, s.x - from.x)
      this.after(s, by, o.how ?? 'program', struck(s.f, amount, { topple: o.force * 12, vx: Math.cos(a) * o.force, vy: Math.sin(a) * o.force, faced: this.facedBy(s, from.x, from.y), big: o.force > 4 }, this.rules))
    } else if (amount > 0) {
      const was = s.f.act === 'out'
      const r = hurt(s.f, amount)
      if (!was) this.after(s, by, o.how ?? 'program', { how: r.out ? 'out' : 'hit', damage: r.damage })
    }
    return s.f.hp
  }

  heal(e: number, amount: number): number {
    const s = this.soul(e)
    if (!s) return 0
    if (s.f.act !== 'out' && amount > 0) s.f.hp = Math.min(s.f.max, s.f.hp + amount)
    this.mirror(s)
    return s.f.hp
  }

  /** bring somebody round, with all their health or some of it */
  revive(e: number, hp?: number): boolean {
    const s = this.soul(e)
    if (!s) return false
    revive(s.f, hp)
    this.emit('up', s, 0, '', null)
    this.mirror(s)
    return true
  }

  private facedBy(s: Soul, x: number, y: number): number {
    const a = Math.atan2(y - s.y, x - s.x) - s.yaw
    return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)))
  }

  private between(a: Soul, b: Soul): Between {
    const dx = b.x - a.x, dy = b.y - a.y, gap = Math.hypot(dx, dy), n = Math.max(1e-3, gap)
    return { gap, off: gap < 0.25 ? 0 : this.facedBy(a, b.x, b.y), faced: this.facedBy(b, a.x, a.y), dx: dx / n, dy: dy / n, rise: b.z - a.z }
  }

  /** The moment a blow arrives: the nearest in its way, or everybody when it sweeps. */
  private strike(by: Soul): void {
    const m = blow(by.f, this.rules), how = by.f.act
    const met: { s: Soul; b: Between }[] = []
    const look = (s: Soul) => {
      if (s === by || !s.afoot || floored(s.f)) return
      // nobody hits their own side by accident; the player may hit anybody who is not on it
      if (this.stance(by.team, s.team) === 'friend') return
      if (by !== this.me && !this.foes(by, s) && (by as Npc).grudge !== s.e && (by as Npc).foe !== s.e) return
      const b = this.between(by, s)
      if (reaches(by.f, m, b, by.girth + s.girth)) met.push({ s, b })
    }
    look(this.me)
    for (const n of this.list) if (Math.abs(n.x - by.x) < 6 && Math.abs(n.y - by.y) < 6) look(n)
    // foes before bystanders, then the nearest
    met.sort((a, b) => Number(this.foes(by, b.s)) - Number(this.foes(by, a.s)) || a.b.gap - b.b.gap)
    for (const { s, b } of m.sweeps ? met : met.slice(0, 1)) {
      const r = land(by.f, s.f, m, b, this.rules)
      this.after(s, by.e, how, r)
      if (r.how === 'missed') continue
      const stop = how === 'heavy' || r.how === 'down' || r.how === 'out' ? 0.09 : 0.045
      this.held.set(by.e, stop)
      this.held.set(s.e, stop)
    }
  }

  /** Everybody within reach of a blast: thrown, and hurt by how near they were. Answers how many. */
  blast(x: number, y: number, z: number, radius: number, power: number, damage: number, by = 0, how = 'blast', fair?: (s: Soul) => boolean): number {
    let n = 0
    const at = (s: Soul) => {
      const d = Math.hypot(s.x - x, s.y - y, (s.z + 0.9 - z) * 0.7)
      if (d >= radius || s.f.act === 'out' || (fair && !fair(s))) return
      const k = 1 - d / radius, a = Math.atan2(s.y - y, s.x - x), v = power * (0.35 + 0.65 * k)
      this.after(s, by, how, struck(s.f, damage * k, { topple: 200 * k + 20, vx: Math.cos(a) * v, vy: Math.sin(a) * v, faced: this.facedBy(s, x, y), big: true }, this.rules))
      this.toss(s, v * 0.5)
      n++
    }
    // the player's own blast throws the others and not the player; somebody else's throws the player too
    if (this.me.afoot && by !== this.me.e) at(this.me)
    for (const b of this.list) at(b)
    return n
  }

  private toss(s: Soul, up: number): void {
    const b = this.byE.get(s.e)
    if (b && up > 0.5) { b.vz = Math.min(9, up); b.aloft = true }
  }

  /** The first person along a line, for a round or a bolt: who, and how far along, m. With `fair`, the player is one of them, in whatever they ride. */
  along(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number, pad = 0.1, fair?: (s: Soul) => boolean): { e: number; t: number } | null {
    const len = Math.hypot(dx, dy, dz)
    if (!(len > 0)) return null
    const ux = dx / len, uy = dy / len, uz = dz / len
    let best: { e: number; t: number } | null = null
    const see = (n: Soul, tall: number, low: number, wide: number) => {
      if (n.f.act === 'out' || (fair && !fair(n))) return
      const t = Math.max(0, Math.min(far, (n.x - x) * ux + (n.y - y) * uy))
      const flat = Math.hypot(ux, uy)
      const at = flat > 1e-3 ? Math.min(far, t / (flat * flat)) : 0
      const px = x + ux * at, py = y + uy * at, pz = z + uz * at
      if (Math.hypot(px - n.x, py - n.y) < wide + pad && pz > n.z - low - pad && pz < n.z + tall + pad && (!best || at < best.t)) best = { e: n.e, t: at }
    }
    for (const n of this.list) see(n, floored(n.f) ? 0.5 : n.spec.actor.body.height, 0, n.girth)
    if (fair) see(this.me, this.me.afoot ? 1.75 : 1.8, this.me.afoot ? 0 : 0.6, this.me.afoot ? this.me.girth : 1.5)
    return best
  }

  /* ---- the hand they fight with ---------------------------------------------------------------- */

  /** a weapon to carry and use, rounds and all; with no powers here, only what it does to the blows */
  equip(e: number, id: string, doc: WeaponDoc | null): boolean {
    return doc && this.powers ? this.powers.give(e, id, doc) : this.arm(e, id, doc)
  }

  /** what somebody with a gun or a spell makes of a foe */
  ranged(n: Npc, foe: Soul, d: number) { return this.powers?.ranged(n, foe, d) ?? null }

  /** A weapon for the hand: what it does to the blows. Null: bare hands again. */
  arm(e: number, id: string | null, doc: WeaponDoc | null): boolean {
    const s = this.soul(e)
    if (!s) return false
    const n = this.byE.get(e)
    const bare = n?.bare ?? this.meBare
    const melee = doc?.kind === 'melee' ? doc : null
    s.f.damage = melee ? Math.max(bare.damage, melee.damage) : bare.damage
    s.f.reach = melee ? Math.max(bare.reach, melee.range_m) : bare.reach
    s.f.every = melee ? Math.min(bare.every, 1 / melee.rate_per_s) : bare.every
    s.f.holds = heldOf(doc)
    if (n) n.weapon = doc ? id : null
    else this.meWeapon = doc ? id : null
    return true
  }
  meBare = { damage: ME.damage, reach: ME.reach, every: 0 }
  meWeapon: string | null = null

  tune(set: FightTuning | null): FightRules {
    this.rules = set ? withRules(this.rules, set) : structuredClone(RULES)
    return structuredClone(this.rules)
  }

  /* ---- time passing ------------------------------------------------------------------------------ */

  /**
   * One frame. `movers` are the cars about; the player's own soul is set by whoever calls, before.
   * People are stepped at the frame's own time, capped, so a hitch is a pause and not a leap.
   */
  step(real: number, movers: readonly Mover[] = []): void {
    const t0 = performance.now()
    const dt = Math.min(0.05, Math.max(0, real))
    this.t += dt
    this.stats.people = this.list.length
    this.stats.thoughts = this.stats.looks = 0
    if (dt === 0) return
    this.advance(this.me, dt)
    this.index()
    let thoughts = this.limits.thoughts, looks = this.limits.looks
    const { me } = this
    const { eye } = this
    for (const n of this.list) {
      n.gap = Math.hypot(n.x - me.x, n.y - me.y)
      if (eye) n.gap = Math.min(n.gap, Math.hypot(n.x - eye.x, n.y - eye.y))
    }
    // whoever is most overdue goes first, so nobody starves however many there are
    for (const n of this.due((x) => x.thinkAt, thoughts)) {
      if (thoughts-- <= 0) break
      think(n, this)
      // sooner when it matters: in reach of a fight, a tenth of a second is a lifetime
      n.thinkAt = this.t + (n.foe && n.gap < NEAR ? 0.11 : n.gap < NEAR ? 0.22 : n.gap < FAR ? 0.6 : 1.8) * (0.9 + this.rand() * 0.2)
      this.stats.thoughts++
    }
    for (const n of this.due((x) => x.lookAt, looks)) {
      if (looks-- <= 0) break
      this.look(n)
      this.stats.looks++
    }
    for (const n of this.list) this.move(n, dt)
    if (movers.length) this.traffic(movers)
    this.stats.ms = performance.now() - t0
  }

  private readonly queue: Body[] = []
  private due(at: (n: Body) => number, most: number): Body[] {
    const q = this.queue
    q.length = 0
    for (const n of this.list) if (at(n) <= this.t) q.push(n)
    if (q.length > most) q.sort((a, b) => at(a) - at(b))
    return q.slice(0, most)
  }

  /** a fighter's clock, held for the moment a blow lands */
  private advance(s: Soul, dt: number): void {
    const hold = this.held.get(s.e)
    if (hold !== undefined) {
      if (hold > dt) { this.held.set(s.e, hold - dt); return }
      this.held.delete(s.e)
    }
    const beat = tick(s.f, dt, this.rules)
    if (beat === 'strike') this.strike(s)
    else if (beat === 'rising') this.emit('up', s, 0, '', null)
  }

  isHeld(e: number): boolean { return this.held.has(e) }

  private cell(x: number, y: number): number { return Math.floor(x / CELL) * 73856093 ^ Math.floor(y / CELL) * 19349663 }
  private index(): void {
    for (const c of this.grid.values()) c.length = 0
    for (const n of this.list) {
      const k = this.cell(n.x, n.y)
      const c = this.grid.get(k)
      if (c) c.push(n)
      else this.grid.set(k, [n])
    }
    // the map does not grow for ever under people who walk a long way
    if (this.grid.size > 2000) this.grid.clear()
  }

  /** What is under them and in front of them: the only questions the world is asked. */
  private look(n: Body): void {
    const sp = Math.hypot(n.vx + n.f.vx, n.vy + n.f.vy), moving = sp > 0.15 || (n.goal !== null && able(n.f))
    n.lookAt = this.t + (!moving ? (floored(n.f) ? 0.3 : 1.2) : n.gap < NEAR ? 0.14 : n.gap < FAR ? 0.5 : 2.5)
    const f = this.ground.floor(n.x, n.y, n.z + 0.7)
    if (f !== null) n.floor = f
    if (floored(n.f)) {
      const x = n.x - Math.cos(n.yaw) * n.f.fell * 1.3, y = n.y - Math.sin(n.yaw) * n.f.fell * 1.3
      const head = this.ground.floor(x, y, n.z + 0.7)
      // off a kerb or against a step they lie as they would on the level
      n.lie = head !== null && Math.abs(head - n.floor) < 0.6 ? Math.atan2(head - n.floor, 1.3) : 0
    }
    n.walls.length = 0
    if (!moving || n.gap > FAR) return
    // the way they want to go AND the way they are going: somebody sliding along a wall is looking
    // along it, and would forget it and step through
    const ahead = 0.7 + sp * 0.35
    const see = (dx: number, dy: number): boolean => {
      const d = Math.hypot(dx, dy)
      if (d < 0.05) return false
      const ux = (dx / d) * ahead, uy = (dy / d) * ahead
      const h = this.ground.wall(n.x, n.y, n.z, ux, uy, n.girth)
      if (h) n.walls.push({ x: n.x + ux * h.t, y: n.y + uy * h.t, nx: h.nx, ny: h.ny, until: this.t + 0.5 })
      return !!h
    }
    const vx = n.vx + n.f.vx, vy = n.vy + n.f.vy, gx = n.goal ? n.goal.x - n.x : 0, gy = n.goal ? n.goal.y - n.y : 0
    const met = able(n.f) && see(gx, gy)
    const same = sp > 0.15 && (vx * gx + vy * gy) / (sp * (Math.hypot(gx, gy) || 1)) > 0.95
    if (sp > 0.15 && !(same && (met || able(n.f)))) see(vx, vy)
  }

  private move(n: Body, dt: number): void {
    // the far ones drift: a step every several frames is all anybody can see
    if (n.gap > FAR) {
      const every = 0.25
      n.stuck += dt
      if (n.stuck < every) return
      dt = n.stuck
      n.stuck = 0
    }
    const f = n.f
    if (n.guardUntil && this.t > n.guardUntil) { n.guardUntil = 0; lower(f) }
    if (n.say && n.say.until < this.t) n.say = null
    this.advance(n, dt)
    if (this.held.has(n.e)) return

    // what they want: a way to go, and a way to face
    let wx = 0, wy = 0
    const walks = f.act === 'ready' || f.act === 'block'
    if (n.goal && walks) {
      const gx = n.goal.x - n.x, gy = n.goal.y - n.y, d = Math.hypot(gx, gy)
      const pace = Math.min(n.pace * f.quick, d / 0.35) * (f.act === 'block' ? 0.4 : 1)
      if (d > 0.05) { wx = (gx / d) * pace; wy = (gy / d) * pace }
    } else if ((f.act === 'light' || f.act === 'heavy') && !f.thrown) {
      const l = this.rules[f.act].lunge, foe = n.foe ? this.soul(n.foe) : null
      if (!foe || Math.hypot(foe.x - n.x, foe.y - n.y) > n.girth + foe.girth + 0.35) { wx = Math.cos(n.yaw) * l; wy = Math.sin(n.yaw) * l }
    }
    // round what is in the way: along it, the way that gets nearer, and keep to that way
    if (n.walls.length && n.walls[0].until <= this.t) n.walls.length = 0
    for (const w of n.walls) {
      const into = wx * w.nx + wy * w.ny
      if (into >= 0) continue
      const pace = Math.hypot(wx, wy)
      const along = wx * -w.ny + wy * w.nx
      // which way round is chosen when they come to it, and kept until it is behind them: choosing
      // afresh each time turns them back at the half-way mark, for ever
      if (this.t > n.roundUntil && Math.abs(along) > pace * 0.15) n.side = along > 0 ? 1 : -1
      n.roundUntil = this.t + 0.8
      const sx = -w.ny * n.side * pace, sy = w.nx * n.side * pace
      wx = sx + w.nx * 0.3
      wy = sy + w.ny * 0.3
    }
    // elbow room
    if (n.gap < FAR && !floored(f)) {
      const push = this.crowding(n)
      wx += push.x
      wy += push.y
    }
    const k = 1 - Math.exp(-(floored(f) ? 20 : 9) * dt)
    n.vx += (wx - n.vx) * k
    n.vy += (wy - n.vy) * k

    let mx = (n.vx + f.vx) * dt, my = (n.vy + f.vy) * dt
    for (const w of n.walls) {
      // never past the wall they saw, whatever is pushing
      const depth = (n.x + mx - w.x) * w.nx + (n.y + my - w.y) * w.ny
      if (depth < 0.02) { mx += w.nx * (0.02 - depth); my += w.ny * (0.02 - depth) }
    }
    n.x += mx
    n.y += my

    // up and down: onto the floor they last saw, or falling to it
    if (n.aloft || n.z > n.floor + 0.6) {
      n.aloft = true
      n.vz -= 9.81 * dt
      n.z += n.vz * dt
      if (n.z <= n.floor) { n.z = n.floor; n.vz = 0; n.aloft = false }
    } else n.z += (n.floor - n.z) * (1 - Math.exp(-14 * dt))

    // face the foe, or the way they are going, or what caught their eye
    const sp = Math.hypot(n.vx, n.vy)
    let want: number | null = null
    if (f.act !== 'heavy' || !f.thrown) {
      if (n.gaze && able(f)) want = Math.atan2(n.gaze.y - n.y, n.gaze.x - n.x)
      else if (sp > 0.25 && walks) want = Math.atan2(n.vy, n.vx)
    }
    if (want !== null) {
      const by = Math.atan2(Math.sin(want - n.yaw), Math.cos(want - n.yaw)), most = ((n.spec.actor.move.turn_deg_s * Math.PI) / 180) * dt
      n.yaw += Math.max(-most, Math.min(most, by))
    }
    const stride = sp > 3 ? 2.6 : 1.5
    n.phase = (n.phase + (sp * dt) / stride) % 1
    if (n.gap <= FAR) {
      // no nearer after two seconds of trying: the other way round it, and for a stroller, somewhere else
      if (n.goal && walks && n.pace > 0.3 && sp < n.pace * 0.25) n.stuck += dt
      else n.stuck = Math.max(0, n.stuck - dt)
      if (n.stuck > 1.2) { n.stuck = 0; n.side = n.side === 1 ? -1 : 1; if (n.task.does === 'wander' && !n.foe) n.goal = null }
    }
    this.mirror(n)
  }

  private readonly shove = { x: 0, y: 0 }
  private crowding(n: Body): { x: number; y: number } {
    const out = this.shove
    out.x = out.y = 0
    const from = (o: Soul) => {
      const dx = n.x - o.x, dy = n.y - o.y, room = n.girth + o.girth + 0.18, d2 = dx * dx + dy * dy
      if (d2 >= room * room || Math.abs(n.z - o.z) > 1.5 || floored(o.f)) return
      const d = Math.sqrt(d2) || 0.01, k = ((room - d) / room) * 5
      out.x += (d2 ? dx / d : n.side) * k
      out.y += (d2 ? dy / d : 0) * k
    }
    if (this.me.afoot) from(this.me)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const c = this.grid.get(this.cell(n.x + i * CELL, n.y + j * CELL))
      if (c) for (const o of c) if (o !== n) from(o)
    }
    return out
  }

  /** the share of people who jump clear of a car they see coming, 0…1 */
  dodges = 1

  /**
   * Cars and people. Somebody who sees one coming gets out of the way; one that arrives anyway throws
   * them. A foe who has seen the player's bonnet coming twice is still only as quick as anybody.
   */
  private traffic(movers: readonly Mover[]): void {
    for (const m of movers) {
      const sp = Math.hypot(m.vx, m.vy)
      if (sp < 2.5) continue
      const ux = m.vx / sp, uy = m.vy / sp, reach = m.r + sp * 1.4
      for (const n of this.list) {
        const dx = n.x - m.x, dy = n.y - m.y
        if (Math.abs(dx) > reach + 2 || Math.abs(dy) > reach + 2 || Math.abs(n.z - m.z) > 2.2 || floored(n.f)) continue
        const on = dx * ux + dy * uy, off = dx * -uy + dy * ux
        if (on < -m.r || on > reach) continue
        if (Math.abs(on) < m.r + n.girth && Math.abs(off) < 0.95 + n.girth) {
          if (n.f.act === 'dodge' && Math.abs(off) > 0.8) continue
          const away = Math.sign(off || n.side)
          const v = Math.min(16, sp * 0.75)
          this.after(n, m.mine ? this.me.e : 0, 'car', struck(n.f, Math.max(0, sp - 3) * 5.5, { topple: 300, vx: ux * v - uy * away * 2, vy: uy * v + ux * away * 2, faced: this.facedBy(n, m.x, m.y), big: true }, this.rules))
          this.toss(n, Math.min(6, sp * 0.3))
        } else if (Math.abs(off) < 1.7 && on > 0 && n.f.act !== 'dodge') {
          // a driver who can still stop for them will
          if (!m.mine && (sp * sp) / 12 < on - m.r) continue
          // a moment to see it, longer for some and longest in the middle of a fight: come fast and close, and it is too late
          if (this.t > n.carAt + 0.5) n.jumpAt = this.rand() < this.dodges ? this.t + 0.3 + this.rand() * 0.7 + (n.foe ? 0.4 : 0) : Infinity
          n.carAt = this.t
          if (this.t < n.jumpAt) continue
          const away = Math.sign(off || n.side)
          order(n.f, 'dodge', this.rules, { x: -uy * away, y: ux * away })
        }
      }
    }
  }

  /** onto the ECS, which is what a program's own queries read */
  mirror(s: Soul): void {
    const e = s.e
    Transform.x[e] = s.x; Transform.y[e] = s.y; Transform.z[e] = s.z; Transform.yaw[e] = s.yaw
    Health.hp[e] = s.f.hp > 0 ? Math.max(1, Math.round(s.f.hp)) : 0
    Health.max[e] = Math.min(65535, Math.round(s.f.max))
    if (s !== this.me) { Velocity.x[e] = s.vx; Velocity.y[e] = s.vy }
  }
}
