// Everybody drawn at once: one figure, cut into its parts and its colours, each part one batch.
//
// THE FIGURE IS THE PLAYER'S OWN (`Person`, game/modes/figures.ts), not a second one. One of them is
// built here and never drawn: it is the puppet. For each person it is put in their pose, and where
// its joints end up is written into the batches. So the number of draws is the number of parts,
// whether there are five people or two hundred, and whatever is done to the figure is done to all.
//
// The figure's colours are in its vertices. Each mesh is cut by colour into slots (shirt, trousers,
// skin, hair, and what never changes), and a slot's colour is the instance's.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Person, type Pose } from '../modes/figures'
import type { Body, Crowd } from './crowd'
import type { Soul } from './brain'
import { floored } from './fight'
import { HELD, type Held } from './held'
import { fightPose } from './poses'

type Slot = 'top' | 'legs' | 'skin' | 'hair' | 'fixed'
/** what the puppet is painted with, so its meshes can be cut up again: colours nothing else in it uses */
const KEY = { top: 0x00ff00, legs: 0x0000ff }

/**
 * What is held, in the forearm's own frame: the hand is at y = -FORE, away from the elbow is -y, and with
 * the arm raised in front +x is up. A barrel lies along the arm; a club stands across it.
 */
const slab = (long: number, high: number, wide: number, x: number, y: number) => new THREE.BoxGeometry(high, long, wide).translate(x, -Person.FORE + y, 0)
const HOLD: Record<Held, () => THREE.BufferGeometry> = {
  short: () => mergeGeometries([slab(0.19, 0.035, 0.03, 0.045, -0.07), slab(0.04, 0.12, 0.028, -0.02, 0)]),
  long: () => mergeGeometries([slab(0.46, 0.055, 0.045, 0.04, -0.12), slab(0.34, 0.022, 0.022, 0.05, -0.5), slab(0.2, 0.09, 0.035, 0.015, 0.2), slab(0.05, 0.15, 0.03, -0.055, -0.14), slab(0.04, 0.1, 0.03, -0.03, 0)]),
  tube: () => mergeGeometries([new THREE.CylinderGeometry(0.055, 0.055, 1, 12).translate(0.1, -Person.FORE - 0.1, 0), new THREE.CylinderGeometry(0.05, 0.085, 0.16, 12).translate(0.1, -Person.FORE + 0.46, 0), slab(0.04, 0.12, 0.03, 0, 0)]),
  club: () => mergeGeometries([new THREE.CylinderGeometry(0.014, 0.014, 0.62, 8).rotateZ(-Math.PI / 2 - 0.25).translate(0.2, -Person.FORE - 0.05, 0), new THREE.CylinderGeometry(0.014, 0.014, 0.12, 8).rotateZ(0.5).translate(0.5, -Person.FORE - 0.17, 0)]),
  lump: () => new THREE.SphereGeometry(0.045, 10, 8).translate(0.03, -Person.FORE - 0.02, 0),
}

/** one of them, for a hand that is not the crowd's (powers/armout.ts) */
export const heldShape = (h: Held): THREE.BufferGeometry => HOLD[h]()

/** marks of blows on screen at once */
const SPARKS = 24

interface Batch {
  mesh: THREE.InstancedMesh
  slot: Slot
  /** which of the puppet's meshes this part is: one, or a left and a right */
  parts: THREE.Mesh[]
  arm: boolean
}

const near = (r: number, g: number, b: number, c: THREE.Color) => Math.abs(r - c.r) + Math.abs(g - c.g) + Math.abs(b - c.b) < 0.004

export class CrowdMesh {
  readonly group = new THREE.Group()
  private readonly puppet = new Person({ top: KEY.top, legs: KEY.legs })
  private readonly batches: Batch[] = []
  private readonly bars: THREE.InstancedMesh
  private readonly cap: number
  /** instances written this frame, and what writing them took, ms */
  drawn = 0
  ms = 0
  /** what is in people's hands: a batch for each shape */
  private readonly held: Record<Held, THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>>
  private time = 0
  private readonly sparks: { x: number; y: number; z: number; size: number; hex: number; t: number; turn: number }[] = []

