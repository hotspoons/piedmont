// The map: a small tilted picture of the streets ahead in the corner, and the whole of it when asked.
//
// ONE MAP, TWO SIZES. Both are the same canvas, the same drawing and the same camera (mapview.ts). In the
// corner the camera follows the player: heading up, leaning back, the player low in the picture so that most
// of it is what is ahead, and further out the faster they go. Opened, it fills the screen, the game stands
// still (main.ts holds it) and the camera is the player's own: drag, wheel, sticks or keys.
//
// The page's share is small on purpose: it owns the camera and the few elements over the picture, and sends
// one short message when something has moved. The fetching, the triangles, the drawing and the way-finding are
// the worker's (mapcore.ts). It draws from the bake's own vectors, streamed by the square kilometre, so it is
// the same on a map of a hundred blocks and on one forty kilometres across.
import { icon } from '../../ui/icons'
import { farText } from '../../ui/gamehud'
import { button, el } from '../../ui/shell'
import type { GameInput } from '../move/gameinput'
import { DATA_BASE, type Manifest } from '../../world/site'
import { DoorButton } from '../move/doorbutton'
import type { FromMap, MapNav, ToMap } from './mapcore'
import { FILLS, LINES, PLACE_WORDS, type PlaceIcon } from './mapcells'
import type { MapMark } from './mapink'
import { isPlace, type Landing } from './route'
import { clampScale, drift, handsOf, keepIn, type Limits, MOST_LEAN, roamBox, within, zoomAt } from './mapeye'
import { followScale, hold, type MapView, turn, unproject } from './mapview'

export type MapSize = 'small' | 'medium' | 'large'
const SIZES: Record<MapSize, [number, number]> = { small: [230, 144], medium: [292, 180], large: [372, 230] }
const PHONE = '(max-width: 700px), (max-height: 480px), (pointer: coarse) and (max-width: 950px)'
const ZOOM_STEP = 1.4
/** s a press on the opened map lasts before it is a jump there and no mark */
export const MAP_HOLD_S = 0.7
/** what marks a place, held or tapped, for a hand without a pointer: A and X, Enter and Space */
const MARK_WITH = ['b0', 'b2', 'Enter', 'NumpadEnter', 'Space']
/** the corner map when it is opened: close enough to read, wide enough to plan */
const OPEN_SCALE = 0.28

/** where the player is and how they go, site metres and radians counter-clockwise from east */
export interface MapPlayer { x: number; y: number; yaw: number; speed: number; /** metres off the ground */ up: number; /** goes by road: a way is found for them */ road: boolean }
export interface MapOptions { headingUp: boolean; tilted: boolean; size: MapSize; /** degrees from straight down */ lean: number; /** px a metre, standing still */ zoom: number; /** how high the sea stands, metres */ sea: number; units: 'mph' | 'kmh' }
/** the places worth a line in the legend */
const KEY: PlaceIcon[] = ['p-fuel', 'p-repair', 'p-food', 'p-cafe', 'p-shop', 'p-hotel', 'p-park', 'p-school', 'p-health', 'p-police', 'p-library', 'p-theatre']

export class GameMap {
  readonly el = el('div', '')
  /** put the player here, where the game allows it: on the road beside it, or on the spot where there is none */
  onTeleport: ((x: number, y: number, road: Landing | null) => void) | null = null
  teleportAllowed: () => boolean = () => true
  /** a long press is being counted, 0…1, at this point of the page */
  onHold: ((k: number, at: { x: number; y: number }) => void) | null = null
  /** the map wants the whole screen, or has done with it: the game holds still in between */
  onWant: ((open: boolean) => void) | null = null
  /** the player's own mark on the map moved or went */
  onWaypoint: ((at: { x: number; y: number } | null) => void) | null = null
  /** where the way goes next, for the HUD; null with no way */
  nav: MapNav | null = null
  /** no road leads to where they want to go */
  noWay = false
  onNoWay: (() => void) | null = null
  /** they are where their own mark was */
  onArrive: (() => void) | null = null
  waypoint: { x: number; y: number } | null = null

