// Bounced light and ambient occlusion, from the frame itself.
//
// The sky lights everything as if nothing stood in its way: the inside of a wood, the road under a
// parked car and the wall beside a lawn all got the open sky's light and none of each other's.
// This looks, from every point on screen, along a few directions through the depth buffer: what it
// meets blocks that much sky (occlusion) and sends back the light it was itself showing (one
// bounce; and because what it was showing already had last frame's bounce in it, all of them).
//
// WHY IT FEEDS THE LIGHTING INSTEAD OF BEING LAID OVER THE PICTURE. The usual pass multiplies the
// finished frame, so it dirties surfaces in full sun and has to guess at albedo for the bounce.
// Here the result is read back by the materials, one frame late, through the reprojected world
// position (the replaced end of `lights_fragment_maps`): occlusion scales the sky's light only,
// and the bounce goes through the material's own colour like any other light.
//
//   trace      half resolution, N slices of a visibility bitmask (Therrien et al. 2023, "Screen
//              Space Indirect Lighting with Visibility Bitmask"): 32 sectors of the hemisphere
//              per slice, so a thin thing blocks only the sectors it covers
//   resolve    a 3x3 depth-aware blur, then a blend with the reprojected history, clamped to the
//              neighbourhood so a moving car does not drag its shade behind it
//   keep       into one fixed target, because the materials hold on to the texture they were given
import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js'

function makeTarget(): THREE.WebGLRenderTarget {
  const t = new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  t.textures[1].format = THREE.RedFormat
  t.textures[1].type = THREE.FloatType
  return t
}

/** What the materials read: rgb = bounced radiance, a = how much sky gets in; and the depth it was for. */
const kept = makeTarget()
for (const tex of kept.textures) {
  // three deep-clones a built-in material's uniforms, and refuses to clone a render target's
  // texture (it hands back null). Every material has to hold this very one.
  tex.isRenderTargetTexture = false
  tex.clone = () => tex
  // a target with two textures makes them by copying, which marks them for upload; there is nothing
  // to upload, and three would swap the texture being drawn into for an empty one
  tex.version = 0
}
const mat = new Float32Array(16)
const params = new Float32Array([0, 4, 4, 1])
const mover = new Float32Array(4), moved = new Float32Array(3)
const uniforms = {
  uGiMap: { value: kept.textures[0] },
  uGiDepth: { value: kept.textures[1] },
  /** world to clip, for the frame the map was made from */
  uGiMat: { value: mat },
  /** x = on, yz = size in texels, w = bounce strength */
  uGiParams: { value: params },
  /** xyz the middle of what the player moves, w how far round it its shade reaches */
  uGiMover: { value: mover },
  /** how far it went since the map was made */
  uGiMoved: { value: moved },
}
const GI_MOVED = /* glsl */ `
uniform vec4 uGiMover;
uniform vec3 uGiMoved;
// where this was, seen from what moves: the shade under a car goes with the car
vec3 giWas( vec3 wp ) {
	float r = uGiMover.w;
	return r > 0.0 ? wp - uGiMoved * ( 1.0 - smoothstep( r * 0.6, r, distance( wp, uGiMover.xyz ) ) ) : wp;
}
`
const at = new THREE.Vector3(), before = new THREE.Vector3()
let known = false
/**
 * WHAT THE PLAYER IS IN, once a frame before it is drawn. The materials read this map a frame late, by where they stood
 * then. That is right for the world and wrong for what goes through it: the dark under a car at 90 m/s was laid a metre and
 * a half behind it and the car itself was lit by the open road's share, a ghost that followed it about (Rich, 2026-12-28).
 * So near the thing that moves the map is read where that spot was BESIDE IT. `reach` metres; null: nothing moves.
 */
export function giMover(p: THREE.Vector3 | null, reach: number): void {
  if (!p) { known = false; mover[3] = 0; return }
  at.copy(p)
  const far = !known || at.distanceTo(before) > 12
  mover[0] = p.x; mover[1] = p.y; mover[2] = p.z; mover[3] = far ? 0 : reach
  moved[0] = p.x - before.x; moved[1] = p.y - before.y; moved[2] = p.z - before.z
  if (!known) before.copy(p)
  known = true
}

