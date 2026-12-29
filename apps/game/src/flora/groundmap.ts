// THE GROUND UNDER THE GRASS, DRAWN BY THE GRAPHICS CARD.
//
// Looking straight down, the ground is drawn once more into a texture. The ground's own shaders do it
// (world/scene.ts terrainMaterial, world/strip.ts): with `uGroundPass` set they write what grows at a spot
// instead of its colour. So the grass stands on exactly the surface that is on the screen, wherever that
// is grass, and there is no second opinion: no road distance, no list of tiles waiting to be measured.
// Everything hard (pavement, walks, car parks, water, buildings) is drawn over it and says "nothing here".
//
// It is one draw of the ground a few times a second at most, however fast the eye moves, and the window
// reaches far enough past what is planted from it that the eye never gets to its edge.
//
// A texel: r the ground's height, g the share that is grass, b how tall it stands, a leaf litter.
import * as THREE from 'three'
import { floorUniforms } from './undergrowth'

/** camera layers: ground that says what grows on it, and what covers it */
export const GROUND_LAYER = 20, HARD_LAYER = 21

export interface MapSize { /** texels a side */ n: number; /** metres a texel */ m: number }

const hard = () => new THREE.ShaderMaterial({
  side: THREE.DoubleSide, toneMapped: false, fog: false, blending: THREE.NoBlending,
  vertexShader: /* glsl */ `
    #include <common>
    #include <batching_pars_vertex>
    varying float vY;
    void main() {
      #include <batching_vertex>
      vec4 w = vec4(position, 1.0);
      #ifdef USE_BATCHING
        w = batchingMatrix * w;
      #endif
      #ifdef USE_INSTANCING
        w = instanceMatrix * w;
      #endif
      w = modelMatrix * w;
      vY = w.y;
      // the paving lies a finger above the ground it was laid on, and the ground must not win
      w.y += 0.03;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: 'varying float vY; void main() { gl_FragColor = vec4(vY, 0.0, 0.0, 0.0); }',
})

/** One square window on the ground. */
export class GroundMap {
  readonly target: THREE.WebGLRenderTarget
  /** west and north edge, 1 / metres a texel, texels a side: 0 texels until it has been drawn */
  readonly box = new THREE.Vector4(0, 0, 1, 0)
  readonly size: MapSize
  private readonly cam = new THREE.OrthographicCamera()
  /** how often it was drawn */
  drawn = 0
  constructor(size: MapSize) {
    this.size = size
    this.target = new THREE.WebGLRenderTarget(size.n, size.n, { format: THREE.RGBAFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: false, generateMipmaps: false, colorSpace: THREE.NoColorSpace })
  }
  get half() { return (this.size.n * this.size.m) / 2 }
  /** the shader's two uniforms, shared by reference */
  uniforms(): Record<string, THREE.IUniform> { return { uField: { value: this.target.texture }, uFieldBox: { value: this.box } } }

  /** how far the eye is from the middle of the window */
  away(eye: THREE.Vector3) { return this.box.w ? Math.max(Math.abs(eye.x - this.box.x - this.half), Math.abs(eye.z - this.box.y - this.half)) : Infinity }

  draw(r: THREE.WebGLRenderer, scene: THREE.Scene, x: number, y: number, z: number, cover: THREE.Material) {
    const { n, m } = this.size, h = this.half, c = this.cam
    // on whole texels, so a blade that stays reads the same number after the window moved
    const x0 = Math.round((x - h) / m) * m, z0 = Math.round((z - h) / m) * m
    c.left = -h; c.right = h; c.top = h; c.bottom = -h; c.near = 1; c.far = 3000
    c.position.set(x0 + h, y + 1500, z0 + h)
    // looking down with north up: u runs east, and rows count from the south (FIELD_GLSL turns them over)
    c.up.set(0, 0, -1)
    c.lookAt(x0 + h, y, z0 + h)
    c.updateProjectionMatrix()
    c.updateMatrixWorld()
    const keep = { target: r.getRenderTarget(), auto: r.autoClear, shadow: r.shadowMap.autoUpdate, need: r.shadowMap.needsUpdate, colour: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha(), bg: scene.background, over: scene.overrideMaterial, matrices: scene.matrixWorldAutoUpdate }
    try {
      r.shadowMap.autoUpdate = r.shadowMap.needsUpdate = false
      r.autoClear = false
      scene.background = null
      scene.matrixWorldAutoUpdate = false
      r.setRenderTarget(this.target)
      r.setClearColor(0x000000, 0)
      r.clear(true, true, false)
      floorUniforms.uGroundPass.value = 1
      c.layers.set(GROUND_LAYER)
      r.render(scene, c)
      floorUniforms.uGroundPass.value = 0
      scene.overrideMaterial = cover
      c.layers.set(HARD_LAYER)
      r.render(scene, c)
    } finally {
      floorUniforms.uGroundPass.value = 0
      scene.background = keep.bg
      scene.overrideMaterial = keep.over
      scene.matrixWorldAutoUpdate = keep.matrices
      r.setRenderTarget(keep.target)
      r.setClearColor(keep.colour, keep.alpha)
      r.autoClear = keep.auto
      r.shadowMap.autoUpdate = keep.shadow
      r.shadowMap.needsUpdate = keep.need
    }
    this.box.set(x0, z0, 1 / m, n)
    this.drawn++
  }
  dispose() { this.target.dispose() }
}

/** what the maps are drawn from: ground that grows things, and what lies on it */
export interface GroundRoots { ground: THREE.Object3D[]; hard: THREE.Object3D[]; /** which of the hard meshes count */ covers?: (o: THREE.Mesh) => boolean }

/** at most this often when the ground changed under a standing eye, ms */
const AGAIN_MS = 220

/** The windows round the eye, each drawn again when the eye nears its edge or the ground changed. */
export class GroundMaps {
  readonly maps: GroundMap[]
  private readonly reach: number[]
  private readonly cover = hard()
  private stale: boolean[]
  private at: number[]
  private sig = NaN
  private looked = -Infinity
  roots: GroundRoots = { ground: [], hard: [] }
  /** `reach`: how far from the eye each window is read */
  constructor(sizes: MapSize[], reach: number[]) {
    this.maps = sizes.map((s) => new GroundMap(s))
    this.reach = reach
    this.stale = sizes.map(() => true)
    this.at = sizes.map(() => -Infinity)
  }
  /** something about the ground changed that no count of meshes shows */
  invalidate() { this.stale.fill(true) }

  /** Put every mesh on its layer, and add up which are there: a tile that came or went changes the sum. */
  private look(scene: THREE.Scene): number {
    let sum = 0
    for (const o of scene.children) if ((o as THREE.Light).isLight) o.layers.enable(GROUND_LAYER)
    const walk = (o: THREE.Object3D, layer: number, on: boolean) => {
      on = on && o.visible
      const m = o as THREE.Mesh
      if ((o as THREE.Light).isLight) o.layers.enable(GROUND_LAYER)
      if (m.isMesh) {
        const yes = layer === GROUND_LAYER ? !!(m.material as THREE.Material).userData?.sward : this.roots.covers?.(m) ?? true
        if (yes) { o.layers.enable(layer); if (on) sum = (sum + Math.imul(m.id, 2654435761) + m.geometry.id) | 0 }
      }
      for (const k of o.children) walk(k, layer, on)
    }
    for (const g of this.roots.ground) walk(g, GROUND_LAYER, true)
    for (const g of this.roots.hard) walk(g, HARD_LAYER, true)
    return sum
  }

  /** `lead` is where the eye will be in a moment: the window is centred towards it */
  update(r: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Vector3, lead: THREE.Vector3, now = performance.now()) {
    if (now - this.looked > AGAIN_MS) {
      this.looked = now
      const s = this.look(scene)
      if (s !== this.sig) { this.sig = s; this.stale.fill(true) }
    }
    // the near one first, and one a frame: they are never both due in a way that shows
    for (let k = 0; k < this.maps.length; k++) {
      const m = this.maps[k], slack = m.half - this.reach[k], edge = m.away(eye) > slack * 0.6
      if (!edge && !(this.stale[k] && now - this.at[k] > AGAIN_MS * (k ? 5 : 1))) continue
      const go = (from: number, to: number) => from + Math.max(-slack * 0.5, Math.min(slack * 0.5, to - from))
      m.draw(r, scene, go(eye.x, lead.x), eye.y, go(eye.z, lead.z), this.cover)
      // before the first frame there is no shadow map to bind and the ground's shader draws nothing: once more
      this.stale[k] = m.drawn < 2
      this.at[k] = now
      return
    }
  }
  dispose() { for (const m of this.maps) m.dispose(); this.cover.dispose() }
}
