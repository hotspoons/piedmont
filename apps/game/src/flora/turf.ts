// Turf as the ground wears it: the same blades the graphics card plants, seen from above and painted on.
//
// The sheet is a picture of the sward itself, not of its colour: how far up its blade a pixel is, which
// blade it is, how high it stands over the soil. The colour comes from `swardColour`, which the standing
// blades use too, so a lawn is one lawn whether its blades are geometry or paint, in every season.
import * as THREE from 'three'
import { UPKEEP_PARS, upkeepUniforms } from '../visuals/upkeep'

/** what grass looks like this season, one set for the blades, the tufts and the ground under them (world/grass.ts writes it) */
export const swardUniforms = {
  ...upkeepUniforms,
  uSwBase: { value: new THREE.Color(0.2, 0.25, 0.1) },
  uSwTip: { value: new THREE.Color(0.4, 0.4, 0.2) },
  uSwDry: { value: 0.3 },
  /** the share of the sward that has gone dormant, and what it goes to: the pale tan of dead grass, not gold */
  uSwFade: { value: 0 },
  uSwStraw: { value: new THREE.Color(0xa39677) },
  uSwSheet: { value: null as THREE.Texture | null },
  /** how a painted blade is lit against a standing one (measured: docs/dev/flora.md) */
  uSwGain: { value: new THREE.Color(1.6, 1.6, 1.2) },
}

/** the sward's mean colour from far off, before the light: what is still green and what is not, together */
export const swardMean = (out: THREE.Color, g: { base: THREE.Color; tip: THREE.Color; dry: number; fade: number }) =>
  out.copy(g.base).lerp(g.tip, 0.3 * g.dry).lerp(swardUniforms.uSwStraw.value, g.fade * 0.8).multiplyScalar(0.72)

/**
 * The colour of standing grass: a mix of blades at every stage, not one colour with noise on it.
 * `k` runs from a blade still growing to one gone to straw, and is moved by the patch it stands in
 * (metres, and tens of metres), by the blade, and by the way up it.
 *
 * WINTER IS TWO GRASSES. A lawn or a verge is a mix of kinds that stop growing in the cold and kinds that do
 * not, and they stand in patches from a hand to a few metres across: dead tan here, dark green tufts beside it.
 * One colour between the two is a lawn nobody has seen. `uSwFade` is how much has gone.
 */
