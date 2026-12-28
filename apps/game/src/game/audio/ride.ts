// Everything one hears of what one is in, but its engine and what its tyres say when they let go (tyres.ts): the road
// under it, the air past it, the springs, the scrape along a wall, blades, wings and the water by a hull.
//
// By HOW IT GOES, never by its name: a vehicle that a world or a program brings sounds right by its movement model, its
// weight and its speed. `mixRide` is pure and writes into arrays the caller keeps; `RideSounds` holds the loops and
// says the things that happen once.

import type { LoopHandle, Sfx } from './sfx'
import { smooth } from './surroundings'
import type { SoundOverrides, SoundSlot } from './soundbank'
import type { GroundKind } from './tyres'

export const RIDE_LOOPS = [
  'road.asphalt.loop', 'road.wet.loop', 'road.gravel.loop', 'road.grass.loop', 'road.dirt.loop', 'wind.car.loop', 'scrape.loop',
  'bike.coast.loop', 'skate.roll.loop', 'heli.rotor.loop', 'drone.rotor.loop', 'hover.loop', 'air.rush.loop', 'boat.wake.loop',
] as const satisfies readonly SoundSlot[]
const DRY = 0, WET = 1, GRAVEL = 2, GRASS = 3, DIRT = 4, WIND = 5, SCRAPE = 6, COAST = 7, SKATE = 8, ROTOR = 9, DRONE = 10, HOVER = 11, RUSH = 12, WAKE = 13

/** how it goes; `pedal` is a bicycle, `board` small hard wheels, `body` anybody with nothing under them */
export type RideKind = 'car' | 'pedal' | 'board' | 'rotor' | 'drone' | 'saucer' | 'wing' | 'flap' | 'boat' | 'paddle' | 'body'

/** what a way of moving (modes/registry.ts) is to the ear; null is a car with its own physics */
export function rideKind(m: { model: string; wheel?: number; strokes?: number; craft?: { flight: string } } | null, mass: number): RideKind {
  switch (m?.craft?.flight ?? m?.model) {
    case undefined: return 'car'
    // an engine weighs more than a rider: what is lighter than the two of them is pedalled or pushed
    case 'wheels': return mass > 150 ? 'car' : (m!.wheel ?? 0.3) < 0.15 ? 'board' : 'pedal'
    case 'rotor': return 'rotor'
    case 'omni': return 'drone'
    case 'ufo': return 'saucer'
    case 'wing': return 'wing'
    case 'flap': return 'flap'
    case 'boat': return m!.strokes ? 'paddle' : 'boat'
    default: return 'body'
  }
}

export interface RideFacts {
  kind: RideKind
  /** m/s over the ground, + ahead; and through the air, all told */
  speed: number
  air: number
  /** wheels, or hull, on something: 0…1 */
  down: number
  ground: GroundKind
  wet: number
  tonnes: number
  /** how hard it works, 0…1, and the brake */
  effort: number
  brake: number
  /** 0…1, of a scrape going on */
  scrape: number
  /** the wing beats, in turns */
  phase: number
  /** a wing at rest, a machine nobody is flying */
  parked: boolean
  /** m/s upwards */
  climb: number
  landed: boolean
  at: { x: number; y: number; z: number }
  sounds: SoundOverrides | null | undefined
}
export const rideFacts = (): RideFacts => ({ kind: 'body', speed: 0, air: 0, down: 1, ground: 'asphalt', wet: 0, tonnes: 1.4, effort: 0, brake: 0, scrape: 0, phase: 0, parked: false, climb: 0, landed: false, at: { x: 0, y: 0, z: 0 }, sounds: null })

export interface RideMix { gain: Float32Array; rate: Float32Array }
export const rideMix = (): RideMix => ({ gain: new Float32Array(RIDE_LOOPS.length), rate: new Float32Array(RIDE_LOOPS.length).fill(1) })

