// The Levels screen: a baked world, dressed, and given something to do.
//
// A list, then one form. The form follows what a person decides, in the order they decide it: what it
// is, what there is to do, what you drive, how it opens, the traffic, and where it comes in the game.
//
// WHAT THE GAME DOES NOT PLAY IS NOT OFFERED. A level can carry a `scenario` (goal, events, scoring),
// and the service checks one, but the viewer does not run it (`game/world/level.ts` says so when a
// level that has one opens). The form used to build them, and a person who filled it in got a level
// with no goal and no error. A goal comes from a program; a scenario already in a level is shown for
// what it is and can be taken out.
//
// THE CHECK IS THE SERVER'S, the same call an agent makes, so there is no second copy of the rules.
// Its answer lands in its own slot: the form is not redrawn under the cursor for it.

import { VEHICLES } from '../../game/vehicles/library'
import { isBuild, openLibraryVehicles } from '../../game/vehicles/store'
import { button, confirm, el, toast } from '../../ui/shell'
import { badge, bodyOf, callout, emptyState, focusField, group, keepScroll, segmented, select, setFieldError, textArea, textField, toggle } from '../../ui/controls'
import { icon } from '../../ui/icons'
import { api, type Level } from './api'
import { assetsvc, type AssetItem, type Build } from '../../assets/assetsvc'
import { typeOf } from '../../assets/classes'
import { weatherLabel, WEATHERS, WEATHER_ALSO } from '../../weather/system'
import { UPKEEP } from '../../world/upkeep'
import { loadCatalog } from '../../world/placements'
import { loadPoints, type Point } from '../../game/world/points'
import { TRAFFIC_LEVELS } from '../../game/world/zones'
import { GAMES, builtinPath } from '../../game/session/builtin'
import { slugFromName } from './slug'
// PROFILES only — `profiles.ts` is pure data with no imports of its own, so the world editor does
// not drag Rapier into its bundle to offer five strings, and there is no second copy to drift.
import { PROFILES } from '@apex/engine/physics/profiles'

export interface StageOpts {
  host: HTMLElement
  /** worlds that are actually baked on this volume — a level for anything else cannot open */
  bakedWorlds: () => string[]
  /** what a world is called */
  worldName: (slug: string) => string
  /** the world chosen in the editor: what a new level is for */
  world: () => string | null
  /** open the viewer on this level */
  play: (level: Level) => void
  /** open the Program screen */
  programs: () => void
  onDirty: (dirty: boolean) => void
}

const SEASONS: [string, string][] = [['spring', 'Spring'], ['summer', 'Summer'], ['autumn', 'Autumn'], ['winter', 'Winter']]
const MODES: Record<string, string> = { drive: 'Drive', fly: 'Fly', walk: 'Walk' }

type Sim = NonNullable<Level['simulations']>[number]
interface WorldThings { points: Point[]; presets: { id: string; name?: string }[]; captures: string[] }

/** A choice whose present value is not among the options is still shown, or saving would change it. */
export function withPresent(options: { value: string; label: string }[], value: string | undefined | null, why = 'not found'): { value: string; label: string }[] {
  return !value || options.some((o) => o.value === value) ? options : [...options, { value, label: `${value} (${why})` }]
}

/** What to send: the draft, and a null for every field that was there and is not now. The service merges. */
export function patchOf(before: Level | null, after: Level): Record<string, unknown> {
  const out: Record<string, unknown> = { ...after }
  for (const k of Object.keys(before ?? {})) if ((after as unknown as Record<string, unknown>)[k] === undefined) out[k] = null
  return out
}

export class StagePanel {
  private levels: Level[] = []
  private modes: string[] = ['drive', 'fly', 'walk']
  private things = new Map<string, WorldThings>()
  private builds: Build<unknown>[] = []
  private vehicles: AssetItem[] = []
  private programs: string[] = []
  private trafficSets: Build<unknown>[] = []
  private assets: { id: string; name?: string }[] = []

  private draft: Level | null = null
  /** as it was read; null for a level that has not been saved yet */
  private saved: Level | null = null
  private dirty = false
  private failed = ''
  private asked = 0
  private problems: { errors: string[]; warnings: string[] } = { errors: [], warnings: [] }
  private card = el('div', 'card world-card')
  private problemSlot = el('div', 'define-slot')
  private nameField: HTMLElement | null = null

