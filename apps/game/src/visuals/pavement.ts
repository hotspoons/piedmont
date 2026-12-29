// Pavement that reads as pavement at a metre, from the driver's seat and from the air.
//
// The old surface was a hex-tiled photograph with its normal map's lighting difference turned up
// 1.6 times: near, every pixel was its own glint (the "sparkling purple"), and far, the tile showed.
// This one is described rather than photographed. Three scales, each fading out by FILTER WIDTH as it
// goes sub-pixel, so nothing shimmers and the far road costs less than the near one:
//
//   stone      the aggregate texture (pavetex.ts), mipmapped; not even sampled past ~3 cm a pixel
//   wear       cracks, sealed cracks, seams, utility patches, manhole covers, in the ROAD'S frame
//   history    wheel paths, the oil line, dusty edges, mottling, and an age per road
//
// THE ROAD'S FRAME comes from two vertex attributes that only `roadMesh` writes (`paveAttributes`):
//
//   aRoad  x lateral metres from the lane grid's origin (right of travel positive), y station along the
//          road, z and w metres to the left and right pavement edge
//   aLane  x shoulder width in metres, NEGATIVE on a one-way carriageway; y the road's seed, > 0;
//          z how much older (+) or newer (−) than its class this road is; w 1 on the open road, 0
//          inside a junction, where traffic crosses every way and nothing wears in a line
//
// A mesh without them (a driveway, a cul-de-sac bulb, a parking lot) reads WebGL's default attribute
// (0, 0, 0, 1), so the seed is 0 and it gets the stone and the mottling and no lanes. One program
// draws every class: a class is a uniform, and a paving joint is a strip carrying two.
//
// Albedos are linear and measured-ish: fresh asphalt 0.04–0.05, aged 0.10–0.12, concrete 0.28–0.32.
// All neutral: a road's colour cast belongs to the light, never to the road.
import { noSnow } from './settled'
import * as THREE from 'three'
import * as T from '../tuning'
import { chainCompile, injectWetStreak } from './shading'
import { injectPuddles } from './puddles'
import { PAVE_LIB_GLSL, PAVE_ORIGIN_GLSL, paveTextures } from './pavetex'
import { UPKEEP_PARS, upkeep } from './upkeep'

/** age 0 fresh … 1 bleached; concrete 0/1; patching 0 … 1; cracking 0 … 1 */
export type PaveClass = [number, number, number, number]
export const PAVE_CLASSES: Record<string, PaveClass> = {
  asphalt_new: [0.12, 0, 0.05, 0.05],
  asphalt_aged: [0.68, 0, 0.35, 0.55],
  asphalt_patched: [0.75, 0, 0.9, 0.85],
  chipseal: [0.9, 0, 0.3, 0.3],
  concrete: [0.6, 1, 0.1, 0.35],
}

/** how much of the wear is evaluated: 0 stone and mottling only (phones), 1 everything */
export const paveDetail = { value: 1 }
const laneW = { value: T.LANE_WIDTH }

/** once a frame: the knobs */
export function tickPavement(): void {
  paveDetail.value = T.ROAD_WEAR
  laneW.value = T.LANE_WIDTH
}

