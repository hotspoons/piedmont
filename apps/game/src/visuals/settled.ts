// WHAT HAS SETTLED LIES ON EVERYTHING. Snow lay on the ground and on nothing else: white lawns round bare
// roofs, brown leaves on top of it, green hedges. Every built-in material goes through the same few
// lines before it is lit, so it goes on there, by how far a surface faces up, and no object knows of it.
// (How it reaches them, and why typed arrays: visuals/aerialfog.ts.) It is laid on after the material's
// own colour and tint and before the light, so it is white under any tint and dark at night.
//
// What stays clear says `NO_SNOW`: water, the tarmac that is driven and ploughed, the paint on it, lamps
// that are warm, and the car being driven.
import * as THREE from 'three'

/** the layer's colour, and how much of it has settled, 0 to 1 */
const uSettled = { value: new Float32Array([1, 1, 1, 0]) }

const lay = (most: string) => /* glsl */ `
#ifndef NO_SNOW
if ( uSettled.w > 0.001 ) {
	// a little noise in the band, so the line where it runs out is not a contour
	float snowUp = dot( viewMatrix[ 1 ].xyz, normal );
	#ifdef USE_FOG
	snowUp += ( fract( sin( dot( floor( vFogWorld.xz * 3.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 ) - 0.5 ) * 0.14;
	#endif
	float snowOn = uSettled.w * ${most} * smoothstep( 0.42 - 0.12 * uSettled.w, 0.9 - 0.35 * uSettled.w, snowUp );
	diffuseColor.rgb = mix( diffuseColor.rgb, uSettled.xyz, snowOn );
	#ifdef STANDARD
	roughnessFactor = mix( roughnessFactor, 0.95, snowOn );
	metalnessFactor *= 1.0 - snowOn;
	#endif
}
#endif
`

let installed = false
/** Once, before any program is built. */
export function installSettledChunks(): void {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk as unknown as Record<string, string>
  C.lights_pars_begin += '\n#ifndef NO_SNOW\nuniform vec4 uSettled;\n#endif\n'
  C.lights_physical_fragment = lay('1.0') + C.lights_physical_fragment
  // leaves and needles (the plants are Lambert): it lies on some of them and falls through the rest
  C.lights_lambert_fragment = lay('0.75') + C.lights_lambert_fragment
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) if (lib[k]?.uniforms) Object.assign(lib[k].uniforms!, { uSettled })
}

export function setSettled(colour: THREE.Color, amount: number): void {
  uSettled.value.set([colour.r, colour.g, colour.b, amount])
}

/** for an `onBeforeCompile`: this material stays clear */
export function noSnow(shader: { fragmentShader: string }): void {
  if (!shader.fragmentShader.includes('#define NO_SNOW')) shader.fragmentShader = '#define NO_SNOW\n' + shader.fragmentShader
}