  private readonly manifest: Manifest
  private worker: Worker | null = null
  private core: { handle(m: ToMap): void } | null = null
  private waiting: ToMap[] = []
  private readonly turnEl = el('div', 'mm-turn')
  private readonly turnText = el('span')
  private readonly over = el('div', 'mapfull')
  private readonly list = el('div', 'mapfull-list')
  private readonly card = el('div', 'mapfull-card')
  private readonly cardText = el('span', 'mapfull-card-text')
  private readonly goBtn: HTMLButtonElement
  private readonly needle = el('span', 'mapfull-needle')
  private readonly hints = el('div', 'mapfull-hints')
  private opt: MapOptions = { headingUp: true, tilted: true, size: 'medium', lean: 54, zoom: 1, sea: 0, units: 'mph' }
  private view: MapView = { x: 0, y: 0, yaw: Math.PI / 2, pitch: 0.9, scale: 1, ax: 0.5, ay: 0.8, w: 1, h: 1 }
  /** where the opened map is going */
  private want = { x: 0, y: 0, yaw: Math.PI / 2, pitch: 0.7, scale: OPEN_SCALE }
  private sent: MapView & { dpr: number; full: boolean; mx: number; my: number; myaw: number } | null = null
  private player: MapPlayer = { x: 0, y: 0, yaw: Math.PI / 2, speed: 0, up: 0, road: false }
  private zoomBy = 1
  private pace = 0
  private full = false
  private visible = true
  private started = false
  private marksKey = ''
  private marks: MapMark[] = []
  private goalKey = ''
  private goal: { x: number; y: number } | null = null
  private bbox: [number, number, number, number]
  private hands: 'pad' | 'keys' | 'mouse' = 'mouse'
  private hinted = ''
  private listed = ''
  private readonly small = matchMedia(PHONE)
  private readonly gone = new AbortController()
  /** the last the worker said of itself */
  private last: Extract<FromMap, { type: 'stats' }> | null = null
  /** what the page's own share of the last few frames took, ms */
  private cost = 0

  constructor(parent: HTMLElement, manifest: Manifest, title: string) {
    this.manifest = manifest
    this.bbox = manifest.bbox
    this.el.id = 'minimap'
    const ground = el('canvas', 'mm-canvas'), ink = el('canvas', 'mm-canvas')
    this.turnEl.hidden = true
    this.turnEl.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 0 0 5l6.2 5V6.7h3.1c1.5 0 2.4.9 2.4 2.4V16H15V8.8c0-3.4-2-5.4-5.4-5.4H6.2z"/></svg>'
    this.turnEl.append(this.turnText)

    // over the opened map
    const head = el('header', 'mapfull-head')
    head.append(el('h1', '', title), this.list)
    const tools = el('div', 'mapfull-tools')
    const tool = (o: Parameters<typeof button>[0]) => { const b = button({ variant: 'ghost', ...o }); b.tabIndex = -1; return b }
    const compass = tool({ title: 'North up', onClick: () => { this.want.yaw = this.want.yaw + turn(this.want.yaw, Math.PI / 2) } })
    compass.classList.add('icon-only', 'mapfull-compass')
    this.needle.append(el('i'), el('b', '', 'N'))
    compass.append(this.needle)
    tools.append(compass, tool({ icon: 'plus', title: 'Closer', onClick: () => this.zoom(1) }), tool({ icon: 'minus', title: 'Further out', onClick: () => this.zoom(-1) }), tool({ icon: 'viewfinder-circle', title: 'Back to you', onClick: () => this.reset() }))
    const close = tool({ icon: 'x-mark', title: 'Close the map', onClick: () => this.onWant?.(false) })
    close.classList.add('mapfull-close')
    this.goBtn = button({ label: 'Move there', title: 'Puts you on the nearest road to it', onClick: () => { const w = this.waypoint; if (w) { this.setWaypoint(null); this.goTo(w) } } })
    this.card.append(icon('p-pin', 18), this.cardText, this.goBtn, button({ label: 'Remove', variant: 'ghost', onClick: () => this.setWaypoint(null) }))
    const key = el('div', 'mapfull-key')
    const line = (word: string, colour: string, px: number) => { const s = el('span'), i = el('i'); i.style.cssText = `height:${px}px;background:${colour}`; s.append(i, word); return s }
    key.append(line('Highway', LINES.highway.colour, 6), line('Main road', LINES.avenue.colour, 4), line('Street', LINES.street.colour, 3), line('Railway', LINES.rail.colour, 2), line('Your way', LINES.route.colour, 5), line('Water', FILLS.water, 9))
    for (const k of KEY) { const s = el('span'); s.append(icon(k, 14), PLACE_WORDS[k]); key.append(s) }
    this.over.append(head, tools, close, el('i', 'mapfull-aim'), this.card, key, this.hints)
    this.over.hidden = true
    this.el.append(ground, ink, this.turnEl, this.over)
    parent.append(this.el)
    this.pointers()
    this.start(ground, ink)
    this.small.addEventListener('change', () => this.resize(), { signal: this.gone.signal })
    addEventListener('resize', () => this.resize(), { signal: this.gone.signal })
    this.resize()
  }

