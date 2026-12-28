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
import { rust } from '../rust/flag'
import { sceneSize } from './scenesize'
import * as T from '../tuning'
import { windAt, type Air, type Cell, type CloudLayer } from '../weather/state'
import { LOW_SUN, SHADE_HALF, SHADE_PX, cloudShade, cloudShadeUniforms } from './csm'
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
  uDip: THREE.IUniform
  uZenith: THREE.IUniform
  uHorizon: THREE.IUniform
  uSunDir: THREE.IUniform
  uAround: THREE.IUniform
  uAroundOn: THREE.IUniform
}

/** frames the shade on the ground is drawn over */
const BANDS = 4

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
#define FIELD ${FIELD_M.toFixed(1)}
uniform sampler2D tStorm;    // the cells: how much tower, its top / 18 km, how much anvil, rain
uniform vec4 uStormAt;     // xz of its middle, 1 / metres across, 1 when there are any
uniform vec4 uStorm;       // lowest base and highest top, 1 when any of them rains
uniform vec4 uFlash;       // lightning: where, metres above uGround, and how bright
uniform float uBroken;     // of the sheet: 0 even, 1 cells
uniform vec4 uMid;         // as uHeap, a deck too thin to march
uniform vec4 uMidAt;       // xz the air there has moved, broken
uniform vec4 uHeap;        // base, top (m above uGround), cover, extinction (1/m)
uniform vec4 uSheet;
uniform float uGround;
uniform vec2 uWind;        // metres the air has moved
uniform float uHeapLine;   // how far inside, on the map, a heap's rim is at this cover, metres
uniform vec2 uLean;        // metres downwind a heap's top has gone, a metre up
uniform float uRise;       // metres the lumps have climbed through the cloud
#define EARTH2 1.27e7
#define REACH 65000.0

// of what the last body() found: how tall it stands, how far up it the place is, and how much of it is above, metres
float bodyTall, bodyUp, bodyOver, sheetTall;
// an edge is no sharper than this, metres: the march would step over it, now here now there
float blunt = 0.0;
// of the last density(): how low a storm's floor hangs there, 0 to 1
float hangs;

// p.xz in the world, p.y metres above the ground. What stands here before the edges are cut: x how many
// metres inside the heap or the tower, y inside the sheet, z how far up it, 0 to 1, w the anvil, 0 to 1. The floor is not in it: density() cuts that last, straight across
vec4 body( vec3 p ) {
	vec2 a = p.xz - uWind;
	vec4 b = vec4( 0.0 );
	bodyTall = sheetTall = 1000.0; bodyUp = 1000.0; bodyOver = 0.0;
	bool heaped = uHeap.z > 0.0 && p.y > uHeap.x && p.y < uHeap.y, sheeted = uSheet.z > 0.0 && p.y > uSheet.x && p.y < uSheet.y;
	// Outlines on the map are round: pushed about by smooth noise they are not, and a side bulges and
	// leans in as it climbs instead of standing like a post
	vec2 bent = heaped || sheeted ? ( textureLod( tDetail, vec3( a.x, p.y, a.y ) / 4800.0 + 0.2, 0.0 ).gb - 0.5 ) * 700.0 : vec2( 0.0 );
	if ( heaped ) {
		float up = p.y - uHeap.x;
		vec4 f = textureLod( tField, ( a + bent - uLean * up ) / FIELD, 0.0 );
		float in_ = f.x - uHeapLine;
		if ( in_ > 0.0 ) {
			bodyTall = clamp( f.z, 80.0, uHeap.y - uHeap.x );
			b.x = max( min( in_, ( bodyTall - up ) * 0.8 ), 0.0 );
			b.z = clamp( up / bodyTall, 0.0, 1.0 );
			bodyUp = up; bodyOver = max( bodyTall - up, 0.0 ) * uHeap.w * min( 1.0, in_ / 250.0 );
		}
	}
	if ( sheeted ) {
		// eight oktas leave no hole, even where the map is lowest. A broken one is cells a mile or so across,
		// thick in the middle and thin or open between; all of them on one floor
		float up = p.y - uSheet.x, deep = uSheet.y - uSheet.x;
		vec4 f = textureLod( tField, ( a + bent * uBroken ) / FIELD + 0.13, 0.0 );
		float even = ( f.y - 1.0 + uSheet.z ) / mix( 0.45, 0.25, uSheet.z ) + 0.6 * smoothstep( 0.9, 1.0, uSheet.z );
		float k = clamp( mix( even, ( f.w - 1.0 + uSheet.z ) / 0.5, uBroken ), 0.0, 1.0 );
		if ( k > 0.0 ) {
			// (thin at its rim, or a deck on its way in stands about in walls)
			float tall = deep * mix( ( 0.62 + 0.38 * f.y ) * mix( 0.2, 1.0, smoothstep( 0.0, 0.5, k ) ), 0.25 + 0.75 * k, uBroken ), z = up / tall;
			sheetTall = tall;
			b.y = max( min( k * mix( 1500.0, 900.0, uBroken ), ( tall - up ) * 0.8 ), 0.0 );
			if ( b.y > b.x ) { b.z = clamp( z, 0.0, 1.0 ); bodyUp = up; bodyOver = max( tall - up, 0.0 ) * uSheet.w * k; }
		}
	}
	// (a height is written for as far round a cell as its outline can be pushed: none, and nothing stands near)
	if ( uStormAt.w > 0.5 && p.y > uStorm.x && p.y < uStorm.y && textureLod( tStorm, ( p.xz - uStormAt.xy ) * uStormAt.z + 0.5, 0.0 ).g > 0.02 ) {
		// The map has plain ovals: their outline is pushed about, and differently at each height, or a storm's
		// walls would stand like a building's. By smooth noise only; a push with detail finer than itself
		// hangs in threads
		vec3 q = vec3( a.x, p.y, a.y );
		vec2 push = ( textureLod( tDetail, q / 24000.0 + 0.3, 0.0 ).gb - 0.5 ) * 4600.0;
		q.y -= uRise;
		push += ( textureLod( tDetail, q / 9600.0, 0.0 ).gb - 0.5 ) * 3000.0;
		push += ( textureLod( tDetail, q / 3200.0, 0.0 ).gb - 0.5 ) * 1000.0;
		vec4 s = textureLod( tStorm, ( p.xz + push - uStormAt.xy ) * uStormAt.z + 0.5, 0.0 );
		float top = s.g * 18000.0;
		if ( s.r > 0.004 ) {
			// several turrets, the middle one highest; and it leans in as it climbs
			float turret = textureLod( tField, a / FIELD + 0.61, 0.0 ).g;
			float tall = max( ( top - uStorm.x ) * mix( 0.45, 1.0, smoothstep( 0.0, 0.6, s.r ) ) * mix( 0.82, 1.08, turret ), 300.0 );
			float up = p.y - uStorm.x, z = up / tall;
			float v = smoothstep( 0.0, 0.42, s.r - 0.1 * z ) * clamp( 1.0 - pow( z, 6.0 ), 0.0, 1.0 );
			if ( v * 1000.0 > b.x ) { b.x = v * 1000.0; b.z = clamp( z, 0.0, 1.0 ); bodyTall = tall; bodyUp = up; bodyOver = max( tall - up, 0.0 ) * uHeap.w * v; }
		}
		if ( s.b > 0.004 ) {
			// air that can rise no farther runs out flat: thick over the tower, a thin sheet at its far end
			float deep = 900.0 + 2000.0 * s.b, z = ( p.y - top + deep ) / deep;
			b.w = smoothstep( 0.0, 0.5, s.b ) * smoothstep( 0.0, 0.5, z ) * smoothstep( 1.0, 0.8, z );
		}
	}
	return b;
}

