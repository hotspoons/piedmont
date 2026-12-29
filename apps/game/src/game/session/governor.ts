// Display ▸ Detail ▸ auto: which level a machine starts at, and holding its frame rate from there.
//
// One game has to run on a phone and use everything a desktop has. The levels (detail.ts) say
// what each class of machine draws; nothing chose between them, so a phone booted at `ultra`.
// `auto` starts from what the browser will say about the machine and lets the clock decide the
// rest: the Governor watches the time between frames and trades RESOLUTION for frame rate, a step
// at a time, and only when resolution has run out does it take a lower level.
//
// The time between frames is locked to the display, so it says when there is too much work and
// never how much room is left. Going back up is therefore a trial: after a steady spell it takes
// one step, and if that costs frames it takes it back and waits twice as long before the next.
//
// LATE IS NOT ALWAYS OURS. A browser or a Mac left alone slows the display itself to 30 a second,
// and no amount of blur buys that back. Rich, 2026-12-26: an hour away, and the game had gone to
// `low` at 35% resolution and stayed there until a refresh. So when everything has been given up
// and the frame is no shorter for it, all of it is handed back and nothing more is tried until the
// frame rate changes; and a level that was given up is climbed back to, as resolution is.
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
/** first wait before a step up, and the longest, s */
const WAIT = 8
const WAIT_MAX = 240
/** a new level rebuilds shadows, grass and models: frames not judged after one, s */
const SETTLE = 3
/** giving everything up must shorten the frame at least this much, or the work was not the reason */
const HELPED = 0.9

export class Governor {
  /** what the level's own render scale is multiplied by */
  scale = 1
  /** how many levels below the one the machine started at */
  drop = 0
  /** true when nothing given up made the frame shorter: the wait is the browser's, not the work's */
  helpless = false
  /** how many levels there are below the starting one */
  maxDrop: number
  readonly budgetMs: number
  private times: number[] = []
  private late = 0
  private steady = 0
  private wait = WAIT
  /** seconds since a step up that has not proved itself */
  private trial = -1
  /** where that step was taken from */
  private from = { scale: 1, drop: 0 }
  private settle = 0
  /** the frame time when the first thing was given up; what giving up is judged against */
  private before = 0

  /** @param budgetMs the frame time to hold: 60 a second on anything, 30 on a phone that cannot */
  constructor(budgetMs = 1000 / 60, maxDrop = 0) {
    this.budgetMs = budgetMs
    this.maxDrop = maxDrop
  }

  reset(): void {
    this.scale = 1
    this.drop = 0
    this.helpless = false
    this.before = 0
    this.settle = 0
    this.times.length = 0
    this.late = this.steady = 0
    this.wait = WAIT
    this.trial = -1
  }

  /** The player came back to the window: what the machine could not do while it was idle is no guide. */
  back(): void {
    this.wait = WAIT
    this.late = 0
    this.times.length = 0
  }

  /** One frame's real interval, ms. Answers true when `scale` or `drop` changed. */
  frame(ms: number): boolean {
    // a tab that was away, a level loading: not the renderer's doing
    if (!(ms > 0) || ms > 250) { this.times.length = 0; return false }
    if (this.settle > 0) { this.settle -= ms / 1000; return false }
    this.times.push(ms)
    if (this.times.length < 45) return false
    const span = this.times.reduce((a, b) => a + b, 0) / 1000
    const sorted = [...this.times].sort((a, b) => a - b)
    const typical = sorted[sorted.length >> 1]
    this.times.length = 0
    // a quarter over the budget is a missed refresh more often than not
    return typical > this.budgetMs * 1.25 ? this.tooLate(typical, span) : this.inTime(span)
  }

  private tooLate(typical: number, span: number): boolean {
    this.steady = 0
    if (this.helpless) {
      if (typical < this.before * 1.3) return false
      // later still than when nothing helped: there is real work now, so look again
      this.helpless = false
      this.before = 0
    }
    this.late += span
    if (this.trial >= 0) {
      // the step up did not hold: back, and be slower to try again
      this.trial = -1
      this.late = 0
      this.wait = Math.min(WAIT_MAX, this.wait * 2)
      return this.set(this.from.scale, this.from.drop)
    }
    if (this.late < 1.2) return false
    this.late = 0
    if (this.scale === 1 && this.drop === 0) this.before = typical
    if (this.scale > MIN_SCALE + 1e-6) {
      // far over: do not take ten seconds to get there
      return this.set(this.scale - (typical > this.budgetMs * 1.8 ? 2 * STEP : STEP), this.drop)
    }
    if (this.drop < this.maxDrop) return this.set(1, this.drop + 1)
    if (typical < this.before * HELPED) return false
    this.helpless = true
    return this.set(1, 0)
  }

  private inTime(span: number): boolean {
    this.late = 0
    this.helpless = false
    this.steady += span
    if (this.trial >= 0) {
      this.trial += span
      // it held: the next step need not wait for the ones that failed before it
      if (this.trial > 4) { this.trial = -1; this.steady = 0; this.wait = WAIT }
      return false
    }
    if (this.steady <= this.wait || (this.scale === 1 && this.drop === 0)) return false
    this.steady = 0
    this.trial = 0
    this.from = { scale: this.scale, drop: this.drop }
    return this.scale < 1 ? this.set(this.scale + STEP, this.drop) : this.set(1, this.drop - 1)
  }

  private set(v: number, drop: number): boolean {
    const next = Math.round(Math.min(1, Math.max(MIN_SCALE, v)) * 100) / 100
    if (next === this.scale && drop === this.drop) return false
    if (drop !== this.drop) this.settle = SETTLE
    this.scale = next
    this.drop = drop
    return true
  }
}
