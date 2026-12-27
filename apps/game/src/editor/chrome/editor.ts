// The editor's chrome. Same shell, same tokens, same icons as the viewer — the two apps are one
// product and used to look like two.
//
// The split that matters here is different from the viewer's, because the editor has a working
// surface the viewer does not:
//
//   TOP BAR     which site, which MODE, and the two verbs that commit work (save, preview).
//               The dirty state lives here too, because "have I lost anything" is a question you
//               ask of the whole app, not of a panel.
//   MODE RAIL   areas / place / grow / structures, as a segmented control in the bar. Four modes
//               is a segmented control, not four buttons that happen to sit together.
//   INSPECTOR   a docked panel on the right: what is selected, and its fields. This one stays
//               pinned rather than living in a dialog, because it IS the work — you edit a value,
//               look at the scene, edit another. A dialog you must reopen every time would be
//               worse than what was there before.
//   SETTINGS    layers, appearance, keys. A dialog, as in the viewer.
import { Dialog, Drawer, Tabs, button, el, type Tab } from '../../ui/shell'
import { icon, type IconName } from '../../ui/icons'
import { bodyOf, group, layerToggle, segmented, select } from '../../ui/controls'
import type { IndexEntry } from '../../world/site'

export type Mode = 'areas' | 'place' | 'structures' | 'traffic' | 'stunts' | 'points' | 'people' | 'pickups' | 'world'

const MODES: { value: Mode; label: string; what: string; icon: IconName; key: string }[] = [
  { value: 'areas', label: 'Areas', what: 'Change the trees, grass, ground or road in one part of the world', icon: 'pencil-square', key: '1' },
  // Grow is a tab inside this one (author/grow.ts): it writes placements
  { value: 'place', label: 'Objects', what: 'Stand buildings, signs and anything else from the library', icon: 'cube', key: '2' },
  { value: 'structures', label: 'Bridges', what: 'Put a bridge over the road, or correct what was measured on it', icon: 'rectangle-group', key: '3' },
  // the same outline tool as Areas and another document, painted in the colours every map uses
  { value: 'traffic', label: 'Traffic', what: 'Say how busy each road is', icon: 'map', key: '4' },
  { value: 'stunts', label: 'Stunts', what: 'Loops, jumps and banked curves', icon: 'bolt', key: '5' },
  // the races are its third tab (author/coursemode.ts)
  { value: 'points', label: 'Points', what: 'Where the world opens, where levels start and end, and races', icon: 'flag', key: '6' },
  { value: 'people', label: 'People', what: 'Who is about, whose side they are on, what they do', icon: 'user', key: '8' },
  { value: 'pickups', label: 'Pick-ups', what: 'Health, weapons, spells and tokens to be taken', icon: 'sparkles', key: '9' },
  { value: 'world', label: 'Look', what: 'Textures and road width for the whole world', icon: 'swatch', key: '7' },
]

export const EDITOR_LAYERS: { title: string; layers: { id: string; label: string; on: boolean }[] }[] = [
  {
    title: 'The ground',
    layers: [
      { id: 'imagery', label: 'Aerial photograph', on: true },
      { id: 'spine', label: 'Line of the main road', on: true },
      { id: 'horizon', label: 'Far hills', on: false },
      { id: 'trees', label: 'Trees', on: false },
    ],
  },
  {
    title: 'What is in the world',
    layers: [
      { id: 'areas', label: 'Your areas', on: true },
      { id: 'placements', label: 'Your objects', on: true },
      { id: 'authored', label: 'Your bridges', on: true },
      { id: 'structures', label: 'Bridges the map has', on: true },
    ],
  },
]

