// WHERE IT IS DRY. Rain and snow fall through a box round the camera and know nothing of roofs, and that shows
// only where a roof can be looked at from below: in the buildings that are opened up (world/interiors). Those say
// here what they cover, and a drop that comes to be inside one is not drawn. Nor, while the player is indoors,
// is a twig: crowns hang over houses and into them, which nobody can see from the street.
import * as THREE from 'three'

/** an upright box: world metres, `c`, `s` the cosine and sine of its turn on the map, counter-clockwise from east */
export interface DryBox { x: number; z: number; hx: number; hz: number; c: number; s: number; y0: number; y1: number }

/** the most the shader looks at; the nearest come first */
export const DRY_MOST = 16
const none = () => Array.from({ length: DRY_MOST }, () => new THREE.Vector4())
export const dryUniforms = { uDryPlan: { value: none() }, uDryTurn: { value: none() }, /** 1 while the player is in one of them */ uIndoors: { value: 0 } }

export function setDry(boxes: readonly DryBox[]): void {
  for (let i = 0; i < DRY_MOST; i++) {
    const b = boxes[i]
    // half a width of nothing ends the list
    if (b) { dryUniforms.uDryPlan.value[i].set(b.x, b.z, b.hx, b.hz); dryUniforms.uDryTurn.value[i].set(b.c, b.s, b.y0, b.y1) } else dryUniforms.uDryPlan.value[i].set(0, 0, 0, 0)
  }
}

export const DRY_PARS = /* glsl */ `
uniform vec4 uDryPlan[${DRY_MOST}];
uniform vec4 uDryTurn[${DRY_MOST}];
uniform float uIndoors;
bool isDry(vec3 p) {
  for (int i = 0; i < ${DRY_MOST}; i++) {
    vec4 b = uDryPlan[i], t = uDryTurn[i];
    if (b.z <= 0.0) break;
    vec2 d = p.xz - b.xy;
    if (p.y > t.z && p.y < t.w && abs(d.x * t.x - d.y * t.y) < b.z && abs(-d.x * t.y - d.y * t.x) < b.w) return true;
  }
  return false;
}`
