// The sun's shadow, in cascades.
//
// One 2048 map over 110 m gave a 5 cm texel under the wheels and nothing at all past the next
// house: a wood 200 m off stood in full sun, which is most of why the distance looked like a
// cut-out. Four boxes around the eye share one atlas instead, each about four times the last, so
// the texel is centimetres at the kerb and the far tree line still shades the field in front.
//
// ONE LIGHT, ONE MAP. three has no cascades in its WebGL renderer, and the usual recipe (a light
// per cascade) costs a texture unit and a varying each. Here `renderer.shadowMap.render` is
// wrapped: for the sun it runs once per cascade, each time into its own tile of the same map (the
// render target's scissor keeps three's clear inside the tile). The receiving side is one replaced
// call in `lights_fragment_begin`, so every lit material gets it, and picks its cascade per pixel
// from the world position; nothing is interpolated and no varying is spent.
//
// THE FAR ONES ARE CACHED. A box 200 m across does not change visibly in a sixtieth of a second:
// the outer cascades are redrawn every few frames, a different one each time, and each keeps the
// matrix it was drawn with, so a stale map is still a correct one.
//
// Shaders that light themselves (grass, cards) take CSM_PARS and `csmUniforms` and call
// `csmSun(map, worldPos, worldNormal)`.
import * as THREE from 'three'

export const CASCADES = 4

const mat = new Float32Array(CASCADES * 16)
const info = new Float32Array(CASCADES * 4)
const params = new Float32Array([0, 1, 0, 0])
/** shared by reference (typed arrays): uCsmInfo = metres per texel, depth per metre, 0, 0 */
export const csmUniforms = {
  uCsmMat: { value: mat },
  uCsmInfo: { value: info },
  /** x = cascades in use, y = strength, z = tile size in texels, w = sun up (0..1) */
  uCsmParams: { value: params },
}

/** where the sun's height stops counting, for a shadow's length */
export const LOW_SUN = 0.07
/** metres from the eye to half way out on the cloud shade's square; the horizon is its edge */
export const SHADE_HALF = 7000
/**
 * What the clouds leave of the sun (visuals/clouds.ts draws it): x how much comes through, y how high in km the
 * cloud that stops it stands. One texture unit in every lit material; the ground uses 15 of the 16 with it.
 */