const GI_PARS = /* glsl */ `
uniform sampler2D uGiMap;
uniform highp sampler2D uGiDepth;
uniform mat4 uGiMat;
uniform vec4 uGiParams;
${GI_MOVED}
vec4 giAt( vec3 viewPos ) {
	vec4 open = vec4( 0.0, 0.0, 0.0, 1.0 );
	if ( uGiParams.x < 0.5 ) return open;
	vec3 wp = ( ( vec4( viewPos, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
	vec4 clip = uGiMat * vec4( giWas( wp ), 1.0 );
	if ( clip.w < 0.1 ) return open;
	vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
	vec2 rim = min( uv, 1.0 - uv );
	float inside = min( rim.x, rim.y );
	if ( inside <= 0.0 ) return open;
	// four neighbours, each trusted as far as its depth agrees
	vec2 px = uv * uGiParams.yz - 0.5;
	ivec2 b = ivec2( floor( px ) );
	vec2 f = px - vec2( b );
	ivec2 hi = ivec2( uGiParams.yz ) - 1;
	vec4 sum = vec4( 0.0 );
	float w = 0.0;
	for ( int k = 0; k < 4; k ++ ) {
		ivec2 o = ivec2( k & 1, k >> 1 );
		ivec2 c = clamp( b + o, ivec2( 0 ), hi );
		vec2 bw = mix( 1.0 - f, f, vec2( o ) );
		float d = texelFetch( uGiDepth, c, 0 ).r;
		float e = abs( d - clip.w ) / ( 0.02 * clip.w + 0.05 );
		float q = ( bw.x * bw.y + 0.01 ) * exp( - e * e );
		sum += texelFetch( uGiMap, c, 0 ) * q;
		w += q;
	}
	if ( w < 1e-4 ) return open;
	return mix( open, sum / w, smoothstep( 0.0, 0.02, inside ) * smoothstep( 1e-4, 2e-3, w ) );
}
`

