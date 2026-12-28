// What a boat does to the water: the white road behind it, the two arms of its wave, and what flies.
//
// The road is one strip of triangles through where the stern has been, laid flat a few centimetres over the drawn
// water. It widens with age, and the shader tears it into foam: churned water down the middle that goes in seconds,
// and the arms along the edges that last. The spray is quads that face the eye, some hundreds at most, thrown
// up where the hull meets the water. Both are lit by the scene like anything white, so they are dark at night.
import * as THREE from 'three'
import type { ModeState } from './motion'
import type { BoatSpec } from './registry'

const KEEP = 110, LIFE = 11, DROPS = 640
/** m the foam lies over the still surface: a hull's own waves stand it a little proud, and nothing fights for the depth */
const OVER = 0.045
const G = 9.81

interface Mark { x: number; y: number; z: number; rx: number; rz: number; half: number; far: number; power: number; t: number }

const NOISE = /* glsl */ `
float wkHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float wkNoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wkHash(i), wkHash(i + vec2(1.0, 0.0)), u.x), mix(wkHash(i + vec2(0.0, 1.0)), wkHash(i + vec2(1.0, 1.0)), u.x), u.y); }
`

function foamMat(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xf2f7f8, roughness: 0.85, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide })
  m.name = 'boat:wake'
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aWake;\nvarying vec4 vWake;\nvarying vec2 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWake = aWake;\nvAt = position.xz;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vWake;\nvarying vec2 vAt;\n${NOISE}`).replace('#include <color_fragment>', `#include <color_fragment>
{
  // across -1..1, seconds old, how hard it was made, metres from the middle to the edge
  float u = abs(vWake.x), age = vWake.y, half_ = max(vWake.w, 0.1), off = u * half_;
  float n = wkNoise(vAt * 1.6) * 0.5 + wkNoise(vAt * 4.7 + 7.0) * 0.32 + wkNoise(vAt * 12.0) * 0.18;
  // nothing in it runs straight: the edges wander, the more the older they are
  float wander = (wkNoise(vAt * 0.8 + 3.0) - 0.5) * 0.9 + (wkNoise(vAt * 2.3) - 0.5) * 0.6;
  float churnW = 0.5 + 0.22 * age + 0.25 * vWake.z, in_ = off + wander * churnW * 0.75;
  float churn = (1.0 - smoothstep(churnW * 0.35, churnW * 1.25, in_)) * exp(-age * 0.42);
  float armW = 0.35 + 0.1 * age, arm_ = off + min(wander, 0.0) * armW * 1.6;
  float arm = smoothstep(half_ - armW * 2.4, half_ - armW * 0.9, arm_) * (1.0 - smoothstep(half_ - armW * 0.6, half_, arm_));
  arm *= exp(-age * 0.3) * 0.75;
  float between = (1.0 - smoothstep(half_ * 0.6, half_, off)) * 0.22 * exp(-age * 0.5);
  float much = clamp(max(max(churn * 1.15, arm), between) * vWake.z, 0.0, 1.0);
  // the less there is the more it is lace: holes open as it dies
  diffuseColor.a *= smoothstep(1.0 - much, 1.0 - much + 0.34, n + 0.12) * smoothstep(0.0, 0.12, much) * mix(0.42, 0.95, smoothstep(0.34, 0.66, n));
  if (diffuseColor.a < 0.004) discard;
}`)
  }
  m.customProgramCacheKey = () => 'boat-wake'
  return m
}

function dropMat(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color: 0xf4f9fb, transparent: true, depthWrite: false })
  m.name = 'boat:spray'
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aAt;\nattribute vec4 aDrop;\nvarying vec2 vQ;\nvarying vec2 vDrop;')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', `vec3 ex = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), ey = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
float ca = cos(aDrop.z), sa = sin(aDrop.z);
vec2 q = mat2(ca, sa, -sa, ca) * position.xy;
vec3 transformed = aAt + (ex * q.x + ey * q.y) * aDrop.x;
vQ = position.xy; vDrop = vec2(aDrop.y, aDrop.w);`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vQ;\nvarying vec2 vDrop;\n${NOISE}`).replace('#include <color_fragment>', `#include <color_fragment>
{
  // a fine mist, and in it drops: no edge anywhere, or it is a ball of wool
  float r = length(vQ) * 2.0, n = wkNoise(vQ * 6.0 + vDrop.y);
  float mist = smoothstep(1.0, 0.0, r + (n - 0.5) * 0.7), beads = smoothstep(0.62, 0.8, wkNoise(vQ * 26.0 + vDrop.y * 3.0)) * smoothstep(1.0, 0.45, r);
  diffuseColor.a *= vDrop.x * (mist * mist * 0.62 + beads * 0.75);
  if (diffuseColor.a < 0.004) discard;
}`)
  }
  m.customProgramCacheKey = () => 'boat-spray'
  return m
}

