// The tuning surface, in the game's own design language.
//
// WHY NOT @apex/engine's TunePanel. That component is shared with conduit, stuntin and coast, and
// restyling it would drag three other games into this change. What it *does* that matters is kept
// here exactly: the same localStorage keys (`piedmont-<tab>.tune.v1`), so knobs saved from the
// old panel are still there after this change; Copy JSON with the stance as context, which is how
// a number gets from Rich's drive back into tuning.ts's defaults; and Reset.
//
// The engine component stays where it is, untouched, for the games that use it.
import { TUNE_TABS } from '../tuning'
import type { TuneKey } from '@apex/engine/app/TunePanel'
import { Dialog, Tabs, button, confirm, el, toast, type Tab } from './shell'
import { bodyOf, emptyState, group, segmented, sentence, slider } from './controls'
import { icon } from './icons'
import { knobMatches, knobName } from './knobname'
import { buildPresetPanel, type PresetPanelOpts } from './presetpanel'

const TAB_LABELS: Record<string, string> = { lod: 'Detail' }
const tabLabel = (name: string) => TAB_LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1)
/** results drawn at once; past this the words typed are not narrow enough to help anybody */
const MOST = 80

const storeKey = (tab: string) => `piedmont-${tab}.tune.v1`

export interface TuneUIOpts {
  /** camera / site / season, recorded beside a copied number so the report is a repro */
  context: () => Record<string, unknown>
  /** re-pick trees, re-seed grass — whatever a changed knob invalidates */
  onChange: (name: string, value: number) => void
  /** write the diff-from-default into the site's tuning.json */
  onSaveSite: () => void
  /** empty that file and put the knobs it set back */
  onClearSite: () => void
  /**
   * Controls a section wants that are not knobs, keyed by section title.
   *
   * The time of day needs a date and a clock, which are not sliders. Rather than teach the shared
   * `TuneSection` type about DOM — it is a data description of knobs and should stay one — a
   * section may name an extra, and the app supplies it. The panel puts it above that section's
   * knobs.
   */
  extras?: Record<string, () => HTMLElement>
  /**
   * The presets manager, as one more tab.
   *
   * A preset IS this panel's state, filtered to the world-scope knobs (src/presets.ts), so it
   * belongs here rather than in a surface of its own that shows the same numbers and leaves a
   * person guessing which is in force.
   */
  presets?: PresetPanelOpts
}

export class TuneUI {
  dialog: Dialog
  private tabs: Tabs
  /** every key by name, so a reset or a paste can find one without walking the tabs */
  private keys = new Map<string, TuneKey>()
  /** move a control to an exact value without re-entering its own input handler; see `setExact` */
  private sync = new Map<string, (v: number) => void>()
  /** the same for the copies of a knob in the search results */
  private found = new Map<string, (v: number) => void>()
  private tabOf = new Map<string, string>()
  private query = ''
  private onlyChanged = false
  private search = el('input', 'search-input')
  private results = el('div', 'tune-results')
  private changedBtn: HTMLElement | null = null
  /** each rendered section, so the changed dot can be kept in step with its knobs */
  private groups: { el: HTMLElement; keys: TuneKey[] }[] = []
  /** every knob this browser has moved or explicitly reset — a site file does not override these */
  private touched = new Set<string>()

  private o: TuneUIOpts

