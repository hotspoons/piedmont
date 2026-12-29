// Windows with rooms behind them, and lights in them at night.
//
// From mrdoob's slop-newyork (js/tsl-materials.js, `evaluateApartmentInterior`, itself after
// three's SkyscraperGenerator): a window pane is not a dark rectangle but the mouth of a box. The
// fragment shader shoots the view ray through the pane into a room — floor, ceiling, side walls,
// a back wall with a door and a picture — and shades whichever face it lands on, with a corner
// darkening and a fall-off into the depth. Looking past a window from the street the room's
// perspective moves with you, which is what sells a building as having an inside. A hash of the
// window decides whether the room is lit and how warm its bulb is; at night (`uWindowNight`,
// from the sun) the lit rooms glow and the dark ones go to glass.
//
// TWO PLACES IT RUNS:
//   - the dressing's window panes (world/dressingdraw.ts tags each pane's vertices with its
//     corner uv, an id and its metres): the full room, through `injectWindowRooms`
//   - the glazed facade classes (world/facadesrt.ts), where the panes are in the atlas's glass
//     mask rather than geometry: a grid of lit cells over the glass at night, no parallax
// Nothing here is WebGPU: GLSL hooked into MeshStandardMaterial through the chunk includes.

import { glassF0, glassUniforms, markGloss } from './gloss'
import { UPKEEP_PARS, upkeepUniforms } from './upkeep'

/** shared: 0 by day, 1 at night (main.ts applySky), the lit share and the gain the knobs set */
export const windowUniforms = {
  uWindowNight: { value: 0 },
  uWindowLitShare: { value: 0.35 },
  uWindowGain: { value: 1 },
  uWindowRooms: { value: 1 },
}

export function setWindowNight(night: number) {
  windowUniforms.uWindowNight.value = Math.min(1, Math.max(0, night))
}
export function setWindowKnobs(litShare: number, gain: number, rooms: number) {
  windowUniforms.uWindowLitShare.value = Math.min(1, Math.max(0, litShare))
  windowUniforms.uWindowGain.value = Math.max(0, gain)
  windowUniforms.uWindowRooms.value = rooms > 0.5 ? 1 : 0
}

const DECL = /* glsl */ `
#ifndef WINDOW_DECL
#define WINDOW_DECL
uniform float uWindowNight;
uniform float uWindowLitShare;
uniform float uWindowGain;
uniform float uWindowRooms;
uniform float uGlassF0;
float winHash(float n) { return fract(sin(n * 12.9898 + 78.233) * 43758.5453); }
float winHash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
#endif
`

/** The vertex side: the pane's corner uv, id and size, and the frame the room is built in. */
const VERT_DECL = /* glsl */ `
attribute vec4 pane;
attribute vec2 paneSize;
varying vec4 vPane;
varying vec2 vPaneSize;
varying vec3 vPaneN;
varying vec3 vPaneT;
varying vec3 vPaneB;
`
const VERT_BODY = /* glsl */ `
vPane = pane;
vPaneSize = paneSize;
// the pane's frame in VIEW space: out of the wall, along it, and up
vPaneN = normalize(normalMatrix * normal);
vec3 paneUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
vPaneT = normalize(cross(paneUp, vPaneN));
vPaneB = normalize(cross(vPaneN, vPaneT));
`
/**
 * The room, for any shader that declares the pane frame varyings (vPaneN, vPaneT, vPaneB — see
 * VERT_BODY) and the window uniforms: the dressing panes here, the procedural tower facades
 * (visuals/facadeproc.ts).
 */
