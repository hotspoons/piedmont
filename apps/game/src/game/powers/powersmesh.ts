// Everything of game/powers there is to see: what flies, what bursts, shells round people, and the
// things lying about. One batch a shape, however many there are, all made and compiled together before
// the first of them is needed.
//
// LIGHT IS ADDED, NOT CAST. A glow is a shape drawn over the picture in its own colour; nothing here is
// a lamp, because a lamp that comes and goes changes every shader in the scene.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Soul } from '../npc/brain'
import type { Pickup, PickupGives } from './pickups'
import type { Powers } from './powers'

interface Batch { mesh: THREE.InstancedMesh; n: number; cap: number }

const flat = (g: THREE.BufferGeometry) => { const o = g.index ? g.toNonIndexed() : g; o.deleteAttribute('uv'); return o }
const join = (...g: THREE.BufferGeometry[]) => mergeGeometries(g.map(flat), false)
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)

/** what each kind lying about looks like, about half a metre across */
const SHAPES: Record<PickupGives, () => THREE.BufferGeometry> = {
  health: () => join(box(0.5, 0.17, 0.17), box(0.17, 0.5, 0.17)),
  breath: () => join(new THREE.SphereGeometry(0.17, 14, 10).translate(0, -0.06, 0), new THREE.ConeGeometry(0.145, 0.3, 14).translate(0, 0.16, 0)),
  weapon: () => join(box(0.56, 0.11, 0.08, 0.04, 0.05), box(0.12, 0.24, 0.07, -0.18, -0.09), box(0.05, 0.06, 0.05, 0.08, -0.04)),
  spell: () => join(new THREE.OctahedronGeometry(0.2).scale(0.75, 1.5, 0.75), new THREE.TorusGeometry(0.27, 0.022, 6, 24).rotateX(1.2)),
  token: () => join(new THREE.CylinderGeometry(0.15, 0.19, 0.34, 6), new THREE.ConeGeometry(0.22, 0.16, 6).translate(0, 0.25, 0), new THREE.CylinderGeometry(0.21, 0.21, 0.05, 6).translate(0, -0.19, 0), new THREE.TorusGeometry(0.08, 0.018, 5, 14).translate(0, 0.38, 0)),
}

export class PowersMesh {
  readonly group = new THREE.Group()
  private readonly all: Batch[] = []
  private readonly core: Batch
  private readonly glow: Batch
  private readonly ring: Batch
  private readonly cone: Batch
  private readonly beam: Batch
  private readonly lying: Record<PickupGives, Batch>
  ms = 0

