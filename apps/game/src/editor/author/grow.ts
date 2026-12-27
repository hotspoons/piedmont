// Mode 3: run the autogen rules over the road band, then override whatever they got wrong.
//
// The rules are in `autogen.ts`; this is the loop around them. What makes it a loop rather than a
// one-shot is the bookkeeping, and it is the whole point of the mode:
//
//   a generated item has a `g-` id derived from its SOURCE BUILDING, so it lands on the same id
//   every run;  touching one sets `locked` and regeneration leaves it alone;  deleting one is
//   remembered in `autogen.deleted` so regeneration does not put it back.
//
// So the answer to "I generated, fixed six of them, and want to try a different density" is:
// change the knob and press generate. Your six survive. Nothing you did by hand is ever at risk,
// because hand-placed items have `p-` ids and are not touched at all.
import type { CatalogEntry } from './catalog'
import { DEFAULTS, generate, type Params } from './autogen'
import { isGenerated, type Placement } from '../store/schema'
import type { PlaceMode } from './place'
import type { Site } from '../../world/scene'
import { confirm, toast } from '../../ui/shell'
import { callout, readout } from '../../ui/controls'
import { bodyOf, button, el, group, slider, toggle } from './ui'

type Knob = { key: keyof Params; label: string; min: number; max: number; step: number; unit?: string; percent?: boolean; note: string }

/** What decides which measured buildings are used, and how a model is fitted to one. */
const FROM_MAP: Knob[] = [
  { key: 'max_lat_m', label: 'How far from the road', min: 40, max: 300, step: 10, unit: 'm', note: 'Buildings further than this are left out. The map holds none beyond 300 m' },
  { key: 'keepout_real_m', label: 'Clear of the road by', min: 0, max: 20, step: 0.5, unit: 'm', note: 'How close a building may come to the edge of a road' },
  { key: 'min_area_m2', label: 'Smallest building', min: 10, max: 300, step: 5, unit: 'm²', note: 'Anything smaller is usually a mistake in the map' },
  { key: 'scale_min', label: 'Shrink a model to', min: 0.3, max: 1, step: 0.05, percent: true, note: 'A model that would have to be smaller than this is not used' },
  { key: 'scale_max', label: 'Stretch a model to', min: 1, max: 3, step: 0.05, percent: true, note: 'A model that would have to be bigger than this is not used' },
  { key: 'max_items', label: 'At most', min: 100, max: 15000, step: 100, note: 'Thousands of objects make this screen slow' },
]
/** And for the made-up ones, along roads where the map has nothing. */
const MADE_UP: Knob[] = [
  { key: 'invent_spacing_m', label: 'One every', min: 30, max: 200, step: 5, unit: 'm', note: 'On average, along each side' },
  { key: 'keepout_m', label: 'Clear of the road by', min: 0, max: 40, step: 1, unit: 'm', note: 'More than for real buildings, because these are guesses' },
  { key: 'invent_near_m', label: 'Shops within', min: 100, max: 1200, step: 50, unit: 'm', note: 'Of a big junction: every place is taken, mostly by shops' },
  { key: 'invent_rural_chance', label: 'Away from big junctions', min: 0, max: 1, step: 0.05, percent: true, note: 'How many of the places near a small junction are taken' },
  { key: 'invent_falloff_m', label: 'None beyond', min: 400, max: 3000, step: 100, unit: 'm', note: 'From any junction' },
]

export class GrowMode {
  params: Params = { ...DEFAULTS }
  private last: { placed: number; skipped: Record<string, number>; byCategory: Record<string, number> } | null = null
  private place: PlaceMode
  private onChange: (structural?: boolean) => void

  constructor(place: PlaceMode, onChange: (structural?: boolean) => void) {
    this.place = place
    this.onChange = onChange
  }

  /** Parameters ride in the placements file, so a site reopens with the knobs you left it on. */
  adopt() {
    const saved = this.place.doc.autogen?.params
    if (saved) for (const k of Object.keys(this.params) as (keyof Params)[]) {
      const v = saved[k as string]
      if (typeof v === typeof this.params[k]) (this.params as unknown as Record<string, unknown>)[k] = v
    }
    this.last = null
  }

  private get deleted(): string[] {
    this.place.doc.autogen ??= { params: {}, deleted: [] }
    return this.place.doc.autogen.deleted
  }

  private running = false

  async run(site: Site, catalog: CatalogEntry[]) {
    if (this.running) return
    this.running = true
    this.onChange()
    // the button says so before a few seconds of work begin
    await new Promise((r) => setTimeout(r, 30))
    try { await this.grow(site, catalog) } catch (e) { toast(`Grow stopped: ${(e as Error).message}`, 'danger') } finally {
      this.running = false
      this.onChange()
    }
  }