export const SHADE_PX = 512
export const cloudShade = new THREE.WebGLRenderTarget(SHADE_PX, SHADE_PX, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
{
  // three deep-clones a built-in material's uniforms: every one has to hold this very texture (see ssgi.ts)
  const tex = cloudShade.texture
  tex.isRenderTargetTexture = false
  tex.clone = () => tex
  tex.version = 0
}
export const cloudShadeUniforms = {
  uCloudShade: { value: cloudShade.texture },
  /** xy the middle of the square in the world, z the ground's height, w 1 when there is cloud */
  uCloudShadeAt: { value: new Float32Array(4) },
  /** metres a shadow falls away for each metre of height, x and z */
  uCloudShadeSun: { value: new Float32Array(2) },
}

/** Needs `precision highp sampler2DShadow` (three's prefix has it). World space throughout. */
export const CSM_PARS = /* glsl */ `
#ifndef CSM_PARS
#define CSM_PARS
uniform mat4 uCsmMat[ ${CASCADES} ];
uniform vec4 uCsmInfo[ ${CASCADES} ];
uniform vec4 uCsmParams;
uniform highp sampler2D uCloudShade;
uniform vec4 uCloudShadeAt;
uniform vec2 uCloudShadeSun;
// how much of the sun the clouds let through to here; all of it above them
float cloudSun( vec3 wp ) {
	if ( uCloudShadeAt.w < 0.5 ) return 1.0;
	float up = wp.y - uCloudShadeAt.z;
	vec2 d = wp.xz - uCloudShadeSun * up - uCloudShadeAt.xy;
	// a cubic through its texels, in four taps: straight between them, a shadow's edge is a flight of steps from the air
	vec2 px = ( d / ( length( d ) + ${SHADE_HALF.toFixed(1)} ) * 0.5 + 0.5 ) * ${SHADE_PX.toFixed(1)} - 0.5, i = floor( px ), f = px - i, g = 1.0 - f;
	vec2 w0 = g * g * g / 6.0, w3 = f * f * f / 6.0, w1 = 2.0 / 3.0 - f * f * ( 1.0 - 0.5 * f ), a = w0 + w1, b = 1.0 - a;
	vec4 at = vec4( i - 0.5 + w1 / a, i + 1.5 + w3 / b ) / ${SHADE_PX.toFixed(1)};
	vec2 s = a.y * ( a.x * textureLod( uCloudShade, at.xy, 0.0 ).rg + b.x * textureLod( uCloudShade, at.zy, 0.0 ).rg )
		+ b.y * ( a.x * textureLod( uCloudShade, at.xw, 0.0 ).rg + b.x * textureLod( uCloudShade, at.zw, 0.0 ).rg );
	return mix( s.x, 1.0, smoothstep( -0.3, 0.3, up * 0.001 - s.y ) );
}
// a 5x5 tent from nine bilinear taps (Castano, "Shadow Mapping Summary"): smooth, and with no
// noise in it, because there is no temporal filter here to hide any
float csmTent( sampler2DShadow map, vec2 uv, float z, float tile ) {
	float size = tile * 2.0;
	vec2 px = uv * size;
	vec2 base = floor( px + 0.5 );
	vec2 st = px + 0.5 - base;
	base = ( base - 0.5 ) / size;
	vec2 uw0 = 4.0 - 3.0 * st;
	vec2 uw1 = vec2( 7.0 );
	vec2 uw2 = 1.0 + 3.0 * st;
	vec2 u0 = ( ( 3.0 - 2.0 * st ) / uw0 - 2.0 ) / size;
	vec2 u1 = ( ( 3.0 + st ) / uw1 ) / size;
	vec2 u2 = ( st / uw2 + 2.0 ) / size;
	float s = 0.0;
	s += uw0.x * uw0.y * texture( map, vec3( base + vec2( u0.x, u0.y ), z ) );
	s += uw1.x * uw0.y * texture( map, vec3( base + vec2( u1.x, u0.y ), z ) );
	s += uw2.x * uw0.y * texture( map, vec3( base + vec2( u2.x, u0.y ), z ) );
	s += uw0.x * uw1.y * texture( map, vec3( base + vec2( u0.x, u1.y ), z ) );
	s += uw1.x * uw1.y * texture( map, vec3( base + vec2( u1.x, u1.y ), z ) );
	s += uw2.x * uw1.y * texture( map, vec3( base + vec2( u2.x, u1.y ), z ) );
	s += uw0.x * uw2.y * texture( map, vec3( base + vec2( u0.x, u2.y ), z ) );
	s += uw1.x * uw2.y * texture( map, vec3( base + vec2( u1.x, u2.y ), z ) );
	s += uw2.x * uw2.y * texture( map, vec3( base + vec2( u2.x, u2.y ), z ) );
	return s / 144.0;
}
// how far inside cascade c the point is: > 0 inside, 1 at a tenth of the box from the edge
float csmInside( int c, vec3 wp, out vec3 p ) {
	p = ( uCsmMat[ c ] * vec4( wp, 1.0 ) ).xyz;
	vec2 tile = vec2( float( c % 2 ), float( c / 2 ) ) * 0.5;
	vec2 l = abs( ( p.xy - tile ) * 2.0 - 0.5 );
	float edge = 0.5 - max( l.x, l.y ) - 4.0 / uCsmParams.z;
	return ( p.z >= 0.0 && p.z <= 1.0 ) ? edge * 10.0 : -1.0;
}
float csmTap( sampler2DShadow map, int c, vec3 wp, vec3 n, vec3 l ) {
	// step off the surface by a texel or so along its normal, more as the light grazes it
	float nl = clamp( dot( n, l ), 0.0, 1.0 );
	float off = uCsmInfo[ c ].x * ( 0.6 + 2.0 * sqrt( 1.0 - nl * nl ) );
	vec3 p = ( uCsmMat[ c ] * vec4( wp + n * off, 1.0 ) ).xyz;
	float bias = uCsmInfo[ c ].y * uCsmInfo[ c ].x * 0.75;
	#ifdef USE_REVERSED_DEPTH_BUFFER
		return csmTent( map, p.xy, p.z + bias, uCsmParams.z );
	#else
		return csmTent( map, p.xy, p.z - bias, uCsmParams.z );
	#endif
}
float csmSun( sampler2DShadow map, vec3 wp, vec3 n, vec3 l ) {
	float cloud = cloudSun( wp );
	int count = int( uCsmParams.x );
	if ( count == 0 ) return cloud;
	for ( int c = 0; c < ${CASCADES}; c ++ ) {
		if ( c >= count ) break;
		vec3 p;
		float inside = csmInside( c, wp, p );
		if ( inside <= 0.0 ) continue;
		float s = csmTap( map, c, wp, n, l );
		if ( inside < 1.0 ) {
			float next = 1.0;
			vec3 q;
			if ( c + 1 < count && csmInside( c + 1, wp, q ) > 0.0 ) next = csmTap( map, c + 1, wp, n, l );
			s = mix( next, s, inside );
		}
		return mix( 1.0, s, uCsmParams.y ) * cloud;
	}
	return cloud;
}
#endif
`

let installed = false
/** Swap the directional shadow lookup in three's own chunks. Before the first program is built. */
export function installCascadeChunks(): void {
  if (installed) return
  installed = true
  const C = THREE.ShaderChunk as unknown as Record<string, string>
  C.shadowmap_pars_fragment += `\n#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0\n${CSM_PARS}\n#endif\n`
  const from = '( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )'
  if (!C.lights_fragment_begin.includes(from)) throw new Error('csm: three changed lights_fragment_begin')
  C.lights_fragment_begin = C.lights_fragment_begin.replace(from,
    // every lit surface receives: the flag on the mesh was set by a walk that ran before most of the
    // world had streamed in, and the buildings had never been in a shadow at all
    'directLight.visible ? csmSun( directionalShadowMap[ i ], ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz, ( vec4( nonPerturbedNormal, 0.0 ) * viewMatrix ).xyz, ( vec4( directLight.direction, 0.0 ) * viewMatrix ).xyz )')
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms?: Record<string, unknown> }>
  for (const k of Object.keys(lib)) if (lib[k]?.uniforms) Object.assign(lib[k].uniforms!, csmUniforms, cloudShadeUniforms)
}

