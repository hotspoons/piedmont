// The player, in whichever mode: the state, the model that shows it and the camera that follows it.
//
// The car stays the car (game/vehicle, main.ts); this is everything else in registry.ts. Each frame
// it takes the player's intent, moves the state on through motion.ts, poses the figure and puts the
// camera where the row says. main.ts asks it the same things it asks the car: where, which way and
// how fast, which is what aims the world's streaming (`vel`).
import { VEHICLES } from '../vehicles/registry'
import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { upLimit } from '../move/chaselook'
import { axes } from '../move/transport'
import type { WorldPhysics } from '../world/physics'
import { PhysicsAround, type Ground } from './collide'
import type { Figure, Person } from './figures'
import { figureFor } from '../vehicles/figure'
import { Ridden, type VehicleGauge } from '../vehicles/hooks'
import { STILL, clamp, ease, modeState, stepMode, wrap, type Intent, type ModeState } from './motion'
import { placeMode, type From } from './place'
import type { Left } from './rides'
import { modeRow, type ModeId, type ModeRow } from './registry'

export interface PlayerHost {
  camera: THREE.PerspectiveCamera
  orbit: OrbitControls
  canvas: HTMLElement
  scene: THREE.Scene
  physics: () => WorldPhysics | null
  /** how much further back the camera hangs just now: a hard push leaves it behind (move/speedfeel.ts) */
  behind?: () => number
  ground: () => (Ground & { insideBuilding: (x: number, z: number, pad?: number) => boolean }) | null
}

/** the near plane on foot: a wall is an arm away, not half a metre */
const NEAR_ON_FOOT = 0.12
const LENS = { radius: 0.22, height: 0.44, step: 0 }

/**
 * From behind, with the horizon level; from behind and bolted to the aircraft, so that it is the world that rolls, as a
 * flight simulator has it (Rich, 2026-12-28); and from inside.
 */
export type View = 'behind' | 'locked' | 'first'
const VIEWS: readonly View[] = ['behind', 'locked', 'first']
/** what the player has not chosen yet: with the aircraft in anything that flies (Rich, 2026-12-28) */
const firstView = (row: ModeRow): View => (row.camera.first ? 'first' : row.medium === 'air' ? 'locked' : 'behind')

export class ModePlayer {
  id: ModeId | null = null
  state: ModeState = modeState({ x: 0, y: 0, z: 0 }, 0)
  readonly around: PhysicsAround
  /** m/s in three's frame */
  readonly vel = new THREE.Vector3()
  readonly pos = new THREE.Vector3()
  private readonly h: PlayerHost
  private readonly figures = new Map<string, Figure>()
  /** what each of them was drawn from, to see when that has changed */
  private readonly drawnFrom = new Map<string, unknown>()
  private figure: Figure | null = null
  /** the vehicle and what its hooks do to it */
  private ridden: Ridden | null = null
  /** which view each mode was last left in */
  private readonly views = new Map<ModeId, View>()
  /** how the camera hangs when it is locked to the aircraft: it comes round a little after it */
  private readonly hung = new THREE.Quaternion()
  /** the mouse's or the stick's turn of the view away from straight ahead, for everything but the walkers */
  private view = { yaw: 0, pitch: 0 }
  private camYaw = 0
  private camPitch = 0
  private camBack = 0
  private snap = true
  private dragging = false
  private near = 0
  private time = 0
  /** the player has hold of the controls; false leaves the figure standing where it was left */
  held = false
  /** a gun is held out: the view stays where it is put, and the camera comes in and follows it closely */
  aiming = false
  /** whatever else the figure is doing besides walking: a fight (game/npc) poses it over its stride */
  overlay: ((root: THREE.Object3D, person: Person, phase: number, speed: number) => void) | null = null