let installed = false
export function installGiChunks(): void {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk as unknown as Record<string, string>
  C.lights_pars_begin += GI_PARS
  C.lights_fragment_maps += /* glsl */ `
#if defined( RE_IndirectDiffuse )
{
	vec4 gi = giAt( geometryPosition );
	irradiance = irradiance * gi.a + gi.rgb * PI * uGiParams.w;
	// THE LIGHT IN THE SHADE. The sky image is the dome alone, and a clear dome is far bluer than what
	// falls in a real street, where half the light has come off sunlit walls, cloud and haze. An
	// eye (and any camera) also balances for it: unweighted, asphalt in shade came out navy.
	iblIrradiance = mix( iblIrradiance, vec3( dot( iblIrradiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.66 ) * 1.2;
	iblIrradiance *= gi.a;
	#if defined( RE_IndirectSpecular )
		// grit shadows itself: at a grazing sun three's lobe has asphalt and lawns shining like sand
		reflectedLight.directSpecular *= 1.0 - 0.6 * smoothstep( 0.55, 0.9, material.roughness );
		// a rough surface gathers its reflection from the same mixed light; a mirror keeps its blue sky
		radiance = mix( radiance, vec3( dot( radiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.66 * smoothstep( 0.3, 0.75, material.roughness ) );
		// a mirror sees past the occluder more often than not; a matte surface does not
		radiance *= mix( 1.0, gi.a, 0.75 );
	#endif
}
#endif
`
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) if (lib[k]?.uniforms) Object.assign(lib[k].uniforms!, uniforms)
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`

const COMMON = /* glsl */ `
#include <packing>
precision highp sampler2D;
uniform highp sampler2D tDepth;
uniform vec2 uProj;
uniform float uNear;
uniform float uFar;
float viewZ( vec2 uv ) { return perspectiveDepthToViewZ( texture2D( tDepth, uv ).x, uNear, uFar ); }
vec3 viewPos( vec2 uv ) {
	float z = viewZ( uv );
	vec2 n = uv * 2.0 - 1.0;
	return vec3( n.x * - z / uProj.x, n.y * - z / uProj.y, z );
}
`

const TRACE = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform vec2 uSize;
uniform float uFrame;
uniform float uRadius;
uniform int uSlices;
uniform int uSteps;
varying vec2 vUv;
layout( location = 1 ) out highp float outDepth;

#define SECTORS 32.0
int bits( uint v ) {
	v = v - ( ( v >> 1u ) & 0x55555555u );
	v = ( v & 0x33333333u ) + ( ( v >> 2u ) & 0x33333333u );
	return int( ( ( ( v + ( v >> 4u ) ) & 0x0F0F0F0Fu ) * 0x01010101u ) >> 24u );
}
uint span( float lo, float hi ) {
	uint a = uint( clamp( floor( lo * SECTORS + 0.5 ), 0.0, SECTORS ) );
	uint n = uint( clamp( floor( ( hi - lo ) * SECTORS + 0.5 ), 0.0, SECTORS ) );
	if ( n == 0u || a >= 32u ) return 0u;
	uint m = n >= 32u ? 0xFFFFFFFFu : ( ( 1u << n ) - 1u );
	return m << a;
}
float ign( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
float facos( float x ) { return acos( clamp( x, - 1.0, 1.0 ) ); }

void main() {
	vec3 P = viewPos( vUv );
	outDepth = - P.z;
	if ( - P.z > uFar * 0.5 || - P.z > 1500.0 ) { gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 ); outDepth = 1e6; return; }
	vec2 px = 1.0 / uSize;
	vec3 r = viewPos( vUv + vec2( px.x, 0.0 ) ) - P, l = P - viewPos( vUv - vec2( px.x, 0.0 ) );
	vec3 u = viewPos( vUv + vec2( 0.0, px.y ) ) - P, d = P - viewPos( vUv - vec2( 0.0, px.y ) );
	vec3 dx = abs( r.z ) < abs( l.z ) ? r : l;
	vec3 dy = abs( u.z ) < abs( d.z ) ? u : d;
	vec3 N = normalize( cross( dx, dy ) );
	vec3 V = normalize( - P );
	if ( dot( N, V ) < 0.0 ) N = - N;
	// lift off the surface, or a grazing plane occludes itself through the depth's rounding
	P += N * ( 0.004 * - P.z + 0.01 );
	// the reach grows with distance: near a kerb it is the kerb, a street away it is the houses
	float radius = uRadius * ( 1.0 + - P.z * 0.03 );
	float reach = min( 0.42, radius * uProj.y * 0.5 / - P.z );
	float thick = 0.35 + 0.012 * - P.z;
	vec2 aspect = vec2( uSize.y / uSize.x, 1.0 );
	float n1 = ign( gl_FragCoord.xy + 5.588238 * uFrame );
	float n2 = ign( gl_FragCoord.yx + 5.588238 * uFrame + 31.7 );
	float open = 0.0;
	vec3 light = vec3( 0.0 );
	for ( int s = 0; s < 4; s ++ ) {
		if ( s >= uSlices ) break;
		float phi = ( float( s ) + n1 ) * PI / float( uSlices );
		vec2 om = vec2( cos( phi ), sin( phi ) );
		vec3 dir = vec3( om, 0.0 );
		vec3 orth = dir - dot( dir, V ) * V;
		vec3 axis = normalize( cross( dir, V ) );
		vec3 pn = N - axis * dot( N, axis );
		float pl = length( pn );
		float n = sign( dot( orth, pn ) ) * facos( dot( pn, V ) / max( pl, 1e-4 ) );
		uint seen = 0u;
		for ( int side = 0; side < 2; side ++ ) {
			float sg = side == 0 ? 1.0 : - 1.0;
			for ( int i = 0; i < 12; i ++ ) {
				if ( i >= uSteps ) break;
				float t = ( float( i ) + n2 ) / float( uSteps );
				vec2 off = om * sg * aspect * reach * t * t;
				off += sign( off ) * px * 1.0;
				vec2 uv = vUv + off;
				if ( uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0 ) break;
				vec3 S = viewPos( uv );
				if ( - S.z > 1500.0 ) continue;
				vec3 D = S - P;
				float len = length( D );
				if ( len > radius * 2.5 ) continue;
				vec3 L = D / max( len, 1e-4 );
				vec2 fb = vec2( facos( dot( L, V ) ), facos( dot( normalize( D - V * thick ), V ) ) );
				fb = clamp( ( sg * fb - n + HALF_PI ) / PI, 0.0, 1.0 );
				if ( fb.x > fb.y ) fb = fb.yx;
				uint m = span( fb.x, fb.y );
				uint fresh = m & ~ seen;
				if ( fresh != 0u ) {
					vec3 c = min( texture2D( tColor, uv ).rgb, vec3( 4.0 ) );
					// one bad pixel must stay one bad pixel: read as light it would spread over the frame
					if ( any( isnan( c ) ) || any( isinf( c ) ) ) c = vec3( 0.0 );
					light += c * ( float( bits( fresh ) ) / SECTORS ) * max( dot( N, L ), 0.0 );
				}
				seen |= m;
			}
		}
		open += 1.0 - float( bits( seen ) ) / SECTORS;
	}
	open /= float( uSlices );
	// a hemisphere full of one colour, weighed by the cosine over even sectors, sums to 2 / pi of it
	light *= 1.5708 / float( uSlices );
	if ( ! ( open >= 0.0 && open <= 1.0 ) || ! ( light.r + light.g + light.b < 1e4 ) ) { open = 1.0; light = vec3( 0.0 ); }
	gl_FragColor = vec4( light, open );
}
`

