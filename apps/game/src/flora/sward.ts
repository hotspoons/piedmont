// Grass as geometry, and the leaves lying in it: every blade near the eye is a curved strip of its own,
// planted by the graphics card.
//
// THE GROUND IS A PICTURE (groundmap.ts): how high it is, how much of it is grass, how tall that stands and
// how much leaf litter lies there, drawn from above by the ground's own shaders. The vertex shader plants
// each blade on it, so a kerb, a lawn's edge and a wood's floor are where the ground shows them, and there
// is nothing to wait for: a car at any speed drives into grass that is already there.
//
// A PATCH IS FOUR METRES SQUARE, sixteen square metres of the same blades, each turned its own way. A frame
// uploads the list of patches in view and nothing else.
//
// NOTHING SWITCHES. Every blade has a rank; the share drawn is a smooth function of distance, the last
// few shrink into the ground, and the rest widen to cover what the lost ones did. The meshes with fewer
// blades and fewer joints (RINGS) always hold more blades than the share asks for.
import * as THREE from 'three'
import { rng } from './leafatlas'
import { sphereSeen } from './lodmath'

/** metres a side of the patch the blades and the leaves are planted in */
export const PATCH_M = 4

/** reads the map in a vertex shader; four texels, blended by hand (a phone cannot filter floats) */
export const FIELD_GLSL = /* glsl */ `
  uniform highp sampler2D uField;
  uniform vec4 uFieldBox;
  uniform vec3 uFieldEye;
  vec4 fieldTexel(ivec2 c) { int n = int(uFieldBox.w); return any(lessThan(c, ivec2(0))) || any(greaterThanEqual(c, ivec2(n))) ? vec4(0.0) : texelFetch(uField, ivec2(c.x, n - 1 - c.y), 0); }
  // Where nothing grows the height is a road's or a roof's, and no blade's business: a blade at the edge
  // stands on the ground beside it. All four bare: y and w are 0
  vec4 fieldAt(vec2 xz) {
    vec2 q = (xz - uFieldBox.xy) * uFieldBox.z - 0.5, f = fract(q);
    ivec2 i = ivec2(floor(q));
    vec4 a = fieldTexel(i), b = fieldTexel(i + ivec2(1, 0)), c = fieldTexel(i + ivec2(0, 1)), d = fieldTexel(i + ivec2(1, 1));
    vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
    vec4 on = w * step(vec4(0.002), vec4(a.y + a.w, b.y + b.w, c.y + c.w, d.y + d.w)) + vec4(1e-7);
    float sum = on.x + on.y + on.z + on.w;
    return vec4((a.x * on.x + b.x * on.y + c.x * on.z + d.x * on.w) / sum, a.y * w.x + b.y * w.y + c.y * w.z + d.y * w.w,
      (a.z * on.x + b.z * on.y + c.z * on.z + d.z * on.w) / sum, a.w * w.x + b.w * w.y + c.w * w.z + d.w * w.w);
  }
  float cellHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  vec2 cellTurn(vec2 v, float h) { float k = floor(h * 4.0); return k < 1.0 ? v : k < 2.0 ? vec2(1.0 - v.y, v.x) : k < 3.0 ? 1.0 - v : vec2(v.y, 1.0 - v.x); }
`

// --- the square metre ------------------------------------------------------------------------------

/** blades in a square metre underfoot */
export const BLADES = 1600
/** share of the blades drawn at a distance: all of them to FULL_M, then falling as a power of it */
export const FULL_M = 6
export const FALL = 1.6
export const keepAtM = (d: number, quality = 1) => Math.min(1, Math.pow(FULL_M / Math.max(d, 0.01), FALL)) * quality
/** the last blades shrink over this much of the share */
const SHRINK = 0.3
/** the meshes: the share of the blades each holds, and the joints in a blade */
export const RINGS: { share: number; segs: number }[] = [{ share: 1, segs: 3 }, { share: 0.5, segs: 3 }, { share: 0.22, segs: 2 }, { share: 0.09, segs: 2 }, { share: 0.035, segs: 1 }, { share: 0.013, segs: 1 }]
export const ringFor = (near: number, quality = 1) => {
  const need = Math.min(1, keepAtM(near, quality))
  let k = 0
  while (k + 1 < RINGS.length && RINGS[k + 1].share >= need) k++
  return k
}

