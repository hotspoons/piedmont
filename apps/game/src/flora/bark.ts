// Bark, computed: a height field a species, tiling every 0.9 m round and up the stem.
//
//   main  R shade   G patch colour (where a sycamore has shed, where a pine plate is red)   A height
//   aux   RG normal in the bark's plane   B open sky (dark in the furrows)
//
// Like the leaves it holds no colour: shade runs through the wood end of the species' palette.
import * as THREE from 'three'
import { rng } from './leafatlas'

export type BarkKind = 'furrowed' | 'blocky' | 'plated' | 'smooth' | 'mottled' | 'stringy' | 'lenticel' | 'ringed' | 'shallow'

const fract = (v: number) => v - Math.floor(v)
const hash = (x: number, y: number, s: number) => fract(Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453)
const mod = (a: number, n: number) => ((a % n) + n) % n
const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/** value noise that repeats every (nx, ny) cells */
function noise(u: number, v: number, nx: number, ny: number, s: number): number {
  const x = u * nx, y = v * ny, ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const h = (i: number, j: number) => hash(mod(i, nx), mod(j, ny), s)
  return (h(ix, iy) * (1 - ux) + h(ix + 1, iy) * ux) * (1 - uy) + (h(ix, iy + 1) * (1 - ux) + h(ix + 1, iy + 1) * ux) * uy
}
const fbm = (u: number, v: number, nx: number, ny: number, s: number) =>
  noise(u, v, nx, ny, s) * 0.5 + noise(u, v, nx * 2, ny * 2, s + 1) * 0.27 + noise(u, v, nx * 4, ny * 4, s + 2) * 0.15 + noise(u, v, nx * 8, ny * 8, s + 3) * 0.08

/** cells: distance to the nearest border, 0 at a crack, and the cell's own random number */
function cells(u: number, v: number, nx: number, ny: number, s: number): [number, number] {
  const x = u * nx, y = v * ny, ix = Math.floor(x), iy = Math.floor(y)
  let d1 = 9, d2 = 9, id = 0
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = mod(ix + i, nx), cy = mod(iy + j, ny)
    const px = ix + i + 0.12 + 0.76 * hash(cx, cy, s), py = iy + j + 0.12 + 0.76 * hash(cx, cy, s + 9)
    const d = Math.hypot(x - px, y - py)
    if (d < d1) { d2 = d1; d1 = d; id = hash(cx, cy, s + 5) } else if (d < d2) d2 = d
  }
  return [d2 - d1, id]
}

