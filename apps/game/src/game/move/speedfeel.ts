// What speed looks like: the view widens, the camera is left behind by a hard push and catches up, and
// low and fast (or on the burner) it trembles. One of these for whatever the player is in, told how fast
// it goes; nothing here knows a jet from a car. All of it is off for a player who asked for less motion.
//
// Pure but for `apply`, which puts it on a camera once the camera is where it is.
import type * as THREE from 'three'
import * as T from '../../tuning'

export interface Going {
  /** m/s, whichever way */
  speed: number
  /** the burner, the sprint: whatever `Intent.boost` lights, and is it answering */
  boost: boolean
  /** m over the ground */
  height: number
  /** what the vehicle's own file says of it (`camera.feel`), 1 as usual */
  much?: number
}

const smooth = (x: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
/** m/s under which there is nothing of it: walking, riding and driving in town look as they did */
const FROM = 45
const FULL = 330

export class SpeedFeel {
  /** degrees the view is wider by */
  wide = 0
  /** times as far back as the camera would be */
  back = 1
  /** degrees of tremble */
  tremble = 0
  private was: number | null = null
  private push = 0
  private t = 0
  private base: number | null = null

  /** `calm`: the player's system asks for reduced motion. `null`: nothing that moves is being followed */
  step(dt: number, g: Going | null, calm = false): void {
    if (dt <= 0) return
    this.t += dt
    const speed = g?.speed ?? 0, much = calm ? 0 : g?.much ?? 1
    // a change of vehicle is not a push
    const jump = this.was === null || Math.abs(speed - this.was) > 60 * dt + 4
    const pushed = jump ? 0 : (speed - this.was!) / dt
    this.was = g ? speed : null
    this.push += (pushed - this.push) * (1 - Math.exp(-3 * dt))
    const fast = smooth(speed, FROM, FULL), lit = g?.boost ? smooth(speed, FROM, FROM * 2) : 0
    const k = 1 - Math.exp(-2.2 * dt)
    this.wide += (T.SPEED_FOV * (fast * 0.75 + lit * 0.25) * much - this.wide) * k
    const drop = Math.min(0.3, Math.max(-0.12, this.push * 0.014)) * smooth(speed, FROM * 0.5, FROM * 1.5) * much
    this.back += (1 + drop - this.back) * k
    const low = g ? 1 - smooth(g.height, 25, 160) : 0
    this.tremble += (T.SPEED_SHAKE * (smooth(speed, 90, 280) * low * 0.16 + lit * 0.07) * much - this.tremble) * k
  }

  /** after the camera has been placed for the frame. `still`: the game is paused, and so is the tremble */
  apply(camera: THREE.PerspectiveCamera, still = false): void {
    this.base ??= camera.fov
    const fov = this.base + (this.wide < 0.02 ? 0 : this.wide)
    if (Math.abs(fov - camera.fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix() }
    if (still || this.tremble < 0.002) return
    const a = (this.tremble * Math.PI) / 180, t = this.t
    camera.rotateX(a * (Math.sin(t * 71) * 0.6 + Math.sin(t * 113 + 1) * 0.4))
    camera.rotateY(a * (Math.sin(t * 83 + 2) * 0.6 + Math.sin(t * 131) * 0.4))
  }
}
