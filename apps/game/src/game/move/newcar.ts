// A new vehicle by holding the switch: where it stands, and how many of the old ones are kept.
//
// The switch itself acts as it goes down. Where that lands on a vehicle and the button stays down for `NEW_HOLD_S`,
// a new one of the same kind stands on the nearest road with the player in it. Pure: main.ts builds it.

/** s the switch is held, from landing on a vehicle */
export const NEW_HOLD_S = 0.5
/** how many that were left for a new one stay about; the oldest goes first */
export const SPARES = 6

/** the yaw is a car's: (cos, sin) in x and z is ahead */
export interface Spot { x: number; z: number; yaw: number }

/** along the road from the nearest point of it, m, nearest first */
const ALONG = [0, 8, -8, 12, -12, 16, -16, 22, -22, 30, -30, 40, -40, 55, -55]
/** with no road: about where the old one stands, ahead and to the right, m */
const ABOUT = [[0, 5], [0, -5], [9, 0], [-9, 0], [9, 6], [9, -6], [-9, 6], [-9, -6], [18, 0], [-18, 0]]

/** on the nearest road where there is room, facing as near as the road allows to where the old one faced; else beside it */
export function newSpot(at: Spot, road: (x: number, z: number) => Spot | null, free: (x: number, z: number) => boolean): Spot | null {
  const base = road(at.x, at.z)
  const faced = (s: Spot): Spot => ({ x: s.x, z: s.z, yaw: Math.cos(s.yaw - at.yaw) >= 0 ? s.yaw : s.yaw + Math.PI })
  if (base) {
    const b = faced(base), c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    for (const d of ALONG) {
      const on = d ? road(b.x + c * d, b.z + s * d) : base
      if (on && free(on.x, on.z)) return faced(on)
    }
  }
  const c = Math.cos(at.yaw), s = Math.sin(at.yaw)
  for (const [f, r] of ABOUT) {
    const x = at.x + c * f - s * r, z = at.z + s * f + c * r
    if (free(x, z)) return { x, z, yaw: at.yaw }
  }
  return null
}

/** the ones left behind, by what takes them away; one more than `most` and the oldest is taken */
export class Spares {
  private readonly list: (() => void)[] = []
  private readonly most: number
  constructor(most = SPARES) { this.most = most }
  get count(): number { return this.list.length }
  add(remove: () => void): void { this.list.push(remove); while (this.list.length > this.most) this.list.shift()!() }
  clear(): void { this.list.length = 0 }
}
