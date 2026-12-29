// The heaps animals leave (mouth.ts), drawn as one instanced mesh.
import * as THREE from 'three'
import { HEAPS, heapLeft, type Heap } from './mouth'
import { ball, merge, paintOf } from './shapes'

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color()

export class HeapsMesh {
  readonly mesh: THREE.InstancedMesh
  private shown = -1
  constructor() {
    // one metre in half its width: a ring of lumps and two on top
    const lumps = [0, 1, 2, 3, 4].map((i) => { const a = i * 1.257; return ball([Math.cos(a) * 0.55, 0.26, Math.sin(a) * 0.55], 0.44, 0.32, 0.4, 0xffffff) })
    this.mesh = new THREE.InstancedMesh(merge([...lumps, ball([0.08, 0.55, 0.05], 0.42, 0.34, 0.4, 0xffffff), ball([-0.05, 0.85, -0.04], 0.24, 0.24, 0.24, 0xffffff)]), paintOf(), HEAPS)
    this.mesh.name = 'heaps'
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.castShadow = false
    this.mesh.receiveShadow = true
    this.mesh.setColorAt(0, C.set(0x4a3018))
  }
  show(list: readonly Heap[]): void {
    if (!list.length && this.shown === 0) return
    list.forEach((h, i) => {
      const k = Math.max(0.001, h.r * heapLeft(h))
      this.mesh.setMatrixAt(i, M.compose(P.set(h.x, h.y - 0.1 * h.r, h.z), Q.setFromAxisAngle(UP, h.yaw), S.set(k, k * 0.85, k)))
      this.mesh.setColorAt(i, C.set(h.white ? 0xcfcabb : 0x4a3018))
    })
    this.mesh.count = this.shown = list.length
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }
}
