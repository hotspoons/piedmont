// The two textures every street surface is made of, computed at load rather than shipped.
//
//   aggregate  0.5 m of stone in binder at 1 mm a texel: R the tone of each stone, G how much stone
//              stands out of the binder here (0 in the gaps), BA the tilt of the surface.
//   macro      four tileable fields a shader reads at whatever scale it needs: R and G cloudy noise
//              at two frequencies, B the distance to the nearest wall of a warped cell pattern
//              (which is where a slab or an asphalt mat cracks), A fine value noise.
//
// Textures rather than hashes in the shader for one reason: MIPMAPS. A stone is a millimetre-scale
// feature, and a procedural stone evaluated once per pixel at 20 m is white noise that crawls as the
// car moves — the "sparkling" pavement. A mip chain averages it to the mat's own grey with no code.
//
// PURE apart from the two functions that wrap the arrays in a THREE texture, so the tiling is tested.
import * as THREE from 'three'

/** a small deterministic generator (mulberry32) */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const mod = (a: number, n: number) => ((a % n) + n) % n

/** Jittered points on an n × n torus, one per cell. */
function cellPoints(n: number, seed: number) {
  const r = rng(seed)
  const px = new Float32Array(n * n), py = new Float32Array(n * n), tone = new Float32Array(n * n), size = new Float32Array(n * n)
  for (let i = 0; i < n * n; i++) { px[i] = 0.1 + 0.8 * r(); py[i] = 0.1 + 0.8 * r(); tone[i] = r(); size[i] = r() }
  return { px, py, tone, size }
}

export function aggregateData(size = 512, cells = 54, seed = 7): Uint8Array {
  const { px, py, tone, size: big } = cellPoints(cells, seed)
  const h = new Float32Array(size * size)
  const t = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x / size) * cells, v = (y / size) * cells
    const cx = Math.floor(u), cy = Math.floor(v)
    let d1 = 9, d2 = 9, id = 0
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = mod(cy + j, cells) * cells + mod(cx + i, cells)
      // larger stones claim more ground: their distance is discounted
      const dx = cx + i + px[k] - u, dy = cy + j + py[k] - v
      const d = Math.hypot(dx, dy) - big[k] * 0.3
      if (d < d1) { d2 = d1; d1 = d; id = k } else if (d < d2) d2 = d
    }
    // stone height: a flat-topped chip falling off to the binder between it and its neighbour
    const gap = Math.min(1, Math.max(0, (d2 - d1 - 0.05) / 0.32))
    // a third of the stones are drowned in binder and never show
    h[y * size + x] = gap * gap * (3 - 2 * gap) * (big[id] < 0.3 ? 0.25 : 0.6 + 0.4 * tone[id])
    t[y * size + x] = tone[id]
  }
  const out = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x
    const gx = h[y * size + mod(x + 1, size)] - h[y * size + mod(x - 1, size)]
    const gy = h[mod(y + 1, size) * size + x] - h[mod(y - 1, size) * size + x]
    out[i * 4] = Math.round(t[i] * 255)
    out[i * 4 + 1] = Math.round(h[i] * 255)
    out[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, 0.5 - gx * 0.7)) * 255)
    out[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, 0.5 - gy * 0.7)) * 255)
  }
  return out
}

/** Tileable value noise, `n` cells across the tile, 0 … 1. */
function valueNoise(n: number, seed: number) {
  const r = rng(seed)
  const g = new Float32Array(n * n)
  for (let i = 0; i < g.length; i++) g[i] = r()
  return (u: number, v: number) => {
    const x = u * n, y = v * n
    const x0 = Math.floor(x), y0 = Math.floor(y)
    let fx = x - x0, fy = y - y0
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
    const a = mod(x0, n), b = mod(x0 + 1, n), c = mod(y0, n) * n, d = mod(y0 + 1, n) * n
    return (g[c + a] * (1 - fx) + g[c + b] * fx) * (1 - fy) + (g[d + a] * (1 - fx) + g[d + b] * fx) * fy
  }
}

function fbm(n: number, octaves: number, seed: number) {
  const layers = Array.from({ length: octaves }, (_, i) => valueNoise(n << i, seed + i * 131))
  return (u: number, v: number) => {
    let s = 0, a = 0.5, w = 0
    for (const l of layers) { s += l(u, v) * a; w += a; a *= 0.5 }
    return s / w
  }
}