/** What the keys do, for the tool that is open and for all of them. */
const TURN: [string, string] = ['Z X', 'turn it left or right · shift for bigger steps']
const DEL: [string, string] = ['Del', 'remove it']
const OUTLINE: [string, string][] = [['N', 'draw an outline'], ['Enter', 'finish it, or click the first corner'], ['Del', 'take back the last corner'], ['Esc', 'stop drawing']]
const KEYS: Record<Mode | 'general' | 'camera', [string, string][]> = {
  general: [
    ['Ctrl Z', 'undo'],
    ['Ctrl Shift Z', 'redo'],
    ['Ctrl S', 'save everything'],
    ['V', 'preview: saves, then lets you drive'],
    ['C', 'go to what is selected'],
    ['Esc', 'put down what is in hand, or select nothing'],
    ['1 … 9', 'choose a tool'],
  ],
  camera: [
    ['drag', 'slide the ground'],
    ['wheel', 'zoom to the pointer'],
    ['right-drag', 'zoom'],
    ['middle-drag', 'turn and tilt · or shift and drag'],
    ['W A S D', 'slide · shift for faster'],
    ['Q E', 'turn'],
    ['R F', 'up and down'],
    ['+ −', 'zoom'],
    ['Home', 'north up, straight down'],
    ['T', 'the whole world'],
  ],
  areas: [...OUTLINE, DEL],
  place: [['double-click', 'put down the model in hand'], ['G', 'handles: move, turn, size'], TURN, ['[ ]', 'smaller, bigger'], DEL, ['G', 'on the Grow tab: grow']],
  world: [],
  structures: [['N', 'mark where a bridge starts and ends'], TURN, DEL],
  people: [['drag', 'the ball over their head moves them'], TURN, DEL],
  pickups: [['drag', 'the gem moves it'], DEL],
  points: [['drag', 'the ball on the post moves it'], TURN, DEL],
  stunts: [['G', 'handles: move, turn'], TURN, DEL],
  traffic: [...OUTLINE, DEL],
}

export interface EditorUIOpts {
  onSite: (slug: string) => void
  onMode: (m: Mode) => void
  onLayers: () => void
  onSave: () => void
  onPreview: () => void
  onUndo: () => void
  onRedo: () => void
  /** open the generated-asset catalog (ui/assets.ts) */
  onAssets: () => void
}

/**
 * Where this editor's chrome goes.
 *
 * ABSORBED, NOT LINKED. The site editor used to be its own page, reached by opening a new tab
 * (Rich, 2026-09-27: "why are we just linking to a place editor — I thought the world editor was
 * the place editor ... it isn't dumping you into new tabs, very amateurish"). It is now a mode of
 * the world editor, which means it can no longer own the top bar, the drawer or the inspector —
 * the host page has those, along with the world picker that used to be duplicated here as a site
 * picker.
 *
 * So: given mount points, this builds no chrome of its own and puts its mode rail, its panels and
 * its buttons where it is told. Given none, it behaves exactly as it always did, which is what
 * keeps editor.html working as a page in its own right.
 */
export interface EditorMounts {
  /** where the areas/place/structures/grow rail goes */
  rail: HTMLElement
  /** where the per-mode panels render */
  inspector: HTMLElement
  /** where Save / Preview / Settings go */
  actions: HTMLElement
}

export class EditorUI {
  bar = el('header', 'topbar')
  drawer = new Drawer('site editor', 'areas, placements, structures')
  settings: Dialog
  /** where the per-mode panels render — the old `#body`, or the host's when embedded */
  inspector: HTMLElement = el('div', 'inspector-body')
  /** the mode rail, so roadwidth.ts can mount its control beside the modes as it did before */
  modeHost = el('div', 'mode-host')

  private aside = el('aside', 'inspector')
  private siteSel = el('div', 'topbar-site')
  private dirtyEl = el('span', 'dirty')
  private saveBtn: HTMLButtonElement
  private undoBtn = button({ icon: 'arrow-uturn-left', variant: 'ghost', title: 'Nothing to undo', disabled: true, onClick: () => this.o.onUndo() })
  private redoBtn = button({ icon: 'arrow-uturn-right', variant: 'ghost', title: 'Nothing to redo', disabled: true, onClick: () => this.o.onRedo() })
  private layerState: Record<string, boolean> = {}
  private settingsTabs: Tabs
  private current = ''
  private mode: Mode = 'areas'
  private o: EditorUIOpts
  /** null when this owns the page, set when it is a panel inside another one */
  readonly mounts: EditorMounts | null

