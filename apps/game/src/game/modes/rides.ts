// Getting in, on and out: what is within reach, where a person ends up beside it, and what is left behind.
//
// A RIDE is anything that can be got into: the player's own cars, a parked car, a motorcycle, a horse
// or an aircraft they left. Each kind is a source that answers "what have you got within reach of
// here", and the nearest answer wins, so a new kind (a car out of the moving traffic, a boat) is a
// new source and nothing else (`RideSource`, docs/dev/modes.md).
import type * as THREE from 'three'
import { axes, type Vec3 } from '../move/transport'
import type { TrafficBody, WorldPhysics } from '../world/physics'
import type { Mover } from '../traffic/loosecars'
import { TRAFFIC_KNOCK_MS } from '../../tuning'
import { AHEAD, HOLD, TOPPLES, attitude, blown, gapTo, lying, reaches, turnOf } from './knock'
import type { Figure } from './figures'
import { afloat, lieAfloat } from './boat'
import { STILL, SUNK, ease, stepMode, waterOver, type Around, type ModeState } from './motion'
import { free } from './place'
import { modeRow, type ModeId, type ModeRow } from './registry'

/** a vehicle's place on the ground: its middle at the height of its wheels, in the modes' yaw */
export interface Box { at: Vec3; yaw: number; halfL: number; halfW: number; height: number }

/** how far a point is outside a box, m; 0 inside it */
export function apart(p: Vec3, b: Box): number {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw), x = p.x - b.at.x, z = p.z - b.at.z
  const out = (v: number, half: number) => Math.max(0, Math.abs(v) - half)
  return Math.hypot(out(x * s - z * c, b.halfL), out(x * c + z * s, b.halfW), out(p.y - b.at.y, 1))
}

/** something within reach that can be got into */
export interface Ride {
  /** m from the person to its side */
  d: number
  /** what the prompt says: "Get in", "Mount" */
  verb: string
  name: string
  board: () => void
}
export type RideSource = (at: Vec3, reach: number) => Ride | null

/** m: an arm's length and a step */
export const REACH = 1.7
/** m/s: slower than this somebody can step off */
export const STEP_OFF = 3

/** the nearest of everything the sources have */
export function nearestRide(sources: readonly RideSource[], at: Vec3, reach = REACH): Ride | null {
  let best: Ride | null = null
  for (const s of sources) { const r = s(at, reach); if (r && r.d <= reach && (!best || r.d < best.d)) best = r }
  return best
}

/**
 * Where somebody stands who has just got out: the left side first, then the right, behind and in front.
 * The way there from the seat has to be clear (`world` must not see the vehicle itself), it has to be
 * on the level the vehicle stands on, which keeps a person on the bridge and out from under it, and
 * dry, and on ground that can be seen: where the drawn ground stands over the walked one a person came out
 * buried to the armpits (Rich, by the Northwest Branch, 2026-12-28). A car in a stream, or with water on every
 * side, is got out of into the water, standing in it or swimming. Null when there is no such place: they stay in.
 */
export function besideRoom(row: ModeRow, b: Box, world: Around, inside: (x: number, z: number) => boolean): Vec3 | null {
  const f = { x: Math.sin(b.yaw), z: -Math.cos(b.yaw) }, r = { x: Math.cos(b.yaw), z: Math.sin(b.yaw) }
  const seat = { x: b.at.x, y: b.at.y, z: b.at.z }
  let wade: Vec3 | null = null, hidden: Vec3 | null = null, least = Infinity
  for (const gap of [0.2, 0.7, 1.6]) {
    const side = b.halfW + row.body.radius + gap, end = b.halfL + row.body.radius + gap
    for (const [along, across] of [[0.2, -side], [0.2, side], [-0.8, -side], [-0.8, side], [-end, 0], [end, 0]]) {
      const x = seat.x + f.x * along + r.x * across, z = seat.z + f.z * along + r.z * across
      const y = world.support(x, z, seat.y + 0.8)
      if (y === null) continue
      const w = world.water(x, z), over = waterOver(y, w), wet = over > 0.2
      // in water it is the surface that is level with the car, whatever lies under it
      if (wet ? wade !== null || Math.abs(w!.y - seat.y) > 1.6 : Math.abs(y - seat.y) > 0.9) continue
      // under a roof that the vehicle is not under, or in the middle of a house
      if (inside(x, z) && !inside(seat.x, seat.z)) continue
      if (world.sweep({ x: seat.x, y: Math.max(y, seat.y), z: seat.z }, { x: x - seat.x, y: 0, z: z - seat.z }, row.body, row.body.step)) continue
      if (!free(row, x, z, wet ? Math.max(y, w!.y) : y, world, 0.02)) continue
      if (wet) { wade = { x, y: w!.y - Math.min(over, row.body.height * SUNK), z }; continue }
      const under = world.hides?.(x, z, y) ?? 0
      if (under < 0.25) return { x, y, z }
      if (under < least) { least = under; hidden = { x, y, z } }
    }
  }
  return wade ?? hidden
}

