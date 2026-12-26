// Clouds with height: the layers of the weather's state (src/weather/state.ts), marched.
//
//   trace      a quarter of the frame's size each way. A ray through the layers, lit by the sun through
//              the cloud above it and by the sky; colour already dimmed by the air in front, how much it
//              hides, and how far off it stands
//   resolve    half size, built up over frames: each one brings a quarter of the texels, the rest come
//              from the last picture, moved to where the cloud has gone since
//   sky        the picture laid over the dome, INSIDE the scene, at the far plane and after what is
//              solid. So a branch or a roof cuts it with the frame's own edge (multisampled, full size),
//              and rain, glass and leaves are drawn over it. No low-resolution depth comes into it
//   veil       a pass after the scene, only while the eye is up among them: cloud between the eye and
//              the ground (CloudVeilPass)
//
// WHY THE TRACE NEVER LOOKS AT THE SCENE'S DEPTH. The ground is under every base, so no ray needs to be
// told where to stop, and nothing in the history is uncovered when a car drives past. The veil works
// out how much of the cloud is nearer than a wall from the two distances the trace keeps.
//
// The hook is `scene.onBeforeRender`: it runs before three has started on a frame, whoever asked for it.
// A mirror's, a probe's and the environment's camera get a small panorama instead, on the dome (sky.ts).
//
// What the clouds do to the light on the ground is a second small picture, the shade, which the sun's own
// shadow lookup reads (csm.ts): so whatever knows the shadow of a tree knows the shadow of a cloud.
import * as THREE from 'three'
import { FAR_PLANE_GLSL } from '@apex/engine/render/depth'
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js'
import { sceneSize } from './scenesize'
import { drift, type Air, type CloudKind } from '../weather/state'
import { LOW_SUN, SHADE_HALF, cloudShade, cloudShadeUniforms } from './csm'
import { DETAIL_M, DETAIL_N, FIELD_M, FIELD_N, SHAPE_M, SHAPE_N } from '../weather/noise'

export interface CloudSettings {
  /** looks along a ray; a ray through empty air ends sooner */
  steps: number
  /** looks toward the sun from each */
  lightSteps: number
  /** the built-up picture's size against the frame's, 0.25 to 0.5; the trace is half that */
  scale: number
}

export interface CloudLight {
  /** toward the sun, or the moon once it is down */
  dir: THREE.Vector3
  /** what a white surface facing it shows, and what the sky alone shows on one facing up */
  sun: THREE.Color
  sky: THREE.Color
  ground: THREE.Color
}

