// The rocks of the streams near the eye, on screen. world/streamrocks.ts says where they lie; this draws them with the
// rock kit, one InstancedMesh per model. The kit's models are 40 to 100 thousand triangles each and hundreds of rocks
// are in view, so each is drawn from a copy of a few hundred, made once in the simplifying worker.
import * as THREE from 'three'
import { simplified } from '../lod/simplify'
import { loadAssetModel, type CatalogEntry } from '../world/placements'
import type { RockPlace } from '../world/streamrocks'

/** triangles a rock is drawn with */
const TRIS = 420

export class StreamRocks {
  readonly group = new THREE.Group()
  private readonly catalog: Map<string, CatalogEntry>
  private readonly most: () => number
  /** rock type → its models, once they are in */
  private readonly kits = new Map<string, THREE.InstancedMesh[] | 'coming'>()
  private last: RockPlace[] = []
  count = 0

  constructor(catalog: Map<string, CatalogEntry>, most: () => number) {
    this.catalog = catalog
    this.most = most
    this.group.name = 'rocks:streams'
  }

  set(places: RockPlace[]): void {
    this.last = places
    this.place()
  }

  private place(): void {
    // over the limit the small ones go first
    const most = this.most(), shown = this.last.length > most ? [...this.last].sort((a, b) => b.size - a.size).slice(0, most) : this.last
    const lists = new Map<THREE.InstancedMesh, RockPlace[]>()
    for (const p of shown) {
      const kit = this.kit(p.type)
      if (!kit?.length) continue
      const mesh = kit[p.seed % kit.length], had = lists.get(mesh)
      if (had) had.push(p); else lists.set(mesh, [p])
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), s = new THREE.Vector3()
    this.count = 0
    for (const kit of this.kits.values()) if (kit !== 'coming') for (const mesh of kit) {
      const list = lists.get(mesh) ?? []
      if (list.length > mesh.instanceMatrix.count) {
        // grown by a half more, so that a walk upstream does not allocate each time
        mesh.dispose()
        mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(Math.ceil(list.length * 1.5) * 16), 16)
      }
      list.forEach((p, i) => mesh.setMatrixAt(i, m.compose(at.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw), s.set(p.size * p.flat, p.size, p.size * p.flat))))
      mesh.count = list.length
      mesh.visible = list.length > 0
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
      this.count += list.length
    }
  }

  private kit(type: string): THREE.InstancedMesh[] | null {
    const had = this.kits.get(type)
    if (had) return had === 'coming' ? null : had
    this.kits.set(type, 'coming')
    void this.load(type).then((list) => { this.kits.set(type, list); for (const m of list) this.group.add(m); this.place() })
    return null
  }

  private async load(type: string): Promise<THREE.InstancedMesh[]> {
    const rocks = [...this.catalog.values()].filter((e) => e.category === 'rock') as (CatalogEntry & { rock_type?: string })[]
    const own = rocks.filter((e) => e.rock_type === type), out: THREE.InstancedMesh[] = []
    for (const e of own.length ? own : rocks.filter((r) => r.rock_type === 'schist')) {
      const model = await loadAssetModel(e)
      if (!model) continue
      model.updateMatrixWorld(true)
      const meshes: THREE.Mesh[] = []
      model.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh) })
      for (const src of meshes) {
        const n = (src.geometry.getIndex()?.count ?? src.geometry.getAttribute('position').count) / 3
        const light = await simplified(src.geometry, Math.min(1, TRIS / n), 0.2)
        if (!light) continue
        // one metre high, standing on its foot
        const geo = light.clone().applyMatrix4(src.matrixWorld)
        geo.boundingBox = null
        geo.computeBoundingBox()
        const b = geo.boundingBox as unknown as THREE.Box3, h = b.max.y - b.min.y || 1
        geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2).scale(1 / h, 1 / h, 1 / h)
        geo.boundingSphere = null
        geo.computeBoundingSphere()
        const mesh = new THREE.InstancedMesh(geo, src.material, 64)
        mesh.name = `rock:stream:${e.id}`
        mesh.count = 0
        mesh.receiveShadow = true
        mesh.castShadow = true
        out.push(mesh)
      }
    }
    return out
  }
}