/** m up from the water, or down to it, that somebody steps from a boat */
const QUAY = 1.3

/**
 * Over the side of a boat: on to a pier or a bank if there is one to step to, else into the water beside it, where
 * they swim. Null only when there is something solid all round.
 */
export function overSide(row: ModeRow, b: Box, world: Around, inside: (x: number, z: number) => boolean): Vec3 | null {
  const f = { x: Math.sin(b.yaw), z: -Math.cos(b.yaw) }, r = { x: Math.cos(b.yaw), z: Math.sin(b.yaw) }
  const line = world.water(b.at.x, b.at.z)?.y ?? b.at.y
  let swim: Vec3 | null = null
  for (const gap of [0.15, 0.8, 1.6, 2.4]) {
    const side = b.halfW + row.body.radius + gap, end = b.halfL + row.body.radius + gap
    for (const [along, across] of [[0, -side], [0, side], [-b.halfL * 0.6, -side], [-b.halfL * 0.6, side], [b.halfL * 0.6, -side], [b.halfL * 0.6, side], [end, 0], [-end, 0]]) {
      const x = b.at.x + f.x * along + r.x * across, z = b.at.z + f.z * along + r.z * across
      if (inside(x, z)) continue
      const w = afloat(world, x, z), y = world.support(x, z, line + QUAY)
      // a pier stands over water, and it is the pier that is stepped on to
      const dry = y !== null && y >= line - QUAY && y <= line + QUAY && (!w || y > w.y + 0.02)
      if (!dry && !w) continue
      const at = { x, y: dry ? y! : w!.y - Math.min(w!.depth, row.body.height * 0.72), z }
      if (!dry && swim) continue
      // they step over at the height of the higher of the two
      const over = Math.max(at.y, line)
      if (world.sweep({ x: b.at.x, y: over, z: b.at.z }, { x: x - b.at.x, y: 0, z: z - b.at.z }, row.body, row.body.step) || !free(row, x, z, over, world, 0.02)) continue
      if (dry) return at
      swim = at
    }
  }
  return swim
}

/** a vehicle nobody is on, standing where it was left */
export interface Left {
  id: ModeId
  state: ModeState
  figure: Figure
}
/** knocked: s it has been, s it has lain still, whether it has left its place, and s until something carried may hit it again */
interface Fall { t: number; still: number; moved: boolean; again: number; turn: number }
export interface Standing extends Left { n: number; /** the world's own, not the player's: whoever put it there takes it away */ moored?: boolean; box: Box; body: TrafficBody | null; of: WorldPhysics | null; t: number
  fall: Fall | null
  /** an animal on its side: below 0 it lies there, then it gets up */
  rise: { t: number; pitch: number; roll: number; from: Vec3; to: number } | null
  /** an animal running from something: s it still will, and which way */
  flee: { t: number; yaw: number } | null
  /** a boat that was pushed, m/s */
  drift: { x: number; z: number }
  heat: number }

/** which way is up for it */
const turnedUp = (a: { yaw: number; pitch: number; roll: number }): Vec3 => axes(a.yaw, a.pitch, a.roll).up

/** seconds a rotor or an engine takes to run down */
const RUN_DOWN = 14
/** more than this many and the furthest goes, once it is out of sight */
const KEEP = 12
const OUT_OF_SIGHT = 250
/** s an animal lies where it fell, and s it takes to get up */
const DOWN_S = 2.6, UP_S = 0.9
/** s an animal runs from a bite */
const FLEE_S = 3.5
/** rad: leaning more than this it has fallen over */
const FELL = 0.35

/** the vehicles the player has got off */
export class LeftVehicles {
  readonly list: Standing[] = []
  private count = 0
  private readonly physics: () => WorldPhysics | null
  constructor(physics: () => WorldPhysics | null) { this.physics = physics }

