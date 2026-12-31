// Define a world: what a drawn boundary becomes, and the numbers that make that honest.
//
// The panel exists to answer three questions before anybody spends an hour of USGS bandwidth:
//   1. WHERE — the shape on the map. A square or a polygon, and the bake takes that shape.
//   2. HOW MUCH — ways and kilometres of centreline inside it.
//   3. WHICH ROAD IS THE SPINE — `primary` is not decoration: it becomes the spine, and the
//      profile, the structures and every branch's `s_on_primary` are measured along it.
import { VEHICLES } from '../../game/vehicles/library'
import { button, confirm, el, toast } from '../../ui/shell'
import { bodyOf, callout, emptyState, focusField, group, progress, segmented, select, setFieldError, setGroupError, slider, textField, toggle }
  from '../../ui/controls'
import { api, type Preview, type Way, type World } from './api'
import { importBakeGroup } from './transfer'
import { assetsvc } from '../../assets/assetsvc'
import { type SurfaceRole } from './api'
import { slugFromName } from './slug'
import { FLIGHTS, flightsLabel, FLIGHTS_NOTE, type FlightsChoice } from '../../flights/system'
import { weatherLabel, WEATHERS, type WeatherChoice } from '../../weather/system'
import { UPKEEP } from '../../world/upkeep'
import { modeIds, modeRow } from '../../game/modes/registry'
import { SIDEARMS } from '../../game/powers/armout'
import { worldName } from './frame'

/** what the game comes with (`Steep` and `Harm` of rust/crates/engine); test/worldphysics.test.ts holds the two together */
export const PHYSICS = { 'steep.slow': 30, 'steep.most': 47, 'steep.slides': 50, 'aircraft.harm': 1 }

/**
 * Which surface role a material's category fills.
 *
 * The library's categories are what a material IS ("road", "ground_cover"); the roles are what a
 * world DRAWS. They mostly coincide, which is why this is a map and not an inference — the two
 * vocabularies are allowed to diverge, and when they do this is the one place that has to know.
 */
const ROLE_FOR_CATEGORY: Record<string, SurfaceRole> = {
  road: 'road',
  paving: 'paving',
  sidewalk: 'sidewalk',
  shoulder: 'shoulder',
  ground_cover: 'ground_cover',
  verge: 'verge',
}
const ROLE_LABEL: Partial<Record<SurfaceRole, string>> = {
  road: 'Road', paving: 'Paving', sidewalk: 'Pavement', shoulder: 'Road shoulder', ground_cover: 'Ground', verge: 'Verge',
}
import type { LonLat, MapView } from './map'

