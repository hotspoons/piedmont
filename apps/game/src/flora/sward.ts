// Grass as geometry, and the leaves lying in it: every blade within some fifty metres is a curved strip
// of its own, and nothing about it is computed on the CPU but what the ground is.
//
// THE GROUND IS A MAP (`GroundField`): a window of half-metre texels round the eye that says how high the
// ground is, how much of it is grass, how tall that grass stands, and how much leaf litter lies there. It
// wraps round (toroidal), so driving on rewrites the blocks that came into the window and no others.
//
// THE BLADES ARE ONE SQUARE METRE, drawn wherever the map has grass, turned four ways and bent by where
// it stands. The vertex shader plants each blade on the map, so a kerb, a lawn's edge and a wood's floor
// are the map's and not the mesh's. A frame uploads the list of square metres in view and nothing else.
//
// NOTHING SWITCHES. Every blade has a rank; the share drawn is a smooth function of distance, the last
// few shrink into the ground, and the rest widen to cover what the lost ones did. The meshes with fewer
// blades and fewer joints (RINGS) always hold more blades than the share asks for.
import * as THREE from 'three'
import { rng } from './leafatlas'
import { sphereSeen } from './lodmath'

/** texels a side, and metres a texel */
export const FIELD_N = 256
export const FIELD_M = 0.5
/** a block of texels is measured in one go */
const BLOCK = 8
const NB = FIELD_N / BLOCK
/** what grows here is asked once a metre: so many a side of a block */
const PER = BLOCK / 2
/** the height of a texel nobody has measured */
const NOWHERE = -1e4
const BLOCK_M = BLOCK * FIELD_M
/** nothing is planted further out than this: the window's rim, less a block still being measured */
export const FIELD_REACH = (FIELD_N * FIELD_M) / 2 - BLOCK_M * 1.5

export interface Spot {
  /** share of the ground that is grass, 0 … 1 */
  cover: number
  /** how tall it stands, metres */
  tall: number
  /** fallen leaves, 0 … 1 */
  litter: number
  /** the ground is uneven here (a kerb, a lip): measure every texel of it */
  exact: boolean
}

export class GroundField {
  readonly data = new Float32Array(FIELD_N * FIELD_N * 4)
  readonly texture = new THREE.DataTexture(this.data, FIELD_N, FIELD_N, THREE.RGBAFormat, THREE.FloatType)
  /** which block of the world each slot holds, and whether it has been measured */
  private readonly held = new Array<string>(NB * NB).fill('')
  private readonly most = new Float32Array(NB * NB * 2)
  private readonly mid = new Float32Array(NB * NB)
  private queue: [number, number][] = []
  private bx = NaN
  private bz = NaN
  private step = 0
  /** the ground at one spot of each block when it was measured, and which block is checked next */
  private readonly probe = new Float64Array(NB * NB)
  private check = 0
  private readonly hs = new Float64Array(PER * PER)
  private readonly ss = Array.from({ length: PER * PER }, (): Spot => ({ cover: 0, tall: 0, litter: 0, exact: false }))
  private onGpu = false
  /** bumped whenever a block changes, so the draws know to look again */
  version = 0
  private readonly ground: (x: number, z: number) => number
  private readonly spot: (x: number, z: number, out: Spot) => void

  constructor(ground: (x: number, z: number) => number, spot: (x: number, z: number, out: Spot) => void) {
    this.ground = ground
    this.spot = spot
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter
    this.texture.wrapS = this.texture.wrapT = THREE.RepeatWrapping
    for (let i = 0; i < this.data.length; i += 4) this.data[i] = NOWHERE
    this.texture.needsUpdate = true
    this.texture.onUpdate = () => { this.onGpu = true }
  }

  /** a block's texels changed: send those rows and no others */
  private send(s: number) {
    this.version++
    this.texture.needsUpdate = true
    if (!this.onGpu) return
    const x0 = (s % NB) * BLOCK, y0 = Math.floor(s / NB) * BLOCK
    for (let y = y0; y < y0 + BLOCK; y++) this.texture.addUpdateRange((y * FIELD_N + x0) * 4, BLOCK * 4)
  }

  private slot(bx: number, bz: number) { return ((bz % NB) + NB) % NB * NB + (((bx % NB) + NB) % NB) }

