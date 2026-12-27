// What a fight looks like: the act somebody is in, as the bend of their joints.
//
// Pure: a `Pose` is the one the walker's figure already takes (game/modes/figures.ts), so the player
// and everybody else fight with the same body they walk with. A blow is three poses, drawn back,
// thrown and home again, and the time in the act says how far between them it is.
import type { Pose } from '../modes/figures'
import type { Fighter, FightRules } from './fight'
import { points } from './held'

type Full = Required<Omit<Pose, 'head'>> & { head: number }
const full = (p: Pose): Full => ({ hips: 0, lean: 0, legL: [0, 0], legR: [0, 0], armL: [0, 0.1], armR: [0, 0.1], out: 0.08, astride: 0.02, twist: 0, head: 0, ...p })
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const two = (a: [number, number], b: [number, number], k: number): [number, number] => [mix(a[0], b[0], k), mix(a[1], b[1], k)]
export function blend(a: Pose, b: Pose, k: number): Pose {
  const p = full(a), q = full(b)
  return {
    hips: mix(p.hips, q.hips, k), lean: mix(p.lean, q.lean, k), out: mix(p.out, q.out, k), astride: mix(p.astride, q.astride, k), twist: mix(p.twist, q.twist, k), head: mix(p.head, q.head, k),
    legL: two(p.legL, q.legL, k), legR: two(p.legR, q.legR, k), armL: two(p.armL, q.armL, k), armR: two(p.armR, q.armR, k),
  }
}

const STANCE: Pose = { hips: -0.05, lean: 0.12, legL: [0.32, 0.3], legR: [-0.22, 0.38], armL: [0.95, 1.55], armR: [0.7, 1.95], out: 0.16, astride: 0.1, twist: 0.18 }
const JAB: [Pose, Pose] = [
  { ...STANCE, armL: [0.6, 2.1], twist: 0.35 },
  { ...STANCE, armL: [1.42, 0.08], armR: [0.7, 2.1], lean: 0.2, twist: -0.3, legL: [0.45, 0.35] },
]
const CROSS: [Pose, Pose] = [
  { ...STANCE, armR: [0.2, 2.2], twist: 0.5 },
  { ...STANCE, armR: [1.48, 0.05], armL: [0.75, 2.05], lean: 0.26, twist: 0.62, legR: [-0.4, 0.2] },
]
const KICK: [Pose, Pose] = [
  { ...STANCE, legR: [0.7, 1.7], legL: [0, 0.2], lean: -0.05, armL: [0.8, 1.6], armR: [0.3, 1.5] },
  { ...STANCE, legR: [1.45, 0.1], legL: [-0.08, 0.15], lean: -0.32, armL: [0.5, 1.5], armR: [-0.3, 1.1], hips: 0.02 },
]
const SMASH: [Pose, Pose] = [
  { ...STANCE, armR: [-1.15, 1.5], armL: [1.1, 0.9], lean: -0.12, twist: 0.75, hips: -0.08, legR: [-0.42, 0.5] },
  { ...STANCE, armR: [1.6, 0.35], armL: [-0.1, 1.6], lean: 0.5, twist: -0.75, hips: -0.12, legL: [0.62, 0.7], legR: [-0.62, 0.3] },
]
const GUARD: Pose = { ...STANCE, armL: [1.45, 2.05], armR: [1.35, 2.15], out: -0.05, lean: 0.2, hips: -0.1, head: -0.15 }
const DUCK: Pose = { hips: -0.3, lean: 0.55, legL: [0.95, 1.5], legR: [-0.1, 1.25], armL: [0.7, 1.7], armR: [0.5, 1.8], out: 0.3, astride: 0.25, twist: 0.2 }
const REEL: Pose = { hips: -0.04, lean: -0.38, legL: [0.42, 0.35], legR: [-0.35, 0.55], armL: [0.55, 0.7], armR: [-0.25, 0.9], out: 0.5, twist: -0.35, head: 0.3 }
/** a hand held out: something thrown from it, a short gun in it; and a long one held in both */
const CAST: Pose = { ...STANCE, armR: [1.62, 0.06], armL: [0.55, 1.2], twist: 0.3, lean: 0.16 }
const POINT: Pose = { ...STANCE, armR: [1.5, 0.05], armL: [1.32, 0.42], out: -0.12, twist: 0.08, lean: 0.06 }
const LEVEL: Pose = { ...STANCE, armR: [0.5, 1.05], armL: [1.12, 0.45], out: -0.02, twist: 0.5, lean: 0.08 }
const LIE: Pose = { legL: [0.12, 0.25], legR: [-0.04, 0.1], armL: [0.35, 0.4], armR: [-0.1, 0.35], out: 0.75, astride: 0.18, lean: -0.02 }
const KNEEL: Pose = { hips: -0.42, lean: 0.5, legL: [1.5, 1.9], legR: [0.05, 1.75], armL: [0.9, 0.5], armR: [0.6, 0.7], out: 0.25 }

