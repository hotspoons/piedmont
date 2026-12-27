// The walls of every building that is not a house, drawn by the massing's own fragment shader.
//
// It began as slop-newyork's idea (mrdoob, js/tsl-materials.js): a wall knows its width and
// height, so the shader fits whole bays and whole storeys to it and cuts a window out of each
// cell, and the detail is a function of position rather than a tile. That gave every block in
// Washington the same flat window with a cross in it. This is the second version, and what it adds
// is what the eye looks for in a building across the street:
//
//   KINDS       eight sets of proportions (world/buildingstyle.ts): punched brick, limestone,
//               ribbon glass, curtain wall, precast frame, shopfront, metal shed, parking deck.
//   DEPTH       glass sits BEHIND the wall. The view ray is carried from the wall plane to a pane
//               set back by 5 to 55 cm; where it meets the jamb, the head or the sill first, that
//               is what is drawn, with that surface's own normal. The sun is carried the other way
//               for the shadow the opening casts on its own glass. No geometry for any of it.
//   MATERIAL    brick courses, ashlar joints, panel seams, grime under the sills and at the foot
//               of the wall, all in metres and all filtered by the pixel's footprint, so they
//               fade to their average instead of crawling.
//   INSIDES     flats behind the brick (visuals/windows.ts), open office floors with ceiling
//               lights behind the glass, shops at the pavement. At night an office is lit by the
//               floor and a flat by the room.
//
// There is not one texture in it, so it costs a phone no memory. What it needs per vertex:
//   fwall  = metres along the wall, the wall's width, the building's height, its base height
//   fstyle = kind (-1: none), the building's seed, ground floor height, storey height
//   fground = the ground along the wall here, and its rise per metre along (far below = not asked)
import { glassF0, glassUniforms, markGloss } from './gloss'
import { PANE_FRAME_VERT, ROOM_GLSL, windowUniforms } from './windows'
import { UPKEEP_PARS, upkeepUniforms } from './upkeep'

export const facadeProcUniforms = {
  /** 1 on, 0 off */
  uFacadeProc: { value: 1 },
}

export function setFacadeProc(on: number) {
  facadeProcUniforms.uFacadeProc.value = on > 0.5 ? 1 : 0
}