  constructor(o: EditorUIOpts, mounts: EditorMounts | null = null) {
    this.o = o
    this.mounts = mounts
    if (mounts) this.inspector = mounts.inspector
    for (const g of EDITOR_LAYERS) for (const l of g.layers) this.layerState[l.id] = l.on

    const hamburger = button({ icon: 'bars-3', variant: 'ghost', title: 'menu', onClick: () => this.drawer.toggle() })
    const rail = segmented<Mode>({
      value: this.mode,
      options: MODES.map((m) => ({ value: m.value, label: m.label, icon: m.icon, key: m.key })),
      onChange: (m) => {
        this.mode = m
        this.o.onMode(m)
        this.settingsTabs.invalidate('keys')
      },
    })
    this.modeHost.append(rail)

    for (const b of rail.querySelectorAll<HTMLElement>('.seg')) {
      const m = MODES.find((x) => x.value === b.dataset.value)!
      b.title = `${m.what} (${m.key})`
    }
    this.saveBtn = button({ label: 'Save', icon: 'document-arrow-down', variant: 'primary', key: 'Ctrl S', disabled: true, onClick: () => this.o.onSave() })
    const preview = button({ label: 'Preview', icon: 'play', title: 'Save, then drive about in it', key: 'V', onClick: () => this.o.onPreview() })
    const settings = button({ icon: 'squares-2x2', variant: 'ghost', title: 'What is shown, and the keys', onClick: () => this.settings.open() })

    if (mounts) {
      // No bar, no aside, no drawer, and no site picker: the host owns all four, and a second
      // picker for the same thing under a different name is how somebody ends up with the world
      // editor pointed at one place and the site editor at another.
      mounts.rail.append(this.modeHost)
      mounts.actions.append(this.undoBtn, this.redoBtn, settings, this.dirtyEl, preview, this.saveBtn)
    } else {
      this.bar.append(
        hamburger,
        this.siteSel,
        this.modeHost,
        el('div', 'topbar-spacer'),
        this.undoBtn,
        this.redoBtn,
        this.dirtyEl,
        this.saveBtn,
        preview,
        button({ icon: 'cube', title: 'generated assets', onClick: () => this.o.onAssets() }),
        settings,
      )
      document.body.append(this.bar)

      // the docked inspector
      const head = el('header', 'inspector-head')
      head.append(el('h2', '', 'Inspector'))
      this.aside.append(head, this.inspector)
      document.body.append(this.aside)
    }

    const tabs: Tab[] = [
      { id: 'layers', label: 'Shown', icon: 'squares-2x2', build: (h) => this.buildLayers(h) },
      { id: 'keys', label: 'Keys', icon: 'information-circle', build: (h) => this.buildKeys(h) },
    ]
    this.settingsTabs = new Tabs(tabs)
    this.settings = new Dialog({ title: 'What is shown, and the keys', icon: 'squares-2x2', size: 'md' })
    this.settings.body.append(this.settingsTabs.root)

    if (!mounts) this.buildDrawer()
  }

  private buildDrawer() {
    const nav = this.drawer.section('')
    this.drawer.item(nav, { id: 'settings', label: 'Settings', icon: 'cog-6-tooth', hint: 'layers and keys', onClick: () => this.settings.open() })
    this.drawer.item(nav, { id: 'assets', label: 'Assets', icon: 'cube', hint: 'generate props in 2D, then in 3D', onClick: () => this.o.onAssets() })
    this.drawer.item(nav, { id: 'viewer', label: 'Viewer', icon: 'globe-alt', hint: 'the read-only view', onClick: () => (location.href = '/') })

    const act = this.drawer.section('This site')
    this.drawer.item(act, { id: 'save', label: 'Save', icon: 'document-arrow-down', key: 'Ctrl S', onClick: () => this.o.onSave() })
    this.drawer.item(act, { id: 'preview', label: 'Preview', icon: 'eye', hint: 'saves everything, then rebuilds', key: 'V', onClick: () => this.o.onPreview() })

    const look = this.drawer.section('Appearance')
    this.drawer.custom(
      look,
      select({
        label: 'Theme',
        value: (localStorage.getItem('piedmont.theme') as 'dark' | 'light') ?? 'dark',
        options: [
          { value: 'dark', label: 'Dark' },
          { value: 'light', label: 'Light' },
        ],
        onChange: (v) => {
          document.documentElement.dataset.theme = v
          try {
            localStorage.setItem('piedmont.theme', v)
          } catch {
            /* ignore */
          }
        },
      }),
    )
  }

