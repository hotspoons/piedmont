// The player's own fists: what the keys ask for, against what the fight allows.
//
// Pure. The player is a `Soul` in the crowd like anybody else, under the same rules (fight.ts); this
// turns presses into orders, chooses who a blow is meant for, and says how much of the walk is left
// while it happens. Angles here are the modes' own: 0 is north and it grows to the east.
import type { Intent } from '../modes/motion'
import type { Soul } from './brain'
import type { Crowd } from './crowd'
import { floored, lower, order } from './fight'

/** `strike`, `heavy` and `dodge` are presses, true for one frame; `guard` is held */
export interface Hands { strike: boolean; heavy: boolean; guard: boolean; dodge: boolean }
export const IDLE: Hands = { strike: false, heavy: false, guard: false, dodge: false }

/** what the fight does to the body this frame */
export interface Swayed {
  /** the body's yaw to turn to, and how fast, rad/s; null leaves it alone */
  face: number | null
  /** m/s the body is moved with whatever the feet want, three's frame; null leaves the feet to it */
  vel: { x: number; z: number } | null
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
/** m a blow looks for somebody in, and how far round from where the player means */
const AIM = 3.4, WIDE = 1.9

/** Who a blow is for: the nearest foe roughly that way, or anybody near who is not a friend. */
export function aimed(c: Crowd, way: number): Soul | null {
  let best: Soul | null = null, score = Infinity
  for (const n of c.list) {
    if (floored(n.f) || c.stance(c.me.team, n.team) === 'friend') continue
    const dx = n.x - c.me.x, dy = n.y - c.me.y, d = Math.hypot(dx, dy)
    if (d > AIM || Math.abs(n.z - c.me.z) > 1.5) continue
    const off = Math.abs(wrap(Math.atan2(dx, dy) - way))
    if (off > WIDE && d > 1.2) continue
    const s = d + off * 1.1 + (c.foes(c.me, n) ? 0 : 3)
    if (s < score) { score = s; best = n }
  }
  return best
}

export class Fists {
  private guarding = false
  private target = 0

  /**
   * One frame: gives the orders, takes from `want` what the fight does not allow, and answers how the
   * body is moved. `look` is the way the player looks and `body` the way the body faces.
   */
  step(c: Crowd, want: Intent, h: Hands, look: number, body: number): Swayed {
    const { me, rules } = c, f = me.f
    const asked = Math.hypot(want.fwd, want.side) > 0.2
    const way = asked ? look + Math.atan2(want.side, want.fwd) : look
    if (h.dodge) {
      // nowhere in particular is backwards
      const to = asked ? way : body + Math.PI
      order(f, 'dodge', rules, { x: Math.sin(to), y: Math.cos(to) })
    } else if (h.heavy || h.strike) {
      if (order(f, h.heavy ? 'heavy' : 'light', rules)) this.target = aimed(c, way)?.e ?? 0
    }
    if (h.guard && f.act === 'ready') {
      order(f, 'block', rules)
      // a parry is a press at the right moment, not a guard that was up already
      if (this.guarding) f.t = rules.block.parry + 0.01
    } else if (!h.guard) lower(f)
    this.guarding = h.guard

    const out: Swayed = { face: null, vel: null }
    const thrown = () => ({ x: f.vx, z: -f.vy })
    const stop = (k: number) => { want.fwd *= k; want.side *= k; want.boost = false; want.jump = false }
    switch (f.act) {
      case 'light':
      case 'heavy': {
        const t = this.target ? c.soul(this.target) : null
        const near = t && !floored(t.f) && Math.hypot(t.x - me.x, t.y - me.y) < AIM + 1 ? t : null
        if (near) out.face = Math.atan2(near.x - me.x, near.y - me.y)
        if (!f.thrown) {
          const gap = near ? Math.hypot(near.x - me.x, near.y - me.y) - near.girth - me.girth : 1
          const v = c.isHeld(me.e) || gap < 0.35 ? 0 : rules[f.act].lunge * Math.min(1.6, Math.max(0.6, gap / 0.9))
          const to = out.face ?? body
          out.vel = { x: Math.sin(to) * v, z: -Math.cos(to) * v }
        }
        stop(f.thrown ? 0.35 : 0)
        break
      }
      case 'block': stop(0.4); if (Math.hypot(f.vx, f.vy) > 0.4) out.vel = thrown(); break
      case 'dodge':
      case 'stagger':
      case 'down':
      case 'up':
      case 'out': stop(0); want.turn = floored(f) ? 0 : want.turn; out.vel = thrown(); break
      default: break
    }
    return out
  }
}
