// A frame budget for work that used to be done all at once.
//
// Building crofton-triangle takes about 14 seconds of main-thread work, and every bit of it ran
// inside one call stack — so the browser did not freeze for fourteen seconds spread thin, it froze
// in TWO frames of 8.4 s and 4.7 s (measured through the dev bridge on Rich's machine, which is
// the only place a real frame time exists). Nothing painted, the tab was unresponsive, and the
// progress messages `status()` writes could not reach the screen because the screen never updated.
//
// The total work is the same either way. What changes is whether it is delivered in slices the
// browser can paint between. A `Budget` hands out time: you call `await b.tick()` in a loop, it
// returns immediately while this frame still has room, and yields to the next frame when it does
// not. The loop stays readable and the page stays alive.
//
// One thing the budget must NOT do is block on a frame that is not coming: see `nextSlice` and
// the hidden-tab check in `tick`.
//
// This is also the floor that tiled streaming is built on. A tile system is exactly this — build a
// bounded amount per frame, nearest first — plus a wanted set and eviction. There is no point
// adding those on top of a builder that cannot be interrupted.

import { streamScale } from './streamscale'
import { isBackgrounded } from './pageactive'

/**
 * Main-thread time the budgeted builders spent since the frame loop last read this. A slice yields
 * on requestAnimationFrame, so the work resumes as a microtask inside the next frame's task — after
 * the frame's own callback, where no frame-CPU clock sees it. The frame governor adds it to the
 * frame's cost (main.ts), or the pump could run 6 ms slices on top of a full frame for ever and the
 * governor would call the frame fine.
 */
export const sliceStats = { ms: 0, slices: 0 }

/**
 * How the yield happens: a frame if one is actually coming, otherwise a macrotask.
 *
 * `requestAnimationFrame` DOES NOT FIRE in a background tab. Browsers pause it entirely, so a
 * budgeted build that yields on it stops dead the moment the tab loses focus and never resumes —
 * the page stays responsive, nothing is spinning, and the progress readout sits on whatever it
 * last printed. crofton-triangle sat at "grading 1/427 streets" indefinitely on Rich's machine
 * while building fine headless, and it took a visibility check to see why: the tab was simply not
 * in front. The same happens with an occluded window or a sleeping monitor.
 *
 * So: a macrotask when the document is hidden, and even when it is visible, race the frame
 * against a timer. A build must never depend on a frame that may not come.
 */
const afterFrame: (() => void)[] = []
const wake = new MessageChannel()
wake.port1.onmessage = () => { for (const f of afterFrame.splice(0)) f() }
;(wake.port1 as { unref?: () => void }).unref?.() // node, under test: an open port keeps the process alive
/**
 * One frame's worth of work, shared by budgets that follow or interrupt one another. Each with a slice of its own,
 * three short pieces and the one they interrupted took four slices of the same frame: 180 ms of it, where 48 were meant.
 */
export class Turn {
  private ms = 0
  private at = -Infinity
  /** ms of this frame's share that are gone. Nothing booked for a while: frames have passed that nobody waited for */
  spent(now: number): number { return now - this.at > 50 ? 0 : this.ms }
  add(ms: number, now: number): void { this.ms = this.spent(now - ms) + ms; this.at = now }
  /** a new frame */
  renew(): void { this.ms = 0 }
}
const nextSlice = (turn?: Turn | null): Promise<void> => {
  if (typeof requestAnimationFrame !== 'function') return new Promise((r) => setTimeout(() => { turn?.renew(); r() }, 0))
  return new Promise((r) => {
    let done = false
    const fin = () => {
      if (done) return
      done = true
      turn?.renew()
      r()
    }
    // after the frame, not in it: a slice run inside the frame's own task holds the picture back from
    // the graphics card, and the two then wait for each other instead of working side by side
    requestAnimationFrame(() => { afterFrame.push(fin); wake.port2.postMessage(0) })
    // only bites if rAF is not coming; a visible tab resolves on the frame, as intended
    setTimeout(fin, 100)
  })
}

export interface BudgetStats {
  /** main-thread time the work itself took, summed over its slices, ms */
  workMs: number
  /** how many times the work yielded back to the browser */
  yields: number
  /** total wall-clock across the whole budgeted run, ms */
  elapsedMs: number
  /** the longest single slice that ran without yielding, ms — the worst frame this caused */
  worstSliceMs: number
}

/** for a probe (probes/lateness.mjs): told of every slice over 12 ms, with the stack where it began and where it gave way */
export const sliceWatch: { on: ((ms: number, from: string, to: string) => void) | null } = { on: null }

export class Budget {
  private sliceMs: number | (() => number)
  private turn: Turn | null
  /** run after each yield, before the work goes on: where a road that is due gets in */
  between: (() => Promise<void>) | null = null
  private sliceStart = performance.now()
  private sliceFrom = ''
  private started = performance.now()
  private onProgress?: (done: number, total: number) => void
  private done = 0
  private total = 0
  readonly stats: BudgetStats = { workMs: 0, yields: 0, elapsedMs: 0, worstSliceMs: 0 }