  add(l: Left, moored = false): Standing {
    const row = modeRow(l.id), b = row.board!, s = l.state
    s.vel = { x: 0, y: 0, z: 0 }
    s.speed = s.slide = s.effort = 0
    s.grounded = true
    // on its stand, over to the left
    if (row.motion?.model === 'wheels') s.roll = row.motion.lean > 0 ? -0.13 : 0
    l.figure.rider?.(false)
    const out: Standing = { ...l, n: ++this.count, moored, box: { at: { ...s.at }, yaw: s.yaw, halfL: b.size[0], halfW: b.size[1], height: b.size[2] }, body: null, of: null, t: 0, fall: null, rise: null, flee: null, drift: { x: 0, z: 0 }, heat: 0 }
    this.list.push(out)
    return out
  }

  /** the nearest one, and how to have it back */
  near(at: Vec3): { left: Standing; d: number } | null {
    let best: { left: Standing; d: number } | null = null
    for (const left of this.list) { const d = apart(at, left.box); if (!best || d < best.d) best = { left, d } }
    return best
  }
  take(l: Standing): Left {
    this.drop(l)
    const s = l.state
    // lying on its side it is stood up first
    if (l.fall?.moved || l.rise || Math.abs(s.pitch) > FELL || Math.abs(s.roll) > FELL) { s.at = { ...l.box.at }; s.pitch = s.roll = 0; s.vel = { x: 0, y: 0, z: 0 } }
    l.fall = l.rise = l.flee = null
    l.figure.rider?.(true)
    return { id: l.id, state: l.state, figure: l.figure }
  }

  private drop(l: Standing): void {
    this.list.splice(this.list.indexOf(l), 1)
    if (l.of && l.of === this.physics()) l.body?.free()
    l.body = l.of = null
  }
  remove(l: Standing): void {
    this.drop(l)
    l.figure.root.removeFromParent()
    l.figure.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
  }

  /** once a frame, with the pose that puts a figure on its state */
  tick(dt: number, eye: Vec3, pose: (l: Left, dt: number) => void, world?: Around, movers: readonly Mover[] = []): void {
    const p = this.physics()
    for (const l of this.list) {
      if (p && l.of !== p) this.solid(l, p)
      const near = Math.hypot(l.box.at.x - eye.x, l.box.at.z - eye.z)
      l.figure.root.visible = near < 900
      const row = modeRow(l.id), boat = row.medium === 'water', alive = row.motion?.model === 'legs' || boat
      l.heat *= Math.exp(-dt * 2)
      if (dt && near < HOLD) for (const m of movers) this.met(l, m, Math.max(AHEAD, dt * 2.5))
      if (dt && l.fall) { this.falling(l, dt, near, world); if (l.fall?.moved) { pose(l, 0); continue } }
      if (dt && l.rise) { this.rising(l, dt); pose(l, dt); continue }
      if (dt && l.flee) { this.flees(l, dt, world); pose(l, dt); continue }
      if (boat && dt) this.drifts(l, dt, world)
      if (boat && world && near < 250) lieAfloat(row, l.state, dt, world)
      if (l.t < RUN_DOWN || (alive && near < (boat ? 250 : 120))) { l.t += dt; pose(l, dt) }
    }
    const own = this.list.filter((l) => !l.moored)
    if (own.length > KEEP) {
      const far = own.sort((a, b) => Math.hypot(b.box.at.x - eye.x, b.box.at.z - eye.z) - Math.hypot(a.box.at.x - eye.x, a.box.at.z - eye.z))[0]
      if (Math.hypot(far.box.at.x - eye.x, far.box.at.z - eye.z) > OUT_OF_SIGHT) this.remove(far)
    }
  }

  private solid(l: Standing, p: WorldPhysics): void {
    const { halfL, halfW, height } = l.box
    l.body = p.spawnKinematic({ x: halfL, y: height / 2, z: halfW })
    l.of = p
    this.settle(l)
  }
  /** its box where it stands: upright, whatever stand it leans on; as it lies, if it fell */
  private settle(l: Standing): void {
    const s = l.state, fell = Math.abs(s.pitch) > FELL || Math.abs(s.roll) > FELL
    if (fell) {
      const h = modeRow(l.id).medium === 'air' ? modeRow(l.id).body.height / 2 : 0, u = turnedUp(s)
      l.body?.put(s.at.x - u.x * h, s.at.y + (1 - u.y) * h, s.at.z - u.z * h, turnOf(s))
    }
    else l.body?.put(l.box.at.x, l.box.at.y, l.box.at.z, turnOf({ yaw: l.box.yaw, pitch: 0, roll: 0 }))
  }

