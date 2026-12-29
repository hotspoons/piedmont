// What the tyres are doing, as sound: which loops, how loud and how fast, out of what the physics says.
//
// A tyre lets go in three ways and each has its own voice. SIDEWAYS it squeals, and howls when the slide is long
// and fast; LOCKED it skids; SPINNING it burns. On a road that is wet all three turn to hiss, on gravel, grass and
// dirt to what is thrown and torn, and under a truck they are lower. So the mix goes by the kind of slip, how much
// of it there is, the surface, the wet, the load and the speed, and no one of them alone.
//
// Pure: `mixTyres` writes gains into an array the caller keeps, a slot of `TYRE_LOOPS` each. No allocation.

import type { SoundSlot } from './soundbank'

/** what is under a wheel */
export type GroundKind = 'asphalt' | 'gravel' | 'grass' | 'dirt'

export const TYRE_LOOPS = [
  'tire.squeal.loop', 'tire.howl.loop', 'tire.lock.loop', 'tire.spin.loop', 'tire.truck.loop',
  'tire.wet.loop', 'tire.gravel.loop', 'tire.grass.loop', 'tire.dirt.loop',
] as const satisfies readonly SoundSlot[]
const SQUEAL = 0, HOWL = 1, LOCK = 2, SPIN = 3, TRUCK = 4, WET = 5, GRAVEL = 6, GRASS = 7, DIRT = 8

export interface TyreFacts {
  /** m/s along the nose, and across it */
  speed: number
  slide: number
  /** 0…1: how far past what the tyres hold the corner asks */
  slip: number
  /** 0…1: the share of the engine's push the tyres refused */
  spin: number
  /** 0…1: how far the wheels are stopped while the car is not */
  lock: number
  /** wheels on something, 0…1 */
  down: number
  ground: GroundKind
  /** 0…1: how wet the road is */
  wet: number
  /** tonnes */
  tonnes: number
  /** s the slide has been going on */
  held: number
}

export interface TyreMix {
  /** 0…1 for each of `TYRE_LOOPS` */
  gains: Float32Array
  /** how hard the tyres are worked altogether, 0…1; also which level of the squeal */
  much: number
  rate: number
}
export const tyreMix = (): TyreMix => ({ gains: new Float32Array(TYRE_LOOPS.length), much: 0, rate: 1 })

const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0)
const smooth = (v: number, lo: number, hi: number) => { const t = clamp01((v - lo) / (hi - lo)); return t * t * (3 - 2 * t) }

export interface TyreKnobs { /** slip the squeal starts at, and is heaviest at */ on: number; full: number; /** no squeal below, m/s */ min: number }

export function mixTyres(f: TyreFacts, k: TyreKnobs, out: TyreMix): TyreMix {
  const g = out.gains
  g.fill(0)
  const v = Math.abs(f.speed), across = Math.abs(f.slide), going = Math.hypot(v, across)
  // sideways: by what the corner asks past the grip, or by how fast it is really sliding, whichever is more
  const side = Math.max(clamp01((f.slip - k.on) / Math.max(0.01, k.full - k.on)), smooth(across, 0.8, 7)) * smooth(going, k.min * 0.6, k.min * 2)
  const lock = clamp01(f.lock) * smooth(going, k.min * 0.6, k.min * 2.4)
  // wheels spin at a standstill too: that is what a burnout is
  const spin = smooth(f.spin, 0.12, 0.7)
  const much = Math.max(side, lock, spin) * clamp01(f.down)
  out.much = much
  // harder and faster it rises, under a load it falls
  out.rate = 0.92 + 0.07 * much + 0.07 * clamp01(going / 40) - 0.1 * smooth(f.tonnes, 2, 12)
  if (much < 0.01) { out.much = 0; return out }
  if (f.ground !== 'asphalt') {
    // loose ground goes by how fast things are thrown as much as by how much it slips
    g[f.ground === 'gravel' ? GRAVEL : f.ground === 'grass' ? GRASS : DIRT] = much * (0.45 + 0.55 * clamp01(Math.max(going, spin * 14) / 18))
    return out
  }
  // equal power: the shares' squares add up to what there is
  const sum = Math.sqrt(side * side + lock * lock + spin * spin) || 1
  const wet = smooth(f.wet, 0.15, 0.7), dry = Math.sqrt(1 - wet * 0.92)
  const heavy = smooth(f.tonnes, 3, 9), light = Math.sqrt(1 - heavy)
  const howl = smooth(f.held, 0.7, 2.2) * smooth(across, 3, 8) * smooth(going, 9, 18)
  const a = much * dry
  g[SQUEAL] = a * light * (side / sum) * Math.sqrt(1 - howl)
  g[HOWL] = a * light * (side / sum) * Math.sqrt(howl)
  g[LOCK] = a * light * (lock / sum)
  g[SPIN] = a * (0.55 + 0.45 * light) * (spin / sum)
  g[TRUCK] = a * Math.sqrt(heavy) * Math.max(side, lock) / sum
  g[WET] = much * Math.sqrt(wet) * (0.4 + 0.6 * clamp01(going / 20))
  return out
}

/**
 * The one-shots over the loops. A chirp: the tyres let go for a moment (a landing, a jab at a pedal, a gear). A
 * skid: they let go all at once and a long way. Neither comes again at once.
 */
export class TyreEvents {
  private was = 0
  private chirped = 9
  private skidded = 9
  /** what to play now, if anything; `much` and `dry` are this frame's */
  tick(dt: number, much: number, paved: boolean, landed: boolean): 'chirp' | 'skid' | null {
    this.chirped += dt
    this.skidded += dt
    const was = this.was
    // it falls back slowly, so that a squeal that flutters is one squeal
    this.was = much > was ? much : was + (much - was) * Math.min(1, dt * 5)
    if (!paved) return null
    if (much > 0.6 && was < 0.25 && this.skidded > 2) { this.skidded = 0; this.chirped = 0; return 'skid' }
    if ((landed || (much > 0.28 && was < 0.1)) && this.chirped > 0.7) { this.chirped = 0; return 'chirp' }
    return null
  }
}
