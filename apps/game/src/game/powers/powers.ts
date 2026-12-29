// Spells and weapons in use: who holds what, what it has left, and everything in the air.
//
// NO THREE AND NO PHYSICS ENGINE, like the crowd it stands on (npc/crowd.ts). People are found and hurt
// through the crowd, under the rules a fist follows; walls, ground and cars are asked about through
// `Field`, in site metres (x east, y north, z up). The player holds things the way anybody else does.
//
// NOBODY IS HIT BY WHAT THEY COULD NOT SEE COMING. Somebody the computer plays gathers a spell or takes
// aim for half a second first (`charge`), only a few do so at one target at a time, and between two they
// rest. What they throw leaves their own side alone.
import type { WeaponDoc } from '../combat/weapons'
import type { Npc, Soul } from '../npc/brain'
import type { Crowd } from '../npc/crowd'
import { floored } from '../npc/fight'
import { resolveSpell, type Spell, type SpellSpec } from './spells'
import type { Pickup } from './pickups'

export interface Point { x: number; y: number; z: number }

/** what the rest of the world is to something flying through it */
export interface Field {
  /** the share of the way from a place along d that is clear, 0…1, or null when all of it is. `by` never meets themselves */
  block(x: number, y: number, z: number, dx: number, dy: number, dz: number, by: number): number | null
  /** something small met a wall, a car or a prop there, going that way; `harm` 0…1 */
  knock(at: Point, way: Point, force: number, harm: number): void
  /** a burst: cars and props thrown and broken. The people are seen to here */
  bang(at: Point, radius: number, force: number, harm: number): void
  /** a shove along a way: whatever is loose in front goes */
  shove(at: Point, way: Point, range: number, radius: number, force: number): void
}
export const NO_FIELD: Field = {
  // the flat field of a dry run: only the ground is in the way
  block: (_x, _y, z, _dx, _dy, dz) => (dz < 0 && z + dz < 0 ? Math.max(0, z / -dz) : null),
  knock: () => {}, bang: () => {}, shove: () => {},
}

/** a weapon somebody carries */
export interface Arm {
  id: string
  doc: WeaponDoc
  /** in it, and beside it. Infinity: it has no magazine */
  rounds: number
  spare: number
  /** a driver's for as long as they are at the wheel (armout.ts): `putBack` takes it away */
  lent?: boolean
  readyAt: number
  /** run seconds the reload ends; 0: not reloading */
  reloadAt: number
}

export interface Lasting { left: number; of: number; until: number; colour: string; spell: string }

export interface Holder {
  e: number
  breath: number
  max: number
  /** breath that comes back a second */
  regen: number
  spells: Spell[]
  /** which of `spells` the cast key casts */
  picked: number
  cools: Map<string, number>
  ward: Lasting | null
  haste: Lasting | null
  arms: Arm[]
  /** which of `arms` is in the hand; -1: bare */
  held: number
  charge: { until: number; from: number; spell: Spell | null; target: number } | null
  restUntil: number
  spentAt: number
}

export interface Shot {
  n: number
  by: number
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  /** m/s² it falls with */
  fall: number
  dies: number
  /** m: how near it has to pass, and how far it bursts; 0: it does not */
  thick: number
  burst: number
  power: number
  force: number
  target: number
  homing: number
  how: string
  colour: string
  /** a spell's glow, or a round's streak */
  round: boolean
  /** m flown so far: the streak behind it is no longer than that, or it would come out of the back of the gun */
  gone: number
}

/** something to be seen for a moment */
export interface Fx {
  kind: 'ring' | 'cone' | 'beam' | 'flash'
  x: number; y: number; z: number
  /** where a beam ends, or which way a cone opens */
  tx: number; ty: number; tz: number
  size: number
  colour: string
  at: number
  lasts: number
}

export type PowerEventKind = 'cast' | 'charge' | 'fired' | 'burst' | 'reload' | 'refused' | 'ended' | 'learnt'
export interface PowerEvent {
  kind: PowerEventKind
  /** who; the player is `me` */
  who: number
  id: string
  /** the spell or the weapon */
  what: string
  /** for `refused`: 'breath', 'cooling', 'empty', 'reloading', 'busy' or 'unknown' */
  why: string
  x: number; y: number; z: number
}
export type CastAnswer = 'ok' | 'breath' | 'cooling' | 'empty' | 'reloading' | 'busy' | 'unknown'