  constructor() {
    this.group.name = 'powers'
    const add = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
    const solid = new THREE.MeshBasicMaterial({ toneMapped: false })
    const thing = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.1, emissive: 0x302c26 })
    this.core = this.batch('core', new THREE.IcosahedronGeometry(1, 2), solid, 260)
    this.glow = this.batch('glow', new THREE.IcosahedronGeometry(1, 3), add, 420)
    this.ring = this.batch('ring', new THREE.RingGeometry(0.8, 1, 48).rotateX(-Math.PI / 2), add, 160)
    // opens along +x, one long and one wide
    this.cone = this.batch('cone', new THREE.CylinderGeometry(0.5, 0.08, 1, 24, 1, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0), add, 24)
    this.beam = this.batch('beam', new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0), add, 120)
    this.lying = Object.fromEntries(Object.entries(SHAPES).map(([k, g]) => [k, this.batch(k, g(), thing, 80)])) as Record<PickupGives, Batch>
  }

  private batch(name: string, g: THREE.BufferGeometry, m: THREE.Material, cap: number): Batch {
    const mesh = new THREE.InstancedMesh(g, m, cap)
    mesh.name = `powers:${name}`
    mesh.frustumCulled = false
    mesh.count = 0
    mesh.visible = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3)
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
    this.group.add(mesh)
    const b = { mesh, n: 0, cap }
    this.all.push(b)
    return b
  }

  /** one of each far under the world, so that they are compiled before anybody needs them */
  warm(at: THREE.Vector3): void {
    M.makeTranslation(at.x, at.y - 500, at.z)
    for (const b of this.all) { b.mesh.visible = true; b.mesh.count = 1; b.mesh.setMatrixAt(0, M); b.mesh.instanceMatrix.needsUpdate = true }
  }

  private put(b: Batch, k = 1): void {
    if (b.n >= b.cap) return
    b.mesh.setMatrixAt(b.n, M)
    b.mesh.setColorAt(b.n++, D.copy(C).multiplyScalar(k))
  }
  private ball(b: Batch, x: number, y: number, z: number, r: number, k = 1): void {
    M.makeScale(r, r, r).setPosition(x, y, z)
    this.put(b, k)
  }

  /** once a frame: everything written again. Places are the site's; three has y up and north at -z */
  sync(p: Powers | null, lying: readonly Pickup[], eye: THREE.Vector3, me: Soul | null, inside: boolean, time: number): void {
    const t0 = performance.now()
    for (const b of this.all) b.n = 0
    if (p) {
      for (const s of p.shots) {
        C.set(s.colour)
        if (s.round) {
          // a streak as long as a sixtieth of a second's flight
          const l = Math.min(9, s.gone, Math.hypot(s.vx, s.vy, s.vz) / 60)
          if (l <= 0) continue
          V.set(-s.vx, -s.vz, s.vy).normalize()
          M.compose(W.set(s.x, s.z, -s.y), Q.setFromUnitVectors(X, V), S.set(l, 0.025, 0.025))
          this.put(this.beam, 1.2)
          continue
        }
        const r = Math.max(0.13, Math.min(0.3, s.burst ? 0.26 : s.thick * 0.5)), beat = 1 + Math.sin(time * 40 + s.n) * 0.12
        this.ball(this.glow, s.x, s.z, -s.y, r * 2.6 * beat, 0.4)
        this.ball(this.glow, s.x - s.vx * 0.018, s.z - s.vz * 0.018, -s.y + s.vy * 0.018, r * 1.7, 0.35)
        this.ball(this.glow, s.x - s.vx * 0.036, s.z - s.vz * 0.036, -s.y + s.vy * 0.036, r * 1.1, 0.25)
        C.lerp(WHITE, 0.6)
        this.ball(this.core, s.x, s.z, -s.y, r)
      }
      for (const f of p.fx) {
        const k = Math.min(1, (p.t - f.at) / f.lasts), fade = (1 - k) * (1 - k)
        C.set(f.colour)
        if (f.kind === 'flash') this.ball(this.glow, f.x, f.z, -f.y, f.size * (0.5 + k * 0.6), fade)
        else if (f.kind === 'ring') {
          const r = f.size * (0.15 + 0.85 * (1 - (1 - k) * (1 - k)))
          M.makeScale(r, 1, r).setPosition(f.x, f.z - 0.4, -f.y)
          this.put(this.ring, fade * 1.4)
          // the eye inside a shell this size would see nothing else
          if (Math.hypot(eye.x - f.x, eye.y - f.z, eye.z + f.y) > r * 1.05) this.ball(this.glow, f.x, f.z, -f.y, r * 0.9, fade * 0.25)
        } else {
          const l = f.kind === 'beam' ? Math.hypot(f.tx - f.x, f.ty - f.y, f.tz - f.z) : f.size * (0.2 + 0.8 * k)
          if (f.kind === 'beam') V.set(f.tx - f.x, f.tz - f.z, f.y - f.ty).normalize()
          else V.set(f.tx, f.tz, -f.ty).normalize()
          const w = f.kind === 'beam' ? f.size : l * 0.55
          M.compose(W.set(f.x, f.z, -f.y), Q.setFromUnitVectors(X, V), S.set(l, w, w))
          this.put(f.kind === 'beam' ? this.beam : this.cone, f.kind === 'beam' ? fade * 1.5 : fade * 0.35)
        }
      }
      const c = p.crowd
      const about = (s: Soul, mine: boolean) => {
        const h = p.peek(s.e)
        if (!h || (!h.ward && !h.haste && !h.charge) || Math.hypot(s.x - eye.x, s.y + eye.z) > 150) return
        if (h.ward && !(mine && inside)) {
          C.set(h.ward.colour)
          const r = (s.afoot ? 1.1 : 2.6) * (1 + Math.sin(time * 5) * 0.015), left = Math.max(0, h.ward.left / h.ward.of)
          // hoops rather than a ball: a filled shell hides the one inside it. As it wears down they thin out
          this.ball(this.glow, s.x, s.z + 0.95, -s.y, r, 0.035)
          for (let i = 0; i < 5; i++) {
            const u = (((i / 5 + time * 0.12) % 1) * 2 - 1) * 0.94, w = r * Math.sqrt(1 - u * u)
            M.makeScale(w, 1, w).setPosition(s.x, s.z + 0.95 + u * r, -s.y)
            this.put(this.ring, (0.12 + 0.5 * left) * (1 - u * u))
          }
        }
        if (h.haste) {
          C.set(h.haste.colour)
          const r = 0.55 + ((time * 2.2) % 1) * 0.5
          M.makeScale(r, 1, r).setPosition(s.x, s.z + 0.08, -s.y)
          this.put(this.ring, 0.5 * (1.05 - r))
        }
        if (h.charge) {
          // what gives them away: a light that gathers in front of the chest
          const k = Math.min(1, (p.t - h.charge.from) / Math.max(0.05, h.charge.until - h.charge.from))
          C.set(h.charge.spell?.colour ?? '#ff6a4a')
          const x = s.x + Math.cos(s.yaw) * 0.55, y = s.y + Math.sin(s.yaw) * 0.55
          this.ball(this.glow, x, s.z + 1.35, -y, 0.12 + k * 0.32, 0.5 + k * 0.6)
          this.ball(this.core, x, s.z + 1.35, -y, 0.03 + k * 0.08)
        }
      }
      if (me) about(me, true)
      for (const n of c.list) about(n, false)
    }
    for (const q of lying) {
      if (q.backAt) continue
      const d = Math.hypot(q.x - eye.x, q.z - eye.y, q.y + eye.z)
      C.setHex(q.colour)
      if (q.beam && d < 2500) {
        // a light over it that stands out from a long way off: wider with distance so it does not vanish
        const w = Math.max(0.35, d * 0.0035)
        M.compose(W.set(q.x, q.z + 1, -q.y), Q.setFromUnitVectors(X, UP), S.set(140, w, w))
        this.put(this.beam, Math.min(0.5, 0.16 + d * 0.0006))
      }
      if (d > 260) continue
      // seen from the air it has to be bigger than it is
      const k = 1 + Math.min(3, Math.max(0, d - 25) / 45)
      M.compose(W.set(q.x, q.z + 0.75 * k + Math.sin(time * 2 + q.n) * 0.07, -q.y), Q.setFromAxisAngle(UP, time * 1.4 + q.n), S.setScalar(k))
      this.put(this.lying[q.gives])
      this.ball(this.glow, W.x, W.y, W.z, 0.42 * k, 0.1)
      M.makeScale(0.6 * k, 1, 0.6 * k).setPosition(q.x, q.z + 0.06, -q.y)
      this.put(this.ring, 0.5)
    }
    for (const b of this.all) {
      b.mesh.count = b.n
      b.mesh.visible = b.n > 0
      if (!b.n) continue
      for (const [a, size] of [[b.mesh.instanceMatrix, 16], [b.mesh.instanceColor!, 3]] as const) {
        a.clearUpdateRanges()
        a.addUpdateRange(0, b.n * size)
        a.needsUpdate = true
      }
    }
    this.ms = performance.now() - t0
  }

  get draws(): number { return this.all.reduce((n, b) => n + Number(b.mesh.visible), 0) }

  dispose(): void {
    this.group.removeFromParent()
    const mats = new Set(this.all.map((b) => b.mesh.material as THREE.Material))
    for (const b of this.all) { b.mesh.geometry.dispose(); b.mesh.dispose() }
    for (const m of mats) m.dispose()
  }
}

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), W = new THREE.Vector3(), S = new THREE.Vector3()
const X = new THREE.Vector3(1, 0, 0), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color(), D = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1)
