// The air traffic drawn (src/flights says what there is). Near, an aircraft is its shape, one draw for all of a kind; so
// far off that it is a few pixels, two strokes, its hull and its wings; at night, its lamps. Contrails are strokes too.
// Everything is in buffers that are filled again each frame and never grow by themselves.
import * as THREE from 'three'
import type { Shown } from '../flights/system'
import { kind, type Kind } from '../flights/kinds'
import { liveryOf } from '../flights/livery'
import type { Air } from '../weather/state'
import { build, type Lamp } from './aircraft'
import { flightMaterials, flightUniforms } from './flightshaders'

/** pixels long: under the first it is strokes alone, over the second its shape alone */
const STROKES = 7, SHAPE = 12
const MOST_SHAPES = 24, MOST_STROKES = 2400, MOST_LAMPS = 900
/** under this many metres over the ground the landing lights are on */
const LIGHTS_ON = 3050
/** how bright each lamp is, in candela, more or less */
const CANDELA = { red: 60, green: 60, white: 60, strobe: 500, beacon: 140, landing: 160_000 }
const COLOUR: Record<Lamp['sort'], [number, number, number]> = { red: [1, 0.06, 0.04], green: [0.05, 1, 0.35], white: [1, 0.95, 0.85], strobe: [0.9, 0.95, 1], beacon: [1, 0.08, 0.05], landing: [1, 0.95, 0.86] }

interface Pool { kind: Kind; lamps: Lamp[]; nose: number; mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; row: THREE.InstancedInterleavedBuffer; at: THREE.InterleavedBufferAttribute; of: THREE.InterleavedBufferAttribute[]; n: number }
interface Paint { body: THREE.Color; tail: THREE.Color; engine: THREE.Color }

export interface FlightView {
  camera: THREE.PerspectiveCamera
  /** pixels of the scene, up and across */
  width: number
  height: number
  /** 0 day to 1 night */
  night: number
  air: Air
  /** metres over the sea of the ground the air stands on */
  ground: number
  clouds: { picture: THREE.IUniform; far: THREE.IUniform; mesh: THREE.Object3D } | null
  /** the pass that hides what is solid behind cloud is running */
  veil: boolean
  contrails: number
  /** seconds, running */
  clock: number
}

const instanced = (n: number, size: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); return a }

const OWN = [['iAt', 4], ['iNose', 3], ['iBack', 3], ['iState', 4], ['iBody', 3], ['iTail', 3], ['iEngine', 3]] as const
const ROW = OWN.reduce((n, [, size]) => n + size, 0)

/** a kind's geometry with a place for `n` of them */
export function craftGeometry(k: Kind, n: number): { geo: THREE.InstancedBufferGeometry; lamps: Lamp[]; nose: number } {
  const { shape: s, lamps, nose } = build(k), geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(s.nor, 3))
  geo.setAttribute('aHow', new THREE.Float32BufferAttribute(s.how, 2)); geo.setAttribute('aPivot', new THREE.Float32BufferAttribute(s.pivot, 3)); geo.setAttribute('aWin', new THREE.Float32BufferAttribute(s.win, 2))
  geo.setIndex(s.index)
  // one buffer for all that an aircraft has of its own: WebGPU takes eight to a draw, and the shape has five
  const row = new THREE.InstancedInterleavedBuffer(new Float32Array(n * ROW), ROW)
  row.setUsage(THREE.DynamicDrawUsage)
  let at = 0
  for (const [name, size] of OWN) { geo.setAttribute(name, new THREE.InterleavedBufferAttribute(row, size, at)); at += size }
  geo.instanceCount = 0
  return { geo, lamps, nose }
}

export class FlightsDraw {
  readonly group = new THREE.Group()
  /** of the last frame: aircraft with a shape, strokes, lamps, and the processor's milliseconds */
  readonly stats = { shapes: 0, strokes: 0, lamps: 0, draws: 0, ms: 0 }
  private readonly mats = flightMaterials()
  private readonly pools = new Map<string, Pool>()
  private readonly paints = new Map<string, Paint>()
  private readonly strokes: THREE.InstancedBufferAttribute[]
  private readonly strokeGeo = new THREE.InstancedBufferGeometry()
  private readonly lampAt: THREE.InstancedBufferAttribute
  private readonly lampPaint: THREE.InstancedBufferAttribute
  private readonly lampGeo = new THREE.InstancedBufferGeometry()
  private nS = 0
  private nL = 0
  private main: THREE.Camera | null = null
  private cloudy = false
  private veil = false
  private made = false