// Light lost a metre. The noise does not cut a shape out of the body, it is taken FROM it: lumps upon lumps
// on top, sharp against the sky; rags at the rim and underneath, coming in from nothing.
// look 0 for the light's own steps, 1 with the small lumps, 2 with the smallest
float density( vec3 p, vec4 b, int look ) {
	vec3 q = vec3( p.x - uWind.x, p.y - uRise, p.z - uWind.y );
	// high up it boils in lumps; low down it is drawn out into rags
	float lumpy = smoothstep( 0.08, 0.45, b.z );
	if ( look > 0 ) q += ( textureLod( tDetail, q / ${(DETAIL_M * 2).toFixed(1)}, 0.0 ).gba * 2.0 - 1.0 ) * mix( 90.0, 22.0, lumpy );
	vec2 big = textureLod( tShape, q / ${SHAPE_M.toFixed(1)}, 0.0 ).rg;
	float n = 1.0 - big.r, rag = big.g;
	// a storm's lumps are the size of a whole fair-weather cloud
	hangs = 0.5;
	if ( bodyTall > 2500.0 || b.w > 0.0 ) {
		vec2 vast = textureLod( tShape, q / ${(SHAPE_M * 3).toFixed(1)}, 0.0 ).rg;
		n = mix( n, 1.0 - vast.r, 0.62 );
		hangs = 1.0 - smoothstep( 0.3, 0.7, vast.g * 0.5 + rag * 0.5 );
	}
	float m = 0.5, r = 0.5;
	if ( look > 0 ) {
		m = 1.0 - textureLod( tDetail, q / ${DETAIL_M.toFixed(1)}, 0.0 ).r;
		r = textureLod( tShape, q.zxy * 5.0 / ${SHAPE_M.toFixed(1)}, 0.0 ).g;
		if ( look > 1 ) {
			m = m * 0.64 + 0.36 * ( 1.0 - textureLod( tDetail, q * 4.0 / ${DETAIL_M.toFixed(1)}, 0.0 ).r );
			r = r * 0.7 + 0.3 * textureLod( tShape, q.yzx * 23.0 / ${SHAPE_M.toFixed(1)}, 0.0 ).g;
		}
	}
	float torn = rag * 0.62 + r * 0.38, lumps = n * 0.7 + m * 0.3;
	// the height where the damp in rising air turns to drops is the same for all of them: one floor, a
	// few tens of metres of rags under it
	float s = 0.0;
	if ( b.x > 0.0 ) {
		// (never so big a bite that it goes through: what is thin would be gone, and leave the thick standing as posts)
		float bite = bodyTall > 2500.0 ? 700.0 : min( 300.0, 60.0 + bodyTall * 0.55 );
		float in_ = b.x - bite * max( mix( torn, lumps, lumpy ) - 0.12, 0.0 );
		s += uHeap.w * smoothstep( 0.0, max( mix( 130.0, 45.0, lumpy ), blunt ), in_ ) * smoothstep( 0.0, 1.0, ( bodyUp - 110.0 * torn * torn - ( bodyTall > 2500.0 ? 420.0 * ( 1.0 - hangs ) : 0.0 ) ) / 60.0 ) * mix( 0.25 + 1.1 * torn, 1.0, lumpy );
	}
	if ( b.y > 0.0 ) {
		// a sheet that covers everything is only thicker and thinner; one in pieces is torn
		float in_ = b.y - min( mix( 150.0, 330.0, uBroken ), sheetTall * 0.7 ) * max( mix( torn, lumps, lumpy * 0.7 ) - 0.12, 0.0 );
		s += uSheet.w * smoothstep( 0.0, max( mix( 160.0, 90.0, uBroken ), blunt ), in_ ) * smoothstep( 0.0, 1.0, ( bodyUp - 130.0 * torn * torn ) / mix( 150.0, 70.0, uBroken ) ) * mix( 0.25 + 1.1 * torn, 1.0, lumpy );
	}
	if ( b.w > 0.0 ) {
		// ice, drawn out by the wind up there: fibres, and no lumps
		float cut = n * 0.4 + m * 0.18;
		s += 0.007 * smoothstep( cut, cut + 0.75, b.w );
	}
	return s;
}
`

/** the thin decks: how much of one there is at a place, 0 to 1 */
const DECKS = /* glsl */ `
// altocumulus in rows of small lumps, or an even altostratus
float midDeck( vec2 at ) {
	vec2 a = at - uMidAt.xy;
	float f = textureLod( tField, a / FIELD + 0.29, 0.0 ).g;
	float k = clamp( ( f - 1.0 + uMid.z ) / 0.3 + 0.8 * smoothstep( 0.85, 1.0, uMid.z ), 0.0, 1.0 );
	if ( k <= 0.0 ) return 0.0;
	float n = textureLod( tShape, vec3( a / 3000.0, 0.31 ).xzy, 0.0 ).r * 0.62 + textureLod( tShape, vec3( a.yx / 1200.0, 0.72 ).xzy, 0.0 ).r * 0.38;
	return mix( k, smoothstep( 0.62 - 0.3 * k, 1.02 - 0.3 * k, n ) * smoothstep( 0.0, 0.5, k ), uMidAt.z );
}
`

const TRACE = /* glsl */ `
${SHAPES}
${DECKS}
uniform vec4 uHigh;        // cirrus, as uMid
uniform vec4 uHighAt;      // how far its streaks have moved, in their own map; broken; how much a streak may hide
uniform vec2 uHighWay;     // the way they run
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
uniform float uUnder;      // the share of the sun that comes through the highest deck, to whatever hangs below it
uniform vec3 uSky;
uniform vec3 uBounce;
uniform float uAirKm;      // distance that takes 63 % of a cloud's own light
uniform sampler2D uTable;
uniform float uTableMix;
uniform float uDip;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;

float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }

vec3 skyAt( vec3 d ) {
	float up = clamp( d.y, 0.0, 1.0 );
	vec3 painted = mix( uHorizon, uZenith, sqrt( up ) );
	vec2 a = normalize( d.xz + vec2( 1e-6, 0.0 ) ), s = normalize( uSunDir.xz + vec2( 1e-6, 0.0 ) );
	vec2 at = vec2( acos( clamp( dot( a, s ), -1.0, 1.0 ) ) / PI, sqrt( min( max( asin( clamp( d.y, -1.0, 1.0 ) ) + uDip, 0.0 ) / ( 0.5 * PI + uDip ), 1.0 ) ) );
	return mix( painted, textureLod( uTable, ( at * vec2( 47.0, 31.0 ) + 0.5 ) / vec2( 48.0, 32.0 ), 0.0 ).rgb, uTableMix );
}

