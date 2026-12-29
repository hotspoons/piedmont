// What a traffic light shows, and when. One rule for the lit lenses (intersections.ts) and for the people who
// stop at them (game/traffic/network.ts): two clocks would be a car running a red the player can see. PURE.
import * as T from '../tuning'

export interface SignalPhase { arms: number[]; green_s: number; amber_s: number; all_red_s: number; superior?: boolean }
export interface SignalPlan { phases: SignalPhase[]; cycle: number; offset: number }

/** seconds on the controllers' clock: wall time x SIGNAL_RATE, set by whoever draws the lenses */
export const signalClock = { now: 0 }

/** stable small offset per junction, so they do not all switch together */
function hashOffset(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100000) / 100000
}

/** the plan of one junction, null where nothing cycles. Durations are knobs: the bake's numbers are a default */
export function signalPlan(x: { id: string; control: string; phases?: { arms: number[]; superior?: boolean }[] | null }): SignalPlan | null {
  if (x.control !== 'signals' || !x.phases?.length) return null
  const phases = x.phases.map((p) => ({
    arms: p.arms,
    green_s: x.phases!.length > 2 ? T.SIGNAL_GREEN_RR : p.superior ? T.SIGNAL_GREEN_MAJOR : T.SIGNAL_GREEN_MINOR,
    amber_s: T.SIGNAL_AMBER,
    all_red_s: T.SIGNAL_ALL_RED,
    superior: p.superior,
  }))
  const cycle = phases.reduce((s, p) => s + p.green_s + p.amber_s + p.all_red_s, 0)
  return cycle > 0 ? { phases, cycle, offset: hashOffset(x.id) * cycle } : null
}

/** which phase has the clock, and what its own arms are shown; every other arm is red */
export function signalAt(plan: SignalPlan, now: number): { phase: number; light: 'green' | 'amber' | 'red' } {
  let u = (((now + plan.offset) % plan.cycle) + plan.cycle) % plan.cycle
  for (let i = 0; i < plan.phases.length; i++) {
    const p = plan.phases[i], span = p.green_s + p.amber_s + p.all_red_s
    if (u < span) return { phase: i, light: u < p.green_s ? 'green' : u < p.green_s + p.amber_s ? 'amber' : 'red' }
    u -= span
  }
  return { phase: 0, light: 'red' }
}