  /** measure what came into the window, nearest first, for so many milliseconds */
  update(x: number, z: number, budgetMs: number) {
    const bx = Math.floor(x / BLOCK_M), bz = Math.floor(z / BLOCK_M)
    if (bx !== this.bx || bz !== this.bz) {
      this.bx = bx; this.bz = bz
      this.plan()
    }
    this.recheck()
    if (!this.queue.length) return
    const t0 = performance.now()
    while (this.queue.length) {
      const [a, b] = this.queue[this.queue.length - 1]
      // a row of square metres at a time: a whole block beside a junction is a millisecond
      if (this.step < PER) this.ask(a, b, this.step++)
      else { this.write(a, b); this.step = 0; this.queue.pop() }
      if (performance.now() - t0 > budgetMs) break
    }
  }

  /** The ground moves under the grass: a finer tile lands, a road is graded. A few blocks a frame are asked again. */
  private recheck() {
    if (this.step) return
    for (let k = 0; k < 8; k++) {
      const s = (this.check = (this.check + 1) % (NB * NB)), key = this.held[s]
      if (!key || key[0] === '~') continue
      const [a, b] = key.split(',').map(Number), y = this.ground(a * BLOCK_M + 2.5, b * BLOCK_M + 2.5)
      if (Object.is(y, this.probe[s]) || Math.abs(y - this.probe[s]) < 0.012) continue
      this.held[s] = `~${key}~`
      this.queue.push([a, b])
    }
  }

  private plan() {
    this.queue = []
    this.step = 0
    const h = NB / 2
    for (let j = -h; j < h; j++) for (let i = -h; i < h; i++) {
      const a = this.bx + i, b = this.bz + j, s = this.slot(a, b), key = `${a},${b}`
      if (this.held[s] === key) continue
      if (!this.held[s].startsWith(`~${key}`)) {
        // another place's ground: nothing grows on it until it has been measured
        this.held[s] = `~${key}`
        this.most[s * 2] = this.most[s * 2 + 1] = 0
        const x0 = (s % NB) * BLOCK, y0 = Math.floor(s / NB) * BLOCK
        for (let y = y0; y < y0 + BLOCK; y++) for (let q = x0; q < x0 + BLOCK; q++) this.data.set([NOWHERE, 0, 0, 0], (y * FIELD_N + q) * 4)
        this.send(s)
      }
      this.queue.push([a, b])
    }
    const d = (q: [number, number]) => (q[0] - this.bx) ** 2 + (q[1] - this.bz) ** 2
    this.queue.sort((p, q) => d(q) - d(p))
  }

  private ask(bx: number, bz: number, r: number) {
    const z = bz * BLOCK_M + r + 0.5
    for (let i = 0; i < PER; i++) {
      const x = bx * BLOCK_M + i + 0.5, at = this.ss[r * PER + i], y = (this.hs[r * PER + i] = this.ground(x, z))
      at.cover = at.tall = at.litter = 0
      at.exact = false
      if (Number.isFinite(y)) this.spot(x, z, at)
    }
  }

  private write(bx: number, bz: number) {
    const s = this.slot(bx, bz), x0 = (s % NB) * BLOCK, y0 = Math.floor(s / NB) * BLOCK, d = this.data
    let grass = 0, litter = 0, sum = 0, n = 0
    for (let j = 0; j < BLOCK; j++) for (let i = 0; i < BLOCK; i++) {
      const at = this.ss[(j >> 1) * PER + (i >> 1)], o = ((y0 + j) * FIELD_N + x0 + i) * 4
      let y: number
      if (at.exact) y = this.ground(bx * BLOCK_M + (i + 0.5) * FIELD_M, bz * BLOCK_M + (j + 0.5) * FIELD_M)
      else {
        // between the four nearest square metres' middles (or on out from them, at the block's edge)
        const u = (i - 0.5) / 2, v = (j - 0.5) / 2, a = Math.min(PER - 2, Math.max(0, Math.floor(u))), b = Math.min(PER - 2, Math.max(0, Math.floor(v))), H = this.hs
        const p = H[b * PER + a] + (H[b * PER + a + 1] - H[b * PER + a]) * (u - a), q = H[(b + 1) * PER + a] + (H[(b + 1) * PER + a + 1] - H[(b + 1) * PER + a]) * (u - a)
        y = p + (q - p) * (v - b)
        if (!Number.isFinite(y)) y = H[(j >> 1) * PER + (i >> 1)]
      }
      const ok = Number.isFinite(y)
      d[o] = ok ? y : NOWHERE
      d[o + 1] = ok ? at.cover : 0; d[o + 2] = at.tall; d[o + 3] = ok ? at.litter : 0
      if (!ok) continue
      grass = Math.max(grass, at.cover); litter = Math.max(litter, at.litter)
      sum += y; n++
    }
    this.most[s * 2] = grass; this.most[s * 2 + 1] = litter
    this.mid[s] = n ? sum / n : 0
    this.held[s] = `${bx},${bz}`
    this.probe[s] = this.hs[2 * PER + 2]
    this.send(s)
  }

