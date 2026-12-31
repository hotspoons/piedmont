// Nobody is let go over ground that is not there yet, and nobody stays under it.
//
// Somebody who jumps to a place never loaded lands on the coarse ground. The fine tiles come a second or two later and
// can lie metres higher, and a height field is solid from above only: whoever is then below it falls for good. Seen
// live on 2026-12-28, a car at -8706 m. So after a jump, however it came about, they are held until the ground is solid
// and as fine as it gets; and whoever is well below it all the same is put back (main.ts knows where).
//
// THE WORLD HAS NO EDGE. What flies is never put back, however far out, high or low it goes ("I'd rather fly into nothing
// than have an edge of the world unless explicitly set"). Who drives or walks off the last ground falls for a while first.
// Only a level's own `bounds` (world/level.ts) hold anybody.
import { rapier } from '@apex/engine/physics/rapier'
import { queryGroups } from '@apex/engine/physics/layers'
import type { PhysicsWorld } from '@apex/engine/physics/world'
import type { RapierCar } from '../vehicle/rapiercar'

/** m in one frame, over what the speed explains, that make a jump */
const JUMP_M = 40
/** s the ground has to have been solid, fine and still before they are let go */
const CALM_S = 0.3
/** s after which any floor will do, if the finest ground does not come */
const MOST_S = 8
/** s a frame counts for at most */
const SLOW_S = 0.1
/** m the solid floor may lie under the ground as the map has it: a field of 1 m cells rounds off a step */
const SAME_M = 0.5
/** m below the lowest ground there is, and for how many s, that mean lost */
const DEEP_M = 3, DEEP_S = 0.4
/** s of falling where the map has no ground at all */
const VOID_S = 3

export interface Stander { x: number; /** what it stands with: feet, or the bottom of the wheels */ foot: number; z: number; speed: number; flying: boolean }
export interface GroundHere {
  /** the lowest ground there is to stand on: in a tunnel its road, under a bridge what is under it */
  low: (x: number, z: number) => number | null
  /** the surface for somebody at height `from` */
  top: (x: number, z: number, from: number) => number | null
  /** the first solid floor below y */
  floor: (x: number, y: number, z: number) => number | null
  /** is the ground there as fine as it is going to be */
  fine: (x: number, z: number) => boolean
}
export type Verdict = 'go' | 'hold' | 'release' | 'lost'
/** what a level keeps its players in: site metres, west, south, east, north */
export type Bounds = readonly [number, number, number, number]
const beyond = (b: Bounds, x: number, z: number): boolean => x < b[0] || x > b[2] || -z < b[1] || -z > b[3]

const FLOOR = queryGroups('terrain', 'structure', 'track')
export function floorBelow(phys: PhysicsWorld, x: number, y: number, z: number): number | null {
  const hit = phys.world.castRay(new (rapier().Ray)({ x, y, z }, { x: 0, y: -1, z: 0 }), 400, false, undefined, FLOOR)
  return hit ? y - hit.timeOfImpact : null
}

export class FirmGround {
  held = false
  /** where they last stood as they should */
  good: { x: number; y: number; z: number } | null = null
  /** set by a level, and by nothing else */
  bounds: Bounds | null = null
  private last: { x: number; z: number } | null = null
  private t = 0
  private calm = 0
  private at = NaN
  private deep = 0

  /** nobody to look after, or another world */
  reset(): void { this.held = false; this.last = this.good = null; this.t = this.calm = this.deep = 0 }

  /** once a frame, before the physics steps */
  step(dt: number, who: Stander, w: GroundHere): Verdict {
    if (!Number.isFinite(who.x + who.foot + who.z)) return this.lose()
    const jumped = JUMP_M + who.speed * dt * 3
    // a hitch while a place loads is one frame, whatever the clock says: nothing can have settled in it
    dt = Math.min(dt, SLOW_S)
    const { x, z, foot } = who, was = this.last
    this.last = { x, z }
    if (!was || Math.hypot(x - was.x, z - was.z) > jumped) {
      // what flies has no ground to wait for
      const hold = !who.flying && !this.firm(who, w)
      this.t = this.calm = this.deep = 0
      this.at = NaN
      if (hold) { this.held = true; return 'hold' }
      if (this.held) { this.held = false; return 'release' }
    }
    if (this.held) {
      this.t += dt
      const top = w.top(x, z, foot), firm = this.firm(who, w)
      this.calm = firm && Math.abs(top! - this.at) < 0.05 ? this.calm + dt : 0
      this.at = top ?? NaN
      if (this.calm < CALM_S && !(this.t > MOST_S && top !== null && w.floor(x, Math.max(foot, top) + 1, z) !== null)) return 'hold'
      this.held = false
      return 'release'
    }
    const out = !!this.bounds && beyond(this.bounds, x, z)
    if (out && this.good) return this.lose()
    const low = w.low(x, z)
    const under = !who.flying && (low !== null ? foot < low - DEEP_M : !!this.good && foot < this.good.y - DEEP_M && w.floor(x, foot + 1, z) === null)
    this.deep = under ? this.deep + dt : 0
    if (this.deep > (low === null ? VOID_S : DEEP_S)) return this.lose()
    if (!out && low !== null && foot > low - 0.5) this.good = { x, y: foot, z }
    return 'go'
  }

  private firm(who: Stander, w: GroundHere): boolean {
    const top = w.top(who.x, who.z, who.foot)
    if (top === null || !w.fine(who.x, who.z)) return false
    const f = w.floor(who.x, Math.max(who.foot, top) + 1, who.z)
    return f !== null && f > top - SAME_M
  }
  private lose(): Verdict { this.deep = 0; this.held = false; this.last = null; return 'lost' }

  /** the car somebody is in: nailed down while it is held, at the height the ground has by then */
  car(dt: number, car: RapierCar, w: GroundHere): Verdict {
    const v = car.velocity, foot = car.mesh.position.y
    const say = this.step(dt, { x: car.pos.x, foot, z: car.pos.z, speed: Math.hypot(v.x, v.y, v.z), flying: false }, w)
    if (say === 'go' || say === 'lost') return say
    const top = w.top(car.pos.x, car.pos.z, foot)
    if (top !== null && Math.abs(top - foot) > 0.05) car.stand(car.pos.x, top, car.pos.z, car.yaw)
    car.park(say === 'hold')
    return say
  }
}
