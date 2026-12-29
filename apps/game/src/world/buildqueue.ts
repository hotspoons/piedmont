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

/** what covers the car already is no nearer than the car: among those, what is quickly built and seen first */
const AFTER = [['street:', 20], ['far-bridge:', 10]] as const

/** what the queue sorts by: the cone's distance, with a road ahead of a house as far away */
export const rankOf = (key: string, dist: number): number => (isRoadUnit(key) ? dist : Math.max(0, dist) + ROAD_FIRST_M + (AFTER.find(([k]) => key.startsWith(k))?.[1] ?? 0))

/** after a jump: how long the builder may take more of a frame, ms, if it is not done before; and how far round the landing a road goes before all else, m */
export const LANDING_MS = 15_000, LANDING_ROAD_M = 160

/**
 * ... and which road comes first then: the one stood on, at the height one stands at, and that way on. `line` is x, y, z
 * every so many metres. The circle round a stretch says too little: at an interchange it covers the eye for thirty of them.
 */
export function landingTurn(line: readonly number[], eye: { x: number; y: number; z: number }, look: { x: number; z: number }): number {
  let best = Infinity
  for (let i = 0; i < line.length; i += 3) {
    const dx = line[i] - eye.x, dz = line[i + 2] - eye.z, on = dx * look.x + dz * look.z, off = Math.abs(dx * look.z - dz * look.x)
    const flat = Math.hypot(dx, dz), level = Math.max(0, Math.abs(line[i + 1] - eye.y) - 6) * 2
    best = Math.min(best, (on > 0 && off < 15 + 0.4 * on ? Math.min(flat, off * 0.5 + on * 0.2) : flat) + level)
  }
  return best
}

/**
 * The slice of a frame `since` ms after a jump: most of it while the road is missing, a good part while its surroundings
 * are. After two seconds one stands on a road and looks round, and 48 ms on top of the frame itself were 10 pictures a
 * second (at an interchange there is always one more road within reach): less of both then.
 */
export const landingSlice = (roadDue: boolean, since: number): number => (since < 2000 ? (roadDue ? 48 : 32) : roadDue ? 32 : 20)

/** a square kilometre and the like: x0, z0, x1, z1 */
export type Box = [number, number, number, number]
/** from a point to the nearest one of a box; 0, 0 inside it */
export const toBox = (b: Box, x: number, z: number): [number, number] => [x < b[0] ? b[0] - x : Math.min(0, b[2] - x), z < b[1] ? b[1] - z : Math.min(0, b[3] - z)]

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