export const SWARD_GLSL = /* glsl */ `
  uniform vec3 uSwBase;
  uniform vec3 uSwTip;
  uniform float uSwDry;
  uniform float uSwFade;
  uniform vec3 uSwStraw;
  float swardHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float swardNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(swardHash(i), swardHash(i + vec2(1.0, 0.0)), f.x), mix(swardHash(i + vec2(0.0, 1.0)), swardHash(i + 1.0), f.x), f.y);
  }
  ${UPKEEP_PARS}
  // how well this lawn is kept (world/upkeep.ts): whoever draws it says so first
  float swPlace = 0.5;
  // where nothing is left of it but earth: a few hands across, in groups
  float swardBare(vec2 at) {
    float l = upAmt(uUpA.x, swPlace);
    if (l <= 0.0) return 0.0;
    float n = swardNoise(at * 0.42 + 17.0) * 0.5 + swardNoise(at * 1.55) * 0.31 + swardNoise(at * 5.1 + 3.0) * 0.19;
    return smoothstep(0.81 - 0.27 * l, 0.9 - 0.25 * l, n) * min(1.0, l * 3.0);
  }
  // NOBODY SOWED THESE. Clover in patches, darker and bluer than the grass; crabgrass in flat stars, lime green
  // until the frost takes it; dandelions wherever there is room. px: metres a pixel
  vec3 swardWeeds(vec3 c, vec2 at, float t, float blade, float px) {
    float w = upAmt(uUpA.z, swPlace);
    if (w <= 0.0) return c;
    float frost = clamp(uSwFade * 1.5, 0.0, 1.0);
    float bed = swardNoise(at * 0.62 + 50.0) * 0.6 + swardNoise(at * 2.6 + 9.0) * 0.4;
    float clover = smoothstep(0.76 - 0.3 * w, 0.82 - 0.3 * w, bed) * (1.0 - 0.6 * frost);
    c = mix(c, vec3(uSwBase.g * 0.34, uSwBase.g * 0.78, uSwBase.g * 0.3) * (0.75 + 0.5 * blade), clover * 0.8);
    vec2 g = at / 1.15, id = floor(g);
    vec2 to = fract(g) - 0.5 - 0.42 * (vec2(swardHash(id + 2.0), swardHash(id + 5.0)) - 0.5);
    float r = length(to), wide = 0.13 + 0.24 * swardHash(id + 8.0), arm = 0.72 + 0.28 * sin(atan(to.y, to.x) * 9.0 + 20.0 * swardHash(id));
    float crab = step(swardHash(id + 13.0), 0.62 * w) * smoothstep(wide * arm, wide * arm * 0.55, r);
    c = mix(c, mix(vec3(uSwBase.g * 0.98, uSwBase.g * 1.22, uSwBase.g * 0.3), vec3(0.21, 0.135, 0.085), frost) * (0.8 + 0.4 * blade), crab * 0.78);
    // in flower: the heads stand over the lawn, so they are on the ends of the blades and on the paint
    float yellow = floor(uUpD.z) * 0.01, white = fract(uUpD.z), top = smoothstep(0.42, 0.72, t);
    if (px < 0.09 && yellow + white > 0.02) {
      float far_ = smoothstep(0.02, 0.09, px);
      vec2 d = at / 0.31, di = floor(d);
      float here = step(swardHash(di + 31.0), w * w * yellow * 0.62 * smoothstep(0.3, 0.7, swardNoise(at * 0.35 + 70.0)));
      vec2 dc = (fract(d) - 0.5 - 0.6 * (vec2(swardHash(di + 1.0), swardHash(di + 4.0)) - 0.5)) * 0.31;
      float head = here * smoothstep(0.034 + px, 0.022, length(dc));
      // one in four has gone to seed
      c = mix(c, swardHash(di + 47.0) > 0.76 ? vec3(0.42, 0.42, 0.38) : vec3(0.62, 0.4, 0.012), head * top * (1.0 - far_));
      vec2 e = at / 0.115, ei = floor(e);
      float blossom = step(swardHash(ei + 61.0), 0.5 * white) * clover * smoothstep(0.017 + px, 0.01, length((fract(e) - 0.5) * 0.115));
      c = mix(c, vec3(0.5, 0.48, 0.42), blossom * top * (1.0 - far_));
    }
    return c;
  }
  vec3 swardColour(vec2 at, float t, float blade, float clump) {
    float patch_ = swardNoise(at * 0.055) * 0.5 + swardNoise(at * 0.23 + 7.0) * 0.32 + clump * 0.18;
    float k = uSwDry * 0.42 + (patch_ - 0.5) * 0.95 + (blade - 0.5) * 0.55 + t * 0.22;
    vec3 green = uSwBase * vec3(0.66, 0.92, 0.6);
    vec3 c = mix(green, uSwBase, smoothstep(0.05, 0.42, k));
    c = mix(c, uSwTip, smoothstep(0.45, 0.95, k));
    // the odd dead or red stem
    c = mix(c, uSwTip * vec3(0.78, 0.58, 0.42), step(0.93, blade) * 0.6);
    if (uSwFade > 0.001) {
      float lie = swardNoise(at * 0.8 + 3.0) * 0.34 + swardNoise(at * 2.9 + 11.0) * 0.4 + swardNoise(at * 0.09 + 23.0) * 0.26;
      // the sum of three noises keeps to the middle: spread it, so that a share of 0.6 is six tenths of the ground
      float gone = smoothstep(-0.3, 0.3, uSwFade - (0.5 + (lie - 0.5) * 1.6) + (blade - 0.5) * 0.75);
      // from far off a pixel is many patches: their mean, not one of them
      vec2 px = fwidth(at);
      gone = mix(gone, uSwFade, smoothstep(0.12, 0.7, max(px.x, px.y)) * 0.8);
      c = mix(c, uSwStraw * (0.6 + 0.55 * fract(blade * 5.7)) * mix(0.75, 1.0, t), gone * 0.94);
    }
    if (uUpA.x + uUpA.z > 0.0) {
      vec2 fp = fwidth(at);
      // starved and scorched where it is thin, before it is gone altogether
      float thin = upAmt(uUpA.x, swPlace);
      c = mix(c, uSwStraw * (0.5 + 0.4 * blade), 0.75 * thin * smoothstep(0.42, 0.78, swardNoise(at * 0.42 + 17.0) * 0.6 + swardNoise(at * 1.55) * 0.4));
      c = swardWeeds(c, at, t, blade, max(fp.x, fp.y));
    }
    return c * mix(0.62, 1.0, smoothstep(0.0, 0.55, t));
  }
`

