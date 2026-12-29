// The Escape menu: what is in it, and what each line does. menuview.ts draws it.
//
// The menu knows nothing about the car, the sky or the layers: it asks `GameMenuHost` for a getter
// and a setter per setting and offers whatever it is handed. `main.ts` implements the host over the
// viewer's real state; a test can hand it a fake and press the buttons.
//
// EVERY SECTION AND EVERY ROW ASKS THE POLICY FIRST. `policy.allows('display.theme')` is the one
// question, and the developer dialog asks it too, so a program that hides the theme picker hides
// it in both views with one call.
import { FLIGHTS_NOTE } from '../flights/system'
import { REAL_NOTE } from '../weather/system'
import type { MenuItem } from '@apex/engine/app/Menus'
import { BindingCapture, applyBinding } from '@apex/engine/app/BindingCapture'
import { keyLabel, padBindingLabel } from '@apex/engine/input/bindings'
import { BINDING_GROUPS } from './bindinggroups'
import type { UiEdges } from '@apex/engine/input/UiEdges'
import type { GameInput } from '../game/move/gameinput'
import type { GamePolicy, HudPart, UiMode } from '../game/session/gamepolicy'
import { ACTION_LABELS, SOUND_SLIDERS, type Action, type GameSettings } from '../game/session/gamesettings'
import type { UiSound } from './uisound'
import { MenuView, type MenuSection } from './menuview'
import { button, el } from './shell'
import { FIRST_YEAR, dateOf, dayName, dayOfYear } from './yearday'

/** a setting with a fixed set of values: the menu steps through them with ‹ › */
export interface Choice<T extends string = string> {
  options: { value: T; label: string }[]
  get(): T
  set(v: T): void
}
export interface Flag {
  get(): boolean
  set(v: boolean): void
}

const HUD_ROWS: readonly [HudPart | 'map', string, string?][] = [
  ['map', 'Small map'], ['road', 'Street name'], ['elevation', 'Height', 'Above sea level'], ['heading', 'Heading'], ['speed', 'Speed'], ['gear', 'Gear'],
  ['objectives', 'Goals and score'], ['waypoint', 'The way to the next place'], ['health', 'Health, magic and weapons'],
]

export interface GameMenuHost {
  settings: GameSettings
  policy: GamePolicy
  input: GameInput
  sounds: UiSound
  /** the world and the level on screen, for the head of the menu */
  where?: () => { world: string; level: string | null }
  /** the running clock: minutes since midnight where the world is */
  time?: { get(): number; set(minutes: number): void; now(): void; real(): boolean }
  /** close the menu and let the world run */
  resume(): void
  /** back to the start point, the program and the races reset */
  restart(): void
  /** the interface: game or developer */
  mode: Choice<UiMode>
  /** open the F6 tuning panel */
  tuning(): void
  /** the ways of getting about this world offers, and the free camera */
  transport: { list(): { value: string; label: string }[]; get(): string; set(id: string): void }
  /** every world there is, for going to another */
  worlds?: { list(): { id: string; name: string; about: string }[]; current(): string; open(id: string): void }
  /** the share of people who jump clear of a car, 0 to 1 */
  dodge?: { get(): number; set(v: number): void }
  race: { active(): boolean; abandon(): void }
  display: {
    /** `date`: today; `pick`: the day `date` below says; or a season by its name */
    season: Choice
    /** the day it is there, `2012-10-29` */
    date: { get(): string; set(date: string): void }
    style: Choice
    relief: Choice
    trees: Choice
    weather: Choice
    /** which moment's weather, where that is real */
    weatherWhen: Choice
    flights: Choice
    flightsMap: Flag
    upkeep: Choice
    puddles: Flag
    reflections: Choice
    renderer?: Choice
    perf: Flag
    aa: Choice
    detail: Choice
    theme: Choice
    interface: Flag
  }
  layers: { list(): { id: string; label: string; group: string }[]; get(id: string): boolean; set(id: string, on: boolean): void }
  recover: Choice<'level' | 'on' | 'off'>
  /** the settings changed: push the volumes at the audio, the bindings at the input */
  applyAudio(): void
  applyBindings(): void
  /** which pieces of the readout are on the screen */
  applyHud(): void
  /**
   * The world's stages, for a level select — where the finish screen's "Exit to menu" leads when
   * there is somewhere else to go. Absent, or one stage: no Levels row.
   */
  levels?: { list(): { id: string; name: string }[]; current(): string | null; open(id: string): void }
  /** the games that can be played on whatever world this is; `open(null)` leaves the one being played */
  games?: { list(): { id: string; title: string; about: string }[]; current(): string | null; open(id: string | null): void }
}

