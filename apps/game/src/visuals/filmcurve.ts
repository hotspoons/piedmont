// The camera's response, as three's CustomToneMapping (TONEMAP 4).
//
// AgX for the shape (it lets a bright saturated colour go toward white instead of clipping one
// channel, which is what turned a lit leaf acid yellow under ACES), with a look on top: plain AgX
// is a flat log-like picture meant to be graded, and shipped ungraded it is grey. The look is a
// contrast about middle grey and a saturation, in the curve's own encoded space.
//
// THE LOW SUN'S GRADE. What a colourist does with an evening, and what slop-newyork (mrdoob) does per time of
// day: the shade goes cool, the light goes warm, and the two are pulled a little apart. It hangs on the sun's
// height (main.ts applySky), so there is none of it at midday, at night or under cloud, and every world has it.
import * as THREE from 'three'

/** x = how much of the low sun's grade, 0…1. A typed array: programs share it by reference (see aerialfog.ts) */
export const gradeUniform = { value: new Float32Array(4) }
export function setGrade(amount: number): void { gradeUniform.value[0] = Math.min(1, Math.max(0, amount)) }

let installed = false
export function installFilmCurve(): void {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk as unknown as Record<string, string>
  const stub = 'vec3 CustomToneMapping( vec3 color ) { return color; }'
  if (!C.tonemapping_pars_fragment.includes(stub)) throw new Error('filmcurve: three changed tonemapping_pars_fragment')
  C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace(stub, /* glsl */ `
uniform vec4 uGrade;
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
	if ( uGrade.x > 0.0 ) {
		vec3 split = mix( vec3( 0.93, 0.995, 1.09 ), vec3( 1.045, 1.0, 0.93 ), smoothstep( 0.2, 0.62, luma ) );
		vec3 g = color * split;
		g = max( 0.42 + ( g - 0.42 ) * 1.1, g * 0.8 );
		color = mix( color, g, uGrade.x );
	}
	color = outset * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	return clamp( LINEAR_REC2020_TO_LINEAR_SRGB * color, 0.0, 1.0 );
}`)
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) if (lib[k]?.uniforms) lib[k].uniforms!.uGrade = gradeUniform
}
