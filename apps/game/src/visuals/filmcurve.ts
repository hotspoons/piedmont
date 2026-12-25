// The camera's response, as three's CustomToneMapping (TONEMAP 4).
//
// AgX for the shape (it lets a bright saturated colour go toward white instead of clipping one
// channel, which is what turned a lit leaf acid yellow under ACES), with a look on top: plain AgX
// is a flat log-like picture meant to be graded, and shipped ungraded it is grey. The look is a
// contrast about middle grey and a saturation, in the curve's own encoded space.
import * as THREE from 'three'

let installed = false
export function installFilmCurve(): void {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk as unknown as Record<string, string>
  const stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }'
  if (!C.tonemapping_pars_fragment.includes(stub)) throw new Error('filmcurve: three changed tonemapping_pars_fragment')
  C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace(stub, /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
	const mat3 inset = mat3( vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ), vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ), vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 ) );
	const mat3 outset = mat3( vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ), vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ), vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 ) );
	color = inset * ( LINEAR_SRGB_TO_LINEAR_REC2020 * ( color * toneMappingExposure ) );
	color = clamp( ( log2( max( color, 1e-10 ) ) + 12.47393 ) / 16.500003, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	color = max( color, 0.0 );
	// contrast above middle grey only: a shaded lawn is three stops down and has to stay a lawn
	vec3 above = max( color - 0.46, 0.0 );
	color = pow( color / 0.46, vec3( 1.04 ) ) * 0.46 + above * ( 1.0 - color ) * 0.35;
	float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = luma + 1.18 * ( color - luma );
	color = outset * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	return clamp( LINEAR_REC2020_TO_LINEAR_SRGB * color, 0.0, 1.0 );
}`)
}