  constructor(cap: number) {
    this.cap = cap
    this.group.name = 'people'
    const meshes: THREE.Mesh[] = []
    this.puppet.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh) })
    // the two sides of a body are the same shapes: one batch for both
    const alike = new Map<string, THREE.Mesh[]>()
    for (const m of meshes) {
      const g = m.geometry, p = g.getAttribute('position')
      g.computeBoundingBox()
      const b = g.boundingBox!
      const key = [p.count, ...b.min.toArray(), ...b.max.toArray()].map((v) => v.toFixed(3)).join()
      alike.set(key, [...(alike.get(key) ?? []), m])
    }
    const material = (meshes[0].material as THREE.MeshStandardMaterial).clone()
    material.name = 'people'
    // the arms are the parts that hang from the shoulders: for the player's own hands in first person
    for (const parts of alike.values()) {
      let arm = false
      for (let o: THREE.Object3D | null = parts[0]; o && o !== this.puppet.root; o = o.parent) if (Math.abs(o.position.z) > 0.15) arm = true
      for (const [slot, g] of cut(parts[0].geometry)) {
        const mesh = new THREE.InstancedMesh(g, material, cap * parts.length)
        mesh.name = `people:${slot}`
        mesh.castShadow = mesh.receiveShadow = true
        mesh.frustumCulled = false
        mesh.count = 0
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * parts.length * 3).fill(1), 3)
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
        this.batches.push({ mesh, slot, parts, arm })
        this.group.add(mesh)
      }
    }
    const steel = new THREE.MeshStandardMaterial({ name: 'people:held', color: 0x33363b, roughness: 0.45, metalness: 0.55 })
    this.held = Object.fromEntries(HELD.map((k) => {
      const mesh = new THREE.InstancedMesh(HOLD[k](), steel, cap)
      mesh.name = `people:${k}`
      mesh.castShadow = true
      mesh.frustumCulled = false
      mesh.count = 0
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.group.add(mesh)
      return [k, mesh]
    })) as unknown as typeof this.held
    const bar = new THREE.PlaneGeometry(1, 1)
    this.bars = new THREE.InstancedMesh(bar, new THREE.MeshBasicMaterial({ toneMapped: false }), cap * 2 + SPARKS * 3)
    this.bars.name = 'people:bars'
    this.bars.frustumCulled = false
    this.bars.count = 0
    this.bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.bars.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array((cap * 2 + SPARKS * 3) * 3).fill(1), 3)
    this.bars.instanceColor.setUsage(THREE.DynamicDrawUsage)
    this.group.add(this.bars)
  }

  get draws(): number { return this.batches.length + 1 + HELD.length }

  /** one of everything, out of sight under the world, so its shaders are made before anybody needs them */
  warm(at: THREE.Vector3): void {
    M.makeTranslation(at.x, at.y - 500, at.z)
    for (const m of [...this.batches.map((b) => b.mesh), ...HELD.map((k) => this.held[k]), this.bars]) { m.visible = true; m.count = 1; m.setMatrixAt(0, M); m.instanceMatrix.needsUpdate = true }
  }

  /** Once a frame, after the crowd has moved. `hands`: the player's own arms, seen from inside. */
  sync(crowd: Crowd, camera: THREE.Camera, dt: number, far: number, hands: { soul: Soul; eye: THREE.Vector3; yaw: number; pitch: number; phase: number; amount: number } | null, mine: Person | null = null): void {
    const t0 = performance.now()
    const time = (this.time += dt)
    let n = 0, bars = 0
    for (const k of HELD) this.held[k].count = 0
    if (mine && crowd.me.f.holds && mine.root.visible) { mine.hands[1].updateWorldMatrix(true, false); this.grip(crowd.me.f.holds, mine) }
    const eye = camera.position
    F.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth)
    for (const b of crowd.list) {
      if (n >= this.cap) break
      const dx = b.x - eye.x, dz = -b.y - eye.z, dy = b.z - eye.y, d = Math.hypot(dx, dy, dz)
      if (d > far) continue
      // their shadow may be in the picture when they are not: only what is well outside is left out
      S.center.set(b.x, b.z + 1, -b.y)
      S.radius = d < 60 ? 7 : 3
      if (!F.intersectsSphere(S)) continue
      this.pose(b, crowd, time)
      this.write(n++, b, false)
      if (b.f.holds) this.grip(b.f.holds, this.puppet)
      bars = this.bar(b, crowd, camera, d, bars)
    }
    if (hands && n < this.cap) {
      const { soul, eye: at, yaw, pitch, phase, amount } = hands
      const shown = fightPose(soul.f, crowd.rules, true, phase, amount)
      if (shown) this.puppet.set({ ...shown.pose, legL: [0, 0], legR: [0, 0], hips: 0, lean: 0 })
      const root = this.puppet.root
      // the shoulders a hand's breadth under the eye, turned with the head
      root.rotation.set(0, yaw, pitch, 'YZX')
      root.position.set(0.05, -1.62, 0).applyEuler(root.rotation).add(at)
      root.scale.setScalar(1)
      root.updateMatrixWorld(true)
      this.write(n++, null, true)
      if (soul.f.holds) this.grip(soul.f.holds, this.puppet)
    }
    this.drawn = n
    for (const b of this.batches) {
      b.mesh.count = n * b.parts.length
      this.flush(b.mesh)
    }
    for (const k of HELD) this.flush(this.held[k])
    this.bars.count = this.flashes(camera, dt, bars)
    this.flush(this.bars)
    this.ms = performance.now() - t0
  }

  /** a mark where a blow landed: a star that opens and is gone in a sixth of a second */
  spark(x: number, y: number, z: number, size: number, hex: number): void {
    if (this.sparks.length >= SPARKS) this.sparks.shift()
    this.sparks.push({ x, y, z, size, hex, t: 0, turn: Math.random() * Math.PI })
  }

  private flashes(camera: THREE.Camera, dt: number, n: number): number {
    for (let i = this.sparks.length - 1; i >= 0; i--) if ((this.sparks[i].t += dt) > 0.16) this.sparks.splice(i, 1)
    for (const s of this.sparks) {
      const k = s.t / 0.16, long = s.size * (0.5 + k * 1.1), wide = s.size * 0.2 * (1 - k)
      for (let j = 0; j < 3; j++) {
        Q.setFromAxisAngle(A.set(0, 0, 1), s.turn + (j * Math.PI) / 3).premultiply(camera.quaternion)
        this.bars.setMatrixAt(n, M.compose(V.set(s.x, s.y, s.z), Q, A.set(long, Math.max(0.001, wide), 1)))
        this.bars.setColorAt(n++, C.setHex(s.hex))
      }
    }
    return n
  }

  private grip(k: Held, p: Person): void {
    const m = this.held[k]
    if (m.count < this.cap) m.setMatrixAt(m.count++, p.hands[1].matrixWorld)
  }

  /** only what was written goes to the card */
  private flush(m: THREE.InstancedMesh): void {
    m.visible = m.count > 0
    if (!m.count) return
    for (const [a, size] of [[m.instanceMatrix, 16], [m.instanceColor, 3]] as const) {
      if (!a) continue
      a.clearUpdateRanges()
      a.addUpdateRange(0, m.count * size)
      a.needsUpdate = true
    }
  }

  private pose(b: Body, crowd: Crowd, time: number): void {
    const sp = Math.hypot(b.vx, b.vy), amount = Math.min(1, sp / 1.2)
    const shown = fightPose(b.f, crowd.rules, b.foe !== 0 && sp < 3, b.phase, amount)
    const p = this.puppet, root = p.root, k = b.spec.actor.body.height / 1.8
    let over = 0
    if (shown) { p.set(shown.pose as Pose); over = shown.over }
    else if (b.aloft) p.air(b.vz)
    else p.walk(b.phase, amount, Math.min(1, Math.max(0, (sp - 2.2) / 3)), time + b.e)
    // along the ground they fell on, up the slope or down it
    over -= b.f.fell * b.lie * Math.abs(Math.sin(over))
    // flat on the ground is a body's own thickness above it
    root.position.set(b.x, b.z + Math.abs(Math.sin(over)) * 0.15 * k, -b.y)
    root.rotation.set(0, b.yaw, over, 'YZX')
    root.scale.set(k * widthOf(b), k, k * widthOf(b))
    root.updateMatrixWorld(true)
  }

  private write(i: number, b: Body | null, hands: boolean): void {
    for (const { mesh, slot, parts, arm } of this.batches) {
      for (let j = 0; j < parts.length; j++) {
        const at = i * parts.length + j
        if (hands && !arm) mesh.setMatrixAt(at, NONE)
        else mesh.setMatrixAt(at, parts[j].matrixWorld)
        C.setHex(slot === 'fixed' ? 0xffffff : b ? b.spec.look[slot] : slot === 'skin' ? 0xb98463 : 0x2f5d8c)
        mesh.setColorAt(at, C)
      }
    }
  }

  private bar(b: Body, crowd: Crowd, camera: THREE.Camera, d: number, n: number): number {
    const how = b.spec.bar
    if (how === 'never' || b.f.act === 'out' || d > 45 || (how === 'hurt' && crowd.t > b.barUntil) || n + 2 > this.cap * 2) return n
    // no bigger on the screen than it is at three and a half metres
    const near = Math.min(1, d / 3.5), w = 0.7 * near, h = 0.075 * near, edge = 0.05 * near, left = b.f.hp / b.f.max
    const y = b.z + (floored(b.f) ? 0.7 : b.spec.actor.body.height + 0.24)
    A.setFromMatrixColumn(camera.matrixWorld, 0)
    M.makeRotationFromQuaternion(camera.quaternion).scale(V.set(w + edge, h + edge, 1)).setPosition(b.x, y, -b.y)
    this.bars.setMatrixAt(n, M)
    this.bars.setColorAt(n, C.setHex(0x101418))
    V.set(b.x, y, -b.y).addScaledVector(A, -(w * (1 - left)) / 2).addScaledVector(A.setFromMatrixColumn(camera.matrixWorld, 2), 0.02)
    M.makeRotationFromQuaternion(camera.quaternion).scale(A.set(Math.max(0.001, w * left), h, 1)).setPosition(V)
    this.bars.setMatrixAt(n + 1, M)
    const stance = crowd.stance(b.team, crowd.me.team)
    this.bars.setColorAt(n + 1, C.setHex(stance === 'friend' ? 0x4fc38a : stance === 'foe' ? 0xe0503a : 0xd8c05a))
    return n + 2
  }

  dispose(): void {
    this.group.removeFromParent()
    for (const b of this.batches) { b.mesh.geometry.dispose(); b.mesh.dispose() }
    ;(this.batches[0]?.mesh.material as THREE.Material | undefined)?.dispose()
    for (const k of HELD) { this.held[k].geometry.dispose(); this.held[k].dispose() }
    this.held.short.material.dispose()
    this.bars.geometry.dispose()
    ;(this.bars.material as THREE.Material).dispose()
    this.bars.dispose()
    this.puppet.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
  }
}