  private o: StageOpts

  constructor(o: StageOpts) {
    this.o = o
  }

  async load() {
    this.failed = ''
    try {
      const r = await api.levels()
      this.levels = r.levels
      this.modes = r.modes ?? this.modes
    } catch (e) {
      this.failed = (e as Error).message
    }
    if (!this.draft) this.render()
    // what the pickers offer. Each is optional: a level whose car cannot be chosen can still be edited
    const [builds, items, programs, sets, assets] = await Promise.all([
      assetsvc.builds<Build<unknown>>('vehicles').catch(() => []),
      assetsvc.list().then((all) => all.filter((it) => typeOf(it) === 'vehicle')).catch(() => []),
      api.programs().then((r) => r.programs.map((p) => p.id).filter((id) => /\.ts$/.test(id))).catch(() => []),
      assetsvc.builds<Build<unknown>>('traffic').catch(() => []),
      loadCatalog().then((c) => [...c.values()].map((a) => ({ id: a.id, name: a.name }))).catch(() => []),
    ])
    await openLibraryVehicles()
    this.builds = builds
    this.vehicles = items
    this.programs = programs
    this.trafficSets = sets
    this.assets = assets
    this.render()
  }

  /** Something changed. The card says so, and the service is asked whether it still holds together. */
  private changed() {
    this.dirty = true
    this.o.onDirty(true)
    this.drawCard()
    void this.check()
  }

  private async check() {
    if (!this.draft) return
    const mine = ++this.asked
    const draft = this.draft
    if (!draft.id) { this.problems = { errors: [], warnings: [] }; this.drawProblems(); return }
    let found: { errors: string[]; warnings: string[] }
    try {
      found = await api.validateLevel(draft)
    } catch (e) {
      found = { errors: [`It could not be checked: ${(e as Error).message}`], warnings: [] }
    }
    if (mine !== this.asked || draft !== this.draft) return
    this.problems = { errors: found.errors, warnings: found.warnings }
    this.drawProblems()
    this.drawCard()
  }

  private open(l: Level | null, isNew = false) {
    this.draft = l ? structuredClone(l) : null
    this.saved = l && !isNew ? structuredClone(l) : null
    this.problems = { errors: [], warnings: [] }
    this.dirty = false
    this.o.onDirty(false)
    this.render()
    this.o.host.closest('.inspector-body')?.scrollTo?.({ top: 0 })
    if (l && !isNew) void this.check()
  }

  private blank() {
    const baked = this.o.bakedWorlds()
    const here = this.o.world()
    this.open({ id: '', name: '', world: here && baked.includes(here) ? here : (baked[0] ?? ''), mode: 'drive', defaults: { time: '17:30', weather: 'clear', season: 'summer' }, placements: [], splats: [], simulations: [], scenario: null }, true)
    if (this.nameField) focusField(this.nameField)
  }

  private async back() {
    if (this.dirty && !(await confirm({ title: 'Leave without saving?', message: `What you changed in ${this.titleOf(this.draft!)} since the last save is lost.`, ok: 'Leave', danger: true }))) return
    this.open(null)
  }

  private titleOf(l: Level) {
    return l.name || l.id || 'New level'
  }

  /* ---- the list ------------------------------------------------------------------------------- */

  render() {
    if (this.draft) keepScroll(this.o.host, () => this.renderForm())
    else this.renderList()
  }

