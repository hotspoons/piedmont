// The player's car against the road, once a frame: the tyres (tyres.ts says what they do), and what they say when
// they let go. The engine is not here: it is made, not played (vehicle/enginesound.ts).

import * as T from '../../tuning'
import type { LoopHandle, Sfx } from './sfx'
import type { SoundOverrides } from './soundbank'
import { mixTyres, TYRE_LOOPS, TyreEvents, tyreMix, type GroundKind, type TyreFacts } from './tyres'

/** what main.ts knows of the car this frame. One object, written over: nothing is made per frame */
export interface CarFacts extends TyreFacts {
  at: { x: number; y: number; z: number }
  landed: boolean
  /** two wheels: it chirps higher */
  bike: boolean
  /** its document's own sounds */
  sounds: SoundOverrides | null | undefined
}
export const carFacts = (): CarFacts => ({ speed: 0, slide: 0, slip: 0, spin: 0, lock: 0, down: 1, ground: 'asphalt' as GroundKind, wet: 0, tonnes: 1.4, held: 0, at: { x: 0, y: 0, z: 0 }, landed: false, bike: false, sounds: null })

/**
 * How far the wheels are locked, out of what the pedals ask: the physics has no wheel that can stop, only a
 * brake that holds as much as the tyre does. The handbrake stops the back ones; a pedal to the floor, all of them.
 */
export function lockOf(brake: number, handbrake: boolean, speed: number): number {
  if (Math.abs(speed) < 1.5) return 0
  return Math.max(handbrake ? 0.75 : 0, speed > 0 ? Math.min(1, Math.max(0, (brake - 0.82) / 0.18)) * 0.8 : 0)
}

export class CarSounds {
  private readonly sfx: Sfx
  private readonly mix = tyreMix()
  private readonly events = new TyreEvents()
  private readonly knobs = { on: 0, full: 0, min: 0 }
  private readonly loops: (LoopHandle | null)[] = TYRE_LOOPS.map(() => null)
  private scopes: (SoundOverrides | null | undefined)[] = []
  private held = 0
  constructor(sfx: Sfx) { this.sfx = sfx }

  /** it is gone, or nobody is in it */
  drop(): void {
    for (let i = 0; i < this.loops.length; i++) { this.loops[i]?.stop(); this.loops[i] = null }
    this.held = 0
  }

  /** null while it is paused or nobody drives */
  tick(dt: number, f: CarFacts | null): void {
    if (!f) {
      for (let i = 0; i < this.loops.length; i++) this.loops[i]?.set(0)
      this.events.tick(dt, 0, false, false)
      return
    }
    // another car, with sounds of its own
    if (f.sounds !== this.scopes[0]) { this.drop(); this.scopes = [f.sounds] }
    this.held = Math.abs(f.slide) > 2.5 && f.down > 0 ? this.held + dt : Math.max(0, this.held - dt * 3)
    f.held = this.held
    const k = this.knobs
    k.on = T.SQUEAL_SLIP_ON; k.full = T.SQUEAL_SLIP_FULL; k.min = T.SQUEAL_MIN_MPS
    const m = mixTyres(f, k, this.mix)
    for (let i = 0; i < TYRE_LOOPS.length; i++) {
      const g = m.gains[i]
      // the squeal's level is how hard the tyres are worked; its gain, what share of it is a squeal
      if (g > 0 || this.loops[i]) (this.loops[i] ??= this.sfx.loop(TYRE_LOOPS[i], this.scopes, { linger: 1.5 })).set(g, f.at, m.rate, i === 0 ? m.much : undefined)
    }
    const paved = f.ground === 'asphalt' && f.wet < 0.5
    const e = this.events.tick(dt, m.much, paved, f.landed)
    if (e === 'skid') this.sfx.play('tire.skid', { at: f.at, gain: 0.6 + 0.4 * m.much, rate: m.rate, scopes: this.scopes })
    else if (e === 'chirp') this.sfx.play(f.bike ? 'tire.chirp.moto' : 'tire.chirp', { at: f.at, gain: f.landed ? 0.8 : 0.4 + 0.6 * m.much, rate: m.rate, scopes: this.scopes })
  }
}
