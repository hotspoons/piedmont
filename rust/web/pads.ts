// A browser's pads, read into the standard layout: 17 buttons and 4 axes, as `Page.pad` takes them. The dead middle of a
// stick and its curve are the engine's (crates/engine/src/input.rs); what a pad's raw numbers mean is the web game's
// (GamepadSource.ts), so that both know the same pads.
import { AXIS_SWEEP, hatDirection, layoutFor } from '@apex/engine/input/GamepadSource'

export type Raw = Pick<Gamepad, 'index' | 'id' | 'mapping' | 'connected'> & { buttons: readonly { value: number; pressed: boolean }[]; axes: readonly number[] }
type Shaken = { index: number; vibrationActuator?: { playEffect?: (how: 'dual-rumble', o: { startDelay: number; duration: number; strongMagnitude: number; weakMagnitude: number }) => Promise<unknown> } | null }
/** `low`, `high`: how far each stick has been; `told`: a trigger's axis has said something; `was`: its numbers when it was last used */
type Known = { low: number[]; high: number[]; told: boolean[]; was: number[]; used: number }

export class Pads {
  private known = new Map<string, Known>()
  private turn = 0
  /** the browser's number of the pad that is read, for whoever shakes it */
  index = -1
  /** the pad that was used last, or the first there is; none: undefined */
  read(all: readonly (Raw | null)[]): Float64Array<ArrayBuffer> | undefined {
    const there = all.filter((p): p is Raw => !!p?.connected).map((p) => ({ p, key: `${p.index}:${p.id}` }))
    for (const k of this.known.keys()) if (!there.some((t) => t.key === k)) this.known.delete(k)
    let best: { p: Raw; k: Known } | undefined
    for (const { p, key } of there) {
      const now = [...p.buttons.map((b) => (b.pressed ? 1 : b.value)), ...p.axes]
      let k = this.known.get(key)
      if (!k) this.known.set(key, (k = { low: [], high: [], told: [false, false], was: now, used: 0 }))
      // (its first report moves every axis from 0 to where it rests: that is nobody's hand)
      const first = k.was.slice(p.buttons.length).every((v) => v === 0)
      if (now.some((v, i) => Math.abs(v - (k.was[i] ?? 0)) > 0.3 && (i < p.buttons.length || !first))) { k.used = ++this.turn; k.was = now }
      else if (first) k.was = now
      if (!best || k.used > best.k.used) best = { p, k }
    }
    // every pad's sticks are followed, so that one that is taken up again is known at once
    const read = there.map(({ p, key }) => [p, one(p, this.known.get(key)!)] as const)
    this.index = best?.p.index ?? -1
    return read.find((r) => r[0] === best?.p)?.[1]
  }
  /** Shakes it for `ms`: the heavy motor and the light one, 0 to 1. Not every browser can, nor every pad: then nothing happens. */
  shake(all: readonly (Shaken | null)[], [strongMagnitude, weakMagnitude, duration]: ArrayLike<number> & Iterable<number>) {
    const a = all.find((p) => p?.index === this.index)?.vibrationActuator
    try { void a?.playEffect?.('dual-rumble', { startDelay: 0, duration, strongMagnitude, weakMagnitude })?.catch(() => {}) } catch { /* then not */ }
  }
}
/** The pad between two pictures. It is read far more often than pictures are drawn, and a button that went down is down in the next
 * picture however short that was; one that was let go and pressed again is up in one picture and down in the one after. */
export class Between {
  private now: Float64Array<ArrayBuffer> | undefined
  private rose = new Float64Array(17)
  private fell = new Array<boolean>(17).fill(false)
  private gave = new Array<boolean>(17).fill(false)
  /** how it is at this moment; none: there is none */
  note(p: Float64Array<ArrayBuffer> | undefined) {
    if (!p) { this.hush(); this.now = undefined; return }
    for (let i = 0; i < 17; i++) {
      const on = p[i] > 0.5, was = (this.now?.[i] ?? 0) > 0.5
      if (on) { if (!was || this.rose[i]) this.rose[i] = Math.max(this.rose[i], p[i]) } else if (was) this.fell[i] = true
    }
    this.now = p
  }
  /** nobody means what was pressed until now */
  hush() { this.rose.fill(0); this.fell.fill(false); this.gave.fill(false); this.now?.fill(0) }
  /** once a picture: how it is for that one */
  take(): Float64Array<ArrayBuffer> | undefined {
    if (!this.now) return undefined
    const out = this.now.slice()
    for (let i = 0; i < 17; i++) {
      if (this.gave[i] && this.fell[i]) { if (this.rose[i]) out[i] = 0 }
      else if (this.rose[i]) { out[i] = Math.max(out[i], this.rose[i]); this.rose[i] = 0 }
      this.fell[i] = false
      this.gave[i] = out[i] > 0.5
    }
    return out
  }
}
function one(p: Raw, k: Known): Float64Array<ArrayBuffer> {
  const out = new Float64Array(21), l = layoutFor(p)
  l.buttons.forEach((r, i) => { const b = p.buttons[r]; if (b && i < 17) out[i] = b.value > 0 ? b.value : +b.pressed })
  // a trigger that is an axis: -1 at rest, 1 pulled; until the pad's first report the browser says 0, which would be half of it
  l.triggers.forEach((r, i) => {
    const v = p.axes[r]
    if (v === undefined || !Number.isFinite(v)) return
    if (v !== 0) k.told[i] = true
    if (k.told[i]) out[6 + i] = Math.min(1, Math.max(0, (v + 1) / 2))
  })
  const d = l.hat >= 0 ? hatDirection(p.axes[l.hat] ?? NaN) : -1
  if (d >= 0) [d === 7 || d <= 1, d >= 3 && d <= 5, d >= 5, d >= 1 && d <= 3].forEach((on, i) => { if (on) out[12 + i] = 1 })
  // a stick counts once it has moved, so that one that rests anywhere drives nothing by itself
  l.axes.forEach((r, i) => {
    const raw = p.axes[r] ?? 0, v = Math.abs(raw) <= 1.05 ? raw : 0
    k.low[i] = Math.min(k.low[i] ?? v, v)
    k.high[i] = Math.max(k.high[i] ?? v, v)
    if (k.high[i] - k.low[i] >= AXIS_SWEEP) out[17 + i] = Math.min(1, Math.max(-1, v))
  })
  return out
}
