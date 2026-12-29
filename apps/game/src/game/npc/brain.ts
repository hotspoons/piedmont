// What somebody decides to do next.
//
// PURE. A thought looks at the world through `View` and leaves a wish: where to be, how fast, what to
// look at, and perhaps a blow. The crowd (crowd.ts) carries wishes out every frame and asks for new
// thoughts on a ration, so a hundred people cost a dozen thoughts a frame and each one is short.
//
// A fight is made fair here and not in the rules: only so many go for one person at once, the rest
// circle and wait their turn, and nobody answers a blow they could not have seen coming.
import { floored, order, winding, type FightRules, type Fighter } from './fight'
import type { Resolved } from './npcspecs'

/** anybody in a fight: the player's side of it is one of these too */
export interface Soul {
  e: number
  team: string
  x: number
  y: number
  z: number
  /** radians anticlockwise from east */
  yaw: number
  vx: number
  vy: number
  /** half their width, m */
  girth: number
  f: Fighter
  /** on their own feet, where a fist can reach them; false in a car or in the air */
  afoot: boolean
}

export interface Npc extends Soul {
  id: string
  spec: Resolved
  /** what they were first told to do, and what they are doing now */
  base: Task
  task: Task
  home: { x: number; y: number; z: number; yaw: number }
  /** who hit them last, and until when they mind */
  grudge: number
  grudgeUntil: number
  /** the one they are after */
  foe: number
  goal: { x: number; y: number } | null
  /** m/s wanted on the way to it */
  pace: number
  /** where to look when that is not where they are going */
  gaze: { x: number; y: number } | null
  /** which way round they circle */
  side: 1 | -1
  /** the car coming at them: when they will have made up their mind to jump, run seconds, and when it was last seen coming */
  jumpAt: number
  carAt: number
  /** run seconds: when to think again, when a wanderer moves on, when a guard goes up or down */
  thinkAt: number
  idleUntil: number
  guardUntil: number
  /** the swing of the foe's they have already made up their mind about */
  seen: number
  line: number
  saidAt: number
  caught: boolean
}

export interface Task {
  does: Resolved['does']
  who?: number
  to?: { x: number; y: number }
  radius: number
}