// one deck in front of whatever comes after it
#define LAY( c, at, now ) if ( at < now ) { light += c.rgb * through; sumT += at * c.a * through; sumW += c.a * through; if ( start < 0.0 && c.a > 0.02 ) start = at; through *= 1.0 - c.a; at = 1e9; }

// scattering toward the eye against that of a cloud that scatters evenly (1)
float lobe( float c, float g ) { return ( 1.0 - g * g ) / pow( 1.0 + g * g - 2.0 * g * c, 1.5 ); }

// streaks of falling ice, combed by the wind; or an even milk over the sky
float highDeck( vec2 at ) {
	vec2 a = vec2( dot( at, uHighWay ), dot( at, vec2( -uHighWay.y, uHighWay.x ) ) );
	// where there is any: patches some tens of kilometres long, that come and go softly
	float patches = textureLod( tField, a / vec2( 160000.0, 90000.0 ) + 0.7, 0.0 ).g;
	vec2 q = a / vec2( 76000.0, 17000.0 ) - uHighAt.xy;
	// falling ice trails off to one side where the wind is less: the fibres bend
	q.y += 0.1 * textureLod( tField, q * vec2( 0.6, 0.25 ), 0.0 ).g;
	// smeared, not combed: the finest is drawn out along the wind and only just there
	vec2 fine = q * vec2( 3.0, 13.0 ) + 0.1;
	float hair = ( textureLod( tField, fine, 0.0 ).g + textureLod( tField, fine + vec2( 0.021, 0.004 ), 0.0 ).g + textureLod( tField, fine + vec2( 0.043, 0.01 ), 0.0 ).g ) / 3.0;
	float f = textureLod( tField, q, 0.0 ).g * 0.58 + textureLod( tField, q * vec2( 1.2, 3.4 ) + 0.4, 0.0 ).g * 0.27 + hair * 0.15;
	float open = 1.0 - uHigh.z;
	float streak = smoothstep( open * 0.8, open * 0.8 + 0.5, patches ) * 0.8 * smoothstep( 0.24, 1.35, f + 0.25 * patches );
	return mix( uHigh.z * ( 0.45 + 0.4 * f ), streak * smoothstep( 0.0, 0.1, uHigh.z ), uHighAt.z );
}

// The same ice from among it: how much hangs at a point, z its height in the layer. Seen from below a streak is a
// line; inside it is a curtain of falling crystals, its head somewhere in the layer and its foot trailing
// downwind, thin between the threads. On the whole it hides what highDeck says it does.
float iceAt( vec3 p, float z, float dt ) {
	float deep = uHigh.y - uHigh.x;
	vec2 at = p.xz - uHighWay * ( z - 0.5 ) * deep * 1.8;
	float much = highDeck( at );
	if ( much < 0.003 ) return 0.0;
	float head = textureLod( tField, at / 21000.0 + 0.37, 0.0 ).g;
	float up = z + ( head - 0.5 ) * 0.9, body = smoothstep( 0.0, 0.45, up ) * smoothstep( 1.0, 0.72, up ) * smoothstep( 0.0, 0.2, z ) * smoothstep( 1.0, 0.8, z );
	vec3 q = vec3( dot( at, uHighWay ), p.y, dot( at, vec2( -uHighWay.y, uHighWay.x ) ) );
	// threads some hundreds of metres apart, and finer ones in them; they lean over as they fall
	float thread = textureLod( tShape, q / vec3( 16000.0, 7000.0, 2300.0 ), 0.0 ).g * 0.55 + textureLod( tShape, q.zyx / vec3( 900.0, 3400.0, 7000.0 ) + 0.3, 0.0 ).g * 0.45;
	// (a step longer than a thread is wide sees many of them: their mean, or it is grain)
	return much * body * mix( 1.5, mix( 5.0 * smoothstep( 0.46, 0.74, thread ), 1.6, smoothstep( 350.0, 1300.0, dt ) ), uHighAt.z );
}

// Altocumulus from among it: heaps on one floor, the higher the more of it there is, or an even grey layer
float midAt( vec3 p, float z, float dt ) {
	// (its outline is pushed about, differently at each height, or its sides stand like a wall's)
	p.xz += ( textureLod( tDetail, vec3( p.x - uMidAt.x, p.y, p.z - uMidAt.y ) / 2600.0, 0.0 ).gb - 0.5 ) * 900.0 * uMidAt.z;
	float much = midDeck( p.xz );
	if ( much < 0.003 ) return 0.0;
	// an even one is no slab either: its floor and its top wander
	vec2 wave = textureLod( tField, ( p.xz - uMidAt.xy ) / 34000.0 + 0.53, 0.0 ).ga - 0.5;
	z = ( z - 0.12 * ( wave.x + 0.5 ) ) / ( 0.88 - 0.3 * ( wave.y + 0.5 ) );
	float n = textureLod( tShape, vec3( p.x - uMidAt.x, p.y * 1.6, p.z - uMidAt.y ) / 1500.0, 0.0 ).r;
	float top = mix( 1.0, 0.3 + 0.7 * smoothstep( 0.0, 0.7, much ), uMidAt.z ) - 0.3 * n * uMidAt.z;
	float body = smoothstep( 0.0, 0.14, z + 0.06 * n ) * smoothstep( top, top * 0.6, z );
	// (a long step sees the mean of the lumps, or it is grain)
	return body * 1.5 * mix( much, smoothstep( 0.1, 0.5, much + 0.5 * ( 0.5 - n ) - 0.35 * z ) * ( 0.4 + 0.6 * much ), uMidAt.z * ( 1.0 - smoothstep( 500.0, 1500.0, dt ) ) );
}

// how far along the ray it is at this height, or -1
float crossing( float y0, float up, float h2, float h ) {
	float c = y0 - h, q = up * up - 4.0 * h2 * c;
	if ( q < 0.0 ) return -1.0;
	return c < 0.0 ? -2.0 * c / max( up + sqrt( q ), 1e-7 ) : up < 0.0 ? 2.0 * c / ( -up + sqrt( q ) ) : -1.0;
}