  constructor(o: TuneUIOpts) {
    this.o = o
    for (const t of TUNE_TABS) for (const s of t.sections) for (const k of s.keys) { this.keys.set(k.name, k); this.tabOf.set(k.name, t.name) }
    this.restore()

    const tabs: Tab[] = TUNE_TABS.map((tab) => ({
      id: tab.name,
      label: tabLabel(tab.name),
      build: (host) => {
        for (const sec of tab.sections) {
          // A section that does not apply right now is not built at all — the car tab is the
          // hand-written car OR the physics actor, never both.
          if (sec.when && !sec.when()) continue
          // One section is one group. Sections with a handful of keys start open; the long ones
          // (car has thirty) start collapsed, so a tab opens as a readable list of headings.
          // Each group carries its own reset, and marks itself when anything inside it has moved
          // — on a panel this size, "where have I actually changed something" is the question.
          const reset = button({
            icon: 'arrow-uturn-left',
            variant: 'ghost',
            small: true,
            title: `Put ${sec.title} back`,
            onClick: () => this.resetSection(sec),
          })
          // A section says whether it starts shut; where it does not, length decides. The length
          // rule alone put `weather` and `intersections` away purely because they are long, which
          // is not a reason (Rich, 2026-09-27) — it is the sections nobody touches that should be
          // shut, and only the section itself knows which those are.
          const g = group(sec.title.charAt(0).toUpperCase() + sec.title.slice(1), { collapsed: sec.collapsed ?? sec.keys.length > 12, actions: [reset] })
          const body = bodyOf(g)
          const extra = this.o.extras?.[sec.title]
          if (extra) body.append(extra())
          for (const k of sec.keys) body.append(this.field(tab.name, k))
          this.groups.push({ el: g, keys: sec.keys })
          host.append(g)
        }
        // a tab builds the first time it is opened; knobs restored from this browser are already
        // off their defaults, so the dots have to be right before anything is touched
        this.markGroups()
      },
    }))
    if (this.o.presets) {
      const opts = this.o.presets
      tabs.push({
        id: 'presets',
        label: 'Presets',
        build: (host) => {
          host.textContent = ''
          buildPresetPanel(host, { ...opts, refresh: () => this.tabs.invalidate('presets') })
        },
      })
    }
    this.tabs = new Tabs(tabs)

    // movable: tuning is a loop of change-something / look-at-it, so this one docks to a side and
    // drops the scrim rather than dimming the world you are trying to judge
    this.dialog = new Dialog({ title: 'Tuning', icon: 'adjustments-horizontal', size: 'lg', movable: true })
    this.dialog.body.append(this.bar(), this.tabs.root, this.results)
    this.results.hidden = true
    this.dialog.body.classList.add('tune-body')
    const resetTab = button({ label: 'Reset this tab', icon: 'arrow-uturn-left', variant: 'ghost', onClick: () => void this.resetTab() })
    const resetAll = button({ label: 'Reset all', variant: 'ghost', title: 'Every knob back to the value it came with', onClick: () => void this.resetAll() })
    resetAll.classList.add('push')
    this.dialog.footer(
      resetTab,
      resetAll,
      button({ label: 'Copy', icon: 'document-duplicate', title: 'Copy the changed knobs and where you are standing, as JSON', onClick: () => this.copy() }),
      button({ label: 'Clear this world', icon: 'trash', title: 'Empty this world’s saved tuning and put its knobs back', onClick: () => void this.clearSite() }),
      button({ label: 'Save to this world', icon: 'document-arrow-down', variant: 'primary', title: 'Everybody who opens this world gets these values', onClick: () => this.o.onSaveSite() }),
    )
    this.markGroups()
  }

  /** the search box and the changed-only switch, over the tabs */
  private bar(): HTMLElement {
    const bar = el('div', 'tune-bar')
    this.search.type = 'search'
    this.search.placeholder = `Search ${this.keys.size} knobs`
    this.search.setAttribute('aria-label', 'Search the knobs')
    this.search.oninput = () => { this.query = this.search.value.trim(); this.drawResults() }
    this.search.onkeydown = (e) => e.stopPropagation()
    const box = el('label', 'search-box')
    box.append(icon('magnifying-glass', 16), this.search)
    this.changedBtn = segmented<'all' | 'changed'>({
      label: 'Which knobs',
      value: 'all',
      options: [{ value: 'all', label: 'All' }, { value: 'changed', label: 'Changed' }],
      onChange: (v) => { this.onlyChanged = v === 'changed'; this.drawResults() },
    })
    bar.append(box, this.changedBtn)
    return bar
  }

