// The rocks of the streams near the eye, on screen. world/streamrocks.ts says where they lie; this draws them with the
// rock kit, one InstancedMesh per model. The kit's models are 40 to 100 thousand triangles each and hundreds of rocks
// are in view, so each is drawn from a copy of a few hundred, made once in the simplifying worker. A copy that light
// cannot carry the model's picture (its triangles cross the seams), so it takes the picture's colour at each point it
// keeps, and a grain in the shader.
import * as THREE from 'three'
import { simplified } from '../lod/simplify'
import { loadAssetModel, type CatalogEntry } from '../world/placements'
import { drain } from '../world/budget'
import type { RockBox, RockPlace } from '../world/streamrocks'

/** triangles a rock is drawn with */
const TRIS = 500
/** of its height, how far a rock is sunk */
const SUNK = 0.3
/** m out of the ground from which a rock is something to bump into */
const KNEE = 0.45

export class StreamRocks {
  readonly group = new THREE.Group()
  private readonly catalog: Map<string, CatalogEntry>
  private readonly most: () => number
  /** rock type → its models, once they are in */
  private readonly kits = new Map<string, THREE.InstancedMesh[] | 'coming'>()
  private last: RockPlace[] = []
  private readonly stone = stoneMaterial()
  count = 0
  version = 0
  private readonly drawn = new Map<THREE.InstancedMesh, RockPlace[]>()

  constructor(catalog: Map<string, CatalogEntry>, most: () => number) {
    this.catalog = catalog
    this.most = most
    this.group.name = 'rocks:streams'
  }

  *set(places: RockPlace[]): Generator<void, void> {
    this.last = places
    yield* this.place()
  }

  /** the rocks within `r` m that stand knee high and more, as boxes to bump into and climb on; `version` goes up when others are drawn */
  near(x: number, z: number, r: number): RockBox[] {
    const out: RockBox[] = []
    for (const [mesh, list] of this.drawn) {
      const h = mesh.userData.half as [number, number, number], top = mesh.userData.top as number
      for (const p of list) {
        if (top * p.size < KNEE || Math.hypot(p.x - x, p.z - z) > r) continue
        // a rock is rounder than its box: what is left is what a shin meets
        const hx = h[0] * p.size * 0.82, hz = h[2] * p.size * 0.82, up = top * p.size * 0.9, down = 0.3
        out.push({ key: `${p.x.toFixed(2)},${p.z.toFixed(2)}`, x: p.x, y: p.y + (up - down) / 2, z: p.z, hx, hy: (up + down) / 2, hz, yaw: p.yaw })
      }
    }
    return out
  }

  private *place(): Generator<void, void> {
    // over the limit the small ones go first
    const most = this.most(), shown = this.last.length > most ? [...this.last].sort((a, b) => b.size - a.size).slice(0, most) : this.last
    const lists = new Map<THREE.InstancedMesh, RockPlace[]>()
    for (const p of shown) {
      const kit = this.kit(p.type)
      if (!kit?.length) continue
      const mesh = kit[p.seed % kit.length], had = lists.get(mesh)
      if (had) had.push(p); else lists.set(mesh, [p])
    }
    yield
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), s = new THREE.Vector3()
    this.count = 0
    for (const kit of this.kits.values()) if (kit !== 'coming') for (const mesh of kit) {
      const list = lists.get(mesh) ?? []
      if (list.length > mesh.instanceMatrix.count) {
        // grown by a half more, so that a walk upstream does not allocate each time
        mesh.dispose()
        mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(Math.ceil(list.length * 1.5) * 16), 16)
      }
      list.forEach((p, i) => mesh.setMatrixAt(i, m.compose(at.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw), s.setScalar(p.size))))
      mesh.count = list.length
      this.drawn.set(mesh, list)
      mesh.visible = list.length > 0
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
      this.count += list.length
      yield
    }
    this.version++
  }

  private kit(type: string): THREE.InstancedMesh[] | null {
    const had = this.kits.get(type)
    if (had) return had === 'coming' ? null : had
    this.kits.set(type, 'coming')
    void this.load(type).then((list) => { this.kits.set(type, list); for (const m of list) this.group.add(m); drain(this.place()) })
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
        // one metre long, sunk a little
        const geo = light.clone().applyMatrix4(src.matrixWorld)
        geo.boundingBox = null
        geo.computeBoundingBox()
        const b = geo.boundingBox as unknown as THREE.Box3, long = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) || 1
        geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y - (b.max.y - b.min.y) * SUNK, -(b.min.z + b.max.z) / 2).scale(1 / long, 1 / long, 1 / long)
        geo.boundingSphere = null
        geo.computeBoundingSphere()
        paint(geo, (Array.isArray(src.material) ? src.material[0] : src.material) as THREE.MeshStandardMaterial)
        const mesh = new THREE.InstancedMesh(geo, this.stone, 64)
        mesh.name = `rock:stream:${e.id}`
        mesh.count = 0
        const w = (geo.boundingBox = null, geo.computeBoundingBox(), geo.boundingBox as unknown as THREE.Box3)
        mesh.userData.half = [(w.max.x - w.min.x) / 2, (w.max.y - w.min.y) / 2, (w.max.z - w.min.z) / 2]
        mesh.userData.top = w.max.y
        mesh.receiveShadow = true
        mesh.castShadow = true
        out.push(mesh)
      }
    }
    return out
  }
}