// one thin deck, where the ray goes through it: its light, already dimmed, and what it hides; and how far off.
// The stretch inside is measured from the eye, so an eye that climbs through it goes in and out softly
vec4 deck( vec4 k, bool ice, vec3 d, float y0, float h2, vec4 turns, float dither, out float at ) {
	at = 1e9;
	float ta = crossing( y0, d.y, h2, k.x ), tb = crossing( y0, d.y, h2, k.y );
	if ( y0 > k.x && y0 < k.y ) ta = 0.0;
	if ( ta < 0.0 && tb < 0.0 ) return vec4( 0.0 );
	if ( ta < 0.0 ) ta = tb + 3000.0;
	if ( tb < 0.0 ) tb = ta + 3000.0;
	float from = min( ta, tb ), len = min( abs( tb - ta ), ( k.y - k.x ) * 7.0 );
	if ( from > REACH * 1.6 ) return vec4( 0.0 );
	at = from + len * 0.5;
	vec2 p = uEye.xz + d.xz * at;
	// near by it is no sheet: it is looked through in steps, further apart the further off
	// (looked up at one point from inside, a deck is the same all the way up and down: pillars, from the sky to the ground)
	float close = ice ? 1.0 - smoothstep( 2500.0, 7000.0, from ) : 1.0 - smoothstep( 700.0, 2200.0, from );
	vec3 sun = uSun * ( ice ? 1.0 : uUnder );
	vec4 among = vec4( 0.0 );
	float where = 0.0;
	if ( close > 0.0 ) {
		float span = min( max( ta, tb ) - from, 16000.0 ), t = 0.0, thru = 1.0;
		for ( int i = 0; i < 20; i ++ ) {
			float a = float( i ) / 20.0, b = float( i + 1 ) / 20.0, t1 = span * b * b, dt = t1 - span * a * a;
			t = from + t1 - dt * ( 1.0 - dither );
			vec3 q = vec3( uEye.x + d.x * t, y0 + d.y * t + h2 * t * t, uEye.z + d.z * t );
			float z = ( q.y - k.x ) / ( k.y - k.x ), s = ( ice ? iceAt( q, z, dt ) : midAt( q, z, dt ) ) * k.w;
			if ( s <= 0.0 ) continue;
			// the sun comes through what hangs above
			vec4 e = exp( - ( 0.35 * s * dt + 0.8 * s * ( 1.0 - z ) * ( k.y - k.x ) / max( uLightDir.y, 0.15 ) ) * vec4( 1.0, 0.45, 0.2, 0.08 ) );
			float w = thru * ( 1.0 - exp( -s * dt ) );
			among += vec4( ( sun * dot( turns, e ) + uSky * 0.85 + uBounce * 0.1 ) * w, w );
			where += t * w;
			thru *= exp( -s * dt );
		}
		if ( among.a > 0.0 ) where /= among.a;
		if ( close >= 1.0 ) { at = among.a > 0.0 ? where : 1e9; return among; }
	}
	float m = ice ? highDeck( p ) : midDeck( p );
	if ( m <= 0.002 ) { if ( among.a > 0.0 ) at = where; return among * close; }
	float deep = ( k.y - k.x ) * k.w, sunward = m;
	if ( ! ice ) sunward = midDeck( p + uLightDir.xz * 260.0 );
	float tau = k.w * len * m;
	vec4 e = exp( - ( 0.35 * tau + 0.8 * deep * sunward / max( uLightDir.y, 0.15 ) ) * vec4( 1.0, 0.45, 0.2, 0.08 ) );
	float hide = 1.0 - exp( -tau );
	// ice is thin: the blue is seen through the thickest streak of it
	if ( ice ) hide *= mix( 1.0, uHighAt.w, uHighAt.z );
	// the last of it before it would end goes out
	hide *= 1.0 - smoothstep( REACH, REACH * 1.6, from );
	// crystals that thin pass the light on from one to the next: they are never grey
	if ( ice ) sun *= mix( 1.0, 1.35, uHighAt.z );
	if ( among.a > 0.0 ) at = mix( at, where, close );
	return mix( vec4( ( sun * dot( turns, e ) + uSky * 0.85 + uBounce * 0.1 ) * hide, hide ), among, close );
}