  private buildLayers(host: HTMLElement) {
    for (const g of EDITOR_LAYERS) {
      const sec = group(g.title)
      const body = bodyOf(sec)
      body.classList.add('layer-list')
      for (const l of g.layers) {
        body.append(
          layerToggle({
            label: l.label,
            value: this.layerState[l.id],
            onChange: (v) => {
              this.layerState[l.id] = v
              this.o.onLayers()
            },
          }),
        )
      }
      host.append(sec)
    }
  }

  private buildKeys(host: HTMLElement) {
    const show = (title: string, rows: [string, string][]) => {
      const g = group(title)
      const body = bodyOf(g)
      body.classList.add('keys')
      for (const [k, what] of rows) {
        const row = el('div', 'key-row')
        const ks = el('span', 'key-keys')
        for (const part of k.split(' ')) ks.append(el('kbd', '', part))
        row.append(ks, el('span', 'key-what', what))
        body.append(row)
      }
      host.append(g)
    }
    if (KEYS[this.mode].length) show(MODES.find((m) => m.value === this.mode)!.label, KEYS[this.mode])
    show('Every tool', KEYS.general)
    show('Moving about', KEYS.camera)
  }

  // ---- handles -------------------------------------------------------------------------------

  setSites(sites: IndexEntry[], current: string) {
    this.current = current
    this.renderSitePicker()
    const sec = this.drawer.section('Sites')
    for (const s of sites) {
      const ident = s.ident ? Object.values(s.ident)[0] : '?'
      this.drawer.item(sec, {
        id: s.slug,
        label: s.slug,
        icon: 'map-pin',
        hint: `${ident} · ${(s.length_m / 1000).toFixed(1)} km`,
        onClick: () => this.o.onSite(s.slug),
      })
    }
  }

  private renderSitePicker() {
    this.siteSel.replaceChildren()
    const b = el('button', 'site-button')
    b.append(el('span', 'site-name', this.current || 'loading…'), icon('chevron-down', 14))
    b.onclick = () => this.drawer.set(true)
    this.siteSel.append(b)
  }

  setSite(slug: string) {
    this.current = slug
    this.renderSitePicker()
  }

  layers(): Record<string, boolean> {
    return { ...this.layerState }
  }

  /**
   * Set the rail from outside — a hash like `#site:grow` on load, or a keyboard shortcut.
   *
   * Matching is on `data-value`, not on the button's label: the first cut compared lowercased
   * label text, which happens to work for these four words and quietly breaks the day a mode is
   * renamed or one label becomes a substring of another.
   */
  setMode(m: Mode) {
    this.mode = m
    for (const b of this.modeHost.querySelectorAll<HTMLButtonElement>('.seg')) {
      b.classList.toggle('on', b.dataset.value === m)
      b.setAttribute('aria-checked', String(b.dataset.value === m))
    }
    this.settingsTabs.invalidate('keys')
  }

  /** What is not saved yet: the button, a word beside it, and a mark on each tool that has some. */
  setDirty(unsaved: { mode: Mode; what: string }[]) {
    const n = unsaved.length
    this.dirtyEl.textContent = n ? 'Not saved' : ''
    this.dirtyEl.title = n ? `Changed: ${unsaved.map((u) => u.what).join(', ')}` : ''
    this.dirtyEl.classList.toggle('on', n > 0)
    this.saveBtn.disabled = !n
    for (const b of this.modeHost.querySelectorAll<HTMLElement>('.seg')) b.classList.toggle('changed', unsaved.some((u) => u.mode === b.dataset.value))
  }

  /** What undo and redo would do next, said on the buttons. */
  setHistory(next: { undo: string | null; redo: string | null }) {
    for (const [b, what, verb, key] of [[this.undoBtn, next.undo, 'undo', 'Ctrl Z'], [this.redoBtn, next.redo, 'redo', 'Ctrl Shift Z']] as const) {
      b.disabled = !what
      b.title = what ? `${verb === 'undo' ? 'Undo' : 'Redo'}: ${what} (${key})` : `Nothing to ${verb}`
      b.setAttribute('aria-label', b.title)
    }
  }
}
