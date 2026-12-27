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
//   5 a red dome pad   6 a storm drain's grate   7 its throat   8 turf   9 soil
// and what a driveway is laid in (world/drives.ts), the house's own tone in the fraction, times 0.4:
//   10 asphalt (what a kerb run leaves of the street itself is poured as this too, and takes the street's own)   11 broomed concrete   12 stamped concrete   13 pavers   14 gravel
import * as THREE from 'three'
import { chainCompile, injectWetStreak } from './shading'
import { PAVE_LIB_GLSL, PAVE_ORIGIN_GLSL, paveTextures } from './pavetex'
import { paveDetail } from './pavement'
import { UPKEEP_PARS, upkeep } from './upkeep'

export const FLAG = { walk: 0, kerb: 1, domes: 2, brick: 3, city: 4, domesRed: 5, grate: 6, throat: 7, turf: 8, soil: 9, street: 10 } as const

// A DRIVE'S EDGE IS ITS OWN MESH'S. The lawn lies a finger over the drive along both sides, and the mask
// that cuts it (roadcover.ts) is a grid: its edge is a saw wherever the drive runs aslant. So the lawn is cut
// only well inside, and over what is left of it the drive is drawn as if it lay a hand nearer the eye.
const DRIVE_PULL = /* glsl */ `
if (aFlag.z > 9.5 && projectionMatrix[2][3] != 0.0) {
  float far = length(mvPosition.xyz);
  float pull = min(0.14 + 0.003 * far, 0.05 * far) / max(far, 0.01);
  gl_Position.z = projectionMatrix[2][2] * mvPosition.z + projectionMatrix[3][2] / (1.0 - pull);
}`

