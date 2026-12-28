// WEAR AND DIRT ON EVERYTHING THAT STANDS OUT OF DOORS (the numbers, and why: world/upkeep.ts).
//
// It is laid on as the snow is (visuals/settled.ts): a few lines in three's own chunks, before the wet and the snow
// and before any light, for each material that says what it is with `upkeep(material, kind)`. No pass, no draw call,
// no texture unit in a fragment shader: the map of how well each place is kept is the spare channel of the map of
// what grows (flora/undergrowth.ts FloorMap), read once a VERTEX and carried over as one number, `vUpkeep`.
//
// With the variant at 0 every branch here is skipped on a uniform, and the picture is what it was.
//
//   kind OWN     reads `vUpkeep` in its own shader (walls, pavement, walks); nothing is laid on
//   kind THING   signs, poles, rails, bins, awnings: a film of dirt, streaks, bleaching, rust
//   kind STONE   concrete and poles of wood: the same without the rust
//   kind CAR     dust, road film from the sills up; `aRise` says how far up the car a vertex is
import * as THREE from 'three'
import { amountsAt, EFFECTS, type UpkeepAmounts, type UpkeepEffect } from '../world/upkeep'

/** texels a side of the map of the ground round the eye (FloorMap) */
export const PLACE_MAP_N = 256
/** r crowns, g grass, b its height, a how well the place is kept. One for the page: programs hold on to it */
export const placeMap = new THREE.DataTexture(new Uint8Array(PLACE_MAP_N * PLACE_MAP_N * 4), PLACE_MAP_N, PLACE_MAP_N)
placeMap.minFilter = placeMap.magFilter = THREE.LinearFilter
placeMap.clone = () => placeMap as never // one texture for every program (see ssgi.ts)
placeMap.needsUpdate = true
/** world x, z of its corner; 1 / side in metres; 1 once there is anything in it and any effect to read it for */
const placeBox = new Float32Array([0, 0, 1, 0])
let placed = 0, asked = 0
export const setPlaceBox = (x: number, z: number, perM: number, on: number) => { placed = on; placeBox.set([x, z, perM, on * asked]) }

// typed arrays: three clones a material's uniforms, and these by reference (visuals/aerialfog.ts)
const A = new Float32Array(4), B = new Float32Array(4), C = new Float32Array(4), D = new Float32Array(4)
export const upkeepUniforms = { uUpA: { value: A }, uUpB: { value: B }, uUpC: { value: C }, uUpD: { value: D } }
const SLOT: Record<UpkeepEffect, [Float32Array, number]> = {
  lawn: [A, 0], mowing: [A, 1], weeds: [A, 2], joints: [A, 3], grit: [B, 0], litter: [B, 1], stains: [B, 2], walls: [B, 3],
  paint: [C, 0], roofs: [C, 1], rust: [C, 2], things: [C, 3], glass: [D, 0], cars: [D, 1], spread: [D, 3],
}
/** what is on the screen: every shader reads these */
export let upkeepNow: UpkeepAmounts = amountsAt(0)
/** goes up when what is planted has to be planted again */
export let upkeepVersion = 0
/** how much is in flower: dandelions in spring, a few in autumn; clover in early summer */
export function setBloom(dandelion: number, clover: number): void { D[2] = Math.round(dandelion * 100) + Math.min(0.99, clover) }
export function setUpkeepAmounts(a: UpkeepAmounts): boolean {
  let moved = false
  for (const [k, [to, i]] of Object.entries(SLOT) as [UpkeepEffect, [Float32Array, number]][]) if (Math.abs(to[i] - a[k]) > 1e-6) { to[i] = a[k]; moved = true }
  if (moved) { upkeepNow = { ...a }; upkeepVersion++; asked = EFFECTS.some((k) => k !== 'spread' && a[k] > 0) ? 1 : 0; placeBox[3] = placed * asked }
  return moved
}
/** day of the year to what flowers on it, for Maryland; `shift` moves the spring */
export function bloomOn(day: number, shift = 0): [dandelion: number, clover: number] {
  const hump = (d: number, at: number, wide: number) => Math.exp(-(((d - at) / wide) ** 2)), d = day - shift
  return [Math.min(1, hump(d, 116, 20) + 0.22 * hump(d, 165, 40) + 0.3 * hump(day, 280, 22)), Math.min(1, hump(d, 160, 26) + 0.35 * hump(d, 225, 40))]
}

