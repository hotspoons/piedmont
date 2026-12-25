// How detail falls with distance, for everything that grows. One rule, on the CPU and in GLSL.
//
// Rich: the hand-overs must be seamless. So nothing here switches. Every plant has its own
// continuous PIXELS PER METRE, nudged by a random factor of its own so neighbours never change
// together, and everything else is a smooth function of that:
//
//   keep     the share of leaf cards drawn. Cards are stored in random order, so any prefix is a
//            fair sample of the crown; the last few shrink to nothing rather than vanish, and the
//            survivors grow by 1/sqrt(keep) so the crown covers the same area
//   mesh     the share of PIXELS the mesh owns against its impostor. Both sides compare it with the
//            same per-pixel threshold, one inverted, so every pixel has exactly one owner
//
// Pixels per metre, not metres: a zoom, a phone or a larger window moves the hand-over by itself.
// The vertex buffers are drawn as prefixes (BUCKETS). A bucket always holds more cards than `keep`
// asks for, and the extra ones are already collapsed, so moving between buckets cannot show.
export interface LodTuning {
  /** full crown at and above this many pixels a metre */
  full: number
  /** the crown stops thinning here, at `least` of its cards */
  thin: number
  least: number
  /** the mesh starts giving way to the impostor at `swapHi` and is gone at `swapLo` */
  swapHi: number
  swapLo: number
}

export const LOD: LodTuning = { full: 70, thin: 13, least: 0.1, swapHi: 15, swapLo: 10 }

/** half the spread of the per-plant factor: 0.12 is +-12 % of distance */
export const JITTER = 0.12
/** what the shadow pass multiplies a plant's pixels per metre by when it thins the crown */
export const SHADOW_LOD = 0.4
/** the share of a crown's leaf area that casts: leaves lie several deep, so half of them stop nearly as much sun for half the fill */
export const SHADOW_AREA = 0.4
/** and when it hands the shadow from the mesh to the card: sooner than the picture does, the shadow being the blunter of the two */
export const SHADOW_SWAP = 0.6
/** the last holds LOD.least and the cards still shrinking above it */
export const BUCKETS = [1, 0.5, 0.25, 0.13] as const

/** pixels a metre covers at one metre: viewport height over the view's height there */
export function pixelScale(viewportPx: number, fovDeg: number, zoom = 1): number {
  return (viewportPx * zoom) / (2 * Math.tan((fovDeg * Math.PI) / 360))
}

/** A plant's own random number, from where it stands. The GLSL twin is `plantHash`. */
export function plantHash(x: number, z: number): number {
  const f = Math.fround
  const fr = (v: number) => v - Math.floor(v)
  let a = fr(f(x) * 0.1031), b = fr(f(z) * 0.103), c = fr(f(x) * 0.0973)
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33)
  a += d; b += d; c += d
  return fr((a + b) * c)
}

const smooth = (t: number) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u) }

export function keepAt(ppm: number, l: LodTuning = LOD): number {
  const t = Math.min(1, Math.max(0, Math.log(ppm / l.thin) / Math.log(l.full / l.thin)))
  // geometric, so each halving of the crown takes the same ratio of distance
  return Math.pow(l.least, 1 - t)
}

export function meshShare(ppm: number, l: LodTuning = LOD): number {
  return smooth((ppm - l.swapLo) / (l.swapHi - l.swapLo))
}

/** the share of shadow-map texels the mesh casts into, and the crown it casts them with */
export function shadowShare(ppm: number): number { return meshShare(ppm * SHADOW_SWAP) }
export function shadowKeep(ppm: number): number { return keepAt(Math.min(ppm, LOD.full) * SHADOW_LOD) }

/** The smallest prefix that still holds every card `keep` can show, with room for the shrinking edge. */
export function bucketFor(keep: number): number {
  const need = Math.min(1, keep * (1 + EDGE) + 0.004)
  let k = 0
  while (k + 1 < BUCKETS.length && BUCKETS[k + 1] >= need) k++
  return k
}

/** cards ranked within this fraction above `keep` are part-way through shrinking */
export const EDGE = 0.25

/** metres at which a plant with the least favourable random factor has finished handing over */
export function swapDistance(scale: number, l: LodTuning = LOD): number {
  return (scale / l.swapLo) * (1 + JITTER)
}

/** Shared by reference: one write a frame moves every plant, mesh, impostor and shadow. */
export const lodUniforms = {
  /** the viewer's eye, not the camera of the pass: a shadow map must show the crown the viewer sees */
  uLodEye: { value: { x: 0, y: 0, z: 0 } as { x: number; y: number; z: number } },
  uLodPx: { value: 1000 },
  /** full, thin, least, 0 */
  uLodA: { value: [LOD.full, LOD.thin, LOD.least, 0] as number[] },
  /** swapHi, swapLo */
  uLodB: { value: [LOD.swapHi, LOD.swapLo] as number[] },
}