/** the fixed keys, which cannot be rebound */
const FIXED: [string, string][] = [
  ['P', 'To the photo, and back'],
  ['H', 'Look from above'],
  ['X', 'Copy a link to this view'],
  ['F6', 'Tuning panel'],
  ['F7', 'Performance stats'],
]

/** where the old names of the screens live now */
const SCREENS = { controls: 'controls', settings: 'graphics', audio: 'audio' } as const

export class GameMenu {
  readonly view: MenuView
  private readonly h: GameMenuHost
  /** a rebind capture owns the keyboard: Escape belongs to it, not to `escape()` */
  private capturing = false

  constructor(host: GameMenuHost, parent: HTMLElement = document.body) {
    this.h = host
    this.view = new MenuView(parent)
    this.view.onNavigate = () => host.sounds.move()
    this.view.onSelect = () => host.sounds.select()
    this.view.onLeave = () => host.resume()
    this.view.hints = () => (host.input.padConnected ? { select: 'A', back: 'B', adjust: '← →' } : { select: 'Enter', back: 'Esc', adjust: '← →' })
  }

  get open(): boolean {
    return this.view.open
  }

  /** the root: the pause screen */
  show(at?: string, inside = false): void {
    const w = this.h.where?.()
    this.view.show({ title: 'Paused', place: w?.world ?? '', detail: w?.level ?? '' }, this.sections(), at, inside)
    this.h.sounds.open()
  }

  /** straight to a section, for the developer dialog's "Rebind…" and the like */
  showAt(screen: keyof typeof SCREENS): void {
    this.show(SCREENS[screen], true)
  }

  close(): void {
    this.view.close()
  }

  refresh(): void {
    this.view.refresh()
  }

  /** the policy moved under an open menu: draw it again */
  policyChanged(): void {
    if (this.open) this.view.redraw(this.sections())
  }

  /** per frame while open */
  handle(ui: UiEdges): void {
    this.view.handle(ui)
  }

  /** Escape from the keyboard: one step back, and from the list out to the world. */
  escape(): void {
    if (!this.open || this.capturing) return
    if (!this.view.back()) this.h.resume()
  }

  // ---- the sections --------------------------------------------------------------------------

  private sections(): MenuSection[] {
    const h = this.h
    const p = h.policy
    const out: MenuSection[] = [{ id: 'resume', label: 'Resume', icon: 'g-resume', run: () => h.resume() }]
    if (h.race.active()) {
      out.push({
        id: 'abandon', label: 'Abandon the race', icon: 'g-stop', danger: true,
        note: 'The race ends here without a time. Drive back into the ring to start it again.',
        items: () => [{ kind: 'action', label: 'Abandon it', danger: true, onSelect: () => { h.race.abandon(); h.resume() } }],
      })
    }
    if (p.allows('game.restart')) {
      out.push({
        id: 'restart', label: 'Restart', icon: 'g-restart',
        note: 'Back to the start point with the car repaired. The score, the objectives and any race begin again.',
        items: () => [{ kind: 'action', label: 'Restart now', onSelect: () => h.restart() }],
      })
    }
    const stages = h.levels?.list() ?? []
    if (stages.length > 1 && p.allows('game.levels')) {
      out.push({ id: 'levels', label: 'Levels', icon: 'g-levels', value: () => String(stages.length), items: () => this.levels() })
    }
    if (h.games?.list().length && p.allows('game.levels')) {
      out.push({ id: 'games', label: 'Games', icon: 'g-games', note: 'These play on any map.', items: () => this.games() })
    }
    if ((h.worlds?.list().length ?? 0) > 1 && p.allows('game.worlds')) {
      out.push({ id: 'worlds', label: 'Worlds', icon: 'g-layers', value: () => String(h.worlds!.list().length), note: 'Going to another loads the page again.', items: () => this.worlds() })
    }
    // a section with nothing left in it is not offered
    const settings: (MenuSection & { items: () => MenuItem[] })[] = [
      { id: 'play', label: 'Playing', icon: 'g-playing', items: () => this.playing() },
      { id: 'sky', label: 'Time and weather', icon: 'g-sky', items: () => this.sky() },
      { id: 'graphics', label: 'Graphics', icon: 'g-graphics', items: () => this.graphics() },
      { id: 'layers', label: 'Layers', icon: 'g-layers', items: () => this.layers() },
      { id: 'audio', label: 'Sound', icon: h.settings.data.audio.muted ? 'g-muted' : 'g-sound', value: () => (h.settings.data.audio.muted ? 'muted' : ''), items: () => this.audio() },
      { id: 'controls', label: 'Controls', icon: 'g-controls', items: () => this.controls() },
      { id: 'screen', label: 'Screen', icon: 'g-screen', items: () => this.screen() },
    ]
    let gap = true
    for (const s of settings) {
      if (!s.items().some((i) => i.kind !== 'info')) continue
      out.push({ ...s, gap })
      gap = false
    }
    if (p.allows('game.tuning')) out.push({ id: 'tuning', label: 'Tuning panel', icon: 'g-tuning', gap: true, value: () => 'F6', run: () => h.tuning() })
    return out
  }

