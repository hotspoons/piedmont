// What a few years of tyres do to a painted line: it is worn off the tops of the stones first, so an
// old line is a net with the mat showing through rather than a paler line; it carries the road's
// dirt; and it stands two or three millimetres proud, so its surface follows the stone only softly.
import { noSnow } from './settled'
import { PAVE_LIB_GLSL, PAVE_ORIGIN_GLSL, paveTextures } from './pavetex'

export function injectPaintWear(shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }): void {
  noSnow(shader)
  const { agg, mac } = paveTextures()
  shader.uniforms.pvAgg = { value: agg }
  shader.uniforms.pvMac = { value: mac }
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\nvarying vec2 vPtW;\n${PAVE_ORIGIN_GLSL}`)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPtW = (modelMatrix * vec4(position, 1.0)).xz - paveOrigin();')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec2 vPtW;\n${PAVE_LIB_GLSL}\nvec2 ptTilt = vec2(0.0);`)
    .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
    {
      vec2 dx = dFdx(vPtW), dy = dFdy(vPtW);
      float px = max(length(dx), length(dy));
      vec4 m1 = texture2D(pvMac, vPtW / 32.0);
      vec4 m2 = texture2D(pvMac, vPtW / 4.0);
      float near = 1.0 - smoothstep(0.012, 0.03, px);
      vec4 st = vec4(0.5, 0.42, 0.5, 0.5);
      if (near > 0.0) st = mix(st, pvStone(vPtW * 2.0, dx * 2.0, dy * 2.0, texture2D(pvMac, vPtW / 16.0).r), near);
      // how far gone this stretch is, and which of it: the high stones, then whole flakes
      float gone = 0.12 + 0.5 * smoothstep(0.35, 0.95, m1.g * 0.65 + m2.r * 0.35);
      float bare = smoothstep(1.02 - gone, 1.12 - gone, st.g * 0.55 + m2.a * 0.3 + m2.g * 0.25);
      float crack = pvLine((m2.b - 0.02) * 0.14, 0.0012, px) * step(0.5, m1.r);
      diffuseColor.a *= 1.0 - max(bare * 0.9, crack * 0.8);
      diffuseColor.rgb *= 0.78 + 0.2 * m1.r + 0.12 * (st.r - 0.5);
      ptTilt = (st.ba - 0.5) * 0.35 * near;
    }`)
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(ptTilt.x, 0.0, ptTilt.y, 0.0)).xyz);')
}
