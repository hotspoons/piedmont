// What the light is, for the shaders that do their own lighting.
//
// Grass, cards, lane paint and signs are raw ShaderMaterials: three's lights do not reach them, so
// each used to carry its own idea of a sun ("0.35 + 0.75 * ndl") and drifted from the road beside
// it whenever the real light moved. These are the numbers the lit materials are using, in the same
// units: multiply albedo by `sceneDiffuse(...)` and the result sits beside a standard material.
//
//   uniforms: { ...sceneLightUniforms, ...yourOwn }     (shared by reference; never merge() them)
//   fragment: ${SCENE_LIGHT_PARS}
//     vec3 lit = albedo * sceneDiffuse(worldNormal, sunVisibility(worldPos, worldNormal));
//     lit += albedo * gridDiffuse(worldPos, worldNormal);                // every lamp that reaches it
//     lit += albedo * sceneThrough(viewDirToEye, worldNormal, vis);      // light through a leaf
import * as THREE from 'three'
import { CSM_PARS, cloudShadeUniforms, csmUniforms } from './csm'
import { LIGHT_GRID_PARS, lightGridUniforms } from './lightgrid'

export const sceneLightUniforms = {
  ...csmUniforms,
  ...cloudShadeUniforms,
  ...lightGridUniforms,
  uSlShadowMap: { value: null as THREE.Texture | null },
  /** 1 once the sun has a shadow map to read */
  uSlShadowOn: { value: 0 },
  uSlSunDir: { value: new THREE.Vector3(0, 1, 0) },
  /** radiance a white diffuse surface facing the sun would show (irradiance / pi) */
  uSlSun: { value: new THREE.Color(1, 1, 1) },
  /** the same from the sky alone, on a surface facing up, sideways and down */
  uSlSky: { value: new THREE.Color(0.2, 0.22, 0.26) },
  uSlSide: { value: new THREE.Color(0.15, 0.16, 0.18) },
  uSlGround: { value: new THREE.Color(0.1, 0.1, 0.08) },
}

export const SCENE_LIGHT_PARS = /* glsl */ `
#ifndef SCENE_LIGHT_PARS
#define SCENE_LIGHT_PARS
uniform sampler2DShadow uSlShadowMap;
uniform float uSlShadowOn;
uniform vec3 uSlSunDir;
uniform vec3 uSlSun;
uniform vec3 uSlSky;
uniform vec3 uSlSide;
uniform vec3 uSlGround;
${CSM_PARS}
${LIGHT_GRID_PARS}
// 0 in the sun's shadow, 1 in the sun
float sunVisibility( vec3 worldPos, vec3 worldNormal ) {
	return uSlShadowOn > 0.5 ? csmSun( uSlShadowMap, worldPos, worldNormal, uSlSunDir ) : cloudSun( worldPos );
}
vec3 sceneAmbient( vec3 n ) {
	return n.y > 0.0 ? mix( uSlSide, uSlSky, n.y ) : mix( uSlSide, uSlGround, - n.y );
}
vec3 sceneDiffuse( vec3 n, float visibility ) {
	return sceneAmbient( n ) + uSlSun * ( max( dot( n, uSlSunDir ), 0.0 ) * visibility );
}
// what comes through a thin leaf or blade when it stands between the eye and the sun
vec3 sceneThrough( vec3 toEye, vec3 n, float visibility ) {
	float behind = max( - dot( n, uSlSunDir ), 0.0 );
	float glow = pow( max( dot( toEye, - uSlSunDir ), 0.0 ), 5.0 );
	return uSlSun * visibility * ( 0.45 * behind + 0.6 * glow );
}
#endif
`

export function setSceneLight(l: { sunDir: THREE.Vector3; sun: THREE.Color; sky: THREE.Color; side: THREE.Color; ground: THREE.Color }): void {
  const u = sceneLightUniforms
  u.uSlSunDir.value.copy(l.sunDir)
  u.uSlSun.value.copy(l.sun)
  u.uSlSky.value.copy(l.sky)
  u.uSlSide.value.copy(l.side)
  u.uSlGround.value.copy(l.ground)
}
export function setSceneShadow(sun: THREE.DirectionalLight): void {
  const tex = sun.castShadow ? (sun.shadow.map?.depthTexture ?? null) : null
  sceneLightUniforms.uSlShadowMap.value = tex
  sceneLightUniforms.uSlShadowOn.value = tex ? 1 : 0
}