export class Wake {
  readonly group = new THREE.Group()
  private readonly marks: Mark[] = []
  private readonly strip: THREE.Mesh<THREE.BufferGeometry, THREE.Material>
  private readonly drops: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>
  private readonly at = new Float32Array(DROPS * 3)
  private readonly look = new Float32Array(DROPS * 4)
  private readonly way = new Float32Array(DROPS * 3)
  /** age, how long it lives, its size, the water it falls back into */
  private readonly life = new Float32Array(DROPS * 4)
  private next = 0
  private owed = 0
  private air = false
  private t = 0

  constructor() {
    this.group.name = 'boat:wash'
    const g = new THREE.BufferGeometry()
    for (const [name, n] of [['position', 3], ['normal', 3], ['aWake', 4]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(KEEP * 3 * n), n).setUsage(THREE.DynamicDrawUsage))
    const normal = g.getAttribute('normal') as THREE.BufferAttribute
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0)
    const idx: number[] = []
    for (let i = 0; i + 1 < KEEP; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4) }
    g.setIndex(idx)
    g.setDrawRange(0, 0)
    this.strip = new THREE.Mesh(g, foamMat())
    this.strip.renderOrder = 3
    const q = new THREE.InstancedBufferGeometry()
    q.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], 3))
    q.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3))
    q.setIndex([0, 1, 2, 2, 1, 3])
    q.setAttribute('aAt', new THREE.InstancedBufferAttribute(this.at, 3).setUsage(THREE.DynamicDrawUsage))
    q.setAttribute('aDrop', new THREE.InstancedBufferAttribute(this.look, 4).setUsage(THREE.DynamicDrawUsage))
    q.instanceCount = DROPS
    this.drops = new THREE.Mesh(q, dropMat())
    this.drops.renderOrder = 4
    for (const m of [this.strip, this.drops]) { m.frustumCulled = false; m.receiveShadow = false; this.group.add(m) }
    this.group.visible = false
  }

  /** is there anything still to be seen */
  get alive(): boolean { return this.marks.length > 0 || this.life.some((v, i) => i % 4 === 1 && v > 0) }

  private drop(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, secs: number, line: number): void {
    const i = this.next
    this.next = (this.next + 1) % DROPS
    this.at.set([x, y, z], i * 3); this.way.set([vx, vy, vz], i * 3); this.life.set([0, secs, size, line], i * 4)
    this.look[i * 4 + 2] = Math.random() * 6.28; this.look[i * 4 + 3] = Math.random() * 50
  }

  /** a splash of so many m/s where something meets the water */
  splash(at: { x: number; y: number; z: number }, hard: number, n = Math.min(60, 10 + hard * 8)): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, out = (0.4 + Math.random()) * Math.min(3, hard * 0.7)
      this.drop(at.x + Math.cos(a) * 0.4, at.y, at.z + Math.sin(a) * 0.4, Math.cos(a) * out, (0.5 + Math.random()) * Math.min(4.5, hard), Math.sin(a) * out, 0.25 + Math.random() * 0.4, 0.6 + Math.random() * 0.6, at.y)
    }
  }

  /**
   * Once a frame. `boat` is what is under way, with the still water's height where it lies; null when there is none,
   * and then what there is dies away.
   */
  tick(dt: number, boat: { s: ModeState; m: BoatSpec; line: number } | null): void {
    if (dt <= 0) return
    this.t += dt
    if (boat) this.make(dt, boat.s, boat.m, boat.line)
    else this.air = false
    while (this.marks.length && this.t - this.marks[0].t > LIFE) this.marks.shift()
    this.draw(dt, boat)
    this.group.visible = this.alive
  }

  private make(dt: number, s: ModeState, m: BoatSpec, line: number): void {
    const v = Math.abs(s.speed), fx = Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = -fz, rz = fx
    const stern = m.length * 0.46 * Math.sign(s.speed || 1)
    const last = this.marks.at(-1), x = s.at.x - fx * stern, z = s.at.z - fz * stern
    const power = s.grounded ? Math.min(1, Math.max(0, v - 0.7) / 5) * (m.strokes ? 0.8 : 1) : 0
    const gone = last ? Math.hypot(x - last.x, z - last.z) : Infinity
    // a boat that was put somewhere else has no wake across the map
    if (last && gone > 25) this.marks.length = 0
    if (gone > Math.max(0.5, v * 0.09)) {
      this.marks.push({ x, y: line, z, rx, rz, half: m.beam * 0.42, far: v, power, t: this.t })
      if (this.marks.length > KEEP - 1) this.marks.shift()
    }

    /* the spray */
    if (!s.grounded) { this.air = true; return }
    if (this.air) { this.air = false; this.splash({ x: s.at.x, y: line, z: s.at.z }, 2.2 + v * 0.08) }
    const fast = m.strokes ? 0 : Math.max(0, v - m.plane * 0.6) / m.top
    const rate = fast * 620 + Math.abs(s.slide) * (m.strokes ? 0 : 38)
    this.owed = Math.min(40, this.owed + rate * dt)
    const hard = Math.min(1.4, fast * 1.3 + 0.2)
    for (; this.owed >= 1; this.owed--) {
      const k = Math.random()
      if (k < 0.62) {
        // sheets from under the chines, more on the side it is sliding into
        const side = Math.random() < 0.5 + Math.max(-0.45, Math.min(0.45, s.slide * 0.09 + s.roll * 0.5)) ? 1 : -1, along = m.length * (0.18 - Math.random() * 0.45), out = m.beam * 0.46
        const px = s.at.x + fx * along + rx * side * out, pz = s.at.z + fz * along + rz * side * out, w = (1.6 + Math.random() * 2.6) * hard + Math.abs(s.slide) * 0.25
        this.drop(px, line + 0.03, pz, s.vel.x * 0.55 + rx * side * w, (0.6 + Math.random() * 1.7) * hard, s.vel.z * 0.55 + rz * side * w, 0.1 + Math.random() ** 2 * 0.36, 0.35 + Math.random() * 0.5, line)
      } else {
        // what the jet or the propeller throws up behind
        const up = (1.2 + Math.random() * (m.beam < 1.5 ? 3.4 : 1.8)) * hard
        this.drop(x + rx * (Math.random() - 0.5) * m.beam * 0.5, line + 0.05, z + rz * (Math.random() - 0.5) * m.beam * 0.5, s.vel.x * 0.3 + (Math.random() - 0.5) * 1.4, up, s.vel.z * 0.3 + (Math.random() - 0.5) * 1.4, 0.14 + Math.random() ** 2 * 0.46, 0.4 + Math.random() * 0.6, line)
      }
    }
  }

  private draw(dt: number, boat: { s: ModeState; m: BoatSpec; line: number } | null): void {
    const g = this.strip.geometry, pos = g.getAttribute('position') as THREE.BufferAttribute, wake = g.getAttribute('aWake') as THREE.BufferAttribute
    const list = this.marks
    let n = 0
    const put = (q: Mark, age: number) => {
      // the arms part at the angle every wake has, whatever makes it
      const half = q.half + Math.min(age * q.far * 0.21, 14) + age * 0.12
      for (const u of [-1, 0, 1]) { pos.setXYZ(n, q.x + q.rx * half * u, q.y + OVER, q.z + q.rz * half * u); wake.setXYZW(n, u, age, q.power * Math.min(1, (LIFE - age) / 2), half); n++ }
    }
    for (const q of list) put(q, this.t - q.t)
    // and up to the stern as it is now
    const last = list.at(-1)
    if (boat && last && list.length < KEEP) {
      const { s, m, line } = boat, stern = m.length * 0.46 * Math.sign(s.speed || 1)
      put({ ...last, x: s.at.x - Math.sin(s.yaw) * stern, z: s.at.z + Math.cos(s.yaw) * stern, y: line, rx: Math.cos(s.yaw), rz: Math.sin(s.yaw) }, 0)
    }
    g.setDrawRange(0, Math.max(0, n / 3 - 1) * 12)
    pos.needsUpdate = wake.needsUpdate = true
    for (let i = 0; i < DROPS; i++) {
      const L = i * 4, A = i * 3, secs = this.life[L + 1]
      if (secs <= 0) continue
      const age = (this.life[L] += dt)
      if (age >= secs || (this.at[A + 1] < this.life[L + 3] - 0.1 && this.way[A + 1] < 0)) { this.life[L + 1] = 0; this.look[L] = this.look[L + 1] = 0; continue }
      const air = Math.exp(-1.6 * dt)
      this.way[A] *= air; this.way[A + 2] *= air
      this.way[A + 1] -= G * 0.75 * dt
      for (let k = 0; k < 3; k++) this.at[A + k] += this.way[A + k] * dt
      const k = age / secs
      this.look[L] = this.life[L + 2] * (0.9 + k * 1.5)
      this.look[L + 1] = 0.5 * Math.min(1, k * 8) * (1 - k) ** 1.2
    }
    const q = this.drops.geometry
    q.getAttribute('aAt').needsUpdate = true
    q.getAttribute('aDrop').needsUpdate = true
  }

  dispose(): void {
    this.group.removeFromParent()
    for (const m of [this.strip, this.drops]) { m.geometry.dispose(); m.material.dispose() }
  }
}