export const ROOM_GLSL = /* glsl */ `
${DECL}
/**
 * The room behind the pane. uv is the point on the pane (0..1 across and up), ray the view ray in
 * view space. Answers vec4(room colour, lit), where lit is 0 or 1 for this room.
 */
vec4 windowRoom(vec2 uv, float id, vec2 size, vec3 ray) {
  // the ray in the pane's frame: x along the wall, y up, z INTO the room
  vec3 d = vec3(dot(ray, vPaneT), dot(ray, vPaneB), -dot(ray, vPaneN));
  d.z = max(d.z, 0.05);
  // the room: a box behind the pane, the pane centred on its front wall; a sill 0.8 m up
  float W = max(size.x * 1.8, 3.2);
  float D = 3.6;
  float floorY = -(size.y * 0.5 + 0.8);
  float ceilY = size.y * 0.5 + 0.7;
  vec3 o = vec3((uv.x - 0.5) * size.x, (uv.y - 0.5) * size.y, 0.0);
  float tx = (sign(d.x) * W * 0.5 - o.x) / (abs(d.x) > 1e-4 ? d.x : 1e-4);
  float ty = ((d.y > 0.0 ? ceilY : floorY) - o.y) / (abs(d.y) > 1e-4 ? d.y : 1e-4);
  float tz = D / d.z;
  float t = min(min(tx, ty), tz);
  vec3 hit = o + d * t;
  // 0..1 inside the box
  vec3 q = clamp(vec3(hit.x / W + 0.5, (hit.y - floorY) / (ceilY - floorY), hit.z / D), 0.0, 1.0);
  float onBack = step(tz, tx) * step(tz, ty);
  float onY = step(ty, tx) * step(ty, tz) * (1.0 - onBack);
  float onCeil = onY * step(0.0, d.y);
  float onFloor = onY * (1.0 - step(0.0, d.y));
  float onSide = 1.0 - onBack - onY;
  // the room's own numbers
  float s1 = winHash(id + 1.3);
  float s2 = winHash(id * 1.7 + 19.4);
  float s3 = winHash(id * 0.7 + 63.2);
  float lit = step(1.0 - uWindowLitShare, s3);
  vec3 warm = mix(vec3(1.0, 0.72, 0.27), vec3(1.0, 0.89, 0.61), s1);
  vec3 cool = mix(vec3(0.87, 0.91, 1.0), vec3(0.62, 0.71, 1.0), s2);
  vec3 bulb = mix(cool, warm, step(0.18, s2));
  // walls, floorboards with a rug, a ceiling with a lamp, a back wall with a door and a picture
  vec3 wallBase = mix(mix(vec3(0.60, 0.55, 0.45), vec3(0.43, 0.48, 0.51), s1), vec3(0.73, 0.68, 0.59), s2 * 0.6);
  vec3 wallCol = mix(wallBase, wallBase * 0.5, smoothstep(0.06, 0.04, q.y));
  float seam = step(0.92, fract(q.x * 7.0));
  vec3 boards = mix(vec3(0.29, 0.20, 0.13), vec3(0.42, 0.30, 0.19), s1) * (1.0 - seam * 0.3);
  vec3 rug = mix(vec3(0.48, 0.23, 0.20), vec3(0.23, 0.34, 0.38), s2);
  float inRug = step(abs(q.x - 0.5), 0.28) * step(abs(q.z - 0.58), 0.25);
  vec3 floorCol = mix(boards, rug, inRug * 0.88);
  float lamp = smoothstep(0.18, 0.11, length(vec2(q.x - 0.5, q.z - 0.5)));
  vec3 ceilCol = mix(mix(wallBase, vec3(0.91, 0.89, 0.84), 0.28), bulb * mix(0.85, 3.8, lit), lamp);
  float doorX = mix(0.24, 0.76, s1);
  vec3 doorCol = mix(vec3(0.35, 0.27, 0.19), vec3(0.22, 0.22, 0.24), step(0.5, s2));
  float inDoor = step(abs(q.x - doorX), 0.09) * step(abs(q.y - 0.34), 0.34);
  float picX = mix(0.72, 0.28, step(0.5, s1));
  float inFrame = step(abs(q.x - picX), 0.085) * step(abs(q.y - 0.56), 0.095);
  float inCanvas = step(abs(q.x - picX), 0.065) * step(abs(q.y - 0.56), 0.075);
  vec3 picCol = mix(vec3(0.17, 0.23, 0.29), vec3(0.48, 0.35, 0.23), fract(s1 + s2));
  vec3 backCol = mix(mix(mix(wallCol, doorCol, inDoor), vec3(0.08, 0.07, 0.06), inFrame), picCol, inCanvas);
  vec3 shell = wallCol * onSide + floorCol * onFloor + ceilCol * onCeil + backCol * onBack;
  // corners darken, and the room falls off into its depth
  float aoX = smoothstep(0.0, 0.16, q.x) * smoothstep(0.0, 0.16, 1.0 - q.x);
  float aoY = smoothstep(0.0, 0.16, q.y) * smoothstep(0.0, 0.16, 1.0 - q.y);
  float aoZ = smoothstep(0.0, 0.16, q.z) * smoothstep(0.0, 0.16, 1.0 - q.z);
  float edgeAO = mix(mix(aoY * aoZ, aoX * aoZ, onY), aoX * aoY, onBack);
  float falloff = mix(1.0, 0.42, q.z);
  vec3 room = shell * mix(0.66, 1.0, edgeAO) * falloff;
  // curtains hung just inside the glass, in a few domestic fabrics, drawn part way on some windows
  float c1 = winHash(id * 2.3 + 41.2);
  float c2 = winHash(id * 3.1 + 17.9);
  float lw = smoothstep(0.18, 1.0, c1); lw = lw * lw * 0.48;
  float rw = smoothstep(0.18, 1.0, c2); rw = rw * rw * 0.48;
  float cu = clamp(uv.x + d.x / d.z * 0.06, 0.0, 1.0);
  float aa = fwidth(cu) + 0.015;
  float inDrape = max(smoothstep(lw + aa, lw - aa, cu) * step(0.03, lw), smoothstep(1.0 - rw - aa, 1.0 - rw + aa, cu) * step(0.03, rw));
  float pick = fract(s1 * 5.7) * 5.0;
  vec3 fabric = mix(mix(mix(mix(vec3(0.79, 0.75, 0.65), vec3(0.54, 0.48, 0.39), step(1.0, pick)), vec3(0.37, 0.44, 0.47), step(2.0, pick)), vec3(0.42, 0.46, 0.35), step(3.0, pick)), vec3(0.55, 0.35, 0.27), step(4.0, pick));
  float pleat = sin(cu * 48.0 + c1 * 6.28) * 0.2 + 0.945;
  vec3 drape = fabric * pleat * 0.92;
  vec3 col = mix(room, drape, inDrape);
  float emit = mix(1.0, 0.2, inDrape);
  vec3 warmth = mix(vec3(1.0), bulb, lit * 0.85);
  return vec4(col * warmth * mix(0.85, 1.35, lit), lit * emit);
}
`
/** the pane frame in view space, from the vertex normal: what ROOM_GLSL's varyings are */
export const PANE_FRAME_VERT = /* glsl */ `
vPaneN = normalize(normalMatrix * normal);
vec3 paneUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
vPaneT = normalize(cross(paneUp, vPaneN));
vPaneB = normalize(cross(vPaneN, vPaneT));
`
const FRAG_DECL = /* glsl */ `
varying vec4 vPane;
varying vec2 vPaneSize;
varying vec3 vPaneN;
varying vec3 vPaneT;
varying vec3 vPaneB;
${ROOM_GLSL}
${UPKEEP_PARS}
#ifdef UPKEEP
#define WIN_KEPT vUpkeep
#else
#define WIN_KEPT 0.5
#endif

// JOINERY: the kinds of flat panel the dressing hangs on a wall, drawn in the shader so that a
// window with its frame, sashes, glazing bars and sill is ONE quad. vPane.w says which:
//   1 a bare pane   2 a sash window in its frame   3 a front door   4 a garage door   5 a shutter
// joGlass is the share of the pixel that is glass; joN leans the normal at a moulding's edges.
float joGlass = 0.0;
float joLamp = 0.0;
vec2 joN = vec2(0.0);
float joIn(float x, float h, float w) { return clamp((h - abs(x)) / w + 0.5, 0.0, 1.0); }
float joBox(vec2 p, vec2 h, vec2 w) { return joIn(p.x, h.x, w.x) * joIn(p.y, h.y, w.y); }
// a raised or sunk panel: the flat stays, the moulding round it leans
void joPanel(inout vec3 c, vec2 p, vec2 h, vec2 w) {
  float seen = 1.0 - smoothstep(0.012, 0.05, max(w.x, w.y));
  float rim = joBox(p, h, w) - joBox(p, h - 0.022, w);
  c *= 1.0 - 0.22 * rim * seen;
  vec2 e = abs(p) - h;
  joN += (e.x > e.y ? vec2(-sign(p.x), 0.0) : vec2(0.0, -sign(p.y))) * rim * 0.45 * seen;
}
vec3 joinery(int kind, vec3 base, vec2 uv, vec2 size, float id, vec2 w) {
  vec2 m = uv * size;
  vec2 q = m - size * 0.5;
  const vec3 PAINT = vec3(0.78, 0.78, 0.75);
  vec3 c = base;
  if (kind == 2) {
    float fr = 0.085;
    vec2 h = size * 0.5 - fr;
    float open = joBox(q, h, w);
    // two sashes over each other, or one light where the window is wide
    bool wide = size.x > 1.45;
    float bars = joIn(q.x, wide ? 0.03 : -1.0, w.x);
    if (!wide) bars = max(bars, joIn(q.y, 0.03, w.y));
    bars = max(bars, open - joBox(q, h - 0.04, w));
    // six over six on some houses, plain sashes on others
    float grid = winHash(floor(id / 8.0) + 4.0);
    float nx = wide ? 6.0 : 3.0;
    vec2 cell = vec2(2.0 * h.x / nx, h.y * 0.5);
    vec2 g = abs(fract((q + h) / cell + 0.5) - 0.5) * cell;
    float fine = max(joIn(g.x, 0.011, w.x), joIn(g.y, 0.011, w.y));
    fine = mix(fine, 0.12, smoothstep(0.03, 0.10, max(w.x, w.y)));
    if (grid > 0.45) bars = max(bars, fine * 0.95);
    joGlass = open * (1.0 - bars);
    // the sill catches the light, the head throws a shadow on the sash
    c = PAINT * (1.0 - 0.45 * joIn(q.y + size.y * 0.5 - fr, 0.012, w.y));
    c *= mix(1.0, 0.62, open * smoothstep(h.y - 0.16, h.y - 0.02, q.y));
    c *= mix(1.0, 0.82, open);
  } else if (kind == 3) {
    float fr = 0.10;
    vec2 h = size * 0.5 - vec2(fr, fr * 0.5);
    vec2 p = q + vec2(0.0, fr * 0.5);
    float leaf = joBox(p, h, w);
    vec3 d = base;
    vec2 a = vec2(abs(p.x) - h.x * 0.47, p.y + h.y);
    float pw = h.x * 0.34;
    joPanel(d, vec2(a.x, a.y - 0.42), vec2(pw, 0.26), w);
    joPanel(d, vec2(a.x, a.y - 1.10), vec2(pw, 0.34), w);
    // a light across the head of the door
    float glass = joBox(vec2(a.x, a.y - 1.72), vec2(pw, 0.15), w);
    joGlass = glass * leaf;
    d = mix(d, vec3(0.55, 0.42, 0.18), joBox(vec2(p.x - h.x * 0.84, a.y - 0.92), vec2(0.028), w));
    d *= mix(1.0, 0.6, smoothstep(h.y - 0.12, h.y, p.y));
    c = mix(PAINT, d, leaf);
    c = mix(c, vec3(0.05), joBox(vec2(p.x, a.y), vec2(h.x, 0.02), w));
  } else if (kind == 4) {
    float fr = 0.11;
    vec2 h = size * 0.5 - vec2(fr, fr * 0.5);
    vec2 p = q + vec2(0.0, fr * 0.5);
    float leaf = joBox(p, h, w);
    float cols = max(4.0, floor(h.x * 2.0 / 0.62));
    vec2 cell = vec2(2.0 * h.x / cols, 2.0 * h.y / 4.0);
    vec2 t = (p + h) / cell;
    vec2 g = (fract(t) - 0.5) * cell;
    vec3 d = base;
    bool lights = t.y > 3.0 && winHash(id + 9.0) > 0.35;
    if (lights) joGlass = joBox(g, cell * 0.5 - vec2(0.07, 0.11), w) * leaf;
    else joPanel(d, g, cell * 0.5 - vec2(0.06, 0.08), w);
    d *= 1.0 - 0.5 * joIn(abs(g.y) - cell.y * 0.5, 0.008, w.y);
    d *= mix(1.0, 0.6, smoothstep(h.y - 0.2, h.y, p.y));
    c = mix(PAINT, d, leaf);
  } else if (kind == 5) {
    // louvres between two stiles and three rails
    vec2 h = size * 0.5 - 0.05;
    float in1 = joBox(q, h, w) * (1.0 - joIn(q.y, 0.035, w.y));
    float slat = fract(m.y / 0.045);
    float seen = 1.0 - smoothstep(0.01, 0.04, w.y);
    c *= mix(1.0, mix(0.72, 0.5 + 0.55 * slat, seen), in1);
  }
  if (kind >= 6) {
    // a lantern: a black frame, four panes, a cap
    float glass = joBox(q + vec2(0.0, 0.015), size * 0.5 - vec2(0.02, 0.045), w) * (1.0 - joIn(q.x, 0.006, w.x));
    c = mix(vec3(0.02), vec3(0.42, 0.38, 0.30), glass);
    joLamp = kind == 6 ? glass : 0.0;
  }
  return c;
}
`
// after <color_fragment>: the pane becomes the room, and the glass over it
const FRAG_COLOUR = /* glsl */ `
vec4 winRoom = vec4(0.0);
int winKind = int(vPane.w + 0.5);
float winIsPane = winKind == 1 ? 1.0 : 0.0;
vec3 winWood = diffuseColor.rgb;
vec3 winDark = diffuseColor.rgb;
if (winKind > 1) {
  vec2 jw = vec2(fwidth(vPane.x) * vPaneSize.x, fwidth(vPane.y) * vPaneSize.y) + 1e-4;
  winWood = joinery(winKind, diffuseColor.rgb, vPane.xy, vPaneSize, vPane.z, jw);
  winIsPane = joGlass;
  winDark = vec3(0.012, 0.018, 0.026);
}
float winGrime = 0.0;
{
  // the joinery, the trim, the porch and the gutters: the wall's own paint, the same age (visuals/facadeproc.ts)
  float worn = upAmt(uUpC.x, WIN_KEPT), damp = upAmt(uUpB.w, WIN_KEPT);
  if (worn + damp > 0.0 && winKind < 6) {
    vec2 jm = winKind > 1 ? vPane.xy * vPaneSize : vec2(vFogWorld.x + vFogWorld.z, vFogWorld.y);
    float jpx = length(fwidth(jm)), close_ = 1.0 - smoothstep(0.01, 0.06, jpx);
    // a door's paint goes in chips, a porch's in sheets
    float a = upNoise(jm * (winKind > 1 ? vec2(9.0, 13.0) : vec2(2.6, 3.4)) + vPane.z), b = mix(0.5, upNoise(jm * vec2(21.0, 38.0) + vPane.z), close_);
    // one size of cloud on a box a yard wide is one round blot: run it down the face as well
    if (winKind < 2) a = a * 0.4 + 0.6 * upNoise(jm * vec2(8.3, 1.3) + vPane.z + 5.0);
    float lum = dot(winWood, vec3(0.3, 0.6, 0.1));
    winWood = mix(winWood, vec3(lum) * 0.98, 0.35 * worn) * mix(vec3(1.0), vec3(0.8, 0.775, 0.7), damp) * (1.0 - 0.38 * damp * smoothstep(0.35, 0.75, a));
    float gone_ = smoothstep(0.88 - 0.28 * worn, 0.96 - 0.26 * worn, a * 0.42 + b * 0.58);
    winWood = mix(winWood, vec3(0.27, 0.245, 0.205) * (0.7 + 0.6 * b), gone_ * worn * 0.8);
    if (winKind == 0) diffuseColor.rgb = winWood;
  }
}
if (winIsPane > 0.0) {
  vec3 ray = normalize(-vViewPosition);
  float dist = length(vViewPosition);
  // past ~150 m a room is a pixel: the pane goes flat, lit as a whole when its room is lit
  float far = smoothstep(90.0, 170.0, dist);
  winRoom = windowRoom(vPane.xy, vPane.z, vPaneSize, ray);
  float lit = step(1.0 - uWindowLitShare, winHash(vPane.z * 0.7 + 63.2));
  vec3 flatPane = mix(winDark, vec3(0.62, 0.55, 0.40) * 0.6, lit * uWindowNight);
  vec3 room = mix(winRoom.rgb, flatPane, max(far, 1.0 - uWindowRooms));
  // the room is seen through the glass: dim by day (the outside is brighter), the glass keeps a sheen
  diffuseColor.rgb = mix(room * 0.55, room * 0.18, uWindowNight * (1.0 - winRoom.a));
  float grub = upAmt(uUpD.x, WIN_KEPT);
  if (grub > 0.0) {
    vec2 gm = vPane.xy * vPaneSize, ge = min(gm, vPaneSize - gm);
    winGrime = grub * clamp(0.18 + 0.5 * (1.0 - min(1.0, min(ge.x, ge.y) * 3.4)) + 0.5 * (upNoise(vec2(gm.x * 7.0, gm.y) + vPane.z) - 0.3), 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.143, 0.125) * (1.0 - 0.8 * uWindowNight), winGrime * 0.7);
  }
}
if (winKind > 1) diffuseColor.rgb = mix(winWood, diffuseColor.rgb, winIsPane);
`
const FRAG_ROUGH = /* glsl */ `
roughnessFactor = mix(roughnessFactor, 0.12 + 0.3 * winGrime, winIsPane);
`
// after <emissivemap_fragment>: the lit rooms glow at night
const FRAG_EMIT = /* glsl */ `
totalEmissiveRadiance += vec3(5.0, 3.5, 1.9) * joLamp * uWindowNight;
if (winIsPane > 0.0) {
  float litEmit = mix(winRoom.a, step(1.0 - uWindowLitShare, winHash(vPane.z * 0.7 + 63.2)), 1.0 - uWindowRooms);
  totalEmissiveRadiance += winRoom.rgb * winIsPane * litEmit * uWindowNight * uWindowGain * 2.2;
}
`

