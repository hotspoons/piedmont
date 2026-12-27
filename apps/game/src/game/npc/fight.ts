// Hand-to-hand fighting: what a blow is, what it does, and what somebody is in the middle of doing.
//
// PURE NUMBERS. A `Fighter` is one body's side of a fight, the player's or anybody else's: the same
// record and the same rules for both, so nothing an opponent does is closed to the player and a test
// can play a whole fight. Where the bodies stand is the crowd's business (crowd.ts); this file is told
// only the distance and the angles that decide whether a blow lands.
//
// A BLOW HAS THREE PARTS: the wind-up, which is the warning; the moment it lands; and the recovery,
// which is the opening. Every number is in `RULES`, and a game changes them through `api.fight.rules`.

/** One kind of blow. Times in seconds, distances in metres. */
import type { Held } from './held'

export interface Move {
  /** the warning before it lands */
  wind: number
  /** the opening after it */
  rest: number
  /** times the fighter's own damage */
  damage: number
  /** how much of the other's balance it takes; at none left they go down */
  topple: number
  /** added to the fighter's reach */
  reach: number
  /** half the width of the swing, radians */
  arc: number
  /** m/s the other is pushed back with */
  push: number
  /** m/s forward as it is thrown */
  lunge: number
  /** everybody in the swing, not only the nearest */
  sweeps: boolean
}

export interface FightRules {
  light: Move
  heavy: Move
  /** light blows thrown one after another, before the hands come back; the last of them topples like a heavy */
  chain: number
  block: {
    /** half the angle covered, radians */
    arc: number
    /** the share of the damage that still gets through */
    through: number
    /** a guard raised this soon before the blow turns it aside and leaves the other open */
    parry: number
    /** seconds left open by a parry, or by a guard that broke */
    open: number
  }
  dodge: { time: number; speed: number; /** nothing touches you between these, s */ safe: [number, number]; /** before the next */ wait: number }
  /** seconds of being knocked off your stride by a light and by a heavy */
  stagger: [number, number]
  /** seconds on the ground, and getting up */
  down: number
  up: number
  /** balance that comes back a second, and how long after a blow it starts */
  balance: number
  settle: number
}

export const RULES: FightRules = {
  light: { wind: 0.13, rest: 0.2, damage: 1, topple: 16, reach: 0, arc: 0.95, push: 1.6, lunge: 2.6, sweeps: false },
  heavy: { wind: 0.4, rest: 0.42, damage: 2.3, topple: 62, reach: 0.35, arc: 1.25, push: 5.2, lunge: 3.4, sweeps: true },
  chain: 3,
  block: { arc: 1.3, through: 0.15, parry: 0.18, open: 0.95 },
  dodge: { time: 0.42, speed: 7, safe: [0.03, 0.3], wait: 0.25 },
  stagger: [0.28, 0.5],
  down: 1.3,
  up: 0.6,
  balance: 22,
  settle: 1.1,
}

/** what somebody is doing. `out` is knocked out: they stay down until something brings them round */
export type Act = 'ready' | 'light' | 'heavy' | 'block' | 'dodge' | 'stagger' | 'down' | 'up' | 'out'
export type Order = 'light' | 'heavy' | 'block' | 'dodge'

export interface Fighter {
  hp: number
  max: number
  /** 0…1 of every blow refused */
  armour: number
  /** a light blow's damage */
  damage: number
  /** arm's length from the middle of the body, m */
  reach: number
  /** at least this long between one blow and the next, s */
  every: number
  /** harm a shell round it still takes before any of it counts */
  ward: number
  /** how many times as fast its legs go */
  quick: number
  /** what is in its hand, to be seen, and how much longer it points or casts, s */
  holds: Held | null
  aim: number
  balance: number
  steady: number
  act: Act
  /** seconds into the act, and how long it lasts (Infinity: until told) */
  t: number
  lasts: number
  /** which light blow of the chain this is, 0-based */
  chain: number
  /** the blow of this act has been thrown */
  thrown: boolean
  /** a blow asked for before the last was over */
  next: 'light' | 'heavy' | null
  /** seconds until another blow, and another dodge, may start */
  wait: number
  dodgeWait: number
  /** seconds since something hurt it */
  since: number
  /** the way it is being thrown: m/s, site frame, dying away */
  vx: number
  vy: number
  /** fell on its back (1) or its face (-1) */
  fell: 1 | -1
  /** counts every swing, so somebody watching reacts to each one once */
  swing: number
}

