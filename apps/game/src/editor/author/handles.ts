// How big the move and turn handles are drawn.
import * as THREE from 'three'
import type { TransformControls } from 'three/addons/controls/TransformControls.js'

/**
 * The `size` that makes the handles reach just past a thing `half` metres across from its middle,
 * seen from `dist` metres: always big enough to grab, and never more than about a quarter of the
 * view, however far out the map is.
 */
export function handleSize(half: number, dist: number, fovDeg: number): number {
  const view = 2 * dist * Math.tan((fovDeg * Math.PI) / 360)
  const reach = Math.max(0.08 * view, Math.min(0.24 * view, half * 1.25))
  // three draws a handle `dist * 1.9 * tan(fov / 2) * size / 4` across and its arrow half of that
  return (8 * reach) / (0.95 * view)
}

const at = new THREE.Vector3()
/** Once a frame: the handles keep their fit as the camera comes and goes. */
export function fitHandles(g: TransformControls | null, half: number): void {
  if (!g?.object || g.dragging || !(g.camera instanceof THREE.PerspectiveCamera)) return
  g.setSize(handleSize(half, g.object.getWorldPosition(at).distanceTo(g.camera.position), g.camera.fov))
}