const VERT_DECL = /* glsl */ `
attribute vec4 aRoad;
attribute vec4 aLane;
attribute float blend;
varying vec2 vPvW;
varying vec4 vPvR;
varying vec4 vPvL;
varying float vPvB;
${PAVE_ORIGIN_GLSL}
`
const VERT_BODY = /* glsl */ `
vPvW = (modelMatrix * vec4(position, 1.0)).xz - paveOrigin();
vPvR = aRoad;
vPvL = aLane;
vPvB = blend;
`
const FRAG_DECL = /* glsl */ `
varying vec2 vPvW;
varying vec4 vPvR;
varying vec4 vPvL;
varying float vPvB;
uniform vec4 pvClsA;
uniform vec4 pvClsB;
uniform float pvDetail;
uniform float pvLane;
${PAVE_LIB_GLSL}
${UPKEEP_PARS}
vec2 pvTilt = vec2(0.0);
float pvRough = 1.0;

vec3 pvSurface() {
  vec2 W = vPvW;
  float s = vPvR.y, lat = vPvR.x;
  bool road = vPvL.y > 0.0;
  vec4 cls = vPvB > 0.5 ? pvClsB : pvClsA;
  float seed = vPvL.y;
  float age = clamp(cls.x + (road ? vPvL.z : 0.0), 0.0, 1.0);
  vec2 Wx = dFdx(W), Wy = dFdy(W);
  float px = max(1e-4, max(length(Wx), length(Wy))); // metres a pixel, along the worse axis
  float ps = max(1e-4, fwidth(s)), pl = max(1e-4, fwidth(lat)), pbl = max(1e-3, fwidth(vPvB));
  vec4 m1 = texture2D(pvMac, W / 64.0);
  vec4 m2 = texture2D(pvMac, W / 16.0);
  float near = 1.0 - smoothstep(0.012, 0.03, px);
  vec4 st = vec4(0.5, 0.42, 0.5, 0.5);
  if (near > 0.0) st = mix(st, pvStone(W * 2.0, Wx * 2.0, Wy * 2.0, m2.r), near);

  float edge = min(vPvR.z, vPvR.w);
  float shoulder = abs(vPvL.x);
  float laneX = lat - floor(lat / pvLane) * pvLane - pvLane * 0.5;
  // the travelled lanes: inside the shoulder, and right of the yellow on a one-way carriageway
  float inLane = road ? smoothstep(shoulder - 0.35, shoulder + 0.35, edge) * vPvL.w * (vPvL.x < 0.0 ? step(0.0, lat) : 1.0) : 0.0;
  float wheel = exp(-pow((abs(laneX) - 0.88) / 0.34, 2.0)) * inLane;
  // stretched ten to one along the road: how hard this stretch was worn
  float drag = road ? texture2D(pvMac, vec2(lat / 9.0 + seed * 7.0, s / 70.0)).g : 0.5;
  float oil = exp(-pow(laneX / 0.42, 2.0)) * inLane * smoothstep(0.25, 0.85, drag);
  float mottle = (m1.r - 0.5) * 0.4 + (m2.g - 0.5) * 0.32;
  // how the place is kept (world/upkeep.ts). The road's own wear is the road's; this is what lies on it
  float grit = upAmt(uUpB.x, vUpkeep), spill = upAmt(uUpB.z, vUpkeep), sprout = upAmt(uUpA.w, vUpkeep);
  // a lot has no lanes, and its wear mask is 0: cars stand there
  float lot = road && vPvL.w < 0.5 && vPvL.x == 0.0 ? 1.0 : 0.0;

  vec3 col;
  if (cls.y > 0.5) {
    // CONCRETE: slabs with sawn, sealed joints, a tone per slab, drag tining across the lanes
    vec2 q = road ? vec2(lat, s) : W;
    vec2 cell = vec2(pvLane, 4.6);
    vec2 id = floor(q / cell);
    vec2 in0 = q - (id + 0.5) * cell;
    float slab = pvHash(id + floor(seed * 91.0));
    vec2 jd = cell * 0.5 - abs(in0);
    float pq = road ? ps : px;
    col = vec3(0.305, 0.298, 0.282) * (0.88 + 0.2 * slab) * (1.0 + mottle * 0.7) * (0.93 + 0.14 * st.r);
    col *= 1.0 - 0.3 * oil - 0.07 * wheel;
    float tine = 1.0 - smoothstep(0.004, 0.009, pq);
    col *= 1.0 - 0.1 * tine * (0.5 + 0.5 * sin(q.y * 330.0));
    float joint = max(pvLine(jd.x, 0.007, px), pvLine(jd.y, 0.007, pq));
    // spalled lips: the joint's edge crumbles where the fine noise says
    joint = max(joint, 0.35 * pvLine(min(jd.x, jd.y), 0.03 * m2.a, px));
    col = mix(col, vec3(0.05), joint * 0.85);
    if (pvDetail > 0.5) {
      float cr = pvLine((m2.b - 0.004) * 0.55, 0.004, px * 0.7) * step(0.78, slab) * cls.w;
      col = mix(col, vec3(0.09), cr * 0.8);
    }
    col *= 1.0 - 0.3 * spill * smoothstep(0.45, 0.85, m1.g) - 0.16 * spill * smoothstep(0.5, 0.8, m2.r);
    pvTilt = (st.ba - 0.5) * 0.35;
    pvRough = 0.9 - 0.06 * wheel;
  } else {
    // ASPHALT: stone standing out of binder. New mat is all binder; age strips it off the stone.
    float show = mix(0.22, 1.0, age);
    vec3 binder = vec3(mix(0.034, 0.082, age));
    vec3 stone = mix(vec3(0.07), vec3(0.19, 0.183, 0.17), age) * (0.38 + 1.24 * st.r);
    // a few stones are warm river gravel, a few blue-grey traprock: a hue per stone, near neutral
    stone *= mix(vec3(0.95, 0.99, 1.05), vec3(1.07, 1.0, 0.92), st.r);
    col = mix(binder, stone, st.g * show);
    pvRough = 0.94;
    float relief = mix(0.45, 0.9, age);
    col *= 1.0 + mottle;
    // the mat was never even: it is coarse where the paver dragged and tight where it was rolled twice
    float farther = 1.0 - smoothstep(0.03, 0.09, px);
    if (farther > 0.0) col *= 1.0 + (textureGrad(pvAgg, W * 0.61, Wx * 0.61, Wy * 0.61).g - 0.42) * 0.42 * age * farther;
    // tyres polish the stone and pump the fines out: paler and smoother on an old mat, darker on a new
    col *= 1.0 + wheel * mix(-0.12, 0.3, smoothstep(0.2, 0.6, age)) * (0.35 + 0.95 * drag);
    pvRough -= 0.13 * wheel;
    relief *= 1.0 - 0.45 * wheel;
    col *= 1.0 - 0.3 * oil;
    pvRough -= 0.1 * oil;
    if (road) {
      // the unswept edge: grit and dust collect where nothing drives, and the mat ravels
      float dust = 1.0 - smoothstep(0.05, 1.0 + 0.9 * grit, edge + (m2.g - 0.5) * (0.9 + 0.5 * grit));
      col = mix(col, vec3(0.128, 0.120, 0.105) * (0.8 + 0.4 * st.r), dust * (0.6 * vPvL.w + 0.55 * grit * lot));
      if (grit > 0.0) {
        // washed down to the gutter and left there: tan sand in tongues, and the brown of last year's leaves
        float tongue = smoothstep(0.72 - 0.34 * grit, 0.98 - 0.2 * grit, m2.r * 0.6 + m1.a * 0.12 + 0.38 * (1.0 - smoothstep(0.0, 0.5 + 0.9 * grit, edge)));
        float at_ = tongue * (1.0 - smoothstep(0.35, 1.5 + grit, edge)) * grit;
        col = mix(col, mix(vec3(0.175, 0.15, 0.112), vec3(0.085, 0.06, 0.038), smoothstep(0.5, 0.75, m2.g)) * (0.75 + 0.5 * st.r), at_ * 0.85);
        pvRough = mix(pvRough, 1.0, at_);
      }
      // and the last of it has broken away: the mat ends in a crumbled line with dirt in it, not a ruled one
      float gone = pvIn(edge - 0.2 * m2.a * m2.a - 0.09 * m2.g, max(px, 0.012)) * vPvL.w * smoothstep(0.2, 0.6, age);
      col = mix(col, vec3(0.115, 0.098, 0.075) * (0.6 + 0.8 * st.r), gone * 0.85);
      relief = mix(relief, 1.0, gone);
      // what lies about: chips of stone, bits of leaf and twig, thick along the edge and few where cars go
      float seen = 1.0 - smoothstep(0.008, 0.03, px);
      if (pvDetail > 0.5 && seen > 0.0) {
        vec2 g = W * 5.5, id = floor(g), q = fract(g) - 0.5;
        vec2 h = pvHash2(id), k = pvHash2(id + 19.0);
        float bits = (0.02 + 0.5 * dust * dust) * (1.0 - 0.9 * wheel) + 0.07 * grit * grit * lot;
        float an = k.x * 6.28;
        q = mat2(cos(an), sin(an), -sin(an), cos(an)) * (q - (h - 0.5) * 0.6);
        float size_ = mix(0.03, 0.15, k.y * k.y), leaf = step(0.4, h.y);
        float in2 = pvIn(length(q * vec2(1.0, mix(1.2, 2.4, leaf))) - size_, px * 5.5) * step(h.x, bits) * seen;
        vec3 tone = mix(vec3(0.27, 0.26, 0.24), mix(vec3(0.16, 0.085, 0.04), vec3(0.24, 0.17, 0.09), k.x), leaf);
        col = mix(col, tone, in2);
      }
    }
    if (pvDetail > 0.5 && px < 0.6) {
      float tar = 0.0;
      if (road) {
        // PATCHES: a utility cut or a skin patch in some cells of the road, squared to the lanes
        float seedI = floor(seed * 997.0);
        for (int k = 0; k < 2; k++) {
          float pitch = k == 0 ? 23.0 : 61.0;
          float so = s + pitch * (0.5 * float(k) + seed);
          float cs = floor(so / pitch);
          vec2 h = pvHash2(vec2(cs, seedI + float(k) * 13.0));
          if (h.x < cls.z * (k == 0 ? 0.6 : 0.4)) {
            vec2 g = pvHash2(vec2(cs + 7.7, seedI));
            float width = vPvR.z + vPvR.w;
            // a small cut, square across a lane, or a long half-lane skin
            vec2 b = k == 0 ? vec2(0.45 + 0.7 * g.x, 0.7 + 1.9 * g.y) : vec2(1.55, 5.0 + 13.0 * g.y);
            float c0 = k == 0 ? (h.y * 0.8 + 0.1) * width : (floor(h.y * max(1.0, width / pvLane)) + 0.5) * pvLane;
            vec2 q = vec2(vPvR.z - c0, so - (cs + 0.5) * pitch);
            q += (m2.ra - 0.5) * 0.07;
            float sd = pvBox(q, b);
            float pp = max(ps, pl);
            float in1 = pvIn(sd, pp);
            float fresh = g.x > 0.45 ? 0.62 : 1.16;
            col = mix(col, col * fresh + (fresh < 1.0 ? 0.0 : 0.004), in1);
            relief = mix(relief, relief * 0.6, in1);
            tar = max(tar, pvLine(sd, 0.022, pp) * 0.85);
          }
        }
        // TRANSVERSE CRACKS, every ten metres or so and poured with tar on a road that is kept up
        float n = texture2D(pvMac, vec2(lat / 11.0, seed * 5.0 + floor(s / 11.0) * 0.137)).r;
        float ct = floor(s / 11.0);
        vec2 hc = pvHash2(vec2(ct, seedI + 41.0));
        float dt = s - (ct + 0.25 + 0.5 * hc.x) * 11.0 - (n - 0.5) * 1.5;
        float on = step(hc.y, cls.w * (0.35 + 0.6 * age));
        float sealed = step(0.45, pvHash(vec2(seedI, 3.0)));
        float open = pvLine(dt, 0.004 + 0.004 * n, ps);
        tar = max(tar, on * (sealed > 0.5 ? pvLine(dt, 0.028 + 0.016 * m2.a, ps) : open));
        // THE PAVER'S SEAM, at every lane line: two mats butted together, opening with age
        float kl = floor(lat / pvLane + 0.5) * pvLane;
        float ds = lat - kl - 0.16 - (texture2D(pvMac, vec2(s / 23.0, seed)).a - 0.5) * 0.09;
        float seam = pvLine(ds, 0.004 + 0.01 * age * m2.a, pl) * step(0.4, edge) * smoothstep(0.3, 0.7, age) * vPvL.w;
        tar = max(tar, seam * 0.8);
        // MANHOLES: a cast cover in its ring, in one wheel path or the lane's middle
        float cm = floor(s / 57.0);
        vec2 hm = pvHash2(vec2(cm, seedI + 73.0));
        if (hm.x < 0.5 && vPvL.w > 0.5) {
          vec2 q = vec2(vPvR.z - (hm.y * 0.5 + 0.25) * (vPvR.z + vPvR.w), s - (cm + 0.5) * 57.0);
          float r = length(q);
          float pp = max(ps, pl);
          float lid = pvIn(r - 0.31, pp);
          if (r < 0.7) {
            // the collar of newer asphalt it was reset in, the frame's gap, the lid and its lugs
            col = mix(col, col * 0.62, pvIn(pvBox(q, vec2(0.56)), pp));
            vec2 lug = abs(fract(q * 14.0) - 0.5);
            float lugs = (1.0 - smoothstep(0.004, 0.02, pp)) * smoothstep(0.22, 0.3, max(lug.x, lug.y));
            col = mix(col, vec3(0.085, 0.078, 0.070) * (1.25 - 0.6 * lugs), lid);
            pvRough = mix(pvRough, 0.55, lid);
            relief = mix(relief, 0.0, lid);
            tar = max(tar * (1.0 - lid), pvLine(r - 0.325, 0.012, pp));
          }
        }
      }
      // FATIGUE CRACKING: the net that spreads through an old mat, first in the wheel paths
      float net = smoothstep(0.66, 0.9, m1.g + 0.22 * wheel + 0.25 * (cls.w * age - 0.5));
      float web = pvLine((m2.b - 0.006) * 0.55, 0.0035 + 0.008 * sprout * lot, px * 0.8);
      net = max(net, sprout * lot * smoothstep(0.72 - 0.3 * sprout, 0.9 - 0.25 * sprout, m1.g));
      tar = max(tar, web * net);
      col = mix(col, vec3(0.018), tar * 0.88);
      pvRough = mix(pvRough, 0.72, tar);
      relief *= 1.0 - 0.7 * tar;
    }
    // at every level of detail: a phone's parking lot is dirty too
    if (px < 0.6) {
      if (spill > 0.0 && lot > 0.5) {
        // CARS STAND HERE. Each bay has its own drip where an engine stood, a few of them black; and somebody has
        // turned too fast
        vec2 b = vec2(lat, s) / vec2(2.75, 2.6), bi = floor(b), bh = pvHash2(bi + 3.0);
        vec2 bd = (fract(b) - 0.5 - 0.35 * (bh - 0.5)) * vec2(2.75, 2.6);
        // no two alike: a ragged black heart, the drops that fell beside it, and what soaked out round them
        float n1 = upNoise(W * 6.0), n2 = upNoise(W * 21.0);
        float r = length(bd * mix(vec2(1.0, 0.6), vec2(0.65, 1.0), bh.y)) + (n1 - 0.5) * 0.42 + (n2 - 0.5) * 0.16;
        float heart = 1.0 - smoothstep(0.03 + 0.13 * bh.y, 0.09 + 0.17 * bh.y, r);
        float soak = 1.0 - smoothstep(0.1, 0.34 + 0.4 * bh.y, r);
        vec2 dg = W / 0.13, di = floor(dg);
        float drop_ = step(upHash(di + 5.0), 0.3 * (1.0 - smoothstep(0.2, 0.75, length(bd)))) * pvIn(length(fract(dg) - 0.5) - 0.12 - 0.2 * upHash(di), px / 0.13);
        float drip = step(bh.x, 0.2 + 0.55 * spill) * max(max(heart * 0.9, drop_ * 0.7), soak * 0.3) * (0.35 + 0.65 * spill);
        col = mix(col, vec3(0.021, 0.02, 0.019), drip);
        pvRough = mix(pvRough, 0.55, drip * 0.7);
        // and years of feet, tyres and spilt drinks between them
        float film = upNoise(W * 0.4 + 9.0) * 0.55 + upNoise(W * 1.7) * 0.3 + n1 * 0.15;
        col *= 1.0 - 0.36 * spill * smoothstep(0.42, 0.72, film);
        col = mix(col, vec3(0.135, 0.126, 0.108) * (0.8 + 0.4 * st.r), 0.45 * grit * smoothstep(0.56, 0.86, 1.0 - film));
        vec2 tc = vec2(lat, s) / 27.0, ti = floor(tc), th = pvHash2(ti + 71.0);
        if (th.x < 0.1 + 0.45 * spill) {
          vec2 q = (fract(tc) - 0.5) * 27.0;
          float rr = length(q - (th - 0.5) * 9.0) - 4.5 - 3.0 * th.y, arc = smoothstep(-0.2, 0.7, sin(atan(q.y, q.x) + th.y * 6.28));
          float mark = max(pvLine(rr, 0.1, px), pvLine(rr - 1.5, 0.1, px)) * arc * (0.55 + 0.45 * m2.g);
          col = mix(col, vec3(0.017), mark * 0.5 * spill);
        }
      }
      if (sprout > 0.0) {
        // green where there is a crack to root in: the lot's net, and the last foot of any edge
        float root_ = pvLine((m2.b - 0.012) * 0.55, 0.014 + 0.026 * sprout, px * 0.8) * lot * smoothstep(0.8 - 0.42 * sprout, 0.96 - 0.34 * sprout, m1.g + 0.25 * m2.a);
        root_ = max(root_, (1.0 - smoothstep(0.02, 0.05 + 0.16 * sprout * m2.r, edge)) * smoothstep(0.62 - 0.3 * sprout, 0.8 - 0.2 * sprout, m2.g));
        col = mix(col, mix(vec3(0.036, 0.062, 0.015), vec3(0.085, 0.1, 0.034), m2.a) * (0.6 + 0.8 * st.r), root_ * 0.85);
        pvRough = mix(pvRough, 1.0, root_);
      }
    }
    pvTilt = (st.ba - 0.5) * relief * near;
  }
  // a paving joint: where two classes meet, the later mat was cut square and sealed
  if (vPvB > 0.001 && vPvB < 0.999) col = mix(col, vec3(0.02), 0.8 * pvIn(abs(vPvB - 0.5) - 0.2, pbl));
  return col;
}
`