  constructor() {
    this.group.name = 'flights'
    this.strokeGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); this.strokeGeo.setIndex([0, 1, 2, 0, 2, 3])
    this.strokes = (['iFrom', 'iTo', 'iPaint', 'iSoft'] as const).map((name, i) => { const a = instanced(MOST_STROKES, i === 3 ? 3 : 4); this.strokeGeo.setAttribute(name, a); return a })
    this.lampGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); this.lampGeo.setIndex([0, 1, 2, 0, 2, 3])
    this.lampAt = instanced(MOST_LAMPS, 4); this.lampPaint = instanced(MOST_LAMPS, 3)
    this.lampGeo.setAttribute('iAt', this.lampAt); this.lampGeo.setAttribute('iPaint', this.lampPaint)
    // over the clouds' own quad (-998), under whatever else is see-through; shapes over the strokes of what is behind them
    this.add(this.strokeGeo, this.mats.stroke, -990, 'strokes')
    this.add(this.lampGeo, this.mats.lamp, -988, 'lamps')
  }

  private add(geo: THREE.InstancedBufferGeometry, mat: THREE.ShaderMaterial, order: number, name: string): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat)
    geo.instanceCount = 0
    m.name = `flights ${name}`; m.frustumCulled = false; m.renderOrder = order; m.visible = false
    // a mirror's or a probe's camera has no picture of the clouds
    m.onBeforeRender = (_r, _s, camera) => { const on = this.cloudy && camera === this.main ? 1 : 0, u = flightUniforms.uCloudOn.value; if (u.x !== on || u.y !== (this.veil ? 1 : 0)) u.set(on, this.veil ? 1 : 0); mat.uniformsNeedUpdate = true }
    this.group.add(m)
    return m
  }

  /** a kind's shape. One new one a frame: a sky full of them at once would be a tenth of a second */
  private pool(k: Kind): Pool | null {
    let p = this.pools.get(k.id)
    if (!p) {
      if (this.made) return null
      this.made = true
      const { geo, lamps, nose } = craftGeometry(k, MOST_SHAPES), [at, ...of] = OWN.map(([name]) => geo.getAttribute(name) as THREE.InterleavedBufferAttribute)
      p = { kind: k, lamps, nose, geo, mesh: this.add(geo, this.mats.craft, -989, k.id), row: at.data as THREE.InstancedInterleavedBuffer, at, of, n: 0 }
      this.pools.set(k.id, p)
    }
    return p
  }

  private paint(s: Shown): Paint {
    let p = this.paints.get(s.id)
    if (!p) { const l = liveryOf(s.craft); if (this.paints.size > 3000) this.paints.clear(); this.paints.set(s.id, (p = { body: new THREE.Color(l.body).multiplyScalar(0.88), tail: new THREE.Color(l.tail), engine: new THREE.Color(l.engine).multiplyScalar(0.88) })) }
    return p
  }

  /** compile what a first aircraft will need, before there is one */
  warm(): THREE.Object3D { this.made = false; this.pool(kind('a320')); return this.group }

  update(shown: Iterable<Shown>, v: FlightView): void {
    const t0 = performance.now(), eye = v.camera.position, u = flightUniforms, pixel = (2 * Math.tan((v.camera.fov * Math.PI) / 360)) / Math.max(0.01, v.camera.zoom) / Math.max(1, v.height)
    this.main = v.camera; this.cloudy = !!v.clouds?.mesh.visible && !!v.clouds.picture.value; this.veil = v.veil
    u.uPixel.value = pixel; u.uNight.value = v.night; u.uScreen.value.set(v.width, v.height)
    u.tCloud.value = v.clouds?.picture.value ?? null; u.tCloudFar.value = v.clouds?.far.value ?? null
    for (const p of this.pools.values()) p.n = 0
    this.nS = this.nL = 0
    this.made = false
    const look = v.camera.matrixWorld.elements, wide = Math.hypot(1, Math.tan((v.camera.fov * Math.PI) / 360) * Math.max(1, v.camera.aspect)), least = 1 / wide - 0.12
    const span = v.air.high.cover, cold = v.air.temperature, damp = Math.max(0, Math.min(1, (span - 0.1) / 0.35))
    let draws = 0
    for (const s of shown) {
      const dx = s.x - eye.x, dy = s.y - eye.y, dz = s.z - eye.z, d = Math.hypot(dx, dy, dz)
      const ahead = -(dx * look[8] + dy * look[9] + dz * look[10]) / Math.max(1, d), seen = ahead > least || d < 400, k = s.craft.kind, px = k.length / Math.max(1, d) / pixel
      const c = this.paint(s)
      if (v.contrails > 0 && !k.engines.prop && !k.rotor && s.above > 7800 && cold - 0.0065 * s.above < -41) this.trail(s, v.contrails, damp)
      if (!seen) continue
      const shape = Math.min(1, Math.max(0, (px - STROKES) / (SHAPE - STROKES)))
      if (shape > 0) {
        const p = this.pool(k)
        if (p && p.n < MOST_SHAPES) {
          const i = p.n++, [nose, back, state, body, tail, engine] = p.of
          p.at.setXYZW(i, s.x, s.y, s.z, s.show * Math.min(1, shape * 2))
          nose.setXYZ(i, ...s.nose); back.setXYZ(i, ...s.back)
          state.setXYZW(i, s.gear, s.flaps, (v.clock * (k.rotor ? 38 : 60) + (s.id.length * 7)) % (2 * Math.PI), 0)
          body.setXYZ(i, c.body.r, c.body.g, c.body.b); tail.setXYZ(i, c.tail.r, c.tail.g, c.tail.b); engine.setXYZ(i, c.engine.r, c.engine.g, c.engine.b)
        }
      }
      if (shape < 1) this.far(s, k, c, (1 - Math.max(0, shape * 2 - 1)) * s.show)
      this.lamps(s, k, d, dx, dy, dz, v)
    }
    for (const p of this.pools.values()) {
      p.geo.instanceCount = p.n
      if ((p.mesh.visible = p.n > 0)) { draws++; push(p.row, p.n) }
    }
    this.strokeGeo.instanceCount = this.nS; this.lampGeo.instanceCount = this.nL
    for (const a of this.strokes) push(a, this.nS)
    push(this.lampAt, this.nL); push(this.lampPaint, this.nL)
    for (const [m, n] of [[this.group.children[0], this.nS], [this.group.children[1], this.nL]] as const) { m.visible = n > 0; if (n) draws++ }
    const st = this.stats
    st.shapes = [...this.pools.values()].reduce((n, p) => n + p.n, 0); st.strokes = this.nS; st.lamps = this.nL; st.draws = draws; st.ms = st.ms * 0.95 + (performance.now() - t0) * 0.05
  }

  private stroke(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number, r: number, g: number, b: number, alpha: number, soft: number, from: number, to: number): void {
    if (this.nS >= MOST_STROKES) return
    const i = this.nS++, [F, T, P, S] = this.strokes
    F.setXYZW(i, ax, ay, az, aw); T.setXYZW(i, bx, by, bz, bw); P.setXYZW(i, r, g, b, alpha); S.setXYZ(i, soft, from, to)
  }

  /** a hull and a pair of wings, as wide as they are; the material dims what is thinner than a pixel */
  private far(s: Shown, k: Kind, c: Paint, alpha: number): void {
    if (alpha <= 0.01) return
    const [nx, ny, nz] = s.nose, [ux, uy, uz] = s.back, a = k.length * k.gear, b = a - k.length, h = k.axis, x = s.x + ux * h, y = s.y + uy * h, z = s.z + uz * h, p = c.body
    this.stroke(x + nx * a, y + ny * a, z + nz * a, k.body * 0.8, x + nx * b, y + ny * b, z + nz * b, k.body * 0.6, p.r, p.g, p.b, alpha, 0, 1, 1)
    if (k.rotor) return
    const rx = ny * uz - nz * uy, ry = nz * ux - nx * uz, rz = nx * uy - ny * ux, w = k.span / 2, back = (w * Math.tan((k.wing.sweep * Math.PI) / 180)) * 0.6, deep = (k.wing.root + k.wing.tip) * 0.42
    for (const q of [1, -1]) this.stroke(x + nx * 1, y + ny * 1, z + nz * 1, deep, x - nx * back + rx * w * q, y - ny * back + ry * w * q, z - nz * back + rz * w * q, k.wing.tip, 0.4, 0.42, 0.44, alpha, 0, 1, 1)
    this.stroke(x + nx * (b + k.length * 0.12), y + ny * (b + k.length * 0.12), z + nz * (b + k.length * 0.12), k.length * 0.13, x + nx * b + ux * (k.height - h), y + ny * b + uy * (k.height - h), z + nz * b + uz * (k.height - h), k.length * 0.06, c.tail.r, c.tail.g, c.tail.b, alpha, 0, 1, 1)
  }

  /** ice behind the engines: a mile or two in dry air, all across the sky where cirrus stands already */
  private trail(s: Shown, much: number, damp: number): void {
    const v = Math.hypot(s.vx, s.vy, s.vz) || 1, ux = s.vx / v, uy = s.vy / v, uz = s.vz / v, k = s.craft.kind
    const long = (2600 + ((s.id.charCodeAt(s.id.length - 1) * 137) % 1800)) * (1 + damp * 14), y = s.y + k.axis, start = k.length * 0.9, cuts = [0, 0.06, 0.25, 0.6, 1]
    const wide = (t: number) => k.span * 0.32 + (long * t) ** 0.62 * (0.8 + damp * 0.9), dense = (t: number) => (1 - t) ** 1.3 * (0.85 - 0.25 * damp * t)
    for (let i = 0; i < 4; i++) {
      const a = start + long * cuts[i], b = start + long * cuts[i + 1]
      this.stroke(s.x - ux * a, y - uy * a, s.z - uz * a, wide(cuts[i]), s.x - ux * b, y - uy * b, s.z - uz * b, wide(cuts[i + 1]), 1, 1, 1, Math.min(1, much) * s.show, 1, i ? dense(cuts[i]) : 0.5, dense(cuts[i + 1]))
    }
  }

  private lamps(s: Shown, k: Kind, d: number, dx: number, dy: number, dz: number, v: FlightView): void {
    // by day an eye has the whole sky to see them against
    const eye = (0.02 + 0.98 * v.night) * 100_000 * s.show, [nx, ny, nz] = s.nose, [ux, uy, uz] = s.back, d2 = d * d + 400
    if ((CANDELA.landing * eye) / d2 < 0.004) return
    const rx = ny * uz - nz * uy, ry = nz * ux - nx * uz, rz = nx * uy - ny * ux
    // toward the eye, in the aircraft's own ways: forward, up, right
    const f = -(dx * nx + dy * ny + dz * nz) / d, r = -(dx * rx + dy * ry + dz * rz) / d, w = v.clock + (s.id.charCodeAt(s.id.length - 1) % 13) * 0.17
    const flash = w % 1.15, strobe = flash < 0.05 || (flash > 0.16 && flash < 0.21), beacon = (w * 0.9) % 1 < 0.14, small = k.sort === 'light'
    for (const l of this.pool(k)?.lamps ?? []) {
      let cd = CANDELA[l.sort]
      if (l.sort === 'strobe') { if (!strobe || s.ground) continue } else if (l.sort === 'beacon') { if (!beacon) continue }
      else if (l.sort === 'landing') {
        if (s.above > LIGHTS_ON || (s.ground && s.speed < 3) || s.gear + s.flaps < (small || k.rotor ? 0 : 0.02) && s.above > 2000) continue
        cd *= (small ? 0.35 : 1) * Math.max(0.0004, Math.max(0, f) ** 40)
      } else if (l.sort === 'red') { if (r > 0.1 || f < -0.35) continue } else if (l.sort === 'green') { if (r < -0.1 || f < -0.35) continue } else if (f > 0.5) continue
      const bright = (cd * eye) / d2
      if (bright < 0.004 || this.nL >= MOST_LAMPS) continue
      const [x, y, z] = l.at, i = this.nL++, c = COLOUR[l.sort], shine = Math.min(l.sort === 'landing' ? 9 : 5, bright)
      this.lampAt.setXYZW(i, s.x + nx * x + ux * y + rx * z, s.y + ny * x + uy * y + ry * z, s.z + nz * x + uz * y + rz * z, 3 + 2.2 * Math.log2(1 + Math.min(200, bright)) * (0.4 + 0.6 * v.night))
      this.lampPaint.setXYZ(i, c[0] * shine, c[1] * shine, c[2] * shine)
    }
  }

  clear(): void { for (const m of this.group.children) m.visible = false }
}

/** sends only what was filled */
function push(a: THREE.InstancedBufferAttribute | THREE.InstancedInterleavedBuffer, n: number): void {
  if (!n) return
  a.clearUpdateRanges(); a.addUpdateRange(0, n * ('stride' in a ? a.stride : a.itemSize)); a.needsUpdate = true
}