export const UPKEEP_PARS = /* glsl */ `
#ifndef UPKEEP_PARS
#define UPKEEP_PARS
uniform vec4 uUpA; // lawn, mowing, weeds, joints
uniform vec4 uUpB; // grit, litter, stains, walls
uniform vec4 uUpC; // paint, roofs, rust, things
uniform vec4 uUpD; // glass, cars, what flowers, spread
#ifdef UPKEEP
varying float vUpkeep;
#endif
// what an effect comes to where the place is kept as u says (world/upkeep.ts localAmount)
float upAmt(float amount, float u) { return amount <= 0.0 ? 0.0 : clamp(amount + (u - 0.5) * uUpD.w * min(1.0, amount * 3.0), 0.0, 1.0); }
float upHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float upHash3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
// in space, so that it needs no flat to lie on
float upNoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(upHash3(i), upHash3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(upHash3(i + vec3(0.0, 1.0, 0.0)), upHash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(upHash3(i + vec3(0.0, 0.0, 1.0)), upHash3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(upHash3(i + vec3(0.0, 1.0, 1.0)), upHash3(i + 1.0), f.x), f.y), f.z);
}
float upNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(upHash(i), upHash(i + vec2(1.0, 0.0)), f.x), mix(upHash(i + vec2(0.0, 1.0)), upHash(i + 1.0), f.x), f.y);
}
#endif
`

/** for a shader that asks where it is itself (the grass): `...placeUniforms`, then `upPlace(world.xz)` */
export const placeUniforms = { uUpMap: { value: placeMap as THREE.Texture }, uUpBox: { value: placeBox } }
export const PLACE_PARS = /* glsl */ `
uniform sampler2D uUpMap;
uniform vec4 uUpBox;
float upPlace(vec2 xz) {
  vec2 q = (xz - uUpBox.xy) * uUpBox.z, e = min(q, 1.0 - q);
  return mix(0.5, texture2D(uUpMap, q).a, uUpBox.w < 0.5 ? 0.0 : smoothstep(0.0, 0.08, min(e.x, e.y)));
}
`