  /** the ground, or what stands on it, changed here: measure again, and show the old until then */
  invalidateWithin(x0: number, z0: number, x1: number, z1: number) {
    for (let s = 0; s < NB * NB; s++) {
      const k = this.held[s]
      if (!k || k[0] === '~') continue
      const [a, b] = k.split(',').map(Number)
      // (a neighbour's edge blends with ours, so one block more)
      if ((a + 1) * BLOCK_M < x0 || a * BLOCK_M > x1 || (b + 1) * BLOCK_M < z0 || b * BLOCK_M > z1) continue
      this.held[s] = `~${k}~`
    }
    this.bx = NaN
  }
  invalidate() { this.invalidateWithin(-Infinity, -Infinity, Infinity, Infinity) }

  get pending() { return this.queue.length }

  /** every block in view that has any of channel k (0 grass, 1 litter): its corner and the nearest the eye can be to it */
  *seen(k: 0 | 1, eye: THREE.Vector3, reach: number): Generator<[x: number, z: number, near: number]> {
    const n = Math.ceil(reach / BLOCK_M), cx = Math.floor(eye.x / BLOCK_M), cz = Math.floor(eye.z / BLOCK_M)
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const a = cx + i, b = cz + j
      if (Math.abs(a - this.bx) >= NB / 2 || Math.abs(b - this.bz) >= NB / 2) continue
      const s = this.slot(a, b)
      if (this.most[s * 2 + k] <= 0.01) continue
      const x = a * BLOCK_M, z = b * BLOCK_M, y = this.mid[s]
      const near = Math.hypot(Math.max(x - eye.x, 0, eye.x - x - BLOCK_M), Math.max(0, Math.abs(eye.y - y) - 2), Math.max(z - eye.z, 0, eye.z - z - BLOCK_M))
      if (near > reach || !sphereSeen(x + BLOCK_M / 2, y + 0.4, z + BLOCK_M / 2, BLOCK_M * 0.71 + 1.5)) continue
      yield [x, z, near]
    }
  }
}

/** reads the map in a vertex shader; four texels, blended by hand (a phone cannot filter floats) */
export const FIELD_GLSL = /* glsl */ `
  uniform highp sampler2D uField;
  uniform vec3 uFieldEye;
  vec4 fieldTexel(ivec2 c) { return texelFetch(uField, ((c % ${FIELD_N}) + ${FIELD_N}) % ${FIELD_N}, 0); }
  vec4 fieldAt(vec2 xz) {
    vec2 q = xz * ${(1 / FIELD_M).toFixed(1)} - 0.5, f = fract(q);
    ivec2 i = ivec2(floor(q));
    vec4 a = fieldTexel(i), b = fieldTexel(i + ivec2(1, 0)), c = fieldTexel(i + ivec2(0, 1)), d = fieldTexel(i + ivec2(1, 1));
    // a texel nobody has measured has no height: it takes its neighbours'
    float top = max(max(a.x, b.x), max(c.x, d.x));
    a.x = a.x < -9e3 ? top : a.x; b.x = b.x < -9e3 ? top : b.x; c.x = c.x < -9e3 ? top : c.x; d.x = d.x < -9e3 ? top : d.x;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float cellHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  vec2 cellTurn(vec2 v, float h) { float k = floor(h * 4.0); return k < 1.0 ? v : k < 2.0 ? vec2(1.0 - v.y, v.x) : k < 3.0 ? 1.0 - v : vec2(v.y, 1.0 - v.x); }
`

