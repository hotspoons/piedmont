// The world round the player, heard: surroundings.ts says how much of what, this plays it. Ten times a second, not
// once a frame: the loops ease from one level to the next by themselves.
//
// Things that stand somewhere and make a noise (a flag, a crossing's bell, a signal, a roof's fans) are a short list out of the map;
// the nearest of each kind plays.

import type { LoopHandle, Sfx } from './sfx'
import { PRIORITY } from './voices'
import type { SoundSlot } from './soundbank'
import { AMBIENT, CALLS, mixSurroundings, placeFacts, placeMix, Survey, WATERS, type Land, type PlaceFacts } from './surroundings'

/** m each kind of water is at full level within, and its level */
const WATER_REF = [5, 14, 12, 7, 30], WATER_GAIN = [0.8, 1, 0.6, 0.7, 1]
/** from how far and how high up each kind of call comes, m; and how many m it is at full level within */
const CALL_FROM: readonly (readonly [near: number, far: number, up: number, ref: number])[] = [[8, 45, 6, 9], [30, 120, 14, 30], [25, 110, 18, 30], [30, 110, 9, 28], [90, 260, 1, 90], [70, 200, 8, 70], [900, 2500, 5, 1200]]

export interface Standing { slot: SoundSlot; x: number; y: number; z: number }
/** the slots of what stands somewhere: how near it is at full level, and how far off it is not heard */
const STANDING: Partial<Record<SoundSlot, { ref: number; far: number; gain: (f: PlaceFacts) => number }>> = {
  'flag.loop': { ref: 5, far: 90, gain: (f) => Math.min(1, Math.max(0, (f.wind - 2) / 9)) },
}

/** m to which a thunderclap is a crack, and past which it only rolls */
const CRACK = 1400
/** thunder out of the bank, for lightning.ts: false while it has none, and that file makes its own */
export const clapOf = (sfx: Sfx) => (d: number, at: { x: number; y: number; z: number }, gain: number): boolean =>
  sfx.play(d < CRACK ? 'thunder.near' : 'thunder.far', { at, gain, ref: 80, priority: PRIORITY.loud, family: 'weather' })

/** what says how it sounds: its rotor, its propellers, or neither */
export interface AirKind { sort: string; rotor?: unknown; engines: { n: number; prop?: number } }
/** an aircraft of the air traffic, in the scene's metres (flights/system.ts `Shown`) */
export interface Flying { x: number; y: number; z: number; vx: number; vy: number; vz: number; ground: boolean; show: number; craft: { kind: AirKind } }
/** what each kind sounds like overhead, and how many m it is at full level within */
const OVER = [{ slot: 'plane.over.loop', ref: 420 }, { slot: 'prop.over.loop', ref: 130 }, { slot: 'heli.over.loop', ref: 190 }] as const
export const overOf = (k: AirKind): number => (k.rotor ? 2 : k.sort === 'glider' || !k.engines.n ? -1 : k.engines.prop ? 1 : 0)

/** the big roads of a map as points to measure to: made once, looked through once a second */
export function roadPoints(chains: readonly { length_m: number; highway: string | null; at(s: number): { pos: { x: number; z: number } } }[], step = 60): Float32Array<ArrayBuffer> {
  const out: number[] = []
  for (const c of chains) if (/^(motorway|trunk|primary)$/.test(c.highway ?? '')) for (let s = 0; s <= c.length_m; s += step) { const p = c.at(s).pos; out.push(p.x, p.z) }
  return new Float32Array(out)
}
export function nearestOf(pts: Float32Array, x: number, z: number): number {
  let d = Infinity
  for (let i = 0; i < pts.length; i += 2) { const q = (pts[i] - x) ** 2 + (pts[i + 1] - z) ** 2; if (q < d) d = q }
  return Math.sqrt(d)
}

export class WorldSounds {
  readonly survey = new Survey()
  readonly facts = placeFacts()
  private readonly sfx: Sfx
  private readonly mix = placeMix()
  private readonly ambient: LoopHandle[]
  private readonly waters: LoopHandle[]
  private readonly wait = new Float32Array(CALLS.length).fill(1)
  private readonly at = { x: 0, y: 0, z: 0 }
  private standing: Standing[] = []
  private readonly stood = new Map<SoundSlot, LoopHandle>()
  private roof: LoopHandle | null = null
  private readonly over: (LoopHandle | null)[] = OVER.map(() => null)
  private roads = new Float32Array(0)
  private turn = 0
  private due = 0
  private readonly last = { x: NaN, z: NaN }
  private tick1 = 0
  private readonly rnd: () => number

  constructor(sfx: Sfx, rnd: () => number = Math.random) {
    this.sfx = sfx
    this.rnd = rnd
    this.ambient = AMBIENT.map((s) => sfx.loop(s, [], { ease: 0.9, linger: 8, inside: s === 'rain.roof.loop' }))
    this.waters = WATERS.map((s, i) => sfx.loop(s, [], { ease: 0.7, linger: 8, ref: WATER_REF[i] }))
  }

  /** what stands about in this map and can be heard */
  setMap(list: Standing[], roads: Float32Array<ArrayBuffer>): void { this.standing = list; this.roads = roads; this.turn = 0; this.survey.reset() }

  /** true when it is time: a caller need not look up the facts more often than they are used */
  isDue(dt: number): boolean { return (this.due -= dt) <= 0 }

