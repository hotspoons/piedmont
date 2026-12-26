// WHAT THE WORLD BUILDER DOES NEXT, AND FOR HOW LONG.
//
// The world is built in units, one at a time (scene.ts, `pump`). Driven flat out on MD 424 at the ultra
// detail the car was on bare grass for a mile (2026-12-26): one unit, the street furniture of the town
// centre, held the queue for 46 s, and the road under the wheels stood behind it. It was not even
// work: a unit was given 1.8 ms of a 33 ms frame of which 17 lay idle. So:
//
// - a road comes before what stands beside it, and does not wait for it to finish;
// - a slice takes the time the frame leaves idle, and more than that when a road is missing.
//
// Pure: no THREE, no tuning import.

/** the units that put a road in the world or lay its asphalt */
export const isRoadUnit = (key: string): boolean => /^(spine|branch)/.test(key)

/** how much nearer a road counts than anything else, m */
export const ROAD_FIRST_M = 150
/** a road this near (as the travel cone measures it, so all the way ahead at speed) cannot wait, m */
export const ROAD_DUE_M = 40

/** what the queue sorts by: the cone's distance, with a road ahead of a house as far away */
export const rankOf = (key: string, dist: number): number => (isRoadUnit(key) ? dist : dist + ROAD_FIRST_M)

/** left for the browser itself out of a frame, ms */
const BROWSER_MS = 3
/** no slice is longer than this, however idle the frame: a key press waits behind it */
const LONGEST_MS = 16
/** a slice while a road is due, whatever the frame has left */
const DUE_MS = 12

/**
 * How long the builder may run this frame. `floor` is what it always gets (the knob, scaled by the
 * frame governor), `idle` what the last frames left unused.
 */
export function sliceFor(floor: number, idle: number, roadDue: boolean): number {
  return Math.max(floor, Math.min(LONGEST_MS, idle - BROWSER_MS), roadDue ? DUE_MS : 0)
}

/** the time a frame leaves idle, eased: `gap` from one frame to the next, `own` the game's work in it without the builders' */
export function easeIdle(was: number, gap: number, own: number): number {
  const now = Math.max(0, Math.min(100, gap) - own)
  return was + (now - was) * (now < was ? 0.3 : 0.1)
}
