// The player's cars, standing where they were left: they can be hit.
//
// One that nobody drives is nailed to the ground (`RapierCar.park`), so that it does not roll off, nor drop through the
// world when the ground under it is put away. That also made it proof against rockets, gunfire and everybody else's
// bumper (Rich, 2026-12-28). So it is let go for as long as something is happening to it: when a mover is about to reach
// it, a blast goes off or a round lands. Once it has come to rest it is parked again, dents and all, where it lies.
import type { Impact } from '@apex/engine/physics/world'
import type * as THREE from 'three'
import type { Vec3 } from '../move/transport'
import { AHEAD, HOLD, TOPPLES, blown, gapTo, reaches, type Solid } from '../modes/knock'
import { TRAFFIC_KNOCK_MS } from '../../tuning'
import type { Mover } from '../traffic/loosecars'
import type { WorldPhysics } from '../world/physics'
import type { RapierCar } from './rapiercar'
import { dentObject } from './dents'

/** a car nobody is in */
export interface StoodCar { car: RapierCar; box: Solid; kg: number; /** what is dented */ body: THREE.Object3D | null }
interface Loose { t: number; still: number; again: number }

const STILL = { throttle: 0, brake: 0, steer: 0, handbrake: true }

export class StoodCars {
  private readonly loose = new Map<RapierCar, Loose>()
  private readonly heat = new WeakMap<RapierCar, { v: number; at: number }>()
  private off: (() => void) | null = null
  private of: WorldPhysics | null = null
  private readonly physics: () => WorldPhysics | null
  readonly cars: () => StoodCar[]
  constructor(physics: () => WorldPhysics | null, cars: () => StoodCar[]) { this.physics = physics; this.cars = cars }

  /** how many are on the move */
  get count(): number { return this.loose.size }

  /** before the physics steps, once a frame */
  tick(dt: number, eye: Vec3, movers: readonly Mover[]): void {
    const p = this.physics()
    if (p !== this.of) { this.off?.(); this.loose.clear(); this.of = p; this.off = p?.onImpact((im) => this.dents(im)) ?? null }
    if (!p || !dt) return
    const all = this.cars(), ahead = Math.max(AHEAD, dt * 2.5)
    for (const car of this.loose.keys()) if (!all.some((c) => c.car === car)) this.loose.delete(car)
    for (const c of all) {
      const l = this.loose.get(c.car), at = c.box.at, near = Math.hypot(at.x - eye.x, at.z - eye.z) < HOLD
      if (near) for (const m of movers) {
        if ((l && (!m.carried || l.again > 0)) || !reaches(m, c.box, ahead)) continue
        if (!m.carried) { this.rouse(c); continue }
        const k = (m.carried / (m.carried + c.kg)) * 1.2
        this.push(c, { x: m.vx * k, y: 0, z: m.vz * k })
      }
      if (!l) continue
      l.t += dt
      l.again -= dt
      c.car.tick(dt, STILL)
      const v = c.car.velocity
      l.still = Math.hypot(v.x, v.y, v.z) < 0.15 ? l.still + dt : 0
      if ((l.t > 1 && l.still > 0.6) || !near || p.groundUnder(at.x, at.z) === null) { c.car.park(true); this.loose.delete(c.car) }
    }
  }

  private rouse(c: StoodCar): boolean {
    if (this.loose.has(c.car)) return true
    if (this.physics()?.groundUnder(c.box.at.x, c.box.at.z) == null) return false
    c.car.park(false)
    this.loose.set(c.car, { t: 0, still: 0, again: 0 })
    return true
  }
  private push(c: StoodCar, v: Vec3): void {
    if (!this.rouse(c)) return
    c.car.shove(v.x, v.y, v.z)
    if (Math.hypot(v.x, v.y, v.z) > TOPPLES) c.car.spin(Math.min(4, Math.hypot(v.x, v.y, v.z) * 0.35))
    this.loose.get(c.car)!.again = 0.4
  }
  private crumple(c: StoodCar, from: Vec3, damage: number): void {
    if (!c.body || damage < 0.1) return
    const at = c.box.at, d = { x: at.x - from.x, y: at.y + 0.7 - from.y, z: at.z - from.z }, n = Math.hypot(d.x, d.y, d.z) || 1
    dentObject(c.body, { a: null, b: null, x: at.x - d.x / n, y: at.y + 0.7 - (d.y / n) * 0.3, z: at.z - d.z / n, nx: -d.x / n, ny: -d.y / n, nz: -d.z / n, impulse: 800 + Math.min(1, damage) * 19_000, peak: 0 } as unknown as Impact, false)
  }

  /** after the physics' own blast, which throws whoever is loose already. How many it reached */
  blast(at: Vec3, radius: number, impulse: number, lift = 0.55, damage = 0.6): number {
    let n = 0
    for (const c of this.cars()) {
      const b = blown(at, c.box, radius, impulse, lift)
      if (!b || b.f < 1) continue
      this.crumple(c, at, (damage * b.f) / impulse)
      if (!this.loose.has(c.car)) { this.push(c, b.v); n++ }
    }
    return n
  }
  /** is one of them here? */
  at(p: Vec3): boolean { return this.cars().some((x) => gapTo(p, x.box) < 0.45) }
  /** a round landed there: it dents, and a burst shoves */
  shoot(at: Vec3, dir: Vec3, impulse: number, damage = 0.2): boolean {
    const c = this.cars().find((x) => gapTo(at, x.box) < 0.45)
    if (!c) return false
    const now = performance.now() / 1000, h = this.heat.get(c.car) ?? { v: 0, at: now }
    h.v = h.v * Math.exp(-(now - h.at) * 2) + impulse
    h.at = now
    this.heat.set(c.car, h)
    this.crumple(c, { x: at.x - dir.x * 2, y: at.y - dir.y * 2, z: at.z - dir.z * 2 }, Math.max(damage, 0.12))
    const f = h.v >= TRAFFIC_KNOCK_MS ? impulse : impulse * 0.2
    if (this.rouse(c)) c.car.shove(dir.x * f, dir.y * f + f * 0.2, dir.z * f)
    return true
  }

  private dents(im: Impact): void {
    for (const c of this.cars()) {
      const h = c.car.colliderHandle
      if (c.body && (im.a.handle === h || im.b.handle === h)) dentObject(c.body, im, im.b.handle === h)
    }
  }
}
