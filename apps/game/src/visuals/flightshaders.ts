// The three materials air traffic is drawn with (visuals/flights.ts): the aircraft, strokes (contrails, and an aircraft too
// far off to have a shape), and lamps. All of them are instanced, know the scene's own light, fade into its air, and
// stand before or behind the clouds.
import * as THREE from 'three'
import { installAerialFog } from './aerialfog'
import { SCENE_LIGHT_PARS, sceneLightUniforms } from './scenelight'

/** metres: anything farther is drawn in the same place on the screen, and stands at this depth, short of the far plane */
const DEEP = 95_000

export const flightUniforms = {
  tCloud: { value: null as THREE.Texture | null },
  tCloudFar: { value: null as THREE.Texture | null },
  /** x: 1 while the clouds' picture is this camera's; y: 1 while the veil pass hides what is solid (clouds.ts) */
  uCloudOn: { value: new THREE.Vector2(0, 0) },
  /** pixels of the scene */
  uScreen: { value: new THREE.Vector2(1, 1) },
  /** metres a pixel is wide, a metre off */
  uPixel: { value: 0.001 },
  uNight: { value: 0 },
}

const PLACE = /* glsl */ `
#define DEEP ${DEEP.toFixed(1)}
// the same point of the picture, nearer: past the far plane nothing is drawn at all
vec4 placed( vec3 mv, float off ) { return projectionMatrix * vec4( mv * min( 1.0, DEEP / max( off, 1.0 ) ), 1.0 ); }
`
/** how much of a thing `off` metres away the cloud in front leaves. As in clouds.ts VEIL */
const CLOUD = /* glsl */ `
uniform sampler2D tCloud;
uniform sampler2D tCloudFar;
uniform vec2 uCloudOn;
uniform vec2 uScreen;
float throughCloud( float off ) {
	if ( uCloudOn.x < 0.5 ) return 1.0;
	vec2 at = gl_FragCoord.xy / uScreen;
	float hides = textureLod( tCloud, at, 0.0 ).a;
	if ( hides < 1e-3 ) return 1.0;
	vec2 stands = textureLod( tCloudFar, at, 0.0 ).rg * 1000.0;
	return 1.0 - hides * ( 1.0 - exp( - max( off - stands.y, 0.0 ) / max( stands.x - stands.y, 5.0 ) ) );
}
`