  private start(ground: HTMLCanvasElement, ink: HTMLCanvasElement) {
    const at = (path: string) => new URL(path, location.href).href
    const base = at(`${DATA_BASE}/sites/${this.manifest.slug}/web`), font = at('fonts/ibm-plex-sans.woff2')
    const off = 'transferControlToOffscreen' in ground && typeof OffscreenCanvas !== 'undefined'
    if (off) {
      const w = new Worker(new URL('./map.worker.ts', import.meta.url), { type: 'module' })
      this.worker = w
      w.onmessage = (e: MessageEvent) => this.hear(e.data as FromMap)
      w.onerror = (e) => console.warn('map worker:', e.message)
      const a = ground.transferControlToOffscreen(), b = ink.transferControlToOffscreen()
      w.postMessage({ type: 'open', ground: a, ink: b, base, font } satisfies ToMap, [a, b])
      return
    }
    void import('./mapcore').then(({ MapCore }) => {
      if (this.gone.signal.aborted) return
      this.core = new MapCore((m) => this.hear(m))
      this.core.handle({ type: 'open', ground, ink, base, font })
      for (const m of this.waiting.splice(0)) this.core.handle(m)
    })
  }
  private send(m: ToMap) {
    if (this.worker) this.worker.postMessage(m)
    else if (this.core) this.core.handle(m)
    else this.waiting.push(m)
  }
  private hear(m: FromMap) {
    if (m.type === 'nav') { const lost = m.none && !this.noWay; this.nav = m.nav; this.noWay = m.none; this.sayTurn(); this.sayCard(); if (lost) this.onNoWay?.() }
    else if (m.type === 'there') this.arrive()
    else if (m.type === 'drawn') { if (m.full === this.full) this.el.classList.remove('turning') }
    else if (m.type === 'ready') this.bbox = m.bbox
    else if (m.type === 'land') this.landed?.(m.id, m.road)
    else if (m.type === 'stats') this.last = m
    else if (m.type === 'error') console.warn('map:', m.message)
  }

  // ---- what the game says --------------------------------------------------------------------

  get open(): boolean { return this.full }
  /** is the small one on the screen? */
  get shown(): boolean { return this.visible }
  get options(): Readonly<MapOptions> { return this.opt }
  /** a program may hide the map (`api.hide('minimap')`) */
  show(on: boolean): void {
    this.visible = on
    this.resize()
    this.send({ type: 'rest', on: !on && !this.full })
  }
  setOptions(o: Partial<MapOptions>): void {
    const was = this.opt.size
    if (o.sea !== undefined && o.sea !== this.opt.sea) this.send({ type: 'sea', level: o.sea })
    this.opt = { ...this.opt, ...o }
    if (this.opt.size !== was) this.resize()
  }
  setMarks(marks: MapMark[]): void {
    let key = ''
    for (const m of marks) key += `${m.id},${Math.round(m.x)},${Math.round(m.y)},${m.kind},${m.icon ?? ''},${m.label ?? ''};`
    if (this.waypoint) key += `w${this.waypoint.x},${this.waypoint.y}`
    if (key === this.marksKey) return
    this.marksKey = key
    this.marks = marks
    this.send({ type: 'marks', marks: this.waypoint ? [...marks, { id: 'waypoint', ...this.waypoint, kind: 'waypoint', pin: true }] : marks })
    if (this.full) this.sayList()
  }
  /** what the game wants found when the player has marked nothing themselves */
  setGoal(at: { x: number; y: number } | null): void { this.goal = at }
  setWaypoint(at: { x: number; y: number } | null): void {
    // a game may hand in anything
    if (at && !isPlace(at)) return
    this.waypoint = at
    const m = this.marks
    this.marksKey = ''
    this.setMarks(m)
    this.sayCard()
    this.onWaypoint?.(at)
    this.aim()
  }
  private arrive(): void {
    if (!this.waypoint || this.full) return
    this.setWaypoint(null)
    this.onArrive?.()
  }
  private aim() {
    const to = this.waypoint ?? this.goal, go = to && (this.player.road || (this.full && this.waypoint)) ? to : null
    const key = go ? `${Math.round(go.x / 4)},${Math.round(go.y / 4)}` : ''
    if (key === this.goalKey) return
    this.goalKey = key
    this.send({ type: 'goal', at: go ? { x: go.x, y: go.y } : null })
  }