export function fighter(o: { hp?: number; armour?: number; damage?: number; reach?: number; every?: number; steady?: number } = {}): Fighter {
  const hp = Math.max(1, o.hp ?? 100)
  const steady = Math.max(1, o.steady ?? 60)
  return {
    hp, max: hp, armour: Math.min(1, Math.max(0, o.armour ?? 0)), damage: Math.max(0, o.damage ?? 10), reach: Math.max(0.2, o.reach ?? 1.2), every: Math.max(0, o.every ?? 0), ward: 0, quick: 1, holds: null, aim: 0,
    balance: steady, steady, act: 'ready', t: 0, lasts: Infinity, chain: 0, thrown: false, next: null, wait: 0, dodgeWait: 0, since: 99, vx: 0, vy: 0, fell: 1, swing: 0,
  }
}

/** able to decide anything at all */
export const able = (f: Fighter): boolean => f.act === 'ready' || f.act === 'block' || f.act === 'light' || f.act === 'heavy' || f.act === 'dodge'
/** on the ground, or not yet off it: nothing hits it and it does nothing */
export const floored = (f: Fighter): boolean => f.act === 'down' || f.act === 'up' || f.act === 'out'
/** nothing touches it just now */
export const untouchable = (f: Fighter, r: FightRules = RULES): boolean => floored(f) || (f.act === 'dodge' && f.t >= r.dodge.safe[0] && f.t <= r.dodge.safe[1])
/** a blow on its way: the time to get out of the way */
export const winding = (f: Fighter): boolean => (f.act === 'light' || f.act === 'heavy') && !f.thrown

function become(f: Fighter, act: Act, lasts: number): void {
  f.act = act
  f.t = 0
  f.lasts = lasts
  f.thrown = false
}

function swing(f: Fighter, kind: 'light' | 'heavy', r: FightRules): void {
  const m = r[kind]
  // the chain runs on while each blow follows the last; anything else begins it again
  f.chain = kind === 'light' && f.act === 'light' ? (f.chain + 1) % Math.max(1, r.chain) : 0
  become(f, kind, m.wind + m.rest)
  f.next = null
  f.swing++
}

/**
 * Ask for something. True when it starts now, or, for a blow asked for during a blow, when it will
 * follow: a tap that lands a tenth of a second early is a tap the player meant.
 */
export function order(f: Fighter, what: Order, r: FightRules = RULES, dir?: { x: number; y: number }): boolean {
  if (what === 'light' || what === 'heavy') {
    if (f.act === 'light' || f.act === 'heavy') {
      if (!f.thrown && f.act === 'heavy') return false
      f.next = what
      return true
    }
    if ((f.act !== 'ready' && f.act !== 'block') || f.wait > 0) return false
    swing(f, what, r)
    return true
  }
  if (what === 'dodge') {
    // out of a wind-up or a recovery: thinking better of it is a skill
    if (!able(f) || f.act === 'dodge' || f.dodgeWait > 0) return false
    become(f, 'dodge', r.dodge.time)
    f.next = null
    const d = dir ? Math.hypot(dir.x, dir.y) : 0
    if (d > 0.01) { f.vx = (dir!.x / d) * r.dodge.speed; f.vy = (dir!.y / d) * r.dodge.speed }
    return true
  }
  if (f.act !== 'ready') return f.act === 'block'
  become(f, 'block', Infinity)
  return true
}

