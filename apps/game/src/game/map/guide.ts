// Leading the player along a way: when it is left, when a new one is asked for, and when it is over.
//
// Pure: it is told where the player is and what time it is, and says what to do. mapcore.ts does the finding.
import { Follow, type Route } from './route'

/** m off the way, and s of that, before a new one is asked for */
export const OFF_M = 30, OFF_S = 2
/** s of driving against it, faster than this (m/s) and at more than about 120 degrees to it, before a new one is asked for */
export const WRONG_S = 2, WRONG_SPEED = 3, WRONG_COS = -0.5
/** s between two searches; each that does not help doubles it, up to the second */
export const AGAIN_S = 2, AGAIN_MOST_S = 16
/** m left of the way when it is over; and how far from there the player goes before they are led again */
export const THERE_M = 25, LEAVES_M = 150
/** m a goal that moves goes before it is looked for anew */
export const GOAL_M = 60
/** s after which "no way" is asked again */
export const NONE_S = 10
/** m from the end of a road beyond which the goal is not at the road */
export const BESIDE_M = 40

export interface Led { x: number; y: number; /** radians counter-clockwise from east */ yaw: number; /** m/s */ speed: number }
type At = { x: number; y: number }

export class Guide {
  follow: Follow | null = null
  /** there is none */
  none = false
  /** at the end of the road, with the goal some way off it: from there it is straight across */
  across = false
  private goal: At | null = null
  private soughtFor: At | null = null
  private soughtAt = -Infinity
  private wait = AGAIN_S
  private offSince = -1
  private wrongSince = -1
  private overAt: At | null = null

  /** where to; null ends it */
  aim(goal: At | null): void {
    this.goal = goal
    if (!goal) { this.follow = this.soughtFor = this.overAt = null; this.none = this.across = false; this.soughtAt = -Infinity; this.wait = AGAIN_S }
  }

  /**
   * Once for every picture; `now` in seconds. 'find': look for a way from here, and answer with `found`. 'there': the
   * goal is reached, and this is said once.
   */
  step(now: number, me: Led): 'find' | 'there' | null {
    const goal = this.goal, f = this.follow
    if (!goal) return null
    if (!this.soughtFor) return this.seek(now)
    if (Math.hypot(goal.x - this.soughtFor.x, goal.y - this.soughtFor.y) > GOAL_M) { this.overAt = null; this.across = false; return now - this.soughtAt >= AGAIN_S ? this.seek(now) : null }
    if (this.overAt) {
      if (Math.hypot(me.x - this.overAt.x, me.y - this.overAt.y) < LEAVES_M) return null
      this.overAt = null
      this.across = false
      return this.seek(now)
    }
    if (!f) return now - this.soughtAt >= (this.none ? NONE_S : this.wait) ? this.seek(now) : null
    f.update(me.x, me.y)
    if (f.route.length - f.along < THERE_M && f.off < OFF_M) {
      this.follow = null
      this.overAt = { x: me.x, y: me.y }
      this.across = f.route.short > BESIDE_M
      return this.across ? null : 'there'
    }
    const off = f.off > OFF_M, wrong = !off && me.speed > WRONG_SPEED && Math.cos(f.heading() - me.yaw) < WRONG_COS
    this.offSince = off ? (this.offSince < 0 ? now : this.offSince) : -1
    this.wrongSince = wrong ? (this.wrongSince < 0 ? now : this.wrongSince) : -1
    if (!off && !wrong) { if (now - this.soughtAt > 10) this.wait = AGAIN_S; return null }
    if ((off && now - this.offSince < OFF_S) || (wrong && now - this.wrongSince < WRONG_S) || now - this.soughtAt < this.wait) return null
    this.wait = Math.min(AGAIN_MOST_S, this.wait * 2)
    return this.seek(now)
  }
  private seek(now: number): 'find' {
    this.soughtAt = now
    this.soughtFor = { ...this.goal! }
    this.offSince = this.wrongSince = -1
    return 'find'
  }
  /** the answer; null: there is no way, and what there was is no longer one */
  found(route: Route | null): void {
    this.follow = route ? new Follow(route) : null
    this.none = !route
    this.across = false
  }
  /** the same way drawn better: they are where they were on it */
  redrawn(route: Route): void { if (this.follow) this.follow = new Follow(route, this.follow.along) }
}
