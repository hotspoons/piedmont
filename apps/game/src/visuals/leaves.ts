// Leaf translucency (PLAN-CITY-SWARM W3b).
//
// Rich, 2026-12-07: "the trees look kind of lame — the big thing is translucency". Looking against
// the light, a real leaf glows with the light it lets through; a Lambert card is dark on the side
// away from the sun, so a backlit crown reads as a flat cut-out. This adds Barré-Brisebois &
// Bouchard's fast approximation (GDC 2011; slop-newyork's `createTreeMaterial` uses the same) to
// the leaf material's directional-light term: the light's direction bent a little along the
// normal, the view's alignment with it raised to a power, times the light's colour. The shadow map
// dims it, but not all the way: light passes through two or three leaves, so a share of the sun
// (`leafLeak`) reaches those near the outside of the crown. A blade lit from its far side also
// passes plain diffuse light, and its waxy face gives a small glint.
//
// One shared set of uniforms: a knob writes once and every leaf program moves (near, sparse and
// far canopies share one material per variant; the impostor cards get their own term).
import * as THREE from 'three'

/** `shading.chainCompile`, inlined: this module must not import shading.ts (tuning.ts imports this; shading imports tuning). */
function chainCompile(mat: THREE.Material, inject: (shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> }) => void, key: string): void {
  const prev = mat.onBeforeCompile
  const prevKey = mat.customProgramCacheKey?.bind(mat)
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer)
    inject(shader as unknown as { vertexShader: string; fragmentShader: string; uniforms: Record<string, { value: unknown }> })
  }
  mat.customProgramCacheKey = () => `${prevKey?.() ?? ''}|${key}`
  mat.needsUpdate = true
}

/** the glow's strength (0 off), its tightness (higher = a narrower halo round the sun), the normal's bend, its colour */
export const leafTrans = { value: 0.8 }
export const leafTransPower = { value: 3 }
export const leafTransDistort = { value: 0.25 }
export const leafTransTint = { value: new THREE.Color(1.25, 1.08, 0.42) }
/** share of the sun that reaches a leaf through the others of its own crown */
export const leafLeak = { value: 0.3 }

/**
 * `thin`: a GLSL expression for how much light this fragment lets through, 0 … 1; `open`: how much sky
 * it sees past its own crown, 0 … 1.
 */
const glslTerm = (thin: string, open: string) => /* glsl */ `
		// LEAF TRANSLUCENCY (visuals/leaves.ts): looking against the light, the leaf glows with what it
		// lets through. The shadow map calls every leaf behind the first one dark, as if leaves were
		// slates; light comes on through two or three of them, so part of the sun gets past its own crown.
		{
			vec3 sunL = mix( directLight.color, directionalLight.color, uLeafLeak * smoothstep( 0.1, 0.75, ${open} ) );
			vec3 lT = normalize( directLight.direction + geometryNormal * uLeafDistort );
			float ahead = saturate( dot( geometryViewDir, -lT ) );
			float vT = 1.25 * pow( ahead, uLeafPower ) + 0.9 * pow( ahead, uLeafPower * 6.0 );
			// and the plain light that falls through a blade lit from its far side
			vT = ( vT + 0.75 * saturate( - dot( geometryNormal, directLight.direction ) ) ) * uLeafTrans * ( ${thin} );
			reflectedLight.directDiffuse += sunL * vT * uLeafTint * BRDF_Lambert( material.diffuseColor );
			// wax: a small glint off the lit side, strongest at a glance
			vec3 hL = normalize( directLight.direction + geometryViewDir );
			float gL = pow( saturate( dot( geometryNormal, hL ) ), 18.0 ) * ( 0.02 + 0.16 * pow( 1.0 - saturate( dot( geometryViewDir, hL ) ), 5.0 ) );
			reflectedLight.directDiffuse += directLight.color * gL * 0.5 * step( 0.05, ${thin} );
		}
`

/** Add the term to a leaf material (Lambert or Standard) — the directional lights only: the sun and the moon. */
export function injectLeafTranslucency(mat: THREE.Material, thin = '1.0', open = '1.0'): void {
  chainCompile(mat, (shader) => {
    shader.uniforms.uLeafTrans = leafTrans
    shader.uniforms.uLeafPower = leafTransPower
    shader.uniforms.uLeafDistort = leafTransDistort
    shader.uniforms.uLeafTint = leafTransTint
    shader.uniforms.uLeafLeak = leafLeak
    // the chunk is expanded here so the term can go inside the directional loop, after the shadow
    let chunk = THREE.ShaderChunk.lights_fragment_begin
    const dir = chunk.indexOf('NUM_DIR_LIGHTS > 0')
    const call = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );'
    const at = dir >= 0 ? chunk.indexOf(call, dir) : -1
    if (at >= 0) chunk = chunk.slice(0, at + call.length) + glslTerm(thin, open) + chunk.slice(at + call.length)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLeafTrans;\nuniform float uLeafPower;\nuniform float uLeafDistort;\nuniform vec3 uLeafTint;\nuniform float uLeafLeak;')
      .replace('#include <lights_fragment_begin>', chunk)
  }, `leaf-translucency:${thin}:${open}`)
}