/** the dome's own uniforms (sky.ts), by reference: far cloud fades into the same sky */
export interface SkyUniforms {
  uTable: THREE.IUniform
  uTableMix: THREE.IUniform
  uZenith: THREE.IUniform
  uHorizon: THREE.IUniform
  uSunDir: THREE.IUniform
  uAround: THREE.IUniform
  uAroundOn: THREE.IUniform
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`

/** where cloud is and how thick: shared by the trace, the panorama and the shade */
const SHAPES = /* glsl */ `
#include <common>
precision highp sampler3D;
uniform sampler3D tShape;
uniform sampler3D tDetail;
uniform sampler2D tField;
uniform vec4 uHeap;        // base, top (m above uGround), cover, extinction (1/m)
uniform vec4 uSheet;
uniform float uGround;
uniform vec2 uWind;        // metres the air has moved
uniform float uRise;       // metres the lumps have climbed through the cloud
#define EARTH2 1.27e7
#define REACH 65000.0

// p.xz in the world, p.y metres above the ground. What stands here before the edges are cut, each 0 at
// the rim and 1 in the core, over hundreds of metres: x the heap, y the sheet, z how far up the heap
vec3 body( vec3 p ) {
	vec2 a = p.xz - uWind;
	vec2 f = textureLod( tField, a / ${FIELD_M.toFixed(1)}, 0.0 ).rg;
	vec3 b = vec3( 0.0 );
	if ( uHeap.z > 0.0 && p.y > uHeap.x && p.y < uHeap.y ) {
		float k = ( f.x - 1.0 + uHeap.z ) / uHeap.z;
		if ( k > 0.0 ) {
			// the middle of a big one stands tallest, and it is several towers, each at its own height:
			// the same map again, five times smaller
			float tower = textureLod( tField, a * 5.0 / ${FIELD_M.toFixed(1)} + 0.37, 0.0 ).r;
			float tall = ( uHeap.y - uHeap.x ) * mix( 0.14, 1.0, k ) * mix( 0.62, 1.0, tower );
			float up = p.y - uHeap.x, z = up / tall;
			// near flat underneath, round on top
			b.x = smoothstep( 0.0, 1.0, k ) * clamp( 1.0 - z * z, 0.0, 1.0 ) * smoothstep( -10.0, 140.0, up );
			b.z = clamp( z, 0.0, 1.0 );
		}
	}
	if ( uSheet.z > 0.0 && p.y > uSheet.x && p.y < uSheet.y ) {
		// eight oktas leave no hole, even where the map is lowest
		float k = ( f.y - 1.0 + uSheet.z ) / mix( 0.45, 0.25, uSheet.z ) + 0.6 * smoothstep( 0.9, 1.0, uSheet.z );
		// its floor and its roof wander by a sixth of its depth
		float z = ( p.y - uSheet.x ) / ( uSheet.y - uSheet.x ) + ( f.x - 0.5 ) * 0.3;
		b.y = clamp( k, 0.0, 1.0 ) * smoothstep( 0.0, 0.45, z ) * smoothstep( 1.0, 0.65, z );
	}
	return b;
}

// Light lost a metre. The noise does not cut a shape out of the body, it is taken FROM it, and what is
// left is squared: a rim comes in over a hundred metres or two, from nothing, and the sky shows through it.
// look 0 for the light's own steps, 1 with the small lumps, 2 with the smallest
float density( vec3 p, vec3 b, int look ) {
	vec3 q = vec3( p.x - uWind.x, p.y - uRise, p.z - uWind.y );
	// high up it boils in lumps; low down and at the rim it is drawn out into rags
	float lumpy = smoothstep( 0.05, 0.4, b.z );
	if ( look > 0 ) q += ( textureLod( tDetail, q / ${(DETAIL_M * 4).toFixed(1)}, 0.0 ).gba * 2.0 - 1.0 ) * mix( 130.0, 60.0, lumpy );
	float n = 1.0 - textureLod( tShape, q / ${SHAPE_M.toFixed(1)}, 0.0 ).r;
	float m = 0.5;
	if ( look > 0 ) {
		m = textureLod( tDetail, q / ${DETAIL_M.toFixed(1)}, 0.0 ).r;
		if ( look > 1 ) m = m * 0.66 + 0.34 * textureLod( tDetail, q * 4.0 / ${DETAIL_M.toFixed(1)}, 0.0 ).r;
		m = mix( m, 1.0 - m, lumpy );
	}
	float s = 0.0;
	if ( b.x > 0.0 ) {
		float cut = n * mix( 0.86, 0.66, b.z ) + m * mix( 0.5, 0.42, b.z ) * ( 1.0 - b.x * 0.5 );
		float d = clamp( ( b.x - cut ) / max( 1.0 - cut, 0.15 ), 0.0, 1.0 );
		s += uHeap.w * d * d * ( 2.0 - d ) * mix( 0.6, 1.0, b.z );
	}
	if ( b.y > 0.0 ) {
		// a sheet that covers everything is only thicker and thinner; one in pieces is torn
		float cut = ( n * 0.6 + m * 0.2 * ( 1.0 - b.y * 0.6 ) ) * ( 1.0 - 0.7 * uSheet.z * uSheet.z );
		float d = clamp( ( b.y - cut ) / max( 1.0 - cut, 0.15 ), 0.0, 1.0 );
		s += uSheet.w * d;
	}
	return s;
}
`

const TRACE = /* glsl */ `
${SHAPES}
uniform vec3 uEye;
#ifdef PANORAMA
varying vec2 vUv;
#else
uniform mat3 uTurn;        // view to world
uniform vec2 uLens;        // 1 / projection[0][0], 1 / projection[1][1]
uniform vec2 uHalf;        // the built-up picture, texels
uniform vec2 uOffset;      // which texel of each two by two this frame brings
layout( location = 1 ) out highp vec2 outFar;   // km: where it stands on average, and where it starts
#endif
uniform float uFrame;
uniform int uSteps;
uniform int uLightSteps;
uniform vec3 uLightDir;
uniform vec3 uSun;
uniform vec3 uSky;
uniform vec3 uBounce;
uniform float uAirKm;      // distance that takes 63 % of a cloud's own light
uniform sampler2D uTable;
uniform float uTableMix;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;

float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }

vec3 skyAt( vec3 d ) {
	float up = clamp( d.y, 0.0, 1.0 );
	vec3 painted = mix( uHorizon, uZenith, sqrt( up ) );
	vec2 a = normalize( d.xz + vec2( 1e-6, 0.0 ) ), s = normalize( uSunDir.xz + vec2( 1e-6, 0.0 ) );
	vec2 at = vec2( acos( clamp( dot( a, s ), -1.0, 1.0 ) ) / PI, sqrt( asin( up ) / ( 0.5 * PI ) ) );
	return mix( painted, textureLod( uTable, ( at * vec2( 47.0, 31.0 ) + 0.5 ) / vec2( 48.0, 32.0 ), 0.0 ).rgb, uTableMix );
}

