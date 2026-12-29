// A parked car that gets hit is a car.
//
// Rich, 2026-12-25: "parked cars don't have physics like driving cars, you can't shoot them with a
// missile or ram into them and make them go flying". There are thousands of them at the kerbs and in
// the lots, so they stay what they are, a slot in an instanced batch and a box nothing can move, until
// somebody is about to touch one:
//
//   ARMED  whatever is moving will reach it within the next tenth of a second: its box is swapped for a
//          body of a car's weight, at rest, so the hit is between two cars and not with a wall. It is
//          still drawn where it was parked. Missed, it is a parked car again a second later.
//   LOOSE  it has been moved, shot or caught in a blast: it leaves its batch and is drawn as the traffic's
//          cars are, dents and all, wherever the solver takes it.
//
// It needs no driver and no road, so it works in a world without traffic.
import * as THREE from 'three'
import type { Impact } from '@apex/engine/physics/world'
import * as T from '../../tuning'
import { parkedAt, parkedWithin, returnParked, setBeside, stand, takeParked, type ParkedCar, type ParkedSpot } from '../../world/parkedcars'
import { dentObject, releaseObject } from '../vehicle/dents'
import type { TrafficBody, WorldPhysics } from '../world/physics'
import { classifyImpact, fromBody } from './contact'
import { driveStreetCar, streetCarOf } from './streetcar'
import type { TrafficCrashEvent, TrafficHitEvent } from './trafficlayer'

type V3 = { x: number; y: number; z: number }
/** something heavy on the move, in the world frame; `r` is half its width */
export interface Mover { x: number; y: number; z: number; vx: number; vz: number; r: number; /** from its middle to its nose, m */ long?: number; /** kg, where it is not the solver that moves it: what it runs into has to be told */ carried?: number }

const MASS = 1500
/** seconds ahead a mover is looked for, and how long one that was missed stays armed */
const AHEAD_S = 0.12
const DISARM_S = 1
/** how far a body has moved when its car is no longer parked, m */
const MOVED_M = 0.06
/** and how far it may be shoved and still be in nobody's lane, m */
const SHOVED_M = 0.8
const ALARM_S = 14
/** past this the ground under a body may not be there: it is held still until somebody comes back */
const HOLD_M = 150
const DENTS = 4
const UP = new THREE.Vector3()

interface Loose {
  id: number
  car: ParkedCar
  body: TrafficBody
  /** null while only armed */
  mesh: THREE.Object3D | null
  armedT: number
  alarmT: number
  held: boolean
  heat: number
  heatAt: number
}

/** Where a segment first meets an upright box, 0…1 along it, or null. `grow` is added all round, and to the height. */
export function meets(car: Pick<ParkedCar, 'spot' | 'spec'>, ax: number, ay: number, az: number, bx: number, by: number, bz: number, grow: number): number | null {
  const { spot, spec } = car, c = Math.cos(spot.yaw), s = Math.sin(spot.yaw)
  // three turns +x towards -z
  const along = (x: number, z: number) => (x - spot.x) * c - (z - spot.z) * s, across = (x: number, z: number) => (x - spot.x) * s + (z - spot.z) * c
  let t0 = 0, t1 = 1
  for (const [p, q, lo, hi] of [
    [along(ax, az), along(bx, bz), -spec.halfL - grow, spec.halfL + grow], [across(ax, az), across(bx, bz), -spec.halfW - grow, spec.halfW + grow],
    [ay - spot.y, by - spot.y, -grow - 0.4, spec.roofY + grow],
  ]) {
    const d = q - p
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return null; continue }
    const u = (lo - p) / d, v = (hi - p) / d
    t0 = Math.max(t0, Math.min(u, v))
    t1 = Math.min(t1, Math.max(u, v))
    if (t0 > t1) return null
  }
  return t0
}

export class LooseCars {
  readonly group = new THREE.Group()
  private list: Loose[] = []
  private byCollider = new Map<number, Loose>()
  private off: () => void
  private ids = 0
  private hitFns = new Set<(ev: TrafficHitEvent) => void>()
  private crashFns = new Set<(ev: TrafficCrashEvent) => void>()
  private dented = new Set<Loose>()
  /** places whose wreck has been towed: empty until the player has gone */
  private towed = new Set<ParkedSpot>()
  /** places whose car somebody has driven away: empty for good */
  private claimed = new Set<ParkedSpot>()
  private q = new THREE.Quaternion()
  private m = new THREE.Matrix4()
  private e = new THREE.Euler()
  /** ever, for a probe */
  readonly stats = { armed: 0, missed: 0, loose: 0, returned: 0 }