  /** every frame, open or not */
  update(p: MapPlayer, dt: number): void {
    const t0 = performance.now()
    this.player = p
    if (this.waypoint && !this.full && Math.hypot(this.waypoint.x - p.x, this.waypoint.y - p.y) < 28 && p.up < 40) this.arrive()
    this.aim()
    if (this.full) this.glide(dt)
    else if (this.visible) this.chase(p, dt)
    if (this.full || this.visible) this.push()
    this.cost = this.cost * 0.95 + (performance.now() - t0) * 0.05
  }

  private chase(p: MapPlayer, dt: number) {
    const v = this.view, o = this.opt, k = (rate: number) => (this.started ? 1 - Math.exp(-rate * dt) : 1)
    // speed is taken in slowly: a map that breathes with the throttle cannot be read
    this.pace += (p.speed - this.pace) * k(1.1)
    const scale = followScale(this.pace, p.up, this.zoomBy) * o.zoom * (this.small.matches ? 0.75 : 1)
    v.x = p.x
    v.y = p.y
    v.yaw += turn(v.yaw, o.headingUp ? p.yaw : Math.PI / 2) * k(12)
    v.pitch += ((o.tilted ? (o.lean * Math.PI) / 180 : 0) - v.pitch) * k(8)
    v.scale *= (scale / v.scale) ** k(6)
    v.ax = 0.5
    v.ay = o.headingUp ? (o.tilted ? 0.8 : 0.74) : 0.55
    this.started = true
  }

  private glide(dt: number) {
    const v = this.view, w = this.want, k = 1 - Math.exp(-13 * dt)
    v.x += (w.x - v.x) * k
    v.y += (w.y - v.y) * k
    v.yaw += (w.yaw - v.yaw) * k
    v.pitch += (w.pitch - v.pitch) * k
    v.scale *= (w.scale / v.scale) ** k
    v.ax += (0.5 - v.ax) * k
    v.ay += (0.5 - v.ay) * k
    this.needle.style.transform = `rotate(${(v.yaw - Math.PI / 2).toFixed(3)}rad)`
  }

  private push() {
    const v = this.view, s = this.sent, p = this.player, dpr = Math.min(3, devicePixelRatio || 1), px = 0.12 / v.scale
    if (s && s.full === this.full && s.dpr === dpr && s.w === v.w && s.h === v.h && Math.abs(s.x - v.x) < px && Math.abs(s.y - v.y) < px && Math.abs(s.yaw - v.yaw) < 6e-4 && Math.abs(s.pitch - v.pitch) < 6e-4 && Math.abs(s.ay - v.ay) < 1e-3 &&
      Math.abs(s.scale / v.scale - 1) < 6e-4 && Math.abs(s.mx - p.x) < px && Math.abs(s.my - p.y) < px && Math.abs(turn(s.myaw, p.yaw)) < 3e-3) return
    this.sent = { ...v, dpr, full: this.full, mx: p.x, my: p.y, myaw: p.yaw }
    this.send({ type: 'frame', view: { ...v }, dpr, full: this.full, me: { x: p.x, y: p.y, yaw: p.yaw, speed: p.speed } })
  }