  /** the level select: every stage in this world, the one being played marked */
  private levels(): MenuItem[] {
    const L = this.h.levels!
    const cur = L.current()
    return L.list().map((l) => ({ kind: 'action' as const, label: l.name, hint: l.id === cur ? 'Playing now. Choose it to start from the top.' : undefined, onSelect: () => L.open(l.id) }))
  }

  private worlds(): MenuItem[] {
    const W = this.h.worlds!, cur = W.current()
    return W.list().map((w) => ({ kind: 'action' as const, label: w.name, hint: w.id === cur ? `You are here. ${w.about}` : w.about, onSelect: () => (w.id === cur ? this.h.resume() : W.open(w.id)) }))
  }

  private games(): MenuItem[] {
    const G = this.h.games!
    const cur = G.current()
    const out: MenuItem[] = G.list().map((g) => ({ kind: 'action' as const, label: g.title, hint: g.id === cur ? `${g.about} Playing now: choose it to start again.` : g.about, onSelect: () => G.open(g.id) }))
    if (cur) out.push({ kind: 'action', label: 'Leave the game', onSelect: () => G.open(null) })
    return out
  }

  private playing(): MenuItem[] {
    const h = this.h
    const p = h.policy
    const s = () => h.settings.data
    const items: MenuItem[] = []
    if (p.transport && p.allows('game.transport')) {
      items.push(choice('Getting about', { options: h.transport.list(), get: () => h.transport.get(), set: (v) => h.transport.set(v) }, 'Tab goes to the next one while you play'))
    }
    if (h.dodge && p.allows('game.dodge')) items.push({ kind: 'slider', label: 'People jump clear of cars', min: 0, max: 100, step: 5, get: () => Math.round(h.dodge!.get() * 100), set: (v) => h.dodge!.set(v / 100), format: (v: number) => (v <= 0 ? 'never' : v >= 100 ? 'always' : `${v}%`), hint: 'Anybody fighting you never does' })
    if (p.allows('controls.recover')) items.push(choice('Recover also repairs', h.recover, 'Whether R takes the dents out as well as putting the car back on its wheels'))
    if (p.allows('game.physics')) {
      const opts = ['world', 'on', 'off'] as const
      items.push({
        kind: 'choice', label: 'Solid world', options: ['As the world says', 'On', 'Off'],
        hint: 'Solid buildings, and traffic you can hit. Changes when the world next loads',
        get: () => Math.max(0, opts.indexOf(s().physics ?? 'world')),
        set: (i) => h.settings.update((x) => (x.physics = opts[i] ?? 'world')),
      })
    }
    if (p.allows('controls.map')) {
      items.push(
        flag('Map turns with you', { get: () => !s().mapNorth, set: (v) => { h.settings.update((d) => (d.mapNorth = !v)); h.applyBindings() } }, 'Ahead is up. Off keeps north at the top'),
        flag('Map leans back', { get: () => !s().mapFlat, set: (v) => { h.settings.update((d) => (d.mapFlat = !v)); h.applyBindings() } }, 'You see further ahead. Off looks straight down'),
        ...(p.teleport ? [flag('Teleport from the map', { get: () => s().mapTeleport, set: (v) => { h.settings.update((d) => (d.mapTeleport = v)); h.applyBindings() } }, 'Hold the button on a place on the whole map to go there')] : []),
        choice('Map size', { options: [{ value: 'small', label: 'small' }, { value: 'medium', label: 'medium' }, { value: 'large', label: 'large' }], get: () => s().mapSize, set: (v) => { h.settings.update((d) => (d.mapSize = v as 'small' | 'medium' | 'large')); h.applyBindings() } }),
      )
    }
    if (p.developer && p.allows('game.developer')) {
      items.push(flag('Developer view', { get: () => h.mode.get() === 'dev', set: (v) => h.mode.set(v ? 'dev' : 'game') }, 'A bar with the world picker, search and position'))
    }
    return items
  }