// --- the square metre ------------------------------------------------------------------------------

/** blades in a square metre underfoot */
export const BLADES = 1600
/** share of the blades drawn at a distance: all of them to FULL_M, then falling as a power of it */
export const FULL_M = 4.5
export const FALL = 1.7
export const keepAtM = (d: number, quality = 1) => Math.min(1, Math.pow(FULL_M / Math.max(d, 0.01), FALL)) * quality
/** the last blades shrink over this much of the share */
const SHRINK = 0.3
/** the meshes: the share of the blades each holds, and the joints in a blade */
export const RINGS: { share: number; segs: number }[] = [{ share: 1, segs: 3 }, { share: 0.5, segs: 3 }, { share: 0.22, segs: 2 }, { share: 0.09, segs: 2 }, { share: 0.035, segs: 1 }]
export const ringFor = (near: number, quality = 1) => {
  const need = Math.min(1, keepAtM(near, quality))
  let k = 0
  while (k + 1 < RINGS.length && RINGS[k + 1].share >= need) k++
  return k
}

function bladePatch(n: number, segs: number, seed: number): THREE.InstancedBufferGeometry {
  const rnd = rng(seed), nv = segs * 2 + 1
  const pos = new Float32Array(n * nv * 2), at = new Float32Array(n * nv * 4), idx: number[] = []
  // a jittered lattice walked in random order, so any prefix is an even scatter
  const g = Math.ceil(Math.sqrt(BLADES)), cells = Array.from({ length: g * g }, (_, i) => i)
  for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]] }
  const all = cells.map((c) => [((c % g) + rnd()) / g, (Math.floor(c / g) + rnd()) / g, rnd()])
  for (let b = 0; b < n; b++) {
    const [x, z, r] = all[b]
    for (let k = 0; k < nv; k++) {
      const v = b * nv + k
      pos[v * 2] = k === nv - 1 ? 0 : k % 2 ? 1 : -1
      pos[v * 2 + 1] = Math.floor(k / 2) / segs
      at.set([x, z, r, (b + 0.5) / BLADES], v * 4)
    }
    const o = b * nv
    for (let k = 0; k < segs - 1; k++) idx.push(o + k * 2, o + k * 2 + 1, o + k * 2 + 2, o + k * 2 + 1, o + k * 2 + 3, o + k * 2 + 2)
    idx.push(o + nv - 3, o + nv - 2, o + nv - 1)
  }
  const out = new THREE.InstancedBufferGeometry()
  // `position` is what three counts by; two numbers are all a blade's joint needs
  out.setAttribute('position', new THREE.BufferAttribute(pos, 2))
  out.setAttribute('aAt', new THREE.BufferAttribute(at, 4))
  out.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
  return out
}

