// Traffic zones: draw a strip of road, then say how busy it is.
//
// Rich, 2026-09-29: *"I imagine just painting a strip of road like google maps and reversing the
// yellow/orange/red/maroon back to varying levels of traffic — we can use the bounding box we use
// for things like canopy or rendering overrides to also draw the box on the road, then apply a
// traffic color. Each area should be able to have a swing too, so either always jammed up, or a
// min and a max and random."*
//
// THE SAME DRAWING, A DIFFERENT DOCUMENT. This is deliberately `AreaMode`'s shape — the same
// polygon tool, the same drape, the same handles, the same Enter-to-close — because a person who
// has drawn a canopy area should not have to learn a second way to draw a box. What is different is
// what the polygon MEANS, and that is the whole reason it is not an extra field on `Adjust`: an
// adjustment says the bake got it wrong and is true for every game played on that ground, while a
// traffic zone belongs to one level. See the note at the top of `src/zones.ts`.
//
// THE COLOUR IS THE VALUE. The fill is `trafficColour(density)` rather than a selection colour, so
// the map reads the way a mapping application reads: you see the jam before you click on it. The
// number is underneath for code and for the ECS, and it is shown, but nobody has to type it.

import * as THREE from 'three'
import { fillMesh, handleMesh, outlineMesh, OUTLINE_PX, OUTLINE_SELECTED_PX, type HeightAt } from '../view/drape'
import type { Line2 } from 'three/addons/lines/Line2.js'
import { areaOf, inside } from '../../world/polygon'
import { frameOf, nextId } from '../store/schema'
import { frameNotice, guardFrame } from '../store/frameguard'
import type { FrameVerdict } from '../store/framecheck'
import type { Site } from '../../world/scene'
import { button, doing, dragChip, el, nameField, nothingYet, paneTabs, roadStrip, slider, thingActions, thingList, toggle } from './ui'
import { sizeOf } from './areas'
import { callout } from '../../ui/controls'
import { toast } from '../../ui/shell'
import { labelAt } from '../view/labels'
import {
  describeTraffic, levelOf, TRAFFIC_LEVELS, trafficColour, validateZones,
  type TrafficZone, type Zone, type ZoneDoc,
} from '../../game/world/zones'
import { loadZones, saveZones } from '../store/zonestore'

const MIN_VERTS = 3
const DRAW_COLOUR = 0xff8a2b
const SELECTED_OUTLINE = 0x2ee6c0

/** A new zone starts as an ordinary busy road rather than at zero, which would draw as invisible. */
const DEFAULT_TRAFFIC: TrafficZone = { density: 0.3 }

export class ZoneMode {
  group = new THREE.Group()
  doc: ZoneDoc = { version: 1, zones: [] }
  dirty = false
  selected: string | null = null
  /** what the roads say about this file's frame — see store/framecheck.ts */
  frame: FrameVerdict | null = null

  private slug = ''
  private h: HeightAt = () => 0
  private site: Site | null = null
  private meshes = new Map<string, { fill: THREE.Mesh; outline: Line2 }>()
  private handles = new THREE.Group()
  private draw: [number, number][] | null = null
  /** the zone whose outline is being drawn again, rather than a new one */
  private redrawing: string | null = null
  /** a level in hand (its id), waiting for the click that says which road */
  armed: string | null = null
  private drawGroup = new THREE.Group()
  private grabbed = -1
  private onChange: (structural?: boolean) => void

  constructor(onChange: (structural?: boolean) => void) {
    this.group.name = 'zones'
    this.group.add(this.handles, this.drawGroup)
    this.onChange = onChange
  }

  async load(slug: string, h: HeightAt, site: Site | null = null) {
    this.slug = slug
    this.h = h
    this.site = site
    this.doc = { version: 1, zones: [] } // never the last world's, whatever happens to the read
    this.selected = null
    this.restore(await loadZones(slug))
    this.dirty = false
  }

  /** Show this document instead: what was read, or a step undone. */
  restore(doc: ZoneDoc) {
    this.doc = doc
    // measured against the roads, not guessed from a missing stamp (store/framecheck.ts)
    this.frame = this.site ? guardFrame(doc, this.site, { polygons: doc.zones.map((z) => ({ id: z.id, ring: z.polygon })), points: [] }, 'zones') : null
    if (!doc.zones.some((z) => z.id === this.selected)) this.selected = null
    this.draw = this.redrawing = this.armed = null
    this.refreshDraw()
    this.rebuild()
  }

  get drawing() {
    return this.draw !== null
  }

