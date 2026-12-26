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
/** rows of the sheet measured a frame: a height costs some 30 microseconds, a row most of a millisecond */
const ROWS_A_FRAME = 1
const sheetMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.085, 0.095, 0.05), roughness: 1, metalness: 0 })

export class ProbeSet {
  readonly sheet: THREE.Mesh
  private hidden: THREE.Object3D[] = []
  private readonly at = new THREE.Vector3(Infinity, 0, 0)
  /** the sheet being measured: where, how far out, its next row (-1: none), its corners so far */
  private readonly next = new THREE.Vector3()
  private reach = 0
  private row = -1
  private readonly pending = new Float32Array((SHEET_N + 1) ** 2 * 3)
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
    // the ground goes on under the last capture's feet while the next is measured. Only a jump, with nothing
    // to stand on, measures it all at once: thousands of heights in one frame was a hitch every 40 m driven
    if (this.at.distanceTo(at) > far * 0.5) { this.begin(at, far); while (this.row >= 0) this.measure(groundAt) }
    else if (this.row < 0 && this.at.distanceTo(at) > far * 0.1) this.begin(at, far)
  }

  /** A few rows of the ground under way, once a frame; free when there are none. */
  tick(groundAt: (x: number, z: number) => number | null): void {
    for (let k = 0; k < ROWS_A_FRAME && this.row >= 0; k++) this.measure(groundAt)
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

  private begin(at: THREE.Vector3, far: number): void {
    this.next.copy(at)
    this.reach = far
    this.row = 0
  }

  /** the coarse ground, a little under the real one so a road never sinks into it; finer toward the middle. One row of it */
  private measure(groundAt: (x: number, z: number) => number | null): void {
    const n = SHEET_N + 1, at = this.next, far = this.reach, j = this.row
    const v = (j / SHEET_N) * 2 - 1, z = at.z + Math.sign(v) * v * v * far
    for (let i = 0; i < n; i++) {
      const u = (i / SHEET_N) * 2 - 1, x = at.x + Math.sign(u) * u * u * far, k = (j * n + i) * 3
      this.pending[k] = x
      this.pending[k + 1] = (groundAt(x, z) ?? at.y - 1.5) - 0.35
      this.pending[k + 2] = z
    }
    if (++this.row < n) return
    this.row = -1
    this.at.copy(at)
    const p = this.sheet.geometry.attributes.position as THREE.BufferAttribute
    ;(p.array as Float32Array).set(this.pending)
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