  private physics: WorldPhysics
  constructor(physics: WorldPhysics) {
    this.physics = physics
    this.group.name = 'loose-cars'
    this.off = physics.onImpact((im) => this.onImpact(im))
  }

  /** the ones that have left their places */
  get count(): number { return this.list.reduce((n, l) => n + (l.mesh ? 1 : 0), 0) }
  /** where they are, for the drivers who have to stop for them; one that was only shoved is still parked */
  each(fn: (x: number, z: number) => void): void { for (const l of this.list) if (l.mesh && !l.car.beside) fn(l.mesh.position.x, l.mesh.position.z) }
  onHit(fn: (ev: TrafficHitEvent) => void): void { this.hitFns.add(fn) }
  onCrash(fn: (ev: TrafficCrashEvent) => void): void { this.crashFns.add(fn) }

  /** Before the physics steps, once a frame. */
  tick(dt: number, eye: V3, movers: readonly Mover[], night: number): void {
    const ahead = Math.max(AHEAD_S, dt * 2.5)
    for (const m of movers) this.reach(m, ahead)
    const time = performance.now() / 1000
    for (const l of [...this.list]) {
      const p = l.body.pose()
      if (!l.mesh) {
        const s = l.car.spot
        if (Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z) > MOVED_M) this.loosen(l)
        else if ((l.armedT += dt) > DISARM_S) { this.disarm(l); continue }
        else continue
      }
      const o = l.mesh!, d2 = (eye.x - p.x) ** 2 + (eye.z - p.z) ** 2
      const hold = d2 > HOLD_M * HOLD_M || this.physics.groundUnder(p.x, p.z) === null
      if (hold !== l.held) {
        l.held = hold
        if (hold) { l.body.rest(); l.body.enable(false) } else { l.body.enable(true); l.body.wake(MASS, true) }
      }
      if (d2 > 90 * 90 && this.dented.has(l) && d2 > T.TRAFFIC_DENTS_KEEP_M ** 2) { releaseObject(o); this.dented.delete(l) }
      o.position.set(p.x, p.y, p.z)
      o.quaternion.set(p.qx, p.qy, p.qz, p.qw)
      o.visible = d2 < 700 * 700
      setBeside(l.car, Math.hypot(p.x - l.car.spot.x, p.z - l.car.spot.z) < SHOVED_M)
      l.alarmT -= dt
      driveStreetCar(o, { dist2: d2, speed: 0, dt: 0, braking: false, signal: 0, hazards: l.alarmT > 0, night, time, loose: true })
      if (!hold) {
        const v = l.body.state()
        if (Math.hypot(v.vx, v.vz) > 0.5) this.reach({ x: p.x, y: p.y + 0.6, z: p.z, vx: v.vx, vz: v.vz, r: 1.6 }, ahead)
      }
    }
    // NOBODY IS PARKED AGAIN WHILE YOU ARE ABOUT. The cap used to put the furthest one back in its bay, so a
    // blast in a full lot refilled it on the spot (Rich, 2026-12-26). Past the cap a wreck is towed and its
    // place stays empty; the place fills once the player has gone.
    const away = (p: V3) => Math.hypot(p.x - eye.x, p.z - eye.z) > T.PARKED_RETURN_M
    for (const l of [...this.list]) if (l.mesh && away(l.car.spot) && away(l.mesh.position)) this.putBack(l)
    for (const spot of [...this.towed]) if (away(spot)) { this.towed.delete(spot); this.refill(spot) }
    for (let n = this.count - Math.max(1, Math.round(T.PARKED_LOOSE_MAX)); n > 0; n--) {
      let far: Loose | null = null, best = -1
      for (const l of this.list) if (l.mesh) { const d = Math.hypot(l.mesh.position.x - eye.x, l.mesh.position.z - eye.z); if (d > best) { best = d; far = l } }
      if (far) { this.tow(far); this.towed.add(far.car.spot) }
    }
  }

  /** arm whoever this will run into */
  private reach(m: Mover, ahead: number): void {
    const v = Math.hypot(m.vx, m.vz)
    if (v < 0.3) return
    // from its middle to its nose, and as far as it goes meanwhile
    const go = 2.4 / v + ahead, bx = m.x + m.vx * go, bz = m.z + m.vz * go
    const hit: ParkedCar[] = []
    parkedWithin(m.x, m.z, v * go + 5, (c) => { if (meets(c, m.x, m.y, m.z, bx, m.y, bz, m.r + 0.25) !== null) hit.push(c) })
    for (const c of hit) { const l = this.arm(c); if (l) l.armedT = 0 }
  }

  /** the nearest parked, knocked or shoved car to somebody standing at `at`, no further than `reach` from its side */
  near(at: V3, reach: number): { car: ParkedCar; d: number } | null {
    let best: { car: ParkedCar; d: number } | null = null
    const see = (car: ParkedCar, x: number, y: number, z: number, yaw: number) => {
      const s = car.spec, d = fromBody({ x: at.x, y: at.y + 0.5, z: at.z }, { x, y, z, yaw, halfL: s.halfL, halfW: s.halfW, height: s.roofY })
      if (d <= reach && (!best || d < best.d)) best = { car, d }
    }
    for (const l of this.list) if (l.mesh && UP.set(0, 1, 0).applyQuaternion(l.mesh.quaternion).y > 0.6) see(l.car, l.mesh.position.x, l.mesh.position.y, l.mesh.position.z, this.e.setFromQuaternion(l.mesh.quaternion, 'YZX').y)
    parkedWithin(at.x, at.z, reach + 3.5, (c) => see(c, c.spot.x, c.spot.y, c.spot.z, c.spot.yaw))
    return best
  }

  /**
   * SOMEBODY DRIVES IT AWAY. It is out of the parked cars for good: no box, no body, no picture, and
   * nobody is parked in its place again as long as this world stands. The model comes back with its
   * dents, and where it stood.
   */
  claim(car: ParkedCar): { object: THREE.Object3D; at: V3; yaw: number } {
    const l = this.list.find((x) => x.car === car)
    let object = l?.mesh ?? null
    const p: V3 = object ? object.position : car.spot, yaw = object ? this.e.setFromQuaternion(object.quaternion, 'YZX').y : car.spot.yaw
    const at = { x: p.x, y: p.y, z: p.z }
    if (l) { this.drop(l); this.dented.delete(l) } else this.physics.setPropSolid(car.mesh, car.slot, false)
    if (object) object.removeFromParent()
    else {
      takeParked(car)
      object = streetCarOf(car.kind, car.paint, car.spec).object.clone(true)
    }
    object.position.set(0, 0, 0)
    object.quaternion.identity()
    setBeside(car, false)
    this.claimed.add(car.spot)
    return { object, at, yaw }
  }

  /** a body in the place of the box; null where there is no ground to stand it on */
  private arm(car: ParkedCar): Loose | null {
    const had = this.list.find((l) => l.car === car)
    if (had) return had
    const { spot, spec } = car
    if (this.physics.groundUnder(spot.x, spot.z) === null) return null
    this.physics.setPropSolid(car.mesh, car.slot, false)
    const body = this.physics.spawnKinematic({ x: spec.halfL, y: spec.roofY / 2, z: spec.halfW })
    stand(spot, this.m)
    body.put(spot.x, spot.y, spot.z, this.q.setFromRotationMatrix(this.m))
    body.wake(MASS, true)
    const l: Loose = { id: ++this.ids, car, body, mesh: null, armedT: 0, alarmT: 0, held: false, heat: 0, heatAt: 0 }
    this.list.push(l)
    this.byCollider.set(body.colliderHandle, l)
    this.stats.armed++
    return l
  }

  private loosen(l: Loose): THREE.Object3D {
    l.alarmT = ALARM_S
    if (l.mesh) return l.mesh
    takeParked(l.car)
    const o = streetCarOf(l.car.kind, l.car.paint, l.car.spec).object.clone(true), p = l.body.pose()
    o.name = 'loose-car'
    o.position.set(p.x, p.y, p.z)
    o.quaternion.set(p.qx, p.qy, p.qz, p.qw)
    this.group.add(o)
    this.stats.loose++
    return (l.mesh = o)
  }

  private drop(l: Loose): void {
    this.list.splice(this.list.indexOf(l), 1)
    this.byCollider.delete(l.body.colliderHandle)
    l.body.free()
  }
  private disarm(l: Loose): void {
    this.drop(l)
    this.physics.setPropSolid(l.car.mesh, l.car.slot, true)
    this.stats.missed++
  }
  private tow(l: Loose): void {
    this.drop(l)
    this.dented.delete(l)
    if (l.mesh) { releaseObject(l.mesh); l.mesh.removeFromParent() }
  }
  private refill(spot: ParkedSpot): void {
    const car = returnParked(spot)
    if (car) this.physics.setPropSolid(car.mesh, car.slot, true)
    this.stats.returned++
  }
  private putBack(l: Loose): void { this.tow(l); this.refill(l.car.spot) }

  private dent(l: Loose, im: Impact, other: boolean): void {
    if (dentObject(this.loosen(l), im, other)) this.dented.add(l)
  }

  private onImpact(im: Impact): void {
    for (const [mine, theirs, side] of [[im.a, im.b, -1], [im.b, im.a, 1]] as const) {
      let l = this.byCollider.get(mine.handle)
      if (!l) {
        // reached by something nobody saw coming: the box took the hit, and the car takes what it would have
        const prop = this.physics.propOf(mine.handle), car = prop && parkedAt(prop.mesh, prop.instance)
        if (!car || im.impulse / MASS < T.TRAFFIC_SHUNT_MS || !(l = this.arm(car) ?? undefined)) continue
        const v = Math.min(30, im.impulse / MASS) * side
        l.body.kick(im.nx * v, Math.abs(v) * 0.15, im.nz * v, Math.min(3, Math.abs(v) * 0.2))
      }
      // its own weight on the road is no hit
      const other = this.byCollider.get(theirs.handle)
      if (!l.mesh && im.impulse / MASS < 0.4) continue
      const { cls } = classifyImpact(im.impulse, MASS, { shuntMs: T.TRAFFIC_SHUNT_MS, wreckMs: T.TRAFFIC_WRECK_MS, holdS: 0 })
      if (cls === 'nudge' && !l.mesh) continue
      this.dent(l, im, side > 0)
      if (cls === 'wreck') l.body.tumble()
      if (other && side > 0) continue
      const ev: TrafficCrashEvent = { e: -l.id, at: { x: im.x, y: im.y, z: im.z }, peak: im.peak, impulse: im.impulse }
      for (const fn of this.crashFns) fn(ev)
    }
  }

  /** The nearest of them a segment meets, 0…1 along it: for a shot that goes further than there are bodies. */
  along(a: V3, b: V3, grow: number): number | null {
    let best: number | null = null
    const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2
    parkedWithin(x, z, Math.hypot(b.x - a.x, b.z - a.z) / 2 + 4, (c) => { const t = meets(c, a.x, a.y, a.z, b.x, b.y, b.z, grow); if (t !== null && (best === null || t < best)) best = t })
    return best
  }

  /** is there one here, parked or knocked loose? */
  has(at: V3): boolean {
    let any = this.list.some((l) => !!l.mesh && Math.hypot(l.mesh.position.x - at.x, l.mesh.position.y + 0.7 - at.y, l.mesh.position.z - at.z) < 2.6)
    if (!any) parkedWithin(at.x, at.z, 4, (c) => { any ||= meets(c, at.x, at.y, at.z, at.x, at.y, at.z, 0.3) !== null })
    return any
  }
  /** the car a shot landed on */
  private struck(at: V3): Loose | null {
    let best: Loose | null = null, bd = 2.6
    for (const l of this.list) if (l.mesh) { const p = l.mesh.position, d = Math.hypot(p.x - at.x, p.y + 0.7 - at.y, p.z - at.z); if (d < bd) { bd = d; best = l } }
    if (best) return best
    const on: ParkedCar[] = []
    parkedWithin(at.x, at.z, 4, (c) => { if (meets(c, at.x, at.y, at.z, at.x, at.y, at.z, 0.3) !== null) on.push(c) })
    return on.length ? this.arm(on[0]) : null
  }

  /** A round landed here going that way (`TrafficLayer.shoot`): it dents, it rocks the car, and a burst shoves it. */
  shoot(at: V3, dir: V3, impulse: number, lift = 0.35, damage?: number): boolean {
    const l = this.struck(at)
    if (!l) return false
    const now = performance.now() / 1000
    l.heat = l.heat * Math.exp(-(now - l.heatAt) / Math.max(0.05, T.TRAFFIC_HEAT_S)) + impulse
    l.heatAt = now
    // a round is not a rammed bumper: what one gives is a fifth of a knock, until a burst has added up to one
    const k = l.heat >= T.TRAFFIC_KNOCK_MS ? impulse : impulse * 0.2
    this.throw(l, dir, k, lift, damage ?? Math.min(1, l.heat / Math.max(1, T.TRAFFIC_DAMAGE_MS)), 'gun', 0.5, l.heat)
    return true
  }

  /** A blast, as `TrafficLayer.blast` has it: thrown away from the centre, less with distance. */
  blast(at: V3, radius: number, impulse: number, lift = 0.55, opts: { damage?: number; weapon?: string } = {}): number {
    const hits: { l: Loose; k: number; dir: V3 }[] = []
    const see = (l: Loose | null, x: number, y: number, z: number, yaw: number) => {
      const dx = x - at.x, dy = y + 0.7 - at.y, dz = z - at.z, d = Math.hypot(dx, dy, dz), s = l?.car.spec
      const k = s ? 1 - fromBody(at, { x, y, z, yaw, halfL: s.halfL, halfW: s.halfW, height: s.roofY }) / radius : 0
      if (l && k > 0) hits.push({ l, k, dir: d < 1e-3 ? { x: 0, y: 1, z: 0 } : { x: dx / d, y: dy / d, z: dz / d } })
    }
    for (const l of this.list) if (l.mesh) see(l, l.mesh.position.x, l.mesh.position.y, l.mesh.position.z, this.e.setFromQuaternion(l.mesh.quaternion, 'YZX').y)
    const near: ParkedCar[] = []
    parkedWithin(at.x, at.z, radius + 3, (c) => near.push(c))
    // the rim of a blast rocks nobody out of a bay
    for (const c of near) if (impulse * (1 - fromBody(at, { ...c.spot, halfL: c.spec.halfL, halfW: c.spec.halfW, height: c.spec.roofY }) / radius) >= 2) see(this.arm(c), c.spot.x, c.spot.y, c.spot.z, c.spot.yaw)
    hits.sort((a, b) => b.k - a.k)
    hits.forEach(({ l, k, dir }, i) => {
      const f = impulse * k
      // the physics' own blast comes next, and does not find the weight of a body made this moment: its share is given here
      this.throw(l, dir, l.mesh ? f : f * 1.7, lift, i < DENTS ? (opts.damage === undefined ? Math.min(1, f / Math.max(1, T.TRAFFIC_DAMAGE_MS)) : opts.damage * k) : 0, opts.weapon ?? 'blast', 0.35, f)
    })
    return hits.length
  }

  private throw(l: Loose, dir: V3, v: number, lift: number, damage: number, weapon: string, spin: number, force: number): void {
    const o = this.loosen(l), p = o.position, d = Math.hypot(dir.x, dir.y, dir.z) || 1
    if (damage > 0.1) {
      this.dent(l, {
        a: null, b: null, x: p.x - dir.x / d, y: p.y + 0.7 - (dir.y / d) * 0.3, z: p.z - dir.z / d,
        nx: -dir.x / d, ny: -dir.y / d, nz: -dir.z / d, impulse: 800 + Math.min(1, damage) * 19_000, peak: 0,
      } as unknown as Impact, false)
    }
    if (l.held) { l.held = false; l.body.enable(true); l.body.wake(MASS, true) }
    if (v > 4) l.body.tumble()
    const up = dir.y + lift, n = Math.hypot(dir.x, up, dir.z) || 1
    l.body.kick((dir.x / n) * v, (up / n) * v, (dir.z / n) * v, Math.min(4, v * spin))
    const ev: TrafficHitEvent = { e: -l.id, effect: l.body.state().vy >= T.TRAFFIC_LAUNCH_MS ? 'launched' : 'loose', force, weapon, at: { x: p.x, y: p.y, z: p.z } }
    for (const fn of this.hitFns) fn(ev)
  }

  /** Everybody back where they were parked. */
  dispose(): void {
    this.off()
    for (const l of [...this.list]) if (l.mesh) this.putBack(l); else this.disarm(l)
    for (const spot of [...this.towed, ...this.claimed]) this.refill(spot)
    this.towed.clear()
    this.claimed.clear()
    this.group.removeFromParent()
  }
}
