// The people in the viewer: the crowd (crowd.ts) given the world to stand in, a body to be seen in
// (crowdmesh.ts), a voice, and the player among them.
//
// MADE WHEN SOMEBODY IS THERE. A world with no people and a program that asks for none builds none of
// this. The first person makes it, and its shaders are compiled then, in the background.
//
// The crowd speaks site metres (x east, y north, z up); three's frame is x, z up as y, and -y as z.
import * as THREE from 'three'
import type { ActorWorld } from '../actors/actorworld'
import { PhysicsAround, type Ground as Terrain } from '../modes/collide'
import type { Person } from '../modes/figures'
import type { Intent } from '../modes/motion'
import { standingRoom } from '../modes/place'
import type { ModePlayer } from '../modes/player'
import { modeRow } from '../modes/registry'
import type { WorldPhysics } from '../world/physics'
import { Powers, type Field } from '../powers/powers'
import { Crowd, type Ground, type Mover, type NpcEvent } from './crowd'
import { CrowdMesh } from './crowdmesh'
import { Fists, type Hands } from './hands'
import { EMPTY_PEOPLE, peopleOf, type PeopleDoc } from './npcspecs'
import { fightPose } from './poses'

/** no water there, or a bridge over it */
const dryAt = (s: { waterAt: (x: number, z: number) => { under?: boolean } | null }, x: number, z: number): boolean => { const w = s.waterAt(x, z); return !w || !!w.under }

export interface PeopleHost {
  scene: THREE.Scene
  actors: ActorWorld
  physics: () => WorldPhysics | null
  site: () => (Terrain & { insideBuilding: (x: number, z: number, pad?: number) => boolean }) | null
  /** a sound in the world, three's frame */
  play: (slot: string, o: { at: { x: number; y: number; z: number }; gain: number; rate: number }) => void
  /** compile what is in here before it is needed */
  warm: (o: THREE.Object3D) => void
  /** the player was hit: how hard, 0…1 */
  jolt: (k: number) => void
  /** what is in the way of a spell or a round, and what it does to what is not a person */
  field: Field
}

/** where the player is this frame, however they are getting about */
export interface PlayerBody { x: number; y: number; z: number; vx: number; vy: number; yaw: number; afoot: boolean }

const BUBBLES = 4
/** m past which people are not drawn */
const FAR = 420

export class PeopleLayer {
  crowd: Crowd | null = null
  private mesh: CrowdMesh | null = null
  private readonly h: PeopleHost
  private readonly around: PhysicsAround
  private readonly fists = new Fists()
  private readonly listeners = new Set<(e: NpcEvent) => void>()
  private readonly bubbles: { root: HTMLDivElement; text: string }[] = []
  private readonly hurtGlow: HTMLDivElement | null
  private doc: PeopleDoc = EMPTY_PEOPLE
  private level: string | null = null
  private readonly placedAs = new Map<string, number[]>()
  private outFor = 0
  private glow = 0
  /** a program's word on fighting on foot; null: whenever there is somebody there */
  allowed: boolean | null = null
  /** seconds a knocked-out player lies there before getting up unasked; null: until told */
  rise: number | null = 4

  constructor(h: PeopleHost) {
    this.h = h
    this.around = new PhysicsAround(h.physics, h.site)
    this.hurtGlow = typeof document === 'undefined' ? null : document.createElement('div')
    if (this.hurtGlow) { this.hurtGlow.className = 'hurt-glow'; document.body.append(this.hurtGlow) }
  }

  /** the crowd, made if there is none yet */
  need(): Crowd {
    if (this.crowd) return this.crowd
    this.crowd = new Crowd(this.h.actors, this.ground())
    new Powers(this.crowd, this.h.field)
    this.mesh = new CrowdMesh(this.crowd.limits.max + 1)
    this.h.scene.add(this.mesh.group)
    this.mesh.warm(new THREE.Vector3())
    this.h.warm(this.mesh.group)
    return this.crowd
  }

  /** the highest thing to stand on there: a roof before the ground */
  top(x: number, y: number): number | null { return this.around.support(x, -y, 1e5) }