/** the looks of the game's menu (MENU_LOOKS in services/worldeditor/menu.mjs) */
const MENUS = [
  { value: 'standard', label: 'Standard: a clean, dark list' },
  { value: 'atlas', label: "Atlas: the world's own map, printed on dark paper" },
  { value: 'garage', label: 'Garage: your vehicle in a room of its own paint' },
  { value: 'wide shot', label: 'Wide shot: the world itself, and very large words' },
]

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`)

/** Width and height of a ring, in metres. The bake's box is this, not the circle around it. */
function ringSpan(ring: LonLat[]): { w: number; h: number } {
  let south = 90, north = -90, west = 180, east = -180
  for (const p of ring) {
    south = Math.min(south, p.lat)
    north = Math.max(north, p.lat)
    west = Math.min(west, p.lon)
    east = Math.max(east, p.lon)
  }
  const mid = (south + north) / 2
  return {
    h: (north - south) * 111132,
    w: (east - west) * 111412.84 * Math.max(0.05, Math.cos((mid * Math.PI) / 180)),
  }
}

/** Area of a drawn shape, in square metres. */
function ringArea(ring: LonLat[]): number {
  const k = Math.max(0.05, Math.cos(((ring[0]?.lat ?? 0) * Math.PI) / 180))
  let sum = 0
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]
    sum += (p.lon - ring[0].lon) * (q.lat - ring[0].lat) - (q.lon - ring[0].lon) * (p.lat - ring[0].lat)
  })
  return Math.abs(sum / 2) * 111132 * 111412.84 * k
}

const km2 = (m2: number) => `${(m2 / 1e6).toFixed(m2 < 1e7 ? 1 : 0)} km²`

/** What the pointer does on the map: drag a box, place points, or choose roads. */
type Tool = 'square' | 'polygon' | 'pick'

export interface DefineOpts {
  map: MapView
  host: HTMLElement
  onSaved: (w: World) => void
  onDirty: (dirty: boolean) => void
  /** the world list, for the import step */
  worlds: () => World[]
  /** the world in the picker — the one Delete acts on */
  selected: () => string | null
  /** a baked world arrived by upload: re-read the list and show it */
  onImported: () => Promise<void>
  /** a world was deleted: drop it from the picker and re-read the list */
  onDeleted: (slug: string) => Promise<void>
}

export class DefinePanel {
  /** null until a boundary or a centre+radius exists */
  preview: Preview | null = null
  private o: DefineOpts
  private draft: Partial<World> = { all_streets: true }
  /** the saved world this form is about, or null for one that does not exist yet */
  private editing: string | null = null
  private tool: Tool = 'square'
  /* The fields `save()` can complain about. Held so the complaint can be put ON them rather than
     in a toast that appears somewhere else and then takes itself away. Re-made on every render,
     so they are refs to the live nodes and never to a detached one. */
  private nameField: HTMLElement | null = null
  private areaGroup: HTMLElement | null = null
  private roadsGroup: HTMLElement | null = null
  private areaSlot = el('div', 'define-slot')
  private roadsSlot = el('div', 'define-slot')
  private surfaceSlot = el('div', 'define-slot')
  /** what the texture library has, for the per-world surface picker. Empty if it is not reachable. */
  private surfaces: { id: string; name: string; category: string }[] = []
  private previewing = false
  /** why the last measurement failed, in the panel beside the area it is about */
  private trouble: string | null = null
  private pending = 0
  private asked = 0
  private roads = new Set<string>()
  /** the map reports a change for every ring this panel sets itself; those are not a person's edits */
  private quiet = false

  constructor(o: DefineOpts) {
    this.o = o
  }

  /** The saved world on the form, null for a new one. */
  showing(): string | null {
    return this.editing
  }

  /** What the map should do with a click while this panel is up. */
  mapMode(): 'draw' | 'pick' | 'route' {
    if (this.tool !== 'pick') return 'draw'
    return this.isRoute() ? 'route' : 'pick'
  }

  private isRoute() {
    return this.draft.kind === 'route'
  }

  private setTool(t: Tool) {
    this.tool = t
    if (t !== 'pick') this.o.map.select = t
    this.o.map.trimPending = null
    this.o.map.mode = this.mapMode()
    this.o.map.draw()
  }

  private changed() {
    this.o.onDirty(true)
  }

  /** Start a new world from scratch, with the map in draw mode. */
  fresh() {
    this.clear()
    this.render()
  }

  /** An empty form and an empty map, without drawing the form: another panel may be on screen. */
  clear() {
    this.quiet = true
    clearTimeout(this.pending)
    this.asked++
    this.editing = null
    this.draft = { all_streets: true }
    this.roads = new Set()
    this.preview = null
    this.previewing = false
    this.trouble = null
    this.o.map.clearRing()
    this.o.map.clearRouteCuts()
    this.o.map.picked = this.roads
    this.o.map.extent = null
    this.setTool('square')
    this.quiet = false
    this.o.onDirty(false)
  }

  /** Put a saved world on the map and on the form, and measure it. */
  load(w: World) {
    this.open(w)
    this.render()
    void this.refresh()
  }

  /** The same without drawing the form, so the map shows the chosen world's shape on every step. */
  open(w: World) {
    clearTimeout(this.pending)
    this.asked++
    this.previewing = false
    this.trouble = null
    this.editing = w.slug
    this.draft = { ...w, look: { ...w.look }, surfaces: { ...w.surfaces } }
    this.roads = new Set(w.roads?.length ? w.roads : w.refs ?? [])
    this.preview = null
    this.o.map.picked = this.roads
    this.o.map.clearRouteCuts()
    for (const [ident, [a, b]] of Object.entries(w.cuts ?? {})) {
      this.o.map.routeCuts.set(ident, { a: { lon: a[0], lat: a[1] }, b: { lon: b[0], lat: b[1] } })
    }
    const ring = w.boundary?.length ? w.boundary : w.clip ?? []
    this.o.map.ring = ring.map(([lon, lat]) => ({ lon, lat }))
    this.o.map.ringClosed = this.o.map.ring.length >= 3
    this.o.map.extent = this.o.map.ringClosed ? null : { centre: { lon: w.lon, lat: w.lat }, radius_m: w.radius_m }
    this.setTool(w.kind === 'route' ? 'pick' : this.o.map.ringClosed && !this.o.map.isRect() ? 'polygon' : 'square')
    this.o.onDirty(false)
  }

  /** The map's ring changed. Debounced, because every vertex would otherwise be an Overpass query. */
  onBoundary(ring: LonLat[], closed: boolean) {
    if (this.quiet) return
    this.changed()
    if (!closed || ring.length < 3) {
      // the old size goes with the old shape, or an emptied map could still be saved as a square
      delete this.draft.lat
      delete this.draft.lon
      delete this.draft.radius_m
      this.o.map.extent = null
      clearTimeout(this.pending)
      this.asked++
      this.preview = null
      this.previewing = false
      this.renderMeasured()
      return
    }
    this.schedule()
  }

  /** The route trim changed in route mode (a start or end was set). Re-draw the panel. */
  onRouteCuts() {
    this.changed()
    this.renderMeasured()
  }

  /** A road was clicked on the map. Shift adds; a plain click replaces the main road. */
  onPick(way: Way, additive: boolean) {
    this.changed()
    if (this.draft.all_streets && !this.isRoute()) {
      this.draft.primary = way.ident
      toast(`Main road: ${way.ident}`, 'ok')
    } else if (additive || !this.roads.size) {
      if (this.roads.has(way.ident)) this.roads.delete(way.ident)
      else this.roads.add(way.ident)
      if (!this.draft.primary || !this.roads.has(this.draft.primary)) this.draft.primary = [...this.roads][0] ?? null
    } else {
      this.draft.primary = way.ident
      this.roads.add(way.ident)
    }
    this.o.map.draw()
    this.renderMeasured()
  }

  private schedule(ms = 250) {
    clearTimeout(this.pending)
    // setTimeout, not a frame callback — a preview asked for before the tab lost focus must still
    // arrive. rAF would simply never fire.
    this.pending = window.setTimeout(() => void this.refresh(), ms)
  }

  /** What the texture library has. Failure is silent: the picker simply does not appear. */
  async loadSurfaces() {
    this.surfaces = await assetsvc.materials()
      .then((r) => r.materials.filter((m) => ROLE_FOR_CATEGORY[m.category]).map((m) => ({ id: m.id, name: m.name, category: m.category })))
      .catch(() => [])
    this.renderSurfaces()
  }

  async refresh() {
    const ring = this.o.map.ring
    const shaped = ring.length >= 3 && this.o.map.ringClosed
    const body = shaped
      ? { boundary: ring.map((p) => [p.lon, p.lat] as [number, number]) }
      : this.draft.lat != null && this.draft.radius_m
        ? { centre: { lat: this.draft.lat, lon: this.draft.lon! }, radius_m: this.draft.radius_m }
        : null
    // the newest question wins: an answer about a shape that has since moved must not land on it
    const mine = ++this.asked
    this.trouble = null
    if (!body) {
      this.preview = null
      this.renderMeasured()
      return
    }
    this.previewing = true
    this.renderMeasured()
    try {
      const got = await api.preview(body)
      if (mine !== this.asked) return
      this.preview = got
      this.draft.lat = got.circle.lat
      this.draft.lon = got.circle.lon
      this.draft.radius_m = got.circle.radius_m
      if (!this.draft.primary && !this.isRoute()) this.draft.primary = got.primary
      // A closed ring is the bake. The circle-and-square overlay is only for a radius with no shape.
      this.o.map.extent = shaped ? null : { centre: { lat: got.circle.lat, lon: got.circle.lon }, radius_m: got.circle.radius_m }
      this.o.map.draw()
    } catch (e) {
      if (mine !== this.asked) return
      this.trouble = (e as Error).message
      this.preview = null
    }
    this.previewing = false
    this.renderMeasured()
  }

  /* ---- the panel --------------------------------------------------------------------------- */

  /** The whole form. Measuring only redraws the two parts it changes, so typing is never cut off. */
  render() {
    const host = this.o.host
    host.replaceChildren(this.areaSlot, this.nameGroup(), this.roadsSlot, this.lookGroup(), this.aboutGroup(), this.physicsGroup(), this.surfaceSlot)
    this.renderMeasured()
    this.renderSurfaces()

    // The other way to get a world: one somebody else baked. Only when making a new one — on an
    // existing world it would read as "replace this", which is not what it does.
    if (!this.editing) {
      host.append(importBakeGroup({
        selected: () => this.draft.slug ?? null,
        worlds: () => this.o.worlds(),
        reload: () => this.o.onImported(),
      }))
    } else host.append(deleteGroup(this.o.worlds().find((w) => w.slug === this.editing) ?? { slug: this.editing }, (slug) => this.o.onDeleted(slug)))

    const acts = el('div', 'panel-actions panel-save')
    acts.append(
      button({
        label: this.editing ? 'Save changes' : 'Create world',
        icon: 'check',
        variant: 'primary',
        onClick: () => void this.save(),
      }),
      button({
        label: this.editing ? 'Undo changes' : 'Start over',
        variant: 'ghost',
        onClick: () => void this.revert(),
      }),
    )
    host.append(acts)
  }

  /** Back to what is saved, or to an empty form. Asks, because a drawn shape has no other copy. */
  private async revert() {
    const saved = this.o.worlds().find((w) => w.slug === this.editing)
    if (!(await confirm({
      title: saved ? 'Undo your changes?' : 'Start over?',
      message: saved ? `${worldName(saved)} goes back to how it was last saved.` : 'This clears the shape on the map and everything on this form.',
      ok: saved ? 'Undo changes' : 'Start over',
      danger: true,
    }))) return
    if (saved) this.load(saved)
    else this.fresh()
  }

  private renderMeasured() {
    this.areaSlot.replaceChildren(this.renderArea())
    this.roadsSlot.replaceChildren(this.renderRoads())
  }

  private renderArea(): HTMLElement {
    const map = this.o.map
    const route = this.isRoute()
    const shaped = map.ring.length >= 3 && map.ringClosed
    const g = group('Area')
    this.areaGroup = g
    const b = bodyOf(g)

    b.append(segmented<'network' | 'route'>({
      label: 'What to build',
      value: route ? 'route' : 'network',
      options: [
        { value: 'network', label: 'An area' },
        { value: 'route', label: 'Along a road' },
      ],
      onChange: (v) => {
        this.draft.kind = v
        // a route is the roads you choose; an area starts with every street in it
        this.draft.all_streets = v === 'network' && !this.roads.size
        this.setTool(v === 'route' ? 'pick' : 'square')
        this.changed()
        this.renderMeasured()
      },
    }))

    const tools: { value: Tool; label: string }[] = [{ value: 'square', label: 'Box' }, { value: 'polygon', label: 'Free shape' }]
    if (route || !this.draft.all_streets) tools.unshift({ value: 'pick', label: 'Choose roads' })
    const row = el('div', 'define-tool')
    row.append(el('span', 'field-label', 'On the map'), segmented<Tool>({
      label: 'What a click on the map does',
      value: this.tool,
      options: tools,
      onChange: (v) => { this.setTool(v); this.renderMeasured() },
    }))
    b.append(row, hint(
      this.tool === 'pick'
        ? route
          ? 'Click a road to choose it. Hold Ctrl or Cmd to add another. Then you can trim where each one starts and ends.'
          : 'Click a road to add it. Hold Shift to take one off again.'
        : this.tool === 'polygon'
          ? 'Click to place points, and click the first one to finish. Drag a point to move it, click an edge to add one, Backspace removes one.'
          : 'Drag a box, then drag a side or a corner to change it. Choose Free shape to add corners.'))

    if (this.previewing) {
      const p = el('div', 'define-measuring')
      p.append(progress(null, 'Measuring the area'), hint('Measuring the roads inside…'))
      b.append(p)
    }
    if (this.trouble) {
      b.append(callout(`This area could not be measured. ${this.trouble}`, 'danger', button({ label: 'Try again', small: true, onClick: () => void this.refresh() })))
    }

    if (this.preview) {
      const s = this.preview.selection
      const c = this.preview.circle
      const inside = shaped && s.boundary ? s.boundary : s.square
      const span = shaped ? ringSpan(map.ring) : { w: c.radius_m * 2, h: c.radius_m * 2 }
      const stats = el('div', 'stats')
      stats.append(
        stat(`${(span.w / 1000).toFixed(1)} × ${(span.h / 1000).toFixed(1)} km`, 'Size'),
        stat(km2(shaped ? ringArea(map.ring) : span.w * span.h), 'Ground'),
        stat(this.preview.uncounted ? 'Unknown' : km(inside.metres), route ? 'Roads around it' : 'Roads'),
      )
      stats.title = `Centre ${c.lat.toFixed(5)}, ${c.lon.toFixed(5)} · ${inside.ways.toLocaleString()} road pieces`
      b.append(stats)
      if (!shaped) {
        b.append(slider({
          label: 'Size',
          value: c.radius_m * 2,
          min: 300,
          max: 24000,
          step: 100,
          unit: 'm',
          note: 'one side of the square, around the middle of the map',
          onInput: (v) => {
            this.draft.radius_m = v / 2
            map.extent = { centre: { lat: c.lat, lon: c.lon }, radius_m: v / 2 }
            map.draw()
            this.changed()
            this.schedule(500)
          },
        }))
      }
      if (this.preview.uncounted) {
        const c2 = callout('The map servers did not answer, so the roads inside were not counted.', 'warn', button({ label: 'Try again', small: true, onClick: () => void this.refresh() }))
        c2.title = this.preview.uncounted
        b.append(c2)
      }
      for (const w of this.preview.warnings) b.append(callout(w, 'warn'))
    } else if (!this.previewing && !this.trouble) {
      const use = button({
        label: 'Use what the map shows',
        icon: 'viewfinder-circle',
        onClick: () => {
          const v = map.bbox()
          this.draft.lat = (v.north + v.south) / 2
          this.draft.lon = (v.east + v.west) / 2
          this.draft.radius_m = Math.round(((v.north - v.south) / 2) * 111132)
          this.quiet = true
          map.clearRing()
          this.quiet = false
          this.changed()
          void this.refresh()
        },
      })
      b.append(emptyState({
        title: map.ring.length ? 'The shape is not finished' : 'No area yet',
        text: map.ring.length
          ? 'Click the first point again, or press Enter.'
          : route ? 'Without one, the bake is limited to what the map shows when you save.' : 'Drag a box on the map, or take the whole view.',
        actions: map.ring.length ? [] : [use],
      }))
    }
    return g
  }

  private nameGroup(): HTMLElement {
    /*
     * THE FIELD IS THE NAME. The slug is derived from it and shown underneath, so you can see
     * what the files and the URLs will be called without having to type it in that shape
     * (Rich, 2026-09-28: "name should be name, slug should be auto-derived from it").
     */
    const g = group('Name')
    const b = bodyOf(g)
    const line = el('p', 'panel-hint')
    const say = () => {
      line.textContent = this.editing
        ? `Files and links use "${this.editing}". That does not change when you rename it.`
        : this.draft.slug ? `Files and links will use "${this.draft.slug}".` : 'Files and links get a short form of the name.'
    }
    const take = (v: string) => {
      this.draft.name = v.trim()
      // ONLY while it is new: once a world has been saved under a slug, renaming must not move
      // the documents out from under it
      if (!this.editing) this.draft.slug = slugFromName(v)
      say()
      this.changed()
    }
    this.nameField = textField({
      label: 'Name',
      stack: true,
      value: this.draft.name ?? this.draft.slug ?? '',
      placeholder: 'Crofton Triangle',
      onInput: take,
      onChange: () => {},
    })
    say()
    b.append(this.nameField, line, textField({
      label: 'Description',
      stack: true,
      value: this.draft.note ?? '',
      placeholder: 'What this place is',
      onInput: (v) => { this.draft.note = v; this.changed() },
      onChange: () => {},
    }))
    return g
  }

  private renderRoads(): HTMLElement {
    const map = this.o.map
    const route = this.isRoute()
    const g = group('Roads')
    this.roadsGroup = g
    const b = bodyOf(g)
    if (!route) {
      b.append(segmented<'all' | 'named'>({
        label: 'Which roads',
        value: this.draft.all_streets ? 'all' : 'named',
        options: [
          { value: 'all', label: 'Every street' },
          { value: 'named', label: 'Only some' },
        ],
        onChange: (v) => {
          this.draft.all_streets = v === 'all'
          if (v === 'all') delete this.draft.roads
          this.setTool(v === 'all' ? (map.ringClosed && !map.isRect() ? 'polygon' : 'square') : 'pick')
          this.changed()
          this.renderMeasured()
        },
      }))
    }
    if (route || !this.draft.all_streets) {
      if (!this.roads.size) b.append(hint(this.tool === 'pick' ? 'None chosen yet. Click one on the map.' : 'None chosen yet. Set "On the map" to Choose roads, then click one.'))
      const rows = el('div', 'road-list')
      for (const r of this.roads) rows.append(this.roadRow(r))
      if (this.roads.size) b.append(rows)
    }

    const idents = this.preview?.selection.idents ?? []
    const options = (this.draft.all_streets && !route ? idents.slice(0, 60) : [...this.roads].map((i) => ({ ident: i, metres: 0 })))
      .filter((i) => i.ident && i.ident !== '«unnamed»')
      .map((i) => ({ value: i.ident, label: i.metres ? `${i.ident} (${km(i.metres)})` : i.ident }))
    // the saved road may not be among the sixty longest, and a select cannot show what it does not list
    if (this.draft.primary && !options.some((x) => x.value === this.draft.primary)) options.unshift({ value: this.draft.primary, label: this.draft.primary })
    if (options.length) {
      b.append(select({
        label: 'Main road',
        value: this.draft.primary ?? '',
        note: 'The world is measured along it, and a drive starts on it unless you set a start point.',
        options: [{ value: '', label: 'Choose one' }, ...options],
        onChange: (v) => { this.draft.primary = v || null; this.changed() },
      }))
    } else if (this.preview && !route) {
      // a world cannot be saved without one, and the list has nothing to offer: let it be typed
      b.append(textField({
        label: 'Main road',
        stack: true,
        value: '',
        placeholder: 'MD 424',
        note: this.preview.uncounted ? 'The list needs the map servers. Type its number or name as the map writes it.' : 'No named road was found in this area. Type one, or draw a bigger area.',
        onChange: (v) => { this.draft.primary = v.trim() || null; this.changed() },
      }))
    } else if (this.draft.all_streets && !route) b.append(hint('Draw an area to see the roads in it.'))
    b.append(segmented<'open' | 'as_mapped'>({
      label: 'Roads closed for works',
      value: this.draft.closed_roads ?? 'open',
      options: [
        { value: 'open', label: 'Drawn open' },
        { value: 'as_mapped', label: 'Left out' },
      ],
      onChange: (v) => { this.draft.closed_roads = v; this.changed() },
    }), hint('Drawn open: only where the survey and the photograph show a road.'))
    return g
  }

  private roadRow(r: string): HTMLElement {
    const map = this.o.map
    const row = el('div', 'road-row')
    const main = el('div', 'list-main')
    main.append(el('span', 'road-name', r))
    row.append(main)
    if (this.isRoute()) {
      const cut = map.cutMetres(r)
      main.append(el('span', 'list-sub', cut ? `${km(cut.a)} to ${km(cut.b)}` : `All of it, ${km(map.chainFor(r).lengthM)}`))
      const trim = (end: 'a' | 'b', word: string) => button({
        label: `Set ${word}`,
        variant: 'ghost',
        small: true,
        title: `Then click where ${r} should ${word}`,
        onClick: () => {
          this.setTool('pick')
          map.beginTrim(r, end)
          this.renderMeasured()
          toast(`Click on ${r} where it should ${word}`)
        },
      })
      row.append(trim('a', 'start'), trim('b', 'end'))
      if (cut) {
        row.append(button({
          icon: 'arrow-uturn-left',
          variant: 'ghost',
          small: true,
          title: `Keep all of ${r}`,
          onClick: () => {
            map.routeCuts.delete(r)
            map.trimPending = null
            map.draw()
            this.changed()
            this.renderMeasured()
          },
        }))
      }
    }
    row.append(button({
      icon: 'x-mark',
      variant: 'ghost',
      small: true,
      title: `Take ${r} off the list`,
      onClick: () => {
        this.roads.delete(r)
        map.routeCuts.delete(r)
        if (this.draft.primary === r) this.draft.primary = [...this.roads][0] ?? null
        map.draw()
        this.changed()
        this.renderMeasured()
      },
    }))
    return row
  }

  /** How it looks when it opens: the palette, the season and the water. */
  private lookGroup(): HTMLElement {
    const g = group('How it opens', { collapsed: !this.editing, note: 'What a player sees first. They can change the season in the game.' })
    const b = bodyOf(g)
    const look = (this.draft.look ??= {})
    b.append(
      select<'realistic' | 'fantasy'>({
        label: 'Style',
        value: (look.style as 'realistic' | 'fantasy') ?? 'realistic',
        options: [
          { value: 'realistic', label: 'Realistic' },
          { value: 'fantasy', label: 'Fantasy' },
        ],
        onChange: (v) => { look.style = v; this.changed() },
      }),
      select<'winter' | 'spring' | 'summer' | 'autumn'>({
        label: 'Season',
        value: (look.season as 'winter' | 'spring' | 'summer' | 'autumn') ?? 'summer',
        options: [
          { value: 'spring', label: 'Spring' },
          { value: 'summer', label: 'Summer' },
          { value: 'autumn', label: 'Autumn' },
          { value: 'winter', label: 'Winter' },
        ],
        onChange: (v) => { look.season = v; this.changed() },
      }),
      select<WeatherChoice | 'own'>({
        label: 'Weather',
        value: (look.weather as WeatherChoice) ?? 'own',
        note: 'Simulated makes it up from the climate of the place: fronts, showers and storms, by the clock. Real is what US weather stations, radar and the forecast say for that time; each visitor’s browser asks for it',
        options: [{ value: 'own', label: 'Not set' }, ...WEATHERS.map((w) => ({ value: w, label: weatherLabel(w) }))],
        onChange: (v) => {
          if (v === 'own') delete look.weather
          else look.weather = v
          this.changed()
        },
      }),
      select<FlightsChoice | 'own'>({
        label: 'Flights',
        value: (look.flights as FlightsChoice) ?? 'own',
        note: FLIGHTS_NOTE,
        options: [{ value: 'own', label: 'Not set' }, ...FLIGHTS.map((v) => ({ value: v, label: flightsLabel(v) }))],
        onChange: (v) => {
          if (v === 'own') delete look.flights
          else look.flights = v
          this.changed()
        },
      }),
      select<string>({
        label: 'Upkeep',
        // a number or a table of its own was written by hand or by an agent: it is kept until something else is picked
        value: typeof look.upkeep === 'string' ? look.upkeep : look.upkeep === undefined ? 'own' : 'table',
        note: 'How well the place is kept: lawns, weeds, walls, roofs, signs and cars. It varies from lot to lot by itself. A player can choose another in the game',
        options: [{ value: 'own', label: 'Not set' }, ...UPKEEP.map((v) => ({ value: v.id, label: `${v.label}: ${v.note[0].toLowerCase()}${v.note.slice(1)}` })), ...(look.upkeep !== undefined && typeof look.upkeep !== 'string' ? [{ value: 'table', label: 'Its own amounts' }] : [])],
        onChange: (v) => {
          if (v === 'table') return
          if (v === 'own') delete look.upkeep
          else look.upkeep = v
          this.changed()
        },
      }),
      select<string>({
        label: 'Menu',
        // colours and fonts of its own are written by hand or by an agent (docs/guide/worlds.md): they are kept until something else is picked
        value: typeof look.menu === 'string' ? look.menu : look.menu === undefined ? 'own' : 'table',
        note: "How the game's menu looks in this world. A player can choose to have the same menu everywhere",
        options: [{ value: 'own', label: 'Not set' }, ...MENUS, ...(look.menu !== undefined && typeof look.menu !== 'string' ? [{ value: 'table', label: 'Its own colours and fonts' }] : [])],
        onChange: (v) => {
          if (v === 'table') return
          if (v === 'own') delete look.menu
          else look.menu = v
          this.changed()
        },
      }),
      slider({
        label: 'Hill height',
        value: look.relief ?? 1,
        min: 0.25,
        max: 5,
        step: 0.25,
        neutral: 1,
        unit: '×',
        note: '1 is as measured',
        onInput: (v) => {
          if (v === 1) delete look.relief
          else look.relief = v
          this.changed()
        },
      }),
    )
    const water = el('div', 'define-slot')
    const drawWater = () => water.replaceChildren(...(look.water_level_m == null ? [] : [slider({
      label: 'Water height',
      value: look.water_level_m,
      min: -100,
      max: 1000,
      step: 1,
      unit: 'm',
      note: 'above sea level (NAVD88)',
      onInput: (v) => { look.water_level_m = v; this.changed() },
    })]))
    b.append(toggle({
      label: 'Set the water height',
      value: look.water_level_m != null,
      note: 'Off uses the water that is really there',
      onChange: (on) => {
        if (on) look.water_level_m = look.water_level_m ?? 0
        else delete look.water_level_m
        this.changed()
        drawWater()
      },
    }), water)
    drawWater()
    return g
  }

  /** the ways of getting about it offers: a switch a row of the game's own table (game/vehicles) */
  private aboutGroup(): HTMLElement {
    const look = (this.draft.look ??= {})
    const g = group('Getting about', { collapsed: !look.modes, note: 'What a player can change to in this world. With everything off, the car is left.' })
    bodyOf(g).append(...modeIds().filter((id) => VEHICLES.use(id).def.tab).map((id) => toggle({
      label: modeRow(id).name,
      value: look.modes?.[id] !== false,
      note: modeRow(id).note,
      onChange: (on) => {
        // only what is turned off is written, so a mode added to the game later is offered here too
        const modes = { ...look.modes }
        if (on) delete modes[id]
        else modes[id] = false
        if (Object.keys(modes).length) look.modes = modes
        else delete look.modes
        this.changed()
      },
    })))
    const arms = (set: { hand?: string; aircraft?: boolean }) => {
      const next = { ...look.arms, ...set }
      if (!next.hand) delete next.hand
      if (next.aircraft !== false) delete next.aircraft
      if (Object.keys(next).length) look.arms = next
      else delete look.arms
      this.changed()
    }
    bodyOf(g).append(
      select({
        label: 'A driver’s gun',
        value: look.arms?.hand ?? '',
        note: 'Held out of the window of a car with no weapons of its own, when the player carries none',
        options: [{ value: '', label: 'None' }, ...SIDEARMS.map((id) => ({ value: id, label: id.replace(/^./, (c) => c.toUpperCase()) }))],
        onChange: (v) => arms({ hand: v }),
      }),
      toggle({ label: 'Aircraft have guns', value: look.arms?.aircraft !== false, note: 'Helicopter, plane and jet', onChange: (on) => arms({ aircraft: on }) }),
    )
    return g
  }

  /** what the ground and a crash do to people and aircraft: only what differs from the game's own is written */
  private physicsGroup(): HTMLElement {
    const look = (this.draft.look ??= {})
    const g = group('Physics', { collapsed: !look.numbers, note: 'For the native game and the Rust page.' })
    const put = (set: Record<string, number>) => {
      const next = { ...look.numbers, ...set }
      for (const [k, base] of Object.entries(PHYSICS)) if (next[k] === base) delete next[k]
      if (Object.keys(next).length) look.numbers = next
      else delete look.numbers
      this.changed()
    }
    const now = (k: keyof typeof PHYSICS) => look.numbers?.[k] ?? PHYSICS[k]
    const row = (k: keyof typeof PHYSICS, label: string, max: number, step: number, unit: string, note: string) =>
      slider({ label, value: now(k), min: 0, max, step, neutral: PHYSICS[k], unit, note, onInput: (v) => put({ [k]: v }) })
    const slopes = el('div', 'define-slot')
    const minds = () => (['steep.slow', 'steep.most', 'steep.slides'] as const).some((k) => now(k) < 90)
    const draw = () => slopes.replaceChildren(...(minds() ? [
      row('steep.slow', 'Slower from', 90, 1, '°', 'People and animals climb more slowly from here on'),
      row('steep.most', 'Steepest climb', 90, 1, '°', 'Animals manage 5° more. Stairs and curbs do not count'),
      row('steep.slides', 'Slides from', 90, 1, '°', 'Whoever stands on anything steeper slides down'),
    ] : []))
    bodyOf(g).append(
      toggle({
        label: 'Steep slopes stop people',
        value: minds(),
        note: 'Off: anybody can walk up anything',
        onChange: (on) => {
          put(on ? { 'steep.slow': 30, 'steep.most': 47, 'steep.slides': 50 } : { 'steep.slow': 90, 'steep.most': 90, 'steep.slides': 90 })
          draw()
        },
      }),
      slopes,
      row('aircraft.harm', 'Aircraft crash damage', 2, 0.1, '×', 'At 1 a dive wrecks an aircraft. At 0 nothing harms it'),
    )
    draw()
    return g
  }

  /**
   * Which textures this world uses.
   *
   * Only the roles the library has something for, and every one starts on "the usual one": a world
   * that says nothing about its road is ordinary, not misconfigured.
   */
  private renderSurfaces() {
    this.surfaceSlot.replaceChildren()
    if (!this.surfaces.length) return
    const g = group('Ground and road textures', { collapsed: true, note: 'Leave these alone unless this world needs a different one.' })
    const chosen = (this.draft.surfaces ??= {})
    const byRole = new Map<SurfaceRole, { id: string; name: string }[]>()
    for (const m of this.surfaces) {
      const role = ROLE_FOR_CATEGORY[m.category]
      if (role) byRole.set(role, [...(byRole.get(role) ?? []), { id: m.id, name: m.name }])
    }
    for (const [role, options] of byRole) {
      bodyOf(g).append(select({
        label: ROLE_LABEL[role] ?? role.replace(/_/g, ' '),
        value: chosen[role] ?? '',
        options: [{ value: '', label: 'The usual one' }, ...options.map((o) => ({ value: o.id, label: o.name }))],
        onChange: (v) => {
          if (v) chosen[role] = v
          else delete chosen[role]
          this.changed()
        },
      }))
    }
    this.surfaceSlot.append(g)
  }

  private async save() {
    const d = this.draft
    const map = this.o.map
    /*
     * ROUTE. The person picks roads instead of drawing the area, but the bake still needs a REGION
     * to bound them: a route with no clip would fetch one road across a continent. A drawn shape is
     * the clip; with none, the current view is. Resolved before the area check so it sees the
     * region the route will actually bake.
     */
    const isRoute = this.isRoute()
    const closed = map.ringClosed && map.ring.length >= 3
    let ring = closed ? map.ring.map((p): [number, number] => [p.lon, p.lat]) : []
    if (isRoute && !closed) {
      const b = map.bbox()
      ring = [[b.west, b.north], [b.east, b.north], [b.east, b.south], [b.west, b.south]]
      d.lat = (b.north + b.south) / 2
      d.lon = (b.east + b.west) / 2
      d.radius_m = Math.round(((b.north - b.south) / 2) * 111132)
    }
    // ON THE FORM, NOT IN A TOAST: the field is outlined, the message sits with it, the cursor goes
    // there, and it clears as soon as it is put right.
    let first: HTMLElement | null = null
    const wrong = (at: HTMLElement | null, message: string, field = false) => {
      if (!at) return
      if (field) setFieldError(at, message)
      else setGroupError(at, message)
      first ??= at
    }
    if (map.ring.length && !closed) wrong(this.areaGroup, 'Finish the shape: click its first point, or press Enter.')
    else if (d.lat == null || !d.radius_m) wrong(this.areaGroup, 'Drag an area on the map, or use what the map shows.')
    if (!d.slug) wrong(this.nameField, 'Give it a name', true)
    else if (!this.editing && this.o.worlds().some((w) => w.slug === d.slug)) wrong(this.nameField, `There is already a world called "${d.slug}"`, true)
    if ((isRoute || !d.all_streets) && !this.roads.size) wrong(this.roadsGroup, 'Choose at least one road.')
    else if (!d.primary && this.preview) wrong(this.roadsGroup, 'Choose the main road.')
    if (first) {
      // the cursor goes to a box that can be typed in, if one of the wrong ones is
      focusField(this.nameField?.classList.contains('invalid') ? this.nameField : first)
      return
    }
    const kind = isRoute ? 'route' : 'network'
    const body: Record<string, unknown> = {
      slug: d.slug,
      name: d.name || d.slug,
      centre: { lat: d.lat, lon: d.lon },
      radius_m: d.radius_m,
      kind,
      primary: d.primary,
      all_streets: isRoute ? false : !!d.all_streets,
      roads: isRoute || d.all_streets ? [] : [...this.roads],
      ...(isRoute ? { refs: [...this.roads], clip: ring, cuts: map.cutsOut() } : {}),
      closed_roads: d.closed_roads,
      note: d.note,
      surfaces: d.surfaces,
      boundary: ring,
      look: d.look && Object.keys(d.look).length ? d.look : undefined,
    }
    try {
      const res = this.editing
        ? await api.saveWorld(this.editing, { ...body, lat: d.lat, lon: d.lon, kind, boundary: ring })
        : await api.createWorld(body)
      for (const w of res.warnings ?? []) toast(w, 'warn', 6000)
      toast(`${worldName(res.world)} saved`, 'ok')
      this.editing = res.world.slug
      // a route saved on the view's edges is bounded by them from now on: show that, or the next
      // save would move the world to wherever the map has been dragged since
      if (isRoute && !closed) {
        map.ring = ring.map(([lon, lat]) => ({ lon, lat }))
        map.ringClosed = true
      }
      this.o.onDirty(false)
      this.o.onSaved(res.world)
    } catch (e) {
      toast(`${this.editing ? 'Not saved' : 'Not created'}: ${(e as Error).message}`, 'danger', 10000)
    }
  }
}

/** Delete a world, baked or not. At the end of the form, closed, and it asks. */
export function deleteGroup(w: Pick<World, 'slug' | 'name' | 'baked'>, done: (slug: string) => Promise<void>): HTMLElement {
  const g = group('Delete this world', { collapsed: true, note: w.baked ? 'Removes its area, its bake and everything placed in it.' : 'Removes its area. It has not been baked.' })
  const row = el('div', 'panel-actions')
  row.append(button({
    label: `Delete ${worldName(w)}`,
    icon: 'trash',
    variant: 'danger',
    onClick: async () => {
      const yes = await confirm({
        title: `Delete ${worldName(w)}?`,
        message: w.baked
          ? `This removes "${w.slug}", its bake, and every building, zone and race placed in it. Levels set there will not open any more. It cannot be undone.`
          : `This removes the area "${w.slug}". It cannot be undone.`,
        ok: 'Delete world',
        danger: true,
        icon: 'trash',
      })
      if (!yes) return
      try {
        await api.deleteWorld(w.slug)
        toast(`${worldName(w)} deleted`, 'ok')
        await done(w.slug)
      } catch (e) {
        toast(`Not deleted: ${(e as Error).message}`, 'danger', 8000)
      }
    },
  }))
  bodyOf(g).append(row)
  return g
}

function stat(value: string, label: string): HTMLElement {
  const n = el('div', 'stat')
  n.append(el('b', '', value), el('span', '', label))
  return n
}

function hint(text: string): HTMLElement {
  return el('p', 'panel-hint', text)
}

/** A zoom that puts a world of this radius comfortably on screen. */
export function zoomFor(radius_m: number): number {
  return Math.max(9, Math.min(17, Math.round(Math.log2(40075017 / (radius_m * 5)))))
}
