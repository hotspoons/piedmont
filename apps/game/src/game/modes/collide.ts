// The world as a mode feels it: `Around` answered by the physics world the car drives in.
//
// Modes are moved by motion.ts and not by the solver, so what they need from Rapier is questions:
// what is under this point, and what does this body meet on the way there. The same colliders answer
// for a car and a walker: the ground tiles, the decks, the buildings, the trunks, the traffic.
//
// With physics off there is only the ground function, as for the hand-written car.
import { rapier } from '@apex/engine/physics/rapier'
import { groups, queryGroups, type Layer } from '@apex/engine/physics/layers'
import type { WorldPhysics } from '../world/physics'
import type { Vec3 } from '../move/transport'
import type { Around, Hit } from './motion'
import type { Body } from './registry'

export interface Ground {
  groundAt: (x: number, z: number, from?: number) => number | null
  physGroundAt: (x: number, z: number) => number | null
  edgeDistance: (x: number, z: number) => number
  waterAt: (x: number, z: number) => { y: number; depth: number; under?: boolean } | null
  waveAt?: (x: number, z: number) => number
  drawnAt?: (x: number, z: number) => number | null
}

const DOWN = { x: 0, y: -1, z: 0 }
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 }
/** what can be stood on: not a signpost, not a car */
const FLOOR = queryGroups('terrain', 'structure', 'track')
/** what stops something on its feet or its wheels: the ground is the floor's business */
const WALLS = queryGroups('structure', 'prop', 'vehicle')
/** what stops something in the air */
const ALL = queryGroups('terrain', 'structure', 'prop', 'vehicle')

type Collider = Parameters<Parameters<WorldPhysics['phys']['onTouch']>[0]>[0]

export class PhysicsAround implements Around {
  /** what the last sweep ran into, for whoever wants to know (a car that is knocked) */
  touched: number | null = null
  private readonly physics: () => WorldPhysics | null
  private readonly ground: () => Ground | null
  private body: ReturnType<WorldPhysics['phys']['world']['createRigidBody']> | null = null
  private mine: Collider | null = null
  private bodyOf: WorldPhysics | null = null
  /** the player's own body in the physics */
  get own(): number | undefined { return this.mine?.handle }
  /** a collider it does not feel: the car somebody is just getting out of */
  ignore: number | null = null
  private skip = (c: Collider) => c.handle !== this.mine?.handle && c.handle !== this.ignore

  constructor(physics: () => WorldPhysics | null, ground: () => Ground | null) {
    this.physics = physics
    this.ground = ground
  }

  support(x: number, z: number, y: number): number | null {
    const g = this.ground(), p = this.physics()
    if (!g) return null
    if (p) {
      const R = rapier()
      // not solid: a ray that starts inside a building looks for the floor and not for the building
      const hit = p.phys.world.castRay(new R.Ray({ x, y, z }, DOWN), 400, false, undefined, FLOOR, undefined, undefined, this.skip)
      if (hit) {
        const at = y - hit.timeOfImpact
        const land = g.physGroundAt(x, z)
        // a building's box is sunk to its lowest corner: its floor is never under the ground
        return land !== null && at < land && land <= y ? land : at
      }
    }
    const land = p ? (g.physGroundAt(x, z) ?? g.groundAt(x, z)) : g.groundAt(x, z, y)
    return land
  }

  sweep(at: Vec3, d: Vec3, body: Body, lift: number): Hit | null {
    const p = this.physics()
    this.touched = null
    if (!p) return null
    const R = rapier()
    const tall = Math.max(body.height - lift, body.radius * 2)
    const half = tall / 2 - body.radius
    const shape = half > 0.02 ? new R.Capsule(half, body.radius) : new R.Ball(body.radius)
    const from = { x: at.x, y: at.y + lift + tall / 2, z: at.z }
    const h = p.phys.world.castShape(from, UPRIGHT, d, shape, 0, 1, false, R.QueryFilterFlags.EXCLUDE_SENSORS, lift > 0.24 && d.y === 0 ? WALLS : ALL, undefined, undefined, this.skip)
    if (!h) return null
    let { x: nx, y: ny, z: nz } = h.normal1
    // out of what was hit, whichever way round the two were reported
    if (nx * d.x + ny * d.y + nz * d.z > 0) { nx = -nx; ny = -ny; nz = -nz }
    this.touched = h.collider.handle
    return { t: h.time_of_impact, nx, ny, nz }
  }

  soft(x: number, z: number): number {
    const d = this.ground()?.edgeDistance(x, z) ?? 0
    return Number.isFinite(d) ? Math.max(0, Math.min(1, d - 0.4)) : 1
  }

  water(x: number, z: number): { y: number; depth: number; under?: boolean } | null {
    return this.ground()?.waterAt(x, z) ?? null
  }
  hides(x: number, z: number, y: number): number {
    const g = this.ground()
    // the drawn ground is cut away along the pavement, wherever it stands
    if (!g?.drawnAt || g.edgeDistance(x, z) < 3) return 0
    return Math.max(0, (g.drawnAt(x, z) ?? y) - y)
  }

  // an arrow: boat.ts takes it off and calls it by itself
  readonly wave = (x: number, z: number): number => this.ground()?.waveAt?.(x, z) ?? 0

  /**
   * The body the rest of the world meets: a kinematic capsule carried along with the player, so a
   * loose bin is pushed, a sign is knocked down and debris does not lie inside somebody's legs.
   */
  carry(at: Vec3, body: Body, role: Extract<Layer, 'vehicle' | 'character'>, speed: number): void {
    const p = this.physics()
    if (!p) return
    if (this.bodyOf !== p || !this.body) {
      const R = rapier()
      this.body = p.phys.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased())
      const desc = R.ColliderDesc.capsule(Math.max(0.05, body.height / 2 - body.radius), body.radius)
      p.phys.describe(desc, role, { events: true })
      desc.setActiveCollisionTypes(R.ActiveCollisionTypes.ALL)
      desc.setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
      this.mine = p.phys.world.createCollider(desc, this.body) as unknown as Collider
      this.bodyOf = p
      this.body.setTranslation({ x: at.x, y: at.y + body.height / 2, z: at.z }, true)
      return
    }
    // at a run or better it takes a sign or a post with it
    p.setRammer(speed > 3 ? (this.mine?.handle ?? null) : null)
    this.body.setNextKinematicTranslation({ x: at.x, y: at.y + body.height / 2 + 0.05, z: at.z })
  }

  /** nobody is there any more: the body goes, and with it everything it was holding up */
  drop(): void {
    if (this.body && this.bodyOf && this.bodyOf === this.physics()) {
      this.bodyOf.setRammer(null)
      this.bodyOf.phys.world.removeRigidBody(this.body)
    }
    this.body = null
    this.mine = null
    this.bodyOf = null
  }
}

/** for a test: the same groups the game asks with */
export const MASKS = { FLOOR, WALLS, ALL, character: groups('character') }
