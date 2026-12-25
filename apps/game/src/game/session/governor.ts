// Display ▸ Detail ▸ auto: which level a machine starts at, and holding its frame rate from there.
//
// One game has to run on a phone and use everything a desktop has. The levels (detail.ts) say
// what each class of machine draws; nothing chose between them, so a phone booted at `ultra`.
// `auto` starts from what the browser will say about the machine and lets the clock decide the
// rest: the Governor watches the time between frames and trades RESOLUTION for frame rate, a step
// at a time, and only when resolution has run out does it ask for a lower level.
//
// The time between frames is locked to the display, so it says when there is too much work and
// never how much room is left. Going back up is therefore a trial: after a steady spell it takes
// one step, and if that costs frames it takes it back and waits twice as long before the next.
import type { Detail } from './detail'

export interface Machine {
  /** a finger, not a mouse */
  coarse: boolean
  /** the short side of the screen, CSS pixels */
  short: number
  /** the GPU's own name, when the browser gives it */
  gpu: string
}

export function startingDetail(m: Machine): Detail {
  if (/swiftshader|llvmpipe|software/i.test(m.gpu)) return 'low'
  if (m.coarse) return m.short < 600 ? 'low' : 'medium'
  if (/apple m\d+ (pro|max|ultra)|rtx|radeon rx [67]\d{3}|radeon rx 9/i.test(m.gpu)) return 'ultra'
  if (/apple m\d|gtx 1[06]|radeon rx|arc/i.test(m.gpu)) return 'high'
  if (/intel|iris|uhd|hd graphics|adreno|mali|powervr/i.test(m.gpu)) return 'medium'
  return 'high'
}

const STEP = 0.1
export const MIN_SCALE = 0.5

export class Governor {
  /** what the level's own render scale is multiplied by */
  scale = 1
  /** true once resolution has run out and the frame is still late */
  wantsLower = false
  readonly budgetMs: number
  private times: number[] = []
  private late = 0
  private steady = 0
  private wait = 8
  /** seconds since a step up that has not proved itself */
  private trial = -1

  /** @param budgetMs the frame time to hold: 60 a second on anything, 30 on a phone that cannot */
  constructor(budgetMs = 1000 / 60) { this.budgetMs = budgetMs }

  reset(): void {
    this.scale = 1
    this.wantsLower = false
    this.times.length = 0
    this.late = this.steady = 0
    this.wait = 8
    this.trial = -1
  }

  /** One frame's real interval, ms. Answers true when `scale` changed. */
  frame(ms: number): boolean {
    // a tab that was away, a level loading: not the renderer's doing
    if (!(ms > 0) || ms > 250) { this.times.length = 0; return false }
    this.times.push(ms)
    if (this.times.length < 45) return false
    const span = this.times.reduce((a, b) => a + b, 0) / 1000
    const sorted = [...this.times].sort((a, b) => a - b)
    const typical = sorted[sorted.length >> 1]
    this.times.length = 0
    // a quarter over the budget is a missed refresh more often than not
    if (typical > this.budgetMs * 1.25) {
      this.steady = 0
      this.late += span
      if (this.trial >= 0) {
        // the step up did not hold: back, and be slower to try again
        this.trial = -1
        this.wait = Math.min(240, this.wait * 2)
        return this.set(this.scale - STEP)
      }
      if (this.late < 1.2) return false
      this.late = 0
      if (this.scale <= MIN_SCALE + 1e-6) { this.wantsLower = true; return false }
      // far over: do not take ten seconds to get there
      return this.set(this.scale - (typical > this.budgetMs * 1.8 ? 2 * STEP : STEP))
    }
    this.late = 0
    this.steady += span
    if (this.trial >= 0) {
      this.trial += span
      if (this.trial > 4) { this.trial = -1; this.steady = 0 }
      return false
    }
    if (this.scale < 1 && this.steady > this.wait) {
      this.steady = 0
      this.trial = 0
      return this.set(this.scale + STEP)
    }
    return false
  }

  private set(v: number): boolean {
    const next = Math.round(Math.min(1, Math.max(MIN_SCALE, v)) * 100) / 100
    if (next === this.scale) return false
    this.scale = next
    return true
  }
}
