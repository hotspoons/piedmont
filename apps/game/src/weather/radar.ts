// Showers and storms where the radar saw them: the NEXRAD composite of the United States, as map tiles from the Iowa
// Environmental Mesonet, live or any five minutes since about 2013 (public domain). A tile is a picture; its colours are read
// back into echo strength, and each strong echo becomes one tower.
import { clamp, mix, smooth } from './relations'
import type { Cell } from './state'

/** echo strength (dBZ) by colour, from the archive's published scale */
const RAMP: [dbz: number, rgb: number][] = [
  [20, 0x43d67e], [22.5, 0x10cd17], [25, 0x0eb314], [27.5, 0x0d9e11], [30, 0x0b840e], [32.5, 0x096f0c], [35, 0x327308], [37.5, 0x98a806], [40, 0xffe200], [42.5, 0xffc400], [45, 0xffac00], [47.5, 0xff8f00],
  [50, 0xf80000], [52.5, 0xcd0000], [55, 0xaa0000], [57.5, 0x7f0000], [60, 0xffeaff], [62.5, 0xffb3ff], [65, 0xf960fa], [67.5, 0xea2bec], [70, 0xa400f7], [72.5, 0x7900e2], [75, 0x05eaf0],
]
const TILE = 256, ZOOM = 7, DEG = Math.PI / 180
/** metres: towers closer than this are one */
const APART = 9000
const MOST = 18

export interface Echoes { width: number; height: number; dbz: Uint8Array; /** the scene's metres of a pixel's middle */ at(px: number, py: number): [x: number, z: number]; /** metres a pixel */ pixel: number }

const tileX = (lon: number) => ((lon + 180) / 360) * 2 ** ZOOM
const tileY = (lat: number) => ((1 - Math.asinh(Math.tan(lat * DEG)) / Math.PI) / 2) * 2 ** ZOOM

/** the tiles that hold everything within `reach` metres of a place */
export function tilesFor(lat: number, lon: number, reach: number): { x0: number; y0: number; nx: number; ny: number; paths: string[] } {
  const dLat = reach / 110_950, dLon = reach / (111_320 * Math.cos(lat * DEG))
  const x0 = Math.floor(tileX(lon - dLon)), x1 = Math.floor(tileX(lon + dLon)), y0 = Math.floor(tileY(lat + dLat)), y1 = Math.floor(tileY(lat - dLat)), paths: string[] = []
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) paths.push(`${ZOOM}/${x}/${y}`)
  return { x0, y0, nx: x1 - x0 + 1, ny: y1 - y0 + 1, paths }
}

/** the picture's pixels (RGBA) as echo strength, 0 where nothing is or it is weak */
export function readEcho(rgba: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(rgba.length / 4), known = new Map<number, number>()
  for (let i = 0; i < out.length; i++) {
    if (rgba[i * 4 + 3] < 128) continue
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2], key = (r << 16) | (g << 8) | b
    let v = known.get(key)
    if (v === undefined) {
      // blue stands for echoes too weak to be a shower
      let best = b > 90 && b > r ? 0 : Infinity
      v = 0
      if (best) for (const [dbz, rgb] of RAMP) {
        const d = (r - (rgb >> 16)) ** 2 + (g - ((rgb >> 8) & 255)) ** 2 + (b - (rgb & 255)) ** 2
        if (d < best) { best = d; v = dbz }
      }
      known.set(key, v)
    }
    out[i] = v
  }
  return out
}

/** tiles laid side by side, each `readEcho` of one; a missing one is empty */
export function join(tiles: (Uint8Array | null)[], where: ReturnType<typeof tilesFor>, lat: number, lon: number): Echoes {
  const width = where.nx * TILE, height = where.ny * TILE, dbz = new Uint8Array(width * height)
  tiles.forEach((t, i) => {
    if (!t) return
    const ox = (i % where.nx) * TILE, oy = Math.floor(i / where.nx) * TILE
    for (let y = 0; y < TILE; y++) dbz.set(t.subarray(y * TILE, (y + 1) * TILE), (oy + y) * width + ox)
  })
  const n = 2 ** ZOOM, east = 111_320 * Math.cos(lat * DEG)
  return {
    width, height, dbz, pixel: (360 / n / TILE) * east,
    at: (px, py) => {
      const lo = ((where.x0 + (px + 0.5) / TILE) / n) * 360 - 180, la = Math.atan(Math.sinh(Math.PI * (1 - (2 * (where.y0 + (py + 0.5) / TILE)) / n))) / DEG
      return [(lo - lon) * east, -(la - lat) * 110_950]
    },
  }
}

/** mm an hour under an echo (the Weather Service's own relation for summer rain), hail not counted as water */
export const rateOf = (dbz: number) => (10 ** (Math.min(53, dbz) / 10) / 300) ** (1 / 1.4)

/** The strongest echoes within `reach`, each a tower as wide as its core. `base` is the height of the cloud floor today. */
export function towers(e: Echoes, reach: number, base: number): Cell[] {
  const found: { v: number; i: number; x: number; z: number }[] = []
  for (let i = 0; i < e.dbz.length; i++) {
    if (e.dbz[i] < 40) continue
    const [x, z] = e.at(i % e.width, Math.floor(i / e.width))
    if (Math.abs(x) < reach && Math.abs(z) < reach) found.push({ v: e.dbz[i], i, x, z })
  }
  found.sort((a, b) => b.v - a.v || a.i - b.i)
  const out: Cell[] = []
  for (const p of found) {
    if (out.length >= MOST) break
    if (out.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < APART)) continue
    // the core: everything about it nearly as strong. Its middle is the tower's, its area the tower's width
    let n = 0, sx = 0, sz = 0
    for (const q of found) if (q.v >= p.v - 8 && Math.hypot(q.x - p.x, q.z - p.z) < APART) { n++; sx += q.x; sz += q.z }
    // one bright pixel is an aeroplane or a wind farm
    if (n < 4) continue
    const deep = smooth(42, 60, p.v)
    out.push({ x: sx / n, z: sz / n, radius: clamp(1.5 * Math.sqrt((n * e.pixel ** 2) / Math.PI), 1800, 6500), base, top: mix(base + 4500, 14_500, deep), tower: mix(0.6, 1, deep), anvil: smooth(48, 58, p.v), rain: rateOf(p.v), flashes: 7 * smooth(45, 60, p.v) })
  }
  return out
}