  /** @param sliceMs how long to work before handing the frame back; a function is asked each time and is not scaled; `turn`: shared with the budgets before and after it */
  constructor(sliceMs: number | (() => number) = 8, turn: Turn | null = null) {
    this.sliceMs = sliceMs
    this.turn = turn
  }

  /** optional: drives a progress readout, called at most once per yield */
  track(total: number, onProgress?: (done: number, total: number) => void) {
    this.total = total
    this.done = 0
    this.onProgress = onProgress
  }

  /**
   * Yield if this frame's slice is spent. `n` is how many items were completed since the last
   * call, purely for the progress readout.
   *
   * Call it in the loop body, not around the loop — the point is to interrupt work that is
   * already long, and a check that only runs between whole phases interrupts nothing.
   */
  async tick(n = 1): Promise<void> {
    this.done += n
    const now = performance.now()
    const slice = now - this.sliceStart
    // the frame governor's share (streamscale.ts): a slice shrinks while the frame is over budget
    if (slice + (this.turn?.spent(this.sliceStart) ?? 0) < (typeof this.sliceMs === 'function' ? this.sliceMs() : this.sliceMs * streamScale)) return
    // A HIDDEN TAB HAS NO FRAMES TO PROTECT. requestAnimationFrame is paused outright there, and
    // setTimeout is clamped to about 1 Hz, so yielding costs a second an item and a 427-branch
    // build never finishes — measured crawling 1 -> 46 of 427 in a minute before this check, and
    // stopped dead before that when the yield was rAF alone. The whole point of the budget is to
    // let the browser paint between slices; where it is not painting, just get on with it.
    // (and a page that reports "visible" but paints nothing — reloaded into a background window —
    // is the same: pageactive.ts watches for frames that stopped coming, every couple of seconds)
    if (isBackgrounded()) {
      this.sliceStart = now
      return
    }
    this.book(slice)
    const here = sliceWatch.on ? new Error().stack ?? '' : ''
    sliceStats.ms += slice
    sliceStats.slices++
    this.stats.yields++
    this.onProgress?.(this.done, this.total)
    await nextSlice(this.turn)
    if (this.between) await this.between()
    this.sliceFrom = here
    this.sliceStart = performance.now()
  }

  /**
   * Wait for something done elsewhere: a worker's answer, a file. Nothing of the frame is spent meanwhile, so it
   * is not part of a slice. An answer that is there already is no new frame: what a `turn` has spent stays spent.
   */
  async waiting<R>(p: Promise<R> | R): Promise<R> {
    this.book(performance.now() - this.sliceStart, 'waiting')
    try { return await p } finally { this.sliceFrom = sliceWatch.on ? new Error().stack ?? '' : ''; this.sliceStart = performance.now() }
  }
  private book(slice: number, why = ''): void {
    if (sliceWatch.on && slice > 12) sliceWatch.on(slice, this.sliceFrom, `${why}\n${new Error().stack ?? ''}`)
    if (slice > this.stats.worstSliceMs) this.stats.worstSliceMs = slice
    this.stats.workMs += slice
    this.turn?.add(slice, performance.now())
  }

  /** close the books — `stats.elapsedMs` is wall clock including the time spent yielded */
  finish(): BudgetStats {
    this.book(performance.now() - this.sliceStart, 'end')
    this.stats.elapsedMs = Math.round(performance.now() - this.started)
    this.stats.worstSliceMs = Math.round(this.stats.worstSliceMs)
    return this.stats
  }
}

/**
 * Run a budgeted pass over a list. The common shape: build 427 of something without freezing.
 *
 * Returns the results in order, so it is a drop-in for `list.map(fn)` that yields.
 */
export async function mapBudgeted<T, R>(
  items: readonly T[],
  fn: (item: T, i: number) => R,
  sliceMs = 8,
  onProgress?: (done: number, total: number) => void,
): Promise<R[]> {
  const b = new Budget(sliceMs)
  b.track(items.length, onProgress)
  const out: R[] = new Array(items.length)
  for (let i = 0; i < items.length; i++) {
    out[i] = fn(items[i], i)
    await b.tick()
  }
  b.finish()
  return out
}

/**
 * Work written once, run two ways: a generator that yields where it may be interrupted.
 *
 * `drain` runs it to its end (tests, load); `paced` gives the frame back between steps. Something that
 * builds a square kilometre in one call is a stall however quick its parts are: a cell's car parks held
 * the frame for two and a half seconds.
 */
export function drain<T>(g: Generator<void, T>): T {
  for (;;) { const r = g.next(); if (r.done) return r.value }
}
export async function paced<T>(g: Generator<void, T>, tick: () => Promise<void>): Promise<T> {
  for (;;) { const r = g.next(); if (r.done) return r.value; await tick() }
}