/** The dressing material: every tagged pane becomes a room; the rest of the kit is untouched. */
export function injectWindowRooms(shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }) {
  if (shader.fragmentShader.includes('uniform float uWindowNight;')) return
  shader.uniforms.uWindowNight = windowUniforms.uWindowNight
  shader.uniforms.uWindowLitShare = windowUniforms.uWindowLitShare
  shader.uniforms.uWindowGain = windowUniforms.uWindowGain
  shader.uniforms.uWindowRooms = windowUniforms.uWindowRooms
  shader.uniforms.uGlassF0 = glassUniforms.uGlassF0
  Object.assign(shader.uniforms, upkeepUniforms)
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAG_DECL}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOUR}`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nif (winKind > 2) normal = normalize(normal + vPaneT * joN.x + vPaneB * joN.y);`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAG_EMIT}`)
    .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${glassF0('winIsPane')}`)
  markGloss(shader, 'winIsPane')
}

/**
 * GLSL for the glazed facade classes (facadesrt.ts): the lit share of a grid of cells over the
 * glass. Needs the uniforms above, a glass mask (1 = glass) and the facade uv in metres.
 */
export const FACADE_LIT_GLSL = /* glsl */ `
${DECL}
// cells 2.8 m by 3.4 m over the glass, each its own room; a few of them lit at night, more
// toward the street level, the lit ones warm or cool like the rooms
vec3 facadeWindowLight(vec2 uvMetres, float glass, float seed) {
  vec2 cell = floor(uvMetres / vec2(2.8, 3.4));
  float h = winHash2(cell + seed);
  float lit = step(1.0 - uWindowLitShare, h);
  float warm = step(0.2, winHash2(cell * 1.7 + 3.1));
  vec3 bulb = mix(vec3(0.7, 0.78, 1.0), mix(vec3(1.0, 0.72, 0.3), vec3(1.0, 0.9, 0.62), winHash2(cell + 9.2)), warm);
  return bulb * lit * glass * uWindowNight * uWindowGain * 1.4;
}
`
export function facadeLitUniforms(): Record<string, { value: unknown }> {
  return { uWindowNight: windowUniforms.uWindowNight, uWindowLitShare: windowUniforms.uWindowLitShare, uWindowGain: windowUniforms.uWindowGain, uWindowRooms: windowUniforms.uWindowRooms, uGlassF0: glassUniforms.uGlassF0 }
}
