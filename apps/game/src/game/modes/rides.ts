// Getting in, on and out: what is within reach, where a person ends up beside it, and what is left behind.
//
// A RIDE is anything that can be got into: the player's own cars, a parked car, a motorcycle, a horse
// or an aircraft they left. Each kind is a source that answers "what have you got within reach of
// here", and the nearest answer wins, so a new kind (a car out of the moving traffic, a boat) is a
// new source and nothing else (`RideSource`, docs/dev/modes.md).
import { rapier } from '@apex/engine/physics/rapier'
import type * as THREE from 'three'
import type { Vec3 } from '../move/transport'
import type { WorldPhysics } from '../world/physics'
import type { Figure } from './figures'
import { afloat, lieAfloat } from './boat'
import { waterOver, type Around, type ModeState } from './motion'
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
 * dry. Null when there is no such place: they stay in.
 */
export function besideRoom(row: ModeRow, b: Box, world: Around, inside: (x: number, z: number) => boolean): Vec3 | null {
  const f = { x: Math.sin(b.yaw), z: -Math.cos(b.yaw) }, r = { x: Math.cos(b.yaw), z: Math.sin(b.yaw) }
  const seat = { x: b.at.x, y: b.at.y, z: b.at.z }
  for (const gap of [0.2, 0.7, 1.6]) {
    const side = b.halfW + row.body.radius + gap, end = b.halfL + row.body.radius + gap
    for (const [along, across] of [[0.2, -side], [0.2, side], [-0.8, -side], [-0.8, side], [-end, 0], [end, 0]]) {
      const x = seat.x + f.x * along + r.x * across, z = seat.z + f.z * along + r.z * across
      const y = world.support(x, z, seat.y + 0.8)
      if (y === null || Math.abs(y - seat.y) > 0.9) continue
      if (waterOver(y, world.water(x, z)) > 0.2) continue
      // under a roof that the vehicle is not under, or in the middle of a house
      if (inside(x, z) && !inside(seat.x, seat.z)) continue
      if (world.sweep({ x: seat.x, y: Math.max(y, seat.y), z: seat.z }, { x: x - seat.x, y: 0, z: z - seat.z }, row.body, row.body.step)) continue
      if (!free(row, x, z, y, world, 0.02)) continue
      return { x, y, z }
    }
  }
  return null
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
export interface Standing extends Left { n: number; /** the world's own, not the player's: whoever put it there takes it away */ moored?: boolean; box: Box; body: unknown; of: WorldPhysics | null; t: number }

/** seconds a rotor or an engine takes to run down */
const RUN_DOWN = 14
/** more than this many and the furthest goes, once it is out of sight */
const KEEP = 12
const OUT_OF_SIGHT = 250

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
    const out: Standing = { ...l, n: ++this.count, moored, box: { at: { ...s.at }, yaw: s.yaw, halfL: b.size[0], halfW: b.size[1], height: b.size[2] }, body: null, of: null, t: 0 }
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
    l.figure.rider?.(true)
    return { id: l.id, state: l.state, figure: l.figure }
  }

  private drop(l: Standing): void {
    this.list.splice(this.list.indexOf(l), 1)
    if (l.of && l.of === this.physics()) l.of.phys.world.removeRigidBody(l.body as never)
    l.body = l.of = null
  }
  remove(l: Standing): void {
    this.drop(l)
    l.figure.root.removeFromParent()
    l.figure.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
  }

  /** once a frame, with the pose that puts a figure on its state */
  tick(dt: number, eye: Vec3, pose: (l: Left, dt: number) => void, world?: Around): void {
    const p = this.physics()
    for (const l of this.list) {
      if (p && l.of !== p) this.solid(l, p)
      const near = Math.hypot(l.box.at.x - eye.x, l.box.at.z - eye.z)
      l.figure.root.visible = near < 900
      const row = modeRow(l.id), boat = row.motion?.model === 'boat', alive = row.motion?.model === 'legs' || boat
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
    const R = rapier(), { at, yaw, halfL, halfW, height } = l.box, a = (Math.PI / 2 - yaw) / 2
    const body = p.phys.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(at.x, at.y + height / 2, at.z).setRotation({ x: 0, y: Math.sin(a), z: 0, w: Math.cos(a) }))
    const desc = R.ColliderDesc.cuboid(halfL, height / 2, halfW)
    p.phys.describe(desc, 'vehicle')
    p.phys.world.createCollider(desc, body)
    l.body = body
    l.of = p
  }

  clear(): void { for (const l of [...this.list]) this.remove(l) }
}