const BREATH = 100, REGEN = 9
/** m from the feet that things leave from */
const CHEST = 1.35
const SHOTS = 160, FX = 60

const toward = (a: Point, b: Point): Point => { const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z, d = Math.hypot(x, y, z) || 1; return { x: x / d, y: y / d, z: z / d } }

export class Powers {
  readonly crowd: Crowd
  field: Field
  t = 0
  readonly shots: Shot[] = []
  readonly fx: Fx[] = []
  private readonly holders = new Map<number, Holder>()
  private events: PowerEvent[] = []
  private seq = 0
  /** how many may be taking aim at one target at a time */
  aimers = 3
  stats = { ms: 0, shots: 0 }

  constructor(crowd: Crowd, field: Field = NO_FIELD) {
    this.crowd = crowd
    this.field = field
    crowd.powers = this
  }

  /* ---- who holds what ------------------------------------------------------------------------- */

  /** what somebody holds, made when it is first asked for */
  of(e: number): Holder {
    let h = this.holders.get(e)
    if (!h) {
      h = { e, breath: BREATH, max: BREATH, regen: REGEN, spells: [], picked: 0, cools: new Map(), ward: null, haste: null, arms: [], held: -1, charge: null, restUntil: 0, spentAt: -9 }
      this.holders.set(e, h)
    }
    return h
  }
  peek(e: number): Holder | null { return this.holders.get(e) ?? null }

  teach(e: number, what: string | SpellSpec): Spell | null {
    const s = resolveSpell(what)
    if (!s || !this.crowd.soul(e)) return null
    const h = this.of(e), i = h.spells.findIndex((x) => x.id === s.id)
    if (i >= 0) h.spells[i] = s
    else { h.spells.push(s); this.emit('learnt', e, s.id) }
    return { ...s }
  }
  forget(e: number, id?: string): void {
    const h = this.peek(e)
    if (!h) return
    const was = h.spells[h.picked]?.id
    h.spells = id === undefined ? [] : h.spells.filter((s) => s.id !== id)
    h.picked = Math.max(0, h.spells.findIndex((s) => s.id === was))
  }
  pick(e: number, id: string): boolean {
    const h = this.of(e), i = h.spells.findIndex((s) => s.id === id)
    if (i >= 0) h.picked = i
    return i >= 0
  }
  next(e: number, by = 1): Spell | null {
    const h = this.of(e), n = h.spells.length
    if (!n) return null
    h.picked = (((h.picked + by) % n) + n) % n
    return h.spells[h.picked]
  }

  /** 0…1: how far off a spell is from ready; 0 is ready */
  cooling(e: number, id: string): number {
    const h = this.peek(e), until = h?.cools.get(id) ?? 0, s = h?.spells.find((x) => x.id === id)
    return s && s.cool > 0 && until > this.t ? Math.min(1, (until - this.t) / s.cool) : 0
  }