export const LOD_GLSL = /* glsl */ `
  uniform vec3 uLodEye;
  uniform float uLodPx;
  uniform vec4 uLodA;
  uniform vec2 uLodB;
  float plantHash(vec2 p) {
    vec3 q = fract(vec3(p.x * 0.1031, p.y * 0.1030, p.x * 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float plantPpm(vec3 origin, float h) {
    float d = max(0.5, distance(uLodEye, origin));
    return uLodPx / (d * (1.0 + (h * 2.0 - 1.0) * ${JITTER.toFixed(3)}));
  }
  float plantKeep(float ppm) {
    float t = clamp(log(ppm / uLodA.y) / log(uLodA.x / uLodA.y), 0.0, 1.0);
    return pow(uLodA.z, 1.0 - t);
  }
  float plantMesh(float ppm) { return smoothstep(uLodB.y, uLodB.x, ppm); }
  // scale of a card of this rank: 1 in the crown, falling to 0 across the edge, times the regrowth
  float cardScale(float rank, float keep) {
    float edge = 1.0 - smoothstep(keep, keep * ${(1 + EDGE).toFixed(3)} + 0.002, rank);
    if (keep >= 0.999) edge = 1.0;
    return edge / sqrt(keep);
  }
`

/** The per-pixel threshold both sides of a hand-over compare against. */
export const DITHER_GLSL = /* glsl */ `
  float plantDither(vec2 px) { return fract(52.9829189 * fract(dot(floor(px), vec2(0.06711056, 0.00583715)))); }
`

/** What the game is looking through this frame. One call a frame, before anything is chosen. */
export const lodView = { x: 0, y: 0, z: 0, px: 1000, quality: 1, planes: new Float32Array(24), ready: false }
export function setLodView(eye: { x: number; y: number; z: number }, viewProjection: ArrayLike<number>, viewportPx: number, fovDeg: number, zoom = 1): void {
  lodView.x = eye.x; lodView.y = eye.y; lodView.z = eye.z
  lodView.px = pixelScale(viewportPx, fovDeg, zoom)
  const m = viewProjection, p = lodView.planes
  // four side planes; near and far are left out, distance does their work
  for (let k = 0; k < 4; k++) {
    const c = k >> 1, s = k & 1 ? -1 : 1
    let len = 0
    for (let i = 0; i < 4; i++) { const v = m[i * 4 + 3] + s * m[i * 4 + c]; p[k * 4 + i] = v; if (i < 3) len += v * v }
    len = Math.sqrt(len) || 1
    for (let i = 0; i < 4; i++) p[k * 4 + i] /= len
  }
  lodView.ready = true
}
export function sphereSeen(x: number, y: number, z: number, r: number): boolean {
  const p = lodView.planes
  for (let k = 0; k < 16; k += 4) if (p[k] * x + p[k + 1] * y + p[k + 2] * z + p[k + 3] < -r) return false
  return true
}
/** The two sun boxes meshes cast into, as last drawn: a caster outside a box costs its triangles for nothing. */
const boxes = [0, 1].map(() => ({ e: new Float32Array(6), x: 0, y: 0, r: -1 }))
export function noteShadowBox(k: 0 | 1, matrixWorld: ArrayLike<number>, half: number): void {
  const b = boxes[k], m = matrixWorld
  for (let i = 0; i < 3; i++) { b.e[i] = m[i]; b.e[3 + i] = m[4 + i] }
  b.x = m[12] * m[0] + m[13] * m[1] + m[14] * m[2]
  b.y = m[12] * m[4] + m[13] * m[5] + m[14] * m[6]
  b.r = half
}
/** can an upright plant (foot, height, crown radius) throw anything into box k? 3 m spare: the box is a frame old, and the eye moves */
export function boxSees(k: number, x: number, y: number, z: number, h: number, r: number): boolean {
  const b = boxes[k], far = b.r + r + 3
  if (b.r < 0) return true
  for (let i = 0; i < 6; i += 3) {
    const foot = x * b.e[i] + y * b.e[i + 1] + z * b.e[i + 2] - (i ? b.y : b.x), top = foot + h * b.e[i + 1]
    if (Math.min(foot, top) > far || Math.max(foot, top) < -far) return false
  }
  return true
}
/** hand the frame's numbers to every plant program */
export function publishLod(): void {
  const e = lodUniforms.uLodEye.value
  e.x = lodView.x; e.y = lodView.y; e.z = lodView.z
  lodUniforms.uLodPx.value = lodView.px * lodView.quality
}
