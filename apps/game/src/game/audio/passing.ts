// The cars that go by: the nearest few of the traffic, each with a voice of its own for as long as it stays one of them.
// Hundreds may be on the road; `HEARD` are heard, and the rest are the hum of the town and of the highway.

import { Drivetrain, type DrivetrainSpec } from '@apex/enginesim'
import type { LoopHandle, Sfx } from './sfx'
import { ENGINE_LOOPS } from './slots'
import { smooth } from './surroundings'

/** one of the traffic, as the traffic keeps it: read, never kept past `wrecked` or `hidden` */
export interface Passer {
  readonly e: number
  readonly mesh: { readonly position: { x: number; y: number; z: number } }
  readonly massKg: number
  readonly hidden: boolean
  readonly wrecked: boolean
}
export interface PassingCars {
  /** the nearest driven cars within `reach` of a place, nearest first, into `out`; how many */
  nearestDriven(x: number, z: number, reach: number, out: Passer[]): number
  speedOf(e: number): number
}

export const HEARD = 6
const REACH = 110

/** what turns under its bonnet. By weight: the map's traffic says no more of a car than that */
export type EngineKind = keyof typeof ENGINE_LOOPS
export const engineKind = (kg: number): EngineKind => (kg < 400 ? 'bike' : kg > 5000 ? 'truck' : 'car')
/** gearboxes of people who drive to work: they change up long before the redline */
const BOXES: Record<EngineKind, DrivetrainSpec> = {
  car: { gearRatios: [3.6, 2.1, 1.4, 1.03, 0.8], finalDrive: 4, tyreRadius: 0.32, idleRpm: 800, redlineRpm: 6000, shiftUpRpm: 2900, shiftDownRpm: 1300, shiftSeconds: 0.4 },
  truck: { gearRatios: [7.2, 4.2, 2.6, 1.7, 1, 0.78], finalDrive: 4.3, tyreRadius: 0.5, idleRpm: 700, redlineRpm: 2500, shiftUpRpm: 2050, shiftDownRpm: 950, shiftSeconds: 0.7 },
  bike: { gearRatios: [2.8, 2, 1.55, 1.25, 1.05, 0.9], finalDrive: 6.4, tyreRadius: 0.31, idleRpm: 1500, redlineRpm: 11000, shiftUpRpm: 7000, shiftDownRpm: 3000, shiftSeconds: 0.2 },
}
/**
 * How loud each of an engine's recordings is at a speed: the two about it, by where it lies between them in pitch. They are
 * of one engine and add up as they are, so the shares make 1.
 */
export function engineShares(rows: readonly { rpm: number }[], rpm: number, out: number[]): number[] {
  for (let i = 0; i < rows.length; i++) out[i] = 0
  const last = rows.length - 1
  if (rpm <= rows[0].rpm) out[0] = 1
  else if (rpm >= rows[last].rpm) out[last] = 1
  else for (let i = 0; i < last; i++) if (rpm < rows[i + 1].rpm) { const t = Math.log(rpm / rows[i].rpm) / Math.log(rows[i + 1].rpm / rows[i].rpm); out[i] = 1 - t; out[i + 1] = t; break }
  return out
}

interface Voice {
  car: Passer | null
  dry: LoopHandle
  wet: LoopHandle
  level: number
  was: number
  kind: EngineKind | null
  engine: LoopHandle[] | null
  box: Drivetrain
  /** its engine, 0…1, and how hard it pulls */
  hum: number
  pull: number
}

export class PassingSounds {
  private readonly sfx: Sfx
  private readonly found: Passer[] = []
  private readonly held: Voice[] = []
  private readonly shares: number[] = []
  private due = 0
  private honk = 6
  constructor(sfx: Sfx) { this.sfx = sfx }

  get cars(): number { let n = 0; for (const h of this.held) if (h.car) n++; return n }