  /** a weapon to carry, and into the hand with it. `rounds` beside what is in it; absent, two magazines */
  give(e: number, id: string, doc: WeaponDoc, rounds?: number): boolean {
    if (!this.crowd.soul(e)) return false
    const h = this.of(e), clip = doc.magazine > 0 ? doc.magazine : Infinity
    let i = h.arms.findIndex((a) => a.id === id)
    if (i >= 0) { const a = h.arms[i]; a.spare = (a.lent ? 0 : a.spare) + (rounds ?? doc.magazine * 2); a.lent = false }
    else i = h.arms.push({ id, doc, rounds: clip, spare: clip === Infinity ? 0 : (rounds ?? doc.magazine * 2), readyAt: 0, reloadAt: 0 }) - 1
    return this.hold(e, h.arms[i].id)
  }
  /** something to shoot with for somebody who has nothing, that does not run out; `putBack` ends it */
  lend(e: number, id: string, doc: WeaponDoc): boolean {
    if (!this.give(e, id, doc, Infinity)) return false
    this.of(e).arms.find((a) => a.id === id)!.lent = true
    return true
  }
  putBack(e: number): void { for (const a of this.peek(e)?.arms.filter((x) => x.lent) ?? []) this.drop(e, a.id) }
  /** what is in the hand; null is nothing */
  hold(e: number, id: string | null): boolean {
    const h = this.of(e), i = id === null ? -1 : h.arms.findIndex((a) => a.id === id)
    if (id !== null && i < 0) return false
    if (h.held >= 0 && h.held !== i && h.arms[h.held]) h.arms[h.held].reloadAt = 0
    h.held = i
    this.crowd.arm(e, id, i < 0 ? null : h.arms[i].doc)
    return true
  }
  /** the next thing carried, bare hands among them */
  swap(e: number): string | null {
    const h = this.of(e)
    const i = h.held + 1 >= h.arms.length ? -1 : h.held + 1
    this.hold(e, i < 0 ? null : h.arms[i].id)
    return i < 0 ? null : h.arms[i].id
  }
  drop(e: number, id?: string): void {
    const h = this.peek(e)
    if (!h) return
    const now = h.arms[h.held]?.id ?? null
    h.arms = id === undefined ? [] : h.arms.filter((a) => a.id !== id)
    h.held = -1
    this.hold(e, h.arms.some((a) => a.id === now) ? now : null)
  }
  /** what they would shoot with; null when what they hold is for hitting with, or nothing */
  gun(e: number): Arm | null {
    const h = this.peek(e), a = h ? h.arms[h.held] : undefined
    return a && a.doc.kind !== 'melee' ? a : null
  }

  /** one of the things lying about, taken. False: they have no use for it */
  take(e: number, p: Pickup, weapon: (id: string) => WeaponDoc | null, dry = false): boolean {
    const s = this.crowd.soul(e)
    if (!s || s.f.act === 'out') return false
    if (p.gives === 'health') {
      if (s.f.hp >= s.f.max - 0.5) return false
      if (!dry) this.crowd.heal(e, p.amount ?? 50)
    } else if (p.gives === 'breath') {
      const h = this.of(e)
      if (h.breath >= h.max - 0.5) return false
      if (!dry) h.breath = Math.min(h.max, h.breath + (p.amount ?? 60))
    } else if (p.gives === 'weapon') {
      const doc = weapon(p.item)
      if (!doc) return false
      // one they have already, and it takes no rounds: nothing to gain
      if (doc.magazine <= 0 && this.peek(e)?.arms.some((a) => a.id === p.item)) return false
      if (!dry) this.give(e, p.item, doc, p.amount ?? undefined)
    } else if (p.gives === 'spell') {
      const s2 = resolveSpell(p.spell ?? p.item)
      if (!s2 || this.peek(e)?.spells.some((x) => x.id === s2.id)) return false
      if (!dry) { this.teach(e, p.spell ?? p.item); this.pick(e, s2.id) }
    }
    return true
  }

  /** somebody has gone */
  lose(e: number): void { this.holders.delete(e) }

  /** as a run begins */
  clear(): void {
    for (const h of this.holders.values()) { const s = this.crowd.soul(h.e); if (s) { s.f.ward = 0; s.f.quick = 1 } }
    this.holders.clear()
    this.shots.length = this.fx.length = this.events.length = 0
    this.aimers = 3
  }

  private emit(kind: PowerEventKind, who: number, what: string, why = '', at: Point | null = null): void {
    if (this.events.length > 300) return
    const s = at ?? this.crowd.soul(who)
    this.events.push({ kind, who, id: who === this.crowd.me.e ? 'player' : (this.crowd.get(who)?.id ?? ''), what, why, x: s?.x ?? 0, y: s?.y ?? 0, z: s?.z ?? 0 })
  }
  drain(): PowerEvent[] {
    if (!this.events.length) return []
    const out = this.events
    this.events = []
    return out
  }
  private show(kind: Fx['kind'], a: Point, b: Point, size: number, colour: string, lasts: number): void {
    if (this.fx.length >= FX) this.fx.shift()
    this.fx.push({ kind, x: a.x, y: a.y, z: a.z, tx: b.x, ty: b.y, tz: b.z, size, colour, at: this.t, lasts })
  }

  /* ---- casting ---------------------------------------------------------------------------------- */