export function mixRide(f: RideFacts, out: RideMix): RideMix {
  const g = out.gain, r = out.rate, v = Math.abs(f.speed)
  g.fill(0); r.fill(1)
  if (f.kind === 'car' || f.kind === 'pedal') {
    // a bicycle's tyre is a tenth of a car's, and so is its noise
    const size = f.kind === 'pedal' ? 0.28 : Math.min(1, 0.75 + f.tonnes * 0.06)
    const roll = smooth(v, 1.5, f.kind === 'pedal' ? 12 : 32) * f.down * size, pitch = 0.72 + 0.5 * Math.min(1.3, v / 32)
    const wet = f.ground === 'asphalt' ? smooth(f.wet, 0.15, 0.7) : 0
    // loose ground is loud from the first metre
    const loose = Math.sqrt(smooth(v, 0.4, 14)) * f.down * size
    g[DRY] = f.ground === 'asphalt' ? roll * (1 - 0.8 * wet) : 0
    g[WET] = roll * wet
    g[GRAVEL] = f.ground === 'gravel' ? loose : 0
    g[GRASS] = f.ground === 'grass' ? loose * 0.8 : 0
    g[DIRT] = f.ground === 'dirt' ? loose * 0.9 : 0
    r[DRY] = r[WET] = pitch
    r[GRAVEL] = r[GRASS] = r[DIRT] = 0.8 + 0.4 * Math.min(1, v / 20)
    g[WIND] = f.kind === 'pedal' ? smooth(f.air, 5, 20) * 0.45 : smooth(f.air, 14, 62) ** 1.4
    r[WIND] = 0.8 + 0.35 * Math.min(1.3, f.air / 50)
    // legs still, wheels turning: the ratchet, a tick a spoke
    if (f.kind === 'pedal') { g[COAST] = f.effort < 0.05 ? smooth(v, 0.8, 4) * 0.7 : 0; r[COAST] = 0.55 + 0.6 * Math.min(1.4, v / 9) }
    g[SCRAPE] = f.scrape * smooth(v, 0.6, 9)
    r[SCRAPE] = 0.8 + 0.3 * Math.min(1, v / 20)
  } else if (f.kind === 'board') {
    const roll = smooth(v, 0.3, 7) * f.down
    // small hard wheels do not roll on grass
    g[SKATE] = roll * (f.ground === 'asphalt' ? 1 : 0.35); r[SKATE] = 0.75 + 0.45 * Math.min(1.3, v / 8)
    g[WIND] = smooth(f.air, 5, 20) * 0.45
  } else if (f.kind === 'rotor' || f.kind === 'drone' || f.kind === 'saucer') {
    // blades turn at one speed in the air and bite harder to climb: they are louder then, hardly higher
    const on = f.parked ? 0.35 : 1
    const i = f.kind === 'rotor' ? ROTOR : f.kind === 'drone' ? DRONE : HOVER
    g[i] = on * (0.6 + 0.4 * f.effort)
    r[i] = f.kind === 'rotor' ? (f.parked ? 0.7 : 0.97 + 0.06 * f.effort) : f.kind === 'drone' ? 0.85 + 0.35 * f.effort : 0.85 + 0.3 * Math.min(1, f.air / 60)
    g[RUSH] = smooth(f.air, 12, 60) * 0.7
  } else if (f.kind === 'wing' || f.kind === 'flap') {
    g[RUSH] = f.kind === 'wing' ? smooth(f.air, 15, 90) : smooth(f.air, 4, 24) * 0.9
    r[RUSH] = 0.75 + 0.4 * Math.min(1.4, f.air / (f.kind === 'wing' ? 80 : 22))
    if (f.kind === 'wing' && f.down > 0) { g[DRY] = f.ground === 'asphalt' ? smooth(v, 1.5, 32) : 0; g[GRASS] = f.ground !== 'asphalt' ? smooth(v, 1, 20) : 0 }
  } else if (f.kind === 'boat' || f.kind === 'paddle') {
    g[WAKE] = f.down * Math.sqrt(smooth(v, 0.4, f.kind === 'boat' ? 14 : 5)) * (f.kind === 'boat' ? 1 : 0.45)
    r[WAKE] = 0.8 + 0.4 * Math.min(1, v / 20)
    g[WIND] = smooth(f.air, 8, 34) * 0.7
  } else g[RUSH] = f.down ? 0 : smooth(-f.climb, 6, 35)
  return out
}

/** What happens once, as it happens. The slot, how loud and how high; `null`, nothing */
export interface RideEvent { slot: SoundSlot; gain: number; rate: number }

/**
 * The springs, the brakes and the beats, out of one frame after another. A bump is a change of the upward speed that the
 * road gave and not the driver, m/s: a joint in the concrete is about 0.4 of it, a kerb 1.5 and a jump's end far more.
 */
export class RideEvents {
  /** NaN: nothing before this frame to go by */
  private climb = NaN
  private aloft = 0
  private quiet = 0
  private fast = 0
  private braked = 0
  private beep = 0
  private beat = NaN
  private readonly out: RideEvent = { slot: 'bump.light', gain: 0, rate: 1 }

  reset(): void { this.aloft = this.quiet = this.fast = this.braked = this.beep = 0; this.climb = this.beat = NaN }

  private say(slot: SoundSlot, gain: number, rate = 1): RideEvent { this.out.slot = slot; this.out.gain = Math.min(1, gain); this.out.rate = rate; return this.out }

