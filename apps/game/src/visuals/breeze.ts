// The wind that moves what grows, one for all of it: the weather's own (src/weather/state.ts), against the light
// breeze of a clear day, which is what the plants' own knobs were set for.
import { PRESETS } from '../weather/presets'
import { clamp } from '../weather/relations'
import { windAt, type Air } from '../weather/state'

const USUAL = Math.hypot(...windAt(PRESETS.clear, 10))

/** `much`: 1 the usual breeze, 2.4 a gale. `x`, `z`: which way it blows, about one long */
export const breeze = { much: 1, x: 0.85, z: 0.53 }

/** How strongly plants move for a wind: its push grows faster than its speed, but a tree is never thrown about like grass. */
export const pushOf = (speed: number) => clamp((speed / USUAL) ** 0.8, 0.25, 2.4)

/** Turned to over most of a minute. The gusts travel along the wind, and swung round at once they would race across the whole country. */
export function tickBreeze(air: Air, dt: number): void {
  const [x, z] = windAt(air, 10), speed = Math.hypot(x, z), k = 1 - Math.exp(-dt / 6), slow = 1 - Math.exp(-dt / 45)
  breeze.much += (pushOf(speed) - breeze.much) * k
  if (speed < 0.3) return
  breeze.x += (x / speed - breeze.x) * slow
  breeze.z += (z / speed - breeze.z) * slow
}