  /** The draw in progress, for a probe that wants to check WHERE a vertex landed. */
  drawPoints(): [number, number][] | null {
    return this.draw ? this.draw.map(([x, y]) => [x, y]) : null
  }

  // --- geometry ---------------------------------------------------------------------------------

  private colourOf(z: Zone): number {
    return parseInt(trafficColour(z.traffic?.density ?? 0).slice(1), 16)
  }

  private rebuild() {
    for (const { fill, outline } of this.meshes.values()) {
      fill.geometry.dispose()
      outline.geometry.dispose()
      this.group.remove(fill, outline)
    }
    this.meshes.clear()
    for (const z of this.doc.zones) this.addMesh(z)
    this.refreshHandles()
  }

  private addMesh(z: Zone) {
    if (z.polygon.length < MIN_VERTS) return
    const c = this.colourOf(z)
    const on = z.id === this.selected
    const fill = fillMesh(z.polygon, this.h, c, on ? 0.45 : 0.3)
    // the OUTLINE carries the selection, not the fill, because the fill's colour is the data
    const outline = outlineMesh(z.polygon, this.h, on ? SELECTED_OUTLINE : c, 0.5, on ? OUTLINE_SELECTED_PX : OUTLINE_PX)
    fill.userData.zoneId = z.id
    this.group.add(fill, outline)
    this.meshes.set(z.id, { fill, outline })
  }

  private remesh(id: string) {
    const got = this.meshes.get(id)
    if (got) {
      got.fill.geometry.dispose()
      got.outline.geometry.dispose()
      this.group.remove(got.fill, got.outline)
      this.meshes.delete(id)
    }
    const z = this.doc.zones.find((x) => x.id === id)
    if (z) this.addMesh(z)
  }

  /** Colour only — changing a level must not rebuild a kilometre of triangles. */
  private refreshColours() {
    for (const z of this.doc.zones) {
      const got = this.meshes.get(z.id)
      if (!got) continue
      const c = this.colourOf(z)
      const on = z.id === this.selected
      ;(got.fill.material as THREE.MeshBasicMaterial).color.setHex(c)
      ;(got.fill.material as THREE.MeshBasicMaterial).opacity = on ? 0.45 : 0.3
      got.outline.material.color.setHex(on ? SELECTED_OUTLINE : c)
      got.outline.material.linewidth = on ? OUTLINE_SELECTED_PX : OUTLINE_PX
    }
  }

  private refreshHandles() {
    this.handles.clear()
    const z = this.doc.zones.find((x) => x.id === this.selected)
    if (!z || z.polygon.length > 40) return
    z.polygon.forEach(([x, y], i) => {
      const m = handleMesh(SELECTED_OUTLINE)
      m.position.set(x, this.h(x, y) + 0.8, -y)
      m.userData = { vertex: i }
      this.handles.add(m)
    })
  }