const RESOLVE = /* glsl */ `
precision highp sampler2D;
uniform sampler2D tNew;
uniform highp sampler2D tNewDepth;
uniform sampler2D tOld;
uniform highp sampler2D tOldDepth;
uniform vec2 uSize;
uniform vec2 uProj;
uniform mat4 uCamWorld;
uniform mat4 uOldMat;
uniform float uBlend;
${GI_MOVED}
varying vec2 vUv;
layout( location = 1 ) out highp float outDepth;
void main() {
	ivec2 p = ivec2( gl_FragCoord.xy );
	ivec2 hi = ivec2( uSize ) - 1;
	float z = texelFetch( tNewDepth, p, 0 ).r;
	outDepth = z;
	if ( z > 1e5 ) { gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 ); return; }
	vec4 sum = vec4( 0.0 ), sq = vec4( 0.0 );
	float w = 0.0;
	for ( int y = - 2; y <= 2; y ++ ) for ( int x = - 2; x <= 2; x ++ ) {
		ivec2 q = clamp( p + ivec2( x, y ), ivec2( 0 ), hi );
		float e = abs( texelFetch( tNewDepth, q, 0 ).r - z ) / ( 0.03 * z + 0.05 );
		float k = exp( - e * e - float( x * x + y * y ) * 0.18 );
		vec4 c = texelFetch( tNew, q, 0 );
		sum += c * k; sq += c * c * k; w += k;
	}
	vec4 mean = sum / w;
	vec4 dev = sqrt( max( sq / w - mean * mean, vec4( 0.0 ) ) );
	vec4 res = mean;
	vec2 n = vUv * 2.0 - 1.0;
	vec4 wp = uCamWorld * vec4( n.x * z / uProj.x, n.y * z / uProj.y, - z, 1.0 );
	vec4 clip = uOldMat * vec4( giWas( wp.xyz ), 1.0 );
	if ( uBlend < 1.0 && clip.w > 0.1 ) {
		vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
		if ( all( greaterThan( uv, vec2( 0.0 ) ) ) && all( lessThan( uv, vec2( 1.0 ) ) ) ) {
			ivec2 o = clamp( ivec2( uv * uSize ), ivec2( 0 ), hi );
			float od = texelFetch( tOldDepth, o, 0 ).r;
			if ( abs( od - clip.w ) < 0.04 * clip.w + 0.1 ) {
				vec4 old = clamp( texelFetch( tOld, o, 0 ), mean - dev * 1.25 - 0.01, mean + dev * 1.25 + 0.01 );
				if ( any( isnan( old ) ) ) old = mean;
				res = mix( old, mean, uBlend );
			}
		}
	}
	gl_FragColor = max( res, vec4( 0.0 ) );
}
`

const KEEP = /* glsl */ `
precision highp sampler2D;
uniform sampler2D tNew;
uniform highp sampler2D tNewDepth;
layout( location = 1 ) out highp float outDepth;
void main() {
	ivec2 p = ivec2( gl_FragCoord.xy );
	outDepth = texelFetch( tNewDepth, p, 0 ).r;
	gl_FragColor = texelFetch( tNew, p, 0 );
}
`

export class GiPass extends Pass {
  settings = { scale: 0.5, slices: 2, steps: 6, radius: 3, bounce: 1 }
  private readonly traced = makeTarget()
  private readonly resolved = makeTarget()
  private readonly trace: THREE.ShaderMaterial
  private readonly resolve: THREE.ShaderMaterial
  private readonly keep: THREE.ShaderMaterial
  private readonly quad = new FullScreenQuad()
  private readonly getCamera: () => THREE.PerspectiveCamera
  private w = 1
  private h = 1
  private frame = 0
  private fresh = true
  private readonly oldMat = new THREE.Matrix4()