  /** What was searched for, or what has been changed, under the tab and section it belongs to. */
  private drawResults(): void {
    const on = !!this.query || this.onlyChanged
    this.tabs.root.hidden = on
    this.results.hidden = !on
    this.found.clear()
    this.results.replaceChildren()
    if (!on) return
    let n = 0
    let more = 0
    for (const tab of TUNE_TABS) for (const sec of tab.sections) {
      if (sec.when && !sec.when()) continue
      const hits = sec.keys.filter((k) => (!this.onlyChanged || k.get() !== k.default) && knobMatches(this.query, k.name, k.hint, tabLabel(tab.name), sec.title))
      if (!hits.length) continue
      if (n >= MOST) { more += hits.length; continue }
      const box = el('section', 'tune-hit')
      const head = el('button', 'tune-hit-head', `${tabLabel(tab.name)} › ${sec.title}`)
      head.type = 'button'
      head.title = 'Open this tab'
      head.onclick = () => { this.clearSearch(); this.tabs.show(tab.name) }
      box.append(head, ...hits.map((k) => this.field(tab.name, k, this.found)))
      this.results.append(box)
      n += hits.length
    }
    if (more) this.results.append(el('p', 'empty', `${more} more. Type another word to narrow it down.`))
    if (!n) {
      this.results.append(this.onlyChanged && !this.query
        ? emptyState({ icon: 'check-circle', title: 'Nothing is changed', text: 'Every knob is at the value it came with.' })
        : emptyState({ icon: 'magnifying-glass', title: 'No knob matches', text: `Nothing ${this.onlyChanged ? 'you have changed ' : ''}has “${this.query}” in its name or its description.` }))
    }
  }

  private clearSearch(): void {
    this.query = this.search.value = ''
    if (this.onlyChanged) this.changedBtn?.querySelector<HTMLButtonElement>('[data-value="all"]')?.click()
    this.drawResults()
  }

  private field(tabName: string, k: TuneKey, into = this.sync): HTMLElement {
    const node = slider({
      label: knobName(k.name),
      value: k.get(),
      min: k.min,
      max: k.max,
      step: k.step,
      neutral: k.default,
      resettable: true,
      onSync: (set) => into.set(k.name, set),
      onInput: (v) => {
        k.set(v)
        const other = into === this.sync ? this.found : this.sync
        other.get(k.name)?.(v)
        this.moved(tabName, k)
      },
    })
    const name = node.querySelector<HTMLElement>('.field-label')!
    name.title = [k.hint, `${k.name}, ${k.min} to ${k.max}. Double-click for ${k.default}.`].filter(Boolean).join('\n')
    // what it does, in one line; the whole of it is in the tooltip
    if (k.hint) node.append(el('p', 'field-note knob-hint', sentence(k.hint)))
    return node
  }

  /** a knob was moved here: remember it and tell the world */
  private moved(tabName: string, k: TuneKey): void {
    this.touched.add(k.name)
    this.persist(tabName)
    this.o.onChange(k.name, k.get())
    this.markGroups()
  }

  /** the knob's controls, wherever they are drawn, show what it is */
  private show(k: TuneKey): boolean {
    const v = k.get()
    this.sync.get(k.name)?.(v)
    this.found.get(k.name)?.(v)
    return this.sync.has(k.name) || this.found.has(k.name)
  }

  /** Put these back to the values they came with. Returns how many moved. */
  private putBack(keys: Iterable<TuneKey>): number {
    const tabs = new Set<string>()
    const moved: TuneKey[] = []
    for (const k of keys) {
      if (k.get() === k.default) continue
      k.set(k.default)
      this.touched.add(k.name)
      this.show(k)
      tabs.add(this.tabOf.get(k.name) ?? '')
      moved.push(k)
    }
    for (const t of tabs) this.persist(t)
    for (const k of moved) this.o.onChange(k.name, k.default)
    this.markGroups()
    if (this.onlyChanged) this.drawResults()
    return moved.length
  }

  private resetSection(sec: { title: string; keys: TuneKey[] }) {
    const n = this.putBack(sec.keys)
    toast(n ? `${sec.title}: ${n} put back` : `Nothing in ${sec.title} was changed`, n ? 'ok' : 'info', 2000)
  }

  /** A dot on every section holding a knob that has been moved. */
  private markGroups() {
    for (const g of this.groups) g.el.classList.toggle('changed', g.keys.some((k) => k.get() !== k.default))
    const per = new Map<string, number>()
    let all = 0
    for (const [name, k] of this.keys) if (k.get() !== k.default) { all++; const t = this.tabOf.get(name)!; per.set(t, (per.get(t) ?? 0) + 1) }
    for (const t of TUNE_TABS) this.tabs?.count(t.name, per.get(t.name) ?? 0)
    const label = this.changedBtn?.querySelector('[data-value="changed"] span')
    if (label) label.textContent = all ? `Changed (${all})` : 'Changed'
  }

