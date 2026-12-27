// The game's HUD. One frame at the bottom left, round the map (game/map/gamemap.ts), and nothing else until
// it matters.
//
//   over the map       the job in hand, as one line: which way, what, how far. It opens into the whole list
//                      for a few seconds when it changes, and when the player asks
//   on its lower edge  health and breath, while they are not full or there is a fight on
//   beside it          how fast, in what gear, on what. The street's name for a moment when it changes, and
//                      height and heading in the air
//   bottom right       the spell and the weapon in hand; the rest of them for a moment when they change
//
// This runs every frame, so every value is written only when it changes, and what turns or fills moves by
// `transform`, which costs no layout. Nothing here reads a size or a position back.
//
// It has no idea what a race or a program is: `main.ts` hands it an objective and a telemetry record and it
// draws them. `HudPart` from gamepolicy.ts is what a program switches off.
import type { PowerHud } from '../game/powers/powerslayer'
import type { HudPart } from '../game/session/gamepolicy'
import type { ObjectiveItem } from '../game/session/program'
import type { GameIconName } from './gameicons'
import { spellIcon, weaponIcon } from './gamepics'
import { icon } from './icons'
import { el } from './shell'

export interface Telemetry {
  /** m/s along the nose (sign is direction) */
  speed: number
  units: 'mph' | 'kmh'
  /** 1-based gear, 0 = neutral; null when there is no gearbox (a craft, on foot) */
  gear: number | null
  rpm: number | null
  redline: number | null
  /** true bearing, degrees, 0 = north */
  heading: number | null
  road: string | null
  /** metres above the datum */
  elevation: number | null
  /** off the ground: height and heading are worth having */
  air: boolean
  /** on legs: nobody asks how fast */
  afoot: boolean
  /** 'grass', 'sliding', 'stalled': the little tags */
  tags: string[]
  /** the picture of what is being driven, ridden or flown, and its name */
  icon: GameIconName
  craft: string
  /** the instruments this vehicle has (its definition's `hud`); absent: all there are. `rpm` only shows when it is asked for */
  only?: readonly string[]
}

export interface Objective {
  goal: string
  score: number
  /** the score as words — "$1,340" when the program counts money; absent: "1,340 pts" */
  scoreText?: string
  outcome: 'win' | 'lose' | 'abandoned' | null
  /** a race in progress: its line */
  race?: string | null
}

/** where to go next, and what is there. Site metres, x east, y north */
export interface Waypoint { x: number; y: number; text?: string }

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
/** how long a thing that changed stays up, ms */
const OPEN_MS = 7000
const ROAD_MS = 5000
const BARS_MS = 3500
const HAND_MS = 4000
const NOTE_MS = 30000
/** letters of an objective's detail that fit beside its title */
const SHORT = 14

