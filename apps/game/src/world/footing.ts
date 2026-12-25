// How a building stands on a slope.
//
// It used to stand on the LOWEST ground under its ring, so uphill its windows were in the lawn and
// downhill they started at the grass. A house is built the other way: the floor clears the highest
// ground that touches a wall, and what is left between it and the ground is foundation, a hand high at
// the back and a wall at the front. Where the ground falls a storey or more, the storey is used: the
// low side gets rooms of its own (a walk-out basement, a street a floor below the one behind), and
// dressing.ts and the facade shader leave out what the hill covers.
//
// The roof stays where the lidar measured it: above the middle of the ground, not above the floor.

export interface Footing {
  /** the lowest storey's floor */
  base: number
  /** the bottom of the foundation, in the ground */
  foot: number
  /** from the floor to the top of the roof */
  height: number
  /** the ground at each corner of the ring */
  grounds: number[]
}

export const STOREY = 3
/** how far a floor clears the highest ground: a house has a step or two, a shop none */
const RISE_HOUSE = 0.4, RISE = 0.1

export function footing(ring: [number, number][], ground: (x: number, y: number) => number | null, height: number, house: boolean): Footing | null {
  let lo = Infinity, hi = -Infinity
  const see = (x: number, y: number) => {
    const g = ground(x, y)
    if (g === null || !Number.isFinite(g)) return NaN
    lo = Math.min(lo, g); hi = Math.max(hi, g)
    return g
  }
  const grounds = ring.map(([x, y]) => see(x, y))
  // a long wall can cross a rise that neither of its corners stands on
  ring.forEach(([x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length], n = Math.min(8, Math.floor(Math.hypot(u - x, v - y) / 6))
    for (let k = 1; k <= n; k++) see(x + ((u - x) * k) / (n + 1), y + ((v - y) * k) / (n + 1))
  })
  if (!Number.isFinite(lo)) return null
  for (let i = 0; i < grounds.length; i++) if (Number.isNaN(grounds[i])) grounds[i] = lo
  const rise = house ? RISE_HOUSE : RISE
  // whole storeys that fit under the uphill floor and still stand on the downhill ground
  const below = Math.max(0, Math.floor((hi + rise - 0.05 - lo) / STOREY))
  const base = hi + rise - below * STOREY
  const top = (lo + hi) / 2 + height
  return { base, foot: lo - 0.6, height: Math.max(top - base, below * STOREY + Math.min(height, house ? 3.9 : 3)), grounds }
}