  private sky(): MenuItem[] {
    const d = this.h.display
    const p = this.h.policy
    const t = this.h.time
    const items: MenuItem[] = []
    if (t && p.allows('display.time')) {
      items.push({ kind: 'slider', label: 'Time of day', min: 0, max: 1439, step: 15, get: () => t.get(), set: (v) => t.set(v), format: clock })
      items.push(flag('Follow the real clock', { get: () => t.real(), set: (v) => (v ? t.now() : t.set(t.get())) }, 'The date and time it is at this place now'))
    }
    // a choice with something more to ask shows it under itself
    const opens = (c: Choice): Choice => ({ get options() { return c.options }, get: () => c.get(), set: (v) => { c.set(v); this.policyChanged() } })
    if (p.allows('display.season')) {
      items.push(choice('Season', opens(d.season)))
      if (d.season.get() === 'pick') {
        const year = () => Number(d.date.get().slice(0, 4))
        items.push(
          { kind: 'slider', label: 'Date', min: 0, max: 364, step: 1, get: () => dayOfYear(d.date.get()), set: (v) => d.date.set(dateOf(year(), v)), format: dayName },
          { kind: 'slider', label: 'Year', min: FIRST_YEAR, max: new Date().getFullYear(), step: 1, get: year, set: (v) => d.date.set(dateOf(v, dayOfYear(d.date.get()))), format: String },
        )
      }
    }
    if (p.allows('display.weather')) {
      items.push(choice('Weather', opens(d.weather), REAL_NOTE))
      const real = d.weather.get() === 'real', live = d.flights.get() === 'live'
      if (real) items.push(choice(live ? 'Weather and flights from' : 'Weather from', d.weatherWhen))
      items.push(flag('Puddles all the time', d.puddles, 'Standing water in the streets in any weather, not only after rain'))
      items.push(choice('Flights', opens(d.flights), FLIGHTS_NOTE))
      if (live && !real) items.push(choice('Flights from', d.weatherWhen))
      if (d.flights.get() !== 'off') items.push(flag('Aircraft on the map', d.flightsMap))
    }
    return items
  }

  private graphics(): MenuItem[] {
    const d = this.h.display
    const p = this.h.policy
    const items: MenuItem[] = []
    const sec = (label: string) => items.push({ kind: 'info', label })
    if (['display.detail', 'display.aa'].some((id) => p.allows(id))) sec('Quality')
    if (p.allows('display.detail')) {
      items.push(choice('Detail', d.detail, 'How much is drawn, and how far away. Resets the detail knobs in the tuning panel'))
      items.push(choice('Reflections', d.reflections, 'Full shows cars and buildings in windows and paint. Simple shows only the sky, for a slower machine'))
    }
    if (p.allows('display.aa')) items.push(choice('Smooth edges', d.aa, 'MSAA reloads the page'))
    if (p.allows('display.detail') && d.renderer) items.push(choice('Renderer', d.renderer, 'WebGPU is new and lighter on the processor. It goes back to WebGL by itself if it fails. Reloads the page'))
    if (['display.style', 'display.relief', 'display.trees', 'display.upkeep'].some((id) => p.allows(id))) sec('Look')
    if (p.allows('display.upkeep')) items.push(choice('Upkeep', d.upkeep, 'How well the place is kept: lawns, weeds, walls, roofs, signs and cars'))
    if (p.allows('display.trees')) items.push(choice('Trees', d.trees))
    if (p.allows('display.style')) items.push(choice('Style', d.style))
    if (p.allows('display.relief')) items.push(choice('Hills', d.relief, 'How steep the ground is drawn. The world loads again'))
    return items
  }