/** A patch in several weights, and the list of square metres each is drawn at. */
export class PatchDraws {
  readonly group = new THREE.Group()
  private readonly draws: { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; a: THREE.InstancedBufferAttribute; n: number }[]
  private sig = ''
  cells = 0
  private readonly per: number[]
  constructor(geos: THREE.InstancedBufferGeometry[], per: number[], mat: THREE.Material, name: string) {
    this.per = per
    this.draws = geos.map((geo, k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(256 * 2), 2)
      a.setUsage(THREE.DynamicDrawUsage)
      geo.setAttribute('aCell', a)
      geo.instanceCount = 0
      // its corners are the shader's to place
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6)
      const mesh = new THREE.Mesh(geo, mat)
      mesh.name = `${name}${k}`
      mesh.frustumCulled = false
      mesh.userData.casts = false
      this.group.add(mesh)
      return { mesh, geo, a, n: 0 }
    })
  }
  update(field: GroundField, channel: 0 | 1, eye: THREE.Vector3, reach: number, ring: (near: number) => number) {
    const want: [number, number, number][] = [], need = this.draws.map(() => 0)
    let sig = `${field.version}`
    for (const [x, z, near] of field.seen(channel, eye, reach)) {
      const k = Math.min(this.draws.length - 1, ring(near))
      want.push([x, z, k])
      need[k] += BLOCK_M * BLOCK_M
      sig += `;${x},${z},${k}`
    }
    if (sig === this.sig) return
    this.sig = sig
    this.cells = 0
    this.draws.forEach((d, k) => {
      d.n = 0
      if (need[k] * 2 > d.a.array.length) {
        // three keeps the old buffer on the GPU for a geometry whose attribute is swapped: free it
        d.geo.dispose()
        d.a = new THREE.InstancedBufferAttribute(new Float32Array(Math.ceil(need[k] * 1.5) * 2), 2)
        d.a.setUsage(THREE.DynamicDrawUsage)
        d.geo.setAttribute('aCell', d.a)
      }
    })
    for (const [x, z, k] of want) {
      const d = this.draws[k], a = d.a.array as Float32Array
      for (let j = 0; j < BLOCK_M; j++) for (let i = 0; i < BLOCK_M; i++) { a[d.n * 2] = x + i; a[d.n * 2 + 1] = z + j; d.n++ }
    }
    for (const d of this.draws) {
      d.geo.instanceCount = d.n
      d.mesh.visible = d.n > 0
      this.cells += d.n
      if (!d.n) continue
      d.a.clearUpdateRanges()
      d.a.addUpdateRange(0, d.n * 2)
      d.a.needsUpdate = true
    }
  }
  /** blades, or leaves, handed to the graphics card */
  get items() { return this.draws.reduce((s, d, k) => s + d.n * this.per[k], 0) }
  get triangles() { return this.draws.reduce((s, d) => s + (d.n * (d.geo.index?.count ?? 0)) / 3, 0) }
}

export const bladeDraws = (mat: THREE.Material) => new PatchDraws(RINGS.map((r) => bladePatch(Math.round(BLADES * r.share), r.segs, 11)), RINGS.map((r) => Math.round(BLADES * r.share)), mat, 'grass-blades')

