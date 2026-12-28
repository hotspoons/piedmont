// One button that is the door when it is pressed and the reset when it is held.
//
// Rich, 2026-12-27: "what is current reset car button on a controller should instead be enter/leave
// vehicle, and long-press y should reset the vehicle." So a press is answered when it is let go, a hold
// when it has lasted, and never both. On foot the same button is also the heavy blow: `doorOrBlow` says
// which, once, as it goes down, and it stays that until it comes up again.
//
// Pure: no DOM and no pad.

/** s it is held before the vehicle is reset, and s before the sign that it is being counted shows */
export const HOLD_S = 0.7
const SHOWS = 0.18

export class DoorButton {
  /** the button that is down, `b3`; null when none is */
  button: string | null = null
  private t = 0
  private spent = false
  private readonly holdS: number
  constructor(holdS = HOLD_S) { this.holdS = holdS }

  /** 0…1 of the hold, for the sign; 0 while it may still be a press, and once it is done */
  get progress(): number { return this.button && !this.spent && this.t > SHOWS ? Math.min(1, (this.t - SHOWS) / (this.holdS - SHOWS)) : 0 }

  press(button: string): void { this.button = button; this.t = 0; this.spent = false }
  /** it was for nothing: a menu opened over it */
  drop(): void { this.button = null }

  /** once a frame. `down`: is the button still held */
  step(dt: number, down: boolean): 'press' | 'hold' | null {
    if (!this.button) return null
    if (!down) {
      const was = this.spent
      this.button = null
      return was ? null : 'press'
    }
    if (this.spent) return null
    this.t += dt
    if (this.t < this.holdS) return null
    this.spent = true
    return 'hold'
  }
}

/** m: somebody who is after the player and this near is a fight; further off there is time for the door */
export const FIGHT_REACH = 4
/** s after the last blow taken, with anybody that near, that it is still one */
export const FIGHT_LASTS = 2.5

export interface Near { gap: number; /** they are after the player */ foe: boolean; /** out cold */ out: boolean }

/** is the player in a fight now: with somebody at arm's length, not merely among people */
export function inFight(near: readonly Near[], sinceHurt: number): boolean {
  return near.some((n) => !n.out && n.gap < FIGHT_REACH && (n.foe || sinceHurt < FIGHT_LASTS))
}

/**
 * What the button is, on foot, as it goes down. In a fight it is the blow. Out of one it is the door
 * beside something to get into, and the blow only where there is no door and somebody to hit.
 */
export function doorOrBlow(o: { fight: boolean; door: boolean; hands: boolean }): 'door' | 'blow' {
  return o.fight ? 'blow' : o.door ? 'door' : o.hands ? 'blow' : 'door'
}
