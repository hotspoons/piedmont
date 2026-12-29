// What the far roads (farroads.ts) are made of: the asphalt's mean colour, and its lines drawn by the metre.
import * as THREE from 'three'
import type { RoadRule } from './farroads'

/** the asphalt photograph and its wear, averaged; linear */
const ASPHALT = new THREE.Color(0.075, 0.075, 0.077)

export function roadsMaterial(rule: RoadRule): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: ASPHALT, roughness: 0.93, metalness: 0 })
  mat.customProgramCacheKey = () => 'far-roads2'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoad; varying vec4 vRoad;')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0); vRoad = aRoad;')
      // The ground far off is drawn coarser than the road was laid on, and stands over it here and there by a metre or two.
      // Drawn as if nearer by a share of its distance, the same pixels win over the ground without moving.
      .replace('#include <project_vertex>', 'vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0); { float far = length(mvPosition.xyz); mvPosition.xyz *= 1.0 - 0.006 * smoothstep(150.0, 900.0, far); } gl_Position = projectionMatrix * mvPosition;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vRoad;
uniform vec4 uUpB; // grit first (visuals/upkeep.ts); every lit shader has it
// a line \`w\` wide at \`x\` metres across: its share of this pixel
float roadLine(float x, float w, float px) { return clamp((0.5 * (w + px) - abs(vRoad.x - x)) / px, 0.0, 1.0) * min(1.0, w / px); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float px = max(fwidth(vRoad.x), 1e-4), paint = floor(vRoad.w + 0.5), lanes = floor(paint / 4.0), kerbed = step(2.0, mod(paint, 4.0)), both = mod(paint, 2.0);
  const vec3 WHITE = vec3(0.62, 0.62, 0.6); const vec3 YELLOW = vec3(0.62, 0.36, 0.035);
  float outer = vRoad.z - EDGE_OUT_M, inner = EDGE_IN_M - vRoad.z;
  float white = (1.0 - kerbed) * (roadLine(outer, 0.15, px) + both * roadLine(-outer, 0.15, px));
  float yellow = both > 0.5 ? roadLine(-0.1, 0.1, px) + roadLine(0.1, 0.1, px) : (1.0 - kerbed) * roadLine(inner, 0.15, px);
  // the dashes between lanes, three metres in twelve: from afar the mean of them
  float pl = max(fwidth(vRoad.y), 1e-4), dash = mix(step(mod(vRoad.y, 12.0), 3.0), 0.25, smoothstep(1.0, 4.0, pl));
  float left = both > 0.5 ? 0.0 : (kerbed > 0.5 ? GUTTER_M - vRoad.z : inner), side = both > 0.5 ? floor(lanes * 0.5) : lanes;
  float at = both > 0.5 ? abs(vRoad.x) : vRoad.x - left, near = clamp(floor(at / LANE_M + 0.5), 1.0, max(1.0, side - 1.0));
  if (side > 1.5) white += dash * clamp((0.5 * (0.15 + px) - abs(at - near * LANE_M)) / px, 0.0, 1.0) * min(1.0, 0.15 / px);
  // the sand and leaves the finished road wears along its edges (visuals/pavement.ts), averaged, or they would go out where this takes over
  float grit = uUpB.x, wide = 1.1 + 0.9 * grit;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.135, 0.112, 0.082), 0.5 * grit * clamp((wide - (vRoad.z - abs(vRoad.x))) / max(px, 0.8) + 0.5, 0.0, 1.0) * min(1.0, wide / px));
  diffuseColor.rgb = mix(mix(diffuseColor.rgb, WHITE, min(1.0, white)), YELLOW, min(1.0, yellow));
}`)
  }
  mat.defines = { ...mat.defines, LANE_M: rule.lane.toFixed(3), EDGE_OUT_M: rule.shoulderOut.toFixed(3), EDGE_IN_M: rule.shoulderIn.toFixed(3), GUTTER_M: rule.gutter.toFixed(3) }
  return mat
}
