// Procedural facades for the tall buildings: window bays, floors, cornices and storefronts drawn
// by the massing's own fragment shader, with slop-newyork's rooms behind the glass.
//
// mrdoob's slop-newyork has no facade textures (js/tsl-materials.js, `createPreWarBuildingMaterial`):
// a wall knows its width and height, the shader fits a whole number of window bays between solid
// corner piers, stacks storeys of a fixed height with a taller ground floor, cuts a window out of
// each cell, lays a cornice band every six floors and a coping along the top, and shades a room
// behind every opening. The building reads as architecture at any distance because the
// detail is a function of position, filtered by its own pixel footprint, not a tile.
//
// Here it runs on the massing of every building taller than FACADE_PROC_MIN_H (the offices and
// apartment blocks; houses keep their dressing kit), over whatever the wall already is — the
// palette colour, or the atlas brick where the asset library is reachable — so the masonry
// between the windows is the world's own. The wall's metres come in a per-vertex `fwall`
// attribute (world/massing.ts): (metres along the wall, the wall's width, the building's height,
// the base height), so the bays fit each wall exactly and the same wall gets the same windows on
// every load.

import { PANE_FRAME_VERT, ROOM_GLSL, windowUniforms } from './windows'

export const facadeProcUniforms = {
  /** 1 on, 0 off */
  uFacadeProc: { value: 1 },
  /** metres: buildings at least this tall get the procedural facade */
  uFacadeMinH: { value: 11 },
}

export function setFacadeProc(on: number, minH: number) {
  facadeProcUniforms.uFacadeProc.value = on > 0.5 ? 1 : 0
  facadeProcUniforms.uFacadeMinH.value = Math.max(3, minH)
}