const VERT_PARS = /* glsl */ `
#if defined( USE_FOG ) && defined( UPKEEP )
	varying float vUpkeep;
	#if UPKEEP == 2
	attribute float aRise;
	varying float vRise;
	uniform float uUpOwn;
	#else
	uniform sampler2D uUpMap;
	uniform vec4 uUpBox;
	#endif
#endif
`
const VERT = /* glsl */ `
#if defined( USE_FOG ) && defined( UPKEEP )
	#if UPKEEP == 2
	// a car is as dirty as whoever drives it, wherever it goes
	vUpkeep = uUpOwn;
	#ifdef USE_INSTANCING
	vUpkeep = fract( sin( dot( floor( instanceMatrix[ 3 ].xz * 2.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	#endif
	vRise = aRise;
	#else
	vec2 upUv = ( vFogWorld.xz - uUpBox.xy ) * uUpBox.z, upE = min( upUv, 1.0 - upUv );
	// most vertices are past the map's edge, and in a tidy place none need it
	float upIn = uUpBox.w < 0.5 ? 0.0 : min( upE.x, upE.y );
	vUpkeep = 0.5;
	if ( upIn > 0.0 ) vUpkeep = mix( 0.5, texture2D( uUpMap, upUv ).a, smoothstep( 0.0, 0.08, upIn ) );
	#endif
#endif
`
const FRAG_PARS = /* glsl */ `
#if defined( USE_FOG ) && defined( UPKEEP )
${UPKEEP_PARS}
// how much of what is under it a film of dirt hides: the car's mirror image goes by it (visuals/shading.ts)
float upFilm = 0.0;
#if UPKEEP == 2
varying float vRise;
void upCar( inout vec3 c, inout float rough, inout float metal, vec3 w, vec3 n, float u ) {
	float a = upAmt( uUpD.y, u );
	if ( a <= 0.0 ) return;
	// no mesh says how far up it is: take the middle of the door
	float h = vRise > 0.5 ? vRise - 1.0 : 0.45;
	// thrown up from the road: thick along the sills and behind the wheels, thin at the waist
	float low = 1.0 - smoothstep( 0.05, 0.62, h );
	float top = smoothstep( 0.55, 0.95, n.y );
	float dust = a * ( 0.07 + 0.62 * low * low + 0.17 * top );
	// a windscreen is wiped, and a lamp
	dust *= rough < 0.11 ? 0.42 : 1.0;
	vec3 dirt = mix( vec3( 0.165, 0.145, 0.118 ), vec3( 0.10, 0.085, 0.068 ), low );
	// it shows as what it is on dark paint and dulls the pale
	c = mix( c, dirt, clamp( dust, 0.0, 0.85 ) );
	upFilm = clamp( dust * 1.25, 0.0, 1.0 );
	rough = mix( rough, 0.85, upFilm * 0.85 );
	metal *= 1.0 - upFilm;
}
#endif
#if UPKEEP == 1 || UPKEEP == 3
void upThing( inout vec3 c, inout float rough, inout float metal, vec3 w, vec3 n, vec3 cut, float u ) {
	#if UPKEEP == 3
	float a = upAmt( uUpB.z, u ), r = 0.0;
	#else
	// what is no metal at all is an aluminium face, a board or a plastic lid: it gets dirty and it does not rust
	float a = upAmt( uUpC.w, u ), r = upAmt( uUpC.z, u ) * mix( 0.12, 1.0, step( 0.05, metal ) );
	#endif
	if ( a + r <= 0.0 ) return;
	vec3 fw = fwidth( w );
	float px = max( fw.x, max( fw.y, fw.z ) ), seen = 1.0 - smoothstep( 0.04, 0.22, px );
	// the face as it is cut: a box whose corners share their normals has a round one, and the streaks ran in circles
	n = dot( cut, cut ) > 1e-14 ? normalize( cut ) * ( dot( cut, n ) < 0.0 ? - 1.0 : 1.0 ) : n;
	// NOT along the face: that was the place times the normal, and kilometres from the map's middle a normal that is
	// off by a hair moves the place by metres, another one at each pixel. A stop sign's back was all grains (2026-12-28)
	float run = mix( 0.45, upNoise3( w * vec3( 11.0, 1.1, 11.0 ) ), seen ), cloud = upNoise3( w * 1.7 + 11.0 );
	float up = smoothstep( 0.3, 0.9, n.y ), under = smoothstep( 0.2, 0.9, - n.y );
	float dirt = a * ( 0.12 + 0.34 * smoothstep( 0.45, 0.9, run ) * ( 1.0 - up ) + 0.2 * cloud + 0.3 * up + 0.2 * under );
	// years of sun take the colour out before the dirt takes the light
	float lum = dot( c, vec3( 0.3, 0.55, 0.15 ) );
	c = mix( c, vec3( lum ) * 1.08 + 0.012, 0.3 * a );
	c = mix( c, mix( vec3( 0.075, 0.066, 0.052 ), vec3( 0.062, 0.07, 0.045 ), up * cloud ), clamp( dirt, 0.0, 0.8 ) );
	rough = mix( rough, 0.92, clamp( dirt * 1.3, 0.0, 1.0 ) );
	metal *= 1.0 - clamp( dirt, 0.0, 1.0 );
	if ( r > 0.0 ) {
		// rust starts at spots and edges and runs down from them. Only what is metal, or was painted over it, has it:
		// a pale post more than a dark plastic lid
		float spot = upNoise3( w * 6.3 + 3.0 ) * 0.58 + upNoise3( w * 19.0 ) * 0.42 * seen + 0.21 * ( 1.0 - seen );
		float drip = upNoise3( w * vec3( 23.0, 0.8, 23.0 ) + 5.0 ) * seen;
		float where_ = upNoise( w.xz * 0.37 + 40.0 ) * 0.22;
		float on = smoothstep( 1.02 - 0.42 * r, 1.12 - 0.42 * r, spot + where_ + 0.12 * cloud + 0.06 * drip );
		float stain = smoothstep( 0.9 - 0.42 * r, 1.12 - 0.42 * r, spot * 0.7 + where_ + 0.3 * drip ) * ( 1.0 - up );
		float bare = 0.45 + 0.55 * smoothstep( 0.05, 0.3, metal + lum );
		c = mix( c, c * vec3( 0.62, 0.36, 0.2 ), stain * 0.55 * bare );
		c = mix( c, mix( vec3( 0.065, 0.026, 0.013 ), vec3( 0.17, 0.066, 0.022 ), upNoise3( w * 31.0 ) ), on * 0.9 * bare );
		rough = mix( rough, 0.95, on );
		metal *= 1.0 - on;
	}
}
#endif
#endif
`
const LAY = /* glsl */ `
#if defined( USE_FOG ) && defined( UPKEEP )
	#if UPKEEP == 1 || UPKEEP == 3
	if ( uUpC.w + uUpC.z + uUpB.z > 0.0 ) upThing( diffuseColor.rgb, roughnessFactor, metalnessFactor, vFogWorld, normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz ), ( vec4( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ), 0.0 ) * viewMatrix ).xyz, vUpkeep );
	#elif UPKEEP == 2
	if ( uUpD.y > 0.0 ) upCar( diffuseColor.rgb, roughnessFactor, metalnessFactor, vFogWorld, normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz ), vUpkeep );
	#endif
#endif
`