  private resize() {
    const v = this.view, root = document.documentElement.style
    const [w, h] = this.small.matches ? [148, 98] : SIZES[this.opt.size], k = innerHeight >= 1300 && innerWidth >= 1800 ? 1.3 : 1
    const W = Math.round(w * k), H = Math.round(h * k)
    this.el.classList.toggle('open', this.full)
    this.el.hidden = !this.visible && !this.full
    document.body.classList.toggle('no-map', !this.visible)
    root.setProperty('--map-w', `${W}px`)
    root.setProperty('--map-h', `${H}px`)
    v.w = this.full ? innerWidth : W
    v.h = this.full ? innerHeight : H
  }

  // ---- open and shut ---------------------------------------------------------------------------

  /** main.ts opens it, having stopped the game first; `onWant` is how the map asks */
  setOpen(on: boolean): void {
    if (on === this.full) return
    this.full = on
    this.eased = false
    this.press.drop()
    this.onHold?.(0, this.pressAt)
    // the last picture was drawn for the other size: nothing until the next one is there
    this.el.classList.add('turning')
    this.over.hidden = !on
    this.resize()
    if (on) {
      this.send({ type: 'rest', on: false })
      const v = this.view
      this.want = { x: v.x, y: v.y, yaw: v.yaw + turn(v.yaw, Math.PI / 2), pitch: this.opt.tilted ? 0.62 : 0, scale: Math.max(OPEN_SCALE, v.scale * 0.6) }
      this.sayList()
      this.sayCard()
      this.hinted = ''
    } else {
      this.started = false
      this.send({ type: 'rest', on: !this.visible })
    }
    this.sayTurn()
    this.aim()
  }

  zoom(way: number): void {
    const k = ZOOM_STEP ** way
    if (this.full) this.want.scale = clampScale(this.limits(), this.want.scale * k)
    else this.zoomBy = Math.min(4, Math.max(0.12, this.zoomBy * k))
  }
  reset(): void {
    if (this.full) this.want = { ...this.want, x: this.player.x, y: this.player.y, yaw: this.want.yaw + turn(this.want.yaw, Math.PI / 2), pitch: this.opt.tilted ? 0.62 : 0, scale: OPEN_SCALE }
    else this.zoomBy = 1
  }
  private limits(): Limits { return { box: this.bbox, me: this.player, w: this.view.w, h: this.view.h } }

  /** every frame while it is open: the keys and the pad. The mouse and fingers come by event */
  private eased = false
  handle(input: GameInput, dt: number): void {
    const kb = input.keyboard, gp = input.gamepad, pad = input.padConnected, h = handsOf(input, this.eased)
    // a trigger that was down when it opened does not zoom until it has been let go
    this.eased ||= !pad || (gp.value('b7') < 0.1 && gp.value('b6') < 0.1)
    if (pad && (gp.lastPressed || Math.hypot(gp.value('a0+') - gp.value('a0-'), gp.value('a1+') - gp.value('a1-')) > 0.3)) this.hands = 'pad'
    else if (kb.anyEdge) this.hands = 'keys'
    drift(this.want, h, this.limits(), dt)
    if (input.ui.back || input.ui.pause) { this.onWant?.(false); return }
    this.pressed(input, dt)
    if (!this.full) return
    if (pad && (gp.pressed('b3') || gp.pressed('b11'))) this.reset()
    if (kb.wasPressed('Digit0') || kb.wasPressed('Numpad0') || kb.wasPressed('Home')) this.reset()
    this.el.classList.toggle('by-hand', this.hands !== 'mouse')
    this.sayHints()
  }

  /**
   * SHORT AND LONG. A short press marks the place, and on the mark takes it away; a long one goes there. Under a
   * pad or the keys the place is the middle of the picture, under a mouse or a finger what it is on.
   */
  private readonly press = new DoorButton(MAP_HOLD_S)
  private pressAt = { x: 0, y: 0 }
  private touching = false
  private pressed(input: GameInput, dt: number) {
    const p = this.press, may = !!this.onTeleport && this.teleportAllowed()
    if (!p.button) for (const c of MARK_WITH) if (input.wentDown(c)) { p.press(c); this.pressAt = { x: this.view.w / 2, y: this.view.h / 2 }; break }
    const by = p.button, { x, y } = this.pressAt
    if (!by) return
    const what = p.step(dt, by === 'touch' ? this.touching : input.isDown(by))
    this.onHold?.(may ? p.progress : 0, this.pressAt)
    if (what === 'press' || (what === 'hold' && !may)) this.markAt(x, y)
    else if (what === 'hold') {
      const at = unproject(this.view, x, y)
      if (!within(roamBox(this.limits()), at.x, at.y)) return
      // the button is still down, and in the game it is something else
      if (by !== 'touch') { input.claim('map', [by]); input.claim('map', null) }
      this.goTo(at)
    }
  }
  private landId = 0
  private landed: ((id: number, road: Landing | null) => void) | null = null
  /** the worker knows the roads of the whole map, and the game only those about the player: it is asked first */
  private goTo(at: { x: number; y: number }) {
    const id = ++this.landId
    const go = (of: number, road: Landing | null) => {
      if (of !== id || this.landed !== go) return
      this.landed = null
      clearTimeout(late)
      this.onWant?.(false)
      this.onTeleport?.(at.x, at.y, road)
    }
    const late = window.setTimeout(() => go(id, null), 2500)
    this.landed = go
    this.send({ type: 'land', at, id })
  }