  /** something heavy on its way: the solver has them meet, or it is told what it was given by what is not the solver's */
  private met(l: Standing, m: Mover, ahead: number): void {
    if ((l.fall && (!m.carried || l.fall.again > 0)) || !reaches(m, l.box, ahead)) return
    if (!m.carried) { if (modeRow(l.id).medium !== 'water' || Math.hypot(m.vx, m.vz) > TOPPLES) this.rouse(l); return }
    const kg = modeRow(l.id).mass, k = (m.carried / (m.carried + kg)) * 1.2
    this.push(l, { x: m.vx * k, y: Math.hypot(m.vx, m.vz) * k * 0.12, z: m.vz * k })
  }

  /** it has a weight from now on; false where there is no ground for it to fall on */
  private rouse(l: Standing): boolean {
    if (l.fall) return true
    const p = this.physics(), { at } = l.box
    if (!p || !l.body || l.of !== p || (p.groundUnder(at.x, at.z) === null && modeRow(l.id).medium !== 'water')) return false
    this.settle(l)
    l.body.wake(modeRow(l.id).mass, true)
    l.rise = null
    l.fall = { t: 0, still: 0, moved: false, again: 0, turn: 0 }
    return true
  }
  /** m/s given to it from outside the solver */
  private push(l: Standing, v: Vec3): void {
    const how = Math.hypot(v.x, v.y, v.z)
    if (modeRow(l.id).medium === 'water' && how < TOPPLES * 1.5 && !l.fall) { l.drift.x += v.x; l.drift.z += v.z; return }
    if (!this.rouse(l)) return
    if (how > TOPPLES) l.body!.tumble()
    l.body!.kick(v.x, v.y, v.z, Math.min(5, how * 0.45))
    l.fall!.again = 0.4
  }

  /** a blast, after the physics' own, which throws whoever has a body already. How many it reached */
  blast(at: Vec3, radius: number, impulse: number, lift = 0.55): number {
    let n = 0
    for (const l of this.list) {
      if (l.fall) continue
      const b = blown(at, l.box, radius, impulse, lift)
      if (b && b.f > 1) { this.push(l, b.v); n++ }
    }
    return n
  }
  /** a round landed there: one rocks it, a burst knocks it down */
  shoot(at: Vec3, dir: Vec3, impulse: number): boolean {
    const l = this.list.find((x) => gapTo(at, x.box) < 0.45)
    if (!l) return false
    const k = Math.min(3, Math.sqrt(1500 / modeRow(l.id).mass))
    l.heat += impulse * k
    const f = l.heat >= TRAFFIC_KNOCK_MS ? impulse * k : impulse * k * 0.2
    this.push(l, { x: dir.x * f, y: dir.y * f + f * 0.3, z: dir.z * f })
    return true
  }