export interface CascadeSettings {
  /** 1 to 4 */
  count: number
  /** texels along one tile's side; the atlas is twice this */
  tile: number
  /** the first box's half-width in metres, and how much wider each next one is */
  near: number
  ratio: number
  strength: number
}

export class SunCascades {
  readonly settings: CascadeSettings = { count: 4, tile: 2048, near: 16, ratio: 4, strength: 1 }
  /** toward the sun */
  readonly dir = new THREE.Vector3(0, 1, 0)
  /** cascades drawn in the last frame, for the readout */
  drawn = 0
  private frame = 0
  private stale = true
  private readonly sun: THREE.DirectionalLight
  private readonly lastDir = new THREE.Vector3()
  private readonly fwd = new THREE.Vector3()
  private readonly centre = new THREE.Vector3()
  private readonly basis = new THREE.Matrix4()
  private readonly inv = new THREE.Matrix4()
  private readonly m = new THREE.Matrix4()

  constructor(renderer: THREE.WebGLRenderer, sun: THREE.DirectionalLight, main: THREE.Camera) {
    this.sun = sun
    const shadow = sun.shadow as THREE.DirectionalLightShadow & { _frameExtents: THREE.Vector2; _viewports: THREE.Vector4[] }
    shadow._frameExtents.set(2, 2)
    shadow.mapSize.set(this.settings.tile, this.settings.tile)
    const map = renderer.shadowMap as unknown as { render: (l: THREE.Light[], s: THREE.Scene, c: THREE.Camera) => void; autoUpdate: boolean; needsUpdate: boolean; enabled: boolean }
    const draw = map.render.bind(map)
    map.render = (lights, scene, camera) => {
      if (!map.enabled || (!map.autoUpdate && !map.needsUpdate)) return
      const rest = lights.filter((l) => l !== sun)
      if (rest.length) draw(rest, scene, camera)
      if (rest.length === lights.length) return
      // a probe or a mirror sees the cascades the eye's frame left: they are centred on the eye
      if (camera !== main && shadow.map) return
      this.render(shadow, camera, (c) => {
        shadow._viewports[0].set(c % 2, c >> 1, 1, 1)
        const t = this.settings.tile
        if (shadow.map) {
          shadow.map.scissor.set((c % 2) * t, (c >> 1) * t, t, t)
          shadow.map.scissorTest = true
        }
        draw([sun], scene, camera)
      })
    }
  }