const VERT_DECL = /* glsl */ `
attribute vec4 fwall;
attribute vec4 fstyle;
attribute vec2 fground;
varying vec2 vFGround;
varying vec4 vFWall;
varying vec4 vFStyle;
varying float vFWallY;
varying vec3 vPaneN;
varying vec3 vPaneT;
varying vec3 vPaneB;
`
const VERT_BODY = /* glsl */ `
vFWall = fwall;
vFStyle = fstyle;
vFGround = fground;
vFWallY = position.y;
${PANE_FRAME_VERT}
`
const FRAG_DECL = /* glsl */ `
uniform float uFacadeProc;
varying vec4 vFWall;
varying vec4 vFStyle;
varying vec2 vFGround;
varying float vFWallY;
varying vec3 vPaneN;
varying vec3 vPaneT;
varying vec3 vPaneB;
${ROOM_GLSL}
${UPKEEP_PARS}
#ifdef UPKEEP
#define UP_HERE vUpkeep
#else
#define UP_HERE 0.5
#endif
float fpNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(winHash2(i), winHash2(i + vec2(1.0, 0.0)), f.x), mix(winHash2(i + vec2(0.0, 1.0)), winHash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
// the share of this pixel inside |x| < h, x in metres, w the pixel's width in metres
float fpIn(float x, float h, float w) { return clamp((h - abs(x)) / w + 0.5, 0.0, 1.0); }
// a joint of width j every p metres: 1 in the joint, fading to its average share when it cannot be seen
float fpJoint(float x, float p, float j, float w) {
  float d = abs(fract(x / p + 0.5) - 0.5) * p;
  return mix(clamp((j * 0.5 - d) / w + 0.5, 0.0, 1.0), j / p, smoothstep(0.2, 0.6, w / p));
}
// brick: courses of 75 mm, stretchers of 215 mm in running bond
vec3 fpBrick(vec3 c, vec2 m, vec2 w) {
  float row = floor(m.y / 0.075);
  float u = m.x + mod(row, 2.0) * 0.1075;
  float near = 1.0 - smoothstep(0.02, 0.09, max(w.x, w.y));
  float j = max(fpJoint(m.y, 0.075, 0.011, w.y), fpJoint(u, 0.215, 0.011, w.x));
  float tint = winHash2(vec2(floor(u / 0.215), row));
  vec3 brick = c * (1.0 + (tint - 0.5) * 0.5 * near);
  return mix(brick, vec3(0.27, 0.25, 0.21), j * 0.75);
}
// cut stone in blocks
vec3 fpAshlar(vec3 c, vec2 m, vec2 w, vec2 block, float joint) {
  float row = floor(m.y / block.y);
  float u = m.x + mod(row, 2.0) * block.x * 0.5;
  float j = max(fpJoint(m.y, block.y, joint, w.y), fpJoint(u, block.x, joint, w.x));
  float tint = winHash2(vec2(floor(u / block.x), row) + 7.0);
  float near = 1.0 - smoothstep(0.1, 0.5, max(w.x, w.y));
  return c * (1.0 + (tint - 0.5) * 0.13 * near) * (1.0 - 0.45 * j);
}
// an open office floor behind the glass: ceiling lights, columns, a core wall 9 m in.
// p: metres along the wall and up from the floor; d: the ray, x along, y up, z in. a: light given off
vec4 fpOffice(vec2 p, vec3 d, float storey, float id, float lit, float px) {
  float ceilH = storey - 0.75;
  float tz = 9.0 / d.z;
  float ty = ((d.y > 0.0 ? ceilH : 0.0) - p.y) / (abs(d.y) > 1e-4 ? d.y : 1e-4);
  float t = min(tz, max(ty, 0.0));
  vec3 h = vec3(p, 0.0) + d * t;
  float back = step(tz, ty);
  float up = step(0.0, d.y);
  // the light fittings, 0.3 by 1.2 m on a 2.4 m grid
  float w = max(px * (1.0 + 0.3 * t) / max(abs(d.y), 0.08), 0.02);
  vec2 g = abs(fract(vec2(h.x / 2.4, h.z / 2.4)) - 0.5) * 2.4;
  float lamp = clamp((0.6 - g.x) / w + 0.5, 0.0, 1.0) * clamp((0.16 - g.y) / w + 0.5, 0.0, 1.0);
  lamp = mix(lamp, 0.07, smoothstep(0.5, 1.6, w));
  vec3 tone = mix(vec3(0.55, 0.52, 0.47), vec3(0.42, 0.46, 0.50), winHash(id + 3.0));
  float doors = step(0.62, winHash2(vec2(floor(h.x / 1.6), id)));
  vec3 wallC = tone * mix(1.0, 0.55, doors * step(h.y, 2.2));
  // desks: a dark band to 1.1 m, broken up
  float desk = step(h.y, 1.05 + 0.25 * winHash2(vec2(floor(h.x / 0.9), id + 5.0))) * 0.55;
  vec3 c = mix(mix(vec3(0.20, 0.19, 0.18), vec3(0.62), up), mix(wallC, vec3(0.13, 0.13, 0.14), desk), back);
  c += vec3(1.0, 0.97, 0.9) * lamp * up * (1.0 - back) * mix(0.25, 3.0, lit);
  // after dark every tenant has their own idea of white, and half of them have gone home
  float who = winHash(id * 1.9 + 11.0 + floor(p.x / 7.0) * 0.61);
  vec3 lampC = who > 0.72 ? vec3(1.0, 0.72, 0.42) : who > 0.35 ? vec3(1.0, 0.90, 0.74) : vec3(0.82, 0.92, 1.0);
  c *= mix(vec3(1.0), lampC * mix(0.35, 1.15, fract(who * 7.0)), lit * uWindowNight);
  float fall = 1.0 / (1.0 + h.z * mix(0.55, 0.22, lit));
  return vec4(c * fall, lit * mix(0.55, 1.0, back));
}
// WHAT WEATHER HAS DONE TO A WALL (world/upkeep.ts). m: metres along it and up from its foot; top: its height, 0 if
// nobody knows; paint: how much of it is paint, which chalks and comes off; the rest only gets dirty
vec3 fpWorn(vec3 c, vec2 m, float top, float id, vec2 fw, float paint) {
  float w = upAmt(uUpB.w, UP_HERE), p = upAmt(uUpC.x, UP_HERE) * paint;
  if (w + p <= 0.0) return c;
  vec3 n = normalize((vec4(vPaneN, 0.0) * viewMatrix).xyz);
  // over the ground outside, where the wall knows it: its foot may be a metre under
  float lift = vFGround.x > -5000.0 ? vFWallY - vFGround.x : m.y;
  float px = max(fw.x, fw.y), near = 1.0 - smoothstep(0.03, 0.2, px), lum = dot(c, vec3(0.3, 0.6, 0.1));
  float cloud = fpNoise(m * vec2(0.55, 0.8) + id * 37.0), fine = mix(0.5, fpNoise(m * vec2(5.0, 9.0) + id * 11.0), near);
  if (p > 0.0) {
    // the sun side goes chalky first
    c = mix(c, vec3(lum) * 1.06 + 0.015, p * (0.28 + 0.3 * smoothstep(-0.2, 0.9, n.z)));
    // and it lets go in scales, at the foot and wherever the wet gets in, down to grey wood
    float scale = cloud * 0.42 + fpNoise(m * vec2(2.1, 6.0) + id * 5.0) * 0.34 + mix(0.5, fpNoise(m * vec2(16.0, 34.0)), near) * 0.24 + 0.13 * (1.0 - smoothstep(0.0, 1.3, m.y));
    // across the street the scales run together: a soft greying, not black blots
    float far_ = 0.12 * (1.0 - near);
    float off_ = smoothstep(0.92 - 0.32 * p - far_, 0.95 - 0.29 * p + far_, scale);
    c = mix(c, mix(c * 0.62, vec3(0.2, 0.178, 0.148) * (0.65 + 0.7 * fine), near), off_ * mix(0.7, 0.88, near));
  }
  if (w > 0.0) {
    // rain carries the roof's dirt down in streaks, darkest under the eaves
    float run = fpNoise(vec2(m.x * 2.6, m.y * 0.17) + id * 13.0) * 0.62 + mix(0.5, fpNoise(vec2(m.x * 9.0, m.y * 0.45) + id * 3.0), near) * 0.38;
    float high = top > 0.5 ? 1.0 - smoothstep(0.0, 2.4 + 2.0 * cloud, top - m.y) : 0.35;
    c *= 1.0 - w * (0.1 * cloud + 0.46 * smoothstep(0.44, 0.84, run) * (0.3 + 0.7 * high));
    // green on the side the sun never dries, from the ground up
    float shade_ = 1.0 - smoothstep(-0.75, 0.2, n.z), low = 1.0 - smoothstep(0.3, 3.2, lift);
    float algae = smoothstep(0.66 - 0.42 * w, 1.12 - 0.34 * w, cloud * 0.42 + run * 0.2 + fine * 0.2 + 0.3 * low) * shade_ * w;
    c = mix(c, c * vec3(0.52, 0.62, 0.4) + vec3(0.002, 0.006, 0.0), algae * 0.85);
    // and earth, splashed up a hand or two by every shower
    float splash = 1.0 - smoothstep(0.04, 0.16 + 0.5 * w * (0.4 + 0.6 * fine) * (0.5 + cloud), lift);
    c = mix(c, vec3(0.108, 0.084, 0.058) * (0.7 + 0.6 * fine), splash * w * 0.62);
  }
  return c;
}
vec3 fpN = vec3(0.0);
float fpBent = 0.0;
float fpGrime = 0.0;
float fpGlass = 0.0;
float fpMetal = 0.0;
vec3 fpGlow = vec3(0.0);
`
// after <color_fragment>
const FRAG_COLOUR = /* glsl */ `
#ifndef FACADE_TEXTURED
if (uFacadeProc > 0.5 && vFStyle.x > 7.5) {
  // SURFACE: what covers a face that is not one of the styled walls
  int cover = int(vFStyle.x + 0.5);
  vec3 c = diffuseColor.rgb;
  if (cover == 8) {
    // a house: brick if it is brick coloured, lap siding if it is not
    vec2 m = vec2(vFWall.x, vFWallY - vFWall.w);
    vec2 fw = vec2(fwidth(vFWall.x), fwidth(vFWallY)) + 1e-4;
    if (c.r > c.b * 1.9) c = fpBrick(c, m, fw);
    else {
      float seen = 1.0 - smoothstep(0.02, 0.09, fw.y);
      // the shade under each board, averaged over the pixel: sampled at a point it broke into dashes
      float fy = max(fw.y, 0.006), a0 = (m.y - 0.5 * fy) / 0.125, a1 = (m.y + 0.5 * fy) / 0.125;
      float shade = (floor(a1) + clamp((fract(a1) - 0.9) / 0.1, 0.0, 1.0) - floor(a0) - clamp((fract(a0) - 0.9) / 0.1, 0.0, 1.0)) * 0.0125 / fy;
      c *= 1.0 - 0.45 * clamp(shade, 0.0, 1.0);
      c *= 1.0 + (winHash(floor(m.y / 0.125) + floor(m.x / 3.6) * 17.0) - 0.5) * 0.07 * seen;
      // each board leans out at the foot
      fpN = normalize(normalize(vPaneN) - normalize(vPaneB) * 0.10 * seen);
      fpBent = 1.0;
      // painted boards up the corners, on a wall (a gable has no height of its own) wide enough
      if (vFWall.z > 0.5 && vFWall.y > 1.4) {
        float edge = min(vFWall.x, vFWall.y - vFWall.x);
        float board = fpIn(edge, 0.12, fw.x);
        c = mix(c, vec3(0.74, 0.74, 0.71), board);
        c *= 1.0 - 0.35 * fpIn(edge - 0.13, 0.012, fw.x);
        fpBent *= 1.0 - board;
      }
    }
    c *= 1.0 - 0.14 * fpNoise(m * vec2(0.5, 0.3) + vFStyle.y * 30.0);
    c = fpWorn(c, m, vFWall.z, vFStyle.y, fw, c.r > c.b * 1.7 ? 0.0 : 1.0);
  } else if (cover == 11) {
    // the foundation, from the ground to the first floor: brick, painted block, or poured and stained
    vec2 m = vec2(vFWall.x, vFWallY - vFWall.w);
    vec2 fw = vec2(fwidth(vFWall.x), fwidth(vFWallY)) + 1e-4;
    if (c.r > c.b * 1.6) c = fpBrick(c, m, fw);
    else if (vFStyle.y > 0.5) c *= 1.0 - 0.3 * max(fpJoint(m.y, 0.2, 0.012, fw.y), fpJoint(m.x + mod(floor(m.y / 0.2), 2.0) * 0.2, 0.4, 0.012, fw.x));
    else c *= 1.0 - 0.12 * fpJoint(m.y, 0.6, 0.01, fw.y);
    c *= 1.0 - 0.22 * fpNoise(m * vec2(1.3, 0.5) + vFStyle.y * 30.0) - 0.08 * fpNoise(m * 6.0);
    float damp = upAmt(uUpB.w, UP_HERE);
    if (damp > 0.0) {
      // splashed from below, and white where salt has come out of it
      float n1 = fpNoise(m * vec2(1.7, 0.5) + vFStyle.y * 9.0) * 0.5 + fpNoise(m * vec2(5.0, 1.3)) * 0.3 + fpNoise(m * 11.0) * 0.2;
      float up_ = vFGround.x > -5000.0 ? vFWallY - vFGround.x : m.y;
      c *= mix(vec3(1.0), vec3(0.7, 0.68, 0.6), damp);
      c = mix(c, c * vec3(0.5, 0.5, 0.41), damp * smoothstep(0.28, 0.8, n1) * 0.8);
      c = mix(c, vec3(0.108, 0.084, 0.058), damp * 0.75 * (1.0 - smoothstep(0.03, 0.16 + 0.5 * n1 * damp, up_)));
    }
    // the wall above stands a finger proud and shades the top of it
    c *= 1.0 - 0.45 * fpIn(vFWall.z - m.y, 0.05, fw.y);
  } else if (cover == 9) {
    // a flat roof: sheets with lapped seams, stains where the water stands
    vec2 m = vec2(vFWall.x, vFWall.z);
    float px = max(fwidth(m.x), fwidth(m.y)) + 1e-4;
    float stain = fpNoise(m * 0.09) * 0.6 + fpNoise(m * 0.37 + 4.0) * 0.4;
    c *= 0.72 + 0.5 * stain;
    c *= 1.0 - 0.28 * fpJoint(m.x, 3.0, 0.08, px);
    c *= 0.92 + 0.16 * winHash2(floor(m * 22.0)) * (1.0 - smoothstep(0.01, 0.05, px)) + 0.08 * smoothstep(0.01, 0.05, px);
    float old = upAmt(uUpC.y, UP_HERE);
    if (old > 0.0) {
      // where it ponds: a dark silt with a pale rim, and something growing in the middle of the oldest
      float pond = smoothstep(0.6 - 0.22 * old, 0.72 - 0.18 * old, stain), rim = pond * (1.0 - pond) * 4.0;
      c = mix(c, vec3(0.062, 0.056, 0.046), pond * old * 0.7);
      c = mix(c, vec3(0.2, 0.185, 0.155), rim * old * 0.4);
      c = mix(c, vec3(0.05, 0.068, 0.024), old * smoothstep(0.78 - 0.16 * old, 0.84 - 0.12 * old, stain) * smoothstep(0.4, 0.6, fpNoise(m * 2.7)) * 0.8);
    }
  } else {
    // shingles: courses of 14 cm up the slope, tabs of 30 cm
    vec2 m = vec2(vFWall.x, vFWallY * vFStyle.z);
    vec2 fw = vec2(fwidth(m.x), fwidth(m.y)) + 1e-4;
    float seen = 1.0 - smoothstep(0.03, 0.12, max(fw.x, fw.y));
    float row = floor(m.y / 0.14);
    float u = m.x / 0.30 + winHash(row) * 5.0;
    c *= 1.0 + (winHash2(vec2(floor(u), row)) - 0.5) * 0.55 * seen;
    c *= 1.0 - 0.4 * seen * smoothstep(0.2, 0.0, fract(m.y / 0.14));
    c *= 0.86 + 0.28 * fpNoise(m * vec2(0.6, 0.25));
    float old = upAmt(uUpC.y, UP_HERE);
    if (old > 0.0) {
      // the black streaks every pale roof in a damp country has, on the slope that dries last; and moss after them
      vec3 rn = normalize((vec4(vPaneN, 0.0) * viewMatrix).xyz);
      float shade_ = 1.0 - smoothstep(-0.5, 0.35, rn.z);
      float run = fpNoise(vec2(m.x * 0.9, m.y * 0.1) + vFStyle.y * 21.0) * 0.6 + fpNoise(vec2(m.x * 3.1, m.y * 0.24)) * 0.4;
      c *= 1.0 - 0.62 * old * (0.35 + 0.65 * shade_) * smoothstep(0.6 - 0.24 * old, 0.92 - 0.22 * old, run);
      float tuft = fpNoise(m * vec2(1.3, 1.6) + 31.0) * 0.55 + fpNoise(m * 7.0) * 0.45;
      c = mix(c, mix(vec3(0.042, 0.05, 0.02), vec3(0.074, 0.082, 0.034), fpNoise(m * 23.0)), shade_ * old * smoothstep(0.86 - 0.34 * old, 0.94 - 0.3 * old, tuft) * 0.85);
      // a few tabs have gone, and what is under them is black
      c = mix(c, vec3(0.026), step(winHash2(vec2(floor(u), row) + 3.0), 0.05 * old * old) * 0.75 * seen);
    }
  }
  diffuseColor.rgb = c;
}
#endif
if (uFacadeProc > 0.5 && vFWall.y > 0.3 && vFStyle.x > -0.5 && vFStyle.x < 7.5) {
  int kind = int(vFStyle.x + 0.5);
  float seed = vFStyle.y;
  float W = vFWall.y;
  float H = vFWall.z;
  float s = clamp(vFWall.x, 0.0, W);
  float v = vFWallY - vFWall.w;
  vec2 m = vec2(vFWall.x, v);
  vec2 fw = vec2(fwidth(vFWall.x), fwidth(vFWallY)) + 1e-4;
  float px = max(fw.x, fw.y);
  float dist = length(vViewPosition);
  vec3 ray = normalize(-vViewPosition);
  vec3 T = normalize(vPaneT), B = normalize(vPaneB), N = normalize(vPaneN);
  vec3 d = vec3(dot(ray, T), dot(ray, B), max(-dot(ray, N), 0.04));

  // ---- which cell -------------------------------------------------------------------------
  float groundH = vFStyle.z, storeyH = vFStyle.w;
  bool ground = v < groundH;
  float floorIdx = ground ? 0.0 : 1.0 + floor((v - groundH) / storeyH);
  float cellH = ground ? groundH : storeyH;
  float y = ground ? v : v - groundH - (floorIdx - 1.0) * storeyH;
  float topAt = groundH + floor((H - groundH) / storeyH + 0.02) * storeyH;
  float parapet = step(topAt, v);
  bool shop = ground && (kind == 5 || (kind != 1 && kind != 6 && kind != 7));
  float nominal = kind == 0 ? 2.7 + seed : kind == 1 ? 3.4 : kind == 2 ? 1.6 : kind == 3 ? 1.5 : kind == 4 ? 3.2 + 1.6 * fract(seed * 9.0) : kind == 5 ? 4.2 : kind == 6 ? 7.5 : 8.5;
  if (shop && kind != 5) nominal = max(nominal * (kind == 2 || kind == 3 ? 3.0 : 1.0), 3.0);
  float corner = kind == 3 ? 0.12 : min(kind == 2 ? 0.7 : 0.9, W * 0.18);
  float inner = max(W - 2.0 * corner, 0.4);
  float bays = max(1.0, floor(inner / nominal + 0.5));
  float bayW = inner / bays;
  float bu = (s - corner) / bayW;
  float bay = floor(bu);
  float x = (fract(bu) - 0.5) * bayW;
  float inWall = step(corner, s) * step(s, W - corner);

  // ---- the opening in it: half width, foot, head, and how far back the glass is ------------
  float ow, y0, y1, depth;
  if (shop) { ow = bayW * 0.5 - (kind == 5 ? 0.28 : 0.22); y0 = 0.45; y1 = min(cellH - 1.05, 3.4); depth = 0.32; }
  else if (kind == 0) { ow = min(bayW * 0.27, 0.95); y0 = 0.85; y1 = cellH - 0.5; depth = 0.17; }
  else if (kind == 1) { ow = min(bayW * 0.23, 0.8); y0 = 0.75; y1 = cellH - 0.7; depth = 0.36; }
  else if (kind == 2) { ow = bayW * 0.5; y0 = 1.0; y1 = cellH - 0.45; depth = 0.14; }
  else if (kind == 3) { ow = bayW * 0.5; y0 = 0.0; y1 = cellH; depth = 0.05; }
  else if (kind == 4) { ow = bayW * 0.5 - 0.32; y0 = 0.55; y1 = cellH - 0.5; depth = 0.55; }
  else if (kind == 5) { ow = min(bayW * 0.22, 0.85); y0 = 0.95; y1 = cellH - 0.8; depth = 0.15; }
  else if (kind == 6) { ow = 1.8; y0 = 0.0; y1 = 3.9; depth = 0.12; }
  else { ow = bayW * 0.5 - 0.28; y0 = 1.05; y1 = cellH - 0.55; depth = 5.0; }
  bool band = kind == 2 && !shop;               // the glass runs past the mullions
  bool skin = kind == 3 && !shop;
  float has = inWall * (1.0 - parapet) * step(y0 + 0.4, y1);
  float cellId = winHash2(vec2(bay + seed * 91.0, floorIdx + W));
  bool door = kind == 6;
  if (kind == 6) has *= step(12.0, W) * step(0.72, winHash(bay * 3.1 + seed * 50.0 + W)) * float(ground);
  if (kind == 5 && ground) has *= step(4.0, W);
  if (ground && !shop && kind != 6 && kind != 7) y0 += 0.35;
  // a shop bay is sometimes its door: the glass goes to the pavement
  if (shop && winHash(bay * 7.3 + seed * 31.0 + W) > 0.72) y0 = 0.04;
  // NOTHING OPENS INTO THE GROUND. The hill along this wall, at the uphill side of the bay, above this
  // storey's floor: a sill keeps a hand above it, and an opening with no room left for one is wall
  float hill = vFGround.x + vFGround.y * ((bay + 0.5) * bayW + corner - s) + abs(vFGround.y) * bayW * 0.5 - (vFWallY - y);
  if (hill > y0 - 0.02) { y0 = hill + 0.3; has *= door ? 0.0 : step(y0 + 0.75, y1); }

  // what share of the pixel is opening; its average once a whole bay is a pixel or two
  float oy = clamp((y - y0) / fw.y + 0.5, 0.0, 1.0) * clamp((y1 - y) / fw.y + 0.5, 0.0, 1.0);
  float ox = band || skin ? 1.0 : fpIn(x, ow, fw.x);
  ox = mix(ox, min(2.0 * ow / bayW, 1.0), smoothstep(0.35, 0.9, fw.x / bayW));
  oy = mix(oy, (y1 - y0) / cellH, smoothstep(0.35, 0.9, fw.y / cellH));
  float open = ox * oy * has;

  // ---- the wall ----------------------------------------------------------------------------
  vec3 base = diffuseColor.rgb;
  vec3 wall = base;
  float dirt = fpNoise(m * vec2(0.35, 0.16) + seed * 40.0) * 0.6 + fpNoise(m * vec2(1.9, 0.5) + 9.0) * 0.4;
  float relief = 0.0;
#ifndef FACADE_TEXTURED
  if (kind == 0 || (kind == 5 && base.r > base.b * 1.7)) wall = fpBrick(base, m, fw);
  else if (kind == 1) wall = fpAshlar(base, m, fw, ground ? vec2(1.3, 0.62) : vec2(1.1, 0.42), ground ? 0.035 : 0.008);
  else if (kind == 6) {
    // ribbed sheet
    float rib = sin(m.x * 20.94) * (1.0 - smoothstep(0.06, 0.18, fw.x));
    wall = base * (1.0 + rib * 0.09);
    relief = cos(m.x * 20.94) * 0.35 * (1.0 - smoothstep(0.04, 0.14, fw.x));
  } else wall = base * (0.94 + 0.12 * fpNoise(m * 5.0) * (1.0 - smoothstep(0.1, 0.4, px)));
#endif
  // seams between the panels
  if (kind == 2 || kind == 4) {
    float seam = max(fpJoint(s - corner, bayW * (kind == 2 ? 2.0 : 1.0), 0.02, fw.x), fpJoint(y - (kind == 2 ? y0 : 0.0), cellH, 0.025, fw.y));
    wall *= 1.0 - 0.5 * seam;
  }
  // sills, lintels and the course at each floor
  if ((kind == 0 || kind == 1 || kind == 5) && !shop) {
    float nearX = fpIn(x, ow + 0.13, fw.x) * has;
    float sill = nearX * fpIn(y - (y0 - 0.07), 0.07, fw.y);
    float head = nearX * fpIn(y - (y1 + 0.11), 0.11, fw.y);
    vec3 stone = kind == 0 ? mix(base * 1.25, vec3(0.38, 0.35, 0.28), step(0.35, fract(seed * 13.0))) : base * 1.12;
    wall = mix(wall, stone, max(sill, head * step(0.3, fract(seed * 5.0) + float(kind == 1))));
    // the sill's own shadow on the wall under it
    wall *= 1.0 - 0.4 * nearX * fpIn(y - (y0 - 0.21), 0.06, fw.y);
    float course = fpIn(y, 0.09, fw.y) * float(!ground) * (kind == 1 ? 1.0 : step(0.6, fract(seed * 17.0)));
    wall = mix(wall, stone, course * 0.8);
  }
  // the parapet is another course and its cap; the band over a shop is where its sign goes
  if (kind != 3 && kind != 6) wall = mix(wall, base * 1.14, 0.5 * parapet);
  if (shop) {
    float sign = clamp((y - y1 - 0.12) / fw.y + 0.5, 0.0, 1.0) * clamp((y1 + 0.82 - y) / fw.y + 0.5, 0.0, 1.0);
    vec3 fascia = kind == 5
      ? mix(vec3(0.07, 0.08, 0.09), mix(vec3(0.16, 0.05, 0.04), vec3(0.04, 0.10, 0.09), step(0.5, fract(seed * 23.0))), step(0.45, fract(seed * 11.0)))
      : base * 0.72;
    wall = mix(wall, fascia, sign * inWall);
  }
  // weather: streaks down from the sills, soot under the cap, splash at the pavement
  float streak = fpNoise(vec2(m.x * 3.1, m.y * 0.22) + seed * 17.0);
  wall *= 1.0 - 0.20 * dirt * (kind == 3 ? 0.3 : 1.0);
  wall *= 1.0 - 0.16 * streak * smoothstep(2.6, 0.0, H - v);
  wall *= mix(0.68, 1.0, smoothstep(0.0, 0.9, v + 0.35 * dirt - 0.2));

  if (kind != 3) wall = fpWorn(wall, m, H, seed, fw, kind == 6 ? 0.35 : kind == 5 && base.r <= base.b * 1.7 ? 0.8 : 0.0);
  if (kind == 6) {
    // sheet steel: rust up from the foot and down from every screw line
    float r = upAmt(uUpC.z, UP_HERE), line = abs(fract(m.y / 1.5) - 0.5) * 1.5;
    float eaten = fpNoise(m * vec2(1.7, 0.9) + seed * 7.0) * 0.5 + fpNoise(m * vec2(7.0, 1.4)) * 0.3 + 0.24 * (1.0 - smoothstep(0.0, 1.1, m.y)) + 0.12 * (1.0 - smoothstep(0.0, 0.25, line));
    wall = mix(wall, mix(vec3(0.075, 0.03, 0.014), vec3(0.18, 0.072, 0.026), fpNoise(m * 13.0)), r * smoothstep(0.86 - 0.36 * r, 0.98 - 0.32 * r, eaten) * 0.85);
  }

  // ---- what the ray meets in the opening ---------------------------------------------------
  vec3 inside = wall;
  float glass = 0.0, metal = 0.0;
  vec3 glow = vec3(0.0);
  vec3 bent = vec3(0.0);
  if (open > 0.003) {
    float nearby = 1.0 - smoothstep(0.10, 0.30, px);     // the recess is under a pixel past this
    float D = depth * nearby;
    if (kind == 7) D = depth;
    vec2 q = vec2(x, y) + d.xy / d.z * D;
    // the jambs, the head and the sill stand between the wall and the glass
    float tx = band || skin ? 1e5 : ((d.x > 0.0 ? ow : -ow) - x) / (abs(d.x) > 1e-4 ? d.x : 1e-4);
    float ty = ((d.y > 0.0 ? y1 : y0) - y) / (abs(d.y) > 1e-4 ? d.y : 1e-4);
    float tz = D / d.z;
    float reveal = kind == 7 ? 0.0 : step(min(tx, ty), tz) * nearby;
    float side = step(tx, ty);
    // the sun, from the glass back out through the opening
    float shade = 0.0;
#if NUM_DIR_LIGHTS > 0
    vec3 L = vec3(dot(directionalLights[0].direction, T), dot(directionalLights[0].direction, B), dot(directionalLights[0].direction, N));
    if (L.z > 0.02 && kind != 7) {
      vec2 e = q + L.xy / L.z * D;
      float soft = 0.02 + px;
      float inX = band || skin ? 1.0 : fpIn(e.x, ow, soft);
      shade = 1.0 - inX * clamp((e.y - y0) / soft + 0.5, 0.0, 1.0) * clamp((y1 - e.y) / soft + 0.5, 0.0, 1.0);
      shade *= nearby;
    }
#endif
    float litFloor = step(1.0 - uWindowLitShare, winHash(floorIdx * 5.3 + seed * 77.0 + floor(bay / 4.0) * 3.0));
    float litRoom = step(1.0 - uWindowLitShare, cellId);
    float gone = smoothstep(130.0, 260.0, dist);         // past this a room is a tone
    if (kind == 7) {
      // an open deck: a slab over, a slab under, and the dark between
      float tu = ((d.y > 0.0 ? cellH - 0.25 : 0.0) - y) / (abs(d.y) > 1e-4 ? d.y : 1e-4);
      float in01 = clamp(min(tu * d.z, 14.0) / 14.0, 0.0, 1.0);
      inside = base * mix(0.55, 0.05, sqrt(in01)) * (d.y > 0.0 ? 0.8 : 1.0);
      glow = vec3(1.0, 0.93, 0.78) * 0.30 * (1.0 - in01) * uWindowNight;
    } else if (door) {
      float slat = fpJoint(y, 0.55, 0.05, fw.y);
      inside = mix(vec3(0.42, 0.42, 0.40), base * 0.6, step(0.5, fract(cellId * 7.0))) * (1.0 - 0.45 * slat);
      inside *= 1.0 - 0.5 * shade;
    } else {
      vec2 uv = vec2(band || skin ? fract(q.x / bayW + 0.5) : clamp(q.x / (2.0 * ow) + 0.5, 0.0, 1.0), clamp((q.y - y0) / (y1 - y0), 0.0, 1.0));
      vec4 room;
      if (shop) {
        // a shop, or a lobby: deep, pale, and lit whenever anybody might look in
        float on = max(step(0.25, winHash(floor(bay / 2.0) + seed * 9.0)), 0.0);
        room = fpOffice(vec2(q.x + bay * bayW, q.y), d, cellH + 0.3, floor(bay / 2.0) + seed * 100.0, on, px);
        room.rgb *= mix(vec3(1.0), vec3(1.25, 1.08, 0.86), step(0.4, fract(seed * 3.0)));
      } else if (kind == 0 || (kind == 4 && fract(seed * 29.0) > 0.8)) {
        room = gone < 0.999 ? windowRoom(uv, cellId * 1000.0, vec2(2.0 * ow, y1 - y0), ray) : vec4(0.12, 0.13, 0.14, 0.0);
        room.a = max(room.a, litRoom * gone);
      } else {
        room = fpOffice(vec2(q.x + bay * bayW, q.y), d, cellH, floorIdx + seed * 100.0, litFloor, px);
        // blinds, each its own way down
        float drop = winHash(cellId * 91.0 + floor(bay) * 0.37);
        drop = drop * drop * 0.9;
        float blind = smoothstep(uv.y - 0.01, uv.y + 0.01 + fw.y, 1.0 - drop) ;
        blind = (1.0 - blind) * step(0.12, drop);
        room = mix(room, vec4(vec3(0.50, 0.49, 0.45) * (0.85 + 0.15 * step(0.5, fract(q.y * 14.0)) * nearby), room.a * 0.45), blind * 0.9);
      }
      // through glass by day a curtain is a grey curtain
      room.rgb = mix(vec3(dot(room.rgb, vec3(0.3, 0.6, 0.1))), room.rgb, mix(0.55, 1.0, uWindowNight));
      room.rgb = mix(room.rgb, mix(vec3(0.10, 0.12, 0.14), room.rgb, 0.4), gone);
      // the glass's own colour
      vec3 tint = kind == 3 ? (fract(seed * 19.0) > 0.66 ? vec3(0.42, 0.55, 0.60) : fract(seed * 19.0) > 0.33 ? vec3(0.50, 0.56, 0.56) : vec3(0.52, 0.44, 0.34))
                 : kind == 2 ? (fract(seed * 19.0) > 0.5 ? vec3(0.52, 0.47, 0.40) : vec3(0.60, 0.66, 0.66)) : vec3(0.82, 0.86, 0.85);
      // frames: a mullion at each bay of a band, two sashes in a flat's window, a door's rail
      float bar;
      if (skin) bar = max(fpIn(fract(bu + 0.5) * bayW - bayW * 0.5, 0.035, fw.x), fpIn(min(y, cellH - y), 0.03, fw.y));
      else if (band) bar = fpIn(abs(fract(q.x / bayW + 0.5) - 0.5) * bayW - bayW * 0.5, 0.04, fw.x);
      else {
        float edge = min(ow - abs(q.x), min(q.y - y0, y1 - q.y));
        bar = clamp((0.055 - edge) / px + 0.5, 0.0, 1.0);
        float mid = kind == 0 ? fpIn(q.y - (y0 + y1) * 0.5, 0.03, fw.y) : fpIn(q.x, 0.025, fw.x);
        if (kind == 1) mid = max(mid, fpIn(q.y - mix(y0, y1, 0.68), 0.03, fw.y));
        if (shop) mid = max(mid, fpIn(q.y - (y1 - 0.55), 0.03, fw.y));
        bar = max(bar, mid);
      }
      bar *= 1.0 - smoothstep(0.10, 0.4, px);
      vec3 frame = kind == 0 ? (fract(seed * 37.0) > 0.4 ? vec3(0.52, 0.51, 0.47) : vec3(0.05, 0.06, 0.06)) : kind == 3 ? base : fract(seed * 37.0) > 0.5 ? vec3(0.06, 0.055, 0.05) : vec3(0.24, 0.24, 0.235);
      // a curtain wall hides its slab behind dark glass
      float spandrel = skin ? 1.0 - clamp((y - 0.85) / fw.y + 0.5, 0.0, 1.0) * clamp((cellH - 0.35 - y) / fw.y + 0.5, 0.0, 1.0) : 0.0;
      float day = 1.0 - uWindowNight;
      vec3 seen = room.rgb * tint * (shop ? 0.6 : 0.24);
      seen = mix(seen, tint * 0.10, spandrel);
      glow = room.rgb * tint * room.a * (1.0 - spandrel) * (uWindowNight * uWindowGain * (shop ? 1.3 : 0.62) + day * (shop ? 0.22 : 0.05));
      seen *= 1.0 - 0.55 * shade;
      inside = mix(seen, frame * (1.0 - 0.5 * shade), bar);
      glow *= 1.0 - bar;
      glass = 1.0 - bar;
      metal = kind == 3 ? 0.55 : kind == 2 ? 0.3 : 0.0;
      inside = mix(inside, tint * 0.62, metal * glass);
      // nobody has washed it: a grey film, thick in the corners, and the marks of old rain
      float grub = upAmt(uUpD.x, UP_HERE);
      if (grub > 0.0) {
        float corner_ = 1.0 - min(1.0, min(ow - abs(q.x), min(q.y - y0, y1 - q.y)) * 3.2);
        fpGrime = grub * clamp(0.2 + 0.45 * (band || skin ? 0.0 : corner_) + 0.5 * (fpNoise(vec2(q.x * 6.0, q.y * 0.9) + cellId * 90.0) - 0.3) + 0.2 * cellId, 0.0, 1.0) * glass;
        inside = mix(inside, vec3(0.15, 0.143, 0.125) * (1.0 - 0.8 * uWindowNight), fpGrime * 0.75);
        glow *= 1.0 - 0.4 * fpGrime;
      }
      // the reveal
      vec3 jamb = (kind == 0 ? base * 0.9 : kind == 4 || kind == 2 ? wall * 0.95 : base) * (1.0 - 0.35 * step(0.0, d.y) * (1.0 - side));
      inside = mix(inside, jamb, reveal);
      glass *= 1.0 - reveal;
      metal *= glass;
      glow *= 1.0 - reveal;
      bent = reveal * mix(vec3(0.0, d.y > 0.0 ? -1.0 : 1.0, 0.0), vec3(d.x > 0.0 ? -1.0 : 1.0, 0.0, 0.0), side);
    }
  }
  diffuseColor.rgb = mix(wall, inside, open);
  fpGlass = glass * open;
  fpMetal = metal * open;
  fpGlow = glow * open;
  // panes are never quite flat: each leans a few milliradians, which is what breaks up a reflection
  vec2 lean = (vec2(winHash(cellId * 57.0), winHash(cellId * 83.0)) - 0.5) * 0.022 * fpGlass;
  vec3 n = N + T * (lean.x + relief * (1.0 - open)) + B * lean.y;
  float turn = dot(abs(bent), vec3(1.0)) * open;
  fpN = normalize(mix(n, T * bent.x + B * bent.y + N * 0.05, step(0.5, turn)));
  fpBent = 1.0;
}
`
const FRAG_ROUGH = /* glsl */ `
roughnessFactor = mix(roughnessFactor, 0.07 + 0.3 * fpGrime, fpGlass);
`
const FRAG_METAL = /* glsl */ `
metalnessFactor = mix(metalnessFactor, 1.0, fpMetal);
`
const FRAG_NORMAL = /* glsl */ `
if (fpBent > 0.5) normal = fpN;
`
const FRAG_EMIT = /* glsl */ `
totalEmissiveRadiance += fpGlow;
`

