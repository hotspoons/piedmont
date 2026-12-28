// Puts the wheels of a loaded model on the joints its rig describes, and moves them. This is the thin layer that knows
// the renderer: where a wheel goes is worked out in rig/arms.ts, and which triangles are a wheel in rig/split.ts.
//
// A wheel that is a node by itself keeps its geometry, so that four alike are still one on the graphics card. One that
// is part of a bigger mesh is cut out by its triangles only: the new piece draws from the same corners, so nothing is
// copied and no mesh gets another buffer. Copies of one mesh (EXT_mesh_gpu_instancing) are taken out one by one.
import * as THREE from 'three'
import { type Rig, Rigged } from './rig/arms'
import { refsOf } from './rig/glbtree'
import type { RigModel } from './rig/model'
import { cutWheels } from './rig/split'

/** what the loader knows about where things came from */
export interface FromFile { json: { nodes?: { name?: string; children?: number[] }[] }; associations: Map<unknown, { nodes?: number } | undefined> }
/** how the wheels stand now: from the physics, or null where nobody works it out */
export interface WheelsNow { /** up from rest, m, in the order of the rig */ travel: readonly number[]; /** what the steering asks for, radians to the right */ ask: number }

export interface RigDrawn {
  /** `phase`: how far it has rolled, m */
  move(phase: number, now: WheelsNow): void
  /** nodes the rig names and the model has not */
  missing: string[]
}

/** on a layer nobody looks at: a mesh that is left out and has others hanging from it */
const HIDDEN = (1 << 31) | 0
const Z = new THREE.Vector3(0, 0, 1), axis = new THREE.Vector3(), turn = new THREE.Quaternion()

/** what is under a scene as the wheel finder's plain tree, in the space of `root`. Also for a model that is no glTF */
export function treeOf(root: THREE.Object3D, from?: FromFile): { model: RigModel; objects: THREE.Object3D[] } {
  root.updateWorldMatrix(true, true)
  const back = root.matrixWorld.clone().invert(), objects: THREE.Object3D[] = [], nodes: RigModel['nodes'] = [], place = new Map<THREE.Object3D, number>()
  const refs = from ? refsOf((from.json.nodes ?? []).map((n) => n.name)) : []
  root.traverse((o) => {
    const at = from?.associations.get(o)?.nodes, m = o as THREE.Mesh, g = m.isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh ? m.geometry : null, p = g?.getAttribute('position')
    place.set(o, nodes.length)
    objects.push(o)
    let positions: ArrayLike<number> = []
    if (p) positions = (p as THREE.BufferAttribute).isBufferAttribute && !p.normalized && p.array instanceof Float32Array && p.itemSize === 3 ? p.array : Float32Array.from({ length: p.count * 3 }, (_, i) => p.getComponent(Math.floor(i / 3), i % 3))
    const world = back.clone().multiply(o.matrixWorld).toArray(), copies = o as THREE.InstancedMesh, material = Array.isArray(m.material) ? undefined : m.material?.name
    const prims = p ? [{ positions, index: g!.index?.array ?? null, material }] : []
    nodes.push({ ref: at === undefined ? '' : refs[at] ?? '', name: at === undefined ? (from ? '' : o.name) : from!.json.nodes?.[at]?.name ?? '', parent: o === root ? -1 : place.get(o.parent!) ?? -1, world, prims: copies.isInstancedMesh || o.layers.mask === HIDDEN ? [] : prims })
  })
  return { model: { nodes }, objects }
}

/** the same corners, only some of the triangles */
function part(mesh: THREE.Mesh, tris: number[]): THREE.BufferGeometry {
  const from = mesh.geometry, g = new THREE.BufferGeometry(), index = from.index, count = from.getAttribute('position').count
  for (const [k, a] of Object.entries(from.attributes)) g.setAttribute(k, a)
  Object.assign(g.morphAttributes, from.morphAttributes)
  g.morphTargetsRelative = from.morphTargetsRelative
  const list = count > 65535 ? new Uint32Array(tris.length * 3) : new Uint16Array(tris.length * 3), box = new THREE.Box3(), v = new THREE.Vector3(), p = from.getAttribute('position')
  tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const c = index ? index.getX(t * 3 + k) : t * 3 + k; list[i * 3 + k] = c; box.expandByPoint(v.fromBufferAttribute(p, c)) } })
  g.setIndex(new THREE.BufferAttribute(list, 1))
  g.boundingBox = box
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
  return g
}

/**
 * `scene` hangs under `root`, stood up and scaled; `root` is the vehicle's own space. `droop`: how far a wheel hangs
 * down when nothing is under it.
 */