  private layers(): MenuItem[] {
    const L = this.h.layers
    const p = this.h.policy
    const items: MenuItem[] = []
    let group = ''
    for (const l of L.list()) {
      if (!p.allows(`layers.${l.id}`)) continue
      if (l.group !== group) { group = l.group; items.push({ kind: 'info', label: group }) }
      items.push({ kind: 'toggle', label: l.label, get: () => L.get(l.id), set: (v) => L.set(l.id, v) })
    }
    return items
  }

  private audio(): MenuItem[] {
    const h = this.h
    const p = h.policy
    const s = () => h.settings.data.audio
    const set = (fn: (a: typeof h.settings.data.audio) => void) => { h.settings.update((d) => fn(d.audio)); h.applyAudio() }
    const items: MenuItem[] = []
    if (p.allows('audio.mute')) items.push({ kind: 'toggle', label: 'Mute', get: () => s().muted, set: (v) => set((a) => (a.muted = v)) })
    if (p.allows('audio.master')) items.push(volume('Master', () => s().master, (v) => set((a) => (a.master = v))))
    if (p.allows('audio.engine')) items.push(volume('Engine', () => s().engine, (v) => set((a) => (a.engine = v))))
    if (p.allows('audio.sfx')) items.push(volume('All effects', () => s().sfx, (v) => set((a) => (a.sfx = v))))
    for (const [id, label] of SOUND_SLIDERS) if (p.allows(`audio.${id}`)) items.push(volume(label, () => s()[id], (v) => set((a) => (a[id] = v))))
    return items
  }

  private controls(): MenuItem[] {
    const h = this.h
    const p = h.policy
    const s = () => h.settings.data
    const items: MenuItem[] = []
    if (p.allows('controls.gamepad')) {
      items.push(flag('Gamepad', { get: () => s().gamepad, set: (v) => { h.settings.update((d) => (d.gamepad = v)); h.applyBindings() } },
        h.input.gamepad.connected ? `Connected: ${h.input.gamepad.glyphs}` : 'None connected. Press a button on it'))
    }
    if (p.allows('controls.haptics')) items.push(volume('Rumble', () => s().haptics, (v) => { h.settings.update((d) => (d.haptics = v)); h.applyBindings() }))
    if (p.allows('controls.bindings')) {
      for (const g of BINDING_GROUPS) {
        items.push({ kind: 'info', label: g.title, ...(g.note ? { hint: g.note } : {}) })
        for (const a of g.actions) {
        items.push({
          kind: 'remap',
          label: ACTION_LABELS[a],
          get: () => `${(s().keys[a] ?? []).map(keyLabel).join(' / ') || '—'} · ${(s().pad[a] ?? []).map(padBindingLabel).join(' / ') || '—'}`,
          onRemap: () => this.remap(a),
          onClear: () => { h.settings.update((d) => { d.keys[a] = []; d.pad[a] = [] }); h.applyBindings() },
        })
        }
      }
      items.push({ kind: 'info', label: 'Always the same' })
      for (const [k, what] of FIXED) items.push({ kind: 'info', label: what, value: () => k })
    }
    if (p.allows('controls.reset')) items.push({ kind: 'action', label: 'Put every key back', hint: 'The keys and buttons it came with', onSelect: () => { h.settings.resetBindings(); h.applyBindings(); this.view.refresh() } })
    return items
  }

