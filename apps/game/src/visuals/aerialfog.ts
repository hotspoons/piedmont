// Aerial perspective: the far field fades into the SKY in that direction, not into one colour.
//
// three's fog mixes every fragment toward a single `fogColor`. The real thing is the air between
// you and the hill: looking toward the sun the haze is bright and warm, looking away it is the
// blue of the sky just above the horizon, and climbing out of it (a helicopter, a ridge) thins
// it. slop-newyork does this with a PMREM lookup of its sky (lighting.js, `createAerialFogNode`);
// here the sky is a gradient the dome already draws (visuals/sky.ts), so the fog evaluates the
// same gradient — zenith, horizon, the horizon wash, the sun's halo — for the view direction, and
// the density falls off with height above the ground (an exponential layer, scale FOG_HEIGHT_M).
//
// HOW IT REACHES EVERY MATERIAL. There is no per-material hook here: the four fog chunks are
// replaced in `THREE.ShaderChunk` once, before any program is built, and the uniforms the new
// chunks need are added to every entry of `THREE.ShaderLib`. three deep-clones a material's
// uniform VALUES per program — a Color, a Vector, a plain array — but a typed array is copied by
// reference, so every program reads the same Float32Arrays and one write here moves them all. A
// `ShaderMaterial` that includes the fog chunks has no such uniforms (they read as zero), and the
// chunk then falls back to three's own fog, so nothing custom changes.

import * as THREE from 'three'

/** the shared values: typed arrays on purpose (see the header) */
const u = {
  /** x = on, y = scale height of the haze (m), z = the ground level the height is measured from (m), w = how much the air near by lights up toward a low sun */
  uAerialMode: { value: new Float32Array([0, 900, 0, 0]) },
  uAerialZenith: { value: new Float32Array([0.36, 0.56, 0.84]) },
  uAerialHorizon: { value: new Float32Array([0.85, 0.89, 0.93]) },
  uAerialAtten: { value: new Float32Array([0.77, 0.85, 0.95]) },
  /** x = haze, y = wash slope, z = wash amount, w = unused */
  uAerialParams: { value: new Float32Array([0.5, 1.5, 0, 0]) },
  /** xyz = sun direction, w = halo strength */
  uAerialSun: { value: new Float32Array([0, 1, 0, 0.25]) },
  uAerialSunColour: { value: new Float32Array([1, 0.94, 0.85]) },
}

const PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorld;
#endif
`
// the world position from the view position: the inverse of the view's rotation is its
// transpose, so this needs nothing the vertex shader does not already have (sprites and points
// have no \`transformed\`; every fog user has \`mvPosition\`)
const VERTEX = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vFogWorld = cameraPosition + transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
#endif
`
const PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogWorld;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	uniform vec4 uAerialMode;
	uniform vec3 uAerialZenith;
	uniform vec3 uAerialHorizon;
	uniform vec3 uAerialAtten;
	uniform vec4 uAerialParams;
	uniform vec4 uAerialSun;
	uniform vec3 uAerialSunColour;