/** let go of the guard */
export function lower(f: Fighter): void {
  if (f.act === 'block') become(f, 'ready', Infinity)
}

export type Beat = 'strike' | 'fallen' | 'rising' | 'ready' | null

/** Time passes. Answers the one thing that happened that somebody else needs to know about. */
export function tick(f: Fighter, dt: number, r: FightRules = RULES): Beat {
  f.t += dt
  f.since += dt
  f.wait = Math.max(0, f.wait - dt)
  f.aim = Math.max(0, f.aim - dt)
  f.dodgeWait = Math.max(0, f.dodgeWait - dt)
  if (f.since > r.settle && f.act !== 'out') f.balance = Math.min(f.steady, f.balance + r.balance * dt)
  // what threw it dies away; a dodge holds its speed and then stops
  const drag = f.act === 'dodge' ? (f.t < f.lasts * 0.7 ? 0 : 14) : f.act === 'down' || f.act === 'out' ? 2.6 : 6.5
  const k = Math.exp(-drag * dt)
  f.vx *= k
  f.vy *= k

  if ((f.act === 'light' || f.act === 'heavy') && !f.thrown && f.t >= r[f.act].wind) {
    f.thrown = true
    return 'strike'
  }
  if (f.t < f.lasts) return null
  switch (f.act) {
    case 'light':
    case 'heavy': {
      const next = f.next
      if (next) { swing(f, next, r); return null }
      f.chain = 0
      f.wait = f.every
      break
    }
    case 'dodge': f.dodgeWait = r.dodge.wait; break
    case 'down': become(f, 'up', r.up); return 'rising'
    case 'up': f.balance = f.steady; break
    case 'out': return null
    default: break
  }
  become(f, 'ready', Infinity)
  return 'ready'
}

/** what a blow in the air is worth right now: the last of a chain hits like something bigger */
export function blow(f: Fighter, r: FightRules = RULES): Move {
  const m = f.act === 'heavy' ? r.heavy : r.light
  if (f.act !== 'light' || r.chain < 2 || f.chain !== r.chain - 1) return m
  return { ...m, damage: m.damage * 1.4, topple: r.heavy.topple * 0.8, push: r.heavy.push * 0.7 }
}

/** where the other stands, seen from the one who throws it; and the thrower, seen from the other */
export interface Between {
  /** between the middles, m */
  gap: number
  /** how far round from straight ahead the other is, radians either way */
  off: number
  /** how far round from the other's own front the blow comes from */
  faced: number
  /** which way the blow travels: a unit vector, site frame */
  dx: number
  dy: number
  /** how much higher the other stands, m */
  rise: number
}

/** does a blow thrown now reach? `girth` is the two bodies' radii */
export function reaches(f: Fighter, m: Move, b: Between, girth = 0.35): boolean {
  return b.gap <= f.reach + m.reach + girth && b.off <= m.arc && Math.abs(b.rise) < 1.3
}

export type Landing = 'hit' | 'blocked' | 'parried' | 'broke' | 'down' | 'out' | 'missed'
export interface Landed { how: Landing; damage: number }

/** The blow meets them. Changes the one it lands on; a parry changes the one who threw it. */
export function land(by: Fighter, on: Fighter, m: Move, b: Between, r: FightRules = RULES): Landed {
  if (untouchable(on, r)) return { how: 'missed', damage: 0 }
  if (on.act === 'block' && b.faced <= r.block.arc) {
    if (on.t <= r.block.parry) {
      become(by, 'stagger', r.block.open)
      by.next = null
      by.vx = -b.dx * 2.5; by.vy = -b.dy * 2.5
      return { how: 'parried', damage: 0 }
    }
    const dealt = hurt(on, by.damage * m.damage * r.block.through)
    if (dealt.out) return { how: 'out', damage: dealt.damage }
    on.balance -= m.topple * 0.5
    on.since = 0
    on.vx = b.dx * m.push * 0.5; on.vy = b.dy * m.push * 0.5
    if (on.balance <= 0) {
      on.balance = on.steady * 0.6
      become(on, 'stagger', r.block.open)
      return { how: 'broke', damage: dealt.damage }
    }
    return { how: 'blocked', damage: dealt.damage }
  }
  return struck(on, by.damage * m.damage, { topple: m.topple, vx: b.dx * m.push, vy: b.dy * m.push, faced: b.faced, big: m === r.heavy }, r)
}

