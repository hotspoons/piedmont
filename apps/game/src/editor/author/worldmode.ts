// The World tab: what is true of the whole world — the textures its roads, grass and buildings are
// drawn with, and how wide its roads are.
//
// It is one document here and two files on disk. The textures are `surfaces.json`, which the
// library's Buildings page writes as well (each building class's own walls); the road's shape is
// four of the values in `tuning.json`, which the game's Tuning panel and the World screen's Define
// page write as well. So a save never writes what it read minutes ago: it reads the file again and
// changes only the entries that were changed here.
import { button, bodyOf, el, group, select, slider, toggle } from './ui'
import { callout, readout } from '../../ui/controls'
import { icon } from '../../ui/icons'
import { assetsvc, type Material } from '../../assets/assetsvc'
import { GROUND_CATEGORIES, ROAD_CATEGORIES, ROOF_CATEGORY_RE, WALL_CATEGORY_RE, saveSurfacesDoc, type SurfacesDoc } from '../../assets/surfacesdoc'
import { loadDoc } from '../store/schema'
import { ROAD_DEFAULTS, ROAD_KNOBS, setRoadShape, type RoadShape, type RoadWidth } from '../view/roadwidth'
import type { Site } from '../../world/scene'

export interface WorldLook {
  /** road class → material id */
  road: Record<string, string>
  mown: string
  rough: string
  walls: string[]
  roofs: string[]
  seed: number
  shape: RoadShape
}
type Tuning = { version: 1; values: Record<string, number>; look?: unknown }

const lookOf = (s: SurfacesDoc, t: Tuning): WorldLook => ({
  road: { ...s.road },
  mown: s.ground?.mown ?? '',
  rough: s.ground?.rough ?? '',
  walls: [...(s.buildings?.walls ?? [])],
  roofs: [...(s.buildings?.roofs ?? [])],
  seed: s.buildings?.seed ?? 1,
  shape: Object.fromEntries(ROAD_KNOBS.map((n) => [n, typeof t.values?.[n] === 'number' ? t.values[n] : ROAD_DEFAULTS[n]])) as RoadShape,
})
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `fresh` with only what differs between `was` and `now` written into it. */
export function patchSurfaces(fresh: SurfacesDoc, was: WorldLook, now: WorldLook): SurfacesDoc {
  const out = structuredClone(fresh)
  for (const cls of new Set([...Object.keys(was.road), ...Object.keys(now.road)])) {
    if (was.road[cls] === now.road[cls]) continue
    out.road ??= {}
    if (now.road[cls]) out.road[cls] = now.road[cls]
    else delete out.road[cls]
  }
  for (const k of ['mown', 'rough'] as const) {
    if (was[k] === now[k]) continue
    out.ground ??= {}
    if (now[k]) out.ground[k] = now[k]
    else delete out.ground[k]
  }
  for (const k of ['walls', 'roofs', 'seed'] as const) {
    if (same(was[k], now[k])) continue
    out.buildings = { ...out.buildings, [k]: now[k] }
  }
  return out
}

/** The same for the road's shape: a value put back to the usual one is taken out of the file. */
export function patchTuning(fresh: Tuning, was: RoadShape, now: RoadShape): Tuning {
  const values = { ...fresh.values }
  for (const n of ROAD_KNOBS) {
    if (was[n] === now[n]) continue
    if (Math.abs(now[n] - ROAD_DEFAULTS[n]) < 1e-9) delete values[n]
    else values[n] = now[n]
  }
  return { ...fresh, version: 1, values }
}

const plain = (s: string) => { const t = s.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }
const CLASS: Record<string, string> = { asphalt_new: 'New asphalt', asphalt_aged: 'Old asphalt', asphalt_patched: 'Patched asphalt', chipseal: 'Chip seal', shoulder_gravel: 'Gravel edge' }

export class WorldMode {
  doc: WorldLook = lookOf({ version: 1 }, { version: 1, values: {} })
  dirty = false
  /** the look on disk when it was read or last saved: what a save compares with */
  private was: WorldLook = structuredClone(this.doc)
  private slug = ''
  private site: Site | null = null
  private materials: Material[] | null = null
  private unreachable = false
  private readonly width: RoadWidth
  private readonly onChange: (structural?: boolean) => void

  constructor(width: RoadWidth, onChange: (structural?: boolean) => void) {
    this.width = width
    this.onChange = onChange
  }

