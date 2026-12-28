// Feet: the player's, on two legs or four, and those of whoever walks by. A step is heard when the foot comes down,
// which the round of the legs says (`phase`, motion.ts), so what is heard is what is seen at any pace.

import type { Sfx } from './sfx'
import type { SoundOverrides, SoundSlot } from './soundbank'
import type { GroundKind } from './tyres'
import { PRIORITY } from './voices'

export type Underfoot = 'concrete' | 'grass' | 'gravel' | 'dirt' | 'wood' | 'snow' | 'wet' | 'sand' | 'leaves'

export interface FootGround {
  ground: GroundKind
  /** 0…1 how wet the ground is, and how much snow lies on it */
  wet: number
  snow: number
  /** trees close enough to have dropped something here */
  trees: number
  autumn: boolean
  /** m to the sea, or to other water that stands */
  sea: number
  /** in a house, or on boards over water */
  boards: boolean
}
export const footGround = (): FootGround => ({ ground: 'asphalt', wet: 0, snow: 0, trees: 0, autumn: false, sea: Infinity, boards: false })

/** what is trodden on: what lies on top first */
export function underfoot(g: FootGround): Underfoot {
  if (g.boards) return 'wood'
  const paved = g.ground === 'asphalt'
  // a pavement is swept and salted before a field is
  if (g.snow > (paved ? 0.5 : 0.15)) return 'snow'
  if (paved) return g.wet > 0.45 ? 'wet' : 'concrete'
  if (g.sea < 22) return 'sand'
  if (g.trees >= 2 && g.autumn) return 'leaves'
  if (g.ground === 'gravel') return 'gravel'
  // little grows under a wood
  if (g.ground === 'dirt' || g.trees >= 5) return 'dirt'
  return 'grass'
}

export type Gait = 'two' | 'hoof' | 'paw'
/** the legs of whatever has them: a walker's, or a flier's that walks where it lands */
export const legsOf = (m: { model: string; legs?: unknown; base?: number }): { base?: number } | null => (m.model === 'legs' ? m : ((m.legs as { base?: number } | undefined) ?? null))
/** four legs with some weight on them have hooves: the horse and the deer, not the fox */
export const gaitOf = (legs: { base?: number }, kg: number): Gait => (!legs.base ? 'two' : kg > 30 ? 'hoof' : 'paw')

export function stepSlot(gait: Gait, on: Underfoot): SoundSlot {
  if (gait === 'paw') return 'paw'
  if (gait === 'hoof') return on === 'concrete' || on === 'wet' || on === 'wood' || on === 'gravel' ? 'hoof.hard' : 'hoof.soft'
  return `step.${on}`
}

/** where in the round of the legs a foot comes down: two legs; four at a walk, one after the other; four at a gallop, together and then none */
const TWO = [0.25, 0.75], WALK = [0.02, 0.27, 0.52, 0.77], GALLOP = [0.05, 0.17, 0.36, 0.48]

/** how many feet came down between two moments of the round; the round goes on past 1 */
export function footfalls(was: number, now: number, gait: Gait, fast: boolean): number {
  const beats = gait === 'two' ? TWO : fast ? GALLOP : WALK
  let n = 0
  for (const b of beats) if (now >= was ? b > was && b <= now : b > was || b <= now) n++
  return n
}

export interface FeetFacts {
  phase: number
  /** m/s along the ground, and up */
  speed: number
  up: number
  /** 0…1, from motion.ts: over 0.35 it runs */
  effort: number
  grounded: boolean
  /** swimming; and m of water over the feet */
  swims: boolean
  depth: number
  gait: Gait
  at: { x: number; y: number; z: number }
  sounds: SoundOverrides | null | undefined
}
export const feetFacts = (): FeetFacts => ({ phase: 0, speed: 0, up: 0, effort: 0, grounded: true, swims: false, depth: 0, gait: 'two', at: { x: 0, y: 0, z: 0 }, sounds: null })

/** somebody else's feet: site metres, as the crowd has them */
export interface Walker { e: number; x: number; y: number; z: number; phase: number }
const HEARD_M = 16, OTHERS = 4

export class Feet {
  private readonly sfx: Sfx
  private was = 0
  private fell = 0
  private down = true
  private swam = false
  private fresh = true
  private scopes: (SoundOverrides | null | undefined)[] = []
  private readonly others = Array.from({ length: OTHERS }, () => ({ e: -1, phase: 0, seen: 0 }))
  private round = 0
  private readonly spot = { x: 0, y: 0, z: 0 }
  constructor(sfx: Sfx) { this.sfx = sfx }

  /** null: nobody is on foot. `on` says what is underfoot at a place in three's frame, and is asked only when a foot comes down */
  tick(f: FeetFacts | null, on: (x: number, z: number, y: number) => Underfoot): void {
    if (!f) { this.fresh = true; return }
    if (f.sounds !== this.scopes[0]) this.scopes = [f.sounds]
    if (this.fresh) { this.fresh = false; this.was = f.phase; this.down = f.grounded; this.swam = f.swims; this.fell = 0 }
    const play = (slot: SoundSlot, gain: number, rate = 1) => { this.sfx.play(slot, { at: f.at, gain: Math.min(1, gain), rate, ref: 4, priority: PRIORITY.normal, scopes: this.scopes }) }
    const hard = 0.4 + 0.6 * f.effort
    if (f.swims && !this.swam && this.fell > 1.5) play('splash', this.fell / 7)
    else if (f.grounded && !this.down && !f.swims && this.fell > 2) play(f.depth > 0.1 ? 'splash' : 'foot.land', 0.3 + this.fell / 9)
    const n = f.speed > 0.15 ? footfalls(this.was, f.phase, f.gait, f.effort > 0.6) : 0
    if (n && f.swims) play('swim.stroke', hard)
    else if (n && f.grounded) play(f.depth > 0.06 ? 'step.wade' : stepSlot(f.gait, on(f.at.x, f.at.z, f.at.y)), hard, f.gait === 'two' ? 1 : 1.04 - 0.08 * f.effort)
    this.was = f.phase; this.down = f.grounded; this.swam = f.swims
    this.fell = f.grounded || f.swims ? 0 : Math.max(0, -f.up)
  }

  /** the nearest few who walk by. */
  passing(list: readonly Walker[], ear: { x: number; y: number; z: number }, on: (x: number, z: number, y: number) => Underfoot): void {
    this.round++
    for (let i = 0; i < list.length; i++) {
      const w = list[i], d = Math.hypot(w.x - ear.x, w.y + ear.z, w.z - ear.y)
      if (d > HEARD_M) continue
      let slot = null, free = null
      for (const o of this.others) { if (o.e === w.e) slot = o; else if (o.seen < this.round - 2) free = o }
      if (!slot) { if (free) { free.e = w.e; free.phase = w.phase; free.seen = this.round } continue }
      if (w.phase !== slot.phase && footfalls(slot.phase, w.phase, 'two', false)) {
        this.spot.x = w.x; this.spot.y = w.z; this.spot.z = -w.y
        this.sfx.play(stepSlot('two', on(w.x, -w.y, w.z)), { at: this.spot, gain: 0.5, ref: 3, priority: PRIORITY.step })
      }
      slot.phase = w.phase; slot.seen = this.round
    }
  }
}