  private async grow(site: Site, catalog: CatalogEntry[]) {
    const doc = this.place.doc
    const kept = doc.items.filter((p) => !isGenerated(p) || p.locked)
    const keptIds = new Set(kept.map((p) => p.id))
    const dead = new Set(this.deleted)
    const r = generate(site.manifest, site, catalog, this.params)
    // A proposal whose id is already a locked item, or which the human deleted, is not re-made.
    const fresh = r.items.filter((p) => !keptIds.has(p.id) && !dead.has(p.id))
    doc.items = [...kept, ...fresh]
    doc.autogen = {
      params: { ...this.params } as unknown as Record<string, number | boolean | string[]>,
      deleted: this.deleted,
      ran: new Date().toISOString(),
    }
    this.last = { placed: fresh.length, skipped: r.skipped, byCategory: r.byCategory }
    this.place.dirty = true
    await this.place.respawn()
  }

  /** Throw away every generated item, locks and tombstones included: a clean slate. */
  async clear() {
    const doc = this.place.doc
    doc.items = doc.items.filter((p) => !isGenerated(p))
    doc.autogen = { params: { ...this.params } as unknown as Record<string, number | boolean | string[]>, deleted: [] }
    this.last = null
    this.place.dirty = true
    await this.place.respawn()
    this.onChange()
  }

  private counts() {
    const items = this.place.doc.items
    const gen = items.filter(isGenerated)
    return { total: items.length, gen: gen.length, locked: gen.filter((p) => p.locked).length, hand: items.length - gen.length, deleted: this.deleted.length }
  }