  /** where things leave somebody from, going towards a place: clear of their own body, or their own car */
  muzzle(s: Soul, way: Point): Point {
    const out = s.afoot ? s.girth + 0.25 : 2.4
    return { x: s.x + way.x * out, y: s.y + way.y * out, z: s.z + CHEST + way.z * out }
  }
  /** from somebody's chest towards a place, or the way they face; a unit vector */
  way(s: Soul, at: Point | null): Point {
    if (at) {
      const x = at.x - s.x, y = at.y - s.y, z = at.z - s.z - CHEST, d = Math.hypot(x, y, z)
      if (d > 0.3) return { x: x / d, y: y / d, z: z / d }
    }
    return { x: Math.cos(s.yaw), y: Math.sin(s.yaw), z: 0 }
  }

  /** may they hit that one: never their own side, and somebody the computer plays only a foe */
  private fair(by: Soul, s: Soul): boolean {
    if (s === by || this.crowd.stance(by.team, s.team) === 'friend') return false
    return by === this.crowd.me || this.crowd.foes(by, s) || (by as Npc).foe === s.e || (by as Npc).grudge === s.e
  }

  /** the foe nearest to straight that way: who a bolt leans towards */
  aimed(by: Soul, way: Point, range: number, wide = 0.2): Soul | null {
    let best: Soul | null = null, least = wide
    for (const s of this.crowd.list) {
      if (s.f.act === 'out' || !this.crowd.foes(by, s)) continue
      const x = s.x - by.x, y = s.y - by.y, z = s.z - by.z - 0.4, d = Math.hypot(x, y, z)
      if (d > range || d < 0.1) continue
      const off = Math.acos(Math.min(1, Math.max(-1, (x * way.x + y * way.y + z * way.z) / d)))
      // close by, half a body's width is a wide angle
      if (off - Math.min(0.5, 0.5 / d) < least) { least = off - Math.min(0.5, 0.5 / d); best = s }
    }
    return best
  }

  private refuse(e: number, what: string, why: CastAnswer): CastAnswer { this.emit('refused', e, what, why); return why }

  /** Cast one they know. `at` is a place to throw it at; absent, straight ahead. `free` takes no breath and minds no clock. */
  cast(e: number, id: string, at: Point | null = null, target = 0, free = false): CastAnswer {
    const by = this.crowd.soul(e), h = this.of(e), s = h.spells.find((x) => x.id === id)
    if (!by || !s) return 'unknown'
    if (floored(by.f) || by.f.act === 'stagger') return this.refuse(e, id, 'busy')
    if (!free) {
      if ((h.cools.get(id) ?? 0) > this.t) return this.refuse(e, id, 'cooling')
      if (h.breath < s.cost) return this.refuse(e, id, 'breath')
      h.breath -= s.cost
      h.cools.set(id, this.t + s.cool)
      h.spentAt = this.t
    }
    this.emit('cast', e, id)
    by.f.aim = 0.45
    this.work(by, h, s, at, target)
    return 'ok'
  }