const smooth = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k) }

/** legs for a body that walks with its hands up */
export function step(phase: number, amount: number): Pick<Pose, 'legL' | 'legR' | 'hips'> {
  const leg = (p: number): [number, number] => [Math.sin(p) * 0.5 * amount, 0.12 + Math.max(0, Math.cos(p)) * 0.8 * amount]
  const a = phase * Math.PI * 2
  return { legL: leg(a), legR: leg(a + Math.PI), hips: -0.05 }
}

export interface Shown {
  pose: Pose
  /** how far over the body is, radians: 0 standing, ±π/2 flat on its back or its face */
  over: number
}

/**
 * The pose of an act, or null when walking says it all. `keen` is somebody in a fight, who keeps
 * their hands up between blows; `phase` and `amount` are the stride.
 */
export function fightPose(f: Fighter, r: FightRules, keen: boolean, phase = 0, amount = 0): Shown | null {
  const stance = amount > 0.05 ? blend(STANCE, { ...STANCE, ...step(phase, 1) }, Math.min(1, amount)) : STANCE
  switch (f.act) {
    case 'ready': {
      const gun = points(f.holds), up = gun ? (f.holds === 'short' ? POINT : LEVEL) : CAST
      if (gun ? keen || f.aim > 0 : f.aim > 0) return { pose: amount > 0.05 ? { ...up, ...step(phase, Math.min(1, amount)) } : up, over: 0 }
      return keen ? { pose: stance, over: 0 } : null
    }
    case 'light':
    case 'heavy': {
      const m = r[f.act], [back, out] = f.act === 'heavy' ? SMASH : [JAB, CROSS, KICK][f.chain % 3]
      // back for the first part of the wind-up, then through fast; home again slowly
      const w = f.t / Math.max(0.01, m.wind)
      if (w < 1) return { pose: w < 0.62 ? blend(stance, back, smooth(w / 0.62)) : blend(back, out, smooth((w - 0.62) / 0.38)), over: 0 }
      const h = (f.t - m.wind) / Math.max(0.01, m.rest)
      return { pose: blend(out, stance, smooth((h - 0.3) / 0.7)), over: 0 }
    }
    case 'block': return { pose: blend(stance, amount > 0.05 ? { ...GUARD, ...step(phase, amount * 0.6) } : GUARD, smooth(f.t / 0.1)), over: 0 }
    case 'dodge': { const k = Math.sin(Math.min(1, f.t / Math.max(0.01, f.lasts)) * Math.PI); return { pose: blend(stance, DUCK, smooth(k * 1.3)), over: 0 } }
    case 'stagger': { const k = 1 - smooth((f.t / Math.max(0.01, f.lasts) - 0.25) / 0.75); return { pose: blend(stance, REEL, Math.min(1, f.t / 0.05) * k), over: 0 } }
    case 'down':
    case 'out': return { pose: blend(REEL, LIE, smooth(f.t / 0.35)), over: f.fell * (Math.PI / 2) * Math.min(1, (f.t / 0.42) ** 1.6) }
    case 'up': {
      const k = f.t / Math.max(0.01, f.lasts)
      return { pose: k < 0.5 ? blend(LIE, KNEEL, smooth(k * 2)) : blend(KNEEL, STANCE, smooth(k * 2 - 1)), over: f.fell * (Math.PI / 2) * (1 - smooth(k * 1.7)) }
    }
  }
}