export interface View {
  t: number
  rules: FightRules
  /** the player */
  me: Soul
  rand(): number
  soul(e: number): Soul | null
  foes(a: Soul, b: Soul): boolean
  /** the nearest foe on their feet or riding, within `sight` of a point; `min` skips nobody */
  nearestFoe(of: Soul, sight: number, x?: number, y?: number): Soul | null
  /** may one more go for this one now? Taking a turn holds it for a second or two */
  turn(n: Npc, target: Soul): boolean
  /** a good place to stroll to near here */
  stroll(n: Npc, radius: number): { x: number; y: number } | null
  /** what somebody with something to throw makes of a foe this far off; null: fists */
  ranged(n: Npc, foe: Soul, d: number): 'nearer' | 'back' | 'hold' | null
  tell(kind: 'caught' | 'arrived' | 'talk' | 'spotted', n: Npc, other: Soul | null, text?: string): void
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
const still = (n: Npc, gaze: { x: number; y: number } | null = null): void => { n.goal = null; n.pace = 0; n.gaze = gaze }

function to(n: Npc, x: number, y: number, pace: number, gaze: { x: number; y: number } | null = null): void {
  n.goal = { x, y }
  n.pace = pace
  n.gaze = gaze
}

export function think(n: Npc, v: View): void {
  const { move } = n.spec.actor
  if (floored(n.f)) return still(n)

  // whoever hit them comes first, for as long as they mind
  let foe: Soul | null = null
  if (n.grudge && v.t < n.grudgeUntil) {
    const g = v.soul(n.grudge)
    if (g && g.f.act !== 'out' && dist(g, n) < n.spec.sight * 1.6) foe = g
  } else n.grudge = 0

  const does = n.task.does
  if (n.spec.temper === 'timid') {
    // a timid one runs from what hurt them, and from a fight close by that is theirs
    const from = foe ?? (does === 'flee' ? target(n, v) : null)
    if (from) return run(n, from, v)
    if (does === 'fight' || does === 'guard') foe = v.nearestFoe(n, n.spec.sight)
  }

  switch (does) {
    case 'flee': {
      const from = foe ?? target(n, v)
      if (from && dist(from, n) < Math.max(12, n.spec.sight)) return run(n, from, v)
      return still(n)
    }
    case 'guard': {
      const at = n.home
      // a guard minds the ground, not the grudge: past the leash they turn back
      foe = foe && dist(foe, at) < n.task.radius * 1.8 ? foe : v.nearestFoe(n, n.task.radius, at.x, at.y)
      if (foe) return battle(n, foe, v)
      break
    }
    case 'fight': {
      foe ??= n.task.who ? target(n, v) : v.nearestFoe(n, n.spec.sight)
      if (foe) return battle(n, foe, v)
      break
    }
    default:
      if (!foe && n.spec.temper === 'fierce' && does !== 'chase') foe = v.nearestFoe(n, n.spec.sight)
      if (foe) return battle(n, foe, v)
  }
  if (n.foe) { n.foe = 0; if (n.f.act === 'block') n.guardUntil = 0 }

  switch (does) {
    case 'wander': {
      if (n.goal && dist(n.goal, n) > 1) return
      if (n.goal) { n.idleUntil = v.t + 1 + v.rand() * 6; return still(n) }
      if (v.t < n.idleUntil) return
      const at = v.stroll(n, n.task.radius)
      if (at) to(n, at.x, at.y, move.walk_ms * (0.85 + v.rand() * 0.3))
      else n.idleUntil = v.t + 2
      return
    }
    case 'follow': {
      const who = target(n, v)
      if (!who) return still(n)
      // help: a foe of theirs near the one they follow
      const near = n.spec.temper === 'timid' ? null : v.nearestFoe(n, 14, who.x, who.y)
      if (near) return battle(n, near, v)
      const d = dist(who, n), gap = Math.max(1.4, n.task.radius)
      if (d < gap) return still(n, d < 5 ? who : null)
      // beside and behind, each on their own side, not all on one heel
      const a = who.yaw + Math.PI + n.side * (0.5 + (n.e % 5) * 0.18)
      return to(n, who.x + Math.cos(a) * gap * 0.8, who.y + Math.sin(a) * gap * 0.8, d > gap + 7 ? move.run_ms : Math.max(move.walk_ms, Math.min(move.run_ms, Math.hypot(who.vx, who.vy) * 1.15)))
    }
    case 'chase': {
      const who = target(n, v)
      if (!who) return still(n)
      const d = dist(who, n), touch = n.girth + who.girth + 0.5
      if (d < touch + 0.2) {
        if (!n.caught) { n.caught = true; v.tell('caught', n, who) }
        return still(n, who)
      }
      if (d > touch + 3) n.caught = false
      // ahead of them, not behind them
      const lead = Math.min(1.5, d / Math.max(1, move.run_ms))
      return to(n, who.x + who.vx * lead * 0.6, who.y + who.vy * lead * 0.6, move.run_ms)
    }
    case 'go': {
      const at = n.task.to
      if (!at) return still(n)
      if (dist(at, n) < 1.2) {
        v.tell('arrived', n, null)
        // told something new in the telling: that stands
        if (n.task.does === 'go' && n.task.to === at) {
          n.home = { x: n.x, y: n.y, z: n.z, yaw: n.yaw }
          n.task = n.base.does === 'go' ? { does: 'stand', radius: 0 } : n.base
        }
        return still(n)
      }
      return to(n, at.x, at.y, dist(at, n) > 25 || n.pace > move.walk_ms * 1.4 ? move.run_ms : move.walk_ms)
    }
    case 'talk':
    default: {
      if (dist(n.home, n) > 1.5) return to(n, n.home.x, n.home.y, move.walk_ms)
      const d = dist(v.me, n)
      still(n, v.me.afoot && d < Math.max(6, n.task.radius) ? v.me : { x: n.x + Math.cos(n.home.yaw) * 5, y: n.y + Math.sin(n.home.yaw) * 5 })
      if (v.me.afoot && d < n.task.radius && n.spec.says.length && v.t > n.saidAt + 4.5 && does === 'talk') {
        n.saidAt = v.t
        v.tell('talk', n, v.me, n.spec.says[n.line % n.spec.says.length])
        n.line++
      }
    }
  }
}

/** who a task is about: the one named, else the player */
function target(n: Npc, v: View): Soul | null {
  const who = n.task.who ? v.soul(n.task.who) : n.task.does === 'flee' ? v.nearestFoe(n, n.spec.sight) ?? null : v.me
  return who && who.f.act !== 'out' ? who : null
}

function run(n: Npc, from: Soul, v: View): void {
  const d = Math.max(0.1, dist(from, n))
  // away, bearing off a little, so a crowd scatters and does not file
  const a = Math.atan2(n.y - from.y, n.x - from.x) + n.side * 0.35
  to(n, n.x + Math.cos(a) * 14, n.y + Math.sin(a) * 14, d < n.spec.sight ? n.spec.actor.move.run_ms : n.spec.actor.move.walk_ms)
  n.idleUntil = v.t + 2
}

/** Close, wait for a turn, throw something; and see the other's coming. */
function battle(n: Npc, foe: Soul, v: View): void {
  const { move } = n.spec.actor, f = n.f
  if (n.foe !== foe.e) { n.foe = foe.e; v.tell('spotted', n, foe) }
  const d = dist(foe, n), arm = f.reach + n.girth + foe.girth
  const far = v.ranged(n, foe, d)
  if (far === 'hold') return still(n, foe)
  if (far === 'nearer') return to(n, foe.x, foe.y, move.run_ms, foe)
  if (far === 'back') return to(n, n.x + ((n.x - foe.x) / d) * 6, n.y + ((n.y - foe.y) / d) * 6, move.run_ms * 0.7, foe)
  // in a car or in the air there is nobody to hit: keep up, and keep off the bumper
  if (!foe.afoot) return d > 9 ? to(n, foe.x, foe.y, move.run_ms, foe) : still(n, foe)

  const round = foe.yaw - Math.atan2(n.y - foe.y, n.x - foe.x), facing = Math.abs(Math.atan2(Math.sin(round), Math.cos(round)))
  // a blow on its way at them: once a swing, they see it or they do not
  if (winding(foe.f) && foe.f.swing !== n.seen && d < arm + 1.2 && facing < 1.2) {
    n.seen = foe.f.swing
    if (v.rand() < n.spec.skill * (foe.f.act === 'heavy' ? 1.1 : 0.75)) {
      if (foe.f.act === 'heavy' && v.rand() < 0.6) {
        const a = Math.atan2(n.y - foe.y, n.x - foe.x) + n.side * 0.9
        if (order(f, 'dodge', v.rules, { x: Math.cos(a), y: Math.sin(a) })) return still(n, foe)
      }
      if (order(f, 'block', v.rules)) n.guardUntil = v.t + 0.5 + v.rand() * 0.5
    }
  }

  const open = foe.f.act === 'stagger' || (foe.f.act === 'heavy' && foe.f.thrown)
  // nobody kicks somebody who is down: they stand off and let them up
  if (floored(foe.f)) return ring(n, foe, d, arm + 1.6, v)
  if (!v.turn(n, foe)) return ring(n, foe, d, arm + 1.7 + (n.e % 3) * 0.7, v)
  if (d > arm * 0.92) return to(n, foe.x, foe.y, d > arm + 3 ? move.run_ms : Math.max(move.walk_ms, move.run_ms * 0.65), foe)
  still(n, foe)
  if (f.act !== 'ready' || f.wait > 0) return
  // the better they are the less they wait, and the more they make of an opening
  if (!open && v.rand() > 0.35 + n.spec.skill * 0.4) return
  const big = open ? v.rand() < 0.5 : v.rand() < 0.22
  if (order(f, big ? 'heavy' : 'light', v.rules) && !big && v.rand() < 0.3 + n.spec.skill * 0.5) f.next = 'light'
}

function ring(n: Npc, foe: Soul, d: number, r: number, v: View): void {
  if (v.rand() < 0.04) n.side = n.side === 1 ? -1 : 1
  const a = Math.atan2(n.y - foe.y, n.x - foe.x) + n.side * 0.35
  const { move } = n.spec.actor
  to(n, foe.x + Math.cos(a) * r, foe.y + Math.sin(a) * r, d > r + 4 ? move.run_ms : move.walk_ms, foe)
}