let installed = false
/** Once, before any program is built, and after the snow and the wet: it is what they fall on. */
export function installUpkeepChunks(): void {
  if (installed) return
  installed = true
  const c = THREE.ShaderChunk as unknown as Record<string, string>
  c.fog_pars_vertex += VERT_PARS
  c.fog_vertex += VERT
  c.fog_pars_fragment += FRAG_PARS
  c.lights_physical_fragment = LAY + c.lights_physical_fragment
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) if (lib[k]?.uniforms) Object.assign(lib[k].uniforms!, upkeepUniforms, placeUniforms, { uUpOwn: { value: 0.5 } })
}

export const UPKEEP_KIND = { own: 0, thing: 1, car: 2, stone: 3 } as const
/** this material shows how well its place is kept */
export function upkeep<M extends THREE.Material>(m: M, kind: keyof typeof UPKEEP_KIND): M {
  m.defines = { ...m.defines, UPKEEP: UPKEEP_KIND[kind] }
  return m
}

/** how far up the car each vertex is, 1 at the road to 2 at the roof (0: nobody said), for the road film */
export function markRise(root: THREE.Object3D): void {
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root), high = box.max.y - box.min.y
  if (!(high > 0)) return
  root.traverse((o) => {
    const g = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry : null, p = g?.getAttribute('position')
    if (!g || !p || g.getAttribute('aRise')) return
    const e = o.matrixWorld.elements, out = new Float32Array(p.count)
    for (let i = 0; i < p.count; i++) out[i] = 1 + Math.min(1, Math.max(0, (e[1] * p.getX(i) + e[5] * p.getY(i) + e[9] * p.getZ(i) + e[13] - box.min.y) / high))
    g.setAttribute('aRise', new THREE.BufferAttribute(out, 1))
  })
}