  /**
   * Apply everything saved for every tab. Called once, before anything caches a tunable.
   *
   * A knob is stored under the tab that held it. Sections move (lighting left environment for
   * visuals), so the value is applied by name from every saved tab, and a later tab wins when
   * both still have it.
   */
  private restore() {
    const savedAll: Record<string, number> = {}
    for (const tab of TUNE_TABS) {
      try {
        const raw = localStorage.getItem(storeKey(tab.name))
        if (!raw) continue
        const doc = JSON.parse(raw) as Record<string, number> | { v: 2; values: Record<string, number>; touched?: string[] }
        // v2 keeps the touched names beside the values; a v1 file is a bare map, and every key in
        // it was something somebody moved, so they are all touched
        const saved = (doc as { v?: number }).v === 2 ? (doc as { values: Record<string, number> }).values : (doc as Record<string, number>)
        for (const n of (doc as { touched?: string[] }).touched ?? Object.keys(saved)) this.touched.add(n)
        for (const [n, v] of Object.entries(saved)) if (typeof v === 'number') savedAll[n] = v
      } catch {
        /* a corrupt or blocked localStorage is not worth failing a page load over */
      }
    }
    for (const tab of TUNE_TABS) for (const s of tab.sections) for (const k of s.keys) if (typeof savedAll[k.name] === 'number') k.set(savedAll[k.name])
  }

  /**
   * WHAT YOU TOUCHED IS AN OPINION, EVEN WHEN IT IS THE DEFAULT.
   *
   * Only knobs that differ from the default were stored, which is right for the values — but it
   * meant a RESET erased the browser's opinion entirely, and the site's own tuning.json (applied
   * after the panel restores, by design) put its value straight back on the next load. Rich reset
   * the weather, reloaded, and it was raining again. So the touched names are stored beside the
   * values, and `applySiteTuning` leaves those knobs alone.
   */
  private readonly forPage = new Map<string, number>()
  private persist(tabName: string) {
    const tab = TUNE_TABS.find((t) => t.name === tabName)
    if (!tab) return
    const out: Record<string, number> = {}
    for (const s of tab.sections) for (const k of s.keys) if (k.get() !== k.default && k.get() !== this.forPage.get(k.name)) out[k.name] = k.get()
    try {
      localStorage.setItem(storeKey(tabName), JSON.stringify({ v: 2, values: out, touched: [...this.touched] }))
    } catch {
      /* private window, or storage full — the knob still moved, it just will not survive a reload */
    }
  }

  /** Every changed knob across every tab, plus where the camera was. The repro. */
  private copy() {
    const changed: Record<string, number> = {}
    for (const [name, k] of this.keys) if (k.get() !== k.default) changed[name] = Number(k.get().toFixed(4))
    const payload = { game: 'piedmont', ...this.o.context(), tune: changed }
    const text = JSON.stringify(payload, null, 2)
    navigator.clipboard
      ?.writeText(text)
      .then(() => toast(`Copied ${Object.keys(changed).length} changed knobs`, 'ok'))
      .catch(() => toast('The browser would not copy. The JSON is in the console', 'warn'))
    console.log(text)
  }

  private async resetTab() {
    const tab = TUNE_TABS.find((t) => t.name === this.tabs.current)
    if (!tab) return
    const keys = tab.sections.filter((x) => !x.when || x.when()).flatMap((x) => x.keys)
    const n = keys.filter((k) => k.get() !== k.default).length
    if (n > 3 && !(await confirm({ title: `Reset ${tabLabel(tab.name)}?`, message: `${n} knobs go back to the values they came with.`, ok: 'Reset', danger: true }))) return
    this.putBack(keys)
    toast(n ? `${tabLabel(tab.name)}: ${n} put back` : `Nothing in ${tabLabel(tab.name)} was changed`, n ? 'ok' : 'info')
  }

  private async resetAll() {
    const n = [...this.keys.values()].filter((k) => k.get() !== k.default).length
    if (!n) return toast('Nothing is changed')
    if (!(await confirm({ title: 'Reset every knob?', message: `${n} knobs in every tab go back to the values they came with. What is saved in this world stays saved.`, ok: 'Reset all', danger: true }))) return
    this.putBack(this.keys.values())
    toast(`${n} knobs put back`, 'ok')
  }

  private async clearSite() {
    if (await confirm({ title: 'Clear this world’s tuning?', message: 'The values saved in this world are removed for everybody who opens it. This cannot be undone.', ok: 'Clear', danger: true })) this.o.onClearSite()
  }