  private screen(): MenuItem[] {
    const h = this.h
    const d = h.display
    const p = h.policy
    const items: MenuItem[] = [flag('Full screen', {
      get: () => !!document.fullscreenElement,
      set: (v) => { if (v) void document.documentElement.requestFullscreen?.(); else if (document.fullscreenElement) void document.exitFullscreen() },
    })]
    if (p.allows('display.units')) {
      items.push({
        kind: 'choice', label: 'Units', options: ['mph', 'km/h'],
        get: () => (h.settings.data.units === 'kmh' ? 1 : 0),
        set: (i) => h.settings.update((x) => (x.units = i === 1 ? 'kmh' : 'mph')),
      })
    }
    if (p.allows('display.interface')) items.push(flag('Hide the interface', d.interface, 'M. Nothing on screen but the world'))
    if (p.allows('display.perf')) items.push(flag('Performance stats', d.perf, 'F7. Frame rate, slow frames, draw calls and memory'))
    if (p.allows('display.hud')) {
      items.push({ kind: 'info', label: 'While you play' })
      // (one a program has taken away is not the player's to put back)
      for (const [id, label, hint] of HUD_ROWS) if (id === 'map' || p.hud[id]) items.push(flag(label, { get: () => h.settings.data.hud[id] !== false, set: (v) => { h.settings.update((x) => (x.hud[id] = v)); h.applyHud() } }, hint))
    }
    if (p.allows('display.theme')) items.push(choice('Panels', d.theme, 'The colours of the settings and tuning panels'))
    return items
  }

  /** wait for a key or a button and give it to `action` */
  private remap(action: Action): void {
    const h = this.h
    // Escape belongs to the pause menu and nothing else: bound to the throttle it would trap you.
    const escapable = action === 'pause'
    this.capturing = true
    const card = el('div', 'menu-capture')
    const bar = el('i')
    const meter = el('div', 'progress')
    meter.append(bar)
    bar.style.transform = 'scaleX(0)'
    card.append(
      el('h2', '', ACTION_LABELS[action]),
      el('p', 'menu-capture-ask', 'Press a key or a button'),
      meter,
      el('p', 'menu-note', `Tap a key to use it instead. Hold it to add it to the ones already there. ${escapable ? 'Escape cancels; hold it to use Escape.' : 'Escape cancels.'}`),
    )
    const finish = () => {
      capture.finish()
      this.capturing = false
      h.input.swallowFrames = 2
      h.applyBindings()
      this.view.uncover()
      this.view.refresh()
    }
    card.append(button({ label: 'Cancel', onClick: () => finish() }))
    const capture = new BindingCapture(h.input.keyboard, h.input.gamepad, {
      allowEscape: escapable,
      onKey: (code, mode) => {
        h.settings.update((d) => (d.keys[action] = applyBinding(d.keys[action], code, mode)))
        finish()
      },
      onPad: (binding) => {
        h.settings.update((d) => (d.pad[action] = [binding]))
        finish()
      },
      onCancel: finish,
      onProgress: (f) => { bar.style.transform = `scaleX(${Math.min(1, f)})` },
    })
    this.view.overlay(card, () => { if (!escapable || capture.finished) finish() })
  }
}

const NAMES = new Map<string, string>()
/** the maps that have a name of their own, from sites/index.json */
export function namePlaces(sites: readonly { slug: string; name?: string }[]): void {
  for (const s of sites) if (typeof s.name === 'string' && s.name.trim()) NAMES.set(s.slug, s.name.trim())
}
/** a map's own name, or its slug as words: crofton-world is Crofton world */
export function placeName(slug: string): string {
  const own = NAMES.get(slug)
  if (own) return own
  // DC, and the state at the end of a name: Annapolis MD
  return cap(slug.replace(/[-_]+/g, ' ').trim().replace(/^dc\b|(?<= )[a-z]{2}$/g, (w) => w.toUpperCase()))
}

/** minutes since midnight as a time of day */
export function clock(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
function choice(label: string, c: Choice, hint?: string): MenuItem {
  return {
    kind: 'choice',
    label,
    hint,
    options: c.options.map((o) => cap(o.label)),
    get: () => Math.max(0, c.options.findIndex((o) => o.value === c.get())),
    set: (i) => c.set(c.options[i].value),
  }
}
function flag(label: string, f: Flag, hint?: string): MenuItem {
  return { kind: 'toggle', label, hint, get: () => f.get(), set: (v) => f.set(v) }
}
function volume(label: string, get: () => number, set: (v: number) => void): MenuItem {
  return { kind: 'slider', label, min: 0, max: 1, step: 0.1, get, set, format: (v) => `${Math.round(v * 100)}%` }
}