#endif
`
const FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	float fogFactor;
	vec3 fogCol = fogColor;
	float fogLit = 0.0;
	if ( uAerialMode.x > 0.5 ) {
		vec3 toF = vFogWorld - cameraPosition;
		float fogDist = length( toF );
		vec3 fogDir = toF / max( fogDist, 0.001 );
		// the sky the dome draws in this direction (visuals/atmosphere.ts): the horizon on the
		// sun's side and on the other are different colours, and it thins toward the zenith's
		float fogUp = max( fogDir.y, 0.0 );
		vec2 fogAz = normalize( fogDir.xz + vec2( 1e-6, 0.0 ) );
		vec2 fogSunAz = normalize( uAerialSun.xz + vec2( 1e-6, 0.0 ) );
		float fogSide = pow( clamp( dot( fogAz, fogSunAz ) * 0.5 + 0.5, 0.0, 1.0 ), 2.5 );
		vec3 fogSky = mix( uAerialHorizon, uAerialAtten, fogSide );
		fogSky = mix( fogSky, uAerialZenith, sqrt( fogUp ) );
		float fogCos = dot( fogDir, uAerialSun.xyz );
		fogSky += uAerialSunColour * pow( max( 0.0, fogCos ), 24.0 ) * uAerialSun.w;
		fogCol = fogSky;
		#ifdef FOG_EXP2
			// the mean density of an exponential haze layer along the ray, from the fragment to the eye
			float fogH = max( uAerialMode.y, 1.0 );
			float fogYa = max( vFogWorld.y - uAerialMode.z, 0.0 );
			float fogYb = max( cameraPosition.y - uAerialMode.z, 0.0 );
			float fogDy = fogYb - fogYa;
			float fogEa = exp( - fogYa / fogH );
			float fogEb = exp( - fogYb / fogH );
			float fogMean = abs( fogDy ) > 1.0 ? ( fogEa - fogEb ) * fogH / fogDy : fogEa;
			float fogTau = fogDensity * fogDist * fogMean;
			// Beer's law. The square three uses holds the near field clear and then shuts, which is a
			// wall of fog; air takes the same share of every metre
			fogFactor = 1.0 - exp( - fogTau );
			// THE AIR DOWN THE STREET. Dust and damp hang low and throw the sun forward (Henyey-Greenstein,
			// g = 0.7, 1 toward the sun), so looking into a low one the end of the block swims in light. It
			// is gone where the haze has closed: there the sky's own glow above has it already
			if ( uAerialMode.w > 0.0 ) {
				float fogHg = pow( 0.09 / ( 1.49 - 1.4 * fogCos ), 1.5 );
				fogLit = uAerialMode.w * fogHg * ( 1.0 - exp( - 14.0 * fogTau ) ) * ( 1.0 - fogFactor ) * ( 1.0 - fogFactor );
			}
		#else
			fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		#endif
	} else {
		#ifdef FOG_EXP2
			fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		#else
			fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		#endif
	}
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogCol, fogFactor );
	if ( uAerialMode.x > 0.5 ) gl_FragColor.rgb += uAerialSunColour * fogLit * ( 1.0 - 0.5 * fogFactor );
#endif
`

let installed = false

/** Replace three's fog once, before any program is built. Safe to call again. */
export function installAerialFog() {
  if (installed) return
  installed = true
  THREE.ShaderChunk.fog_pars_vertex = PARS_VERTEX
  THREE.ShaderChunk.fog_vertex = VERTEX
  THREE.ShaderChunk.fog_pars_fragment = PARS_FRAGMENT
  THREE.ShaderChunk.fog_fragment = FRAGMENT
  // every built-in material's uniform set gets the shared values (cloned per program by
  // reference, being typed arrays)
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) {
    const entry = lib[k]
    if (entry?.uniforms) Object.assign(entry.uniforms, u)
  }
}

export interface AerialLook {
  zenith: THREE.Color
  horizon: THREE.Color
  haze: number
  atten?: THREE.Color
  attenSlope?: number
  attenAmt?: number
  sunDir: THREE.Vector3
  sunColour: THREE.Color
  /** the lit air toward a low sun, 0…1 */
  air?: number
}

/** The sky the dome is drawing, so the far field fades into the same one (main.ts applySky). */
export function setAerialSky(look: AerialLook, sunGlow = 0.25) {
  u.uAerialZenith.value.set([look.zenith.r, look.zenith.g, look.zenith.b])
  u.uAerialHorizon.value.set([look.horizon.r, look.horizon.g, look.horizon.b])
  const a = look.atten ?? look.horizon
  u.uAerialAtten.value.set([a.r, a.g, a.b])
  u.uAerialParams.value.set([look.haze, look.attenSlope ?? 1.5, look.attenAmt ?? 0, 0])
  const d = look.sunDir
  u.uAerialSun.value.set([d.x, d.y, d.z, sunGlow])
  u.uAerialMode.value[3] = look.air ?? 0
  u.uAerialSunColour.value.set([look.sunColour.r, look.sunColour.g, look.sunColour.b])
}

/** The knobs, each frame: on or off, the haze's scale height, and the ground level under the eye. */
export function setAerialFog(on: boolean, heightM: number, groundY: number) {
  const m = u.uAerialMode.value
  m[0] = on ? 1 : 0
  m[1] = Math.max(1, heightM)
  m[2] = Number.isFinite(groundY) ? groundY : 0
}
