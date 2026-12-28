// A .glb as nodes and triangles, for the wheel finder: no renderer, so the services and the tests read a file with the
// very code the page has. The page itself hands over the scene it has loaded already (rigdraw.ts); both give a node the
// same name, so a vehicle file written by one is understood by the other.
import { times, type RigModel, type RigNode, type RigPrim } from './model.ts'

interface Accessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }
interface Prim { attributes: Record<string, number>; indices?: number; mode?: number; material?: number; extensions?: { KHR_draco_mesh_compression?: { bufferView: number; attributes: Record<string, number> } } }
interface Node { name?: string; mesh?: number; skin?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; extensions?: { EXT_mesh_gpu_instancing?: { attributes: Record<string, number> } } }
interface Gltf {
  scene?: number; scenes?: { nodes?: number[] }[]; nodes?: Node[]; meshes?: { primitives: Prim[] }[]; materials?: { name?: string }[]
  accessors?: Accessor[]; bufferViews?: { byteOffset?: number; byteLength: number; byteStride?: number }[]; skins?: { joints: number[]; inverseBindMatrices?: number }[]
}
/** unpacks what a file has packed with Draco: its bytes and the numbers it gave the corners and the joints */
export type Unpack = (bytes: Uint8Array, attributes: Record<string, number>) => { positions: ArrayLike<number>; index: ArrayLike<number> }

const PARTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const WIDTH: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const MOST: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }
export const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** move, turn (x y z w) and stretch as one matrix */
export function placed(t: ArrayLike<number> = [0, 0, 0], q: ArrayLike<number> = [0, 0, 0, 1], s: ArrayLike<number> = [1, 1, 1]): number[] {
  const [x, y, z, w] = [q[0], q[1], q[2], q[3]]
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1,
  ]
}
/** what each node is called in a vehicle file: its name where no other has it, its number otherwise */
export function refsOf(names: (string | undefined)[]): string[] {
  const times = new Map<string, number>()
  for (const n of names) if (n) times.set(n, (times.get(n) ?? 0) + 1)
  return names.map((n, i) => (n && times.get(n) === 1 && n.length <= 80 && !n.startsWith('#') ? n : `#${i}`))
}
/** a mesh that bends with bones, taken apart by the bone each triangle holds to most */
export function byBone(positions: ArrayLike<number>, index: ArrayLike<number> | null, joints: ArrayLike<number>, weights: ArrayLike<number>): Map<number, Int32Array> {
  const main = (v: number) => { let b = 0; for (let k = 1; k < 4; k++) if (weights[v * 4 + k] > weights[v * 4 + b]) b = k; return joints[v * 4 + b] }
  const n = index ? index.length : positions.length / 3, out = new Map<number, number[]>()
  for (let c = 0; c + 2 < n; c += 3) { const v = [0, 1, 2].map((k) => (index ? index[c + k] : c + k)), j = main(v[0]); const l = out.get(j); if (l) l.push(...v); else out.set(j, v) }
  return new Map([...out].map(([j, l]) => [j, Int32Array.from(l)]))
}

export interface GlbTree { model: RigModel; /** why there is nothing in it, in words */ error?: string; /** its triangles are packed, and nobody here can unpack them */ packed?: boolean }