  /** `land` null: nothing to hear (paused, no map) */
  tick(land: Land | null, ear: { x: number; y: number; z: number }, flying?: Iterable<Flying>): void {
    const step = 0.1
    this.due = step
    if (!land) { this.hush(); return }
    // set down somewhere else: what was found is of another place
    if (Math.hypot(ear.x - this.last.x, ear.z - this.last.z) > 250) this.survey.reset()
    this.last.x = ear.x; this.last.z = ear.z
    const f = this.facts, s = this.survey
    s.look(land, ear.x, ear.z, s.rounds ? 8 : 48)
    f.trees = s.trees; f.built = s.built; f.tall = s.tall
    f.pond = Math.min(s.water[0].d, s.water[2].d, s.water[3].d); f.sea = s.water[4].d
    if (this.turn++ % 10 === 0) f.highway = nearestOf(this.roads, ear.x, ear.z)
    const m = mixSurroundings(f, this.mix)
    for (let i = 0; i < this.ambient.length; i++) this.ambient[i].set(m.level[i], undefined, 1, m.strength[i])
    for (let i = 0; i < this.waters.length; i++) { const w = s.water[i]; this.waters[i].set(Number.isFinite(w.d) ? WATER_GAIN[i] : 0, Number.isFinite(w.d) ? w : undefined) }
    if (s.roof.d < 60 || this.roof) (this.roof ??= this.sfx.loop('hvac.loop', [], { ease: 0.9, ref: 5 })).set(s.roof.d < 60 ? 0.8 * (f.temperature > 21 || f.temperature < 6 ? 1 : 0.5) : 0, s.roof.d < 60 ? s.roof : undefined)
    this.stand(ear)
    this.fly(ear, flying)
    // the ticking post of a crossing, in a town: by it is to be found without eyes
    if (f.built > 0.2 && (this.tick1 = (this.tick1 + 1) % 11) === 0) {
      const post = this.nearest('signal.walk', ear, 28)
      if (post) this.sfx.play('signal.walk', { at: post, ref: 3, gain: 0.5, vary: 0, priority: PRIORITY.step })
    }
    for (let i = 0; i < CALLS.length; i++) {
      const rate = m.rate[i]
      if (rate <= 0) continue
      this.wait[i] -= (rate / 60) * step
      if (this.wait[i] > 0) continue
      // as things that happen by themselves do: mostly soon after each other, now and then a long gap
      this.wait[i] = Math.min(4, -Math.log(1 - this.rnd() * 0.999))
      const [near, far, up, ref] = CALL_FROM[i], a = this.rnd() * Math.PI * 2, d = near + (far - near) * this.rnd()
      const x = ear.x + Math.cos(a) * d, z = ear.z + Math.sin(a) * d
      this.at.x = x; this.at.z = z; this.at.y = (land.groundAt(x, z) ?? ear.y) + up
      this.sfx.play(CALLS[i], { at: this.at, ref, gain: 0.55 + 0.45 * this.rnd(), priority: PRIORITY.ambient })
    }
  }

  /** the loudest of each kind in the air. It comes over higher than it goes: the pitch is by how fast it nears */
  private fly(ear: { x: number; y: number; z: number }, flying?: Iterable<Flying>): void {
    for (let k = 0; k < OVER.length; k++) {
      let best: Flying | null = null, d = OVER[k].ref * 14
      if (flying) for (const a of flying) {
        if (a.ground || a.show < 0.05 || overOf(a.craft.kind) !== k) continue
        const q = Math.hypot(a.x - ear.x, a.y - ear.y, a.z - ear.z)
        if (q < d) { d = q; best = a }
      }
      if (!best) { this.over[k]?.set(0); continue }
      const near = -((best.x - ear.x) * best.vx + (best.y - ear.y) * best.vy + (best.z - ear.z) * best.vz) / Math.max(1, d)
      const l = (this.over[k] ??= this.sfx.loop(OVER[k].slot, [], { ease: 0.4, ref: OVER[k].ref }))
      l.set(best.show * Math.min(1, 14 * (1 - d / (OVER[k].ref * 14))), best, 1 / (1 - Math.max(-0.5, Math.min(0.5, near / 340))))
    }
  }

  private nearest(slot: SoundSlot, ear: { x: number; z: number }, far: number): Standing | null {
    let best: Standing | null = null, least = far * far
    for (const s of this.standing) { if (s.slot !== slot) continue; const d = (s.x - ear.x) ** 2 + (s.z - ear.z) ** 2; if (d < least) { least = d; best = s } }
    return best
  }

  private stand(ear: { x: number; y: number; z: number }): void {
    for (const slot of Object.keys(STANDING) as SoundSlot[]) {
      const k = STANDING[slot]!
      const best = this.nearest(slot, ear, k.far)
      let l = this.stood.get(slot)
      if (!best) { l?.set(0); continue }
      if (!l) this.stood.set(slot, (l = this.sfx.loop(slot, [], { ease: 0.5, ref: k.ref })))
      l.set(k.gain(this.facts), best)
    }
  }

  private hush(): void {
    for (const l of this.ambient) l.set(0)
    for (const l of this.waters) l.set(0)
    for (const l of this.stood.values()) l.set(0)
    this.roof?.set(0)
    for (const l of this.over) l?.set(0)
  }
}
