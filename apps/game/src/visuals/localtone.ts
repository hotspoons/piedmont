// Local tone: what a phone does to a picture before you see it.
//
// A street in low sun spans more light than a screen shows. One curve for the whole frame must choose: a sky
// with colour and black shade, or open shade and a white sky, or everything a little grey. A phone looks at how
// bright each NEIGHBOURHOOD is, brings those nearer to one another, and has contrast left over for what is
// inside them. So does this, in stops, before the film curve (filmcurve.ts):
//
//   out = pixel + (middle grey - neighbourhood) * LOCAL_LIGHT + (pixel - neighbourhood) * LOCAL_DETAIL
//
// The neighbourhood must stop at an edge, or a roof wears a halo against the sky. It is a guided filter (He et
// al. 2010): over a window the answer is a straight line of the pixel's own brightness, `a * pixel + b`, with a
// near 1 across an edge and near 0 in texture. a and b are smooth, so they are made at MAP_W texels across the
// frame and read back at full size: five small draws and one texture read.
import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'

const MAP_W = 256
/** half the window, in texels of the map: a twentieth of the picture's width */
const REACH = 6
/** stops squared: brightness that varies less than this inside a window is texture, more is an edge */
const EDGE = 0.55

const VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`
/** the guide: stops of brightness, held inside what a neighbourhood may be (the sun's disc is not one) */
const STOPS = /* glsl */ `float stopsOf( vec3 c ) { return clamp( log2( max( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-5 ) ), - 10.0, 3.0 ); }`

const target = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false })
const material = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false })

/** The last pass of the chain: three's OutputPass (tone curve, sRGB) with the local tone in front of the curve. */
export class ToneOutputPass extends OutputPass {
  /** x = LOCAL_LIGHT, y = LOCAL_DETAIL; both 0 draws no map */
  readonly amount = new THREE.Vector4()
  private readonly a = target()
  private readonly b = target()
  private readonly quad = new FullScreenQuad()
  private readonly small = material(/* glsl */ `
uniform sampler2D tFrom; uniform vec2 uCell; uniform float uStop; varying vec2 vUv;
${STOPS}
void main() {
	float m = 0.0, mm = 0.0;
	for ( int y = 0; y < 4; y ++ ) for ( int x = 0; x < 4; x ++ ) {
		float s = stopsOf( texture2D( tFrom, vUv + ( vec2( float( x ), float( y ) ) - 1.5 ) * 0.25 * uCell ).rgb * uStop );
		m += s; mm += s * s;
	}
	gl_FragColor = vec4( m / 16.0, mm / 16.0, 0.0, 1.0 );
}`, { tFrom: { value: null }, uCell: { value: new THREE.Vector2() }, uStop: { value: 1 } })
  private readonly blur = material(/* glsl */ `
uniform sampler2D tFrom; uniform vec2 uStep; uniform float uFit; varying vec2 vUv;
void main() {
	vec2 sum = vec2( 0.0 ); float n = 0.0;
	for ( int i = - ${REACH}; i <= ${REACH}; i ++ ) {
		float w = 1.0 - abs( float( i ) ) / float( ${REACH + 1} );
		sum += w * texture2D( tFrom, vUv + uStep * float( i ) ).rg; n += w;
	}
	sum /= n;
	if ( uFit > 0.5 ) {
		float v = max( sum.y - sum.x * sum.x, 0.0 ), a = v / ( v + ${EDGE.toFixed(2)} );
		sum = vec2( a, sum.x * ( 1.0 - a ) );
	}
	gl_FragColor = vec4( sum, 0.0, 1.0 );
}`, { tFrom: { value: null }, uStep: { value: new THREE.Vector2() }, uFit: { value: 0 } })

  constructor() {
    super()
    const u = this.uniforms as Record<string, THREE.IUniform>
    u.tTone = { value: this.a.texture }
    u.uTone = { value: this.amount }
    const m = this.material as THREE.RawShaderMaterial
    const read = 'gl_FragColor = texture2D( tDiffuse, vUv );'
    if (!m.fragmentShader.includes(read)) throw new Error('localtone: three changed OutputShader')
    m.fragmentShader = m.fragmentShader
      .replace('varying vec2 vUv;', /* glsl */ `varying vec2 vUv;
uniform sampler2D tTone; uniform vec4 uTone;
${STOPS}
vec3 localTone( vec3 c ) {
	if ( uTone.x + uTone.y <= 0.0 ) return c;
	float s = stopsOf( c * toneMappingExposure );
	vec2 ab = texture2D( tTone, vUv ).rg;
	float round = ab.x * s + ab.y;
	return c * exp2( clamp( ( - 2.47 - round ) * uTone.x + ( s - round ) * uTone.y, - 1.5, 1.5 ) );
}`)
      .replace(read, `${read}\ngl_FragColor.rgb = localTone( gl_FragColor.rgb );`)
      // A screen has 256 steps, and a soft sky or the side of a cloud is wider than that: its steps showed as
      // bands. A step's worth of noise, two looks at it so that it is as fine in the light as in the dark
      .replace(/\}\s*$/, /* glsl */ `
\tvec2 grain = fract( 52.9829189 * fract( vec2( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ), dot( gl_FragCoord.yx + 47.0, vec2( 0.06711056, 0.00583715 ) ) ) ) );
\tgl_FragColor.rgb += ( grain.x + grain.y - 1.0 ) / 255.0;
}`)
  }

  render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget, dt: number, mask: boolean) {
    if (this.amount.x + this.amount.y > 0) this.measure(renderer, read)
    super.render(renderer, write, read, dt, mask)
  }

  private measure(renderer: THREE.WebGLRenderer, read: THREE.WebGLRenderTarget) {
    const w = MAP_W, h = Math.max(16, Math.round((MAP_W * read.height) / Math.max(1, read.width)))
    if (this.a.width !== w || this.a.height !== h) { this.a.setSize(w, h); this.b.setSize(w, h) }
    const auto = renderer.autoClear, prev = renderer.getRenderTarget()
    renderer.autoClear = false
    const s = this.small.uniforms
    s.tFrom.value = read.texture
    s.uCell.value.set(1 / w, 1 / h)
    s.uStop.value = renderer.toneMappingExposure
    this.draw(renderer, this.small, this.a)
    const pass = (from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x: number, y: number, fit: number) => {
      const u = this.blur.uniforms
      u.tFrom.value = from.texture
      u.uStep.value.set(x / w, y / h)
      u.uFit.value = fit
      this.draw(renderer, this.blur, to)
    }
    pass(this.a, this.b, 1, 0, 0)
    pass(this.b, this.a, 0, 1, 1)
    pass(this.a, this.b, 1, 0, 0)
    pass(this.b, this.a, 0, 1, 0)
    renderer.setRenderTarget(prev)
    renderer.autoClear = auto
  }

  private draw(renderer: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) {
    this.quad.material = m
    renderer.setRenderTarget(to)
    this.quad.render(renderer)
  }

  dispose() {
    this.a.dispose(); this.b.dispose()
    this.small.dispose(); this.blur.dispose(); this.quad.dispose()
    super.dispose()
  }
}