  constructor(getCamera: () => THREE.PerspectiveCamera) {
    super()
    this.getCamera = getCamera
    this.needsSwap = false
    const m = (name: string, fragmentShader: string, u: Record<string, unknown>) =>
      new THREE.ShaderMaterial({ name, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: Object.fromEntries(Object.entries(u).map(([k, value]) => [k, { value }])) })
    const lens = { tDepth: null, uProj: new THREE.Vector2(), uNear: 0.5, uFar: 1000 }
    this.trace = m('gi-trace', `#define HALF_PI 1.5707963\n#ifndef PI\n#define PI 3.14159265\n#endif\n${TRACE}`, { ...lens, tColor: null, uSize: new THREE.Vector2(), uFrame: 0, uRadius: 3, uSlices: 2, uSteps: 6 })
    this.resolve = m('gi-resolve', RESOLVE, { tNew: this.traced.textures[0], tNewDepth: this.traced.textures[1], tOld: kept.textures[0], tOldDepth: kept.textures[1], uSize: new THREE.Vector2(), uProj: new THREE.Vector2(), uCamWorld: new THREE.Matrix4(), uOldMat: this.oldMat, uBlend: 1, uGiMover: mover, uGiMoved: moved })
    this.keep = m('gi-keep', KEEP, { tNew: this.resolved.textures[0], tNewDepth: this.resolved.textures[1] })
  }

  setSize(width: number, height: number) {
    this.w = Math.max(1, width)
    this.h = Math.max(1, height)
  }

  render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const depth = read.depthTexture
    if (!depth || renderer.capabilities.logarithmicDepthBuffer) { params[0] = 0; return }
    const s = this.settings
    const w = Math.max(1, Math.round(this.w * s.scale)), h = Math.max(1, Math.round(this.h * s.scale))
    if (kept.width !== w || kept.height !== h || this.traced.width !== w || this.traced.height !== h) {
      kept.setSize(w, h); this.traced.setSize(w, h); this.resolved.setSize(w, h)
      this.fresh = true
    }
    const cam = this.getCamera()
    const px = cam.projectionMatrix.elements[0], py = cam.projectionMatrix.elements[5]
    const prev = renderer.getRenderTarget()
    const auto = renderer.autoClear
    renderer.autoClear = false
    const t = this.trace.uniforms
    t.tColor.value = read.texture
    t.tDepth.value = depth
    t.uProj.value.set(px, py)
    t.uNear.value = cam.near
    t.uFar.value = cam.far
    t.uSize.value.set(w, h)
    t.uFrame.value = this.frame++ % 64
    t.uRadius.value = s.radius
    t.uSlices.value = Math.max(1, Math.min(4, Math.round(s.slices)))
    t.uSteps.value = Math.max(2, Math.min(12, Math.round(s.steps)))
    this.quad.material = this.trace
    renderer.setRenderTarget(this.traced)
    this.quad.render(renderer)

    const r = this.resolve.uniforms
    r.uSize.value.set(w, h)
    r.uProj.value.set(px, py)
    r.uCamWorld.value.copy(cam.matrixWorld)
    r.uBlend.value = this.fresh ? 1 : 0.12
    this.quad.material = this.resolve
    renderer.setRenderTarget(this.resolved)
    this.quad.render(renderer)

    this.quad.material = this.keep
    renderer.setRenderTarget(kept)
    this.quad.render(renderer)
    renderer.setRenderTarget(prev)
    renderer.autoClear = auto

    this.oldMat.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    this.oldMat.toArray(mat)
    if (known) before.copy(at)
    params[0] = 1
    params[1] = w
    params[2] = h
    params[3] = s.bounce
    this.fresh = false
  }

  /** out of the chain, for now: the materials read no map, and the next frame it is back owes nothing to the last */
  off() {
    params[0] = 0
    this.fresh = true
  }

  dispose() {
    params[0] = 0
    this.traced.dispose(); this.resolved.dispose()
    this.trace.dispose(); this.resolve.dispose(); this.keep.dispose()
    this.quad.dispose()
  }
}