/** a heavier body is a broader one: the figure is drawn at about 80 kg for its height */
function widthOf(b: Body): number {
  const { mass, height } = b.spec.actor.body
  return Math.min(1.35, Math.max(0.92, Math.sqrt(mass / (80 * (height / 1.8) ** 3))))
}

/**
 * One mesh of the figure into its colours. Shirt and trousers are the keys it was painted with; skin
 * and hair are told by their own; what is left (eyes, a mouth, shoes) keeps the colour it has.
 */
function cut(g: THREE.BufferGeometry): [Slot, THREE.BufferGeometry][] {
  const c = g.getAttribute('color'), out = new Map<Slot, number[]>()
  const keys: [Slot, THREE.Color][] = [['top', new THREE.Color(KEY.top)], ['legs', new THREE.Color(KEY.legs)], ['skin', new THREE.Color(0xb98463)], ['hair', new THREE.Color(0x2a1d15)]]
  // the figure's meshes are unindexed: three vertices a triangle, all of one colour
  for (let i = 0; i < c.count; i += 3) {
    const slot = keys.find(([, k]) => near(c.getX(i), c.getY(i), c.getZ(i), k))?.[0] ?? 'fixed'
    out.set(slot, [...(out.get(slot) ?? []), i, i + 1, i + 2])
  }
  return [...out].map(([slot, at]) => {
    const part = new THREE.BufferGeometry()
    for (const name of ['position', 'normal', 'color']) {
      const a = g.getAttribute(name), v = new Float32Array(at.length * 3)
      at.forEach((from, to) => { v[to * 3] = a.getX(from); v[to * 3 + 1] = a.getY(from); v[to * 3 + 2] = a.getZ(from) })
      // white under the instance's own colour
      if (name === 'color' && slot !== 'fixed') v.fill(1)
      part.setAttribute(name, new THREE.BufferAttribute(v, 3))
    }
    const whole = mergeGeometries([part], false)
    part.dispose()
    return [slot, whole]
  })
}

const M = new THREE.Matrix4(), NONE = new THREE.Matrix4().makeScale(0, 0, 0)
const Q = new THREE.Quaternion(), V = new THREE.Vector3(), A = new THREE.Vector3(), C = new THREE.Color(), F = new THREE.Frustum(), S = new THREE.Sphere()