/** the picture's colour at each point, as a colour of the point itself; the picture and its coordinates go */
function paint(geo: THREE.BufferGeometry, mat: THREE.MeshStandardMaterial): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined, n = geo.getAttribute('position').count, out = new Float32Array(n * 3), c = new THREE.Color(0x77736b)
  let data: Uint8ClampedArray | null = null
  const S = 256, image = mat.map?.image as CanvasImageSource | undefined
  try {
    if (image && uv) {
      const cv = document.createElement('canvas')
      cv.width = cv.height = S
      const g = cv.getContext('2d', { willReadFrequently: true })!
      g.drawImage(image, 0, 0, S, S)
      data = g.getImageData(0, 0, S, S).data
    }
  } catch { /* a compressed picture cannot be read back: plain grey stone */ }
  for (let i = 0; i < n; i++) {
    if (data && uv) {
      const at = (v: number) => Math.min(S - 1, Math.floor((v - Math.floor(v)) * S)), k = (at(mat.map!.flipY ? 1 - uv.getY(i) : uv.getY(i)) * S + at(uv.getX(i))) * 4
      c.setRGB(data[k] / 255, data[k + 1] / 255, data[k + 2] / 255, THREE.SRGBColorSpace)
      // stone in a stream is greyer than a model on a white ground, and wet
      const grey = c.r * 0.3 + c.g * 0.55 + c.b * 0.15
      c.lerp(new THREE.Color(grey, grey * 0.97, grey * 0.92), 0.6).multiplyScalar(0.62)
    }
    c.toArray(out, i * 3)
  }
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k)
  geo.setAttribute('color', new THREE.BufferAttribute(out, 3))
  if (!geo.getAttribute('normal')) geo.computeVertexNormals()
}

function stoneMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 })
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStone;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStone = position;\n#ifdef USE_INSTANCING\nvStone = (instanceMatrix * vec4(position, 1.0)).xyz;\n#endif')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vStone;
float stoneHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float stoneNoise(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(stoneHash(i), stoneHash(i + vec3(1, 0, 0)), f.x), mix(stoneHash(i + vec3(0, 1, 0)), stoneHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(stoneHash(i + vec3(0, 0, 1)), stoneHash(i + vec3(1, 0, 1)), f.x), mix(stoneHash(i + vec3(0, 1, 1)), stoneHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\n{ vec3 q = fract(vStone / 512.0) * 512.0; diffuseColor.rgb *= 0.55 + 0.5 * stoneNoise(q * vec3(3.0, 9.0, 3.0)) + 0.4 * stoneNoise(q * 27.0); }')
  }
  mat.customProgramCacheKey = () => 'piedmont-stream-stone'
  return mat
}