  /** the solver has it: where it is now, until it lies still */
  private falling(l: Standing, dt: number, near: number, world?: Around): void {
    const f = l.fall!, s = l.state, b = l.box, p = l.body!.pose(), v = l.body!.state(), row = modeRow(l.id), a = attitude(p)
    f.t += dt
    f.again -= dt
    if (!f.moved && Math.hypot(p.x - b.at.x, p.y - b.at.y, p.z - b.at.z) < 0.06 && Math.abs(a.pitch) + Math.abs(a.roll) < 0.06) {
      // missed
      if (f.t > 1) { l.body!.rest(); l.fall = null; this.settle(l) }
      return
    }
    f.moved = true
    const sp = Math.hypot(v.vx, v.vy, v.vz), up = Math.cos(a.pitch) * Math.cos(a.roll), turns = Math.abs(up - f.turn) / dt
    f.turn = up
    if (sp > TOPPLES) l.body!.tumble()
    Object.assign(s, a)
    s.at = { x: p.x, y: p.y, z: p.z }
    b.at = lying(s.at, a, b)
    b.yaw = a.yaw
    // what flies is drawn turning about its middle (player.ts `put`), which is where its box has it too
    if (row.medium === 'air') { const h = row.body.height / 2, u = turnedUp(a); s.at = { x: s.at.x + u.x * h, y: s.at.y + (u.y - 1) * h, z: s.at.z + u.z * h } }
    const w = row.medium === 'water' ? world?.water(b.at.x, b.at.z) : null
    f.still = sp < 0.25 && turns < 0.15 ? f.still + dt : 0
    if (w && f.t > 0.25 && v.vy <= 0.5 && b.at.y < w.y) { l.drift = { x: v.vx * 0.5, z: v.vz * 0.5 }; s.at = { x: b.at.x, y: Math.min(b.at.y, w.y), z: b.at.z } }
    else if (f.still < 0.5 && f.t < 25 && near < HOLD && (w || this.physics()?.groundUnder(p.x, p.z) !== null)) return
    // it has come to rest, or there is nothing left to rest on
    l.body!.rest()
    l.fall = null
    l.t = 0
    if (w) { b.at = { ...s.at }; this.settle(l); return }
    const floor = world?.support(b.at.x, b.at.z, b.at.y + b.height + 0.5) ?? b.at.y
    if (row.motion?.model === 'legs' || Math.abs(b.at.y - floor) > 1.5 || near >= HOLD) l.rise = { t: Math.abs(s.pitch) + Math.abs(s.roll) > FELL ? -DOWN_S : UP_S * 0.6, pitch: s.pitch, roll: s.roll, from: { ...s.at }, to: floor }
  }
  /** an animal gets to its feet */
  private rising(l: Standing, dt: number): void {
    const r = l.rise!, s = l.state
    r.t += dt
    if (r.t < 0) return
    const x = Math.min(1, r.t / UP_S), k = x * x * (3 - 2 * x)
    s.pitch = r.pitch * (1 - k)
    s.roll = r.roll * (1 - k)
    s.at = { x: r.from.x + (l.box.at.x - r.from.x) * k, y: r.from.y + (r.to - r.from.y) * k, z: r.from.z + (l.box.at.z - r.from.z) * k }
    if (x < 1) return
    l.rise = null
    l.box.at = { ...s.at }
    this.settle(l)
  }
  /** the one standing at this point, if there is one */
  at(p: Vec3): Standing | null { return this.list.find((x) => gapTo(p, x.box) < 0.45) ?? null }
  /** Bitten from there: an animal runs away from it, for `FLEE_S`. False for what has no legs */
  startle(l: Standing, from: Vec3): boolean {
    if (modeRow(l.id).motion?.model !== 'legs' || l.fall || l.rise) return false
    l.flee = { t: FLEE_S, yaw: Math.atan2(l.box.at.x - from.x, from.z - l.box.at.z) }
    return true
  }
  private flees(l: Standing, dt: number, world?: Around): void {
    const f = l.flee!, s = l.state, own = world as { ignore?: number | null } | undefined, was = own?.ignore
    f.t -= dt
    if (own) own.ignore = l.body?.colliderHandle ?? null
    s.look.yaw = f.yaw
    // it slows down before it stands
    if (world) stepMode(modeRow(l.id), s, { ...STILL, fwd: f.t > 0.8 ? 1 : 0, boost: true }, dt, world, false)
    if (own) own.ignore = was ?? null
    l.box.at = { ...s.at }
    l.box.yaw = s.yaw
    this.settle(l)
    if (f.t > 0) return
    l.flee = null
    s.speed = s.effort = 0
    s.vel = { x: 0, y: 0, z: 0 }
  }
  /** pushed, a boat slides off and the water stops it; not on to the land */
  private drifts(l: Standing, dt: number, world?: Around): void {
    const { drift: d, state: s } = l
    if (Math.hypot(d.x, d.z) < 0.05 || !world) { d.x = d.z = 0; return }
    const x = s.at.x + d.x * dt, z = s.at.z + d.z * dt, n = Math.hypot(d.x, d.z)
    if (!world.water(x + (d.x / n) * l.box.halfL, z + (d.z / n) * l.box.halfL)) { d.x = d.z = 0; return }
    s.at.x = l.box.at.x = x; s.at.z = l.box.at.z = z
    const k = 1 - ease(0.9, dt)
    d.x *= k; d.z *= k
    this.settle(l)
  }

  clear(): void { for (const l of [...this.list]) this.remove(l) }
}