  private ground(): Ground {
    const { around } = this, row = modeRow('walk')
    const body = { radius: 0.3, height: 1.75, step: 0.42 }
    return {
      floor: (x, y, z) => around.support(x, -y, z),
      wall: (x, y, z, dx, dy, girth) => {
        body.radius = girth
        const hit = around.sweep({ x, y: z, z: -y }, { x: dx, y: 0, z: -dy }, body, body.step)
        return hit ? { t: hit.t, nx: hit.nx, ny: -hit.nz } : null
      },
      open: (x, y) => {
        const s = this.h.site()
        return !!s && s.edgeDistance(x, -y) > 0.6 && !s.insideBuilding(x, -y, 0.6) && dryAt(s, x, -y)
      },
      room: (x, y, z) => {
        const s = this.h.site()
        const at = standingRoom(row, { x, y: z, z: -y }, around, (a, b) => s?.insideBuilding(a, b) ?? false, 25)
        return at ? { x: at.x, y: -at.z, z: at.y } : null
      },
    }
  }

  /* ---- who the editor put here ------------------------------------------------------------------- */

  /** the world's own people, for the level that is open. `level` null is the world with none */
  open(doc: PeopleDoc, level: string | null): void {
    this.doc = doc
    this.level = level
    this.reset()
  }

  /** what a program may ask for by id: everybody of this level, there already or waiting */
  placed() { return this.doc.people.filter((p) => !p.level || p.level === this.level) }

  /** put one row there, or answer who it already is */
  place(id: string): number[] {
    const was = (this.placedAs.get(id) ?? []).filter((e) => this.crowd?.get(e))
    if (was.length) return was
    const p = this.placed().find((x) => x.id === id)
    if (!p) return []
    const c = this.need(), made = peopleOf(p).map((s) => c.add(s)).filter(Boolean)
    this.placedAs.set(id, made)
    return made
  }

  /** as the world opens: nobody but the ones the editor placed, and the player whole */
  reset(): void {
    this.placedAs.clear()
    this.allowed = null
    this.rise = 4
    this.outFor = 0
    if (this.crowd) {
      this.crowd.clear()
      this.crowd.restore()
    }
    for (const p of this.placed()) if (!p.waits) this.place(p.id)
  }