  private refreshDraw() {
    this.drawGroup.clear()
    if (!this.draw?.length) return
    for (const [x, y] of this.draw) {
      const m = handleMesh(DRAW_COLOUR, 1.8)
      m.position.set(x, this.h(x, y) + 0.8, -y)
      this.drawGroup.add(m)
    }
    if (this.draw.length >= 2) {
      const pts = this.draw.map(([x, y]) => new THREE.Vector3(x, this.h(x, y) + 0.6, -y))
      const g = new THREE.BufferGeometry().setFromPoints(this.draw.length >= MIN_VERTS ? [...pts, pts[0]] : pts)
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: DRAW_COLOUR, depthTest: false }))
      line.renderOrder = 11
      this.drawGroup.add(line)
    }
  }

  // --- editing ----------------------------------------------------------------------------------

  /** Draw a new outline, or the outline of a zone that is there again. */
  startDraw(again: string | null = null) {
    const level = this.armed
    this.select(null)
    this.armed = level
    this.draw = []
    this.redrawing = again
    this.refreshDraw()
    this.onChange()
  }

  cancelDraw() {
    const again = this.redrawing
    this.draw = this.redrawing = this.armed = null
    this.refreshDraw()
    if (again) this.select(again)
    else this.onChange()
  }

  /** Take back the last corner. */
  private unpoint() {
    this.draw?.pop()
    this.refreshDraw()
    this.onChange()
  }

  closeDraw() {
    if (!this.draw || this.draw.length < MIN_VERTS) return this.cancelDraw()
    const polygon = this.draw
    const old = this.doc.zones.find((z) => z.id === this.redrawing)
    const level = TRAFFIC_LEVELS.find((l) => l.id === this.armed)
    this.draw = this.redrawing = this.armed = null
    this.refreshDraw()
    if (old) {
      old.polygon = polygon
      this.dirty = true
      this.remesh(old.id)
      return this.select(old.id)
    }
    this.add(polygon, level?.density ?? DEFAULT_TRAFFIC.density)
  }

  private add(polygon: [number, number][], density: number) {
    const id = nextId('z', this.doc.zones.map((z) => z.id))
    const zone: Zone = { id, name: `${levelOf(density).label} traffic`, kind: 'traffic', polygon, traffic: { ...DEFAULT_TRAFFIC, density } }
    this.doc.zones.push(zone)
    this.dirty = true
    this.addMesh(zone)
    this.select(id)
  }

  /** Take a level in hand; the next click on a road paints a strip of it. */
  arm(level: string | null) {
    this.armed = level
    this.onChange()
  }

  select(id: string | null) {
    if (id) this.panelTab = 'placed'
    this.selected = id
    this.refreshColours()
    this.refreshHandles()
    this.onChange()
  }

  remove(id: string) {
    this.doc.zones = this.doc.zones.filter((z) => z.id !== id)
    const got = this.meshes.get(id)
    if (got) {
      got.fill.geometry.dispose()
      got.outline.geometry.dispose()
      this.group.remove(got.fill, got.outline)
      this.meshes.delete(id)
    }
    this.dirty = true
    if (this.selected === id) this.select(null)
    else this.onChange()
  }

  /**
   * Turn every zone by the bake's recorded UTM→ENU fit — the button on a frame notice, offered
   * only when the roads showed the file was written in the old frame (store/framecheck.ts).
   */
  moveIntoFrame() {
    if (this.frame?.state !== 'old' || !this.site) return
    const move = this.frame.move
    for (const z of this.doc.zones) z.polygon = z.polygon.map((p) => move(p).map((v) => Math.round(v * 10) / 10) as [number, number])
    this.doc.frame = frameOf(this.site.manifest)
    this.frame = { state: 'stamped' }
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  /** A zone's outline, for the editor's hover ring. */
  outline(id: string): [number, number][] | null {
    return this.doc.zones.find((z) => z.id === id)?.polygon ?? null
  }

  /** Name and anchor of every zone, for the active mode's labels. */
  labels(): { id: string; text: string; at: [number, number] }[] {
    return this.doc.zones.filter((z) => z.polygon.length >= MIN_VERTS).map((z) => ({ id: z.id, text: z.name, at: labelAt(z.polygon) }))
  }

  // --- input, delegated from main ---------------------------------------------------------------

  /** What is here, without taking the click — see `areas.pick`. */
  pick(pt: { x: number; y: number }): { id: string; size: number } | null {
    const hits = this.doc.zones
      .filter((z) => inside(z.polygon, pt.x, pt.y))
      .sort((a, b) => areaOf(a.polygon) - areaOf(b.polygon))
    return hits[0] ? { id: hits[0].id, size: areaOf(hits[0].polygon) } : null
  }

  get busy(): boolean {
    return !!this.draw || !!this.armed
  }

  click(pt: { x: number; y: number } | null) {
    if (this.armed && !this.draw) {
      if (pt && !this.dropAt(pt, this.armed)) toast('No road close enough there. Click on or beside a road.', 'warn')
      return
    }
    if (this.draw) {
      if (!pt) return
      const first = this.draw[0]
      if (this.draw.length >= MIN_VERTS && first && Math.hypot(pt.x - first[0], pt.y - first[1]) < 8) return this.closeDraw()
      this.draw.push([Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10])
      this.refreshDraw()
      this.onChange()
      return
    }
    if (!pt) return this.select(null)
    const hits = this.doc.zones.filter((z) => inside(z.polygon, pt.x, pt.y)).sort((a, b) => areaOf(a.polygon) - areaOf(b.polygon))
    this.select(hits[0]?.id ?? null)
  }

  grab(ray: THREE.Raycaster): boolean {
    if (this.draw) return false
    const hit = ray.intersectObjects(this.handles.children, false)[0]
    this.grabbed = hit ? (hit.object.userData.vertex as number) : -1
    return this.grabbed >= 0
  }

  dragTo(pt: { x: number; y: number } | null) {
    if (this.grabbed < 0 || !pt) return
    const z = this.doc.zones.find((x) => x.id === this.selected)
    if (!z) return
    z.polygon[this.grabbed] = [Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10]
    const m = this.handles.children[this.grabbed]
    if (m) m.position.set(pt.x, this.h(pt.x, pt.y) + 0.8, -pt.y)
    this.dirty = true
    this.onChange(false)
  }

  drop() {
    if (this.grabbed < 0) return
    this.grabbed = -1
    if (this.selected) this.remesh(this.selected)
    this.onChange()
  }

  key(e: KeyboardEvent): boolean {
    const del = e.key === 'Delete' || e.key === 'Backspace'
    if (this.draw) {
      if (e.key === 'Escape') this.cancelDraw()
      else if (e.key === 'Enter') this.closeDraw()
      else if (del) this.unpoint()
      else return false
      return true
    }
    if (e.key === 'Escape' && this.armed) { this.arm(null); return true }
    if (e.key === 'Escape' && this.selected) { this.select(null); return true }
    if (del && this.selected) { this.remove(this.selected); return true }
    return false
  }

  async save(): Promise<string> {
    if (this.site) this.doc.frame = frameOf(this.site.manifest)
    const report = validateZones(this.doc)
    if (report.errors.length) throw new Error(report.errors[0])
    await saveZones(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    return `${this.doc.zones.length} traffic zone${this.doc.zones.length === 1 ? '' : 's'}`
  }

  // --- the panel --------------------------------------------------------------------------------

  panel(root: HTMLElement, go: (z: Zone) => void) {
    root.replaceChildren()
    const notice = frameNotice(this.frame, () => this.moveIntoFrame())
    if (notice) root.append(notice)
    if (this.draw) {
      const n = this.draw.length
      root.append(doing(n < MIN_VERTS ? `Click the ground around the road to mark the corners. ${n} so far, 3 needed.` : `${n} corners. Click the first one again to finish.`,
        button({ label: 'Finish', variant: 'primary', key: 'Enter', small: true, disabled: n < MIN_VERTS, onClick: () => this.closeDraw() }),
        button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.cancelDraw() })))
    } else if (this.armed) root.append(doing(`Click a road to make a stretch of it ${TRAFFIC_LEVELS.find((l) => l.id === this.armed)?.label.toLowerCase()}.`, button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.arm(null) })))
    paneTabs(root, [{ id: 'levels', label: 'Add' }, { id: 'placed', label: `Zones (${this.doc.zones.length})` }], this.panelTab, (id) => {
      this.panelTab = id as 'levels' | 'placed'
      this.onChange()
    })
    if (this.panelTab === 'levels') this.levelsTab(root)
    else this.placedTab(root, go)
  }

  panelTab: 'levels' | 'placed' = 'levels'

  /**
   * A traffic level put on a road: a zone hugging that road for two hundred metres either way, at
   * that level. Rich: *"just painting a strip of road like google maps."*
   */
  dropAt(pt: { x: number; y: number }, levelId: string): boolean {
    const level = TRAFFIC_LEVELS.find((l) => l.id === levelId)
    if (!level || !this.site) return false
    const polygon = roadStrip(this.site.chains(), pt, 200)
    if (!polygon) return false
    this.armed = null
    this.add(polygon, level.density)
    return true
  }

  private levelsTab(root: HTMLElement) {
    root.append(el('p', 'panel-hint', 'A world has no traffic until you put some on its roads. Drag a level onto a road, or click it and then the road: it covers 200 m each way.'))
    const palette = el('div', 'palette one')
    for (const l of TRAFFIC_LEVELS) {
      palette.append(dragChip({ mode: 'traffic', id: l.id, label: l.label, note: l.note, colour: l.colour, on: this.armed === l.id, onClick: () => this.arm(this.armed === l.id ? null : l.id) }))
    }
    root.append(palette, button({ label: 'Draw an outline', icon: 'pencil-square', key: 'N', title: 'For a junction, or many roads at once', disabled: !!this.draw, onClick: () => this.startDraw() }))
  }

  private placedTab(root: HTMLElement, go: (z: Zone) => void) {
    if (!this.doc.zones.length) {
      return void root.append(nothingYet({ icon: 'map', title: 'No traffic yet', text: 'Every road in this world is empty until a zone says otherwise.', add: 'Add traffic', onAdd: () => { this.panelTab = 'levels'; this.onChange() } }))
    }
    root.append(thingList({
      items: this.doc.zones.map((z) => ({ id: z.id, name: z.name, sub: `${levelsOf(z.traffic ?? DEFAULT_TRAFFIC)} · ${sizeOf(z)}`, colour: trafficColour(z.traffic?.density ?? 0) })),
      selected: this.selected,
      noun: 'zones',
      onPick: (id) => this.select(id),
      onGo: (id) => { const z = this.doc.zones.find((x) => x.id === id); if (z) go(z) },
      detail: (id) => this.detail(this.doc.zones.find((x) => x.id === id)!),
    }))
  }

  private detail(z: Zone): HTMLElement {
    const t = (z.traffic ??= { ...DEFAULT_TRAFFIC })
    const det = el('div', 'detail')
    det.append(nameField(z.name, (v) => { z.name = v; this.dirty = true; this.onChange(false) }))
    if (!this.onARoad(z)) det.append(callout('No road runs through this zone, so it does nothing. Drag its corners over a road, or draw it again.', 'warn'))

    /*
     * THE SCALE, AS FIVE SWATCHES. Clear through jammed, in the colours everybody already reads.
     * Clicking one sets the density; the polygon on the map changes colour under the cursor,
     * which is the fastest possible answer to "what does this do".
     */
    det.append(this.swatches(t.densityMax === undefined ? 'How busy' : 'At its quietest', t.density, (d) => {
      t.density = d
      if (t.densityMax !== undefined && t.densityMax < d) t.densityMax = d
      this.dirty = true
      this.refreshColours()
      this.onChange()
    }))
    // THE SWING. Off by default: "always jammed" is simpler to author, and what most zones want.
    if (t.densityMax !== undefined) {
      det.append(this.swatches('At its busiest', t.densityMax, (d) => {
        t.densityMax = Math.max(t.density, d)
        this.dirty = true
        this.onChange()
      }))
    }
    det.append(toggle({
      label: 'Different every time', note: 'Somewhere between two levels, chosen when the world starts.', value: t.densityMax !== undefined,
      onChange: (on) => {
        if (on) t.densityMax = Math.min(1, t.density + 0.3)
        else delete t.densityMax
        this.dirty = true
        this.onChange()
      },
    }))
    const said = el('p', 'panel-hint')
    const say = () => { said.textContent = describeTraffic(t) }
    const set = (fn: () => void) => { fn(); this.dirty = true; say(); this.onChange(false) }
    det.append(
      slider('Drivers who stop at red', t.obeyRate ?? 0.97, 0, 1, 0.01, 0.97, 'Lower makes every junction a risk', (v) => set(() => { t.obeyRate = v }), { percent: true }),
      slider('Speed, of the limit', t.speedFactor ?? 1, 0.4, 1.6, 0.01, 1, 'Above 100% nobody keeps to the limit', (v) => set(() => { t.speedFactor = v }), { percent: true }),
      said,
      thingActions({ what: 'zone', onRemove: () => this.remove(z.id) },
        button({ label: 'Draw again', icon: 'pencil-square', small: true, title: 'Draw its outline again, keeping how busy it is', onClick: () => this.startDraw(z.id) })),
    )
    say()
    return det
  }

  /** Does any road run through it? A zone beside the road saves perfectly and does nothing. */
  private onARoad(z: Zone): boolean {
    const chains = this.site?.chains() ?? []
    // a whole city's roads are too many to walk for a hint
    if (!chains.length || chains.reduce((n, c) => n + c.length_m, 0) > 1_000_000) return true
    const xs = z.polygon.map((p) => p[0]), ys = z.polygon.map((p) => p[1])
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const step = Math.max(2, Math.min(20, Math.min(x1 - x0, y1 - y0) / 3))
    for (const c of chains) {
      for (let s = 0; s <= c.length_m; s += step) {
        const p = c.at(s).pos
        if (p.x >= x0 && p.x <= x1 && -p.z >= y0 && -p.z <= y1 && inside(z.polygon, p.x, -p.z)) return true
      }
    }
    return false
  }

  /** The five-level colour scale as clickable swatches. */
  private swatches(label: string, value: number, pick: (density: number) => void): HTMLElement {
    const wrap = el('div', 'field stack')
    wrap.append(el('span', 'field-label', label))
    const row = el('div', 'swatches')
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', label)
    for (const level of TRAFFIC_LEVELS) {
      const on = levelOf(value).id === level.id
      const b = el('button', on ? 'swatch on' : 'swatch', level.label)
      b.type = 'button'
      b.setAttribute('aria-pressed', String(on))
      b.style.setProperty('--key', level.colour)
      b.title = level.note
      b.onclick = () => pick(level.density)
      row.append(b)
    }
    wrap.append(row)
    return wrap
  }
}

const levelsOf = (t: TrafficZone) => (t.densityMax !== undefined && levelOf(t.densityMax).id !== levelOf(t.density).id ? `${levelOf(t.density).label} to ${levelOf(t.densityMax).label.toLowerCase()}` : levelOf(t.density).label)
