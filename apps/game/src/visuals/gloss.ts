// Which pixels of the frame are a mirror, and how much of one.
//
// slop-newyork (mrdoob, MIT, js/main.js) has every material write its normal, its reflectance and its
// roughness into extra attachments beside the colour, and one screen-space pass then reflects the
// street in whatever is glossy: shop windows, towers, wet asphalt. This is that idea for WebGL's
// classic materials, without the extra attachments: an opaque surface's alpha is always 1 and
// nothing reads it, so a glossy one writes 1 + its reflectance there instead (the frame is
// half-float, which holds it). A thing drawn over it with alpha blending pulls the number back
// toward 1 by exactly as much as it covers, and the multisample resolve averages it at an edge like
// any colour. The pass (ssr.ts) reads it, and puts the alpha back to 1.
//
// The normal is not stored: the pass takes it from the depth, which is exact on the flat things this
// is for (a pane, a road, a tower's skin) and useless on a curved one. So a material opts in, with a
// mask of which of its pixels count. Car paint does not: it has its own cube (carProbe.ts).
import * as THREE from 'three'

let installed = false
export function installGlossChunk(): void {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk as unknown as Record<string, string>
  C.opaque_fragment += /* glsl */ `
#if defined( FLAT_GLOSS ) && defined( STANDARD ) && defined( OPAQUE ) && defined( ENVMAP_TYPE_CUBE_UV )
{
	float glossy = clamp( FLAT_GLOSS, 0.0, 1.0 ) * ( 1.0 - smoothstep( 0.3, 0.6, material.roughness ) );
	// a pane is a few pixels at three hundred metres, and nobody can say what is in it
	glossy *= 1.0 - smoothstep( 180.0, 360.0, length( vViewPosition ) );
	if ( glossy > 0.0 ) {
		vec3 glossF = EnvironmentBRDF( normal, normalize( vViewPosition ), material.specularColorBlended, material.specularF90, material.roughness );
		gl_FragColor.a = 1.0 + clamp( glossy * dot( glossF, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.0, 1.0 );
	}
}
#endif
`
}

/** Opt a material in: `mask` is a GLSL float, in scope at the end of its main(), of what may mirror. */
export function markGloss(shader: { fragmentShader: string }, mask: string): void {
  const had = /^#define FLAT_GLOSS (.*)$/m.exec(shader.fragmentShader)
  if (had?.[1].includes(mask)) return
  if (had) shader.fragmentShader = shader.fragmentShader.replace(had[0], `#define FLAT_GLOSS max(${had[1]}, ${mask})`)
  else shader.fragmentShader = `#define FLAT_GLOSS ${mask}\n${shader.fragmentShader}`
}

/**
 * Window glass is two or more panes, each with two faces, and city glass is usually coated: it sends
 * back about a tenth face on, not a single surface's twenty-fifth. slop-newyork's shopfronts use the
 * same tenth.
 */
export const glassUniforms = { uGlassF0: { value: 0.12 } }
/** after <lights_physical_fragment>: `glass` is the mask */
export const glassF0 = (glass: string) => /* glsl */ `
material.specularColor = mix(material.specularColor, vec3(uGlassF0), ${glass});
material.specularColorBlended = mix(material.specularColorBlended, mix(vec3(uGlassF0), diffuseColor.rgb, metalnessFactor), ${glass});
`