// scattering toward the eye against that of a cloud that scatters evenly (1)
float lobe( float c, float g ) { return ( 1.0 - g * g ) / pow( 1.0 + g * g - 2.0 * g * c, 1.5 ); }

void main() {
	gl_FragColor = vec4( 0.0 );
	#ifdef PANORAMA
	// all round, and up from the horizon to straight overhead, the horizon with the more of the texels
	float over = vUv.y * vUv.y * 0.5 * PI, round = ( vUv.x * 2.0 - 1.0 ) * PI;
	vec3 d = vec3( cos( over ) * cos( round ), sin( over ), cos( over ) * sin( round ) );
	#else
	vec2 at = ( floor( gl_FragCoord.xy ) * 2.0 + uOffset + 0.5 ) / uHalf;
	vec3 d = normalize( uTurn * vec3( ( at * 2.0 - 1.0 ) * uLens, -1.0 ) );
	outFar = vec2( 0.0 );
	#endif

	float lo = 1e9, hi = -1e9;
	if ( uHeap.z > 0.0 ) { lo = uHeap.x; hi = uHeap.y; }
	if ( uSheet.z > 0.0 ) { lo = min( lo, uSheet.x ); hi = max( hi, uSheet.y ); }
	if ( hi <= lo ) return;
	// the earth falls away: height along the ray is y + d.y t + h2 t^2
	float y0 = uEye.y - uGround, h2 = dot( d.xz, d.xz ) / EARTH2;
	float t0 = 0.0, t1 = REACH;
	{
		float c = y0 - hi, q = d.y * d.y - 4.0 * h2 * c;
		if ( c < 0.0 ) t1 = min( t1, -2.0 * c / max( d.y + sqrt( q ), 1e-7 ) );
		else { if ( q <= 0.0 || d.y >= 0.0 ) return; t0 = 2.0 * c / ( -d.y + sqrt( q ) ); }
		c = y0 - lo; q = d.y * d.y - 4.0 * h2 * c;
		if ( c < 0.0 ) t0 = -2.0 * c / max( d.y + sqrt( q ), 1e-7 );
		else if ( d.y < 0.0 && q > 0.0 ) t1 = min( t1, 2.0 * c / ( -d.y + sqrt( q ) ) );
	}
	if ( t0 >= t1 || t0 > REACH ) return;

	// each step a fixed share longer than the last, so that uSteps of them would end at t1: metres by the
	// eye, hundreds of metres at the horizon. Longer through clear air, shorter in cloud
	float grow = pow( ( t1 + 400.0 ) / ( t0 + 400.0 ), 1.0 / float( uSteps ) ) - 1.0;
	float dither = fract( ign( gl_FragCoord.xy ) + uFrame * 0.61803399 );
	float t = t0 + ( t0 + 400.0 ) * grow * dither;

	float cosSun = dot( d, uLightDir );
	// light turned once, and again and again inside the cloud: each time it goes deeper for the same loss
	// and forgets more of where it came from (Wrenninge's octaves). Two lobes: water throws light on, and a
	// little of it back
	vec4 turns;
	turns.x = mix( min( lobe( cosSun, 0.8 ), 12.0 ), lobe( cosSun, -0.3 ), 0.3 );
	turns.y = mix( lobe( cosSun, 0.5 ), lobe( cosSun, -0.18 ), 0.3 ) * 0.55;
	turns.z = mix( lobe( cosSun, 0.3 ), 1.0, 0.3 ) * 0.32;
	turns.w = 0.2;
	turns *= 0.5;
	vec3 light = vec3( 0.0 );
	float through = 1.0, sumT = 0.0, sumW = 0.0, start = -1.0, tau = 0.0;
	int found = 0;
	int most = uSteps + uSteps / 2;
	for ( int i = 0; i < 200; i ++ ) {
		if ( i >= most || t >= t1 ) break;
		float dt = ( t + 400.0 ) * grow;
		vec3 p = uEye + d * t;
		p.y = y0 + d.y * t + h2 * t * t;
		vec3 b = body( p );
		if ( b.x + b.y <= 0.0 ) { t += dt * 1.8; continue; }
		dt *= 0.6;
		float s = density( p, b, t < 5000.0 ? 2 : t < 25000.0 ? 1 : 0 );
		if ( s > 1e-5 ) {
			// how much cloud between here and the sun: near looks close together, the last far off. Each
			// pixel looks at its own depths, or the few of them would show as steps. Every other sample: the
			// one between is a few tens of metres on, in the same shade
			if ( ( found ++ & 1 ) == 0 ) tau = 0.0;
			float u = 0.0, du = 30.0;
			for ( int k = 0; k < 8; k ++ ) {
				if ( k >= uLightSteps || ( found & 1 ) == 0 || tau > 14.0 ) break;
				vec3 l = p + uLightDir * ( u + du * dither );
				vec3 lb = body( l );
				if ( lb.x + lb.y > 0.0 ) tau += density( l, lb, 0 ) * du;
				u += du; du *= 2.0;
			}
			// a low sun comes the long way through a sheet, farther than those steps reach
			if ( ( found & 1 ) == 1 && b.y > 0.0 ) tau += 0.5 * uSheet.w * uSheet.z * max( 0.0, uSheet.y - p.y - uLightDir.y * u ) / max( uLightDir.y, 0.05 );
			vec4 e = exp( -tau * vec4( 1.0, 0.45, 0.2, 0.08 ) );
			// light has not yet come round from the sides at a thin edge facing it (Schneider's "powder")
			float powder = 1.0 - 0.22 * exp( -tau * 2.0 - s * 90.0 ) * clamp( 0.5 - cosSun, 0.0, 1.0 );
			bool heaped = b.x >= b.y;
			float up = heaped ? b.z : ( p.y - uSheet.x ) / ( uSheet.y - uSheet.x );
			// the sky's light comes from above and the sides and dies away inward; the ground's from below
			float inside = clamp( s / max( heaped ? uHeap.w : uSheet.w, 1e-5 ), 0.0, 1.0 );
			vec3 c = uSun * dot( turns, e ) * powder
				+ uSky * mix( 0.45, 1.25, up ) * mix( 1.1, 0.5, inside )
				+ uBounce * ( 1.0 - up ) * 0.5;
			float keep = exp( -s * dt );
			float w = through * ( 1.0 - keep );
			light += c * w;
			sumT += t * w; sumW += w;
			if ( start < 0.0 ) start = t;
			through *= keep;
			if ( through < 0.025 ) { through = 0.0; break; }
		}
		t += dt;
	}
	if ( sumW < 1e-4 ) return;
	float mean = sumT / sumW;
	float hide = 1.0 - through;
	light *= hide / sumW;
	// the last of it before the edge of what is drawn goes into the horizon
	float air = 1.0 - exp( -mean / ( uAirKm * 1000.0 ) );
	air = max( air, smoothstep( REACH * 0.6, REACH * 0.95, mean ) );
	light = mix( light, skyAt( d ) * hide, air );
	gl_FragColor = vec4( light, hide );
	#ifndef PANORAMA
	outFar = vec2( mean, start ) * 0.001;
	#endif
}
`

/**
 * How much sun comes through to the ground: x that, y how high (km) what stops it stands. The map is laid on
 * the ground round the eye, fine near it and coarse away, so one small square reaches the horizon.
 */
const SHADE = /* glsl */ `
${SHAPES}
uniform vec3 uLightDir;
uniform vec4 uShadeAt;     // xz of the middle, -, metres at half way out
varying vec2 vUv;
void main() {
	vec2 e = vUv * 2.0 - 1.0;
	float out_ = min( length( e ), 0.985 );
	vec2 at = uShadeAt.xy + normalize( e + 1e-6 ) * uShadeAt.w * out_ / ( 1.0 - out_ );
	vec3 l = vec3( uLightDir.x, max( uLightDir.y, ${LOW_SUN} ), uLightDir.z );
	float lo = 1e9, hi = -1e9;
	if ( uHeap.z > 0.0 ) { lo = uHeap.x; hi = uHeap.y; }
	if ( uSheet.z > 0.0 ) { lo = min( lo, uSheet.x ); hi = max( hi, uSheet.y ); }
	gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
	if ( hi <= lo ) return;
	float tau = 0.0, high = 0.0, dy = ( hi - lo ) / 12.0;
	for ( int i = 0; i < 12; i ++ ) {
		float y = lo + ( float( i ) + 0.5 ) * dy;
		vec3 p = vec3( at.x + l.x / l.y * y, y, at.y + l.z / l.y * y );
		vec3 b = body( p );
		if ( b.x + b.y <= 0.0 ) continue;
		float s = density( p, b, 0 ) * dy / l.y;
		tau += s; high += s * y;
	}
	// what cloud scatters it throws mostly onward: the light under a thin one is still the sun's
	gl_FragColor = vec4( exp( -0.6 * tau ), high / max( tau, 1e-4 ) * 0.001, 0.0, 1.0 );
}
`

const RESOLVE = /* glsl */ `
uniform sampler2D tNew;
uniform sampler2D tFar;
uniform sampler2D tOld;
uniform vec2 uHalf;
uniform vec2 uOffset;
uniform vec3 uEye;
uniform mat3 uTurn;
uniform vec2 uLens;
uniform mat4 uBefore;     // world to clip, last frame
uniform vec2 uMoved;      // metres the air moved since
uniform float uKeep;      // 0: there is no last picture to take from