/** The blade's vertex shader. Writes vT vRand vMown vNormal vWorld vAbove vDeep, as world/grass.ts lights them. */
export const BLADE_VERT_PARS = /* glsl */ `
  attribute vec4 aAt;    // where in the square metre, a random number, the rank
  attribute vec2 aCell;  // which square metre
  uniform float uTime;
  uniform float uWind;
  uniform float uRadius;
  uniform float uKeep;    // share of the blades this machine draws
  uniform float uPixel;   // metres a pixel covers a metre away
  uniform vec4 uBlade;    // width and lean of what grows here, and the taper of short and of long blades
  varying float vT;
  varying float vRand;
  varying float vMown;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying float vAbove;
  varying float vDeep;    // how far down in the sward: 0 at its top, 1 at the soil
  ${FIELD_GLSL}
  float bladeNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(cellHash(i), cellHash(i + vec2(1.0, 0.0)), f.x), mix(cellHash(i + vec2(0.0, 1.0)), cellHash(i + 1.0), f.x), f.y);
  }
`
export const BLADE_VERT = /* glsl */ `
  float ch = cellHash(aCell);
  vec2 root2 = aCell + cellTurn(aAt.xy, ch);
  float rnd = fract(aAt.z + ch * 7.31), rnd2 = fract(rnd * 57.31), rnd3 = fract(rnd * 313.7);
  vec4 g = fieldAt(root2);
  float dEye = distance(uFieldEye, vec3(root2.x, g.x, root2.y));
  float keep = min(1.0, pow(${FULL_M.toFixed(1)} / max(dEye, 0.01), ${FALL.toFixed(2)})) * uKeep;
  // tall grass has fewer and bigger blades than a lawn
  float wild = smoothstep(0.12, 0.4, g.z);
  float drawn = keep * mix(1.0, 0.28, wild);
  float stay = 1.0 - smoothstep(drawn * ${(1 - SHRINK).toFixed(2)}, drawn, aAt.w);
  stay *= 1.0 - smoothstep(uRadius * 0.72, uRadius, dEye * (0.9 + 0.2 * rnd3));
  // tufts: neighbours share a height and a way to lean
  // the sward's own edge is ragged: a blade stands where its number is under the cover, and where the
  // cover is thin the blades that are left stand together
  stay *= smoothstep(0.0, 0.18, g.y - 0.92 * mix(smoothstep(0.18, 0.82, bladeNoise(root2 * 1.7 + 5.0)) * 0.8 + 0.2 * rnd2, rnd2, smoothstep(0.3, 0.9, g.y)));
  float tuft = bladeNoise(root2 * mix(9.0, 3.1, wild)), wide = bladeNoise(root2 * 0.45 + 31.0);
  float h = g.z * stay * mix(0.72 + 0.4 * rnd, (0.3 + 0.75 * rnd) * (0.55 + 0.9 * tuft) * (0.7 + 0.6 * wide), wild);
  float yaw = 6.2831853 * mix(rnd3, bladeNoise(root2 * mix(6.0, 2.3, wild) + 9.0) * 2.0 + 0.22 * rnd3, 0.62);
  vec3 face = vec3(cos(yaw), 0.0, sin(yaw)), side = vec3(-face.z, 0.0, face.x);
  float lean = mix(0.2 + 1.1 * rnd2, 0.12 + 0.75 * rnd2 * rnd2 + 0.25 * tuft, wild) + uBlade.y;
  // gusts run downwind over the field; a mown blade hardly moves
  vec2 wd = normalize(vec2(0.8, 0.5));
  float gust = bladeNoise(root2 * 0.09 - wd * uTime * 0.55) * 1.3 + bladeNoise(root2 * 0.4 - wd * uTime * 1.5) * 0.5 - 0.55;
  float shake = sin(uTime * (3.0 + 2.0 * rnd) + rnd * 60.0) * 0.07;
  vec3 push = vec3(wd.x, 0.0, wd.y) * (gust * 0.5 + shake) * uWind * mix(0.12, 1.0, wild);
  float t = position.y, it = 1.0 - t;
  vec3 root = vec3(root2.x, g.x - 0.012, root2.y);
  // a blade keeps its length: what it leans it loses in height
  vec3 tip = face * lean + push;
  float up = inversesqrt(1.0 + dot(tip, tip));
  vec3 P2 = (vec3(0.0, 1.0, 0.0) + tip) * up * h, P1 = vec3(0.0, 0.62 * h * mix(1.0, up, 0.5), 0.0) + tip * h * 0.12;
  vec3 curve = 2.0 * it * t * P1 + t * t * P2;
  vec3 tangent = normalize(2.0 * it * P1 + 2.0 * t * (P2 - P1) + vec3(0.0, 1e-5, 0.0));
  vec3 n = normalize(cross(side, tangent));
  // width: a leaf's, grown to cover for the blades left out, and never under a pixel it would flicker in
  float w = mix(0.0082, 0.0080, wild) * (0.7 + 0.6 * rnd) * uBlade.x * pow(max(keep, 0.004), -0.55);
  w = max(w, uPixel * dEye * 0.9) * smoothstep(0.0, 0.25, stay);
  vec3 toCam = normalize(cameraPosition - root - curve);
  w *= (1.0 - pow(t, 1.6) * mix(uBlade.z, uBlade.w, wild)) * (1.0 + 0.6 * (1.0 - abs(dot(toCam, n))));
  vec3 world = root + curve + side * position.x * w * 0.5;
  vT = t; vRand = rnd; vMown = 1.0 - wild;
  // a blade is a gutter, not a ribbon: its two halves face apart
  vNormal = normalize(n + side * position.x * 0.45);
  vWorld = world;
  vAbove = curve.y;
  vDeep = 1.0 - clamp(curve.y / max(g.z * 0.8, 0.01), 0.0, 1.0);
`

// --- fallen leaves ---------------------------------------------------------------------------------

export const LEAVES = 170
/** nearer than this all of them lie there */
export const LITTER_FULL_M = 5
export const LITTER_REACH = 34