/** Take health off, armour first. Never below nothing; `out` when that was the last of it. */
export function hurt(f: Fighter, amount: number): { damage: number; out: boolean } {
  if (f.act === 'out' || !(amount > 0)) return { damage: 0, out: f.act === 'out' }
  if (f.ward > 0) {
    const kept = Math.min(f.ward, amount)
    f.ward -= kept
    amount -= kept
    if (amount <= 0) return { damage: 0, out: false }
  }
  const damage = Math.min(f.hp, amount * (1 - f.armour))
  f.hp -= damage
  if (f.hp > 0.001) return { damage, out: false }
  f.hp = 0
  become(f, 'out', Infinity)
  f.next = null
  return { damage, out: true }
}

/** Something hit it, a fist or a car or a blast: damage, a shove, and off its feet when that was enough. */
export function struck(f: Fighter, amount: number, o: { topple: number; vx: number; vy: number; faced?: number; big?: boolean }, r: FightRules = RULES): Landed {
  if (floored(f)) return { how: 'missed', damage: 0 }
  f.since = 0
  f.fell = (o.faced ?? 0) > Math.PI / 2 ? -1 : 1
  f.vx = o.vx
  f.vy = o.vy
  const dealt = hurt(f, amount)
  if (dealt.out) return { how: 'out', damage: dealt.damage }
  // a shell takes the shove with the blow
  if (f.ward > 0) { f.vx *= 0.3; f.vy *= 0.3; return { how: 'blocked', damage: 0 } }
  f.balance -= o.topple
  f.next = null
  if (f.balance <= 0) {
    become(f, 'down', r.down)
    return { how: 'down', damage: dealt.damage }
  }
  // a heavy already on its way is not stopped by a light: somebody has to win the exchange
  if (!(f.act === 'heavy' && !o.big && f.t > r.heavy.wind * 0.5)) become(f, 'stagger', r.stagger[o.big ? 1 : 0])
  return { how: 'hit', damage: dealt.damage }
}

/** On its feet again with this much health. */
export function revive(f: Fighter, hp = f.max): void {
  f.hp = Math.min(f.max, Math.max(1, hp))
  f.balance = f.steady
  f.vx = f.vy = 0
  become(f, f.act === 'out' || f.act === 'down' ? 'up' : 'ready', f.act === 'out' || f.act === 'down' ? RULES.up : Infinity)
}

/** a change to the rules, one level deep, anything that is not a number of the same shape ignored */
export function withRules(base: FightRules, set: FightTuning | null | undefined): FightRules {
  const out = structuredClone(base) as unknown as Record<string, unknown>
  for (const [k, v] of Object.entries(set ?? {})) {
    const was = out[k]
    if (typeof was === 'number') { if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v; continue }
    if (!was || typeof v !== 'object' || v === null) continue
    for (const [kk, vv] of Object.entries(v)) {
      const w = (was as Record<string, unknown>)[kk]
      if (Array.isArray(w) ? Array.isArray(vv) && vv.length === w.length && vv.every((n) => Number.isFinite(n)) : typeof vv === typeof w && (typeof vv !== 'number' || (Number.isFinite(vv) && vv >= 0))) (was as Record<string, unknown>)[kk] = vv
    }
  }
  return out as unknown as FightRules
}
export type FightTuning = { [K in keyof FightRules]?: FightRules[K] extends number ? number : FightRules[K] extends unknown[] ? FightRules[K] : Partial<FightRules[K]> }