  private renderList() {
    const host = this.o.host
    const baked = this.o.bakedWorlds()
    const add = button({ label: 'New level', icon: 'plus', variant: 'primary', disabled: !baked.length, onClick: () => this.blank() })
    if (this.failed) {
      host.replaceChildren(callout(`The levels could not be read: ${this.failed}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void this.load() })))
      return
    }
    if (!this.levels.length) {
      host.replaceChildren(emptyState({
        icon: 'flag',
        title: 'No levels yet',
        text: baked.length ? 'A level is a world with a way to play it: where you start, what you drive, the weather, the traffic, and a program that gives it a goal.' : 'A level needs a baked world. Bake one first, under World.',
        actions: baked.length ? [add] : [],
      }))
      return
    }
    const ordered = [...this.levels].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.id.localeCompare(b.id))
    const list = el('div', 'list')
    for (const l of ordered) {
      const row = el('button', 'list-row')
      row.type = 'button'
      const main = el('div', 'list-main')
      main.append(el('span', '', this.titleOf(l)), el('span', 'list-sub', [this.o.worldName(l.world), MODES[l.mode ?? 'drive'], l.program ? 'has a program' : 'free play'].join(', ')))
      row.append(icon('flag', 16), main)
      if (l.launch) row.append(badge('Opens first', 'accent'))
      if (l.home) row.append(badge('Home'))
      if (!baked.includes(l.world)) row.append(badge('World is missing', 'warn'))
      row.onclick = () => this.open(l)
      list.append(row)
    }
    const top = el('div', 'panel-actions')
    top.append(add)
    host.replaceChildren(top, list)
  }

  /* ---- the form ------------------------------------------------------------------------------- */

  private renderForm() {
    const d = this.draft!
    void this.fetchThings(d.world)
    const save = el('div', 'panel-actions panel-save')
    save.append(
      button({ label: this.saved ? 'Save' : 'Create level', icon: 'check', variant: 'primary', onClick: () => void this.save() }),
      button({ label: 'Undo changes', variant: 'ghost', onClick: () => void this.revert() }),
    )
    this.drawCard()
    this.drawProblems()
    this.o.host.replaceChildren(
      this.card,
      this.problemSlot,
      this.whatGroup(d),
      this.goalGroup(d),
      ...((d.mode ?? 'drive') === 'drive' ? [this.carGroup(d)] : []),
      this.opensGroup(d),
      this.trafficGroup(d),
      this.orderGroup(d),
      this.extrasGroup(d),
      ...(this.saved ? [this.deleteGroup()] : []),
      save,
    )
  }

  private drawCard() {
    const d = this.draft
    if (!d) return
    const bad = this.problems.errors.length
    const head = el('div', 'world-card-head')
    head.append(
      el('span', 'card-title', this.titleOf(d)),
      !this.saved ? badge('Not saved yet', 'warn') : this.dirty ? badge('Changed', 'warn') : bad ? badge('Needs work', 'danger') : badge('Ready', 'ok'),
    )
    const acts = el('div', 'panel-actions')
    acts.append(
      button({
        label: 'Play',
        icon: 'play',
        variant: this.saved && !this.dirty ? 'primary' : 'default',
        disabled: !this.saved || this.dirty || !!bad,
        title: !this.saved || this.dirty ? 'Save it first: the game opens what is saved' : 'Open it in the game, in a new tab',
        onClick: () => this.o.play(d),
      }),
      ...(this.saved ? [button({ label: 'Duplicate', icon: 'document-duplicate', variant: 'ghost', onClick: () => void this.duplicate() })] : []),
      button({ label: 'All levels', icon: 'arrow-left', variant: 'ghost', onClick: () => void this.back() }),
    )
    this.card.replaceChildren(head, el('p', 'card-note', d.world ? `In ${this.o.worldName(d.world)}` : 'No world chosen'), acts)
  }

  private drawProblems() {
    const { errors, warnings } = this.problems
    const list = (all: string[]) => {
      if (all.length === 1) return all[0]
      const ul = el('ul', 'plain-list')
      ul.append(...all.map((m) => el('li', '', m)))
      return ul
    }
    this.problemSlot.replaceChildren(
      ...(errors.length ? [callout(list(errors), 'danger')] : []),
      ...(warnings.length ? [callout(list(warnings), 'warn')] : []),
    )
  }

  private whatGroup(d: Level): HTMLElement {
    const g = group('What it is')
    const b = bodyOf(g)
    const baked = this.o.bakedWorlds()
    this.nameField = textField({
      label: 'Name',
      value: d.name ?? '',
      stack: true,
      placeholder: 'Lunch rush',
      note: this.saved ? undefined : 'Players see this in the list of levels.',
      onInput: (v) => {
        d.name = v
        if (!this.saved) d.id = slugFromName(v)
        idLine.textContent = d.id
        setFieldError(this.nameField!, null)
        this.dirty = true
        this.o.onDirty(true)
        this.drawCard()
      },
      onChange: () => this.changed(),
    })
    const idLine = el('code', '', d.id)
    const id = el('p', 'panel-hint')
    id.append('Its address is ', idLine, this.saved ? '. That stays when you rename it, so links keep working.' : '')
    b.append(this.nameField, id)
    b.append(
      select({
        label: 'World',
        value: d.world,
        options: withPresent(baked.map((w) => ({ value: w, label: this.o.worldName(w) })), d.world, 'not baked here'),
        onChange: (v) => {
          d.world = v
          // a point, a look and captures belong to one world
          delete d.start
          delete (d as { preset?: unknown }).preset
          d.splats = []
          this.changed()
          this.render()
        },
      }),
    )
    const how = el('div', 'define-tool')
    how.append(el('span', 'field-label', 'You start by'), segmented({
      label: 'You start by',
      value: d.mode ?? 'drive',
      options: this.modes.map((m) => ({ value: m, label: ({ drive: 'Driving', fly: 'Flying', walk: 'Walking' } as Record<string, string>)[m] ?? m })),
      onChange: (v) => { d.mode = v; this.changed(); this.render() },
    }))
    b.append(how)
    const points = this.things.get(d.world)?.points ?? []
    b.append(select({
      label: 'Start at',
      value: d.start ?? '',
      options: withPresent([{ value: '', label: 'The world’s home' }, ...points.map((p) => ({ value: p.id, label: p.mode ? `${p.name} (${MODES[p.mode === 'walk' ? 'walk' : p.mode]?.toLowerCase()})` : p.name }))], d.start),
      note: points.length ? 'A point that says how you travel wins over the choice above.' : 'This world has no points yet. Add them in Place, under Points.',
      onChange: (v) => { if (v) d.start = v; else delete d.start; this.changed() },
    }))
    return g
  }

  private goalGroup(d: Level): HTMLElement {
    const g = group('What there is to do', { note: 'A program sets the goal, keeps the score and decides when it is won. Without one, the level is a world to explore.' })
    const b = bodyOf(g)
    const code = el('div', 'panel-actions')
    code.append(button({ label: this.programs.length ? 'Open Program' : 'Write a program', icon: 'document-text', onClick: () => this.o.programs() }))
    b.append(
      select({
        label: 'Program',
        value: d.program ?? '',
        stack: true,
        options: withPresent([{ value: '', label: 'None: free play' }, ...GAMES.map((g) => ({ value: builtinPath(g.id), label: `${g.title}, a ready-made game` })), ...this.programs.map((p) => ({ value: p, label: p }))], d.program),
        onChange: (v) => { if (v) d.program = v; else delete d.program; this.changed() },
      }),
      code,
    )
    const sc = d.scenario
    if (sc) {
      const what = el('div')
      const rules = [
        ...(sc.goal ? [`Goal: ${sc.goal.type}${sc.goal.target ? ` ${sc.goal.target}` : ''}${sc.goal.time_s ? ` in ${sc.goal.time_s} seconds` : ''}`] : []),
        ...(sc.scoring ?? []).map((r) => `${r.points} points for ${r.event}${r.per ? ` per ${r.per}` : ''}`),
        ...(sc.events ?? []).map((e) => `When ${e.when}: ${e.do}${e.text ? ` “${String(e.text)}”` : ''}`),
      ]
      const ul = el('ul', 'plain-list')
      ul.append(...rules.map((r) => el('li', '', r)))
      what.append('This level has simple rules, and the game does not play them yet. Write them as a program to make them work.', ul)
      b.append(callout(what, 'warn', button({
        label: 'Remove the rules',
        small: true,
        onClick: async () => {
          if (!(await confirm({ title: 'Remove the rules?', message: 'They go when you save the level.', ok: 'Remove', danger: true }))) return
          d.scenario = null
          this.changed()
          this.render()
        },
      })))
    }
    return g
  }

  /**
   * WHAT YOU DRIVE. A build (a model with its handling) or a bare model from the library.
   *
   * THE HANDLING IS NOT HERE. Mass, gearing and the engine note are facts about the car; a level that
   * copied them would go stale the moment somebody tuned it. Only the profile is the level's, because
   * the same car is a different game in `sim` and in `taxi`.
   */
  private carGroup(d: Level): HTMLElement {
    const g = group('What you drive')
    const b = bodyOf(g)
    const built = new Set(this.builds.map((v) => v.id)), types = VEHICLES.list().filter((v) => v.id !== 'drive' && !built.has(v.id) && !isBuild(v.id))
    b.append(select({
      label: 'Vehicle',
      value: d.player?.vehicle ?? '',
      stack: true,
      options: withPresent([
        { value: '', label: 'The usual car' },
        ...this.builds.map((v) => ({ value: v.id, label: v.name || v.id })),
        // the vehicle types of the game, of the library and of this world (game/vehicles)
        ...types.map((v) => ({ value: v.id, label: v.def.name })),
        ...this.vehicles.filter((v) => !built.has(v.id) && !VEHICLES.has(v.id)).map((v) => ({ value: v.id, label: `${v.id} (model only)` })),
      ], d.player?.vehicle),
      onChange: (v) => {
        if (!v) delete d.player
        else d.player = { ...(d.player ?? {}), vehicle: v }
        this.changed()
        this.render()
      },
    }))
    if (d.player?.vehicle && !types.some((v) => v.id === d.player!.vehicle)) {
      const id = d.player.vehicle
      if (!built.has(id) && !this.vehicles.find((v) => v.id === id)?.vehicle) {
        b.append(callout('This model has no handling of its own, so it drives like the usual car. Make a build of it under Assets, Vehicles.', 'info'))
      }
      const now = d.player.profile ?? 'street'
      b.append(select({
        label: 'Handling',
        value: now,
        options: withPresent(Object.values(PROFILES).map((p) => ({ value: p.id, label: p.name || p.id })), now),
        note: PROFILES[now]?.note,
        onChange: (v) => {
          d.player = { ...(d.player ?? { vehicle: id }), profile: v }
          this.changed()
          this.render()
        },
      }))
    }
    const lv = d as Level & { recoverRepairs?: boolean }
    b.append(toggle({
      label: 'Recovering the car mends it',
      value: lv.recoverRepairs !== false,
      note: 'Off leaves its dents in',
      onChange: (v) => { if (v) delete lv.recoverRepairs; else lv.recoverRepairs = false; this.changed() },
    }))
    return g
  }

  private opensGroup(d: Level): HTMLElement {
    const g = group('How it opens')
    const b = bodyOf(g)
    const look = (d.defaults ??= {})
    const lv = d as Level & { preset?: string | Record<string, number> | null }
    const presets = this.things.get(d.world)?.presets ?? []
    const time = textField({ label: 'Time of day', value: look.time ?? '17:30', onChange: (v) => { look.time = v; this.changed() } })
    const input = time.querySelector('input')
    if (input) input.type = 'time'
    b.append(
      time,
      select({
        label: 'Weather',
        value: WEATHER_ALSO[look.weather ?? ''] ?? look.weather ?? 'clear',
        options: withPresent(WEATHERS.map((w) => ({ value: w, label: weatherLabel(w) })), WEATHER_ALSO[look.weather ?? ''] ?? look.weather, 'the game does not have this'),
        onChange: (v) => { look.weather = v; this.changed() },
      }),
      select({
        label: 'Season',
        value: look.season ?? 'summer',
        options: withPresent(SEASONS.map(([value, label]) => ({ value, label })), look.season, 'the game does not have this'),
        onChange: (v) => { look.season = v; this.changed() },
      }),
      select<string>({
        label: 'Upkeep',
        value: typeof look.upkeep === 'string' ? look.upkeep : look.upkeep === undefined ? '' : 'table',
        note: 'How well the place is kept while this level is played',
        options: withPresent([{ value: '', label: 'As the world has it' }, ...UPKEEP.map((v) => ({ value: v.id, label: v.label })), ...(look.upkeep !== undefined && typeof look.upkeep !== 'string' ? [{ value: 'table', label: 'Its own amounts' }] : [])], typeof look.upkeep === 'string' ? look.upkeep : undefined, 'the game does not have this'),
        onChange: (v) => { if (v === 'table') return; if (v) look.upkeep = v; else delete look.upkeep; this.changed() },
      }),
    )
    if (typeof lv.preset === 'object' && lv.preset) b.append(callout(`It also sets ${Object.keys(lv.preset).length} tuning knobs of its own, written by an agent or in Shell.`, 'info'))
    else if (presets.length || lv.preset) {
      b.append(select({
        label: 'Saved look',
        value: lv.preset ?? '',
        options: withPresent([{ value: '', label: 'None' }, ...presets.map((p) => ({ value: p.id, label: p.name || p.id }))], lv.preset),
        note: 'Applied first; the time, weather and season above win over it.',
        onChange: (v) => { if (v) lv.preset = v; else delete lv.preset; this.changed() },
      }))
    }
    return g
  }

  private trafficGroup(d: Level): HTMLElement {
    const sims = (d.simulations ??= [])
    const g = group('Traffic')
    const b = bodyOf(g)
    const t = sims.find((s) => s.kind === 'traffic')
    b.append(toggle({
      label: 'Cars on the roads',
      value: !!t,
      onChange: (on) => {
        // a seed, always: it is what makes the same traffic turn up each time
        if (on) sims.push({ kind: 'traffic', density: 'light', seed: Math.floor(Math.random() * 1000) })
        else d.simulations = sims.filter((s) => s.kind !== 'traffic')
        this.changed()
        this.render()
      },
    }))
    if (t) this.trafficFields(b, t)
    // the game runs traffic only; anything else is shown so that it can be seen and taken out
    for (const s of sims.filter((x) => x.kind !== 'traffic')) {
      b.append(callout(`This level also asks for “${s.kind}”, which the game does not run.`, 'warn', button({ label: 'Remove', small: true, onClick: () => { d.simulations = sims.filter((x) => x !== s); this.changed(); this.render() } })))
    }
    return g
  }

  private trafficFields(b: HTMLElement, t: Sim) {
    const density = t.density === 'rush' ? 'slow' : t.density
    const word = density === undefined ? '' : typeof density === 'number' ? 'own' : String(density)
    b.append(
      select({
        label: 'How much',
        value: word,
        options: withPresent([
          { value: '', label: 'Only where zones are painted' },
          ...TRAFFIC_LEVELS.map((l) => ({ value: l.id, label: l.label })),
          { value: 'own', label: 'My own amount' },
        ], word),
        note: TRAFFIC_LEVELS.find((l) => l.id === word)?.note ?? (word === '' ? 'Paint them in Place, under Zones.' : undefined),
        onChange: (v) => {
          if (!v) delete t.density
          else t.density = v === 'own' ? 0.4 : v
          this.changed()
          this.render()
        },
      }),
    )
    if (word === 'own') b.append(this.number('Amount, 0 to 1', density as number, 0.05, (n) => { t.density = Math.min(1, Math.max(0, n ?? 0.4)) }))
    b.append(
      select({
        label: 'Which cars',
        value: typeof t.set === 'string' ? t.set : '',
        options: withPresent([{ value: '', label: 'One plain saloon' }, ...this.trafficSets.map((s) => ({ value: s.id, label: s.name || s.id }))], t.set as string | undefined),
        note: this.trafficSets.length ? undefined : 'Make a set under Assets, Traffic.',
        onChange: (v) => { if (v) t.set = v; else delete t.set; this.changed() },
      }),
      this.number('At most (cars)', t.max as number | undefined, 1, (n) => { if (n === null) delete t.max; else t.max = Math.max(0, Math.round(n)) }, 'Blank leaves it to the graphics settings.'),
      this.number('Pattern number', t.seed as number | undefined, 1, (n) => { if (n === null) delete t.seed; else t.seed = Math.round(n) }, 'The same number gives the same traffic each time.'),
      toggle({ label: 'Nobody brakes', value: t.blind === true, note: 'Drivers do not see each other, or you. Expect a pile-up.', onChange: (v) => { if (v) t.blind = true; else delete t.blind; this.changed() } }),
    )
  }

  /** a number that may be left out */
  private number(label: string, value: number | undefined, step: number, set: (n: number | null) => void, note?: string): HTMLElement {
    const f = textField({
      label,
      value: value === undefined ? '' : String(value),
      type: 'number',
      step,
      note,
      onChange: (v) => {
        const n = Number(v)
        if (v.trim() !== '' && !Number.isFinite(n)) return setFieldError(f, 'Type a number')
        setFieldError(f, null)
        set(v.trim() === '' ? null : n)
        this.changed()
      },
    })
    return f
  }

  private orderGroup(d: Level): HTMLElement {
    const g = group('Where it comes in the game', { collapsed: !this.saved })
    const others = this.levels.filter((l) => l.id !== d.id).map((l) => ({ value: l.id, label: this.titleOf(l) }))
    const first = this.levels.find((l) => l.launch && l.id !== d.id)
    const home = this.levels.find((l) => l.home && l.id !== d.id)
    bodyOf(g).append(
      toggle({
        label: 'A published game opens here',
        value: !!d.launch,
        note: first ? `Now it opens on ${this.titleOf(first)}. Turn that off there.` : 'The first thing somebody sees when the address names no level.',
        onChange: (v) => { if (v) d.launch = true; else delete d.launch; this.changed() },
      }),
      toggle({
        label: 'This is the home level',
        value: !!d.home,
        note: home ? `Now it is ${this.titleOf(home)}. Turn that off there.` : 'Levels that go “back home” come here.',
        onChange: (v) => { if (v) d.home = true; else delete d.home; this.changed() },
      }),
      this.number('Place in the list', d.order, 1, (n) => { if (n === null) delete d.order; else d.order = n }, 'Lower numbers come first. Blank goes to the end.'),
      select({
        label: 'After a win',
        value: d.next ?? '',
        options: withPresent([{ value: '', label: 'Stay here' }, { value: 'home', label: 'Back home' }, ...others], d.next),
        onChange: (v) => { if (v) d.next = v; else delete d.next; this.changed() },
      }),
      select({
        label: 'After a loss',
        value: d.onFail ?? '',
        options: withPresent([{ value: '', label: 'The same as a win' }, { value: 'home', label: 'Back home' }, ...others], d.onFail),
        onChange: (v) => { if (v) d.onFail = v; else delete d.onFail; this.changed() },
      }),
    )
    return g
  }

  /** What is in this level and not in the world: rare, so closed until there is something. */
  private extrasGroup(d: Level): HTMLElement {
    const things = this.things.get(d.world)
    const placed = (d.placements ??= [])
    const lv = d as Level & { notes?: string }
    const g = group(`Only in this level${placed.length ? ` (${placed.length})` : ''}`, { collapsed: !placed.length && !d.splats?.length, note: 'Things that stand in this level and not in the world itself. To change the world, use Place.' })
    const b = bodyOf(g)
    for (const p of placed) {
      const row = el('div', 'list-row')
      const main = el('div', 'list-main')
      main.append(el('span', '', this.assets.find((a) => a.id === p.asset)?.name ?? p.asset), el('span', 'list-sub', `${Math.round(p.at[0])} m east, ${Math.round(p.at[1])} m north${p.yaw ? `, turned ${Math.round(p.yaw)}°` : ''}`))
      row.append(main, button({ icon: 'trash', variant: 'ghost', small: true, title: 'Take it out of this level', onClick: () => { d.placements = placed.filter((x) => x !== p); this.changed(); this.render() } }))
      b.append(row)
    }
    const points = things?.points ?? []
    if (this.assets.length && points.length) {
      let asset = this.assets[0].id
      let at = points[0].id
      const add = el('div', 'define-slot')
      add.append(
        select({ label: 'Add', value: asset, options: this.assets.map((a) => ({ value: a.id, label: a.name || a.id })), onChange: (v) => { asset = v } }),
        select({ label: 'At', value: at, options: points.map((p) => ({ value: p.id, label: p.name })), onChange: (v) => { at = v } }),
        button({ label: 'Add it', icon: 'plus', onClick: () => {
          const p = points.find((x) => x.id === at)!
          placed.push({ asset, at: [p.at[0], p.at[1]], yaw: p.yaw_deg })
          this.changed()
          this.render()
        } }),
      )
      b.append(add)
    } else b.append(el('p', 'panel-hint', points.length ? 'The catalog has nothing to place.' : 'To add something, first make a point in Place where it should stand.'))
    const used = new Set((d.splats ?? []).map((s) => s.id ?? s.run ?? ''))
    for (const id of new Set([...(things?.captures ?? []), ...used])) {
      if (!id) continue
      b.append(toggle({
        label: `Show the capture “${id}”`,
        value: used.has(id),
        note: things?.captures.includes(id) ? undefined : 'It is not published for this world',
        onChange: (v) => {
          d.splats = (d.splats ?? []).filter((s) => (s.id ?? s.run) !== id)
          if (v) d.splats.push({ id })
          this.changed()
        },
      }))
    }
    b.append(textArea({ label: 'Notes to yourself', value: lv.notes ?? '', rows: 2, onChange: (v) => { if (v.trim()) lv.notes = v; else delete lv.notes; this.changed() } }))
    return g
  }

  private deleteGroup(): HTMLElement {
    const g = group('Delete this level', { collapsed: true, note: 'The world and the program stay.' })
    const row = el('div', 'panel-actions')
    row.append(button({
      label: `Delete ${this.titleOf(this.saved!)}`,
      icon: 'trash',
      variant: 'danger',
      onClick: async () => {
        const l = this.saved!
        const from = this.levels.filter((x) => x.id !== l.id && (x.next === l.id || x.onFail === l.id)).map((x) => this.titleOf(x))
        if (!(await confirm({
          title: `Delete ${this.titleOf(l)}?`,
          message: `${from.length ? `${from.join(' and ')} go${from.length === 1 ? 'es' : ''} on to it, and will not find it. ` : ''}${l.launch ? 'A published game opens on it. ' : ''}It cannot be undone.`,
          ok: 'Delete level',
          danger: true,
          icon: 'trash',
        }))) return
        try {
          await api.deleteLevel(l.id)
          toast(`${this.titleOf(l)} deleted`, 'ok')
          this.levels = this.levels.filter((x) => x.id !== l.id)
          this.open(null)
        } catch (e) {
          toast(`Not deleted: ${(e as Error).message}`, 'danger', 8000)
        }
      },
    }))
    bodyOf(g).append(row)
    return g
  }

  /* ---- what the world has, and writing ---------------------------------------------------------- */

  private async fetchThings(world: string) {
    if (!world || this.things.has(world)) return
    this.things.set(world, { points: [], presets: [], captures: [] })
    const doc = async <T>(name: string): Promise<T | null> => {
      try {
        const r = await fetch(`/sites/${world}/${name}`, { cache: 'no-cache' })
        return r.ok ? ((await r.json()) as T) : null
      } catch {
        return null
      }
    }
    const [points, presets, splats] = await Promise.all([
      loadPoints(world, ''),
      doc<{ presets?: { id: string; name?: string }[] }>('presets.json'),
      doc<{ worlds?: { id: string; enabled?: boolean }[] }>('splats.json'),
    ])
    this.things.set(world, { points: points.points, presets: presets?.presets ?? [], captures: (splats?.worlds ?? []).filter((s) => s.enabled !== false).map((s) => s.id) })
    if (this.draft?.world === world) this.render()
  }

  private async duplicate() {
    if (this.dirty) return toast('Save or undo your changes first', 'warn')
    const from = this.saved!
    const name = `${this.titleOf(from)} copy`
    const copy = { ...structuredClone(from), name, id: slugFromName(name) } as Level & { created?: string; updated?: string }
    for (const k of ['launch', 'home', 'created', 'updated'] as const) delete copy[k]
    this.open(copy, true)
    this.changed()
    if (this.nameField) focusField(this.nameField)
  }

  private async revert() {
    if (this.dirty && !(await confirm({ title: 'Undo your changes?', message: this.saved ? `${this.titleOf(this.saved)} goes back to how it was last saved.` : 'This clears the form.', ok: 'Undo changes', danger: true }))) return
    if (this.saved) this.open(this.saved)
    else this.blank()
  }

  private async save() {
    const d = this.draft
    if (!d) return
    const wrong = !d.id || d.id.length < 2 ? 'Give it a name, with at least two letters or digits'
      : !this.saved && this.levels.some((l) => l.id === d.id) ? `There is already a level at “${d.id}”. Choose another name.`
        : null
    if (wrong) {
      setFieldError(this.nameField!, wrong)
      focusField(this.nameField!)
      return
    }
    if (!d.world) return toast('Choose a world first', 'warn')
    try {
      const r = this.saved ? await api.saveLevel(d.id, patchOf(this.saved, d) as Partial<Level>) : await api.createLevel(d)
      toast(`${this.titleOf(r.level)} saved`, 'ok', 2500)
      this.levels = [...this.levels.filter((l) => l.id !== r.level.id), r.level]
      this.open(r.level)
    } catch (e) {
      toast(`Not saved: ${(e as Error).message}`, 'danger', 8000)
      void this.check()
    }
  }
}
