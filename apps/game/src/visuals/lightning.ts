// Lightning to be seen and heard: the bolt, the cloud lit from inside (clouds.ts `flash`), the ground lit with it, and
// the thunder when it has come the distance. src/weather/lightning.ts says when and where.
import * as THREE from 'three'
import { FAR_PLANE_GLSL } from '@apex/engine/render/depth'
import type { Cell } from '../weather/state'
import { boltPath, glow, HEARD, Lightning, loudness, SOUND, thunder, type Strike } from '../weather/lightning'
import type { Clouds } from './clouds'

export interface ThunderPlayer {
  /** a sound made here rather than recorded; false when there is nothing to hear it with */
  sound(make: (rate: number) => Float32Array<ArrayBuffer>, o: { at: { x: number; y: number; z: number }; gain: number; ref: number; vary: number }): boolean
  /** a recorded one for a bolt so far off, m; false when there is none, and it is made instead */
  clap?(d: number, at: { x: number; y: number; z: number }, gain: number): boolean
}

const MOST = 200

export class LightningShow {
  readonly mesh: THREE.Mesh
  /** what it adds to the light on the ground at this moment, in the ambient lamp's own units */
  light = 0
  private readonly when = new Lightning()
  private strike: Strike | null = null
  private age = 9
  private readonly coming: { in: number; s: Strike; d: number }[] = []
  private readonly u = { uBright: { value: 0 }, uFoot: { value: new THREE.Vector3() }, uPixel: { value: 0.001 }, uHaze: { value: 1 } }
  private readonly from: THREE.InstancedBufferAttribute
  private readonly to: THREE.InstancedBufferAttribute
  private readonly geo = new THREE.InstancedBufferGeometry()

  constructor() {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3))
    this.geo.setIndex([0, 1, 2, 0, 2, 3])
    this.from = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4)
    this.to = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3)
    this.geo.setAttribute('aFrom', this.from)
    this.geo.setAttribute('aTo', this.to)
    this.geo.instanceCount = 0
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      name: 'lightning',
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aFrom; attribute vec3 aTo;
        uniform vec3 uFoot; uniform float uPixel;
        varying float vAcross; varying float vPart;
        ${FAR_PLANE_GLSL}
        void main() {
          vec3 a = uFoot + aFrom.xyz, b = uFoot + aTo, p = mix(a, b, position.y);
          vec3 away = p - cameraPosition;
          vec3 side = normalize(cross(b - a, away));
          // the glow round the channel is some metres; far off it is never less than a pixel and a half, and dimmer for it
          float real = 2.2 * aFrom.w, wide = max(real, length(away) * uPixel * 1.5);
          vPart = aFrom.w * min(1.0, 0.35 + real / wide);
          vAcross = position.x;
          gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * wide + (b - a) * (position.y - 0.5) * 0.06, 1.0);
          // behind everything solid, before the cloud: a bolt nearer than a house is not drawn at all (SAFE)
          gl_Position = toFarPlane(gl_Position);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uBright; uniform float uHaze;
        varying float vAcross; varying float vPart;
        void main() {
          float r = abs(vAcross), core = 1.0 - smoothstep(0.12, 0.4, r), halo = (1.0 - r) * (1.0 - r) * 0.22;
          gl_FragColor = vec4(vec3(0.78, 0.84, 1.0) * (core + halo) * vPart * uBright * uHaze, 0.0);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      // light is added; the frame's alpha is the mirrors' (gloss.ts) and stays
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }))
    this.mesh.name = 'lightning'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -997
    this.mesh.visible = false
  }

  /** `much` 0 is none; `soft` for somebody who asked for less movement: the thunder, and no flash */
  tick(dt: number, cells: Cell[], o: { camera: THREE.PerspectiveCamera; height: number; ground: number; visibility: number; clouds: Clouds; sfx: ThunderPlayer; much: number; soft: boolean; rnd?: () => number }): void {
    const eye = o.camera.position, begun = o.much > 0 ? this.when.tick(dt, cells, eye.x, eye.z, o.rnd) : null
    if (begun) this.begin(begun, o)
    this.age += dt
    const s = this.strike, on = s && !o.soft ? glow(this.age) * s.power * o.much : 0
    const d = s ? Math.hypot(s.x - eye.x, s.z - eye.z) : 0
    this.light = on > 0.002 ? (on * 2.2) / (1 + (d / 2600) ** 2) : 0
    o.clouds.flash(s ? s.x : 0, s ? s.height : 0, s ? s.z : 0, on)
    this.mesh.visible = on > 0.01 && !!s?.ground && d < 45_000
    this.u.uBright.value = on * 26
    // it shines through rain that hides a hill, but not for ever
    this.u.uHaze.value = Math.exp((-1.2 * d) / Math.max(2000, o.visibility))
    this.u.uPixel.value = (2 * Math.tan((o.camera.fov * Math.PI) / 360)) / Math.max(1, o.height)
    for (let i = this.coming.length - 1; i >= 0; i--) {
      const c = this.coming[i]
      if ((c.in -= dt) > 0) continue
      this.coming.splice(i, 1)
      // heard from where it was, but played beside the ear: the distance is in the sound already
      const now = Math.hypot(c.s.x - eye.x, c.s.z - eye.z) || 1
const at = { x: eye.x + ((c.s.x - eye.x) / now) * 60, y: eye.y + 25, z: eye.z + ((c.s.z - eye.z) / now) * 60 }, gain = loudness(c.d)
      if (!o.sfx.clap?.(c.d, at, gain)) o.sfx.sound((rate) => thunder(c.d, c.s.seed, rate), { at, gain, ref: 80, vary: 0 })
    }
  }

  private begin(s: Strike, o: { camera: THREE.PerspectiveCamera; ground: number }): void {
    this.strike = s
    this.age = 0
    const d = Math.hypot(s.x - o.camera.position.x, s.z - o.camera.position.z, s.ground ? 0 : s.height)
    if (d < HEARD && this.coming.length < 6) this.coming.push({ in: d / SOUND, s, d })
    if (!s.ground) return
    const path = boltPath(s.base, s.seed), n = Math.min(MOST, path.length)
    for (let i = 0; i < n; i++) { const p = path[i]; this.from.setXYZW(i, p.from[0], p.from[1], p.from[2], p.w); this.to.setXYZ(i, p.to[0], p.to[1], p.to[2]) }
    this.from.needsUpdate = this.to.needsUpdate = true
    this.geo.instanceCount = n
    this.u.uFoot.value.set(s.x, o.ground, s.z)
  }
}