void main() {
	ivec2 here = ivec2( gl_FragCoord.xy ), cell = here / 2, most = textureSize( tNew, 0 ) - 1;
	bool fresh = here - cell * 2 == ivec2( uOffset );
	vec2 uv = gl_FragCoord.xy / uHalf;
	// where this texel lies among the trace's, which are off by the offset
	vec2 among = ( gl_FragCoord.xy - uOffset - 0.5 ) * 0.5 + 0.5;
	vec4 now = fresh ? texelFetch( tNew, min( cell, most ), 0 ) : textureLod( tNew, among / vec2( most + 1 ), 0.0 );
	vec4 lo = now, hi = now, mean = vec4( 0.0 );
	float far = 0.0, farW = 0.0;
	for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
		ivec2 c = clamp( cell + ivec2( i, j ), ivec2( 0 ), most );
		vec4 v = texelFetch( tNew, c, 0 );
		lo = min( lo, v ); hi = max( hi, v ); mean += v / 9.0;
		far += texelFetch( tFar, c, 0 ).r * v.a; farW += v.a;
	}
	// nothing to build on, at a cut or where the frame's edge has just uncovered sky: soft before speckled
	gl_FragColor = mean;
	if ( uKeep < 0.5 ) return;
	vec3 d = normalize( uTurn * vec3( ( uv * 2.0 - 1.0 ) * uLens, -1.0 ) );
	vec3 p = uEye + d * ( farW > 1e-3 ? far / farW * 1000.0 : 20000.0 );
	p.xz -= uMoved;
	vec4 clip = uBefore * vec4( p, 1.0 );
	vec2 was = clip.xy / clip.w * 0.5 + 0.5;
	if ( clip.w <= 0.0 || was.x < 0.0 || was.y < 0.0 || was.x > 1.0 || was.y > 1.0 ) return;
	vec4 room = ( hi - lo ) * 0.35 + 0.004;
	vec4 old = clamp( textureLod( tOld, was, 0.0 ), lo - room, hi + room );
	gl_FragColor = mix( old, now, fresh ? 0.12 : 0.02 );
}
`

const SKY_VERT = /* glsl */ `
${FAR_PLANE_GLSL}
varying vec2 vUv;
void main() { vUv = uv; gl_Position = toFarPlane( vec4( position.xy, 0.0, 1.0 ) ); }
`
const SKY_FRAG = /* glsl */ `
uniform sampler2D tCloud;
varying vec2 vUv;
void main() {
	gl_FragColor = textureLod( tCloud, vUv, 0.0 );
	#include <colorspace_fragment>
}
`

const VEIL = /* glsl */ `
#include <packing>
uniform sampler2D tColor;
uniform highp sampler2D tDepth;
uniform sampler2D tCloud;
uniform sampler2D tFar;
uniform float uNear;
uniform float uFar;
uniform vec2 uLens;
varying vec2 vUv;
void main() {
	vec4 base = textureLod( tColor, vUv, 0.0 );
	gl_FragColor = base;
	float z = -perspectiveDepthToViewZ( textureLod( tDepth, vUv, 0.0 ).x, uNear, uFar );
	if ( z > uFar * 0.9 ) return;   // the sky: it has its cloud
	vec4 cloud = textureLod( tCloud, vUv, 0.0 );
	if ( cloud.a < 1e-3 ) return;
	float dist = z * length( vec3( ( vUv * 2.0 - 1.0 ) * uLens, 1.0 ) );
	vec2 stands = textureLod( tFar, vUv, 0.0 ).rg * 1000.0;
	// light dies away evenly from where the cloud starts, and does it over (mean - start)
	float part = 1.0 - exp( -max( dist - stands.y, 0.0 ) / max( stands.x - stands.y, 5.0 ) );
	float clear = 1.0 - cloud.a * part;
	// the mirrors come after this and go by the alpha (gloss.ts, streamMirror.ts): cloud hides them as well
	gl_FragColor = vec4( base.rgb * clear + cloud.rgb * part, 1.0 + ( base.a - 1.0 ) * clear );
}
`

const target = (count: number) => new THREE.WebGLRenderTarget(4, 4, { count, type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
const plain = (o: THREE.ShaderMaterialParameters) => new THREE.ShaderMaterial({ vertexShader: VERT, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...o })
/** the panorama's size, and how many frames it takes to go round */
const PANO_W = 256, PANO_H = 96, STRIPS = 8
/** which texel of the two by two each of four frames brings: opposite corners first */
const ORDER = [[0, 0], [1, 1], [1, 0], [0, 1]]

export class Clouds {
  readonly mesh: THREE.Mesh
  readonly settings: CloudSettings = { steps: 56, lightSteps: 5, scale: 0.5 }
  /** off: nothing is traced and nothing drawn */
  on = false
  /** the scene's height of the ground the layers are measured from */
  ground = 0
  /** true once the noise has come back from the worker */
  ready = false
  private readonly u = {
    tShape: { value: null as THREE.Data3DTexture | null },
    tDetail: { value: null as THREE.Data3DTexture | null },
    tField: { value: null as THREE.DataTexture | null },
    uHeap: { value: new THREE.Vector4() },
    uSheet: { value: new THREE.Vector4() },
    uGround: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uRise: { value: 0 },
    uEye: { value: new THREE.Vector3() },
    uTurn: { value: new THREE.Matrix3() },
    uLens: { value: new THREE.Vector2(1, 1) },
    uHalf: { value: new THREE.Vector2(1, 1) },
    uOffset: { value: new THREE.Vector2() },
    uFrame: { value: 0 },
    uSteps: { value: 56 },
    uLightSteps: { value: 5 },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uSun: { value: new THREE.Color(1, 1, 1) },
    uSky: { value: new THREE.Color(0.3, 0.3, 0.3) },
    uBounce: { value: new THREE.Color(0.1, 0.1, 0.1) },
    uAirKm: { value: 26 },
    // the resolve's
    tNew: { value: null as THREE.Texture | null },
    tFar: { value: null as THREE.Texture | null },
    tOld: { value: null as THREE.Texture | null },
    uBefore: { value: new THREE.Matrix4() },
    uMoved: { value: new THREE.Vector2() },
    uShadeAt: { value: new THREE.Vector4(0, 0, 0, SHADE_HALF) },
    uKeep: { value: 0 },
  }
  /** what the sky quad and the veil read */
  readonly picture = { value: null as THREE.Texture | null }
  readonly far = { value: null as THREE.Texture | null }
  private readonly traced = target(2)
  private kept = target(1)
  private spare = target(1)
  /** open to a probe, which tunes the shader in the page */
  readonly trace: THREE.ShaderMaterial
  private readonly resolve: THREE.ShaderMaterial
  private readonly shade: THREE.ShaderMaterial
  private readonly round: THREE.ShaderMaterial
  /** the clouds all round the eye, for whoever is not the main camera: mirrors, probes, the sky's light */
  private readonly panorama = target(1)
  private strip = -1
  private readonly quad: FullScreenQuad
  private readonly speed = new THREE.Vector2()
  private readonly shadeWind = new THREE.Vector2()
  private readonly lastEye = new THREE.Vector3()
  private readonly lastTurn = new THREE.Matrix4()
  private frame = 0
  private clock = -1
  private lowest = Infinity
  private worker: Worker | null = null

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, sky: SkyUniforms) {
    // the farthest-and-start pair is measured, not coloured: two channels
    this.traced.textures[1].format = THREE.RGFormat
    this.trace = plain({ name: 'cloud-trace', uniforms: { ...this.u, uTable: sky.uTable, uTableMix: sky.uTableMix, uZenith: sky.uZenith, uHorizon: sky.uHorizon, uSunDir: sky.uSunDir }, fragmentShader: TRACE })
    this.resolve = plain({ name: 'cloud-resolve', uniforms: this.u, fragmentShader: RESOLVE })
    this.shade = plain({ name: 'cloud-shade', uniforms: this.u, fragmentShader: SHADE })
    // the same trace with its own, fewer steps
    this.round = plain({ name: 'cloud-round', defines: { PANORAMA: 1 }, uniforms: { ...this.trace.uniforms, uSteps: { value: 28 }, uLightSteps: { value: 3 } }, fragmentShader: TRACE })
    this.panorama.setSize(PANO_W, PANO_H)
    this.panorama.texture.wrapS = THREE.RepeatWrapping
    sky.uAround.value = this.panorama.texture
    this.quad = new FullScreenQuad(this.trace)
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      name: 'cloud-sky',
      uniforms: { tCloud: this.picture },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      // light already dimmed by its own cover; the frame's alpha is the mirrors' (gloss.ts) and stays
      transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      depthWrite: false, fog: false,
    }))
    this.mesh.name = 'clouds'
    this.mesh.frustumCulled = false
    // over the stars (-999), under everything else that is see-through
    this.mesh.renderOrder = -998
    this.mesh.visible = false
    scene.add(this.mesh)
    scene.onBeforeRender = (renderer, _s, seen) => {
      const there = this.on && this.ready
      this.mesh.visible = there && seen === camera
      if (this.mesh.visible) this.draw(renderer as THREE.WebGLRenderer, camera)
      // everybody else gets the panorama, on the dome itself
      sky.uAroundOn.value = there && seen !== camera && this.strip >= 0 ? 1 : 0
    }
  }

  /** the noise is made the first time there is a cloud to draw */
  private start() {
    if (this.worker || this.ready) return
    this.worker = new Worker(new URL('../weather/noise.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (e: MessageEvent<{ field: Float32Array; detail: Uint8Array<ArrayBuffer>; shape: Uint8Array<ArrayBuffer> }>) => {
      const block = (data: Uint8Array<ArrayBuffer>, n: number, format: THREE.PixelFormat) => {
        const t = new THREE.Data3DTexture(data, n, n, n)
        t.format = format
        t.minFilter = t.magFilter = THREE.LinearFilter
        t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping
        t.unpackAlignment = 1
        t.needsUpdate = true
        return t
      }
      this.u.tShape.value = block(e.data.shape, SHAPE_N, THREE.RedFormat)
      this.u.tDetail.value = block(e.data.detail, DETAIL_N, THREE.RGBAFormat)
      const field = new THREE.DataTexture(Uint16Array.from(e.data.field, THREE.DataUtils.toHalfFloat), FIELD_N, FIELD_N, THREE.RGFormat, THREE.HalfFloatType)
      field.minFilter = field.magFilter = THREE.LinearFilter
      field.wrapS = field.wrapT = THREE.RepeatWrapping
      field.needsUpdate = true
      this.u.tField.value = field
      this.ready = true
      this.worker?.terminate()
      this.worker = null
    }
    this.worker.onerror = (e) => { console.error('clouds: no noise', e.message); this.worker?.terminate() }
  }

  /** the weather over the map */
  setAir(air: Air) {
    const put = (kind: CloudKind, v: THREE.Vector4) => {
      const l = air.layers.find((x) => x.kind === kind && x.cover > 0.01)
      if (l) v.set(l.base, Math.max(l.top, l.base + 50), Math.min(1, l.cover), l.extinction)
      else v.set(0, 0, 0, 0)
    }
    put('cumulus', this.u.uHeap.value)
    put('stratus', this.u.uSheet.value)
    this.lowest = Math.min(...air.layers.map((l) => l.base), Infinity)
    const [x, z] = drift(air)
    this.speed.set(x, z)
  }

  setLight(l: CloudLight) {
    this.u.uLightDir.value.copy(l.dir)
    this.u.uSun.value.copy(l.sun)
    this.u.uSky.value.copy(l.sky)
    this.u.uBounce.value.copy(l.ground)
  }

  /** `seconds` is a running clock. The air moves by it, wrapped where the noise repeats */
  tick(seconds: number) {
    if (this.on) this.start()
    const dt = this.clock < 0 ? 0 : Math.min(1, Math.max(0, seconds - this.clock))
    this.clock = seconds
    const w = this.u.uWind.value
    this.u.uMoved.value.addScaledVector(this.speed, dt)
    w.addScaledVector(this.speed, dt)
    w.set(w.x % FIELD_M, w.y % FIELD_M)
    this.u.uRise.value = (this.u.uRise.value + dt * 0.8) % SHAPE_M
    this.tellShade()
  }

  /** the shade's place under the sun and the wind, for every lit material (csm.ts) */
  private tellShade() {
    const at = cloudShadeUniforms.uCloudShadeAt.value, sun = cloudShadeUniforms.uCloudShadeSun.value
    const c = this.u.uShadeAt.value, w = this.u.uWind.value, l = this.u.uLightDir.value
    // the wind's offset starts over where the noise repeats
    const over = (v: number) => v - FIELD_M * Math.round(v / FIELD_M)
    at[0] = c.x + over(w.x - this.shadeWind.x)
    at[1] = c.y + over(w.y - this.shadeWind.y)
    at[2] = this.ground
    at[3] = this.on && this.ready && this.strip >= 0 ? 1 : 0
    const y = Math.max(l.y, LOW_SUN)
    sun[0] = l.x / y
    sun[1] = l.z / y
  }

  /** is there a panorama for the dome to show? */
  get around(): boolean {
    return this.on && this.ready && this.strip >= 0
  }

  /** is the eye high enough for cloud to stand between it and the ground? */
  aloft(camera: THREE.Camera): boolean {
    return this.mesh.visible && camera.position.y - this.ground > this.lowest - 100
  }

  private draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    const u = this.u, s = this.settings
    const scale = Math.min(0.5, Math.max(0.2, s.scale))
    const w = Math.max(2, Math.ceil((sceneSize.width * scale) / 2)), h = Math.max(2, Math.ceil((sceneSize.height * scale) / 2))
    if (this.traced.width !== w || this.traced.height !== h) {
      this.traced.setSize(w, h)
      this.kept.setSize(w * 2, h * 2)
      this.spare.setSize(w * 2, h * 2)
      u.uKeep.value = 0
    }
    u.uHalf.value.set(w * 2, h * 2)
    u.uSteps.value = Math.round(s.steps)
    u.uLightSteps.value = Math.round(s.lightSteps)
    u.uGround.value = this.ground
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld)
    u.uTurn.value.setFromMatrix4(camera.matrixWorld)
    const P = camera.projectionMatrix.elements
    u.uLens.value.set(1 / P[0], 1 / P[5])
    // a jump (a teleport, a cut) leaves nothing worth keeping
    const jumped = this.lastEye.distanceToSquared(u.uEye.value) > 400 * 400
    if (jumped) u.uKeep.value = 0
    this.lastEye.copy(u.uEye.value)
    this.frame = (this.frame + 1) % 4096
    u.uFrame.value = this.frame
    u.uOffset.value.fromArray(ORDER[this.frame % 4])

    const was = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate, clears = renderer.autoClear
    renderer.shadowMap.autoUpdate = false
    renderer.autoClear = false
    this.quad.material = this.trace
    renderer.setRenderTarget(this.traced)
    this.quad.render(renderer)

    u.tNew.value = this.traced.textures[0]
    u.tFar.value = this.traced.textures[1]
    u.tOld.value = this.kept.texture
    u.uBefore.value.copy(this.lastTurn)
    this.quad.material = this.resolve
    renderer.setRenderTarget(this.spare)
    this.quad.render(renderer)
    ;[this.kept, this.spare] = [this.spare, this.kept]
    this.lastTurn.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    u.uMoved.value.set(0, 0)
    u.uKeep.value = 1
    this.picture.value = this.kept.texture
    this.far.value = this.traced.textures[1]

    // the shade every other frame (between, it is carried by the wind); the panorama a strip a frame
    const all = this.strip < 0 || jumped
    if (all || (this.frame & 1) === 0) {
      u.uShadeAt.value.set(u.uEye.value.x, u.uEye.value.z, 0, SHADE_HALF)
      this.quad.material = this.shade
      renderer.setRenderTarget(cloudShade)
      this.quad.render(renderer)
      this.shadeWind.copy(u.uWind.value)
    }
    this.strip = (this.strip + 1) % STRIPS
    const wide = PANO_W / STRIPS
    this.panorama.scissorTest = !all
    this.panorama.scissor.set(this.strip * wide, 0, wide, PANO_H)
    this.quad.material = this.round
    renderer.setRenderTarget(this.panorama)
    this.quad.render(renderer)

    renderer.shadowMap.autoUpdate = shadows
    renderer.autoClear = clears
    renderer.setRenderTarget(was)
  }
}

/** Cloud over what is solid, for an eye among or above it. Straight after the scene's own pass; `enabled` only aloft. */
export class CloudVeilPass extends Pass {
  private readonly clouds: Clouds
  private readonly getCamera: () => THREE.PerspectiveCamera
  private readonly material: THREE.ShaderMaterial
  private readonly quad: FullScreenQuad
  constructor(clouds: Clouds, getCamera: () => THREE.PerspectiveCamera) {
    super()
    this.clouds = clouds
    this.getCamera = getCamera
    this.material = plain({
      name: 'cloud-veil',
      uniforms: { tColor: { value: null }, tDepth: { value: null }, tCloud: clouds.picture, tFar: clouds.far, uNear: { value: 0.5 }, uFar: { value: 1000 }, uLens: { value: new THREE.Vector2(1, 1) } },
      fragmentShader: VEIL,
    })
    this.quad = new FullScreenQuad(this.material)
    this.enabled = false
  }
  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    // the log-depth fallback has no depth to read; and the frame may be somebody else's camera
    this.needsSwap = !!readBuffer.depthTexture && !!this.clouds.picture.value && !renderer.capabilities.logarithmicDepthBuffer
    if (!this.needsSwap) return
    const camera = this.getCamera(), u = this.material.uniforms
    u.tColor.value = readBuffer.texture
    u.tDepth.value = readBuffer.depthTexture
    u.uNear.value = camera.near
    u.uFar.value = camera.far
    u.uLens.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5])
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    this.quad.render(renderer)
  }
  dispose() {
    this.material.dispose()
    this.quad.dispose()
  }
}