/** how far, for a person: "350 ft", "1.2 mi", "110 m", "1.9 km" */
export function farText(m: number, units: 'mph' | 'kmh'): string {
  if (units === 'kmh') return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`
  const ft = m * 3.28084
  return ft < 1000 ? `${Math.round(ft / 10) * 10} ft` : `${(m / 1609.34).toFixed(m < 16000 ? 1 : 0)} mi`
}

/** the arrow that lies beside the job in hand: its own, so that it is the map's arrow over again */
function pointer(): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path')
  s.setAttribute('viewBox', '0 0 20 20')
  s.setAttribute('aria-hidden', 'true')
  p.setAttribute('d', 'M10 1.5 17 17.5 10 13.6 3 17.5Z')
  s.append(p)
  return s
}

export class GameHud {
  readonly root = el('div', 'gamehud')
  // the job in hand
  private readonly job = el('div', 'gh-job')
  private readonly strip = el('button', 'gh-strip')
  private readonly arrow = pointer()
  private readonly title = el('span', 'gh-title')
  private readonly far = el('span', 'gh-far')
  private readonly more = el('div', 'gh-more')
  // on the map's edge
  private readonly bars = el('div', 'gh-bars')
  private readonly health = el('div', 'gh-bar health')
  private readonly healthFill = el('i')
  private readonly breath = el('div', 'gh-bar breath')
  private readonly breathFill = el('i')
  // beside it
  private readonly read = el('div', 'gh-read')
  private readonly where = el('div', 'gh-where')
  private readonly tags = el('div', 'gh-tags')
  private readonly pic = el('span', 'gh-pic')
  private readonly speed = el('div', 'gh-speed')
  private readonly speedNum = el('span', 'gh-speed-num', '0')
  private readonly speedUnit = el('span', 'gh-speed-unit', 'mph')
  private readonly gear = el('span', 'gh-gear', 'N')
  // in the hand
  private readonly hand = el('div', 'gh-hand')
  private readonly spells = el('div', 'gh-spells')
  private readonly weapon = el('div', 'gh-weapon')
  private readonly rounds = el('span', 'gh-rounds')

  private parts: Record<HudPart, boolean> = { speed: true, gear: true, heading: true, road: true, elevation: true, objectives: true, waypoint: true, health: true }
  private readonly last: Record<string, string> = {}
  private readonly until: Record<string, number> = {}
  private on = false
  private objective: Objective | null = null
  private items: ObjectiveItem[] = []
  private selected: string | null = null
  private target: Waypoint | null = null
  private notes: { text: string; kind: string; till: number }[] = []
  /** held open by the player */
  private held = false

  /** something of the job changed since it was last written */
  private stale = true

  constructor() {
    this.strip.type = 'button'
    this.strip.tabIndex = -1
    this.strip.title = 'Show or fold the list'
    this.strip.onclick = () => this.toggleList()
    this.strip.append(this.arrow, this.title, this.far)
    this.job.append(this.more, this.strip)
    this.job.setAttribute('role', 'status')
    this.health.append(this.healthFill)
    this.breath.append(this.breathFill)
    this.bars.append(this.health, this.breath)
    this.speed.append(this.speedNum, this.speedUnit, this.gear)
    this.read.append(this.where, this.tags, this.pic, this.speed)
    this.read.setAttribute('aria-hidden', 'true')
    this.hand.append(this.spells, this.weapon)
    for (const n of [this.job, this.bars, this.health, this.breath, this.read, this.hand, this.more, this.where]) n.hidden = true
    this.root.append(this.job, this.bars, this.read, this.hand)
  }

  /** the game's view: all of it. In the developer's view the job in hand alone is left */
  show(on: boolean): void {
    this.on = on
    if (!on) for (const n of [this.bars, this.read, this.hand]) n.hidden = true
  }
  get visible(): boolean { return this.on }

  /** which pieces a program has left on */
  setParts(parts: Record<HudPart, boolean>): void {
    this.parts = { ...parts }
    this.stale = true
  }

  private hide(node: HTMLElement | SVGElement, on: boolean): void {
    if (node instanceof HTMLElement ? node.hidden !== on : node.hasAttribute('hidden') !== on) node.toggleAttribute('hidden', on)
  }
  private write(key: string, node: HTMLElement, text: string): boolean {
    if (this.last[key] === text) return false
    this.last[key] = text
    node.textContent = text
    return true
  }
  /** has this changed since last time it was asked; a first value is not a change unless `first` */
  private changed(key: string, value: string, first = false): boolean {
    const was = this.last[key]
    this.last[key] = value
    return was === undefined ? first : was !== value
  }
  private up(key: string, now: number): boolean { return (this.until[key] ?? 0) > now }

  // ---- the job in hand -----------------------------------------------------------------------

  get current(): Waypoint | null { return this.target }
  setWaypoint(w: Waypoint | null): void {
    this.target = w
    this.stale = true
    if (!w) this.write('far', this.far, '')
  }
  /**
   * Every frame there is somewhere to go: where the player is (site metres), and which way the CAMERA looks,
   * radians counter-clockwise from east. The camera's and not the car's: the arrow is read on the screen.
   * `road`: metres left by road, where a way has been found.
   */
  point(x: number, y: number, heading: number, road: number | null, units: 'mph' | 'kmh'): void {
    const t = this.target
    if (!t) return
    const dx = t.x - x, dy = t.y - y, turn = Math.round(((heading - Math.atan2(dy, dx)) * 180) / Math.PI)
    if (this.last.turn !== String(turn)) { this.last.turn = String(turn); this.arrow.style.transform = `rotate(${turn}deg)` }
    this.write('far', this.far, farText(road ?? Math.hypot(dx, dy), units))
  }
  setObjectives(items: ObjectiveItem[], selected: string | null): void {
    this.items = items
    this.selected = selected
    this.stale = true
  }
  setObjective(o: Objective | null): void {
    const a = this.objective
    if (a === o || (a && o && a.goal === o.goal && a.score === o.score && a.scoreText === o.scoreText && a.outcome === o.outcome && a.race === o.race)) return
    this.objective = o
    this.stale = true
  }
  /** something the game said. It has been read as it passed; the list keeps it a little longer */
  note(text: string, kind: 'info' | 'ok' | 'warn' = 'info'): void {
    this.notes.push({ text, kind, till: performance.now() + NOTE_MS })
    if (this.notes.length > 3) this.notes.shift()
    this.stale = true
  }
  toggleList(): void {
    const now = performance.now(), open = this.held || this.up('list', now)
    this.held = !open
    this.until.list = 0
    this.stale = true
  }

  /** every frame: what is due to fold folds */
  tick(): void {
    const now = performance.now()
    if (this.notes.length && this.notes[0].till < now) { this.notes = this.notes.filter((n) => n.till >= now); this.stale = true }
    if (this.last.open === '1' && !this.held && !this.up('list', now)) this.stale = true
    if (this.stale) this.job_(now)
  }

  private job_(now: number): void {
    this.stale = false
    const o = this.objective, pick = this.items.find((i) => i.id === this.selected) ?? this.items.find((i) => !i.done), way = this.parts.waypoint ? this.target : null
    const outcome = o?.outcome ? (o.outcome === 'win' ? 'You win' : o.outcome === 'lose' ? 'You lose' : 'Abandoned') : ''
    const score = o?.score ? (o.scoreText ?? `${o.score.toLocaleString()} pts`) : ''
    const title = !this.parts.objectives ? (way?.text ?? '') : outcome || o?.race || pick?.title || way?.text || o?.goal || ''
    // what there is to say beyond that line
    const rows: Node[] = [], line = (cls: string, text: string | undefined) => { if (text) rows.push(el('div', cls, text)) }
    if (this.parts.objectives) {
      line(`gh-outcome ${o?.outcome ?? ''}`, title === outcome ? '' : outcome)
      if (o?.goal && (o.goal !== title || title.length > 32)) line('gh-goal', o.goal)
      if (way?.text && way.text !== o?.goal && way.text !== pick?.title && (way.text !== title || title.length > 32)) line('gh-goal', way.text)
      if (this.items.length > 1 || (pick && pick.title !== title) || pick?.detail) for (const i of this.items) {
        const row = el('div', `gh-item${i.id === this.selected ? ' sel' : ''}${i.done ? ' done' : ''}`)
        row.append(el('span', 'gh-item-title', i.title))
        // a word or two stands beside it ("83 m up"); a hint only under the one in hand, or the list is a page
        const long = (i.detail?.length ?? 0) > SHORT
        if (i.detail && (!long || i === pick)) row.append(el('span', long ? 'gh-item-hint' : 'gh-item-detail', i.detail))
        rows.push(row)
      }
      line('gh-score', score)
      for (const n of this.notes) line(`gh-note ${n.kind}`, n.text)
    }
    // the words that make it a new job; a clock that ticks and a distance that shrinks do not
    const words = [o?.goal, outcome, way?.text, this.selected, ...this.items.map((i) => `${i.title}${i.done}`)].join('|')
    if (this.changed('words', words, true) && (title || rows.length)) { this.until.list = now + OPEN_MS; this.held = false }
    const open = (this.held || this.up('list', now)) && rows.length > 0
    this.last.open = open ? '1' : ''
    this.hide(this.job, !title && !open)
    this.hide(this.strip, !title)
    this.write('title', this.title, title)
    this.title.className = `gh-title${o?.outcome ? ` ${o.outcome}` : ''}`
    this.hide(this.arrow, !way)
    if (!way) this.write('far', this.far, title === score ? '' : score)
    this.job.classList.toggle('open', open)
    this.hide(this.more, !open)
    if (open) this.more.replaceChildren(...rows)
  }

  // ---- beside the map ------------------------------------------------------------------------

  /** the readout; null when there is nothing to read (the free camera) */
  setTelemetry(t: Telemetry | null): void {
    this.hide(this.read, !t || !this.on)
    if (!t || !this.on) return
    const now = performance.now(), p = t.only ? { ...this.parts } : this.parts
    if (t.only) for (const k of ['speed', 'gear', 'heading', 'road', 'elevation'] as const) p[k] &&= t.only.includes(k)
    this.hide(this.speed, t.afoot || !p.speed)
    this.write('speed', this.speedNum, String(Math.round(Math.abs(t.speed) * (t.units === 'kmh' ? 3.6 : 2.237))))
    this.write('unit', this.speedUnit, t.units === 'kmh' ? 'km/h' : 'mph')
    this.hide(this.gear, t.gear === null || !p.gear)
    if (t.gear !== null) {
      this.write('gear', this.gear, t.speed < -0.3 ? 'R' : t.gear > 0 ? String(t.gear) : 'N')
      const hot = (t.rpm ?? 0) > 0.93 * (t.redline || Infinity)
      if (this.changed('hot', String(hot), true)) this.gear.classList.toggle('hot', hot)
    }
    if (this.changed('pic', t.icon, true)) { this.pic.replaceChildren(icon(t.icon, 26)); this.pic.title = t.craft }
    this.hide(this.pic, t.afoot || !p.speed)
    // the street when it changes; the height and the way while flying
    if (this.changed('road', t.road ?? '', true) && t.road) this.until.road = now + ROAD_MS
    let where = ''
    if (t.air) {
      const h = t.elevation === null || !p.elevation ? '' : t.units === 'kmh' ? `${(Math.round(t.elevation / 5) * 5).toLocaleString()} m` : `${(Math.round((t.elevation * 3.28084) / 10) * 10).toLocaleString()} ft`
      const b = t.heading === null || !p.heading ? '' : COMPASS[Math.round((((t.heading % 360) + 360) % 360) / 45) % 8]
      where = [h, b].filter(Boolean).join('  ')
    } else if (p.road && t.road && this.up('road', now)) where = t.road
    if (where) this.write('where', this.where, where)
    this.hide(this.where, !where)
    const said = t.rpm !== null && t.only?.includes('rpm') ? [...t.tags, `${Math.round(t.rpm / 100) * 100} rpm`] : t.tags, tags = said.join('|')
    if (this.changed('tags', tags, true)) this.tags.replaceChildren(...said.map((s) => el('span', 'gh-tag', s)))
  }

  // ---- health, and what is in the hand -------------------------------------------------------

  private fill(key: string, node: HTMLElement, k: number): boolean {
    const v = (Math.round(Math.max(0, Math.min(1, k)) * 100) / 100).toFixed(2)
    if (!this.changed(key, v, true)) return false
    node.style.transform = `scaleX(${v})`
    return true
  }
  /** the player's health, 0…1; null where there is no fighting. `fight`: somebody means them harm now */
  setHealth(k: number | null, fight: boolean): void {
    const now = performance.now(), off = k === null || !this.parts.health || !this.on
    if (!off) {
      this.fill('health', this.healthFill, k)
      if (this.changed('low', String(k < 0.3), true)) this.health.classList.toggle('low', k < 0.3)
      if (fight || k < 0.995) this.until.health = now + BARS_MS
    }
    this.hide(this.health, off || !this.up('health', now))
    this.hide(this.bars, !!this.health.hidden && !!this.breath.hidden)
  }

  /** spells and what is in the hand; null when the player has neither */
  setPowers(p: PowerHud | null, fight: boolean): void {
    const now = performance.now(), off = !p || !this.parts.health || !this.on
    this.hide(this.hand, off)
    if (!p || off) { this.hide(this.breath, true); return }
    if (p.breath !== null) {
      this.fill('breath', this.breathFill, p.breath)
      if (p.breath < 0.995) this.until.breath = now + BARS_MS
    }
    this.hide(this.breath, p.breath === null || !this.up('breath', now))
    this.hide(this.bars, !!this.health.hidden && !!this.breath.hidden)
    if (this.changed('spells', p.spells.map((s) => `${s.id}|${s.picked}`).join(), true)) {
      this.until.hand = now + HAND_MS
      this.spells.replaceChildren(...p.spells.map((s) => {
        const e = el('span', `gh-spell${s.picked ? ' sel' : ''}`)
        e.append(icon(spellIcon(s.id, s.does), 24), el('i'), el('span', 'gh-name', s.name))
        return e
      }))
      for (let i = 0; i < p.spells.length; i++) { delete this.last[`cool${i}`]; delete this.last[`dear${i}`] }
    }
    p.spells.forEach((s, i) => {
      const e = this.spells.children[i] as HTMLElement | undefined, shade = e?.children[1] as HTMLElement | undefined
      const cool = Math.max(0, Math.min(1, s.cooling)).toFixed(2)
      if (shade && this.changed(`cool${i}`, cool, true)) { shade.style.transform = `scaleY(${cool})`; if (s.cooling > 0) this.until.hand = now + HAND_MS }
      if (e && this.changed(`dear${i}`, String(s.dear), true)) e.classList.toggle('dear', s.dear)
    })
    this.hide(this.weapon, !p.weapon)
    if (p.weapon && this.changed('weapon', p.weapon.id, true)) {
      this.until.hand = now + HAND_MS
      this.weapon.replaceChildren(el('span', 'gh-name', p.weapon.name), this.rounds, icon(weaponIcon(p.weapon.id, p.weapon.kind), 34))
    }
    if (p.weapon && this.write('rounds', this.rounds, p.weapon.rounds)) this.until.hand = now + HAND_MS
    const live = fight || this.up('hand', now)
    if (this.changed('live', String(live), true)) this.hand.classList.toggle('live', live)
  }
}