/** `make` lays one square metre; this puts it in each square metre of a patch. The whole part of aAt.xy says which. */
const SUB: [number, number][] = Array.from({ length: PATCH_M * PATCH_M }, (_, i) => [i % PATCH_M, Math.floor(i / PATCH_M)])

function bladePatch(n: number, segs: number, seed: number): THREE.InstancedBufferGeometry {
  const rnd = rng(seed), nv = segs * 2 + 1, per = PATCH_M * PATCH_M
  const pos = new Float32Array(n * per * nv * 2), at = new Float32Array(n * per * nv * 4), idx = new Uint32Array(n * per * (segs * 2 - 1) * 3)
  // a jittered lattice walked in random order, so any prefix is an even scatter
  const g = Math.ceil(Math.sqrt(BLADES)), cells = Array.from({ length: g * g }, (_, i) => i)
  for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]] }
  const all = cells.map((c) => [((c % g) + rnd() * 0.99) / g, (Math.floor(c / g) + rnd() * 0.99) / g, rnd()])
  let b = 0, q = 0
  for (const [sx, sz] of SUB) for (let i = 0; i < n; i++, b++) {
    const [x, z, r] = all[i], o = b * nv
    for (let k = 0; k < nv; k++) {
      const v = o + k
      pos[v * 2] = k === nv - 1 ? 0 : k % 2 ? 1 : -1
      pos[v * 2 + 1] = Math.floor(k / 2) / segs
      at[v * 4] = sx + x; at[v * 4 + 1] = sz + z; at[v * 4 + 2] = r; at[v * 4 + 3] = (i + 0.5) / BLADES
    }
    for (let k = 0; k < segs - 1; k++) { idx.set([o + k * 2, o + k * 2 + 1, o + k * 2 + 2, o + k * 2 + 1, o + k * 2 + 3, o + k * 2 + 2], q); q += 6 }
    idx.set([o + nv - 3, o + nv - 2, o + nv - 1], q); q += 3
  }
  const out = new THREE.InstancedBufferGeometry()
  // `position` is what three counts by; two numbers are all a blade's joint needs
  out.setAttribute('position', new THREE.BufferAttribute(pos, 2))
  out.setAttribute('aAt', new THREE.BufferAttribute(at, 4))
  out.setIndex(new THREE.BufferAttribute(idx, 1))
  return out
}