  tick(dt: number, f: RideFacts, rnd: () => number = Math.random): RideEvent | null {
    const v = Math.abs(f.speed), was = this.climb, up = this.aloft
    this.climb = f.climb
    this.quiet -= dt
    this.aloft = f.down > 0 ? 0 : this.aloft + dt
    if (dt <= 0) return null
    if (f.kind === 'car' || f.kind === 'pedal' || f.kind === 'board') {
      const heavy = f.tonnes > 3.4 ? 0.8 : 1
      if (f.down > 0 && up > 0.3) { this.quiet = 0.3; return f.kind === 'car' ? this.say('car.land', 0.35 + up * 0.5, heavy) : this.say('bump.light', 0.4 + up * 0.5, 1.3) }
      const jolt = Math.abs(f.climb - was)
      if (f.down > 0.4 && up === 0 && v > 2 && this.quiet <= 0 && jolt > 0.3 + 9 * dt && jolt < 14) {
        this.quiet = 0.13
        return jolt > 1.5 && f.kind === 'car' ? this.say('bump.heavy', 0.3 + jolt * 0.18, heavy) : this.say('bump.light', 0.12 + jolt * 0.4, f.kind === 'car' ? heavy : 1.4)
      }
      // the last of a stop
      if (v > 7) this.fast = 1
      if (f.brake > 0.2) this.braked = 1
      if (this.fast && v < 1.6 && f.brake > 0.2) {
        this.fast = 0
        if (f.kind === 'car' && f.tonnes <= 6 && rnd() < 0.3) return this.say('brake.squeak', 0.35 + 0.3 * rnd(), 0.92 + 0.16 * rnd())
        if (f.kind === 'pedal' && rnd() < 0.5) return this.say('brake.squeak', 0.3, 1.35)
      }
      if (f.tonnes > 6 && this.braked && f.brake < 0.05) { this.braked = 0; if (v < 6) return this.say('brake.air', 0.7) }
      // what is too big to see behind says that it is going back
      if (f.tonnes > 3.4 && f.speed < -0.4) { this.beep -= dt; if (this.beep <= 0) { this.beep = 1; return this.say('reverse.beep', 0.6) } } else this.beep = 0
      return null
    }
    if (f.kind === 'flap') {
      // the cycle runs from 0 to 1 and begins again
      const beat = f.phase < this.beat && f.effort > 0.12 && !f.parked
      this.beat = f.phase
      // the bigger it is the lower it beats
      return beat ? this.say('wing.flap', 0.3 + 0.6 * f.effort, f.tonnes < 0.01 ? 1.5 : 0.9) : null
    }
    if (f.kind === 'boat' || f.kind === 'paddle') {
      const slam = f.climb - was
      if (f.down > 0 && this.quiet <= 0 && v > 3 && (slam > 0.8 || up > 0.12)) {
        this.quiet = 0.28
        return this.say('boat.slap', 0.2 + Math.max(slam * 0.22, up), f.tonnes > 1 ? 0.9 : 1.1)
      }
      // a hard turn throws a sheet of it
      if (f.kind === 'boat' && f.scrape > 0.5 && this.quiet <= 0 && v > 8) { this.quiet = 1.1; return this.say('boat.spray', 0.3 + 0.4 * f.scrape) }
    }
    return null
  }
}

export class RideSounds {
  private readonly sfx: Sfx
  private readonly mix = rideMix()
  private readonly events = new RideEvents()
  private readonly loops: (LoopHandle | null)[] = RIDE_LOOPS.map(() => null)
  private scopes: (SoundOverrides | null | undefined)[] = [null]
  private kind: RideKind | null = null
  private rub = 0
  private touched = -1e9
  constructor(sfx: Sfx) { this.sfx = sfx }

  /** it touched something, N·s; many small ones on end are a scrape */
  touch(peak: number, now = performance.now()): void {
    if (now - this.touched < 170) this.rub = Math.min(1, this.rub + 0.12 + peak / 9000)
    this.touched = now
  }

  drop(): void { for (let i = 0; i < this.loops.length; i++) { this.loops[i]?.stop(); this.loops[i] = null } }

  /** once a frame; null while it is paused or there is nothing to be in */
  tick(dt: number, f: RideFacts | null): void {
    if (!f) { for (const l of this.loops) l?.set(0); this.events.reset(); this.kind = null; return }
    if (f.sounds !== this.scopes[0]) { this.drop(); this.scopes = [f.sounds] }
    if (f.kind !== this.kind) { this.events.reset(); this.kind = f.kind }
    this.rub = Math.max(0, this.rub - dt * 4)
    if (f.kind === 'car' || f.kind === 'pedal') f.scrape = this.rub
    const { gain, rate } = mixRide(f, this.mix)
    for (let i = 0; i < gain.length; i++) if (gain[i] > 0 || this.loops[i]) (this.loops[i] ??= this.sfx.loop(RIDE_LOOPS[i], this.scopes, { linger: 2, ease: 0.09 })).set(gain[i], f.at, rate[i])
    const e = this.events.tick(dt, f)
    if (e) this.sfx.play(e.slot, { at: f.at, gain: e.gain, rate: e.rate, scopes: this.scopes })
  }
}

/** which door, which horn: by how it goes and what it weighs. null: it has none */
export function doorsOf(kind: RideKind, tonnes: number, bike: boolean): { open: SoundSlot; shut: SoundSlot } | null {
  if (kind !== 'car' || bike) return null
  return { open: 'door.car.open', shut: tonnes > 2.2 ? 'door.truck.close' : 'door.car.close' }
}
export function hornOf(kind: RideKind, tonnes: number): SoundSlot | null {
  if (kind === 'car') return tonnes > 6 ? 'horn.truck' : 'horn.car'
  return kind === 'pedal' || kind === 'board' ? 'bell.bicycle' : kind === 'boat' ? 'horn.boat' : null
}
/** and what an animal says when it is asked to */
export const VOICES: Record<string, SoundSlot> = { horse: 'horse.call', fox: 'fox.call', deer: 'deer.call', bird: 'bird.call' }