  /** Before the world is built, so its roads are built at the width this world has. */
  async shapeRoads(slug: string): Promise<void> {
    const t = await loadDoc<Tuning>(`/sites/${slug}/tuning.json`, { version: 1, values: {} }).catch(() => null)
    setRoadShape(lookOf({ version: 1 }, t ?? { version: 1, values: {} }).shape)
  }

  async load(slug: string, site: Site): Promise<void> {
    this.slug = slug
    this.site = site
    this.width.setSite(site)
    const [s, t] = await Promise.all([
      loadDoc<SurfacesDoc>(`/sites/${slug}/surfaces.json`, { version: 1 }),
      loadDoc<Tuning>(`/sites/${slug}/tuning.json`, { version: 1, values: {} }),
    ])
    this.was = lookOf(s, t)
    this.doc = structuredClone(this.was)
    this.width.propose(this.doc.shape)
    this.dirty = false
  }

  restore(doc: WorldLook): void {
    this.doc = doc
    this.show()
    this.width.propose(doc.shape)
  }

  /** Dress the world on screen in what is chosen. Buildings are dressed as they are built. */
  private show(): void {
    if (this.site) this.site.setSurfaces(patchSurfaces(this.site.surfaces(), lookOf(this.site.surfaces(), { version: 1, values: {} }), this.doc))
  }

