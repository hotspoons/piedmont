// Spells, weapons and things to pick up, in the viewer: the rules (powers.ts, pickups.ts) given the
// player's keys, a look (powersmesh.ts), a voice, and the world to hit.
//
// The spells and weapons themselves hang on the crowd (npc/crowd.ts), which is made when somebody
// first needs it; so is everything here.
import * as THREE from 'three'
import { weaponPresetDoc } from '../combat/weaponpresets'
import type { PeopleLayer, PlayerBody } from '../npc/npclayer'
import { takenOf, type PickupTaken } from '../session/powersapi'
import { EMPTY_PICKUPS, Pickups, pickupOf, type PickupsDoc } from './pickups'
import type { Arm, Field, Point, PowerEvent, Powers } from './powers'
import { PowersMesh } from './powersmesh'

export interface PowersLayerHost {
  scene: THREE.Scene
  people: PeopleLayer
  play: (slot: string, o: { at?: { x: number; y: number; z: number }; gain: number; rate: number }) => void
  warm: (o: THREE.Object3D) => void
  /** a line for the player to read */
  say: (text: string) => void
}

/** `cast`, `nextSpell` and `nextWeapon` are presses, true for one frame; `fire` is held */
export interface PowerKeys { cast: boolean; fire: boolean; nextSpell: boolean; nextWeapon: boolean; reload?: boolean }

/** what the HUD shows, or null when the player has none of it */
export interface PowerHud {
  /** 0…1; null with no spell to spend it on */
  breath: number | null
  spells: { id: string; does: string; name: string; cooling: number; picked: boolean; dear: boolean }[]
  weapon: { id: string; kind: string; name: string; rounds: string } | null
}

export class PowersLayer {
  readonly lying: Pickups
  private mesh: PowersMesh | null = null
  private readonly h: PowersLayerHost
  private readonly heard = new Set<(e: PowerEvent) => void>()
  private readonly took = new Set<(e: PickupTaken) => void>()
  private doc: PickupsDoc = EMPTY_PICKUPS
  private level: string | null = null
  private was: Point | null = null
  private time = 0
  private readonly reticle: HTMLDivElement | null
  private readonly names = new Map<string, string>()

  constructor(h: PowersLayerHost) {
    this.h = h
    this.lying = new Pickups((x, y) => h.people.top(x, y))
    this.reticle = typeof document === 'undefined' ? null : document.createElement('div')
    if (this.reticle) { this.reticle.className = 'reticle'; this.reticle.hidden = true; document.body.append(this.reticle) }
  }

  private get powers(): Powers | null { return this.h.people.crowd?.powers ?? null }

  private draws(): PowersMesh {
    if (!this.mesh) {
      this.mesh = new PowersMesh()
      this.h.scene.add(this.mesh.group)
      this.mesh.warm(new THREE.Vector3())
      this.h.warm(this.mesh.group)
    }
    return this.mesh
  }

  /* ---- what the editor put here ------------------------------------------------------------------- */

  open(doc: PickupsDoc, level: string | null): void {
    this.doc = doc
    this.level = level
    this.reset()
  }
  placed() { return this.doc.pickups.filter((p) => !p.level || p.level === this.level) }
  place(id: string): string | null {
    if (this.lying.find(id)) return id
    const p = this.placed().find((x) => x.id === id)
    if (!p) return null
    // taking one needs somebody to take it
    this.h.people.need()
    return this.lying.add(pickupOf(p))?.id ?? null
  }
  /** as the world opens; after the people's own reset, which empties the player's hands */
  reset(): void {
    this.lying.clear()
    this.was = null
    for (const p of this.placed()) if (!p.waits) this.place(p.id)
  }

  listen(fn: (e: PowerEvent) => void): () => void { this.heard.add(fn); return () => this.heard.delete(fn) }
  taken(fn: (e: PickupTaken) => void): () => void { this.took.add(fn); return () => this.took.delete(fn) }

  /** the player's hands hold something that shoots: the strike key is a trigger */
  get trigger(): boolean { const p = this.powers; return !!p?.gun(p.crowd.me.e) }
  /** more than one spell to go through */
  get choosesSpell(): boolean { const p = this.powers; return (p?.peek(p.crowd.me.e)?.spells.length ?? 0) > 1 }
  /** the keys of this layer mean something */
  get armed(): boolean { const p = this.powers, h = p?.peek(p.crowd.me.e); return !!h && (h.spells.length > 0 || h.arms.length > 0) }