  private work(by: Soul, h: Holder, s: Spell, at: Point | null, target: number): void {
    const c = this.crowd, way = this.way(by, at), from = this.muzzle(by, way), mid = { x: by.x, y: by.y, z: by.z + 0.9 }
    switch (s.does) {
      case 'bolt': {
        const who = target || (this.aimed(by, way, s.range)?.e ?? 0)
        // a lob is thrown a little up, so that it comes down where it was meant
        const g = 9.81 * s.drop, v = Math.max(1, s.speed)
        let { x, y, z } = way
        if (g > 0) {
          const d = at ? Math.min(s.range, Math.hypot(at.x - from.x, at.y - from.y)) : s.range * 0.5
          z += Math.min(0.8, (g * d) / (2 * v * v))
          const l = Math.hypot(x, y, z)
          x /= l; y /= l; z /= l
        }
        this.launch({ by: by.e, ...from, vx: x * v + by.vx, vy: y * v + by.vy, vz: z * v, fall: g, dies: this.t + s.range / v, thick: Math.min(1, Math.max(0.1, s.radius)), burst: s.radius > 1 ? s.radius : 0, power: s.power, force: s.force, target: who, homing: s.homing, how: s.id, colour: s.colour, round: false })
        this.show('flash', from, way, 0.5, s.colour, 0.16)
        break
      }
      case 'burst':
        this.show('ring', mid, mid, s.radius, s.colour, 0.45)
        c.blast(mid.x, mid.y, mid.z, s.radius, s.force, s.power, by.e, s.id, (x) => this.fair(by, x))
        this.field.bang(mid, s.radius, s.force, Math.min(1, s.power / 100))
        break
      case 'push':
      case 'pull': {
        const pull = s.does === 'pull'
        this.show('cone', from, way, s.range, s.colour, 0.35)
        for (const x of [...c.list, c.me] as Soul[]) {
          if (!this.fair(by, x) || floored(x.f)) continue
          const dx = x.x - by.x, dy = x.y - by.y, dz = x.z - by.z, on = dx * way.x + dy * way.y + dz * way.z
          const off = Math.hypot(dx - way.x * on, dy - way.y * on, dz - way.z * on)
          if (on < 0 || on > s.range || off > 0.8 + s.radius * Math.min(1, on / Math.max(1, s.range * 0.4))) continue
          if (!x.afoot) { c.hurt(x.e, s.power * 0.5, { by: by.e, how: s.id }); continue }
          const d = Math.max(0.1, Math.hypot(dx, dy)), k = pull ? Math.min(1, Math.max(0, d - 1.2) / 8) : 1 - (0.5 * on) / s.range
          // shoved from the caster's side, or from beyond them
          const side = pull ? { x: x.x + dx / d, y: x.y + dy / d } : { x: by.x, y: by.y }
          c.hurt(x.e, s.power, { by: by.e, how: s.id, force: Math.max(0.5, s.force * k), from: side })
        }
        this.field.shove(from, pull ? { x: -way.x, y: -way.y, z: -way.z } : way, s.range, s.radius, s.force)
        break
      }
      case 'shield':
        h.ward = { left: s.power, of: s.power, until: this.t + s.lasts, colour: s.colour, spell: s.id }
        by.f.ward = s.power
        break
      case 'haste':
        h.haste = { left: s.lasts, of: s.lasts, until: this.t + s.lasts, colour: s.colour, spell: s.id }
        by.f.quick = Math.min(4, Math.max(0.2, s.power))
        this.show('ring', mid, mid, 1.6, s.colour, 0.35)
        break
      case 'mend':
        this.show('ring', mid, mid, Math.max(1.6, s.radius), s.colour, 0.5)
        c.heal(by.e, s.power)
        for (const x of [...c.list, c.me] as Soul[]) if (x !== by && s.radius > 0 && c.stance(by.team, x.team) === 'friend' && Math.hypot(x.x - by.x, x.y - by.y) < s.radius) c.heal(x.e, s.power)
        break
      case 'call':
        this.show('ring', mid, mid, Math.max(2, s.radius), s.colour, 0.5)
    }
  }

  private launch(s: Omit<Shot, 'n' | 'gone'>): void {
    if (this.shots.length >= SHOTS) this.shots.shift()
    this.shots.push({ n: ++this.seq, gone: 0, ...s })
  }

  /* ---- shooting --------------------------------------------------------------------------------- */

  /** The trigger, while it is held: a shot when one is due. `hand`: where the muzzle is, when that is somewhere of its own */
  fire(e: number, at: Point | null = null, target = 0, hand: Point | null = null): CastAnswer {
    const by = this.crowd.soul(e), a = this.gun(e)
    if (!by || !a) return 'unknown'
    if (floored(by.f) || by.f.act === 'stagger') return 'busy'
    if (a.reloadAt) return 'reloading'
    if (a.readyAt > this.t) return 'cooling'
    if (a.rounds <= 0) {
      if (this.reload(e)) return 'reloading'
      a.readyAt = this.t + 0.4
      return this.refuse(e, a.id, 'empty')
    }
    const d = a.doc
    a.rounds--
    a.readyAt = this.t + 1 / d.rate_per_s
    this.emit('fired', e, a.id)
    by.f.aim = 2
    const way = hand && at ? toward(hand, at) : this.way(by, at), from = hand ?? this.muzzle(by, way)
    // a wide pattern is several small ones, so how far off it is matters
    const n = d.kind === 'ballistic' && d.spread_deg >= 4 ? 7 : 1
    for (let i = 0; i < n; i++) this.shoot(by, a, scatter(way, (d.spread_deg * Math.PI) / 180, () => this.crowd.rand()), from, target, n)
    this.show('flash', from, way, d.kind === 'beam' ? 0.12 : 0.35, '#ffe2a0', 0.05)
    if (a.rounds <= 0) this.reload(e)
    return 'ok'
  }

