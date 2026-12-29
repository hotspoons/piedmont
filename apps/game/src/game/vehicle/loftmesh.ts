// The lofted car (world/carloft.ts) as three meshes and materials.
import * as THREE from 'three'
import { buildCar, buildWheel, type CarPart, type CarSpec } from '../../world/carloft'

const LOOK: Record<CarPart, () => THREE.MeshStandardMaterial> = {
  paint: () => new THREE.MeshStandardMaterial({ color: 0xa3150f, roughness: 0.3, metalness: 0.35 }),
  glass: () => new THREE.MeshStandardMaterial({ color: 0x0b0f13, roughness: 0.06, metalness: 0.5 }),
  // near-black and rough, so applyCarShine leaves it alone
  trim: () => new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.82, metalness: 0 }),
  chrome: () => new THREE.MeshStandardMaterial({ color: 0xc8cacc, roughness: 0.15, metalness: 1 }),
  head: () => new THREE.MeshStandardMaterial({ color: 0xe8ecf0, emissive: 0xfff0c0, emissiveIntensity: 0.55, roughness: 0.12, metalness: 0.2 }),
  tail: () => new THREE.MeshStandardMaterial({ color: 0x6e0c0c, emissive: 0x8e1414, emissiveIntensity: 0.4, roughness: 0.18 }),
  amber: () => new THREE.MeshStandardMaterial({ color: 0xc26a12, roughness: 0.2 }),
  plate: () => { const m = new THREE.MeshStandardMaterial({ color: 0xcfd2cf, roughness: 0.55 }); m.userData.coat = 1; return m },
}

/** One mesh a part, over one shared set of vertices. */
export function loftedCar(spec: CarSpec, detail = 1): Partial<Record<CarPart, THREE.Mesh>> {
  const m = buildCar(spec, detail)
  const out: Partial<Record<CarPart, THREE.Mesh>> = {}
  for (const [part, idx] of Object.entries(m.parts) as [CarPart, Uint32Array][]) {
    // each part keeps only its own vertices: a dent (dents.ts) moves one mesh's, and a shared
    // buffer would be uploaded once a part anyway
    const map = new Map<number, number>()
    const pos: number[] = [], norm: number[] = []
    const index = Array.from(idx, (v) => {
      let k = map.get(v)
      if (k === undefined) {
        k = map.size
        map.set(v, k)
        pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2])
        norm.push(m.norm[v * 3], m.norm[v * 3 + 1], m.norm[v * 3 + 2])
      }
      return k
    })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
    g.setIndex(index)
    const mesh = new THREE.Mesh(g, LOOK[part]())
    mesh.name = `car:${part}`
    out[part] = mesh
  }
  return out
}

export function wheelGeometry(radius: number, width: number, detail = 1): THREE.BufferGeometry {
  const w = buildWheel(radius, width, detail)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(w.pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(w.norm, 3))
  g.setAttribute('color', new THREE.BufferAttribute(w.col, 3))
  g.setIndex(new THREE.BufferAttribute(w.idx, 1))
  return g
}
