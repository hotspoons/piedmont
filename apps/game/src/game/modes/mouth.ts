// What an animal does with its mouth: it bites what is in front of it, and where there is nothing it grazes.
// And what it leaves behind.
//
// Pure: no THREE and no physics. main.ts finds what is within reach and does what a bite does to it; the figure
// (animals.ts) puts the head where `Mouthing` says, by one rule for everything with four legs.
import { STILL_MOUTH, type Mouthing } from './motion'
import type { ModeRow } from './registry'

/** how far the muzzle goes: `y` m above the feet, `yaw` rad to the right */
export interface Aim { y: number; yaw: number }

/** s from the press to the teeth, and until the head is back */
export const SNAP_S = 0.16
const BITE_S = 0.42
/** s a head takes to the grass, and up again */
const DOWN_S = 0.55, UP_S = 0.35
/** s between two mouthfuls */
const CROP_S = 1.15
/** m past the muzzle that a bite reaches, and how far to a side, rad */
const PAST = 0.8
export const WIDE = 1.05
/** m up or down to what is bitten */
export const TALL = 1.5

/** m from an animal's middle to its muzzle, standing: by how far its legs are apart, or by its girth */
export const muzzleOf = (row: ModeRow): number => { const m = row.motion; return ((m?.model === 'legs' && m.base) || row.body.radius * 2) * 1.1 }
/** m from its middle that it can bite at */
export const biteReach = (row: ModeRow): number => muzzleOf(row) + PAST
/** what a bite takes off somebody's 100, and the m/s it shoves them with: a horse 18 and 2.5, a hawk 5 and 0.4 */
export const biteHarm = (kg: number): number => Math.round(4 + Math.sqrt(kg) * 0.6)
export const biteForce = (kg: number): number => Math.min(2.5, 0.4 + kg / 250)

export class Mouth {
  act: 'none' | 'bite' | 'graze' = 'none'
  private t = 0
  private aim: Aim = { y: 0, yaw: 0 }
  private k = 0
  private snapped = false

  /** the bite button. `at`: what there is to bite, or null. Whether anything came of it */
  press(at: Aim | null, canGraze: boolean): boolean {
    if (this.act === 'bite' && this.t < BITE_S) return false
    if (at) { this.act = 'bite'; this.aim = at; this.t = 0; this.snapped = false; return true }
    if (!canGraze || this.act === 'graze') return false
    this.act = 'graze'
    this.t = 0
    return true
  }
  stop(): void { this.act = 'none' }

  /** once a frame. `off`: it is going somewhere, or is off its feet. `snap` is the moment of the teeth, `crop` a mouthful of grass */
  step(dt: number, off: boolean): 'snap' | 'crop' | null {
    this.t += dt
    let say: 'snap' | 'crop' | null = null
    if (this.act === 'bite') {
      if (!this.snapped && this.t >= SNAP_S) { this.snapped = true; say = 'snap' }
      if (this.t >= BITE_S) this.act = 'none'
      this.k = this.t < SNAP_S ? Math.max(this.k, this.t / SNAP_S) : Math.max(0, 1 - (this.t - SNAP_S) / (BITE_S - SNAP_S))
      return say
    }
    if (this.act === 'graze') {
      if (off) this.act = 'none'
      else {
        this.aim = { y: 0, yaw: 0 }
        const was = Math.floor((this.t - DOWN_S) / CROP_S)
        this.k = Math.min(1, this.k + dt / DOWN_S)
        if (this.k === 1 && Math.floor((this.t - DOWN_S - dt) / CROP_S) < was) say = 'crop'
        return say
      }
    }
    this.k = Math.max(0, this.k - dt / UP_S)
    return null
  }

  /** where the head is to be now */
  pose(): Mouthing {
    if (this.k <= 0) return STILL_MOUTH
    const k = this.k * this.k * (3 - 2 * this.k), graze = this.act === 'graze'
    return { k, y: this.aim.y, yaw: this.aim.yaw + (graze ? Math.sin(this.t * 0.7) * 0.25 : 0), chew: graze ? Math.sin((this.t / CROP_S) * Math.PI * 2) : 0 }
  }
}

/* ---- and behind ------------------------------------------------------------------------------- */

export interface Heap { x: number; y: number; z: number; /** where it comes to lie */ floor: number; vy: number; /** m across, half */ r: number; yaw: number; white: boolean; age: number }
/** how many lie about at once, how long, and how long the last of one takes, s */
export const HEAPS = 60, LIES_S = 240, GOES_S = 6
/** s between one and the next */
export const AGAIN_S = 0.8
/** half its width by the animal's weight: a horse 18 cm, a deer 10, a fox 4, a hawk 2 */
export const heapSize = (kg: number): number => 0.022 * Math.cbrt(kg)

export class Heaps {
  readonly list: Heap[] = []
  private wait = 0
  /** false: too soon after the last */
  drop(h: Omit<Heap, 'age' | 'vy'>): boolean {
    if (this.wait > 0) return false
    this.wait = AGAIN_S
    this.list.push({ ...h, vy: 0, age: 0 })
    if (this.list.length > HEAPS) this.list.shift()
    return true
  }
  /** once a frame; `fell` hears of each that comes down */
  step(dt: number, fell: (h: Heap) => void = () => {}): void {
    this.wait -= dt
    for (const h of this.list) {
      h.age += dt
      if (h.y <= h.floor) continue
      h.vy -= 9.81 * dt
      h.y += h.vy * dt
      if (h.y <= h.floor) { h.y = h.floor; fell(h) }
    }
    while (this.list.length && this.list[0].age > LIES_S) this.list.shift()
  }
  clear(): void { this.list.length = 0; this.wait = 0 }
}
/** how much of it is left, 0…1 */
export const heapLeft = (h: Heap): number => Math.min(1, Math.max(0, (LIES_S - h.age) / GOES_S))
