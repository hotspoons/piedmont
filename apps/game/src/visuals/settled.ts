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

/** how wet it is, how much that darkens, how rough a wet surface is */
const uRained = { value: new Float32Array([0, 0.45, 0.16, 0]) }

// What says `RAINED` (`rained`, below) is wet by this: roofs, walls, steps, what stands by the road. The streets have
// a film of their own (scene.ts `setWet`). What faces up is wet through and shines; a wall is only darker.
const wet = /* glsl */ `
#ifdef RAINED
if ( uRained.x > 0.001 ) {
	float rainUp = smoothstep( 0.1, 0.6, dot( viewMatrix[ 1 ].xyz, normal ) );
	diffuseColor.rgb *= 1.0 - uRained.x * uRained.y * mix( 0.3, 0.8, rainUp );
	roughnessFactor = mix( roughnessFactor, min( roughnessFactor, uRained.z ), 0.5 * uRained.x * rainUp );
}
#endif
`

const lay = (most: string) => /* glsl */ `
#ifndef NO_SNOW
if ( uSettled.w > 0.001 ) {
	// a little noise in the band, so the line where it runs out is not a contour
	float snowUp = dot( viewMatrix[ 1 ].xyz, normal );
	#ifdef USE_FOG
	vec3 snowQ = fract( vec3( mod( floor( vFogWorld.xz * 3.0 ), 4093.0 ).xyx ) * 0.1031 ); // hashes.ts, in line
	snowQ += dot( snowQ, snowQ.yzx + 33.33 );
	snowUp += ( fract( ( snowQ.x + snowQ.y ) * snowQ.z ) - 0.5 ) * 0.14;
	#endif
	float snowOn = uSettled.w * ${most} * smoothstep( 0.42 - 0.12 * uSettled.w, 0.9 - 0.35 * uSettled.w, snowUp );
	#ifdef SNOW_OFF
	snowOn *= 1.0 - SNOW_OFF;
	#endif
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
  C.lights_pars_begin += '\n#ifndef NO_SNOW\nuniform vec4 uSettled;\n#endif\n#ifdef RAINED\nuniform vec4 uRained;\n#endif\n'
  C.lights_physical_fragment = wet + lay('1.0') + C.lights_physical_fragment
  // leaves and needles (the plants are Lambert): it lies on some of them and falls through the rest
  C.lights_lambert_fragment = lay('0.75') + C.lights_lambert_fragment
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) if (lib[k]?.uniforms) Object.assign(lib[k].uniforms!, { uSettled, uRained })
}

export function setSettled(colour: THREE.Color, amount: number): void {
  uSettled.value.set([colour.r, colour.g, colour.b, amount])
}

export function setRained(amount: number, darken: number, roughness: number): void {
  uRained.value.set([amount, darken, roughness, 0])
}
/** this material gets wet when it rains (a physical one) */
export function rained<M extends THREE.MeshStandardMaterial>(m: M): M {
  m.defines = { ...m.defines, RAINED: '' }
  return m
}

/** for an `onBeforeCompile`: this material stays clear */
export function noSnow(shader: { fragmentShader: string }): void {
  if (!shader.fragmentShader.includes('#define NO_SNOW')) shader.fragmentShader = '#define NO_SNOW\n' + shader.fragmentShader
}