  /** a mark where it is pointed at; on the mark itself, it goes */
  private markAt(sx: number, sy: number) {
    const at = unproject(this.view, sx, sy)
    if (!within(roamBox(this.limits()), at.x, at.y)) return
    if (this.waypoint && Math.hypot(at.x - this.waypoint.x, at.y - this.waypoint.y) * this.view.scale < 18) this.setWaypoint(null)
    else this.setWaypoint({ x: Math.round(at.x), y: Math.round(at.y) })
  }

  private pointers() {
    const o = { signal: this.gone.signal }, down = new Map<number, { x: number; y: number }>()
    let moved = 0, turning = false
    const over = (e: Event) => e.target instanceof HTMLCanvasElement
    this.el.addEventListener('wheel', (e) => {
      e.preventDefault()
      const k = Math.exp(-Math.sign(e.deltaY) * Math.min(0.35, Math.abs(e.deltaY) * (e.ctrlKey ? 0.012 : 0.0022)))
      if (!this.full) { this.zoomBy = Math.min(4, Math.max(0.12, this.zoomBy * k)); return }
      zoomAt(this.want, this.view, k, e.clientX, e.clientY, this.limits())
    }, { passive: false, ...o })
    this.el.addEventListener('contextmenu', (e) => e.preventDefault(), o)
    this.el.addEventListener('pointerdown', (e) => {
      if (!over(e)) return
      e.stopPropagation()
      this.hands = 'mouse'
      down.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (down.size === 1) { moved = 0; turning = e.button !== 0 || e.shiftKey }
      else { moved = 99; this.press.drop(); this.onHold?.(0, this.pressAt) }
      if (this.full && down.size === 1 && e.button === 0) { this.press.press('touch'); this.touching = true; this.pressAt = { x: e.clientX, y: e.clientY } }
      if (this.full) this.el.setPointerCapture(e.pointerId)
    }, o)
    this.el.addEventListener('pointermove', (e) => {
      if (this.full && e.pointerType === 'mouse' && (e.movementX || e.movementY)) this.hands = 'mouse'
      const was = down.get(e.pointerId)
      if (!was || !this.full) return
      const now = { x: e.clientX, y: e.clientY }, dx = now.x - was.x, dy = now.y - was.y
      moved += Math.abs(dx) + Math.abs(dy)
      if (down.size === 1 && moved < 5) return
      if (this.press.button === 'touch') { this.press.drop(); this.onHold?.(0, this.pressAt) }
      const v: MapView = { ...this.view, ...this.want, ax: 0.5, ay: 0.5 }
      if (down.size === 2) {
        // two fingers: the ground stays under both
        const other = [...down].find(([id]) => id !== e.pointerId)![1]
        const g = unproject(v, (was.x + other.x) / 2, (was.y + other.y) / 2)
        const a0 = Math.atan2(was.y - other.y, was.x - other.x), a1 = Math.atan2(now.y - other.y, now.x - other.x)
        v.scale = clampScale(this.limits(), (v.scale * Math.hypot(now.x - other.x, now.y - other.y)) / Math.max(20, Math.hypot(was.x - other.x, was.y - other.y)))
        v.yaw += turn(a0, a1)
        hold(v, g, (now.x + other.x) / 2, (now.y + other.y) / 2)
      } else if (turning) {
        v.yaw += dx * 0.006
        v.pitch = Math.max(0, Math.min(MOST_LEAN, v.pitch + dy * -0.005))
      } else hold(v, unproject(v, was.x, was.y), now.x, now.y)
      Object.assign(this.want, { x: v.x, y: v.y, yaw: v.yaw, pitch: v.pitch, scale: v.scale })
      keepIn(this.want, this.limits())
      // under the hand it does not lag behind
      Object.assign(this.view, this.want, { ax: 0.5, ay: 0.5 })
      down.set(e.pointerId, now)
    }, o)
    const up = (e: PointerEvent) => {
      if (!down.delete(e.pointerId)) return
      this.touching = false
      if (e.type === 'pointercancel') this.press.drop()
      else if (!this.full && moved < 5) this.onWant?.(true)
    }
    addEventListener('pointerup', up, o)
    addEventListener('pointercancel', up, o)
  }