export const CRACK_CELLS = 7
export function macroData(size = 512, seed = 23): Uint8Array {
  const f1 = fbm(4, 5, seed), f2 = fbm(8, 4, seed + 17), wx = fbm(9, 4, seed + 5), wy = fbm(9, 4, seed + 6), fine = valueNoise(96, seed + 9)
  const n = CRACK_CELLS
  const { px, py } = cellPoints(n, seed + 3)
  const out = new Uint8Array(size * size * 4)
  const spread = (x: number) => Math.min(1, Math.max(0, (x - 0.5) * 1.9 + 0.5))
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size
    // warp, so a crack wanders instead of running as a ruled cell wall
    const cu = (u + (wx(u, v) - 0.5) * 0.09) * n, cv = (v + (wy(u, v) - 0.5) * 0.09) * n
    const gx = Math.floor(cu), gy = Math.floor(cv)
    let bx = 0, by = 0, bd = 9
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = mod(gy + j, n) * n + mod(gx + i, n)
      const dx = gx + i + px[k] - cu, dy = gy + j + py[k] - cv
      const d = dx * dx + dy * dy
      if (d < bd) { bd = d; bx = dx; by = dy }
    }
    let wall = 9
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const k = mod(gy + j, n) * n + mod(gx + i, n)
      const dx = gx + i + px[k] - cu, dy = gy + j + py[k] - cv
      const ex = dx - bx, ey = dy - by
      const l = Math.hypot(ex, ey)
      if (l < 1e-5) continue
      wall = Math.min(wall, ((bx + dx) * 0.5 * ex + (by + dy) * 0.5 * ey) / l)
    }
    const i = (y * size + x) * 4
    out[i] = Math.round(spread(f1(u, v)) * 255)
    out[i + 1] = Math.round(spread(f2(u, v)) * 255)
    // stored so 1.0 is a quarter of a cell: the resolution goes where the crack is
    out[i + 2] = Math.round(Math.min(1, Math.max(0, wall * 4)) * 255)
    out[i + 3] = Math.round(fine(u, v) * 255)
  }
  return out
}

function wrap(data: Uint8Array, size: number, aniso: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = aniso
  t.needsUpdate = true
  return t
}

let agg: THREE.DataTexture | null = null
let mac: THREE.DataTexture | null = null
/** one pair for the page: every street material samples these */
export function paveTextures(): { agg: THREE.DataTexture; mac: THREE.DataTexture } {
  agg ??= wrap(aggregateData(), 512, 8)
  mac ??= wrap(macroData(), 512, 8)
  return { agg, mac }
}

/** a wrapped origin near the eye, so a varying never carries kilometres at texel precision */
export const PAVE_ORIGIN_GLSL = /* glsl */ `
vec2 paveOrigin() { return floor(cameraPosition.xz / 64.0) * 64.0; }
`

/** helpers shared with the footway shader (flags.ts) */
export const PAVE_LIB_GLSL = /* glsl */ `
uniform sampler2D pvAgg;
uniform sampler2D pvMac;
float pvHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 pvHash2(vec2 p) { return vec2(pvHash(p), pvHash(p + 57.31)); }
// a line of half width w metres seen at px metres a pixel: covered fully near, its true share far
float pvLine(float d, float w, float px) { return clamp((w - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px); }
// the inside of a signed distance, one pixel soft
float pvIn(float sd, float px) { return clamp(0.5 - sd / px, 0.0, 1.0); }
float pvBox(vec2 p, vec2 b) { vec2 q = abs(p) - b; return max(q.x, q.y); }
// the aggregate without its tile: two offsets of the same texture, chosen by a slow field
// (the derivatives come in from outside: a dFdx taken inside a branch is undefined)
vec4 pvStone(vec2 w, vec2 dx, vec2 dy, float field) {
  float l = field * 7.0;
  float i = floor(l), f = fract(l);
  vec4 a = textureGrad(pvAgg, w + sin(vec2(3.0, 7.0) * i), dx, dy);
  vec4 b = textureGrad(pvAgg, w + sin(vec2(3.0, 7.0) * (i + 1.0)), dx, dy);
  return mix(a, b, smoothstep(0.25, 0.75, f - 0.12 * (a.g - b.g)));
}
`