  /** How sitetuning.ts reaches the knobs without knowing about TUNE_TABS. */
  get access() {
    return {
      /** for this page only (`?knobs=` in the address): not written down with the others */
      forPage: (name: string, v: number): boolean => {
        const k = this.keys.get(name)
        if (!k || !Number.isFinite(v)) return false
        k.set(v)
        this.forPage.set(name, k.get())
        return true
      },
      get: (name: string) => this.keys.get(name)?.get(),
      set: (name: string, v: number) => {
        const k = this.keys.get(name)
        if (!k) return false
        k.set(v)
        // a knob nobody has drawn is only a number; one on screen moves as if by hand
        if (this.show(k)) this.moved(this.tabOf.get(name)!, k)
        return true
      },
      /** put back to what it came with, and nobody's opinion any more; the world is not told */
      release: (name: string): void => {
        const k = this.keys.get(name), tab = this.tabOf.get(name)
        if (!k) return
        k.set(k.default)
        this.touched.delete(name)
        this.show(k)
        if (tab) this.persist(tab)
        this.markGroups()
      },
      names: () => [...this.keys.keys()],
      /**
       * Write a knob with no side effects but the knob itself.
       *
       * `set` above marks the knob touched, persists it and re-derives the world, as a drag would.
       * It is wrong for a PRESET TWEEN, in two ways: the knob is recorded as this browser's opinion,
       * which it is not; and the world is re-derived once per knob, so a 237-knob preset costs 237
       * retunes a frame. The tween re-derives once from the frame loop instead.
       */
      setExact: (name: string, v: number) => {
        const k = this.keys.get(name)
        if (!k) return false
        k.set(v)
        this.show(k)
        return true
      },
      /** what this browser has an opinion about; a site's tuning.json leaves these alone */
      touched: () => this.touched,
    }
  }

  /**
   * A detail level's values (game/session/detail.ts). Forced — the player picked a level — every
   * knob is written and the browser's override of it is forgotten, so the level is what you get
   * until you move the knob again; unforced — a page load — knobs this browser overrode are left
   * as they are. The tabs that held a changed knob are persisted. Returns how many knobs moved.
   */
  applyPreset(values: Record<string, number>, force: boolean, notify = force): number {
    let n = 0
    const tabs = new Set<string>()
    for (const [name, v] of Object.entries(values)) {
      const k = this.keys.get(name)
      if (!k) continue
      if (!force && this.touched.has(name)) continue
      if (force) this.touched.delete(name)
      if (k.get() !== v) { k.set(v); n++ }
      // `show` and not `moved`, which runs onTuneChange at once: at page load that reached `traffic` and `season` before main.ts had declared them and the tab
      // would not start (2026-10-08, twice). The world is told below, and only when asked to be.
      this.show(k)
      // only a level the player CHOSE re-derives the world: at page load (unforced) nothing is built
      // yet, and the retune it would run reaches things main.ts has not declared ("Cannot access
      // 'traffic' before initialization", the tab would not start — 2026-10-08)
      if (notify) this.o.onChange(name, v)
      for (const t of TUNE_TABS) if (t.sections.some((sec) => sec.keys.some((x) => x.name === name))) tabs.add(t.name)
    }
    for (const t of tabs) this.persist(t)
    this.markGroups()
    return n
  }

  /** The code defaults, for the diff a per-site tuning.json is. */
  get baseline(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const [name, k] of this.keys) out[name] = k.default
    return out
  }

  /**
   * Throw away the built presets tab, so it is rebuilt from the new world's library.
   *
   * The tabs are built once and cached, which is what makes a 200-slider panel open instantly and
   * what would otherwise leave the previous world's presets on screen after a site change.
   */
  invalidatePresets() {
    this.tabs.invalidate('presets')
  }

  /**
   * Throw away a built tab so it is rebuilt on the next open.
   *
   * The car tab is two panes in one and the car is re-created when drive mode is re-entered or the
   * level changes; without this the panel would keep showing the model that was current the first
   * time it was opened.
   */
  invalidateTab(id: string) {
    this.tabs.invalidate(id)
  }

  toggle() {
    // the values may have moved while it was shut: a preset, the governor, another tab
    if (!this.dialog.isOpen) { this.markGroups(); this.drawResults() }
    this.dialog.toggle()
  }
}