const CRAFT_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
attribute vec2 aHow; attribute vec3 aPivot; attribute vec2 aWin;
attribute vec4 iAt; attribute vec3 iNose; attribute vec3 iBack; attribute vec4 iState; attribute vec3 iBody; attribute vec3 iTail; attribute vec3 iEngine;
varying vec3 vPaint; varying vec3 vSide; varying vec3 vWorld; varying vec2 vWin; varying vec3 vMore; varying float vShow;
${PLACE}
void main() {
	vec3 p = position, n = normal, q = p - aPivot;
	float how = aHow.x, does = aHow.y;
	if ( does > 2.5 ) {
		float a = iState.z, c = cos( a ), s = sin( a );
		if ( does < 3.5 ) { q.yz = mat2( c, s, -s, c ) * q.yz; n.yz = mat2( c, s, -s, c ) * n.yz; }
		else if ( does < 4.5 ) { q.xz = mat2( c, s, -s, c ) * q.xz; n.xz = mat2( c, s, -s, c ) * n.xz; }
		else { q.xy = mat2( c, s, -s, c ) * q.xy; n.xy = mat2( c, s, -s, c ) * n.xy; }
		p = aPivot + q;
	} else if ( does > 1.5 ) {
		// back and down; the plate lies in the wing while it is up
		float a = iState.y * 0.6, c = cos( a ), s = sin( a );
		q.xy = mat2( c, s, -s, c ) * q.xy; n.xy = mat2( c, s, -s, c ) * n.xy;
		q *= 1.0 + 0.25 * iState.y;
		p = aPivot + q;
	} else if ( does > 0.5 ) p = aPivot + q * iState.x;
	vec3 right = cross( iNose, iBack );
	mat3 lie = mat3( iNose, iBack, right );
	vec4 world = vec4( iAt.xyz + lie * p, 1.0 );
	vSide = lie * n;
	vWorld = world.xyz;
	vWin = aWin;
	vShow = iAt.w;
	vec3 grey = vec3( dot( iBody, vec3( 0.3, 0.6, 0.1 ) ) );
	// paint, and how it shines: mirror of the sky, sharpness of the sun in it
	vPaint = iBody; vMore = vec3( 0.045, 60.0, 0.0 );
	if ( how > 7.5 ) vPaint = mix( vec3( 0.42, 0.44, 0.46 ), grey, 0.35 );
	else if ( how > 5.5 ) { vPaint = vec3( 0.018 ); vMore.x = 0.02; }
	else if ( how > 4.5 ) { vPaint = vec3( 0.012, 0.015, 0.02 ); vMore = vec3( 0.12, 300.0, 1.0 ); }
	else if ( how > 3.5 ) { vPaint = vec3( 0.32, 0.33, 0.34 ); vMore = vec3( 0.25, 90.0, 0.0 ); }
	else if ( how > 2.5 ) vPaint = iEngine;
	else if ( how > 1.5 ) vPaint = mix( iBody, grey * 0.8, 0.45 );
	else if ( how > 0.5 ) vPaint = iTail;
	vec4 mvPosition = viewMatrix * world;
	gl_Position = placed( mvPosition.xyz, length( iAt.xyz - cameraPosition ) );
	#include <logdepthbuf_vertex>
	#include <fog_vertex>
}
`
const CRAFT_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
${SCENE_LIGHT_PARS}
${CLOUD}
uniform float uNight;
varying vec3 vPaint; varying vec3 vSide; varying vec3 vWorld; varying vec2 vWin; varying vec3 vMore; varying float vShow;
void main() {
	#include <logdepthbuf_fragment>
	vec3 n = normalize( vSide ), eye = cameraPosition - vWorld;
	float off = length( eye ), glow = 0.0;
	eye /= max( off, 0.001 );
	vec3 paint = vPaint; vec3 more = vMore;
	// seat windows, a row of them; from far off the row is one grey line
	if ( abs( vWin.y ) < 1.0 && vWin.x > 0.0 ) {
		float blur = fwidth( vWin.x ), one = smoothstep( 0.27, 0.2, abs( fract( vWin.x ) - 0.5 ) ), up = smoothstep( 0.55, 0.45, abs( vWin.y ) );
		float glass = up * mix( one, 0.46, smoothstep( 0.35, 0.9, blur ) );
		paint = mix( paint, vec3( 0.02, 0.025, 0.03 ), glass );
		more = mix( more, vec3( 0.1, 200.0, 0.0 ), glass );
		// some seats read
		glow = glass * ( 0.45 + 0.55 * step( 0.4, fract( sin( floor( vWin.x ) * 12.9 ) * 43758.5 ) ) );
	}
	float sun = cloudSun( vWorld );
	vec3 lit = paint * sceneDiffuse( n, sun ) * ( more.x > 0.2 ? 0.75 : 1.0 );
	vec3 back = reflect( - eye, n );
	float edge = more.x + ( 1.0 - more.x ) * pow( 1.0 - max( dot( n, eye ), 0.0 ), 5.0 ) * 0.6;
	lit += edge * mix( uSlGround, uSlSky, smoothstep( -0.25, 0.35, back.y ) );
	lit += uSlSun * sun * more.x * more.y * 0.12 * pow( max( dot( back, uSlSunDir ), 0.0 ), more.y );
	lit += vec3( 1.0, 0.78, 0.5 ) * glow * uNight * 0.5 + vec3( 0.25, 0.3, 0.32 ) * more.z * uNight * 0.12;
	gl_FragColor = vec4( lit, 1.0 );
	#include <fog_fragment>
	gl_FragColor.a = vShow * ( uCloudOn.y > 0.5 ? 1.0 : throughCloud( off ) );
	if ( gl_FragColor.a < 0.004 ) discard;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`

