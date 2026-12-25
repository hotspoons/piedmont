// Concrete that was poured in flags: the walk, the kerb, the gutter pan and the ramp's dome pad.
//
// What makes a sidewalk read as one is not its colour, it is the JOINTS: a tooled groove with a
// smooth troweled margin every five feet, and each flag a slightly different grey because it was a
// different batch or was replaced in a different year. All of it is computed from the surface's own
// frame, uv in METRES (x across the walk from its road side, y along it), and every line fades by
// filter width, so nothing shimmers down a long street.
//
// `aFlag` picks what is poured, per vertex, so one material draws the lot in one call a chunk:
//   0 a broom-finished walk   1 kerb and gutter   2 a yellow dome pad   3 brick   4 wide city flags
//   5 a red dome pad   6 a storm drain's grate   7 its throat   8 turf
import * as THREE from 'three'
import { chainCompile, injectWetStreak } from './shading'
import { PAVE_LIB_GLSL, PAVE_ORIGIN_GLSL, paveTextures } from './pavetex'
import { paveDetail } from './pavement'

export const FLAG = { walk: 0, kerb: 1, domes: 2, brick: 3, city: 4, domesRed: 5, grate: 6, throat: 7, turf: 8, soil: 9 } as const

const FRAG = /* glsl */ `
varying vec2 vFgW;
varying vec3 vFg;
varying vec2 vFgA;
uniform sampler2D fgTurf;
uniform float fgTurfOn;
uniform float pvDetail;
${PAVE_LIB_GLSL}
vec2 fgTilt = vec2(0.0);
float fgRough = 0.92;
vec3 fgSurface() {
  vec2 uv = vFg.xy;
  float kind = floor(vFg.z + 0.5);
  vec2 wx = dFdx(vFgW), wy = dFdy(vFgW);
  float px = max(1e-4, max(length(wx), length(wy)));
  float pu = max(1e-4, fwidth(uv.x)), pv = max(1e-4, fwidth(uv.y));
  vec4 m1 = texture2D(pvMac, vFgW / 32.0);
  vec4 m2 = texture2D(pvMac, vFgW / 4.0);
  float near = 1.0 - smoothstep(0.006, 0.02, px);
  vec3 grey = vec3(0.315, 0.305, 0.284);
  if (kind == 2.0 || kind == 5.0) {
    // TRUNCATED DOMES: 23 mm domes at 60 mm, on a cast plate in federal yellow or brick red
    vec2 c = (fract(uv / 0.06) - 0.5) * 0.06;
    float r = length(c), show = 1.0 - smoothstep(0.01, 0.03, px);
    float top = pvIn(r - 0.0065, px), side = pvIn(r - 0.0115, px) * (1.0 - top);
    fgTilt = side * show * c / max(r, 1e-4) * 0.8;
    vec3 plate = mix(vec3(0.46, 0.27, 0.035), vec3(0.20, 0.052, 0.034), step(4.5, kind));
    fgRough = 0.8;
    return plate * (0.72 + 0.35 * m2.r) * (1.0 + 0.22 * show * (top - 0.4 * (1.0 - top - side)));
  }
  if (kind == 8.0) {
    // THE LAWN'S OWN TURF, on the lawn's own coordinates (strip.ts, mown), so the bank has no edge.
    // Until the photograph is in, a plain green of the same value.
    fgRough = 1.0;
    if (fgTurfOn < 0.5) return vec3(0.075, 0.095, 0.03);
    vec3 a = texture2D(fgTurf, vFgA * 0.5).rgb, b = texture2D(fgTurf, vFgA * 0.137 + vec2(0.31, 0.77)).rgb;
    return mix(a, b, 0.4) * (0.22 + 0.13 * m1.r);
  }
  if (kind == 9.0) {
    // A TREE PIT: shredded bark, dark where it is damp, chips by the metre close to
    float chip = texture2D(pvMac, vFgW * 2.0).a, damp = m2.g;
    fgRough = 1.0;
    fgTilt = (vec2(chip, texture2D(pvMac, vFgW * 1.5).a) - 0.5) * 0.5 * near;
    return mix(vec3(0.052, 0.034, 0.022), vec3(0.105, 0.072, 0.047), mix(0.5, chip, near)) * (0.75 + 0.5 * damp);
  }
  if (kind == 7.0) { fgRough = 1.0; return vec3(0.006); }
  if (kind == 6.0) {
    // cast bars across the flow, a frame round them, black between
    vec2 b = abs(uv - vec2(0.75, 0.2));
    float frame = pvIn(pvBox(b, vec2(0.46, 0.17)), max(pu, pv));
    float bars = (1.0 - smoothstep(0.02, 0.06, px)) * pvIn(abs(fract(uv.x / 0.075) - 0.5) * 0.075 - 0.02, pu) * pvIn(pvBox(b, vec2(0.42, 0.14)), max(pu, pv));
    fgRough = mix(0.92, 0.6, frame);
    return mix(grey * 0.85, mix(vec3(0.075, 0.068, 0.06), vec3(0.008), bars), frame);
  }
  if (kind == 3.0) {
    // RUNNING BOND, 100 by 200 mm, the courses across the walk, sand in the joints
    vec2 q = vec2(uv.x / 0.2, uv.y / 0.1);
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 id = floor(q), f = (fract(q) - 0.5) * vec2(0.2, 0.1);
    float t = pvHash(id), show = 1.0 - smoothstep(0.02, 0.05, px);
    vec3 b = mix(vec3(0.17, 0.062, 0.042), vec3(0.26, 0.105, 0.068), mix(0.5, t, show));
    b *= 0.8 + 0.4 * m2.r;
    vec2 e = vec2(0.1, 0.05) - abs(f);
    float j = max(pvLine(e.x, 0.004, pu), pvLine(e.y, 0.004, pv));
    fgTilt = (pvHash2(id) - 0.5) * 0.07 * show;
    return mix(b, vec3(0.13, 0.115, 0.09), j * 0.8);
  }
  // a flag's length along the walk: five feet, a three-metre kerb stone, or the city's wide square
  float len = kind == 1.0 ? 3.0 : kind == 4.0 ? 1.83 : 1.524;
  float wid = kind == 4.0 ? 1.83 : 1e3;
  vec2 g = vec2(uv.x / wid, uv.y / len);
  vec2 id = floor(g);
  vec2 h = pvHash2(id + 17.0 * kind);
  float du = (0.5 - abs(fract(g.x) - 0.5)) * wid, dv = (0.5 - abs(fract(g.y) - 0.5)) * len;
  float edge = min(du, dv);
  // batch to batch; one flag in nine was replaced and is still pale, one in twelve has gone dark
  float tone = 0.87 + 0.22 * h.x;
  tone = h.y > 0.89 ? 1.22 : h.y < 0.08 ? 0.72 : tone;
  vec3 col = grey * tone * (1.0 + (m1.r - 0.5) * 0.4 + (m2.g - 0.5) * 0.3);
  // rain takes the dirt to the low edge, tyres and leaves leave their own
  col *= 1.0 - 0.3 * smoothstep(0.6, 0.86, m1.g) - 0.16 * smoothstep(0.58, 0.8, m2.r);
  if (near > 0.0) {
    // the broom, drawn across the walk, and the sand grain under it
    float broom = sin(uv.y * 1250.0 + 9.0 * m2.a) * (1.0 - smoothstep(0.0012, 0.0025, pv));
    float margin = kind == 1.0 ? 0.0 : smoothstep(0.035, 0.045, edge);
    float grain = texture2D(pvMac, vFgW * 1.5).a - 0.5;
    col *= 1.0 + near * (0.05 * broom * margin + 0.22 * grain);
    fgTilt = vec2(0.0, 0.05 * broom * margin * near);
  }
  // the troweled margin catches the light either side of the groove; far off it is all one line
  col *= 1.0 + 0.09 * (pvLine(dv, 0.045, pv) - pvLine(dv, 0.012, pv));
  float joint = max(pvLine(dv, 0.006, pv), pvLine(du, 0.006, pu));
  col = mix(col, vec3(0.055, 0.052, 0.045), joint * 0.85);
  if (pvDetail > 0.5) {
    // a crack in one flag in six, wandering; and the joints an old walk has let the grass into
    float cr = pvLine((m2.b - 0.005) * 0.4, 0.0022, px) * step(0.83, pvHash(id + 5.0));
    col = mix(col, vec3(0.05), cr * 0.8);
    float weed = pvLine(dv + (m2.a - 0.5) * 0.02, 0.014, pv) * smoothstep(0.5, 0.75, m2.g) * step(0.45, m1.g) * (kind == 1.0 ? 0.35 : 1.0);
    col = mix(col, vec3(0.045, 0.075, 0.018) * (0.7 + 0.8 * m2.a), weed * 0.85);
  }
  return col;
}
`
type Shader = { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }
let mat: THREE.MeshStandardMaterial | null = null
const turf: { value: THREE.Texture | null } = { value: null }
const turfOn = { value: 0 }
/** the photograph the verge is laid with, for the bank behind a kerb */
export function setTurf(t: THREE.Texture | null): void {
  turf.value = t
  turfOn.value = t ? 1 : 0
}
/** one material for every pour on every street */
export function flagMaterial(): THREE.MeshStandardMaterial {
  if (mat) return mat
  mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, side: THREE.DoubleSide })
  mat.name = 'flags'
  const { agg, mac } = paveTextures()
  chainCompile(mat, (s: Shader) => {
    Object.assign(s.uniforms, { pvAgg: { value: agg }, pvMac: { value: mac }, pvDetail: paveDetail, fgTurf: turf, fgTurfOn: turfOn })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aFlag;\nvarying vec2 vFgW;\nvarying vec3 vFg;\nvarying vec2 vFgA;\n${PAVE_ORIGIN_GLSL}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFgA = (modelMatrix * vec4(position, 1.0)).xz;\nvFgW = vFgA - paveOrigin();\nvFg = aFlag;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG}`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= fgSurface();')
      .replace('#include <metalnessmap_fragment>', 'roughnessFactor *= fgRough;\n#include <metalnessmap_fragment>')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(fgTilt.x, 0.0, fgTilt.y, 0.0)).xyz);')
    injectWetStreak(s)
  }, 'flags')
  return mat
}
