import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { clipNear } from '../src/visuals/waterReflect'

describe('the mirror under a lake', () => {
  // an eye 4 m under the water, looking a little up: what is above the water is drawn, what is under it is not
  for (const reversed of [false, true]) it(`keeps the bank and drops the bed, depth ${reversed ? 'reversed' : 'as it was'}`, () => {
    const cam = new THREE.PerspectiveCamera(60, 2, 0.5, 300)
    cam.position.set(0, -4, 0); cam.lookAt(0, -2, -30); cam.updateMatrixWorld()
    ;(cam as unknown as { _reversedDepth: boolean })._reversedDepth = reversed
    cam.updateProjectionMatrix()
    const flat = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3()).applyMatrix4(cam.matrixWorldInverse)
    clipNear(cam.projectionMatrix, new THREE.Vector4(flat.normal.x, flat.normal.y, flat.normal.z, flat.constant), 300, reversed)
    const depth = (x: number, y: number, z: number) => { const c = new THREE.Vector4(x, y, z, 1).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix); return c.z / c.w }
    const seen = (d: number) => reversed ? d >= 0 && d <= 1 : d >= -1 && d <= 1
    for (const p of [[0, 0.5, -30], [10, 8, -60], [-20, 15, -120], [0, 3, -200]] as const) expect(seen(depth(...p))).toBe(true)
    for (const p of [[0, -0.5, -30], [5, -2, -60], [0, -1, -200]] as const) expect(seen(depth(...p))).toBe(false)
    // on one line of sight, nearer is still nearer
    const a = depth(0, 2, -40), b = depth(0, 8, -80)
    expect(reversed ? a > b : a < b).toBe(true)
  })
})
