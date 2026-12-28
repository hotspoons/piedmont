// What water does without: the blades and the fallen leaves. They were five of the seven million triangles
// a pond's mirror drew every frame, and in half-size rippled water nobody can find one.
import type * as THREE from 'three'

let small: THREE.Object3D[] = []
/** the site's own, set once when it is built */
export const leaveOutOfWater = (list: THREE.Object3D[]): void => { small = list }
/** and what comes and goes whatever site it is: foam lies on the water and has no business in it */
export const neverMirrored = new Set<THREE.Object3D>()

/** Draw with the water itself and the small things out of the picture, and put them back as they were. */
export function unmirrored(water: THREE.Object3D | null, draw: () => void): void {
  const hidden = (water ? [water, ...small, ...neverMirrored] : [...small, ...neverMirrored]).filter((o) => o.visible)
  for (const o of hidden) o.visible = false
  draw()
  for (const o of hidden) o.visible = true
}