const VERT_DECL = /* glsl */ `
attribute vec4 fwall;
varying vec4 vFWall;
varying float vFWallY;
varying vec3 vPaneN;
varying vec3 vPaneT;
varying vec3 vPaneB;
`
const VERT_BODY = /* glsl */ `
vFWall = fwall;
vFWallY = position.y;
${PANE_FRAME_VERT}
`
const FRAG_DECL = /* glsl */ `
uniform float uFacadeProc;
uniform float uFacadeMinH;
varying vec4 vFWall;
varying float vFWallY;
varying vec3 vPaneN;
varying vec3 vPaneT;
varying vec3 vPaneB;
${ROOM_GLSL}
`
// after <color_fragment>: the wall becomes bays of windows in masonry
const FRAG_COLOUR = /* glsl */ `
float fpOpen = 0.0;
vec4 fpRoom = vec4(0.0);
float fpLitFar = 0.0;
if (uFacadeProc > 0.5 && vFWall.y > 0.5 && vFWall.z >= uFacadeMinH) {
  float W = vFWall.y;
  float H = vFWall.z;
  float s = clamp(vFWall.x, 0.0, W);
  float v = vFWallY - vFWall.w;
  float seed = fract(sin(W * 12.9898 + vFWall.w * 78.233 + H * 3.7) * 43758.5453);
  // solid piers at both corners; whole bays of ~2.8 m fitted between them
  float pier = min(1.2, W * 0.2);
  float inner = max(W - 2.0 * pier, 1.0);
  float bays = max(1.0, floor(inner / 2.8 + 0.5));
  float bayW = inner / bays;
  float gridU = (s - pier) / bayW + floor(seed * 7.0);
  // a taller ground floor (shops, lobbies), 3.4 m storeys above it
  float groundH = 4.2;
  float floorH = 3.4;
  float gridV = v < groundH ? v / groundH : 1.0 + (v - groundH) / floorH;
  float floorIdx = floor(gridV);
  float isGround = 1.0 - step(1.0, gridV);
  float cellH = mix(floorH, groundH, isGround);
  vec2 cellUV = vec2(fract(gridU), fract(gridV));
  vec2 fw = fwidth(cellUV) + 1e-4;
  // the opening: a window in the upper floors, a storefront on the ground floor
  vec2 hw = mix(vec2(0.25, 0.22), vec2(0.40, 0.34), isGround);
  vec2 centre = vec2(0.5, mix(0.52, 0.55, isGround));
  vec2 d = abs(cellUV - centre);
  float open = (1.0 - smoothstep(hw.x - fw.x, hw.x + fw.x, d.x)) * (1.0 - smoothstep(hw.y - fw.y, hw.y + fw.y, d.y));
  float inPier = 1.0 - step(pier, s) * step(s, W - pier);
  // a storey that would run past the roof is a solid parapet, and the top 0.6 m is coping
  float cellTop = mix(groundH + floorIdx * floorH, groundH, isGround);
  open *= (1.0 - inPier) * step(cellTop, H + 0.05) * (1.0 - step(H - 0.6, v));
  // masonry: a cornice band every six floors, the coping, a sill under each window
  float cornice = step(5.0, mod(floorIdx, 6.0)) * step(0.86, cellUV.y) + step(H - 0.6, v);
  float sill = step(centre.y - hw.y - 0.09, cellUV.y) * step(cellUV.y, centre.y - hw.y) * step(d.x, hw.x + 0.05);
  float trim = clamp(cornice, 0.0, 1.0) * 0.45 + sill * 0.25 * (1.0 - isGround);
  vec3 masonry = diffuseColor.rgb * (1.0 + trim * 0.45);
  // the room behind the opening, flat glass past ~200 m
  float dist = length(vViewPosition);
  float far = smoothstep(120.0, 220.0, dist);
  vec2 winUV = clamp((cellUV - (centre - hw)) / (2.0 * hw), 0.0, 1.0);
  float id = floor(gridU) * 97.0 + floorIdx * 13.0 + seed * 1000.0;
  float litRoom = step(1.0 - uWindowLitShare, winHash(id * 0.7 + 63.2));
  if (open > 0.002 && far < 0.999) {
    vec3 ray = normalize(-vViewPosition);
    fpRoom = windowRoom(winUV, id, vec2(2.0 * hw.x * bayW, 2.0 * hw.y * cellH), ray);
  }
  // mullions over the glass: a cross on an upper window, three bars on a storefront
  float barX = step(abs(winUV.x - 0.5), 0.018 / (2.0 * hw.x) * 0.5);
  float barY = step(abs(winUV.y - 0.55), 0.018 / (2.0 * hw.y) * 0.5) * (1.0 - isGround);
  float bars = max(barX, barY) * (1.0 - far);
  vec3 glassFlat = mix(vec3(0.10, 0.13, 0.17), vec3(0.62, 0.55, 0.40) * 0.6, litRoom * uWindowNight);
  vec3 room = mix(fpRoom.rgb * 0.55, glassFlat, far);
  room = mix(room, vec3(0.78, 0.78, 0.76), bars * 0.9);
  diffuseColor.rgb = mix(masonry, room, open);
  fpOpen = open * (1.0 - bars * 0.9);
  fpLitFar = litRoom * far;
}
`
const FRAG_ROUGH = /* glsl */ `
if (fpOpen > 0.001) roughnessFactor = mix(roughnessFactor, 0.14, fpOpen);
`
const FRAG_EMIT = /* glsl */ `
if (fpOpen > 0.001) {
  float litEmit = mix(fpRoom.a, fpLitFar, step(0.999, fpLitFar));
  totalEmissiveRadiance += mix(fpRoom.rgb, vec3(1.0, 0.86, 0.62), fpLitFar) * max(fpRoom.a, fpLitFar) * fpOpen * uWindowNight * uWindowGain * 2.2;
}
`

/** The massing material: every tall wall gets bays, floors, cornices, storefronts and rooms. */
export function injectFacadeProc(shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }) {
  if (shader.fragmentShader.includes('uniform float uFacadeProc;')) return
  shader.uniforms.uFacadeProc = facadeProcUniforms.uFacadeProc
  shader.uniforms.uFacadeMinH = facadeProcUniforms.uFacadeMinH
  shader.uniforms.uWindowNight = windowUniforms.uWindowNight
  shader.uniforms.uWindowLitShare = windowUniforms.uWindowLitShare
  shader.uniforms.uWindowGain = windowUniforms.uWindowGain
  shader.uniforms.uWindowRooms = windowUniforms.uWindowRooms
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAG_DECL}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOUR}`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAG_EMIT}`)
}
