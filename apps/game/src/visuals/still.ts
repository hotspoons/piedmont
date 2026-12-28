// What stands still is not placed again every frame.
//
// three walks the whole scene before each picture and works out where every object is, moved or not: over the Beltway
// nine thousand objects, of which some dozens move. A group that says it is still is walked when something was put
// into the scene, when it was itself moved, and otherwise every sixteenth frame, which is how soon a kerb that settled
// onto better known ground is seen to have done so. Nothing that moves smoothly belongs in one.
import * as THREE from 'three'

const EVERY = 16
const proto = THREE.Object3D.prototype
/** how often anything was put into anything */
let puts = 0
const add = proto.add
proto.add = function (this: THREE.Object3D, ...o: THREE.Object3D[]) { puts++; return add.apply(this, o) as THREE.Object3D } as typeof proto.add

let count = 0

/** say that nothing in `o` moves by itself. Returns `o` */
export function still<O extends THREE.Object3D>(o: O): O {
  if (o.userData.still) return o
  o.userData.still = true
  let seen = -1, turn = count++ % EVERY
  // three says `force` below every object that places itself, moved or not: whether what holds this moved is looked up
  const held = new THREE.Matrix4()
  o.updateMatrixWorld = function () {
    const moved = !!this.parent && !this.parent.matrixWorld.equals(held)
    if (!moved && seen === puts && ++turn % EVERY) return
    if (moved) held.copy(this.parent!.matrixWorld)
    seen = puts
    proto.updateMatrixWorld.call(this, true)
  }
  return o
}
