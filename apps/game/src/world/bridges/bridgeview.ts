// Bridges on the screen: the one file here that knows three.js. It gets finished arrays from bridges.ts and
// makes a mesh of each. A bridge is two draws at most, of three vertex buffers each.
import * as THREE from 'three'
import { upkeep } from '../../visuals/upkeep'
import type { BridgeArrays, BridgeView } from './bridges'

export function bridgeView(): BridgeView & { group: THREE.Group } {
  const group = new THREE.Group()
  group.name = 'madeBridges'
  const mat = upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), 'stone')
  const meshOf = (a: BridgeArrays, id: string, name: string, casts: boolean): THREE.Mesh => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(a.pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(a.nor, 3, true))
    g.setAttribute('color', new THREE.BufferAttribute(a.col, 3, true))
    g.computeBoundingSphere()
    const m = new THREE.Mesh(g, mat)
    m.name = name
    m.castShadow = casts
    m.receiveShadow = true
    m.userData.casts = casts
    m.userData.bridge = id
    m.matrixAutoUpdate = false
    return m
  }
  return {
    group,
    add(id, far, near) {
      const g = new THREE.Group(), a = far && meshOf(far, id, 'bridge:mesh', true), b = near && meshOf(near, id, 'bridge:near', false)
      g.name = `bridge:${id}`
      g.userData.bridge = id
      if (a) g.add(a)
      if (b) g.add(b)
      group.add(g)
      return {
        show(seen) { g.visible = seen > 0; if (b) b.visible = seen > 1 },
        free() { group.remove(g); a?.geometry.dispose(); b?.geometry.dispose() },
      }
    },
  }
}