  private shoot(by: Soul, a: Arm, way: Point, from: Point, target: number, of: number): void {
    const d = a.doc, power = d.damage / of, force = Math.min(9, d.impulse / 110) / of
    if (d.muzzle_ms > 0) {
      const lob = d.kind === 'thrown' && d.muzzle_ms < 60, up = lob ? 0.35 : 0
      this.launch({
        by: by.e, ...from, vx: way.x * d.muzzle_ms + by.vx, vy: way.y * d.muzzle_ms + by.vy, vz: (way.z + up) * d.muzzle_ms, fall: lob ? 9.81 : 0, dies: this.t + (lob ? 4 : d.range_m / d.muzzle_ms),
        thick: d.kind === 'thrown' ? 0.2 : 0.1, burst: d.kind === 'thrown' ? 2 + Math.sqrt(d.impulse) / 16 : 0, power, force: d.kind === 'thrown' ? 11 : force, target, homing: 0, how: a.id, colour: '#ffd890', round: d.kind !== 'thrown',
      })
      return
    }
    const dx = way.x * d.range_m, dy = way.y * d.range_m, dz = way.z * d.range_m
    const wall = this.field.block(from.x, from.y, from.z, dx, dy, dz, by.e), far = d.range_m * (wall ?? 1)
    const who = this.crowd.along(from.x, from.y, from.z, way.x, way.y, way.z, far, 0.12, (s) => this.fair(by, s))
    const end = who?.t ?? far, at = { x: from.x + way.x * end, y: from.y + way.y * end, z: from.z + way.z * end }
    this.show('beam', from, at, 0.05, d.kind === 'beam' ? '#ff5a5a' : '#ffe2a0', 0.07)
    if (who) this.harm(who.e, by.e, power, force, a.id, from)
    else if (wall !== null) this.field.knock(at, way, d.impulse / 120, power / 100)
  }

  /** start a reload. False: nothing to put in it */
  reload(e: number): boolean {
    const a = this.gun(e)
    if (!a || a.reloadAt || a.rounds >= a.doc.magazine || a.spare <= 0) return !!a?.reloadAt
    a.reloadAt = this.t + a.doc.reload_s
    this.emit('reload', e, a.id)
    return true
  }

  private harm(e: number, by: number, power: number, force: number, how: string, from: { x: number; y: number }): void {
    const s = this.crowd.soul(e)
    if (!s) return
    // in a car or an aircraft some of it stops in the bodywork, and nobody is knocked over
    if (!s.afoot) this.crowd.hurt(e, power * 0.6, { by, how })
    else this.crowd.hurt(e, power, { by, how, force: Math.max(0.1, force), from })
  }

  /* ---- time passing ------------------------------------------------------------------------------ */

  step(real: number): void {
    const t0 = performance.now(), dt = Math.min(0.05, Math.max(0, real)), c = this.crowd
    this.t += dt
    for (const h of this.holders.values()) {
      const s = c.soul(h.e)
      if (!s) { this.holders.delete(h.e); continue }
      if (this.t > h.spentAt + 0.7 && h.breath < h.max) h.breath = Math.min(h.max, h.breath + h.regen * dt)
      if (h.ward) {
        h.ward.left = s.f.ward
        if (s.f.ward <= 0 || this.t >= h.ward.until || s.f.act === 'out') { this.emit('ended', h.e, h.ward.spell); h.ward = null; s.f.ward = 0 }
      }
      if (h.haste) {
        h.haste.left = Math.max(0, h.haste.until - this.t)
        if (h.haste.left <= 0 || s.f.act === 'out') { this.emit('ended', h.e, h.haste.spell); h.haste = null; s.f.quick = 1 }
      }
      const a = h.arms[h.held]
      if (a?.reloadAt && this.t >= a.reloadAt) {
        const n = Math.min(a.doc.magazine - a.rounds, a.spare)
        // what somebody the computer plays carries does not run out
        a.rounds += s === c.me ? n : a.doc.magazine - a.rounds
        if (s === c.me) a.spare -= n
        a.reloadAt = 0
      }
      if (h.charge) this.gather(s, h)
    }
    for (let i = 0; i < this.shots.length; i++) if (!this.fly(this.shots[i], dt)) this.shots.splice(i--, 1)
    for (let i = 0; i < this.fx.length; i++) if (this.t > this.fx[i].at + this.fx[i].lasts) this.fx.splice(i--, 1)
    this.stats.shots = this.shots.length
    this.stats.ms = performance.now() - t0
  }