const FRAG = /* glsl */ `
varying vec2 vFgW;
varying vec3 vFg;
uniform float pvDetail;
${PAVE_LIB_GLSL}
${UPKEEP_PARS}
vec2 fgTilt = vec2(0.0);
float fgRough = 0.92;
// WHAT YEARS OF NOT BEING SWEPT LEAVE (world/upkeep.ts), over whatever was poured: the damp's black bloom, sand and
// leaves in the gutter, oil and rust on a drive, gum on a city walk. joint: how near a joint this is, 0 to 1
vec3 fgWorn(vec3 col, float kind, vec2 uv, float px, vec4 m1, vec4 m2, float joint) {
  float spill = upAmt(uUpB.z, vUpkeep), grit = upAmt(uUpB.x, vUpkeep), sprout = upAmt(uUpA.w, vUpkeep);
  if (spill + grit + sprout <= 0.0) return col;
  bool drive = kind > 9.5, pale = kind != 10.0 && kind != 14.0;
  float n = m1.g * 0.62 + m2.r * 0.38;
  if (pale) {
    // mildew: concrete goes grey-black in clouds, and streaked where the water runs off it
    float bloom = smoothstep(0.58 - 0.3 * spill, 0.86 - 0.26 * spill, n);
    col = mix(col, col * vec3(0.42, 0.41, 0.355), bloom * (0.3 + 0.6 * spill));
    // no two slabs were poured the same year, and none of them is white any more
    col *= mix(vec3(1.0), vec3(0.74, 0.72, 0.66), spill) * (1.0 + 0.22 * spill * (m2.a - 0.5));
  }
  if (drive && spill > 0.0) {
    // where the engine stands, two metres apart up the drive, off the middle
    vec2 b = vec2(uv.x, uv.y / 5.2), bi = floor(vec2(0.0, b.y)), bh = pvHash2(bi + floor(vFgW * 0.05) + 19.0);
    float r = length(vec2(uv.x - (bh.x - 0.5) * 1.1, (fract(b.y) - 0.3 - 0.4 * bh.y) * 5.2)) + (m2.r - 0.5) * 0.4 + (m2.a - 0.5) * 0.12;
    float drip = 1.0 - smoothstep(0.1, 0.24 + 0.3 * bh.y, r);
    col = mix(col, bh.x > 0.8 ? vec3(0.12, 0.06, 0.03) : vec3(0.026, 0.024, 0.022), drip * spill * 0.75);
    fgRough = mix(fgRough, 0.6, drip * spill * 0.6);
    // and the two tracks it comes and goes by
    col *= 1.0 - 0.2 * spill * pvIn(abs(abs(uv.x) - 0.78) - 0.14, 0.16) * (0.5 + m1.r * 0.5);
  }
  if (kind == 4.0 && spill > 0.0 && px < 0.05) {
    vec2 g = vFgW * 3.3, id = floor(g), h = pvHash2(id + 7.0);
    float gum = step(pvHash(id + 31.0), 0.1 + 0.4 * spill) * pvIn(length((fract(g) - 0.5 - 0.6 * (h - 0.5)) / 3.3) - 0.011 - 0.012 * h.x, px);
    col = mix(col, vec3(0.05, 0.048, 0.046), gum * 0.8);
  }
  if (grit > 0.0) {
    // the gutter pan is the low side of a kerb: 1 there, 0 on its top
    float pan = kind == 1.0 ? 1.0 : 0.0;
    float lie = smoothstep(0.76 - 0.34 * grit - 0.24 * pan, 0.96 - 0.28 * grit - 0.2 * pan, m2.g * 0.6 + m1.r * 0.4 + 0.2 * joint);
    vec3 dirt = mix(vec3(0.17, 0.142, 0.104), vec3(0.082, 0.056, 0.034), smoothstep(0.45, 0.7, m2.r)) * (0.75 + 0.5 * texture2D(pvMac, vFgW * 1.5).a);
    col = mix(col, dirt, lie * min(1.0, grit * 1.3) * (0.45 + 0.4 * pan));
    fgRough = mix(fgRough, 1.0, lie * grit);
  }
  if (sprout > 0.0) {
    // grass and moss in the joints, and in from the edge, thick in one place and nothing in the next
    float where_ = smoothstep(0.68 - 0.34 * sprout, 0.8 - 0.28 * sprout, m2.g * 0.45 + m1.g * 0.25 + 0.3 * texture2D(pvMac, vFgW * 0.62 + 0.4).r);
    float blade = texture2D(pvMac, vFgW * 2.3).a;
    float on = joint * where_ * smoothstep(0.32, 0.6, blade + sprout * 0.24);
    col = mix(col, mix(vec3(0.034, 0.06, 0.015), vec3(0.105, 0.125, 0.04), blade) * (0.8 + 0.4 * m2.r), on * 0.92);
    fgRough = mix(fgRough, 1.0, on);
    fgTilt *= 1.0 - 0.6 * on;
  }
  return col;
}
float fgJoint = 0.0; // how near a joint: what grows there reads it
vec3 fgLaid() {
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
    // the slope behind a kerb, where nobody made it ground (Pour.meshes)
    fgRough = 1.0;
    return vec3(0.075, 0.095, 0.03);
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
  if (kind == 10.0) {
    // SEALED ASPHALT, a small job: finer than a street's, blacker the year it was sealed, grey later
    float tone = fract(vFg.z) * 2.5;
    vec4 st = texture2D(pvAgg, vFgW * 2.6);
    float show = 1.0 - smoothstep(0.004, 0.014, px);
    fgRough = mix(0.8, 0.95, tone);
    fgTilt = (st.ba - 0.5) * 0.5 * show;
    vec3 c = mix(vec3(0.03, 0.03, 0.032), vec3(0.105, 0.102, 0.097), tone);
    c *= 1.0 + (st.r - 0.5) * 0.9 * show + (m1.r - 0.5) * 0.35 + (m2.g - 0.5) * 0.25;
    // the two tracks the tyres polish, and oil where the car stands
    c *= 1.0 + 0.10 * pvIn(abs(abs(uv.x) - 0.78) - 0.16, 0.12);
    c *= 1.0 - 0.4 * smoothstep(0.62, 0.8, m2.r) * smoothstep(0.55, 0.7, m1.g);
    float cr = pvLine((m1.b - 0.004) * 1.6, 0.004, px) * step(0.45, tone);
    fgJoint = pvLine((m1.b - 0.008) * 1.6, 0.02, px) * step(0.3, tone);
    return mix(c, vec3(0.018), cr * 0.8);
  }
  if (kind == 14.0) {
    vec4 st = texture2D(pvAgg, vFgW * 0.9);
    float show = 1.0 - smoothstep(0.01, 0.04, px);
    fgRough = 1.0;
    fgTilt = (st.ba - 0.5) * 1.3 * show;
    return vec3(0.27, 0.25, 0.215) * (0.75 + (mix(0.5, st.r, show)) * 0.6) * mix(1.0, 0.55 + 0.6 * st.g, show) * (0.8 + 0.4 * m1.r);
  }
  if (kind == 12.0) {
    // STAMPED: ashlar pressed into one pour. Courses of three heights, each stone its own colour of release powder
    float tone = fract(vFg.z) * 2.5;
    float row = floor(uv.y / 0.9), y = fract(uv.y / 0.9) * 0.9;
    float r = pvHash(vec2(row, 3.0));
    float cut = r < 0.5 ? 0.3 : 0.6, part = step(cut, y);
    float hgt = mix(cut, 0.9 - cut, part), yy = y - part * cut;
    float wdt = 0.45 + 0.45 * pvHash(vec2(row, part + 7.0));
    float xx = uv.x + 9.0 * pvHash(vec2(row, part + 1.0));
    vec2 sid = vec2(floor(xx / wdt), row * 2.0 + part);
    float t = pvHash(sid), show = 1.0 - smoothstep(0.02, 0.08, px);
    float ex = (0.5 - abs(fract(xx / wdt) - 0.5)) * wdt, ey = min(yy, hgt - yy);
    float j = max(pvLine(ex, 0.007, pu), pvLine(ey, 0.007, pv));
    vec3 a = mix(vec3(0.24, 0.175, 0.125), vec3(0.20, 0.19, 0.18), step(0.5, tone)), b = mix(vec3(0.33, 0.25, 0.18), vec3(0.29, 0.28, 0.265), step(0.5, tone));
    vec3 c = mix(a, b, mix(0.5, t, show)) * (0.78 + 0.44 * m2.r);
    // the skin of the stamp: slate, not broomed
    float skin = texture2D(pvMac, vFgW * 0.9 + sid * 0.37).a;
    c *= 1.0 + (skin - 0.5) * 0.35 * near;
    fgTilt = ((vec2(skin, texture2D(pvMac, vFgW * 0.7).a) - 0.5) * 0.35 * near + (pvHash2(sid) - 0.5) * 0.03 * show);
    fgRough = 0.72;
    fgJoint = max(pvLine(ex, 0.013, pu), pvLine(ey, 0.013, pv));
    return mix(c, a * 0.4, j * 0.85);
  }
  if (kind == 13.0) {
    // PAVERS in herringbone, 100 by 200 mm: two bricks to an L, the L's stepping down the diagonal
    float tone = fract(vFg.z) * 2.5;
    vec2 q = uv / 0.1, c0 = floor(q);
    float m = mod(c0.x - c0.y, 4.0);
    // cells 0,1 lie along x; 2,3 stand along y
    vec2 org = m < 0.5 ? c0 : m < 1.5 ? c0 - vec2(1.0, 0.0) : m < 2.5 ? c0 - vec2(0.0, 1.0) : c0;
    vec2 siz = m < 1.5 ? vec2(2.0, 1.0) : vec2(1.0, 2.0);
    vec2 f = min(q - org, org + siz - q) * 0.1;
    float t = pvHash(org + 0.5), show = 1.0 - smoothstep(0.02, 0.05, px);
    vec3 a = mix(vec3(0.20, 0.085, 0.06), vec3(0.17, 0.165, 0.16), step(0.45, tone)), b = mix(vec3(0.30, 0.15, 0.105), vec3(0.30, 0.285, 0.26), step(0.45, tone));
    vec3 c = mix(a, b, mix(0.5, t, show)) * (0.8 + 0.4 * m2.r) * (0.85 + 0.3 * m1.g);
    float j = max(pvLine(f.x, 0.0035, pu), pvLine(f.y, 0.0035, pv));
    fgTilt = (pvHash2(org) - 0.5) * 0.06 * show;
    fgJoint = max(pvLine(f.x, 0.008, pu), pvLine(f.y, 0.008, pv));
    return mix(c, vec3(0.12, 0.105, 0.085), j * 0.8);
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
    fgJoint = max(pvLine(e.x, 0.009, pu), pvLine(e.y, 0.009, pv));
    return mix(b, vec3(0.13, 0.115, 0.09), j * 0.8);
  }
  // a flag's length along the walk: five feet, a three-metre kerb stone, or the city's wide square
  // ... and a driveway's, cut in three-metre squares
  float len = kind == 1.0 ? 3.0 : kind == 4.0 ? 1.83 : kind == 11.0 ? 3.0 : 1.524;
  float wid = kind == 4.0 ? 1.83 : kind == 11.0 ? 2.7 : 1e3;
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
  // a tuft leans out over the groove it is rooted in
  float over = 0.018 + 0.05 * upAmt(uUpA.w, vUpkeep) * m2.a;
  fgJoint = max(pvLine(dv + (m2.a - 0.5) * 0.03, over, pv), pvLine(du + (m2.a - 0.5) * 0.03, over, pu));
  if (pvDetail > 0.5) {
    // a crack in one flag in six, wandering; and the joints an old walk has let the grass into
    float cr = pvLine((m2.b - 0.005) * 0.4, 0.0022, px) * step(0.83, pvHash(id + 5.0));
    col = mix(col, vec3(0.05), cr * 0.8);
    float weed = pvLine(dv + (m2.a - 0.5) * 0.02, 0.014, pv) * smoothstep(0.5, 0.75, m2.g) * step(0.45, m1.g) * (kind == 1.0 ? 0.35 : 1.0);
    col = mix(col, vec3(0.045, 0.075, 0.018) * (0.7 + 0.8 * m2.a), weed * 0.85);
  }
  return col;
}
vec3 fgSurface() {
  vec3 col = fgLaid();
  float kind = floor(vFg.z + 0.5);
  // not the drain, the dome pads or the planted pits
  if (kind == 2.0 || (kind > 4.5 && kind < 9.5)) return col;
  vec2 wx = dFdx(vFgW), wy = dFdy(vFgW);
  return fgWorn(col, kind, vFg.xy, max(1e-4, max(length(wx), length(wy))), texture2D(pvMac, vFgW / 32.0), texture2D(pvMac, vFgW / 4.0), fgJoint);
}
`
type Shader = { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }
let mat: THREE.MeshStandardMaterial | null = null
/** one material for every pour on every street */
export function flagMaterial(): THREE.MeshStandardMaterial {
  if (mat) return mat
  mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, side: THREE.DoubleSide })
  mat.name = 'flags'
  upkeep(mat, 'own')
  mat.userData.soaks = 0.7 // open concrete: damp, with little standing on it
  const { agg, mac } = paveTextures()
  chainCompile(mat, (s: Shader) => {
    Object.assign(s.uniforms, { pvAgg: { value: agg }, pvMac: { value: mac }, pvDetail: paveDetail })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aFlag;\nvarying vec2 vFgW;\nvarying vec3 vFg;\n${PAVE_ORIGIN_GLSL}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFgW = (modelMatrix * vec4(position, 1.0)).xz - paveOrigin();\nvFg = aFlag;')
      .replace('#include <project_vertex>', `#include <project_vertex>\n${DRIVE_PULL}`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG}`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= fgSurface();')
      .replace('#include <metalnessmap_fragment>', 'roughnessFactor *= fgRough;\n#include <metalnessmap_fragment>')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(fgTilt.x, 0.0, fgTilt.y, 0.0)).xyz);')
    injectWetStreak(s)
  }, 'flags4')
  return mat
}
