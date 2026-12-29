// Looking round the car, and back.
//
// Rich, 2026-12-25: "auto-straighten after mouse look when driving a distance after letting go of the mouse
// button, like GTA-style camera". A look stays where it was put while the button is held and while the car
// stands; once it has driven on a little way after the button is let go, the view swings back behind it,
// gently at a crawl and briskly at speed.

export interface Look { yaw: number; pitch: number; /** metres driven since it was let go */ run?: number }

/** One frame. `after` is how far it drives first, m (0: the view stays where it is put); `rate` how fast it swings, 1/s. */
export function settleLook(v: Look, dt: number, speed: number, holding: boolean, after: number, rate: number): void {
  if (holding || after <= 0 || (v.yaw === 0 && v.pitch === 0)) { v.run = 0; return }
  const s = Math.abs(speed)
  v.run = (v.run ?? 0) + s * dt
  if (v.run < after) return
  // the short way round, however often it was turned
  v.yaw -= Math.round(v.yaw / (2 * Math.PI)) * 2 * Math.PI
  // it starts to swing rather than jumps, over the next few metres
  const k = 1 - Math.exp(-rate * Math.min(1, s / 9) * Math.min(1, 0.15 + (v.run - after) / 10) * dt)
  v.yaw -= v.yaw * k
  v.pitch -= v.pitch * k
  if (Math.abs(v.yaw) < 1e-3 && Math.abs(v.pitch) < 1e-3) v.yaw = v.pitch = 0
}
