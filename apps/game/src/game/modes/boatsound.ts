// What a boat sounds like: its engine, the water going by it, and the blade going in.
//
// Made here rather than recorded. The engine is one firing cycle and its harmonics, uneven from stroke to stroke as
// a two- or four-stroke at idle is, looped and played faster as it is worked harder; the water is noise with the top
// taken off it. Both are quiet when there is nothing for them to do, so the loops are made once a boat and kept.
import type { Sfx, SynthLoop } from '../audio/sfx'
import type { ModeState } from './motion'
import type { BoatSpec } from './registry'

type Samples = Float32Array<ArrayBuffer>
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** noise anybody can have again: a loop has to end as it began */
function noise(n: number, seed: number): Samples {
  const out = new Float32Array(n)
  let s = seed >>> 0 || 1
  for (let i = 0; i < n; i++) { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; out[i] = s / 2147483648 - 1 }
  return out
}
/** the top off it: `k` is how much of each new sample gets through. Twice round, so the ends meet */
function dull(a: Samples, k: number): Samples {
  let y = 0
  for (let turn = 0; turn < 2; turn++) for (let i = 0; i < a.length; i++) { y += (a[i] - y) * k; if (turn) a[i] = y }
  return a
}
function level(a: Samples, peak: number): Samples {
  let most = 1e-6
  for (const v of a) most = Math.max(most, Math.abs(v))
  for (let i = 0; i < a.length; i++) a[i] *= peak / most
  return a
}

/** two seconds of an engine that fires `hum` times a second */
export function engineLoop(hum: number, rate: number): Samples {
  const n = rate * 2, fires = Math.round(hum) * 2, out = new Float32Array(n), hiss = dull(noise(n, 77), 0.25), uneven = noise(fires, 5)
  for (let i = 0; i < n; i++) {
    const at = (i / n) * fires, k = Math.floor(at), p = at - k, amp = 0.82 + 0.18 * uneven[k]
    // the bang and its ring in the pipe, and the whine of what it drives
    const bang = Math.exp(-p * 7) * Math.sin(p * Math.PI * 2 * 2) + 0.55 * Math.sin(p * Math.PI * 2) + 0.22 * Math.sin(p * Math.PI * 6 + 0.7)
    out[i] = amp * bang + hiss[i] * (0.5 * Math.exp(-p * 5) + 0.12) + 0.05 * Math.sin(at * Math.PI * 2 * 5.5)
  }
  return level(dull(out, 0.35), 0.8)
}
/** two seconds of water going past a hull */
export function rushLoop(rate: number): Samples {
  const n = rate * 2, low = dull(noise(n, 11), 0.05), high = dull(noise(n, 23), 0.3), out = new Float32Array(n)
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; out[i] = low[i] * 2.4 * (1 + 0.25 * Math.sin(t * 3)) + high[i] * 0.45 * (1 + 0.35 * Math.sin(t * 5 + 1)) }
  return level(out, 0.7)
}
/** one blade into the water and out of it */
export function dipSound(rate: number, seed: number): Samples {
  const n = Math.round(rate * 0.55), a = noise(n, seed), out = new Float32Array(n)
  let y = 0, z = 0
  for (let i = 0; i < n; i++) {
    const t = i / rate, k = 0.22 * Math.exp(-t * 7) + 0.03
    y += (a[i] - y) * k; z += (y - z) * 0.4
    const glug = Math.sin(2 * Math.PI * (210 + 340 * t) * t) * Math.exp(-(((t - 0.16) / 0.05) ** 2)) * 0.22
    out[i] = (z * 1.6 * Math.min(1, t * 60) * Math.exp(-t * 7) + glug) * Math.min(1, (n - i) / (rate * 0.05))
  }
  return level(out, 0.6)
}

export class BoatSound {
  private readonly sfx: Sfx
  private engine: { hum: number; loop: SynthLoop } | null = null
  private rush: SynthLoop | null = null
  private revs = 0
  private beat = 0
  constructor(sfx: Sfx) { this.sfx = sfx }

  /** once a frame; null when nobody is on one, or it is paused */
  tick(dt: number, boat: { s: ModeState; m: BoatSpec } | null): void {
    if (!boat) {
      this.revs = 0
      this.engine?.loop.set(0, 1)
      this.rush?.set(0, 1)
      return
    }
    const { s, m } = boat, fast = clamp01(Math.abs(s.speed) / m.top)
    if (m.hum) {
      if (this.engine?.hum !== m.hum) {
        this.engine?.loop.stop()
        const hum = m.hum
        this.engine = { hum, loop: this.sfx.synth((r) => engineLoop(hum, r)) }
      }
      // out of the water there is nothing to hold it back
      const want = clamp01(0.12 + s.effort * 0.45 + fast * 0.42) + (s.grounded ? 0 : 0.3 * s.effort)
      this.revs += (want - this.revs) * Math.min(1, dt * 4)
      this.engine.loop.set(0.16 + 0.34 * clamp01(this.revs), 0.42 + 0.85 * this.revs, s.at)
    } else this.engine?.loop.set(0, 1)
    this.rush ??= this.sfx.synth(rushLoop)
    this.rush.set(s.grounded ? (m.strokes ? 0.1 : 0.55) * clamp01(Math.abs(s.speed) / (m.strokes ? m.top : 14)) : 0, 0.75 + 0.4 * fast, s.at)
    // a paddle goes in twice a cycle, once a side; two oars go in together
    if (m.strokes) {
      const beat = Math.floor(s.phase * (m.oars ? 1 : 2))
      if (beat !== this.beat && s.effort > 0) this.sfx.sound((r) => dipSound(r, 1 + (beat & 1023)), { at: s.at, gain: 0.32, ref: 4 })
      this.beat = beat
    }
  }
}