  constructor(h: PlayerHost) {
    this.h = h
    this.around = new PhysicsAround(h.physics, h.ground)
    const { canvas } = h
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.held) return
      this.dragging = true
      // on foot the mouse is the head: a click takes hold of it, Escape lets it go
      if (this.row?.scheme === 'foot' && e.button === 0 && e.pointerType === 'mouse' && document.pointerLockElement !== canvas) {
        const r = canvas.requestPointerLock() as unknown as Promise<void> | undefined
        r?.catch?.(() => {})
      }
    })
    for (const ev of ['pointerup', 'pointercancel', 'blur'] as const) addEventListener(ev, () => { this.dragging = false })
    addEventListener('pointermove', (e) => {
      if (this.held && (this.dragging || (this.aiming && e.pointerType === 'mouse') || document.pointerLockElement === canvas)) this.lookBy(e.movementX * 0.0032, -e.movementY * 0.0032)
    })
  }

  get row(): ModeRow | null { return this.id ? modeRow(this.id) : null }
  /** where it is seen from */
  get seenFrom(): View { return this.id ? this.views.get(this.id) ?? firstView(modeRow(this.id)) : 'behind' }
  get firstPerson(): boolean { return this.seenFrom === 'first' }

  /** how one is to be seen from now on; `unless` they have already chosen for themselves */
  seeFrom(id: ModeId, view: View, unless = false): void {
    if (unless && this.views.has(id)) return
    this.views.set(id, view)
    if (this.id === id && this.held) this.take()
  }

  /** turn the view: the walker's head, or the camera round everything else */
  lookBy(yaw: number, pitch: number): void {
    if (this.row?.scheme === 'foot') {
      this.state.look.yaw = wrap(this.state.look.yaw + yaw)
      this.state.look.pitch = clamp(this.state.look.pitch + pitch, -1.35, this.firstPerson ? 1.35 : upLimit())
    } else {
      this.view.yaw = wrap(this.view.yaw + yaw)
      this.view.pitch = clamp(this.view.pitch + pitch, -1.1, this.firstPerson ? 1.1 : upLimit())
    }
  }

  /** put the player in a mode, as near to where they were as there is room */
  /** `left`: the very one that was standing there, as it stands */
  enter(id: ModeId, from: From, left?: Left): void {
    const row = modeRow(id)
    this.shed()
    this.id = id
    if (left) {
      const had = this.figures.get(row.figure)
      if (had) this.scrap(had)
      this.figures.set(row.figure, left.figure)
    }
    const inside = (x: number, z: number) => this.h.ground()?.insideBuilding(x, z) ?? false
    this.state = left ? { ...left.state, look: { yaw: left.state.yaw, pitch: 0 } } : placeMode(row, from, this.around, inside)
    let f = this.figures.get(row.figure)
    if (!f) { f = figureFor(id); f.root.name = `mode:${row.figure}`; this.figures.set(row.figure, f); this.drawnFrom.set(row.figure, VEHICLES.use(id).def); this.h.scene.add(f.root) }
    this.figure = f
    f.root.visible = true
    this.ridden = new Ridden(id, this.state, STILL, this.around)
    this.view = { yaw: 0, pitch: 0 }
    this.take()
    this.sync(0)
  }

  /** a definition has changed: what was drawn from the old one goes, and the player gets the new one where they are */
  refresh(): void {
    const mine = this.row?.figure
    for (const [key, f] of [...this.figures]) {
      const id = key.startsWith('def:') ? key.slice(4) : null
      if (!id || this.drawnFrom.get(key) === VEHICLES.get(id)?.def) continue
      if (key === mine && this.id && this.held) {
        const s = this.state, at: From = { at: { ...s.at }, yaw: s.yaw, vel: { ...s.vel } }
        this.figures.delete(key)
        this.enter(this.id, at)
        this.scrap(f)
      } else if (key !== mine) { this.scrap(f); this.figures.delete(key) }
    }
  }

  /** take hold again of what was left standing */
  take(): void {
    this.held = true
    this.snap = true
    this.close = false
    this.figure?.inside(this.firstPerson)
    this.lens()
  }

  /** let go of the controls: the figure stays, and the camera is somebody else's */
  release(): void {
    this.held = false
    this.dragging = false
    this.figure?.inside(false)
    if (typeof document !== 'undefined' && document.pointerLockElement === this.h.canvas) document.exitPointerLock()
    this.h.camera.up.set(0, 1, 0)
    this.lens()
  }

  /** out of the mode altogether */
  leave(): void {
    this.release()
    this.shed()
    this.id = null
  }

  /** off it: it stays where it is, and is no longer the player's; null for what is not a vehicle */
  getOff(): Left | null {
    if (!this.id || !this.figure || !this.row?.board) return null
    const out: Left = { id: this.id, state: this.state, figure: this.figure }
    this.figures.delete(this.row.figure)
    this.figure = null
    this.leave()
    return out
  }

  /** another of these, standing there with nobody on it */
  spare(id: ModeId, at: Left['state']['at'], yaw: number, paint = 0): Left {
    const row = modeRow(id), figure = figureFor(id, paint)
    figure.root.name = `mode:${row.figure}`
    this.h.scene.add(figure.root)
    const state = modeState(at, yaw)
    this.put(row, state, figure, 0)
    return { id, state, figure }
  }

  /** on its own feet: a person, an animal, and a bird that has landed */
  get afoot(): boolean { const r = this.row; return !!r && (r.scheme === 'foot' || (r.motion?.model === 'air' && !!r.motion.legs && this.state.grounded)) }

  /** the model of the mode the player is in */
  get model(): THREE.Object3D | null { return this.figure?.root ?? null }

  /** whoever is on it, when they are drawn */
  get aboard(): Person | null { const p = this.figure?.aboard; return p?.root.visible ? p : null }
  /** the way its nose points; three's frame */
  nose(): THREE.Vector3 { const { fwd } = axes(this.state.yaw, this.state.pitch, this.state.roll); return new THREE.Vector3(fwd.x, fwd.y, fwd.z) }

  /** a figure onto its state */
  pose(l: Left, dt: number): void { this.put(modeRow(l.id), l.state, l.figure, dt) }

  private scrap(f: Figure): void {
    f.root.removeFromParent()
    f.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
  }

  /** what its hooks put on the dashboard */
  gauges(): VehicleGauge[] { return this.held ? this.ridden?.gauges() ?? [] : [] }

  private shed(): void {
    this.ridden?.leave()
    this.ridden = null
    if (this.figure) this.figure.root.visible = false
    this.figure = null
    this.around.drop()
  }

  /** the next of its views: from behind, for what flies from behind and locked to it, and from inside */
  nextView(): View {
    if (!this.id) return 'behind'
    const all = VIEWS.filter((v) => v !== 'locked' || this.row?.medium === 'air')
    this.views.set(this.id, all[(all.indexOf(this.seenFrom) + 1) % all.length])
    this.view = { yaw: 0, pitch: 0 }
    if (!this.firstPerson) this.state.look.pitch = Math.min(this.state.look.pitch, upLimit())
    this.take()
    return this.seenFrom
  }

  private lens(): void {
    const c = this.h.camera
    const want = this.held && this.firstPerson && this.row?.scheme === 'foot'
    if (want && !this.near) { this.near = c.near; c.near = Math.min(c.near, NEAR_ON_FOOT); c.updateProjectionMatrix() }
    else if (!want && this.near) { c.near = this.near; this.near = 0; c.updateProjectionMatrix() }
  }

  /** back onto its feet or its wheels, near where it is */
  recover(): void {
    if (!this.id) return
    const { at, yaw } = this.state
    this.enter(this.id, { at: { x: at.x - Math.sin(yaw) * 3, y: at.y + 1, z: at.z + Math.cos(yaw) * 3 }, yaw, vel: { x: 0, y: 0, z: 0 } })
  }

  update(dt: number, c: Intent, moving = true): void {
    const row = this.row
    if (!row || !this.held) return
    this.time += dt
    if (moving) {
      const r = this.ridden, keys = r?.before(this.state, c, dt) ?? c
      if (!r?.step(dt)) stepMode(row, this.state, keys, dt, this.around, this.firstPerson)
      r?.after(dt)
      this.around.carry(this.state.at, row.body, row.mass > 150 ? 'vehicle' : 'character', Math.hypot(this.state.vel.x, this.state.vel.z))
      // the view comes home once it is under way and nobody is holding it
      if (!this.dragging && !this.aiming && row.scheme !== 'foot' && Math.abs(this.state.speed) > 2) {
        const k = Math.exp(-1.2 * dt)
        this.view.yaw *= k
        this.view.pitch *= k
      }
    }
    this.sync(moving ? dt : 0)
    this.look(row, dt)
  }

  /** the figure onto the state */
  private sync(dt: number): void {
    const s = this.state
    this.pos.set(s.at.x, s.at.y, s.at.z)
    this.vel.set(s.vel.x, s.vel.y, s.vel.z)
    if (this.figure && this.row) this.put(this.row, s, this.figure, dt)
  }
  private put(row: ModeRow, s: ModeState, f: Figure, dt: number): void {
    const { fwd, right, up } = axes(s.yaw, s.pitch, s.roll)
    f.root.matrixAutoUpdate = true
    M.makeBasis(X.set(fwd.x, fwd.y, fwd.z), Y.set(up.x, up.y, up.z), Z.set(right.x, right.y, right.z))
    f.root.quaternion.setFromRotationMatrix(M)
    f.root.position.set(s.at.x, s.at.y, s.at.z)
    // what flies turns about its middle; what rolls leans about its tyres
    const mid = row.medium === 'air' ? row.body.height * 0.5 : 0
    if (mid) f.root.position.add(X.set(0, mid, 0)).sub(Y.multiplyScalar(mid))
    f.pose(s, dt, this.time)
    if (f.person) this.overlay?.(f.root, f.person, s.phase, s.speed)
  }

  /** is the camera so close behind that the figure is not drawn */
  private close = false

  private look(row: ModeRow, dt: number): void {
    const { camera, orbit } = this.h
    const s = this.state, cam = row.camera, foot = row.scheme === 'foot', first = this.firstPerson
    // through a roll or a loop the view keeps the way it was going: a nose that comes over the top points back
    const yaw = foot ? s.look.yaw : (row.scheme === 'wing' ? s.heading : s.yaw) + this.view.yaw
    if (first) {
      const { fwd, right, up } = axes(s.yaw, foot ? 0 : s.pitch, foot ? 0 : s.roll)
      EYE.set(s.at.x, s.at.y, s.at.z)
        .add(X.set(fwd.x, fwd.y, fwd.z).multiplyScalar(cam.eye[0]))
        .add(Y.set(up.x, up.y, up.z).multiplyScalar(cam.eye[1]))
      if (foot) {
        // the head's own rise and fall, small enough not to be noticed until it is missing
        if (s.grounded && s.speed > 0.3) EYE.y += Math.abs(Math.sin(s.phase * Math.PI * 2)) * 0.035 * s.effort
        const cp = Math.cos(s.look.pitch)
        AIM.set(Math.sin(yaw) * cp, Math.sin(s.look.pitch), -Math.cos(yaw) * cp)
        UP.set(0, 1, 0)
      } else {
        // the rider's head stays nearer level than the machine
        const roll = row.medium === 'air' ? 1 : 0.55
        // bolted to what flies, right round with it. A part share of an up that points down is no way up at all
        if (roll === 1 || up.y < 0) UP.set(up.x, up.y, up.z)
        else UP.set(0, 1, 0).lerp(Y.set(up.x, up.y, up.z), roll).normalize()
        AIM.set(fwd.x, fwd.y, fwd.z).applyAxisAngle(UP, -this.view.yaw).applyAxisAngle(X.set(right.x, right.y, right.z), this.view.pitch)
      }
      camera.position.copy(EYE)
      camera.up.copy(UP)
      orbit.target.copy(EYE).addScaledVector(AIM, 20)
      camera.lookAt(orbit.target)
      return
    }
    const locked = this.seenFrom === 'locked' && row.medium === 'air' && !this.afoot
    // behind: the camera comes round after the body rather than being bolted to it
    const winged = row.scheme === 'wing' || row.scheme === 'flap'
    const pitch = foot ? Math.min(s.look.pitch, upLimit()) : (winged ? clamp(s.path * 0.8, -0.6, 0.6) : 0) + this.view.pitch
    const back = cam.back * (1 + clamp(Math.abs(s.speed) / 260, 0, 0.35)) * (this.aiming && !foot ? 0.72 : 1) * (this.h.behind?.() ?? 1)
    if (this.snap) { this.camYaw = yaw; this.camPitch = pitch; this.camBack = back }
    const k = foot || this.dragging ? 1 : ease(this.aiming ? 14 : 5.5, dt)
    this.camYaw = wrap(this.camYaw + wrap(yaw - this.camYaw) * k)
    this.camPitch += (pitch - this.camPitch) * k
    const cp = Math.cos(this.camPitch)
    AIM.set(Math.sin(this.camYaw) * cp, Math.sin(this.camPitch), -Math.cos(this.camYaw) * cp)
    const look = X.set(s.at.x, s.at.y + cam.look, s.at.z)
    UP.set(0, 1, 0)
    if (locked) {
      const { fwd, right, up } = axes(s.yaw, s.pitch, s.roll)
      M.makeBasis(Y.set(right.x, right.y, right.z), UP.set(up.x, up.y, up.z), Z.set(-fwd.x, -fwd.y, -fwd.z))
      Q.setFromRotationMatrix(M)
      if (this.snap) this.hung.copy(Q)
      else this.hung.slerp(Q, ease(LOCK, dt))
      UP.set(0, 1, 0).applyQuaternion(this.hung)
      // the mouse and the right stick swing it round the aircraft, about the aircraft's own axes
      AIM.set(Math.sin(this.view.yaw) * Math.cos(this.view.pitch), Math.sin(this.view.pitch), -Math.cos(this.view.yaw) * Math.cos(this.view.pitch)).applyQuaternion(this.hung)
      // it turns about its middle, and so does this
      const mid = row.body.height * 0.5
      look.set(s.at.x, s.at.y + mid, s.at.z).addScaledVector(UP, cam.look - mid)
    }
    EYE.copy(look).addScaledVector(AIM, -back).addScaledVector(UP, cam.up)
    // nothing between the lens and the player: come in to where there is a clear view
    Z.subVectors(EYE, look)
    const hit = this.around.sweep({ x: look.x, y: look.y - LENS.radius, z: look.z }, Z, LENS, 0)
    // starting in contact is standing in something's rough shape (a house's notch), not behind a wall
    const clear = hit && hit.t > 0.01 ? Math.max(0.12, hit.t) : 1
    const far = Z.length() * clear
    // in at once, and out again gently
    this.camBack = far < this.camBack || this.snap ? far : this.camBack + (far - this.camBack) * ease(4, dt)
    EYE.copy(look).addScaledVector(Z.normalize(), this.camBack)
    // with a wall at their back the lens would be in their shoulders: then it looks past them
    const close = this.camBack < (this.close ? 1.15 : 0.95)
    if (close !== this.close) { this.close = close; this.figure?.inside(close) }
    const w = this.h.ground()?.waterAt(EYE.x, EYE.z)
    if (w && EYE.y < w.y + 0.35 && s.at.y > w.y - 2.5) EYE.y = w.y + 0.35
    const g = this.h.ground()?.groundAt(EYE.x, EYE.z, EYE.y)
    if (g !== null && g !== undefined && EYE.y < g + 0.3 && s.at.y > g - 1) EYE.y = g + 0.3
    camera.position.copy(EYE)
    camera.up.copy(UP)
    orbit.target.copy(look).addScaledVector(AIM, foot ? 6 : 4)
    camera.lookAt(orbit.target)
    this.snap = false
  }

  /** what the readout and the dashboard say */
  readout(): { name: string; speed: number; altitude: number; stalled: boolean; grounded: boolean } {
    const s = this.state
    const g = this.around.support(s.at.x, s.at.z, s.at.y + 0.5) ?? s.at.y
    return { name: this.row?.name ?? '', speed: Math.hypot(s.vel.x, s.vel.y, s.vel.z), altitude: Math.max(0, s.at.y - g), stalled: s.stalled, grounded: s.grounded }
  }

  /** where the player is and what they were doing, for the next mode to take over */
  from(): From {
    return { at: { ...this.state.at }, yaw: this.row?.scheme === 'foot' ? this.state.look.yaw : this.state.yaw, vel: { ...this.state.vel } }
  }

  /** the world is being replaced */
  dispose(): void {
    this.leave()
    for (const f of this.figures.values()) this.scrap(f)
    this.figures.clear()
  }
}

export { STILL }

const M = new THREE.Matrix4(), Q = new THREE.Quaternion()
/** per second: how closely the locked camera follows. Lower, and it swings; higher, and the aircraft looks painted on */
const LOCK = 9
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3()
const EYE = new THREE.Vector3(), AIM = new THREE.Vector3(), UP = new THREE.Vector3()