/**
 * Blades stand up and face the sun, and pass its light through; the ground they are painted on is flat. The
 * same turf, geometry against paint, measured from above and aslant (sward.html): half as bright again under
 * a high sun, twice as bright under a low one, and yellower. This makes the paint agree.
 */
export function swardGain(sunHeight: number): void {
  const k = 1.35 + 0.24 / Math.max(0.16, sunHeight)
  swardUniforms.uSwGain.value.setRGB(k, k, k * 0.74)
}

/** metres the sheet covers */
export const SHEET_M = 2.4

/** The sward from above: r the way up the blade, g the blade's own number, b its height over the soil (0: soil). */
export function swardSheet(size = 1024): THREE.Texture {
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const c = cv.getContext('2d')!
  let seed = 7
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff)
  c.fillStyle = 'rgb(0,128,0)'
  c.fillRect(0, 0, size, size)
  c.lineCap = 'butt'
  const px = size / SHEET_M, n = Math.round(SHEET_M * SHEET_M * 3400), SEG = 3
  for (let i = 0; i < n; i++) {
    // the lowest first; a tall one lies over the rest
    const high = 0.25 + 0.75 * (i / n), x = rnd() * size, y = rnd() * size, a = rnd() * 6.2832, l = (0.035 + 0.075 * rnd()) * px, bend = (rnd() - 0.5) * l * 0.7, own = Math.round(rnd() * 255)
    const w = (0.0045 + 0.004 * rnd()) * px, cs = Math.cos(a), sn = Math.sin(a), m = l + 2
    const at = (t: number): [number, number] => { const q = 2 * t * (1 - t) * bend; return [cs * l * t - sn * q, sn * l * t + cs * q] }
    for (const dx of x < m ? [0, size] : x > size - m ? [0, -size] : [0]) for (const dy of y < m ? [0, size] : y > size - m ? [0, -size] : [0]) for (let k = 0; k < SEG; k++) {
      const t0 = k / SEG, t1 = (k + 1) / SEG, [ax, ay] = at(t0), [bx, by] = at(t1 + 0.03), t = (t0 + t1) / 2
      c.strokeStyle = `rgb(${Math.round(255 * t)},${own},${Math.round(255 * high * (0.45 + 0.55 * t))})`
      c.lineWidth = Math.max(0.8, w * (1.1 - 0.7 * t))
      c.beginPath()
      c.moveTo(x + dx + ax, y + dy + ay)
      c.lineTo(x + dx + bx, y + dy + by)
      c.stroke()
    }
  }
  const t = new THREE.CanvasTexture(cv)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.NoColorSpace
  t.anisotropy = 8
  return t
}

/**
 * The painted sward at a spot: its colour, and how much of the ground it hides. `tall` is how high it stands.
 * Two layers of the sheet, turned against each other, the higher blade in front: twice the blades and no
 * repeat to see. Looked at aslant the tips move over the roots, as they do in a real lawn.
 */
export const TURF_PARS = /* glsl */ `
  uniform sampler2D uSwSheet;
  uniform vec3 uSwGain;
  ${SWARD_GLSL}
  vec4 swardPaint(vec3 wp, float tall) {
    vec3 v = normalize(cameraPosition - wp);
    vec2 slip = v.xz / max(v.y, 0.22) * min(tall, 0.16) * 0.7;
    float wild = smoothstep(0.12, 0.4, tall), s = ${(1 / SHEET_M).toFixed(5)} * mix(1.0, 0.62, wild);
    mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
    vec4 a = texture2D(uSwSheet, (wp.xz + slip * 0.6) * s), b = texture2D(uSwSheet, turn * (wp.xz + slip * 0.6) * s * 0.79 + 0.37);
    a = texture2D(uSwSheet, (wp.xz + slip * a.b) * s);
    b = texture2D(uSwSheet, turn * (wp.xz + slip * b.b) * s * 0.79 + 0.37);
    vec4 c = a.b > b.b ? a : b;
    vec3 col = swardColour(wp.xz, c.r, c.g, 0.5) * (0.8 + 0.4 * c.g);
    // light comes down through the blades above, as it does among the standing ones
    col *= exp(-(1.0 - c.b) * mix(1.5, 2.0, wild)) * uSwGain;
    return vec4(col, smoothstep(0.02, 0.3, c.b));
  }
`