// The rain under the storms, seen from outside: grey columns from the cloud's floor to the ground, thick and thin
// side by side. What falls about the eye itself is the drops' and the haze's to show, so it begins a way off.
vec4 shafts( vec3 d, float y0, float h2, float dither, out float at ) {
	at = 1e9;
	if ( uStormAt.w < 0.5 || uStorm.z < 0.5 ) return vec4( 0.0 );
	float r0 = 1500.0, r1 = REACH, floor_ = crossing( y0, d.y, h2, uStorm.x ), ground = crossing( y0, d.y, h2, 0.0 );
	if ( y0 < uStorm.x ) { if ( floor_ > 0.0 ) r1 = min( r1, floor_ ); }
	else if ( floor_ > 0.0 ) r0 = max( r0, floor_ );
	else return vec4( 0.0 );
	if ( y0 > 0.0 && ground > 0.0 ) r1 = min( r1, ground );
	if ( r1 <= r0 ) return vec4( 0.0 );
	float grow = pow( r1 / r0, 1.0 / 16.0 ), t = r0, tau = 0.0, far = 0.0, thick = 0.0;
	vec3 glow = vec3( 0.0 );
	for ( int i = 0; i < 16; i ++ ) {
		float dt = t * ( grow - 1.0 ), m = t + dt * dither;
		vec2 p = uEye.xz + d.xz * m;
		float a = textureLod( tStorm, ( p - uStormAt.xy ) * uStormAt.z + 0.5, 0.0 ).a;
		if ( a > 0.004 ) {
			float y = y0 + d.y * m + h2 * m * m;
			// it falls in bundles a kilometre or so across, and trails a little downwind of them
			float bundle = textureLod( tField, ( p - uWind + uLean * ( uStorm.x - y ) * 0.6 ) / 21000.0, 0.0 ).g;
			float s = 0.0052 * a * ( 0.25 + 1.5 * smoothstep( 0.25, 0.75, bundle ) ) * smoothstep( 1500.0, 4500.0, m ) * dt;
			float w = exp( -tau ) * ( 1.0 - exp( -s ) );
			tau += s; far += m * w; thick += a * w;
			if ( uFlash.w > 0.0 ) { vec3 q = ( vec3( p.x, y, p.y ) - uFlash.xyz ) * 0.001; glow += w * vec3( 0.72, 0.8, 1.0 ) * uFlash.w * 2.0 / ( 1.0 + 1.3 * dot( q, q ) ); }
		}
		t += dt;
	}
	float hide = 1.0 - exp( -tau );
	if ( hide < 0.004 ) return vec4( 0.0 );
	at = far / hide;
	// day comes to it from the side only: the more falls, the more cloud stands over it
	vec3 c = uSky * mix( 0.62, 0.3, thick / hide ) + uBounce * 0.12 + uSun * max( uLightDir.y, 0.0 ) * 0.03;
	float keep = 1.0 - smoothstep( REACH * 0.7, REACH, at );
	return vec4( ( c * hide + glow ) * keep, hide * keep );
}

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
	float lowTop = hi;         // above it only storms stand
	if ( uStormAt.w > 0.5 ) { lo = min( lo, uStorm.x ); hi = max( hi, uStorm.y ); }
	bool marched = hi > lo;
	// the earth falls away: height along the ray is y + d.y t + h2 t^2
	float y0 = uEye.y - uGround, h2 = dot( d.xz, d.xz ) / EARTH2;
	float t0 = 0.0, t1 = REACH;
	if ( marched ) {
		float c = y0 - hi, q = d.y * d.y - 4.0 * h2 * c;
		if ( c < 0.0 ) t1 = min( t1, -2.0 * c / max( d.y + sqrt( q ), 1e-7 ) );
		else if ( q <= 0.0 || d.y >= 0.0 ) marched = false;
		else { t0 = 2.0 * c / ( -d.y + sqrt( q ) ); }
		c = y0 - lo; q = d.y * d.y - 4.0 * h2 * c;
		if ( c < 0.0 ) t0 = -2.0 * c / max( d.y + sqrt( q ), 1e-7 );
		else if ( d.y < 0.0 && q > 0.0 ) t1 = min( t1, 2.0 * c / ( -d.y + sqrt( q ) ) );
	}
	if ( t0 >= t1 || t0 > REACH ) marched = false;
	if ( ! marched ) t0 = t1 = 0.0;

	// each step a fixed share longer than the last, so that uSteps of them would end at t1: metres by the
	// eye, hundreds of metres at the horizon. Longer through clear air, shorter in cloud
	// (measured to where the low cloud ends: a storm above it is all big shapes, and has its own stride)
	float t2 = t1;
	if ( uStormAt.w > 0.5 && lowTop > 0.0 && y0 < lowTop ) { t2 = crossing( y0, d.y, h2, lowTop ); t2 = clamp( t2 < 0.0 ? t1 : t2, min( t0 + 3000.0, t1 ), t1 ); }
	float grow = pow( ( t2 + 400.0 ) / ( t0 + 400.0 ), 1.0 / float( uSteps ) ) - 1.0;
	float dither = fract( ign( gl_FragCoord.xy ) + uFrame * 0.61803399 );
	// (over the whole of a stride through clear air, 1.8 below: over less, some depths are never looked at, and
	// the rounded side of a cumulus comes out ruled with fine level lines)
	float t = t0 + ( t0 + 400.0 ) * grow * 1.8 * dither;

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
	// the thin decks are worked out once, and laid in when the march has come that far
	float midT = 1e9, highT = 1e9, rainT = 1e9;
	vec4 rain = shafts( d, y0, h2, dither, rainT );
	vec4 mid = uMid.z > 0.0 ? deck( uMid, false, d, y0, h2, turns, dither, midT ) : vec4( 0.0 );
	vec4 high = uHigh.z > 0.0 ? deck( uHigh, true, d, y0, h2, turns, dither, highT ) : vec4( 0.0 );
	float through = 1.0, sumT = 0.0, sumW = 0.0, start = -1.0, tau = 0.0;
	int found = 0;
	int most = uStormAt.w > 0.5 ? uSteps * 2 : uSteps + uSteps / 2;
	float leapt = 0.0;
	int creep = 0;
	for ( int i = 0; i < 220; i ++ ) {
		if ( i >= most || t >= t1 ) break;
		LAY( rain, rainT, t )
		LAY( mid, midT, t )
		LAY( high, highT, t )
		float dt = ( t + 400.0 ) * grow;
		vec3 p = uEye + d * t;
		p.y = y0 + d.y * t + h2 * t * t;
		bool aloft = p.y > lowTop;
		if ( aloft ) dt = max( dt, 160.0 + t * 0.011 );
		vec4 b = body( p );
		if ( b.x + b.y + b.w <= 0.0 ) {
			if ( creep > 0 ) { creep --; t += dt * 0.5; continue; }
			leapt = aloft ? dt * 1.9 : 0.0;
			t += dt * 1.8;
			continue;
		}
		// a long stride that ends in a storm may have gone past its edge
		if ( leapt > 0.0 ) { t -= leapt * 0.7; leapt = 0.0; creep = 4; continue; }
		float tall = bodyTall, above = bodyOver;
		dt *= 0.6;
		blunt = dt * 0.8;
		float s = density( p, b, t < 3500.0 ? 2 : t < 20000.0 ? 1 : 0 ), hung = hangs;
		if ( s > 1e-5 ) {
			// how much cloud between here and the sun: near looks close together, the last far off. Each
			// pixel looks at its own depths, or the few of them would show as steps. Every other sample: the
			// one between is a few tens of metres on, in the same shade
			if ( ( found ++ & 1 ) == 0 ) tau = 0.0;
			float u = 0.0, du = 30.0;
			for ( int k = 0; k < 8; k ++ ) {
				if ( k >= uLightSteps || ( found & 1 ) == 0 || tau > 14.0 ) break;
				vec3 l = p + uLightDir * ( u + du * dither );
				vec4 lb = body( l );
				if ( lb.x + lb.y + lb.w > 0.0 ) tau += density( l, lb, 0 ) * du;
				u += du; du *= 2.0;
			}
			// a low sun comes the long way through a sheet, farther than those steps reach (its thin rim has little there)
			if ( ( found & 1 ) == 1 && b.y > 0.0 ) tau += 0.5 * uSheet.w * uSheet.z * smoothstep( 0.0, 500.0, b.y ) * max( 0.0, uSheet.y - p.y - uLightDir.y * u ) / max( uLightDir.y, 0.05 );
			// and through what a tower has above that: in its middle only, its flanks are lit from the side
			float core = smoothstep( 720.0, 1000.0, b.x );
			float over = b.x > b.y && tall > 2500.0 ? 0.12 * core * uHeap.w * max( 0.0, tall * ( 1.0 - b.z ) - 900.0 ) : 0.0;
			vec4 e = exp( -( tau + over ) * vec4( 1.0, 0.45, 0.2, 0.08 ) );
			// light has not yet come round from the sides at a thin edge facing it (Schneider's "powder")
			float powder = 1.0 - 0.22 * exp( -tau * 2.0 - s * 90.0 ) * clamp( 0.5 - cosSun, 0.0, 1.0 );
			bool heaped = b.x + b.w >= b.y;
			float up = max( b.z, min( 1.0, b.w * 2.0 ) );
			// the sky's light comes from above and the sides and dies away inward; the ground's from below
			// (what comes down through a cloud goes as one over its depth, not as its exponent: so thick ones are
			// grey underneath, thin ones and rims bright)
			// a scrap has nothing solid above it either, whatever the map says stands here: they came out darker than the sky
			float solid = smoothstep( 0.0, 0.35, s / max( heaped ? uHeap.w : uSheet.w, 1e-5 ) );
			// (a deck in pieces is lit through its gaps, and beside them its middles look the darker)
			float down = 1.0 / ( 1.0 + ( heaped ? 0.2 : mix( 0.2, 0.42, uBroken ) ) * above * solid );
			// kilometres of storm overhead leave its base nearly black
			float gloom = heaped ? mix( 1.0, 0.14 + 0.86 * up, smoothstep( 2000.0, 7000.0, tall ) * core ) : 1.0;
			// its floor is no lid: shelves and rags of it hang lower than the rest, and the light from the sides finds the
			// hollows between them last
			float shelf = tall > 2500.0 ? mix( 1.0, mix( 0.4, 1.25, hung ), 1.0 - smoothstep( 0.05, 0.2, b.z ) ) : 1.0;
			vec3 c = uSun * uUnder * dot( turns, e ) * powder
				+ ( uSky * ( 0.2 + 0.85 * down ) + uSun * uUnder * max( uLightDir.y, 0.0 ) * 0.2 * down ) * gloom * shelf
				+ uBounce * ( 1.0 - up ) * 0.5 * shelf;
			// lightning, spread out by the cloud it is in: bright within a kilometre, a glimmer at five
			if ( uFlash.w > 0.0 ) { vec3 q = ( p - uFlash.xyz ) * 0.001; c += vec3( 0.72, 0.8, 1.0 ) * uFlash.w * 7.0 / ( 1.0 + 1.3 * dot( q, q ) ) * exp( -0.12 * length( q ) ); }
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
	LAY( rain, rainT, 1e8 )
	LAY( mid, midT, 1e8 )
	LAY( high, highT, 1e8 )
	if ( sumW < 1e-4 ) return;
	float mean = sumT / sumW;
	float hide = 1.0 - through;
	light *= hide / sumW;
	// the last of it before the edge of what is drawn goes into the horizon
	// (the haze lies low: a ray that climbs is soon out of it)
	float climb = max( abs( d.y ) * mean / 3000.0, 0.01 );
	float air = 1.0 - exp( -mean * ( 1.0 - exp( -climb ) ) / climb / ( uAirKm * 1000.0 ) );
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
${DECKS}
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
	float tau = 0.0, high = 0.0, dy = ( hi - lo ) / 12.0, floor_ = hi > lo ? lo : uHeap.x;
	// no edge is finer than a texel can carry: thin at its rim, as cloud is, and not cut out with scissors
	blunt = clamp( uShadeAt.w * ${(5 / SHADE_PX).toFixed(6)} / ( ( 1.0 - out_ ) * ( 1.0 - out_ ) ), 110.0, 500.0 );
	if ( uMid.z > 0.0 ) {
		float s = midDeck( at + l.xz / l.y * uMid.x ) * uMid.w * ( uMid.y - uMid.x );
		tau += s; high += s * uMid.x;
	}
	for ( int i = 0; i < 12; i ++ ) {
		if ( hi <= lo ) break;
		float y = lo + ( float( i ) + 0.5 ) * dy;
		vec3 p = vec3( at.x + l.x / l.y * y, y, at.y + l.z / l.y * y );
		vec4 b = body( p );
		if ( b.x + b.y <= 0.0 ) continue;
		float s = density( p, b, 0 ) * dy / l.y;
		tau += s; high += s * y;
	}
	// the storms, over what they add above the low cloud
	if ( uStormAt.w > 0.5 ) {
		float from = max( hi, uStorm.x );
		dy = ( uStorm.y - from ) / 8.0;
		for ( int i = 0; i < 8; i ++ ) {
			float y = from + ( float( i ) + 0.5 ) * dy;
			vec3 p = vec3( at.x + l.x / l.y * y, y, at.y + l.z / l.y * y );
			vec4 b = body( p );
			if ( b.x + b.w <= 0.0 ) continue;
			float s = density( p, b, 0 ) * dy / l.y;
			tau += s; high += s * y;
		}
	}
	// what cloud scatters it throws mostly onward: the light under a thin one is still the sun's
	gl_FragColor = vec4( exp( -0.6 * tau ), ( tau > 1e-3 ? high / tau : floor_ ) * 0.001, 0.0, 1.0 );
}
`

/** the shade with its edges run together a little: the sun is no point, and what passes a cloud's rim is scattered */
const SOFTEN = /* glsl */ `
uniform sampler2D tRough;
varying vec2 vUv;
void main() {
	vec2 p = vec2( 1.0 ) / vec2( textureSize( tRough, 0 ) );
	vec4 s = textureLod( tRough, vUv, 0.0 ) * 0.25;
	s += ( textureLod( tRough, vUv + p * vec2( 1.2, 0.0 ), 0.0 ) + textureLod( tRough, vUv - p * vec2( 1.2, 0.0 ), 0.0 ) + textureLod( tRough, vUv + p * vec2( 0.0, 1.2 ), 0.0 ) + textureLod( tRough, vUv - p * vec2( 0.0, 1.2 ), 0.0 ) ) * 0.125;
	s += ( textureLod( tRough, vUv + p * 1.2, 0.0 ) + textureLod( tRough, vUv - p * 1.2, 0.0 ) + textureLod( tRough, vUv + p * vec2( 1.2, -1.2 ), 0.0 ) + textureLod( tRough, vUv + p * vec2( -1.2, 1.2 ), 0.0 ) ) * 0.0625;
	gl_FragColor = s;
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
	// What is about, to hold the last picture to. Looked up round this very point and not round the traced texel it
	// falls in: that is the same for four of them, and while the weather turned, with all the picture held hard to
	// it, the sky over the horizon broke up into squares. Its mean and how far it strays, the near ones counting most,
	// and not its least and greatest: one odd texel moves those for all within reach of it, which is a square too
	vec2 px = 1.0 / vec2( most + 1 ), mid = among * px;
	vec4 mean = vec4( 0.0 ), square = vec4( 0.0 );
	float far = 0.0, farW = 0.0;
	for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
		vec2 c = mid + vec2( float( i ), float( j ) ) * px;
		vec4 v = textureLod( tNew, c, 0.0 );
		float w = ( i == 0 ? 0.5 : 0.25 ) * ( j == 0 ? 0.5 : 0.25 );
		mean += v * w; square += v * v * w;
		far += textureLod( tFar, c, 0.0 ).r * v.a; farW += v.a;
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
	vec4 room = sqrt( max( square - mean * mean, 0.0 ) ) * 1.6 + 0.004;
	vec4 old = clamp( textureLod( tOld, was, 0.0 ), mean - room, mean + room );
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
	// A ray that met no cloud this frame wrote no distance, though the built-up picture has cloud there still. Read as
	// one, that nothing is a cloud at the lens, and it came out as pale squares on an aircraft's wings: only those that met some count
	vec2 at = vUv * vec2( textureSize( tFar, 0 ) ) - 0.5, f = fract( at );
	ivec2 corner = ivec2( floor( at ) ), last = textureSize( tFar, 0 ) - 1;
	vec3 met = vec3( 0.0 );
	for ( int j = 0; j < 2; j ++ ) for ( int i = 0; i < 2; i ++ ) {
		vec2 d = texelFetch( tFar, clamp( corner + ivec2( i, j ), ivec2( 0 ), last ), 0 ).rg;
		if ( d.x > 0.0 ) met += vec3( d, 1.0 ) * ( ( i == 0 ? 1.0 - f.x : f.x ) * ( j == 0 ? 1.0 - f.y : f.y ) + 1e-3 );
	}
	// none of them did: some way off, which the ground is and what the player sits in is not
	vec2 stands = met.z > 0.0 ? met.xy / met.z * 1000.0 : vec2( 1500.0, 300.0 );
	// light dies away evenly from where the cloud starts, and does it over (mean - start)
	float part = 1.0 - exp( -max( dist - stands.y, 0.0 ) / max( stands.x - stands.y, 5.0 ) );
	float clear = 1.0 - cloud.a * part;
	// the mirrors come after this and go by the alpha (gloss.ts, streamMirror.ts): cloud hides them as well
	gl_FragColor = vec4( base.rgb * clear + cloud.rgb * part, 1.0 + ( base.a - 1.0 ) * clear );
}
`

const target = (count: number) => new THREE.WebGLRenderTarget(4, 4, { count, type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
const plain = (o: THREE.ShaderMaterialParameters) => new THREE.ShaderMaterial({ vertexShader: VERT, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...o })
/** the map of the storms: texels and metres a side */
const STORM_N = 256, STORM_M = 160_000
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
    uBroken: { value: 0 },
    uMid: { value: new THREE.Vector4() },
    uMidAt: { value: new THREE.Vector4() },
    uHigh: { value: new THREE.Vector4() },
    uHighAt: { value: new THREE.Vector4() },
    uHighWay: { value: new THREE.Vector2() },
    tStorm: { value: null as THREE.DataTexture | null },
    uStormAt: { value: new THREE.Vector4(0, 0, 1 / STORM_M, 0) },
    uStorm: { value: new THREE.Vector4() },
    uFlash: { value: new THREE.Vector4() },
    uGround: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uHeapLine: { value: 0 },
    uLean: { value: new THREE.Vector2() },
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
    uUnder: { value: 1 },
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
  private readonly soften: THREE.ShaderMaterial
  /** the shade being drawn, a band a frame, all of it for one place and one wind */
  private readonly rough = new THREE.WebGLRenderTarget(SHADE_PX, SHADE_PX, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
  private readonly roughWind = new THREE.Vector2()
  private readonly roughAt = new THREE.Vector2()
  private band = 0
  /** the middle of the one the materials read */
  private readonly shownAt = new THREE.Vector2()
  private readonly round: THREE.ShaderMaterial
  /** the clouds all round the eye, for whoever is not the main camera: mirrors, probes, the sky's light */
  private readonly panorama = target(1)
  private strip = -1
  private readonly quad: FullScreenQuad
  private readonly speed = new THREE.Vector2()
  private readonly midSpeed = new THREE.Vector2()
  private readonly highSpeed = new THREE.Vector2()
  private readonly storms = new Uint8Array(STORM_N * STORM_N * 4)
  private readonly shadeWind = new THREE.Vector2()
  private readonly windNow = new THREE.Vector2()
  private readonly lastEye = new THREE.Vector3()
  private readonly lastTurn = new THREE.Matrix4()
  private frame = 0
  private clock = -1
  private lowest = Infinity
  /** how far inside a heap the map must say, for a cover of so many sixty-fourths */
  private levels: Float32Array = new Float32Array(65)
  private worker: Worker | null = null
  private asked = false

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, sky: SkyUniforms) {
    // the farthest-and-start pair is measured, not coloured: two channels
    this.traced.textures[1].format = THREE.RGFormat
    const storms = new THREE.DataTexture(this.storms, STORM_N, STORM_N)
    storms.minFilter = storms.magFilter = THREE.LinearFilter
    storms.needsUpdate = true
    this.u.tStorm.value = storms
    this.trace = plain({ name: 'cloud-trace', uniforms: { ...this.u, uTable: sky.uTable, uTableMix: sky.uTableMix, uDip: sky.uDip, uZenith: sky.uZenith, uHorizon: sky.uHorizon, uSunDir: sky.uSunDir }, fragmentShader: TRACE })
    this.resolve = plain({ name: 'cloud-resolve', uniforms: this.u, fragmentShader: RESOLVE })
    this.shade = plain({ name: 'cloud-shade', uniforms: this.u, fragmentShader: SHADE })
    this.soften = plain({ name: 'cloud-shade-soft', uniforms: { tRough: { value: this.rough.texture } }, fragmentShader: SOFTEN })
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
    if (this.asked) return
    this.asked = true
    const made = (e: { data: { field: Float32Array; levels: Float32Array; detail: Uint8Array<ArrayBuffer>; shape: Uint8Array<ArrayBuffer> } }) => {
      const block = (data: Uint8Array<ArrayBuffer>, n: number, format: THREE.PixelFormat) => {
        const t = new THREE.Data3DTexture(data, n, n, n)
        t.format = format
        t.minFilter = t.magFilter = THREE.LinearFilter
        t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping
        t.unpackAlignment = 1
        t.needsUpdate = true
        return t
      }
      this.u.tShape.value = block(e.data.shape, SHAPE_N, THREE.RGFormat)
      this.u.tDetail.value = block(e.data.detail, DETAIL_N, THREE.RGBAFormat)
      const field = new THREE.DataTexture(Uint16Array.from(e.data.field, THREE.DataUtils.toHalfFloat), FIELD_N, FIELD_N, THREE.RGBAFormat, THREE.HalfFloatType)
      field.minFilter = field.magFilter = THREE.LinearFilter
      field.wrapS = field.wrapT = THREE.RepeatWrapping
      field.needsUpdate = true
      this.u.tField.value = field
      this.levels = e.data.levels
      this.line()
      this.ready = true
      this.worker?.terminate()
      this.worker = null
    }
    const typescript = () => {
      this.worker = new Worker(new URL('../weather/noise.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = made
      this.worker.onerror = (e) => { console.error('clouds: no noise', e.message); this.worker?.terminate() }
    }
    if (!rust) typescript()
    else void rust.then((core) => (core ? core.noise(SHAPE_N, DETAIL_N, FIELD_N, FIELD_M).then((data) => { made({ data: data as Parameters<typeof made>[0]['data'] }) }).catch(typescript) : typescript()))
  }

  /** the map's rim for this much cover */
  private line() {
    const i = this.u.uHeap.value.z * 64, a = Math.min(63, Math.floor(i))
    this.u.uHeapLine.value = this.levels[a] + (this.levels[a + 1] - this.levels[a]) * (i - a)
  }

  /** the weather round the eye */
  setAir(air: Air, cells: Cell[] = [], x = 0, z = 0) {
    const u = this.u
    const put = (l: CloudLayer, v: THREE.Vector4) => {
      if (l.cover > 0.01) v.set(l.base, Math.max(l.top, l.base + 50), Math.min(1, l.cover), l.extinction)
      else v.set(0, 0, 0, l.extinction)
    }
    put(air.heaps, u.uHeap.value)
    this.line()
    put(air.low, u.uSheet.value)
    put(air.mid, u.uMid.value)
    put(air.high, u.uHigh.value)
    u.uBroken.value = air.low.broken
    u.uMidAt.value.z = air.mid.broken
    u.uHighAt.value.z = air.high.broken
    u.uHighAt.value.w = T.CLOUD_CIRRUS
    // a whole deck up there hides the sun from the ones below: they are grey against it, not lit
    const veil = air.high
    u.uUnder.value = 1 - veil.cover * (1 - Math.exp(-0.25 * veil.extinction * (veil.top - veil.base) * (1 - 0.7 * veil.broken)))
    this.lowest = Math.min(...[air.heaps, air.low, air.mid, air.high].filter((l) => l.cover > 0.01).map((l) => l.base), ...cells.map((c) => c.base), Infinity)
    this.speed.set(...windAt(air, 1200))
    // it leans the way the wind quickens: its top was at the floor some minutes ago, and climbed at 3 m/s
    const over = windAt(air, air.heaps.base + 1200), under = windAt(air, air.heaps.base)
    u.uLean.value.set(over[0] - under[0], over[1] - under[1]).multiplyScalar(1 / 3).clampLength(0, 0.55)
    this.midSpeed.set(...windAt(air, air.mid.base))
    this.highSpeed.set(...windAt(air, air.high.base))
    // streaks lie along their wind. They are not swung round while anyone can see them
    if (u.uHighWay.value.lengthSq() < 0.5 || air.high.cover < 0.02) {
      u.uHighWay.value.copy(this.highSpeed).normalize()
      if (u.uHighWay.value.lengthSq() < 0.5) u.uHighWay.value.set(1, 0)
    }
    this.setCells(cells, x, z, windAt(air, 11_000))
  }

  /** the storms, on a map of their own: towers, and anvils blown out along the wind up there */
  private setCells(cells: Cell[], x: number, z: number, wind: [number, number]) {
    const u = this.u, at = u.uStormAt.value
    const some = cells.filter((c) => c.tower > 0.004 || c.anvil > 0.004)
    at.w = some.length ? 1 : 0
    if (!some.length) return
    const px = STORM_M / STORM_N, N = STORM_N, map = this.storms
    at.x = Math.round(x / px) * px
    at.y = Math.round(z / px) * px
    let base = Infinity, top = 0, wet = 0
    map.fill(0)
    const speed = Math.hypot(wind[0], wind[1]) || 1, wx = wind[0] / speed, wz = wind[1] / speed
    // one dome: 1 in the middle, 0 at the rim. Its height is written PUSH past that, or the rim would sink
    const PUSH = 5000
    const dome = (cx: number, cz: number, along: number, across: number, much: number, high: number, to: 0 | 2) => {
      const R = Math.ceil((Math.max(along, across) + PUSH) / px), ox = Math.round((cx - at.x) / px + N / 2 - 0.5), oz = Math.round((cz - at.y) / px + N / 2 - 0.5)
      for (let j = Math.max(0, oz - R); j <= Math.min(N - 1, oz + R); j++) for (let i = Math.max(0, ox - R); i <= Math.min(N - 1, ox + R); i++) {
        const dx = (i + 0.5 - N / 2) * px + at.x - cx, dz = (j + 0.5 - N / 2) * px + at.y - cz
        const u = dx * wx + dz * wz, w = dz * wx - dx * wz
        if ((u / (along + PUSH)) ** 2 + (w / (across + PUSH)) ** 2 > 1) continue
        const o = (j * N + i) * 4, v = Math.round(255 * much * Math.max(0, 1 - (u / along) ** 2 - (w / across) ** 2))
        if (!map[o + 1] || v > Math.max(map[o], map[o + 2])) map[o + 1] = high
        if (v > map[o + to]) map[o + to] = v
      }
    }
    for (const c of some) {
      base = Math.min(base, c.base); top = Math.max(top, c.top)
      const high = Math.min(255, Math.round((255 * c.top) / 18_000))
      if (c.anvil > 0.004) {
        const off = c.radius * 1.9 * c.anvil
        dome(c.x + wx * off, c.z + wz * off, c.radius * (1.2 + 2.8 * c.anvil), c.radius * (1.1 + 1.5 * c.anvil), c.anvil, high, 2)
      }
      if (c.tower > 0.004) dome(c.x, c.z, c.radius * 1.15, c.radius, c.tower, high, 0)
      // its rain, under the middle of it: how much light it takes grows slower than how much falls
      const much = Math.min(1, (c.rain / 120) ** 0.63), R = (c.radius * 0.9) / px, ox = (c.x - at.x) / px + N / 2 - 0.5, oz = (c.z - at.y) / px + N / 2 - 0.5
      if (much > 0.01) for (let j = Math.max(0, Math.ceil(oz - R)); j <= Math.min(N - 1, oz + R); j++) for (let i = Math.max(0, Math.ceil(ox - R)); i <= Math.min(N - 1, ox + R); i++) {
        const o = (j * N + i) * 4 + 3, v = Math.round(255 * much * Math.min(1, 1.8 * (1 - ((i - ox) ** 2 + (j - oz) ** 2) / R ** 2)))
        if (v > map[o]) { map[o] = v; wet = 1 }
      }
    }
    u.uStorm.value.set(base, top + 100, wet, 0)
    u.tStorm.value!.needsUpdate = true
  }

  /** lightning at a place, metres above the ground: the cloud about it lights up from inside */
  flash(x: number, height: number, z: number, bright: number) { this.u.uFlash.value.set(x, height, z, bright) }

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
    const m = this.u.uMidAt.value, h = this.u.uHighAt.value, way = this.u.uHighWay.value
    m.x = (m.x + this.midSpeed.x * dt) % FIELD_M
    m.y = (m.y + this.midSpeed.y * dt) % FIELD_M
    h.x = (h.x + (this.highSpeed.dot(way) * dt) / 60_000) % 1
    this.u.uRise.value = (this.u.uRise.value + dt * 0.8) % (SHAPE_M * 3)
    this.tellShade()
  }

  /** the shade's place under the sun and the wind, for every lit material (csm.ts) */
  private tellShade() {
    const at = cloudShadeUniforms.uCloudShadeAt.value, sun = cloudShadeUniforms.uCloudShadeSun.value
    const c = this.shownAt, w = this.u.uWind.value, l = this.u.uLightDir.value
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
    // (not whether the mesh is showing: a probe or a mirror has just drawn the scene without it)
    return this.on && this.ready && camera.position.y - this.ground > this.lowest - 100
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

    // the shade a band a frame, shown when it is whole (between, it is carried by the wind); the panorama a strip a frame
    const all = this.strip < 0 || jumped
    if (all) this.band = 0
    if (this.band === 0) { this.roughWind.copy(u.uWind.value); this.roughAt.set(u.uEye.value.x, u.uEye.value.z) }
    this.windNow.copy(u.uWind.value)
    u.uWind.value.copy(this.roughWind)
    u.uShadeAt.value.set(this.roughAt.x, this.roughAt.y, 0, SHADE_HALF)
    const deep = SHADE_PX / BANDS
    this.rough.scissorTest = !all
    this.rough.scissor.set(0, this.band * deep, SHADE_PX, deep)
    this.quad.material = this.shade
    renderer.setRenderTarget(this.rough)
    this.quad.render(renderer)
    u.uWind.value.copy(this.windNow)
    this.band = all ? 0 : (this.band + 1) % BANDS
    if (this.band === 0) {
      this.quad.material = this.soften
      renderer.setRenderTarget(cloudShade)
      this.quad.render(renderer)
      this.shownAt.copy(this.roughAt)
      this.shadeWind.copy(this.roughWind)
      this.tellShade()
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