  /** one flying thing, one frame; false when it is over */
  private fly(s: Shot, dt: number): boolean {
    const c = this.crowd, by = c.soul(s.by)
    const over = this.t >= s.dies
    if (s.homing > 0 && s.target) {
      const g = c.soul(s.target)
      if (g && g.f.act !== 'out') {
        const x = g.x - s.x, y = g.y - s.y, z = g.z + 1.05 - s.z, d = Math.hypot(x, y, z), v = Math.hypot(s.vx, s.vy, s.vz)
        if (d > 0.5 && (x * s.vx + y * s.vy + z * s.vz) > 0) {
          const k = Math.min(1, s.homing * 7 * dt)
          s.vx += ((x / d) * v - s.vx) * k; s.vy += ((y / d) * v - s.vy) * k; s.vz += ((z / d) * v - s.vz) * k
        }
      }
    }
    s.vz -= s.fall * dt
    const dx = s.vx * dt, dy = s.vy * dt, dz = s.vz * dt, far = Math.hypot(dx, dy, dz)
    if (!(far > 0)) return false
    const wall = this.field.block(s.x, s.y, s.z, dx, dy, dz, s.by)
    const who = c.along(s.x, s.y, s.z, dx, dy, dz, far * (wall ?? 1), s.thick, (x) => (by ? this.fair(by, x) : x.e !== s.by))
    const k = who ? who.t / far : (wall ?? 1)
    const from = { x: s.x - dx, y: s.y - dy }
    s.x += dx * k; s.y += dy * k; s.z += dz * k; s.gone += Math.hypot(dx, dy, dz) * k
    if (!who && wall === null && !over) return true
    if (s.burst > 0) {
      this.emit('burst', s.by, s.how, '', s)
      this.show('ring', s, s, s.burst, s.colour, 0.4)
      this.show('flash', s, s, s.burst * 0.5, s.colour, 0.18)
      c.blast(s.x, s.y, s.z, s.burst, s.force, s.power, s.by, s.how, (x) => (by ? this.fair(by, x) : true))
      this.field.bang(s, s.burst, s.force, Math.min(1, s.power / 100))
    } else if (who) {
      this.harm(who.e, s.by, s.power, s.force, s.how, from)
      if (!s.round) this.show('flash', s, s, 0.7, s.colour, 0.2)
    } else if (wall !== null) {
      this.field.knock(s, { x: dx / far, y: dy / far, z: dz / far }, s.force, s.power / 100)
      this.show('flash', s, s, s.round ? 0.18 : 0.5, s.colour, 0.14)
    }
    return false
  }

  /* ---- the ones the computer plays ---------------------------------------------------------------- */

