// How tall is a building nobody measured?
//
// Most footprints outside the lidar road band arrive with `height_src: 'default'` and six metres:
// 12,650 of Crofton's 17,074. A subdivision where every ridge is at the same height is the first
// thing that says "generated", so an unmeasured building takes a height a building of its size and
// use would have, from where it stands (the same one on every load). The spread is the measured
// neighbours' own: of Crofton's 3,183 surveyed houses, a tenth are under 4.3 m, half are over 6.8
// and a tenth are over 7.7.

/** 0..1 from a position, the same on every load */
function at(x: number, y: number): number {
  let h = Math.imul(Math.round(x * 10), 73856093) ^ Math.imul(Math.round(y * 10), 19349663)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

export function guessedHeight(b: { ring?: [number, number][] | null; area_m2?: number | null; height_m?: number | null; height_src?: string | null; tags?: Record<string, string> | null }): number {
  const given = b.height_m ?? 6
  const p = b.ring?.[0]
  if (b.height_src !== 'default' || !p) return given
  const kind = b.tags?.building ?? 'yes'
  const area = b.area_m2 ?? 100
  const u = at(p[0], p[1])
  const v = at(p[1] + 31.7, p[0] - 11.3)
  if (area < 45 || /^(shed|garage|garages|carport|hut|outbuilding)$/.test(kind)) return 2.6 + v * 0.8
  // a big footprint is a school, a shop or a warehouse, and its height is its own business
  if (area > 420 || !/^(yes|house|detached|residential|semidetached_house|terrace)$/.test(kind)) return given
  if (kind === 'terrace') return 8.2 + v * 0.8
  // a rambler, a split level, or two floors and an attic
  if (u < 0.22) return 4.6 + v * 0.7
  if (u < 0.45) return 6.0 + v * 0.7
  return 7.6 + v * 1.2
}
