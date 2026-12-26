// What a reflection capture draws: the street, and not what nobody can find in a car door.
//
// A face of the live cube (carProbe.ts) was a whole scene render: 3.8 million triangles in downtown
// DC, 2.2 million of them the ground and the horizon, a million more parked cars up to four hundred
// metres off. That is why it was taken once a second. In a wing or a shop window the ground is a band
// of colour and a car a block away is a dot, so the capture gets a coarse sheet for the one and goes
// without the other, and can run all the time.
import * as THREE from 'three'

/**
 * Groups left out whole: covered by the sheet, or too fine to survive the reflection. The street kit
 * is one instanced mesh a shape for the whole world, so distance cannot thin it: 0.8 million
 * triangles of lamps, bins and benches in every face.
 */
const OUT = new Set(['terrain', 'terrain:tiles', 'horizon', 'grass', 'blades', 'canopy', 'bank', 'streetkit', 'power', 'markers', 'spine', 'stopbars', 'fences'])
/** groups whose cells are left out past `near`: small things, however many */
const SMALL = new Set(['furniture', 'parked-cars', 'streetkit', 'roadside', 'signals', 'stopbars', 'markers', 'spine', 'barriers', 'power', 'rocks', 'sidewalks', 'road'])

const SHEET_N = 24
const sheetMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.085, 0.095, 0.05), roughness: 1, metalness: 0 })

export class ProbeSet {
  readonly sheet: THREE.Mesh
  private hidden: THREE.Object3D[] = []
  private readonly at = new THREE.Vector3(Infinity, 0, 0)
  private readonly ball = new THREE.Sphere()

  constructor() {
    const g = new THREE.PlaneGeometry(1, 1, SHEET_N, SHEET_N)
    g.rotateX(-Math.PI / 2)
    this.sheet = new THREE.Mesh(g, sheetMaterial)
    this.sheet.name = 'probe-ground'
    this.sheet.frustumCulled = false
    this.sheet.visible = false
  }

  /** What to leave out of a cube taken at `at`; walked once per cube, not once per face. */
  gather(root: THREE.Object3D, at: THREE.Vector3, near: number, far: number, groundAt: (x: number, z: number) => number | null): void {
    this.hidden.length = 0
    this.walk(root, at, near, false)
    if (this.at.distanceTo(at) > far * 0.1) this.lay(at, far, groundAt)
  }

  private walk(o: THREE.Object3D, at: THREE.Vector3, near: number, small: boolean): void {
    if (!o.visible) return
    if (OUT.has(o.name) || o.name.startsWith('furniture:')) { this.hidden.push(o); return }
    small ||= SMALL.has(o.name)
    const m = o as THREE.Mesh
    if (small && m.isMesh && m.geometry) {
      const im = m as THREE.InstancedMesh
      if (im.isInstancedMesh && !im.boundingSphere) im.computeBoundingSphere()
      const s = im.isInstancedMesh ? im.boundingSphere : (m.geometry.boundingSphere ?? (m.geometry.computeBoundingSphere(), m.geometry.boundingSphere))
      if (s) {
        this.ball.copy(s).applyMatrix4(m.matrixWorld)
        if (this.ball.distanceToPoint(at) > near) { this.hidden.push(o); return }
      }
    }
    for (const c of o.children) this.walk(c, at, near, small)
  }

  /** the coarse ground, a little under the real one so a road never sinks into it; finer toward the middle */
  private lay(at: THREE.Vector3, far: number, groundAt: (x: number, z: number) => number | null): void {
    this.at.copy(at)
    const p = this.sheet.geometry.attributes.position as THREE.BufferAttribute
    const n = SHEET_N + 1
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = (i / SHEET_N) * 2 - 1, v = (j / SHEET_N) * 2 - 1
      const x = at.x + Math.sign(u) * u * u * far, z = at.z + Math.sign(v) * v * v * far
      p.setXYZ(j * n + i, x, (groundAt(x, z) ?? at.y - 1.5) - 0.35, z)
    }
    p.needsUpdate = true
    this.sheet.geometry.computeVertexNormals()
  }

  /** Put the scene in the capture's clothes, and back. */
  enter(): void {
    for (const o of this.hidden) o.visible = false
    this.sheet.visible = true
  }
  leave(): void {
    for (const o of this.hidden) o.visible = true
    this.sheet.visible = false
  }
}