/** never throws: a file that cannot be read is an empty model and a sentence */
export function readGlb(bytes: Uint8Array, unpack?: Unpack): GlbTree {
  try { return read(bytes, unpack) } catch (e) { return { model: { nodes: [] }, error: `The model could not be read: ${e instanceof Error ? e.message : String(e)}` } }
}
function read(bytes: Uint8Array, unpack?: Unpack): GlbTree {
  const none = (error: string, packed = false): GlbTree => ({ model: { nodes: [] }, error, ...(packed ? { packed } : {}) })
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 20 || v.getUint32(0, true) !== 0x46546c67) return none('This is not a .glb file.')
  const jsonLength = v.getUint32(12, true), g = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as Gltf
  const bin = bytes.subarray(28 + jsonLength)
  const view = (i: number) => { const b = g.bufferViews![i]; return bin.subarray(b.byteOffset ?? 0, (b.byteOffset ?? 0) + b.byteLength) }
  const get = (i: number): Float64Array => {
    const a = g.accessors![i], n = PARTS[a.type], w = WIDTH[a.componentType], out = new Float64Array(a.count * n)
    if (a.bufferView === undefined) return out
    const b = g.bufferViews![a.bufferView], raw = view(a.bufferView), d = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), step = b.byteStride || n * w, most = a.normalized ? MOST[a.componentType] : 0
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const at = (a.byteOffset ?? 0) + k * step + c * w
      const x = a.componentType === 5126 ? d.getFloat32(at, true) : a.componentType === 5125 ? d.getUint32(at, true) : a.componentType === 5123 ? d.getUint16(at, true) : a.componentType === 5122 ? d.getInt16(at, true) : a.componentType === 5121 ? d.getUint8(at) : d.getInt8(at)
      out[k * n + c] = most ? Math.max(-1, x / most) : x
    }
    return out
  }
  const all = g.nodes ?? [], refs = refsOf(all.map((n) => n.name)), nodes: RigNode[] = [], place = new Map<number, number>()
  let packed = false
  const read1 = new Map<Prim, RigPrim | null>()
  const prim = (p: Prim): RigPrim | null => {
    if ((p.mode ?? 4) !== 4) return null
    if (read1.has(p)) return read1.get(p)!
    const material = p.material === undefined ? undefined : g.materials?.[p.material]?.name, squeezed = p.extensions?.KHR_draco_mesh_compression
    let out: RigPrim | null
    if (squeezed) {
      if (unpack) out = { ...unpack(view(squeezed.bufferView), squeezed.attributes), material }
      else { packed = true; out = null }
    } else out = p.attributes.POSITION === undefined ? null : { positions: get(p.attributes.POSITION), index: p.indices === undefined ? null : get(p.indices), material }
    read1.set(p, out)
    return out
  }
  const skinned: { node: number; world: number[] }[] = []
  const walk = (i: number, up: number, over: ArrayLike<number>, deep: number): void => {
    const n = all[i]
    if (!n || place.has(i) || deep > 200) return
    const world = times(over, n.matrix ?? placed(n.translation, n.rotation, n.scale)), at = nodes.length
    place.set(i, at)
    const copies = n.extensions?.EXT_mesh_gpu_instancing?.attributes, prims = n.mesh === undefined ? [] : g.meshes![n.mesh].primitives.flatMap((p) => prim(p) ?? [])
    nodes.push({ ref: refs[i], name: n.name ?? '', parent: up, world, prims: copies || n.skin !== undefined ? [] : prims })
    if (n.skin !== undefined) skinned.push({ node: i, world })
    else if (copies) {
      const t = copies.TRANSLATION === undefined ? null : get(copies.TRANSLATION), q = copies.ROTATION === undefined ? null : get(copies.ROTATION), s = copies.SCALE === undefined ? null : get(copies.SCALE)
      const count = t ? t.length / 3 : q ? q.length / 4 : s ? s.length / 3 : 0
      for (let k = 0; k < count; k++) nodes.push({ ref: `#${i}:${k}`, name: n.name ?? '', parent: at, world: times(world, placed(t?.subarray(k * 3, k * 3 + 3), q?.subarray(k * 4, k * 4 + 4), s?.subarray(k * 3, k * 3 + 3))), prims })
    }
    for (const c of n.children ?? []) walk(c, at, world, deep + 1)
  }
  const roots = g.scenes?.[g.scene ?? 0]?.nodes ?? all.map((_, i) => i).filter((i) => !all.some((n) => n.children?.includes(i)))
  for (const r of roots) walk(r, -1, ONE, 0)
  // what bends with bones hangs on them: each bone is given the triangles that hold to it, where they are drawn
  for (const { node } of skinned) {
    const n = all[node], skin = g.skins![n.skin!], back = skin.inverseBindMatrices === undefined ? null : get(skin.inverseBindMatrices)
    for (const p of g.meshes![n.mesh!].primitives) {
      const own = prim(p)
      if (!own || p.attributes.JOINTS_0 === undefined || p.extensions?.KHR_draco_mesh_compression) continue
      for (const [j, index] of byBone(own.positions, own.index ?? null, get(p.attributes.JOINTS_0), get(p.attributes.WEIGHTS_0))) {
        const at = place.get(skin.joints[j])
        if (at === undefined) continue
        const m = back ? back.subarray(j * 16, j * 16 + 16) : ONE, bone = nodes[at], put = new Float64Array(index.length * 3)
        index.forEach((c, k) => { for (let r = 0; r < 3; r++) put[k * 3 + r] = m[r] * own.positions[c * 3] + m[4 + r] * own.positions[c * 3 + 1] + m[8 + r] * own.positions[c * 3 + 2] + m[12 + r] })
        bone.prims.push({ positions: put, material: own.material })
      }
    }
  }
  if (packed && !nodes.some((n) => n.prims.length)) return none('The triangles of this model are packed (Draco), and cannot be unpacked here.', true)
  return { model: { nodes }, ...(packed ? { packed } : {}) }
}