  async save(): Promise<string> {
    const said: string[] = []
    const textures = patchSurfaces({ version: 1 }, { ...this.was, shape: this.doc.shape }, this.doc)
    if (Object.keys(textures).length > 1) {
      const next = patchSurfaces(await loadDoc<SurfacesDoc>(`/sites/${this.slug}/surfaces.json`, { version: 1 }), this.was, this.doc)
      await saveSurfacesDoc(this.slug, next)
      this.site?.setSurfaces(next)
      said.push('the textures')
    }
    if (!same(this.was.shape, this.doc.shape)) {
      const next = patchTuning(await loadDoc<Tuning>(`/sites/${this.slug}/tuning.json`, { version: 1, values: {} }), this.was.shape, this.doc.shape)
      const r = await fetch(`/sites/${this.slug}/tuning.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next, null, 1) })
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!r.ok || !j.ok) throw new Error(j.error ?? `the server answered ${r.status}`)
      this.width.apply()
      said.push('the road')
    }
    this.was = structuredClone(this.doc)
    this.dirty = false
    this.onChange()
    return said.join(' and ') || 'the world'
  }

  private changed(structural = false): void {
    this.dirty = true
    this.onChange(structural)
  }

  panel(root: HTMLElement): void {
    root.replaceChildren()
    root.append(el('p', 'panel-hint', 'How the whole world looks. To change one part of it, draw an area.'))
    if (!this.materials) {
      if (!this.unreachable) {
        root.append(el('p', 'panel-hint', 'Reading the textures in the library…'))
        assetsvc.materials().then((r) => { this.materials = r.materials }).catch(() => { this.unreachable = true }).finally(() => this.onChange())
      } else {
        root.append(callout('The library cannot be reached, so its textures cannot be chosen. The road’s width still can.', 'warn', button({ label: 'Try again', small: true, onClick: () => { this.unreachable = false; this.onChange() } })))
      }
    } else this.textures(root, this.materials)
    this.roadShape(root)
  }

  private textures(root: HTMLElement, mats: Material[]): void {
    const d = this.doc
    const choices = (test: (c: string) => boolean, now: string, usual: string) => {
      const list = mats.filter((m) => test(m.category ?? '')).map((m) => ({ value: m.id, label: m.name || m.id }))
      if (now && !list.some((o) => o.value === now)) list.unshift({ value: now, label: `${now} (missing)` })
      return [{ value: '', label: usual }, ...list]
    }
    const row = (label: string, now: string, options: { value: string; label: string }[], set: (v: string) => void) => {
      const f = select({ label, value: now, options, onChange: (v) => { set(v); this.show(); this.changed(true) } })
      const m = mats.find((x) => x.id === now)
      if (m) f.prepend(this.swatch(m))
      else f.prepend(el('span', 'material-swatch small none'))
      return f
    }
    const surfaces = group('Roads', { note: 'The map says which roads are which.' })
    const classes = [...new Set([...(this.site?.manifest.surface?.class ?? []), 'asphalt_aged', ...Object.keys(d.road)])].sort()
    for (const cls of classes) bodyOf(surfaces).append(row(CLASS[cls] ?? plain(cls), d.road[cls] ?? '', choices((c) => ROAD_CATEGORIES.includes(c), d.road[cls] ?? '', 'The usual one'), (v) => { if (v) d.road[cls] = v; else delete d.road[cls] }))
    const grass = group('Grass')
    for (const [k, label] of [['mown', 'Mown, beside the road'], ['rough', 'Everywhere else']] as const) bodyOf(grass).append(row(label, d[k], choices((c) => GROUND_CATEGORIES.includes(c), d[k], 'The usual one'), (v) => { d[k] = v }))
    root.append(surfaces, grass)

    const n = d.walls.length + d.roofs.length
    const pools = group(n ? `Buildings (${n} chosen)` : 'Buildings', { collapsed: !n, note: 'Every building takes one wall and one roof from those you choose here. Choose none and each kind of building uses its own, set in Assets under Buildings.' })
    for (const [key, label, re] of [['walls', 'Walls', WALL_CATEGORY_RE], ['roofs', 'Roofs', ROOF_CATEGORY_RE]] as const) {
      const list = mats.filter((m) => re.test(m.category ?? ''))
      bodyOf(pools).append(el('h4', 'group-sub', label))
      if (!list.length) { bodyOf(pools).append(el('p', 'panel-hint', `The library has no ${label.toLowerCase()} yet.`)); continue }
      const wrap = el('div', 'palette')
      for (const m of list) {
        const on = d[key].includes(m.id)
        const b = el('button', `chip pic${on ? ' on' : ''}`)
        b.type = 'button'
        b.dataset.id = m.id
        b.setAttribute('aria-pressed', String(on))
        const text = el('span', 'list-main')
        text.append(el('span', 'nm', m.name || m.id), el('span', 'chip-note', `${m.metres_per_tile} m across`))
        b.append(this.swatch(m), text)
        if (on) b.append(icon('check', 14))
        b.onclick = () => { d[key] = on ? d[key].filter((x) => x !== m.id) : [...d[key], m.id]; this.changed(true) }
        wrap.append(b)
      }
      bodyOf(pools).append(wrap)
    }
    bodyOf(pools).append(
      button({ label: 'Deal them out differently', icon: 'arrow-path', small: true, disabled: !n, title: 'The same choices, on other buildings', onClick: () => { d.seed = 1 + Math.floor(Math.random() * 9998); this.changed(true) } }),
      el('p', 'panel-hint', 'You see buildings change the next time the world is opened.'),
    )
    root.append(pools)
  }

  private swatch(m: Material): HTMLElement {
    const i = el('img', 'material-swatch small')
    i.src = assetsvc.materialUrl(m.id, m.albedo)
    i.loading = 'lazy'
    i.alt = ''
    return i
  }

  private roadShape(root: HTMLElement): void {
    const s = this.doc.shape
    const g = group('Width of the roads', { note: 'The blue and yellow lines in the world show where the edges would be.' })
    const body = bodyOf(g)
    const out = el('div')
    const act = button({ label: 'Show it on the road', icon: 'eye', small: true, title: 'Rebuild the road at this width. Saving does it too', onClick: () => { this.width.apply(); say() } })
    const say = () => {
      out.replaceChildren(...this.width.widths().map((w) => readout(w.label, Math.abs(w.now - w.next) < 0.005 ? `${w.now.toFixed(1)} m` : `${w.now.toFixed(1)} m, will be ${w.next.toFixed(1)} m`, false)))
      act.disabled = !this.width.differs
    }
    const set = (n: keyof RoadShape, v: number) => { s[n] = v; this.width.propose(s); say(); this.changed() }
    body.append(
      slider('One lane', s.LANE_WIDTH, 2.4, 5, 0.05, ROAD_DEFAULTS.LANE_WIDTH, 'The width of each lane', (v) => set('LANE_WIDTH', v), { unit: 'm' }),
      slider('Paved edge, outside', s.SHOULDER_OUT, 0, 6, 0.05, ROAD_DEFAULTS.SHOULDER_OUT, 'Beyond the outer line', (v) => set('SHOULDER_OUT', v), { unit: 'm' }),
      slider('Paved edge, middle', s.SHOULDER_IN, 0, 6, 0.05, ROAD_DEFAULTS.SHOULDER_IN, 'On the inner side of a one-way road', (v) => set('SHOULDER_IN', v), { unit: 'm' }),
      toggle({ label: 'Centre one-way roads on their tarmac', note: 'Off, they are centred on their lanes.', value: s.ROAD_ONEWAY_CENTRE >= 0.5, onChange: (on) => set('ROAD_ONEWAY_CENTRE', on ? 1 : 0) }),
      out, act,
    )
    say()
    root.append(g)
  }
}
