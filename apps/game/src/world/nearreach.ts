// WHAT IS BUILT CLOSE UP IS DRAWN CLOSE UP.
//
// The pump finishes roads, kerbs, signs and lamps round the eye and keeps them. Without a limit
// everything a drive or a flight had passed stayed in the picture: at Crofton ten seconds of jet
// left 2,400 of 3,100 drawn meshes over 900 m off, and the frame rate halved for good (2026-12-27).
// Here each mesh has a reach by its kind, asked from the edge of its bounds. Roads are handled by
// scene.ts, whose plain ribbon (farworld.ts) takes a finished stretch's place.

import * as THREE from 'three'
import * as T from '../tuning'

/** a shown mesh is let go this much further out than it is taken up, so an eye on the line does not flicker it */
export const SLACK = 1.12

/** how far off a mesh of the street's furniture is drawn, metres; Infinity: always (masts and towers are landmarks) */
export function furnitureReach(name: string): number {
  if (name.startsWith('power:')) {
    // a tower or a mast is a landmark; its fence, its guys and the wires are not
    if (/:mast-compound|:mast:face/.test(name)) return T.FURNITURE_REACH_M * 1.5
    return /:(wires|pole|mast-guys)/.test(name) ? T.LAMP_REACH_M * 1.5 : Infinity
  }
  if (name === 'parking:surface') return Infinity // seen from the air
  if (/lens|globe|lantern|lamp/.test(name)) return T.LAMP_REACH_M
  if (/^(roadsigns|furniture:(sign|letterbox|kit)|roadside:can)/.test(name)) return T.SIGN_REACH_M
  return T.FURNITURE_REACH_M
}

/** is it drawn at `d` metres, given that it was (or was not) until now? */
export const within = (d: number, reach: number, was: boolean): boolean => d < (was ? reach * SLACK : reach)

/** does the finer ground cover all of this box (site metres)? Asked at a grid of points, edges and corners included */
export function coveredWhole(x0: number, y0: number, x1: number, y1: number, covers: (x: number, y: number) => boolean, n = 6): boolean {
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) if (!covers(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * j) / n)) return false
  return true
}

const box = new THREE.Box3(), ball = new THREE.Sphere()

/** middle and size on the ground, once: what is built here does not move. Null: nothing in it yet */
export function footprint(o: THREE.Object3D): { x: number; z: number; r: number } | null {
  const had = o.userData.reachAt as { x: number; z: number; r: number } | undefined
  if (had) return had
  box.setFromObject(o)
  if (box.isEmpty()) return null
  box.getBoundingSphere(ball)
  return (o.userData.reachAt = { x: ball.center.x, z: ball.center.z, r: ball.radius })
}

/** Walks the meshes of some layers, a few a frame, and shows or hides each by its distance. */
export class NearReach {
  private list: THREE.Object3D[] = []
  private i = 0
  hidden = 0
  private gone = 0

  private readonly roots: () => (THREE.Object3D | null | undefined)[]
  private readonly reachOf: (name: string) => number

  constructor(roots: () => (THREE.Object3D | null | undefined)[], reachOf: (name: string) => number) {
    this.roots = roots
    this.reachOf = reachOf
  }

  /** `per`: how many meshes this frame */
  step(ex: number, ez: number, per: number): void {
    if (this.i >= this.list.length) {
      this.hidden = this.gone
      this.gone = this.i = 0
      this.list = []
      for (const r of this.roots()) r?.traverse((o) => { if ((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine) this.list.push(o) })
    }
    for (let n = 0; n < per && this.i < this.list.length; n++) {
      const o = this.list[this.i++], held = o.userData.reachHeld === true
      // hidden by somebody else: theirs to show again
      if (!o.visible && !held) continue
      const reach = this.reachOf(o.name)
      if (reach === Infinity) continue
      const f = footprint(o)
      if (!f) continue
      const on = within(Math.hypot(f.x - ex, f.z - ez) - f.r, reach, !held)
      o.visible = on
      o.userData.reachHeld = !on
      if (!on) this.gone++
    }
  }
}