  /**
   * What somebody with something to throw makes of a foe: where they would rather be, or null when
   * this one is for fists. Asked by a thought (npc/brain.ts), so as often as they think and no oftener.
   */
  ranged(n: Npc, foe: Soul, d: number): 'nearer' | 'back' | 'hold' | null {
    const h = this.peek(n.e)
    if (!h) return null
    const gun = this.gun(n.e), throws = h.spells.filter((s) => s.does === 'bolt')
    if (!gun && !h.spells.length) return null
    if (h.charge) return 'hold'
    const ready = (s: Spell) => h.breath >= s.cost && (h.cools.get(s.id) ?? 0) <= this.t
    const free = this.t >= h.restUntil && (n.f.act === 'ready' || n.f.act === 'block')
    const reach = Math.max(gun?.doc.range_m ?? 0, ...throws.map((s) => s.range), 0)
    if (free) {
      const pick = h.spells.find((s) => ready(s) && ((s.does === 'mend' && n.f.hp < n.f.max * 0.45) || (s.does === 'shield' && !h.ward && d < 25) || (s.does === 'burst' && foe.afoot && d < s.radius * 0.7)
        || (s.does === 'push' && foe.afoot && d < s.range * 0.5) || (s.does === 'pull' && foe.afoot && d > 5 && d < s.range * 0.9) || (s.does === 'haste' && !h.haste && d > 12)))
        ?? (d < reach * 0.95 ? throws.find((s) => ready(s) && d < s.range * 0.95) : undefined) ?? null
      const shoot = !pick && gun && d < gun.doc.range_m * 0.9 ? gun : null
      if ((pick || shoot) && this.aimingAt(foe.e) < this.aimers) {
        const self = pick && (pick.does === 'mend' || pick.does === 'shield' || pick.does === 'haste')
        if (self || this.sees(n, foe)) {
          const long = pick ? 0.55 + (pick.power > 30 ? 0.25 : 0) : 0.6
          h.charge = { from: this.t, until: this.t + long * (1.25 - 0.4 * n.spec.skill), spell: pick, target: foe.e }
          this.emit('charge', n.e, pick?.id ?? gun!.id)
          return 'hold'
        }
        return 'nearer'
      }
    }
    // with nothing to throw they come and use their hands
    if (!reach) return null
    const keep = Math.min(26, reach * 0.55)
    return d > keep ? 'nearer' : foe.afoot && d < Math.min(7, keep * 0.5) ? (d < 2.2 ? null : 'back') : 'hold'
  }

  private aimingAt(e: number): number {
    let n = 0
    for (const h of this.holders.values()) if (h.charge?.target === e) n++
    return n
  }
  private sees(n: Soul, foe: Soul): boolean {
    return this.field.block(n.x, n.y, n.z + CHEST, foe.x - n.x, foe.y - n.y, foe.z + 1 - n.z - CHEST, n.e) === null
  }

  /** the half second before it leaves their hands; being hit in it loses it */
  private gather(s: Soul, h: Holder): void {
    const g = h.charge!
    if (floored(s.f) || s.f.act === 'stagger') { h.charge = null; h.restUntil = this.t + 0.8; return }
    s.f.aim = Math.max(s.f.aim, 0.25)
    if (this.t < g.until) return
    h.charge = null
    const n = this.crowd.get(s.e), foe = this.crowd.soul(g.target), skill = n?.spec.skill ?? 0.5
    h.restUntil = this.t + (1 + (1 - skill) * 2.2) * (0.8 + this.crowd.rand() * 0.4)
    const self = g.spell && g.spell.does !== 'bolt' && g.spell.does !== 'push' && g.spell.does !== 'pull'
    if (!self && (!foe || foe.f.act === 'out')) return
    let at: Point | null = null
    if (foe) {
      // where they will be, as near as this one can judge
      const v = g.spell?.speed || this.gun(s.e)?.doc.muzzle_ms || 400, d = Math.hypot(foe.x - s.x, foe.y - s.y), lead = (d / v) * (0.3 + 0.7 * skill)
      const miss = d * (1 - skill) * 0.09
      at = { x: foe.x + foe.vx * lead + (this.crowd.rand() * 2 - 1) * miss, y: foe.y + foe.vy * lead + (this.crowd.rand() * 2 - 1) * miss, z: foe.z + 1 }
    }
    if (g.spell) this.cast(s.e, g.spell.id, at, g.target)
    else this.fire(s.e, at, g.target)
  }
}

/** a way, thrown off by up to this much */
function scatter(w: Point, by: number, rand: () => number): Point {
  if (!(by > 0)) return w
  const a = rand() * Math.PI * 2, r = Math.tan(by) * Math.sqrt(rand())
  // two directions across the way
  const flat = Math.hypot(w.x, w.y) || 1e-6, ax = -w.y / flat, ay = w.x / flat
  const bx = -w.z * ay, by2 = w.z * ax, bz = w.x * ay - w.y * ax
  const x = w.x + (ax * Math.cos(a) + bx * Math.sin(a)) * r, y = w.y + (ay * Math.cos(a) + by2 * Math.sin(a)) * r, z = w.z + bz * Math.sin(a) * r
  const l = Math.hypot(x, y, z)
  return { x: x / l, y: y / l, z: z / l }
}