  /* ---- each frame ------------------------------------------------------------------------------------ */

  /** The player's keys. `eye` is the camera: what it looks at is what is thrown at. */
  hands(k: PowerKeys, eye: THREE.Camera, field: Field): void {
    const p = this.powers
    if (!p || !this.armed) return
    const c = p.crowd, { me } = c, h = p.of(me.e)
    if (k.nextSpell) { const s = p.next(me.e); if (s) this.h.say(s.name) }
    if (k.nextWeapon) { const id = p.swap(me.e); if (h.arms.length) this.h.say(id ? this.nameOf(id) : 'Bare hands') }
    if (k.reload) p.reload(me.e)
    if (!k.cast && !k.fire) return
    const at = this.aim(p, eye, field)
    if (k.cast && h.spells[h.picked]) p.cast(me.e, h.spells[h.picked].id, at.at, at.target)
    if (k.fire && p.gun(me.e)) p.fire(me.e, at.at, at.target)
  }

  /** what a driver has to shoot with: what is in the hand, else another gun they carry, else what they may be lent. Null: nothing */
  driversGun(lend: string | null): Arm | null {
    let p = this.powers
    const doc = lend ? weaponPresetDoc(lend) : null
    if (!p && doc) p = this.h.people.need().powers as Powers | null
    if (!p) return null
    const e = p.crowd.me.e, now = p.gun(e)
    if (now) return now
    const own = p.peek(e)?.arms.find((a) => a.doc.kind !== 'melee')
    if (own) p.hold(e, own.id)
    else if (doc && lend) p.lend(e, lend, doc)
    return p.gun(e)
  }
  /** out of the driver's seat: what was lent goes back */
  putBack(): void { const p = this.powers; p?.putBack(p.crowd.me.e) }
  /** where a gun pointed by the view is pointed; three's frame */
  viewAim(eye: THREE.Camera, field: Field): { at: Point; target: number } | null { return this.powers ? this.aim(this.powers, eye, field) : null }
  /** the trigger of a gun held out of something, from its own muzzle: true for a round fired */
  fireFrom(hand: THREE.Vector3, eye: THREE.Camera, field: Field): boolean {
    const p = this.powers
    if (!p) return false
    const to = this.aim(p, eye, field)
    return p.fire(p.crowd.me.e, to.at, to.target, { x: hand.x, y: -hand.z, z: hand.y }) === 'ok'
  }

  /** Where the middle of the picture meets the world, and the foe nearest to it. */
  private aim(p: Powers, eye: THREE.Camera, field: Field): { at: Point; target: number } {
    const { me } = p.crowd, d = eye.getWorldDirection(V), way = { x: d.x, y: -d.z, z: d.y }, from = { x: eye.position.x, y: -eye.position.z, z: eye.position.y }
    // from beside the player on, so that a wall behind their back is not what they aim at
    const past = Math.max(0, (me.x - from.x) * way.x + (me.y - from.y) * way.y + (me.z + 1.2 - from.z) * way.z)
    const s = { x: from.x + way.x * past, y: from.y + way.y * past, z: from.z + way.z * past }
    // a level camera over somebody's shoulder looks a little down: a foe near the middle is who was meant
    const foe = p.aimed({ ...me, x: s.x, y: s.y, z: s.z - 0.6 }, way, 120, 0.16)
    if (foe) return { at: { x: foe.x, y: foe.y, z: foe.z + 1.1 }, target: foe.e }
    const wall = field.block(s.x, s.y, s.z, way.x * 150, way.y * 150, way.z * 150, me.e) ?? 1
    // a view from behind meets the ground close by: thrown there it would land at their feet
    const far = Math.max(14, 150 * wall)
    return { at: { x: s.x + way.x * far, y: s.y + way.y * far, z: way.z > -0.35 ? Math.max(s.z + way.z * far, me.z + 0.6) : s.z + way.z * far }, target: 0 }
  }