/** A patch in several weights, and the list of places each is drawn at. */
export class PatchDraws {
  readonly group = new THREE.Group()
  private readonly draws: { geo: THREE.InstancedBufferGeometry; mesh: THREE.Mesh; a: THREE.InstancedBufferAttribute; n: number }[]
  private readonly per: number[]
  readonly side: number
  constructor(geos: THREE.InstancedBufferGeometry[], per: number[], mat: THREE.Material, name: string, side = PATCH_M, room = 1024) {
    this.per = per
    this.side = side
    this.draws = geos.map((geo, k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(room * 2), 2)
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
  /** every patch in view within reach, at the weight its nearest corner asks for */
  update(ground: (x: number, z: number) => number, eye: THREE.Vector3, reach: number, ring: (near: number) => number) {
    const M = this.side, n = Math.ceil(reach / M), cx = Math.floor(eye.x / M), cz = Math.floor(eye.z / M)
    for (const d of this.draws) d.n = 0
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const x = (cx + i) * M, z = (cz + j) * M
      const dx = Math.max(x - eye.x, 0, eye.x - x - M), dz = Math.max(z - eye.z, 0, eye.z - z - M), flat = dx * dx + dz * dz
      if (flat > reach * reach) continue
      const y = ground(x + M / 2, z + M / 2)
      if (y !== y) continue
      const near = Math.sqrt(flat + Math.max(0, Math.abs(eye.y - y) - M / 2) ** 2)
      // half the patch's diagonal, and what a slope and the grass itself add to it
      if (near > reach || !sphereSeen(x + M / 2, y + 0.4, z + M / 2, M * 0.85 + 1)) continue
      const d = this.draws[Math.min(this.draws.length - 1, ring(near))]
      if (d.n * 2 >= d.a.array.length) continue
      const a = d.a.array as Float32Array
      a[d.n * 2] = x; a[d.n * 2 + 1] = z; d.n++
    }
    for (const d of this.draws) {
      d.geo.instanceCount = d.n
      d.mesh.visible = d.n > 0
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

export const bladeDraws = (mat: THREE.Material) => new PatchDraws(RINGS.map((r) => bladePatch(Math.round(BLADES * r.share), r.segs, 11)), RINGS.map((r) => Math.round(BLADES * r.share) * PATCH_M * PATCH_M), mat, 'grass-blades')

/** The blade's vertex shader. Writes vT vRand vMown vNormal vWorld vAbove vDeep, as world/grass.ts lights them. */
export const BLADE_VERT_PARS = /* glsl */ `
  attribute vec4 aAt;    // where in the patch, a random number, the rank
  attribute vec2 aCell;  // the patch's corner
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
  // one of the patch's square metres, turned its own way
  vec2 cell = aCell + floor(aAt.xy);
  float ch = cellHash(cell);
  vec2 root2 = cell + cellTurn(fract(aAt.xy), ch);
  float rnd = fract(aAt.z + ch * 7.31), rnd2 = fract(rnd * 57.31), rnd3 = fract(rnd * 313.7);
  vec4 g = fieldAt(root2);
  float dEye = distance(uFieldEye, vec3(root2.x, g.x, root2.y));
  float keep = min(1.0, pow(${FULL_M.toFixed(1)} / max(dEye, 0.01), ${FALL.toFixed(2)})) * uKeep;
  // tall grass has fewer and bigger blades than a lawn
  float wild = smoothstep(0.12, 0.4, g.z);
  float drawn = keep * mix(1.0, 0.28, wild);
  float stay = 1.0 - smoothstep(drawn * ${(1 - SHRINK).toFixed(2)}, drawn, aAt.w);
  // a lawn is its painted ground sooner than a meadow is
  float reach = uRadius * mix(0.62, 1.0, wild);
  stay *= 1.0 - smoothstep(reach * 0.45, reach, dEye * (0.8 + 0.2 * rnd3));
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

/** a patch of leaves, each two bent halves, some on edge */
export function litterPatch(n: number, seed = 5): THREE.InstancedBufferGeometry {
  const rnd = rng(seed), per = PATCH_M * PATCH_M, pos = new Float32Array(n * per * 6 * 3), at = new Float32Array(n * per * 6 * 4), idx: number[] = []
  const all = Array.from({ length: n }, () => [rnd() * 0.999, rnd() * 0.999, rnd()])
  let k = 0
  for (const [sx, sz] of SUB) for (let i = 0; i < n; i++, k++) {
    const [x, z, r] = all[i]
    for (let v = 0; v < 6; v++) {
      pos.set([v % 2 ? 0.5 : -0.5, Math.floor(v / 2) / 2, 0], (k * 6 + v) * 3)
      at.set([sx + x, sz + z, r, (i + 0.5) / LEAVES], (k * 6 + v) * 4)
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
export const litterDraws = (mat: THREE.Material) => new PatchDraws(HEAPS.map((h) => litterPatch(Math.round(LEAVES * h))), HEAPS.map((h) => Math.round(LEAVES * h) * PATCH_M * PATCH_M), mat, 'fallen-leaves')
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
  // one of the patch's square metres, turned its own way
  vec2 cell = aCell + floor(aAt.xy);
  float ch = cellHash(cell);
  vec2 root2 = cell + cellTurn(fract(aAt.xy), ch);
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