  // ---- what is written over it -------------------------------------------------------------------

  private sayTurn() {
    const n = this.full ? null : this.nav, on = !!n && n.turn !== null
    if (this.turnEl.hidden === on) this.turnEl.hidden = !on
    if (!on) return
    this.turnEl.classList.toggle('right', n.turn === 'R')
    const text = farText(n.at, this.opt.units)
    if (this.turnText.textContent !== text) this.turnText.textContent = text
  }
  private sayCard() {
    const w = this.waypoint
    this.card.hidden = !w
    if (!w || !this.full) return
    const d = Math.hypot(w.x - this.player.x, w.y - this.player.y)
    this.cardText.textContent = this.nav ? `${farText(this.nav.left, this.opt.units)} by road` : `${this.noWay ? 'No way there by road · ' : ''}${farText(d, this.opt.units)} away`
    this.goBtn.hidden = !this.onTeleport || !this.teleportAllowed()
  }
  /** what there is to find: each takes the map to it */
  private sayList() {
    const all: MapMark[] = this.marks.filter((m) => m.label)
    const key = all.map((m) => `${m.id}${m.label}`).join()
    if (key === this.listed && this.list.childElementCount) return
    this.listed = key
    const row = (label: string, pic: Node, cls: string, to: () => { x: number; y: number }) => {
      const b = button({ label, variant: 'ghost', onClick: () => { const p = to(); Object.assign(this.want, { x: p.x, y: p.y, scale: Math.max(this.want.scale, 0.5) }) } })
      b.prepend(pic)
      b.classList.add('mapfull-row', cls)
      b.tabIndex = -1
      return b
    }
    this.list.replaceChildren(
      row('You', el('i', 'mapfull-you'), 'me', () => this.player),
      ...all.slice(0, 9).map((m) => row(m.label!, m.icon ? icon(m.icon, 16) : el('i', 'mapfull-dot'), m.kind, () => this.marks.find((q) => q.id === m.id) ?? m)),
    )
  }
  private sayHints() {
    const may = !!this.onTeleport && this.teleportAllowed(), now = `${this.hands}${may}`, mark = may ? 'Mark, hold: go there' : 'Mark a place'
    if (this.hinted === now) return
    this.hinted = now
    const rows: [string, string][] = this.hands === 'pad' ? [['L', 'Move'], ['R', 'Turn, lean'], ['LT RT', 'Zoom'], ['A X', mark], ['Y', 'Back to you'], ['B', 'Close']]
      : this.hands === 'keys' ? [['WASD', 'Move'], ['Q E', 'Turn'], ['R F', 'Lean'], ['+ −', 'Zoom'], ['Enter', mark], ['0', 'Back to you'], ['Esc', 'Close']]
        : [['Drag', 'Move'], ['Right drag', 'Turn, lean'], ['Wheel', 'Zoom'], ['Click', mark], ['Esc', 'Close']]
    this.hints.replaceChildren(...rows.map(([k, what]) => { const s = el('span'); s.append(el('kbd', '', k), what); return s }))
  }

  /** for a probe: the page's own milliseconds a frame, and what the worker last said */
  stats() { return { pageMs: +this.cost.toFixed(3), view: { ...this.view }, nav: this.nav, worker: this.last } }

  dispose(): void {
    this.gone.abort()
    this.worker?.terminate()
    this.worker = null
    this.core = null
    this.el.remove()
  }
}