  /** after the crowd has had its step */
  step(real: number, who: PlayerBody): void {
    const p = this.powers
    if (!p) return
    p.step(real)
    for (const e of p.drain()) { this.sound(e, p); for (const fn of this.heard) fn(e) }
    if (!this.lying.list.length) { this.was = null; return }
    const at = { x: who.x, y: who.y, z: who.z }, { me } = p.crowd
    const got = this.lying.step(real, { ...at, girth: who.afoot ? 0.35 : 1.6, afoot: who.afoot }, this.was, (x) => p.take(me.e, x, weaponPresetDoc))
    this.was = at
    for (const x of got) {
      this.h.play('gun.hit.glass', { gain: 0.45, rate: x.gives === 'token' ? 1.7 : 2.2 })
      const what = x.name || (x.gives === 'health' ? 'Health' : x.gives === 'breath' ? 'Breath' : x.gives === 'token' ? '' : x.gives === 'weapon' ? this.nameOf(x.item) : (p.of(me.e).spells.find((s) => s.id === (x.spell?.id ?? x.item))?.name ?? x.item))
      if (what) this.h.say(what)
      const told = takenOf(x)
      for (const fn of this.took) fn(told)
    }
  }

  private nameOf(id: string): string {
    let n = this.names.get(id)
    if (!n) this.names.set(id, (n = id.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase())))
    return n
  }

  /** the bank has no spells in it: they borrow, pitched away from what they were */
  private sound(e: PowerEvent, p: Powers): void {
    const mine = e.who === p.crowd.me.e, at = mine ? undefined : { x: e.x, y: e.z + 1.2, z: -e.y }
    if (e.kind === 'cast') this.h.play('missile.launch', { at, gain: mine ? 0.35 : 0.3, rate: 1.8 + (e.what.length % 5) * 0.12 })
    else if (e.kind === 'fired') {
      // a street away and more, a shot is an echo and not a crack
      const me = p.crowd.me, far = !mine && Math.hypot(e.x - me.x, e.y - me.y) > 90
      this.h.play(far ? 'gun.far' : 'gun.fire', { at, gain: far ? 1 : 0.5, rate: 1 })
    } else if (e.kind === 'reload') this.h.play('gun.reload', { at, gain: mine ? 0.8 : 0.5, rate: 1 })
    else if (e.kind === 'refused' && mine && e.why === 'empty') this.h.play('gun.empty', { gain: 1, rate: 1 })
    else if (e.kind === 'burst') this.h.play('explosion', { at: { x: e.x, y: e.z, z: -e.y }, gain: 0.55, rate: 1.3 })
    else if (e.kind === 'refused' && mine && e.why !== 'cooling') this.h.play('gun.hit', { gain: 0.25, rate: 0.6 })
  }

  /** what to show beside the health bar */
  hud(): PowerHud | null {
    const p = this.powers, h = p?.peek(p.crowd.me.e)
    if (!p || !h || (!h.spells.length && !h.arms.length)) return null
    const a = h.arms[h.held]
    return {
      breath: h.spells.length ? h.breath / h.max : null,
      spells: h.spells.map((s, i) => ({ id: s.id, does: s.does, name: s.name, cooling: p.cooling(h.e, s.id), picked: i === h.picked, dear: h.breath < s.cost })),
      weapon: a ? { id: a.id, kind: a.doc.kind, name: this.nameOf(a.id), rounds: a.doc.kind === 'melee' || a.doc.magazine <= 0 ? '' : a.reloadAt ? 'reloading' : a.spare === Infinity ? `${a.rounds}` : `${a.rounds} / ${a.spare}` } : null,
    }
  }

  /** `sight`: is there anything to aim just now; null: whenever there is something in the hand */
  draw(dt: number, camera: THREE.Camera, inside: boolean, sight: boolean | null = null): void {
    const p = this.powers
    this.time += dt
    if (this.reticle) { const off = !(sight ?? this.armed) || p?.crowd.me.f.act === 'out'; if (this.reticle.hidden !== off) this.reticle.hidden = off }
    const some = this.lying.list.length > 0 || this.armed || !!p?.shots.length || !!p?.crowd.list.some((n) => p.peek(n.e))
    if (!some && !this.mesh) return
    this.draws().sync(p, this.lying.list, camera.position, p?.crowd.me ?? null, inside, this.time)
  }

  get stats() { const p = this.powers; return { shots: p?.shots.length ?? 0, lying: this.lying.list.length, ms: p?.stats.ms ?? 0, drawMs: this.mesh?.ms ?? 0, draws: this.mesh?.draws ?? 0 } }

  dispose(): void {
    this.lying.clear()
    this.doc = EMPTY_PICKUPS
    this.was = null
    this.mesh?.dispose()
    this.mesh = null
    if (this.reticle) this.reticle.hidden = true
  }
}

const V = new THREE.Vector3()