const STROKE_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
attribute vec4 iFrom; attribute vec4 iTo; attribute vec4 iPaint; attribute vec3 iSoft;
uniform float uPixel;
varying vec4 vPaint; varying vec3 vWorld; varying float vAcross; varying float vSoft; varying float vThin;
${PLACE}
void main() {
	vec3 mid = mix( iFrom.xyz, iTo.xyz, position.y ), away = mid - cameraPosition;
	float off = length( away ), real = mix( iFrom.w, iTo.w, position.y ), wide = max( real, off * uPixel * 1.3 );
	vec3 side = cross( iTo.xyz - iFrom.xyz, away );
	side /= max( length( side ), 1e-3 );
	vThin = real / wide;
	vAcross = position.x;
	vSoft = iSoft.x;
	vPaint = vec4( iPaint.rgb, mix( iSoft.y, iSoft.z, position.y ) * iPaint.a );
	vec3 at = mid + side * position.x * wide * 0.5;
	vWorld = at;
	vec4 mvPosition = viewMatrix * vec4( at, 1.0 );
	gl_Position = placed( mvPosition.xyz, off );
	#include <logdepthbuf_vertex>
	#include <fog_vertex>
}
`
const STROKE_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
${SCENE_LIGHT_PARS}
${CLOUD}
uniform float uNight;
varying vec4 vPaint; varying vec3 vWorld; varying float vAcross; varying float vSoft; varying float vThin;
void main() {
	#include <logdepthbuf_fragment>
	vec3 eye = cameraPosition - vWorld;
	float off = length( eye ), r = abs( vAcross );
	eye /= max( off, 0.001 );
	// (and at night there is hardly any light for it to show by)
	// ice in the air is lit from every side and throws the sun forward; an aircraft shows the side that is toward us
	vec3 lit = vSoft > 0.5 ? uSlSky * 0.55 + uSlSide * 0.3 + uSlSun * ( 0.42 + 0.8 * pow( max( dot( - eye, uSlSunDir ), 0.0 ), 8.0 ) ) : vPaint.rgb * sceneDiffuse( normalize( eye + vec3( 0.0, 0.25, 0.0 ) ), 1.0 );
	gl_FragColor = vec4( lit, 1.0 );
	#include <fog_fragment>
	gl_FragColor.a = vPaint.a * vThin * ( vSoft > 0.5 ? ( 1.0 - r * r ) * ( 1.0 - r * r ) * ( 1.0 - 0.9 * uNight ) : 1.0 ) * throughCloud( off );
	if ( gl_FragColor.a < 0.002 ) discard;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`

const LAMP_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 iAt; attribute vec3 iPaint;
uniform float uPixel; uniform vec4 uAerialMode; uniform float fogDensity;
varying vec3 vPaint; varying vec2 vUv2; varying float vOff;
${PLACE}
void main() {
	vec3 away = iAt.xyz - cameraPosition;
	float off = length( away );
	vOff = off;
	vUv2 = position.xy;
	// the same haze every surface has (aerialfog.ts), as what it leaves of a light
	float h = max( uAerialMode.y, 1.0 ), a = max( iAt.y - uAerialMode.z, 0.0 ), b = max( cameraPosition.y - uAerialMode.z, 0.0 ), dy = b - a;
	float mean = uAerialMode.x > 0.5 ? ( abs( dy ) > 1.0 ? ( exp( - a / h ) - exp( - b / h ) ) * h / dy : exp( - a / h ) ) : 0.3;
	vPaint = iPaint * exp( - fogDensity * off * mean );
	vec3 mv = ( viewMatrix * vec4( iAt.xyz, 1.0 ) ).xyz;
	// a hand nearer than the skin it sits on
	mv *= 1.0 - min( 0.5, 0.6 / max( off, 1.0 ) );
	mv.xy += position.xy * iAt.w * off * uPixel * 0.5;
	gl_Position = placed( mv, off );
	#include <logdepthbuf_vertex>
}
`
const LAMP_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${CLOUD}
varying vec3 vPaint; varying vec2 vUv2; varying float vOff;
void main() {
	#include <logdepthbuf_fragment>
	float r = dot( vUv2, vUv2 );
	if ( r > 1.0 ) discard;
	gl_FragColor = vec4( vPaint * ( 1.0 - r ) * ( 1.0 - r ) * throughCloud( vOff ), 0.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`

export function flightMaterials(): { craft: THREE.ShaderMaterial; stroke: THREE.ShaderMaterial; lamp: THREE.ShaderMaterial } {
  installAerialFog()
  // the haze is every material's, by reference: typed arrays (aerialfog.ts)
  const lib = (THREE.ShaderLib.basic as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms
  const air = Object.fromEntries(Object.entries(lib).filter(([k]) => k.startsWith('uAerial')))
  const fog = () => ({ fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 2000 }, fogDensity: { value: 0.00025 }, ...air })
  // the frame's own alpha belongs to the mirrors (gloss.ts), 1 for what is none: an aircraft hides the mirror behind it, a lamp leaves it
  const over = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor } as const
  return {
    craft: new THREE.ShaderMaterial({ name: 'aircraft', uniforms: { ...sceneLightUniforms, ...flightUniforms, ...fog() }, vertexShader: CRAFT_VERT, fragmentShader: CRAFT_FRAG, fog: true, ...over }),
    stroke: new THREE.ShaderMaterial({ name: 'flight-strokes', uniforms: { ...sceneLightUniforms, ...flightUniforms, ...fog() }, vertexShader: STROKE_VERT, fragmentShader: STROKE_FRAG, fog: true, depthWrite: false, side: THREE.DoubleSide, ...over }),
    lamp: new THREE.ShaderMaterial({ name: 'flight-lamps', uniforms: { ...flightUniforms, ...fog() }, vertexShader: LAMP_VERT, fragmentShader: LAMP_FRAG, fog: true, depthWrite: false, ...over, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }),
  }
}