/** Write the pavement into a MeshStandardMaterial. */
export function injectPavement(mat: THREE.MeshStandardMaterial, a: PaveClass, b: PaveClass = a): void {
  const { agg, mac } = paveTextures()
  chainCompile(mat, (shader) => {
    noSnow(shader)
    Object.assign(shader.uniforms, {
      pvAgg: { value: agg }, pvMac: { value: mac }, pvDetail: paveDetail, pvLane: laneW,
      pvClsA: { value: new THREE.Vector4(...a) }, pvClsB: { value: new THREE.Vector4(...b) },
    })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_DECL}`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= pvSurface();')
      .replace('#include <metalnessmap_fragment>', 'roughnessFactor *= pvRough;\n#include <metalnessmap_fragment>')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(pvTilt.x, 0.0, pvTilt.y, 0.0)).xyz);')
  }, 'pavement')
}

/** A road class's material: the pavement, then what every road takes (the wet and its puddles). */
export function pavementMaterial(from: string, to = from): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, side: THREE.DoubleSide })
  mat.name = from === to ? `pave:${from}` : `pave:${from}>${to}`
  upkeep(mat, 'own')
  injectPavement(mat, PAVE_CLASSES[from] ?? PAVE_CLASSES.asphalt_aged, PAVE_CLASSES[to] ?? PAVE_CLASSES.asphalt_aged)
  chainCompile(mat, (shader) => {
    injectWetStreak(shader)
    injectPuddles(shader)
  }, 'wet-puddles')
  return mat
}

/** a stable 0 … 1 from a string: a road's own seed */
export function hash01(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  h ^= h >>> 15
  h = Math.imul(h, 2246822519)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}