  /** `me`: the car the player drives, for whoever finds it in the way */
  tick(dt: number, cars: PassingCars | null, ear: { x: number; z: number }, wet: number, me: { x: number; z: number; speed: number } | null): void {
    if (!cars) { for (const h of this.held) { h.car = null; h.dry.set(0); h.wet.set(0); if (h.engine) for (const l of h.engine) l.set(0) } return }
    if ((this.due -= dt) <= 0) {
      this.due = 0.25
      const n = Math.min(HEARD, cars.nearestDriven(ear.x, ear.z, REACH, this.found))
      while (this.held.length < n) this.held.push({ car: null, dry: this.sfx.loop('road.asphalt.loop', [], { ref: 7, linger: 6, ease: 0.12 }), wet: this.sfx.loop('road.wet.loop', [], { ref: 7, linger: 6, ease: 0.12 }), level: 0, was: 0, kind: null, engine: null, box: new Drivetrain({ ...BOXES.car }), hum: 0, pull: 0 })
      // who is still among them keeps his voice; the others give theirs up
      for (const h of this.held) if (h.car && !this.found.includes(h.car)) h.car = null
      for (let i = 0; i < n; i++) {
        const c = this.found[i]
        if (this.held.some((h) => h.car === c)) continue
        // one that has faded: a voice does not jump from one car to another while it is heard
        const free = this.held.find((h) => !h.car && h.level < 0.02 && h.hum < 0.02)
        if (free) { free.car = c; free.level = 0; free.was = cars.speedOf(c.e); this.engineOf(free, engineKind(c.massKg)) }
      }
    }
    for (const h of this.held) {
      const c = h.car, v = c && !c.hidden && !c.wrecked ? cars.speedOf(c.e) : 0
      const want = smooth(v, 1.5, 26) * (c ? Math.min(1, 0.6 + c.massKg / 9000) : 0)
      h.level += (want - h.level) * Math.min(1, dt * 7)
      const at = c?.mesh.position, w = smooth(wet, 0.15, 0.7), rate = 0.72 + 0.5 * Math.min(1.3, v / 32)
      h.dry.set(h.level * (1 - 0.85 * w), at, rate); h.wet.set(h.level * w, at, rate)
      if (h.engine) this.turnOver(h, c && !c.hidden && !c.wrecked ? 1 : 0, v, dt)
      if (!c || dt <= 0) continue
      // brakes hard for whoever drives there: one of them leans on the horn
      const slowed = (h.was - v) / dt
      h.was = v
      if (me && slowed > 6 && v > 2 && this.honk <= 0 && Math.hypot(at!.x - me.x, at!.z - me.z) < 16) {
        this.honk = 5
        this.sfx.play(c.massKg > 6000 ? 'horn.truck' : 'horn.car', { at: { x: at!.x, y: at!.y, z: at!.z }, ref: 14, rate: 0.92 + ((c.e * 7) % 10) * 0.018, vary: 0 })
      }
    }
    this.honk -= dt
  }
  private engineOf(h: Voice, kind: EngineKind): void {
    if (h.kind !== kind) {
      if (h.engine) for (const l of h.engine) l.stop()
      h.kind = kind
      h.engine = ENGINE_LOOPS[kind].map((r) => this.sfx.loop(r.slot, [], { ref: 5, linger: 6, ease: 0.1 }))
      h.box = new Drivetrain({ ...BOXES[kind] })
    }
    h.box.reset()
  }

  private turnOver(h: Voice, on: number, v: number, dt: number): void {
    const rows = ENGINE_LOOPS[h.kind!]
    if (dt > 0) {
      const gains = (v - h.was) / dt
      h.pull += ((gains > 0.3 ? Math.min(1, 0.4 + gains * 0.3) : v > 3 ? 0.25 : 0) - h.pull) * Math.min(1, dt * 3)
      h.box.update(v, h.pull, dt)
      h.hum += (on * (0.45 + 0.55 * h.pull) - h.hum) * Math.min(1, dt * 5)
    }
    // no two are quite alike, and two alike side by side would be heard as one with a hollow in it
    const rpm = h.box.rpm * (h.car ? 0.94 + ((h.car.e * 5) % 13) * 0.01 : 1), share = engineShares(rows, rpm, this.shares)
    for (let i = 0; i < rows.length; i++) h.engine![i].set(h.hum * share[i], h.car?.mesh.position, rpm / rows[i].rpm)
  }
}