  listen(fn: (e: NpcEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** the fighting keys mean something: there is somebody here, or the program said so */
  get fighting(): boolean { return this.allowed ?? (this.trouble || !!this.crowd?.list.some((n) => n.gap < 5)) }
  /** somebody means the player harm now, or did a moment ago. `fighting` is only that they could: a program allows it for a whole game */
  get danger(): boolean { const c = this.crowd; return !!c && (c.me.f.since < 8 || c.list.some((n) => n.foe === c.me.e && n.gap < 40)) }
  /** there is more here than people going about their day: somebody who was put here, or a fight */
  private get trouble(): boolean { const c = this.crowd; return !!c && (c.me.f.since < 12 || c.me.f.hp < c.me.f.max || c.list.some((n) => !n.extra || n.foe === c.me.e)) }
  /** the player's health, 0…1; null when nothing here could change it */
  get health(): number | null { return this.crowd && (this.allowed ?? this.trouble) ? this.crowd.me.f.hp / this.crowd.me.f.max : null }

  /* ---- each frame -------------------------------------------------------------------------------- */

  /** Before the player's feet are moved: the fight's share of what they do. */
  hands(dt: number, want: Intent, h: Hands, me: ModePlayer): void {
    const c = this.crowd
    if (!c) return
    want.quick = c.me.f.quick
    if (!this.fighting) return
    const s = me.state
    const by = this.fists.step(c, want, h, s.look.yaw, s.yaw)
    if (by.face !== null) {
      const off = Math.atan2(Math.sin(by.face - s.yaw), Math.cos(by.face - s.yaw))
      const turn = Math.max(-16 * dt, Math.min(16 * dt, off))
      s.yaw += turn
      // through their own eyes the head is only helped along, and only when it is nearly right
      if (me.firstPerson) { if (Math.abs(off) < 0.7) s.look.yaw += off * Math.min(1, 5 * dt); s.yaw = s.look.yaw }
    }
    if (by.vel) { s.vel.x = by.vel.x; s.vel.z = by.vel.z }
  }

  /** the player's figure, when it was posed this frame: what they hold is drawn in its hand */
  private mine: Person | null = null
  /** The player's figure, in a fight: laid over the pose of walking. */
  readonly overlay = (root: THREE.Object3D, p: Person, phase: number, speed: number): void => {
    const c = this.crowd
    this.mine = p
    if (!c || !this.fighting) return
    const keen = c.list.some((n) => n.foe === c.me.e && n.gap < 9) || c.me.f.since < 3
    const shown = fightPose(c.me.f, c.rules, keen && speed < 3.2, phase, Math.min(1, speed / 1.2))
    if (!shown) return
    p.set(shown.pose)
    if (shown.over) {
      root.quaternion.multiply(Q.setFromAxisAngle(Z, shown.over))
      root.position.y += Math.abs(Math.sin(shown.over)) * 0.13
    }
  }

  /** Time passes for everybody. Before the program's own frame, so it hears of things as they happen. */
  step(real: number, who: PlayerBody, eye: THREE.Vector3, movers: readonly Mover[]): void {
    const c = this.crowd
    if (!c) return
    const { me } = c
    me.x = who.x; me.y = who.y; me.z = who.z; me.vx = who.vx; me.vy = who.vy; me.yaw = who.yaw
    me.afoot = who.afoot
    c.eye = { x: eye.x, y: -eye.z }
    c.step(real, movers)
    // the player's own fist through the air, as it starts
    if (me.f.act !== this.wasAct) { this.wasAct = me.f.act; if (this.wasAct === 'light' || this.wasAct === 'heavy') this.h.play('melee.swing', { at: { x: me.x, y: me.z + 1.2, z: -me.y }, gain: this.wasAct === 'heavy' ? 0.9 : 0.6, rate: this.wasAct === 'heavy' ? 0.85 : 1.1 }) }
    if (me.f.act === 'out') {
      this.outFor += real
      if (this.rise !== null && this.outFor > this.rise) { c.revive(me.e); this.outFor = 0 }
    } else this.outFor = 0
    for (const e of c.drain()) {
      this.heard(e)
      for (const fn of this.listeners) fn(e)
    }
  }

  private wasAct = ''
  private readonly walking: { x: number; y: number; vx: number; vy: number }[] = []
  /** everybody on foot, the player with them, for whoever drives: where, and how fast; the fallen are in the way too */
  afoot(who: PlayerBody): readonly { x: number; y: number; vx: number; vy: number }[] {
    const out = this.walking
    out.length = 0
    if (who.afoot) out.push({ x: who.x, y: who.y, vx: who.vx, vy: who.vy })
    for (const n of this.crowd?.list ?? []) out.push({ x: n.x, y: n.y, vx: n.vx, vy: n.vy })
    return out
  }

  private heard(e: NpcEvent): void {
    const c = this.crowd!
    const mine = e.who === c.me.e
    if (e.kind === 'out' && mine) this.outFor = 0
    if (e.kind !== 'hurt' || !e.landed) return
    const at = { x: e.x, y: e.z + 1.2, z: -e.y }
    const big = e.landed === 'down' || e.landed === 'out' || e.how === 'heavy' || e.how === 'car'
    const [gain, rate] = e.landed === 'parried' ? [0.5, 2.6] : e.landed === 'blocked' ? [0.35, 2.1] : big ? [0.8, 0.95] : [0.5, 1.5]
    const byHand = e.how === 'light' || e.how === 'heavy'
    this.h.play(byHand && e.landed !== 'blocked' && e.landed !== 'parried' ? 'melee.hit' : 'crash.soft', { at, gain, rate: rate * (0.92 + Math.random() * 0.16) })
    const by = c.soul(e.by)
    // the mark is on the side the blow came from
    const d = by ? Math.max(0.01, Math.hypot(by.x - e.x, by.y - e.y)) : 1
    if (by && d < 4) { at.x += ((by.x - e.x) / d) * 0.25; at.z -= ((by.y - e.y) / d) * 0.25 }
    this.mesh?.spark(at.x, at.y, at.z, big ? 0.55 : 0.32, e.landed === 'parried' ? 0x9fd8ff : e.landed === 'blocked' ? 0xc9ccd2 : 0xffe2a0)
    if (mine && e.landed !== 'parried') {
      const k = Math.min(1, e.amount / 30 + (big ? 0.35 : 0.1))
      this.glow = Math.max(this.glow, k)
      this.h.jolt(k)
    } else if (e.by === c.me.e) this.h.jolt(big ? 0.35 : 0.15)
  }

  /** Once the camera is where it will be: everybody drawn, and what they say. */
  draw(dt: number, camera: THREE.PerspectiveCamera, me: ModePlayer | null): void {
    const c = this.crowd
    this.glow = Math.max(0, this.glow - dt * 1.8)
    if (this.hurtGlow) {
      const out = c?.me.f.act === 'out' && this.fighting ? 0.75 : 0
      const o = Math.max(this.glow, out).toFixed(2)
      if (this.hurtGlow.style.opacity !== o) this.hurtGlow.style.opacity = o
    }
    const mine = this.mine
    this.mine = null
    if (!c || !this.mesh) return
    const s = me?.state
    // their own hands, when they are up: the figure itself is out of the way in first person
    const up = s && me!.held && me!.firstPerson && me!.row?.scheme === 'foot' && this.fighting && (c.me.f.act !== 'ready' || c.me.f.aim > 0 || c.me.f.holds !== null || c.me.f.since < 3 || c.list.some((n) => n.foe === c.me.e && n.gap < 6))
    this.mesh.sync(c, camera, dt, FAR, up ? { soul: c.me, eye: camera.position, yaw: Math.PI / 2 - s!.look.yaw, pitch: s!.look.pitch, phase: s!.phase, amount: Math.min(1, s!.speed / 1.2) } : null, mine && !me?.firstPerson ? mine : null)
    this.speech(c, camera)
  }

  private speech(c: Crowd, camera: THREE.PerspectiveCamera): void {
    if (typeof document === 'undefined') return
    const said = c.list.filter((n) => n.say && n.gap < 40).sort((a, b) => a.gap - b.gap).slice(0, BUBBLES)
    for (let i = 0; i < Math.max(said.length, this.bubbles.length); i++) {
      const n = said[i]
      let b = this.bubbles[i]
      if (!n) { if (!b.root.hidden) b.root.hidden = true; continue }
      if (!b) {
        b = { root: document.createElement('div'), text: '' }
        b.root.className = 'npc-say'
        document.body.append(b.root)
        this.bubbles.push(b)
      }
      V.set(n.x, n.z + n.spec.actor.body.height + 0.32, -n.y).project(camera)
      const seen = V.z < 1 && Math.abs(V.x) < 1.05 && Math.abs(V.y) < 1.05 && V.z > -1
      if (b.root.hidden === seen) b.root.hidden = !seen
      if (!seen) continue
      const text = n.spec.name ? `${n.spec.name}\n${n.say!.text}` : n.say!.text
      if (b.text !== text) {
        b.text = text
        const name = document.createElement('b')
        name.textContent = n.spec.name
        b.root.replaceChildren(...(n.spec.name ? [name] : []), n.say!.text)
      }
      b.root.style.transform = `translate(-50%, -100%) translate(${((V.x + 1) / 2 * innerWidth).toFixed(1)}px, ${((1 - V.y) / 2 * innerHeight).toFixed(1)}px)`
    }
  }

  /** what it costs and how many: for the console and the probes */
  get stats() {
    const c = this.crowd
    return c ? { ...c.stats, drawn: this.mesh?.drawn ?? 0, batches: this.mesh?.draws ?? 0, drawMs: this.mesh?.ms ?? 0 } : null
  }

  /** the world is being replaced */
  dispose(): void {
    this.crowd?.dispose()
    this.crowd = null
    this.mesh?.dispose()
    this.mesh = null
    this.placedAs.clear()
    this.doc = EMPTY_PEOPLE
    this.glow = 0
    for (const b of this.bubbles.splice(0)) b.root.remove()
  }
}

const Q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1), V = new THREE.Vector3()