/** height 0..1 and patch 0..1 */
function sample(k: BarkKind, u: number, v: number): [number, number] {
  const wob = fbm(u, v, 5, 4, 3) - 0.5
  const grain = fbm(u, v, 24, 12, 21)
  if (k === 'furrowed') {
    // interlacing ridges: the level lines of a tall noise close into long lozenges, as oak bark does
    const w = v + wob * 0.12
    const a = Math.abs(noise(u + wob * 0.07, w, 20, 5, 31) - 0.5) * 2
    const c = Math.abs(noise(u - wob * 0.06, w, 33, 9, 32) - 0.5) * 2
    const ridge = ss(0.02, 0.5, a) * 0.72 + ss(0.0, 0.45, c) * 0.28
    const cross = ss(0.0, 0.1, Math.abs(noise(u + wob * 0.1, v, 26, 22, 33) - 0.5))
    return [0.2 + ridge * (0.56 + 0.1 * cross) + grain * 0.3, fbm(u, v, 6, 5, 34)]
  }
  if (k === 'shallow') {
    // a grown maple: long flat strips, loose at their edges, over a skin that is still half smooth
    const w = v + wob * 0.2
    const a = Math.abs(noise(u + wob * 0.05, w, 17, 3, 41) - 0.5) * 2, c = Math.abs(noise(u - wob * 0.05, w, 41, 9, 42) - 0.5) * 2
    const old = ss(0.34, 0.6, fbm(u, v, 4, 3, 43))
    return [0.64 - (1 - ss(0.0, 0.4, a)) * (0.1 + 0.16 * old) - (1 - ss(0, 0.4, c)) * 0.12 * old + (grain - 0.5) * 0.42 + (fbm(u, v, 6, 5, 45) - 0.5) * 0.25, fbm(u, v, 5, 4, 44)]
  }
  if (k === 'blocky') {
    const [e, id] = cells(u + wob * 0.07, v + wob * 0.07, 12, 9, 1)
    return [ss(0.0, 0.34, e) * (0.62 + 0.2 * id) + grain * 0.28, id]
  }
  if (k === 'plated') {
    const [e, id] = cells(u + wob * 0.12, v + wob * 0.12, 6, 4, 2)
    const plate = ss(0.03, 0.17, e)
    // each plate is a stack of flakes
    const flake = Math.floor(fbm(u + id, v, 9, 9, 6) * 7) / 7
    return [plate * (0.55 + 0.35 * flake) + grain * 0.12, Math.min(1, flake * 0.8 + id * 0.3)]
  }
  if (k === 'stringy') {
    const [e, id] = cells(u + wob * 0.05, v + wob * 0.3, 20, 2, 4)
    return [ss(0, 0.4, e) * (0.55 + 0.3 * id) + noise(u + wob * 0.04, v, 90, 5, 12) * 0.25, id]
  }
  if (k === 'mottled') {
    // plates shed in islands: cream where fresh, olive and grey where old
    const a = fbm(u + wob * 0.2, v + wob * 0.2, 5, 4, 14)
    const step = ss(0.44, 0.46, a) * 0.45 + ss(0.56, 0.575, a) * 0.4
    return [0.4 + step * 0.35 + grain * 0.12, 1 - step]
  }
  if (k === 'lenticel') {
    const line = ss(0.72, 0.8, noise(u, v, 9, 70, 15)) * ss(0.4, 0.6, noise(u, v, 11, 20, 16))
    return [0.72 - line * 0.5 + grain * 0.12, 1 - line]
  }
  if (k === 'ringed') {
    const y = fract(v * 11 + wob * 0.25)
    return [0.35 + 0.45 * ss(0.02, 0.2, y) * (1 - 0.35 * y) + noise(u + wob * 0.03, v, 80, 12, 17) * 0.22, noise(u, v, 7, 11, 18)]
  }
  // smooth: beech, holly, young maple. Faint wrinkles and pale blotches
  const wr = Math.abs(noise(u, v + wob * 0.1, 5, 34, 19) - 0.5)
  // old branch scars, dark and wider than high; lichen in pale islands; rain running down
  const [e, id] = cells(u, v, 3, 4, 23)
  const scar = id > 0.6 ? ss(0.55, 0.9, e) : 0
  const lichen = ss(0.52, 0.6, fbm(u + wob * 0.15, v, 7, 7, 24))
  const run = fbm(u + wob * 0.03, v, 14, 2, 25) - 0.5
  return [0.56 + ss(0, 0.09, wr) * 0.05 + grain * 0.2 + lichen * 0.16 + run * 0.3 - scar * 0.22, fbm(u, v, 4, 5, 20)]
}

const cache = new Map<string, { map: THREE.DataTexture; aux: THREE.DataTexture }>()
const RELIEF: Record<BarkKind, number> = { furrowed: 4.6, blocky: 4.5, plated: 4.5, smooth: 0.9, shallow: 3, mottled: 1.6, stringy: 3.6, lenticel: 1.4, ringed: 3.6 }

export function barkSheet(kind: BarkKind, size = 512): { map: THREE.DataTexture; aux: THREE.DataTexture } {
  const key = `${kind}|${size}`
  const had = cache.get(key)
  if (had) return had
  const h = new Float32Array(size * size), patch = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [a, b] = sample(kind, x / size, y / size)
    h[y * size + x] = a
    patch[y * size + x] = b
  }
  const main = new Uint8Array(size * size * 4), aux = new Uint8Array(size * size * 4)
  const k = (RELIEF[kind] * size) / 512
  const at = (x: number, y: number) => h[mod(y, size) * size + mod(x, size)]
  const r = Math.max(2, Math.round(size / 100))
  const rnd = rng(5)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, o = i * 4, c = h[i]
    const dx = (at(x + 1, y) - at(x - 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k
    const l = 1 / Math.hypot(dx, dy, 1)
    // how far this point sits below its surroundings
    const around = (at(x + r, y) + at(x - r, y) + at(x, y + r) + at(x, y - r) + at(x + r * 3, y) + at(x - r * 3, y)) / 6
    const sky = Math.min(1, Math.max(0.3, 1 - Math.max(0, around - c) * 1.5) * (0.6 + 0.5 * c))
    main[o] = Math.min(255, 255 * Math.min(1, 0.12 + c * 0.86 + (rnd() - 0.5) * 0.06))
    main[o + 1] = patch[i] * 255
    main[o + 2] = 0
    main[o + 3] = c * 255
    aux[o] = 127.5 - dx * l * 127
    aux[o + 1] = 127.5 - dy * l * 127
    aux[o + 2] = sky * 255
    aux[o + 3] = 255
  }
  const tex = (d: Uint8Array) => {
    const t = new THREE.DataTexture(d as Uint8Array<ArrayBuffer>, size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.generateMipmaps = true
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.magFilter = THREE.LinearFilter
    t.anisotropy = 8
    t.needsUpdate = true
    return t
  }
  const out = { map: tex(main), aux: tex(aux) }
  cache.set(key, out)
  return out
}