type Shader = { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }

/** The massing material: every wall with a style gets its bays, storeys, depth and insides. */
export function injectFacadeProc(shader: Shader) {
  if (shader.fragmentShader.includes('uniform float uFacadeProc;')) return
  shader.uniforms.uFacadeProc = facadeProcUniforms.uFacadeProc
  shader.uniforms.uWindowNight = windowUniforms.uWindowNight
  shader.uniforms.uWindowLitShare = windowUniforms.uWindowLitShare
  shader.uniforms.uWindowGain = windowUniforms.uWindowGain
  shader.uniforms.uWindowRooms = windowUniforms.uWindowRooms
  shader.uniforms.uGlassF0 = glassUniforms.uGlassF0
  Object.assign(shader.uniforms, upkeepUniforms)
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`)
  // the declarations go after the lights: the opening's shadow needs the sun's direction
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${FRAG_DECL}\nvoid main() {`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOUR}`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAG_METAL}`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAG_EMIT}`)
    .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${glassF0('fpGlass')}`)
  markGloss(shader, 'fpGlass')
}

/** The same over walls that already wear a photographed material: no drawn bricks on top of real ones. */
export function injectFacadeProcTextured(shader: Shader) {
  injectFacadeProc(shader)
  if (!shader.fragmentShader.includes('#define FACADE_TEXTURED')) shader.fragmentShader = `#define FACADE_TEXTURED\n${shader.fragmentShader}`
}