/** one square metre of leaves, each two bent halves, some on edge */
export function litterPatch(n: number, seed = 5): THREE.InstancedBufferGeometry {
  const rnd = rng(seed), pos = new Float32Array(n * 6 * 3), at = new Float32Array(n * 6 * 4), idx: number[] = []
  for (let k = 0; k < n; k++) {
    const x = rnd(), z = rnd(), r = rnd()
    for (let v = 0; v < 6; v++) {
      pos.set([v % 2 ? 0.5 : -0.5, Math.floor(v / 2) / 2, 0], (k * 6 + v) * 3)
      at.set([x, z, r, (k + 0.5) / LEAVES], (k * 6 + v) * 4)
    }
    const o = k * 6
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4)
  }
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('aAt', new THREE.BufferAttribute(at, 4))
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
  return g
}
const HEAPS = [1, 0.5, 0.22, 0.09]
export const litterKeep = (d: number, quality = 1) => Math.min(1, Math.pow(LITTER_FULL_M / Math.max(d, 0.01), 1.3)) * quality
export const litterRing = (near: number, quality = 1) => {
  let k = 0
  while (k + 1 < HEAPS.length && HEAPS[k + 1] >= litterKeep(near, quality)) k++
  return k
}
export const litterDraws = (mat: THREE.Material) => new PatchDraws(HEAPS.map((h) => litterPatch(Math.round(LEAVES * h))), HEAPS.map((h) => Math.round(LEAVES * h)), mat, 'fallen-leaves')
export const LITTER_VERT_PARS = /* glsl */ `
  attribute vec4 aAt;
  attribute vec2 aCell;
  uniform float uRadius;
  uniform float uKeep;
  varying vec2 vPUv;
  varying float vRand;
  varying float vAbove;
  varying vec3 vNormal;
  varying vec3 vWorld;
  ${FIELD_GLSL}
`
export const LITTER_VERT = /* glsl */ `
  float ch = cellHash(aCell);
  vec2 root2 = aCell + cellTurn(aAt.xy, ch);
  float rnd = fract(aAt.z + ch * 5.17), rnd2 = fract(rnd * 57.31), rnd3 = fract(rnd * 313.7);
  vec4 g = fieldAt(root2);
  float dEye = distance(uFieldEye, vec3(root2.x, g.x, root2.y));
  float keep = min(1.0, pow(${LITTER_FULL_M.toFixed(1)} / max(dEye, 0.01), 1.3)) * uKeep;
  float stay = (1.0 - smoothstep(keep * 0.75, keep, aAt.w)) * smoothstep(0.0, 0.1, g.w - rnd2) * (1.0 - smoothstep(uRadius * 0.6, uRadius, dEye));
  // the slope it lies on
  vec3 up = normalize(vec3(fieldAt(root2 - vec2(0.5, 0.0)).x - fieldAt(root2 + vec2(0.5, 0.0)).x, 1.0, fieldAt(root2 - vec2(0.0, 0.5)).x - fieldAt(root2 + vec2(0.0, 0.5)).x));
  float yaw = rnd3 * 6.2831853, size = (0.075 + 0.075 * rnd) * stay * pow(max(keep, 0.05), -0.3);
  vec3 along = vec3(cos(yaw), 0.0, sin(yaw));
  along = normalize(along - up * dot(along, up));
  vec3 across = cross(up, along);
  // most lie nearly flat, a few stand on edge against the others; all are curled
  float roll = (rnd2 - 0.5) * abs(rnd2 - 0.5) * 3.4, pitch = (fract(rnd * 911.0) - 0.4) * 0.7;
  across = normalize(across * cos(roll) + up * sin(roll));
  vec3 nrm = normalize(cross(along, across));
  float t = position.y - 0.5, curl = 0.15 + 0.95 * rnd * rnd;
  vec3 dir = normalize(along + nrm * pitch * 0.5);
  vec3 p = dir * t * size + across * position.x * size + nrm * size * curl * (t * t + 0.7 * position.x * position.x);
  vec3 world = vec3(root2.x, g.x + 0.006 + size * (0.12 * abs(roll) + 0.1 * abs(pitch)) + 0.012 * rnd3, root2.y) + p;
  vNormal = normalize(nrm - dir * t * 2.0 * curl - across * position.x * 1.4 * curl);
  if (vNormal.y < 0.0) vNormal = -vNormal;
  vWorld = world;
  float pick = floor(rnd * 4.0);
  vPUv = (vec2(position.x + 0.5, position.y) + vec2(mod(pick, 2.0), floor(pick * 0.5))) * 0.5;
  vRand = rnd2;
  vAbove = clamp((world.y - g.x) / 0.05, 0.0, 1.0);
`