  /** a change that makes every cached cascade wrong: a rebuilt world, a teleport */
  invalidate() {
    this.stale = true
  }

  private render(shadow: THREE.DirectionalLightShadow, camera: THREE.Camera, draw: (c: number) => void) {
    const s = this.settings
    if (shadow.mapSize.x !== s.tile) {
      shadow.mapSize.set(s.tile, s.tile)
      shadow.map?.depthTexture?.dispose()
      shadow.map?.dispose()
      shadow.map = null
      this.stale = true
    }
    if (!shadow.map) this.stale = true
    if (this.lastDir.dot(this.dir) < 0.99999) { this.stale = true; this.lastDir.copy(this.dir) }
    camera.getWorldDirection(this.fwd)
    this.frame++
    this.drawn = 0
    // light space, fixed for a sun direction, so a box can be snapped to its own texels
    this.basis.lookAt(this.dir, new THREE.Vector3(0, 0, 0), Math.abs(this.dir.y) > 0.999 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0))
    this.inv.copy(this.basis).transpose()
    params[0] = s.count
    params[1] = s.strength
    params[2] = s.tile
    for (let c = 0; c < s.count; c++) {
      const due = this.stale || c === 0 || (c === 1 && s.tile >= 2048) || (c === 1 && this.frame % 2 === 0) || (c === 2 && this.frame % 4 === 1) || (c === 3 && this.frame % 12 === 3)
      if (!due) continue
      const r = s.near * s.ratio ** c
      const texel = (2 * r) / s.tile
      // ahead of the eye: what is behind it is not seen, only its shadow is
      this.centre.copy(camera.position).addScaledVector(this.fwd, r * 0.62)
      this.centre.applyMatrix4(this.inv)
      this.centre.x = Math.round(this.centre.x / texel) * texel
      this.centre.y = Math.round(this.centre.y / texel) * texel
      this.centre.applyMatrix4(this.basis)
      const back = r + 260 // a tower up-sun of the box still throws into it
      const cam = shadow.camera
      cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r
      cam.near = 1
      cam.far = back + r + 120
      cam.updateProjectionMatrix()
      this.sun.target.position.copy(this.centre)
      this.sun.position.copy(this.centre).addScaledVector(this.dir, back)
      this.sun.target.updateMatrixWorld(true)
      this.sun.updateMatrixWorld(true)
      draw(c)
      this.drawn++
      // shadow.matrix maps the box to 0..1; the atlas tile is the last step
      this.m.makeScale(0.5, 0.5, 1).setPosition((c % 2) * 0.5, (c >> 1) * 0.5, 0)
      this.m.multiply(shadow.matrix)
      this.m.toArray(mat, c * 16)
      info[c * 4] = texel
      info[c * 4 + 1] = 1 / (cam.far - cam.near)
    }
    this.stale = false
  }
}