export function drawRig(root: THREE.Object3D, scene: THREE.Object3D, rig: Rig, from: FromFile, droop: number): RigDrawn {
  root.updateWorldMatrix(true, true)
  const names = (from.json.nodes ?? []).map((n) => n.name), refs = refsOf(names), byRef = new Map(refs.map((r, i) => [r, i])), objects: (THREE.Object3D | undefined)[] = [], missing: string[] = []
  // a node of several materials is a group with a mesh for each: the uppermost is the node
  scene.traverse((o) => { const n = from.associations.get(o)?.nodes; if (n !== undefined) objects[n] ??= o })
  const find = (ref: string): THREE.Object3D | null => {
    const copy = /^#(\d+):(\d+)$/.exec(ref), i = copy ? Number(copy[1]) : byRef.get(ref) ?? (/^#\d+$/.test(ref) ? Number(ref.slice(1)) : -1), o = objects[i]
    if (!o) return null
    if (!copy) return o
    // one of many copies becomes a mesh by itself, and leaves the crowd
    const out = new THREE.Group(), k = Number(copy[2])
    o.traverse((c) => {
      const many = c as THREE.InstancedMesh
      if (!many.isInstancedMesh || k >= many.count) return
      const one = new THREE.Mesh(many.geometry, many.material), m = new THREE.Matrix4()
      many.getMatrixAt(k, m)
      one.applyMatrix4(m)
      const hold = new THREE.Group()
      hold.applyMatrix4(root.matrixWorld.clone().invert().multiply(many.matrixWorld))
      hold.add(one)
      out.add(hold)
      taken.set(many, (taken.get(many) ?? new Set()).add(k))
    })
    if (!out.children.length) return null
    root.add(out)
    out.updateWorldMatrix(true, true)
    return out
  }
  const taken = new Map<THREE.InstancedMesh, Set<number>>(), rigged = new Rigged(rig, droop)
  /* ---- a joint for every wheel: it goes up and leans and steers; inside it, what turns ---- */
  const joints = rigged.wheels.map(({ wheel }, i) => {
    const joint = new THREE.Group(), spin = new THREE.Group(), straight = new THREE.Group(), hold = new THREE.Group()
    joint.name = `wheel:${i}`
    joint.position.set(...wheel.at)
    // the traffic turns the wheels of its cars by this
    spin.userData.rolls = wheel.radius
    root.add(joint)
    joint.add(spin, hold)
    spin.add(straight)
    joint.updateWorldMatrix(true, true)
    return { joint, spin, straight, hold, wheel }
  })
  const put = (list: string[] | undefined, to: THREE.Object3D) => { for (const ref of list ?? []) { const o = find(ref); if (o) to.attach(o); else missing.push(ref) } }
  // all of them are looked up where they stand, before any is moved
  for (const { wheel, straight, hold } of joints) { put(wheel.nodes, straight); put(wheel.still, hold) }
  for (const [many, gone] of taken) {
    const left = Array.from({ length: many.count }, (_, i) => i).filter((i) => !gone.has(i)), m = new THREE.Matrix4()
    if (!left.length) { many.removeFromParent(); continue }
    left.forEach((k, i) => { many.getMatrixAt(k, m); many.setMatrixAt(i, m) })
    many.count = left.length
    many.instanceMatrix.needsUpdate = true
  }

  /* ---- those that are part of something bigger ---- */
  if (rigged.wheels.some(({ wheel }) => wheel.cut)) {
    const { model, objects: all } = treeOf(scene, from), fit = root.matrixWorld.clone().invert().multiply(scene.matrixWorld).toArray()
    const cut = cutWheels(model, fit, rigged.wheels.map((w) => w.wheel)), meshes = new Map<number, Set<number>>()
    for (const s of cut) {
      const mesh = all[s.node] as THREE.Mesh, own = new THREE.Mesh(part(mesh, s.tris), mesh.material)
      own.applyMatrix4(mesh.matrixWorld)
      own.name = mesh.name
      const to = joints[s.wheel][s.turns ? 'straight' : 'hold'], lay = new THREE.Group()
      // from the world into the joint
      lay.applyMatrix4(to.matrixWorld.clone().invert())
      lay.add(own)
      to.add(lay)
      const had = meshes.get(s.node) ?? new Set<number>()
      for (const t of s.tris) had.add(t)
      meshes.set(s.node, had)
    }
    for (const [n, gone] of meshes) {
      const mesh = all[n] as THREE.Mesh, count = (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3, left: number[] = []
      for (let t = 0; t < count; t++) if (!gone.has(t)) left.push(t)
      if (left.length) mesh.geometry = part(mesh, left)
      else if (mesh.children.length) mesh.layers.set(31)
      else mesh.removeFromParent()
    }
  }
  // drawn steered or leaning in the file: put straight, the joint does that from now on
  for (const { straight, hold, wheel } of joints) if (wheel.axis) { straight.quaternion.setFromUnitVectors(axis.set(...wheel.axis).normalize(), Z); hold.quaternion.copy(straight.quaternion) }

  /* ---- the bars and the fork, about the line the front wheel steers about ---- */
  const first = joints[0], lead = rig.axles[0], rake = ((lead.caster_deg ?? 0) * Math.PI) / 180, bars = new THREE.Group(), line = new THREE.Vector3(-Math.sin(rake), Math.cos(rake), 0)
  bars.position.set(first.wheel.at[0], first.wheel.at[1], 0)
  if (rig.bars?.length) { root.add(bars); bars.updateWorldMatrix(true, false); put(rig.bars, bars) }

  return {
    missing,
    move(phase, now) {
      for (const [i, j] of joints.entries()) {
        const s = rigged.stand(i, now.travel, now.ask)
        j.joint.position.set(...s.at)
        j.joint.quaternion.setFromUnitVectors(Z, axis.set(...s.axis))
        j.spin.rotation.z = -(phase / j.wheel.radius) % (Math.PI * 2)
      }
      if (rig.bars?.length) bars.quaternion.copy(turn.setFromAxisAngle(line, -now.ask * (lead.steer ?? 1)))
    },
  }
}

/** the wheels of a body drawn by `drawRig`, or of a copy of it, turned on by some metres: for the traffic */
export function rollOn(rolls: THREE.Object3D[], metres: number): void { for (const o of rolls) o.rotation.z = (o.rotation.z - metres / (o.userData.rolls as number)) % (Math.PI * 2) }
export function rollsOf(o: THREE.Object3D): THREE.Object3D[] { const out: THREE.Object3D[] = []; o.traverse((c) => { if (c.userData.rolls) out.push(c) }); return out }