  panel(root: HTMLElement, site: Site | null, catalog: CatalogEntry[], go: (pts: [number, number][]) => void) {
    root.replaceChildren()
    const m = site?.manifest as unknown as { buildings?: unknown[] } | undefined
    const buildings = (m?.buildings ?? []).length
    const c = this.counts()

    const card = el('section', 'card world-card')
    const head = el('div', 'world-card-head')
    head.append(el('h3', '', 'Fill in the buildings'))
    card.append(head)
    card.append(el('p', 'panel-hint', buildings
      ? `The map has ${buildings.toLocaleString()} buildings here. Grow puts a model from the library where each one stands, the closest in size.`
      : 'The map has no buildings here, so there is nothing to grow from. You can still fill the empty roadsides below.'))
    if (c.gen) {
      const by: [string, string][] = [['Grown', c.gen.toLocaleString()], ['Kept as you left them', String(c.locked)], ['Placed by hand', String(c.hand)], ['Removed by you', String(c.deleted)]]
      for (const [k, v] of by) if (v !== '0') card.append(readout(k, v, false))
      card.append(el('p', 'panel-hint', 'Growing again replaces the rest. It never touches what you placed, changed or removed.'))
    }
    const acts = el('div', 'panel-actions')
    acts.append(button({ label: this.running ? 'Growing…' : c.gen ? 'Grow again' : 'Grow', icon: 'sparkles', variant: 'primary', key: 'G', disabled: !site || this.running || !catalog.length || (!buildings && !this.params.invent), onClick: () => { if (site) void this.run(site, catalog) } }))
    if (c.gen) {
      acts.append(button({ label: 'Clear', icon: 'trash', variant: 'danger', title: 'Remove everything Grow made', onClick: () => void confirm({ title: 'Remove everything Grow made?', message: `${c.gen.toLocaleString()} objects go${c.locked ? `, with the ${c.locked} you changed` : ''}. What you placed by hand stays. You can undo this.`, ok: 'Remove them', danger: true }).then((yes) => { if (yes) void this.clear() }) }))
    }
    card.append(acts)
    if (!catalog.length) card.append(callout('The library holds no models yet, so there is nothing to grow with. Make or import one in Assets.', 'warn'))
    root.append(card)

    if (this.last) {
      const g = group(`Last time: ${this.last.placed.toLocaleString()} placed`)
      const by = el('div', 'list')
      for (const [k, v] of Object.entries(this.last.byCategory).sort((a, b) => b[1] - a[1])) {
        const row = el('button', 'list-row')
        row.type = 'button'
        row.title = 'Show them'
        row.append(el('span', 'list-main', plain(k)), el('span', 'mono', String(v)))
        row.onclick = () => this.frame(k, go)
        by.append(row)
      }
      bodyOf(g).append(by)
      root.append(g)
      const skipped = Object.entries(this.last.skipped).sort((a, b) => b[1] - a[1])
      if (skipped.length) {
        // it matters WHY a building was left out: "no model fits" is a job for the library, and "on
        // or beside the road" is not
        const sk = group(`Left out (${skipped.reduce((n, [, v]) => n + v, 0).toLocaleString()})`, { collapsed: true })
        for (const [k, v] of skipped) bodyOf(sk).append(readout(plain(k), String(v)))
        root.append(sk)
      }
    }

    /*
     * WHICH MODELS. A grown town should be made of the ones you meant, not everything that happens
     * to be filed as a building. Nothing ticked means everything is fair game.
     */
    const allow = new Set(this.params.allow ?? [])
    const which = group(`Models to use (${allow.size || 'any'})`, { collapsed: !allow.size, note: 'Choose none to let it use any that fits.' })
    const chips = el('div', 'palette')
    for (const e of [...catalog].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))) {
      const b = el('button', `chip${allow.has(e.id) ? ' on' : ''}`)
      b.type = 'button'
      b.dataset.id = e.id
      b.setAttribute('aria-pressed', String(allow.has(e.id)))
      b.append(el('span', 'nm', e.name), el('span', 'chip-note', plain(e.category)))
      b.onclick = () => {
        if (allow.has(e.id)) allow.delete(e.id)
        else allow.add(e.id)
        this.params.allow = [...allow]
        this.keep()
        this.onChange(true)
      }
      chips.append(b)
    }
    bodyOf(which).append(chips)
    root.append(which)

    const knobs = (into: HTMLElement, list: Knob[]) => {
      for (const k of list) {
        into.append(slider(k.label, this.params[k.key] as number, k.min, k.max, k.step, DEFAULTS[k.key] as number, k.note, (v) => {
          ;(this.params as unknown as Record<string, number>)[k.key] = v
          this.keep()
          this.onChange(false)
        }, { unit: k.unit, percent: k.percent }))
      }
    }
    const rules = group('Which buildings', { collapsed: true })
    knobs(bodyOf(rules), FROM_MAP)
    root.append(rules)

    const made = group('Fill empty roadsides', { collapsed: !this.params.invent && buildings > 0 })
    bodyOf(made).append(toggle({ label: 'Make up buildings where the map has none', note: 'Shops near big junctions, farms further out. They are not really there.', value: this.params.invent, onChange: (on) => { this.params.invent = on; this.keep(); this.onChange() } }))
    if (this.params.invent) {
      knobs(bodyOf(made), MADE_UP)
      bodyOf(made).append(button({ label: 'Try another arrangement', icon: 'arrow-path', small: true, title: 'Only the made-up ones move; the real ones are the same every time', onClick: () => { this.params.seed = Math.floor(Math.random() * 9999); this.keep(); if (site && c.gen) void this.run(site, catalog); else this.onChange() } }))
    }
    root.append(made)

    if (c.deleted || c.locked) {
      const back = group('Start over with some', { collapsed: true })
      if (c.deleted) bodyOf(back).append(button({ label: `Let ${c.deleted} removed one${c.deleted === 1 ? '' : 's'} grow back`, icon: 'arrow-uturn-left', small: true, onClick: () => { this.deleted.length = 0; this.place.dirty = true; this.onChange() } }))
      if (c.locked) bodyOf(back).append(button({ label: `Stop keeping ${c.locked} changed one${c.locked === 1 ? '' : 's'}`, icon: 'arrow-path', small: true, onClick: () => { for (const p of this.place.doc.items) if (isGenerated(p)) delete p.locked; this.place.dirty = true; this.onChange() } }))
      root.append(back)
    }
  }

  /** The choices ride in the placements file, so they are there next time. */
  private keep() {
    this.place.doc.autogen = { ...this.place.doc.autogen, params: { ...(this.place.doc.autogen?.params ?? {}), ...this.params } as unknown as Record<string, number | boolean | string[]>, deleted: this.deleted }
    this.place.dirty = true
  }

  /** Frame everything of one category, so a click on "big_box 4" shows you the four. */
  private frame(category: string, go: (pts: [number, number][]) => void) {
    const pts = this.place.doc.items.filter((p) => p.tags?.includes(category)).map((p) => [p.x, p.y] as [number, number])
    if (pts.length) go(pts)
  }

  key(e: KeyboardEvent, site: Site | null, catalog: CatalogEntry[]): boolean {
    if ((e.key === 'g' || e.key === 'G') && site) {
      void this.run(site, catalog)
      return true
    }
    return false
  }
}

const plain = (k: string) => { const t = k.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }

export type { Placement }
