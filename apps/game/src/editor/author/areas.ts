// Adjustment areas: draw a polygon on the ground, then say what the data got wrong inside it.
//
// The viewer infers everything from measurement — canopy height from lidar returns, surface class
// from a vote over reflectance, ground from the DEM — and measurement is wrong in stretches. An
// area is a local override with a neutral default, so "the trees along here came out as stubs"
// is a polygon and one slider rather than a special case in the bake.
//
// What is authored here is x/y only. Height is never stored: the polygon is draped at draw time
// and re-draped whenever the terrain under it changes, so a re-bake cannot leave an area floating.
import * as THREE from 'three'
import { fillMesh, handleMesh, outlineMesh, OUTLINE_PX, OUTLINE_SELECTED_PX, type HeightAt } from '../view/drape'
import type { Line2 } from 'three/addons/lines/Line2.js'
import { frameNotice, guardFrame } from '../store/frameguard'
import type { FrameVerdict } from '../store/framecheck'
import { labelAt } from '../view/labels'
import { areaOf, frameOf, inside, loadAdjustments, nextId, saveAdjustments, CROP_FIELDS, NEUTRAL, PICKERS, SLIDERS, type Adjust, type AdjustGroup, type Adjustments, type Area } from '../store/schema'
import type { Site } from '../../world/scene'
import { bearingOf, nearestStation, normDeg } from './roadband'
import { bodyOf, button, css, doing, dragChip, el, group, nameField, nothingYet, numberField, paneTabs, select, slider, thingActions, thingList } from './ui'

const COLOR = { idle: 0x5c93c4, edited: 0xffdc00, selected: 0x2ee6c0, draw: 0xff8a2b }
const MIN_VERTS = 3

const isNeutral = (a: Adjust) => (Object.keys(NEUTRAL) as (keyof Adjust)[]).every((k) => a[k] === NEUTRAL[k])

const SQUARES = [{ id: 'square-small', m: 30, note: 'One house' }, { id: 'square', m: 80, note: 'A clearing' }, { id: 'square-large', m: 200, note: 'A wood' }]

/** A polygon's size in words a person uses: a garden in square metres, a field in hectares. */
export function sizeOf(o: { polygon: [number, number][] }): string {
  const m2 = Math.abs(areaOf(o.polygon))
  return m2 < 10_000 ? `${Math.round(m2).toLocaleString()} m²` : `${(m2 / 10_000).toFixed(1)} ha`
}

const changesOf = (a: Adjust) => {
  const n = (Object.keys(NEUTRAL) as (keyof Adjust)[]).filter((k) => k !== 'row_heading_deg' && k !== 'row_spacing_m' && a[k] !== NEUTRAL[k]).length
  return n ? `${n} change${n === 1 ? '' : 's'}` : 'nothing changed'
}

export class AreaMode {
  group = new THREE.Group()
  doc: Adjustments = { version: 1, areas: [] }
  dirty = false
  selected: string | null = null

  private slug = ''
  private h: HeightAt = () => 0
  /** only for road-band-frame defaults (the crop-row heading); areas themselves are site-frame */
  private site: Site | null = null
  private meshes = new Map<string, { fill: THREE.Mesh; outline: Line2 }>()
  private handles = new THREE.Group()
  private draw: [number, number][] | null = null
  /** the area whose outline is being drawn again, rather than a new one */
  private redrawing: string | null = null
  /** a square in hand, waiting for the click that says where */
  armed: string | null = null
  private drawGroup = new THREE.Group()
  private grabbed = -1
  /** what the roads say about this file's frame — see store/framecheck.ts */
  frame: FrameVerdict | null = null
  /** `false` = only a value changed; the panel must not be rebuilt under the pointer. */
  private onChange: (structural?: boolean) => void

  constructor(onChange: (structural?: boolean) => void) {
    this.group.name = 'areas'
    this.group.add(this.handles, this.drawGroup)
    // the bridges in an area are built again as it changes, a moment after the last change
    this.onChange = (structural) => { this.tellBridges(); onChange(structural) }
  }

  private told = 0
  private lastTold = ''
  private tellBridges() {
    clearTimeout(this.told)
    this.told = window.setTimeout(() => {
      const say = this.doc.areas.map((a) => [a.polygon, a.adjust.bridge, a.adjust.bridge_rail, a.adjust.bridge_pier, a.adjust.bridge_colour, a.adjust.bridge_span_m]), now = JSON.stringify(say)
      if (now === this.lastTold) return
      this.lastTold = now
      this.site?.bridges?.tell({ areas: this.doc.areas.map((a) => ({ ...a, polygon: [...a.polygon], adjust: { ...a.adjust } })) })
    }, 350)
  }

  async load(slug: string, h: HeightAt, site: Site | null = null) {
    this.slug = slug
    this.h = h
    this.site = site
    this.doc = { version: 1, areas: [] } // never the last world's, whatever happens to the read
    this.selected = null
    this.restore(await loadAdjustments(slug))
    this.dirty = false
  }

  /** Show this document instead: what was read, or a step undone. */
  restore(doc: Adjustments) {
    this.doc = doc
    this.frame = this.site ? guardFrame(doc, this.site, { polygons: doc.areas.map((a) => ({ id: a.id, ring: a.polygon })), points: [] }, 'areas') : null
    if (!doc.areas.some((a) => a.id === this.selected)) this.selected = null
    this.draw = this.redrawing = this.armed = null
    this.refreshDraw()
    this.rebuild()
  }

  get drawing() {
    return this.draw !== null
  }

  /**
   * The vertices of the draw in progress, for a probe to measure against.
   *
   * Exposed because "a vertex was added" is not the question — it passes just as happily on a
   * vertex a hundred metres from the click, which is precisely the bug this was added for. The
   * only useful check compares WHERE it landed with where the cursor was.
   */
  drawPoints(): [number, number][] | null {
    return this.draw ? this.draw.map(([x, y]) => [x, y]) : null
  }

  // --- geometry ------------------------------------------------------------------------------
  private colorFor(a: Area) {
    if (a.id === this.selected) return COLOR.selected
    return isNeutral(a.adjust) ? COLOR.idle : COLOR.edited
  }

  private rebuild() {
    for (const { fill, outline } of this.meshes.values()) {
      fill.geometry.dispose()
      outline.geometry.dispose()
      this.group.remove(fill, outline)
    }
    this.meshes.clear()
    for (const a of this.doc.areas) this.addMesh(a)
    this.refreshHandles()
  }

  private addMesh(a: Area) {
    if (a.polygon.length < MIN_VERTS) return
    const c = this.colorFor(a)
    const fill = fillMesh(a.polygon, this.h, c, a.id === this.selected ? 0.3 : 0.16)
    const outline = outlineMesh(a.polygon, this.h, c, 0.5, a.id === this.selected ? OUTLINE_SELECTED_PX : OUTLINE_PX)
    fill.userData.areaId = a.id
    this.group.add(fill, outline)
    this.meshes.set(a.id, { fill, outline })
  }

  private remesh(id: string) {
    const got = this.meshes.get(id)
    if (got) {
      got.fill.geometry.dispose()
      got.outline.geometry.dispose()
      this.group.remove(got.fill, got.outline)
      this.meshes.delete(id)
    }
    const a = this.doc.areas.find((x) => x.id === id)
    if (a) this.addMesh(a)
  }

  /** Colour only — a slider move must not rebuild a 4 km band's triangles. */
  private refreshColors() {
    for (const a of this.doc.areas) {
      const got = this.meshes.get(a.id)
      if (!got) continue
      const c = this.colorFor(a)
      ;(got.fill.material as THREE.MeshBasicMaterial).color.setHex(c)
      ;(got.fill.material as THREE.MeshBasicMaterial).opacity = a.id === this.selected ? 0.3 : 0.16
      got.outline.material.color.setHex(c)
      got.outline.material.linewidth = a.id === this.selected ? OUTLINE_SELECTED_PX : OUTLINE_PX
    }
  }

  private refreshHandles() {
    this.handles.clear()
    const a = this.doc.areas.find((x) => x.id === this.selected)
    if (!a) return
    // a 4 km seeded band has 128 vertices; grabbing one of those is authoring, grabbing a hundred
    // is a mess — so handles only appear on polygons small enough to be worth nudging by hand
    if (a.polygon.length > 40) return
    a.polygon.forEach(([x, y], i) => {
      const m = handleMesh(COLOR.selected)
      m.position.set(x, this.h(x, y) + 0.8, -y)
      m.userData = { vertex: i }
      this.handles.add(m)
    })
  }

  private refreshDraw() {
    this.drawGroup.clear()
    if (!this.draw?.length) return
    for (const [x, y] of this.draw) {
      const m = handleMesh(COLOR.draw, 1.8)
      m.position.set(x, this.h(x, y) + 0.8, -y)
      this.drawGroup.add(m)
    }
    if (this.draw.length >= 2) {
      const pts = this.draw.map(([x, y]) => new THREE.Vector3(x, this.h(x, y) + 0.6, -y))
      const g = new THREE.BufferGeometry().setFromPoints(this.draw.length >= MIN_VERTS ? [...pts, pts[0]] : pts)
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLOR.draw, depthTest: false }))
      line.renderOrder = 11
      this.drawGroup.add(line)
    }
  }

  // --- editing -------------------------------------------------------------------------------
  /** Draw a new outline, or the outline of an area that is there again. */
  startDraw(again: string | null = null) {
    this.armed = null
    this.select(null)
    this.draw = []
    this.redrawing = again
    this.refreshDraw()
    this.onChange()
  }

  cancelDraw() {
    const again = this.redrawing
    this.draw = this.redrawing = null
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
    const old = this.doc.areas.find((a) => a.id === this.redrawing)
    this.draw = this.redrawing = null
    this.refreshDraw()
    if (old) {
      old.polygon = polygon
      this.dirty = true
      this.remesh(old.id)
      return this.select(old.id)
    }
    this.add(polygon)
  }

  private add(polygon: [number, number][]) {
    const id = nextId('a', this.doc.areas.map((a) => a.id))
    const area: Area = { id, name: `Area ${this.doc.areas.length + 1}`, polygon, adjust: { ...NEUTRAL } }
    this.doc.areas.push(area)
    this.dirty = true
    this.addMesh(area)
    this.select(id)
  }

  /** Take a square in hand; the next click on the ground puts it down. */
  arm(square: string | null) {
    this.armed = square
    this.onChange()
  }

  select(id: string | null) {
    if (id) this.panelTab = 'placed'
    this.selected = id
    this.refreshColors()
    this.refreshHandles()
    this.onChange()
  }

  remove(id: string) {
    this.doc.areas = this.doc.areas.filter((a) => a.id !== id)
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

  // --- input, delegated from main -------------------------------------------------------------
  /** A click on the ground: add a draw vertex, or select whatever polygon is under it. */
  /**
   * What is here, without selecting it — for the editor's cross-mode picking.
   *
   * Rich, 2026-09-29: *"would love to be able to click anything from the editor and have it
   * highlighted in the place editor on the right."* That needs every mode to be able to answer
   * "is one of mine under this point" WITHOUT taking the click, so the editor can ask them all and
   * then decide which one wins.
   *
   * `size` is how big the thing is, so the smallest wins when several overlap — the same rule each
   * mode already uses inside itself.
   */
  pick(pt: { x: number; y: number }): { id: string; size: number } | null {
    const hits = this.doc.areas
      .filter((a) => inside(a.polygon, pt.x, pt.y))
      .sort((p, q) => areaOf(p.polygon) - areaOf(q.polygon))
    return hits[0] ? { id: hits[0].id, size: areaOf(hits[0].polygon) } : null
  }

  /** Turn every area by the bake's recorded UTM→ENU fit — a frame notice's button (store/framecheck.ts). */
  moveIntoFrame() {
    if (this.frame?.state !== 'old' || !this.site) return
    const move = this.frame.move
    for (const a of this.doc.areas) a.polygon = a.polygon.map((p) => move(p).map((v) => Math.round(v * 10) / 10) as [number, number])
    this.doc.frame = frameOf(this.site.manifest)
    this.frame = { state: 'stamped' }
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  /** An area's outline, for the editor's hover ring. */
  outline(id: string): [number, number][] | null {
    return this.doc.areas.find((a) => a.id === id)?.polygon ?? null
  }

  /** Name and anchor of every area, for the active mode's labels. */
  labels(): { id: string; text: string; at: [number, number] }[] {
    return this.doc.areas.filter((a) => a.polygon.length >= MIN_VERTS).map((a) => ({ id: a.id, text: a.name, at: labelAt(a.polygon) }))
  }

  /** Is this tool in the middle of something? Then the click is its own. */
  get busy(): boolean {
    return !!this.draw || !!this.armed
  }

  click(pt: { x: number; y: number } | null) {
    if (this.armed) {
      if (pt) this.dropAt(pt, this.armed)
      return
    }
    if (this.draw) {
      if (!pt) return
      // clicking the first vertex again closes the ring, like every polygon tool ever
      const first = this.draw[0]
      if (this.draw.length >= MIN_VERTS && first && Math.hypot(pt.x - first[0], pt.y - first[1]) < 8) return this.closeDraw()
      this.draw.push([Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10])
      this.refreshDraw()
      this.onChange()
      return
    }
    if (!pt) return this.select(null)
    // smallest area wins, so a structure handle inside a long surface band is still reachable
    const hits = this.doc.areas.filter((a) => inside(a.polygon, pt.x, pt.y)).sort((p, q) => areaOf(p.polygon) - areaOf(q.polygon))
    this.select(hits[0]?.id ?? null)
  }

  /** Did the pointer land on a vertex handle? If so we take the drag and orbit stands down. */
  grab(ray: THREE.Raycaster): boolean {
    if (this.draw) return false
    const hit = ray.intersectObjects(this.handles.children, false)[0]
    this.grabbed = hit ? (hit.object.userData.vertex as number) : -1
    return this.grabbed >= 0
  }

  dragTo(pt: { x: number; y: number } | null) {
    if (this.grabbed < 0 || !pt) return
    const a = this.doc.areas.find((x) => x.id === this.selected)
    if (!a) return
    a.polygon[this.grabbed] = [Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10]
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
    // stamp the frame we authored in, so the next frame change is loud rather than silent
    if (this.site) this.doc.frame = frameOf(this.site.manifest)
    await saveAdjustments(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    return `${this.doc.areas.length} area${this.doc.areas.length === 1 ? '' : 's'}`
  }

  // --- panel ------------------------------------------------------------------------------------
  panel(root: HTMLElement, go: (a: Area) => void) {
    root.replaceChildren()
    const notice = frameNotice(this.frame, () => this.moveIntoFrame())
    if (notice) root.append(notice)
    if (this.draw) {
      const n = this.draw.length
      root.append(doing(n < MIN_VERTS ? `Click the ground to mark the corners. ${n} so far, 3 needed.` : `${n} corners. Click the first one again to finish.`,
        button({ label: 'Finish', variant: 'primary', key: 'Enter', small: true, disabled: n < MIN_VERTS, onClick: () => this.closeDraw() }),
        button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.cancelDraw() })))
    } else if (this.armed) root.append(doing('Click the ground to put the square there.', button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.arm(null) })))
    paneTabs(root, [{ id: 'draw', label: 'Add' }, { id: 'placed', label: `Areas (${this.doc.areas.length})` }], this.panelTab, (id) => {
      this.panelTab = id as 'draw' | 'placed'
      this.onChange()
    })
    if (this.panelTab === 'draw') this.drawTab(root)
    else this.placedTab(root, go)
  }

  panelTab: 'draw' | 'placed' = 'draw'

  /** A square of that size, dropped or clicked onto the ground. */
  dropAt(pt: { x: number; y: number }, what: string): boolean {
    const size = SQUARES.find((q) => q.id === what)?.m ?? 80
    const h = size / 2
    this.armed = null
    this.add([[pt.x - h, pt.y - h], [pt.x + h, pt.y - h], [pt.x + h, pt.y + h], [pt.x - h, pt.y + h]].map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)] as [number, number]))
    return true
  }

  private drawTab(root: HTMLElement) {
    root.append(el('p', 'panel-hint', 'Change the trees, grass, ground or road inside one part of the world. Mark the part first; what to change comes after.'))
    root.append(button({ label: 'Draw an outline', icon: 'pencil-square', variant: this.draw ? 'default' : 'primary', key: 'N', disabled: !!this.draw, onClick: () => this.startDraw() }))
    const g = group('Or start with a square', { note: 'Drag one onto the ground, or click it and then the ground.' })
    const palette = el('div', 'palette')
    for (const q of SQUARES) palette.append(dragChip({ mode: 'areas', id: q.id, label: `${q.m} m`, note: q.note, on: this.armed === q.id, onClick: () => this.arm(this.armed === q.id ? null : q.id) }))
    bodyOf(g).append(palette)
    root.append(g)
  }

  private placedTab(root: HTMLElement, go: (a: Area) => void) {
    if (!this.doc.areas.length) {
      return void root.append(nothingYet({ icon: 'pencil-square', title: 'No areas yet', text: 'The whole world is as it was measured.', add: 'Draw an area', onAdd: () => { this.panelTab = 'draw'; this.startDraw() } }))
    }
    root.append(thingList({
      items: this.doc.areas.map((a) => ({ id: a.id, name: a.name, sub: `${sizeOf(a)} · ${changesOf(a.adjust)}`, colour: css(isNeutral(a.adjust) ? COLOR.idle : COLOR.edited) })),
      selected: this.selected,
      noun: 'areas',
      onPick: (id) => this.select(id),
      onGo: (id) => { const a = this.doc.areas.find((x) => x.id === id); if (a) go(a) },
      detail: (id) => this.detail(this.doc.areas.find((x) => x.id === id)!),
    }))
  }

  private detail(a: Area): HTMLElement {
    const det = el('div', 'detail')
    det.append(nameField(a.name, (v) => { a.name = v; this.dirty = true; this.onChange(false) }))
    const touched = () => { this.dirty = true; this.refreshColors(); this.onChange(false) }
    for (const [id, title] of [['trees', 'Trees'], ['grass', 'Grass'], ['ground', 'Ground and fields'], ['road', 'Road'], ['bridge', 'Bridges'], ['stream', 'Streams']] as [AdjustGroup, string][]) {
      const knobs = SLIDERS.filter((k) => k.group === id)
      const picks = PICKERS.filter((k) => k.group === id && (k.key !== 'crop' || a.adjust.cover === 'crop'))
      const n = [...knobs, ...picks].filter((k) => a.adjust[k.key] !== NEUTRAL[k.key]).length
      // open what is changed already, and the trees, which is what most areas are for
      const g = group(n ? `${title} (${n} changed)` : title, { collapsed: !n && id !== 'trees' })
      const body = bodyOf(g)
      for (const k of knobs) {
        body.append(slider(k.label, a.adjust[k.key] as number, k.min, k.max, k.step, NEUTRAL[k.key] as number, k.note, (v) => { (a.adjust[k.key] as number) = v; touched() }, { unit: k.unit, percent: k.percent }))
      }
      for (const k of picks) {
        body.append(select<string>({
          label: k.label, note: k.note || undefined, value: (a.adjust[k.key] as string | null) ?? '',
          options: [{ value: '', label: 'As measured' }, ...k.options],
          onChange: (v) => {
            ;(a.adjust[k.key] as string | null) = v || null
            // Picking a crop gives the rows a direction — the road's, because fields here are ploughed
            // along it — but only while the heading is still the neutral 0, so a typed one survives.
            if (k.key === 'cover' && v === 'crop' && a.adjust.row_heading_deg === 0) a.adjust.row_heading_deg = this.roadHeadingAt(a)
            if (k.key === 'cover' && v !== 'crop') a.adjust.crop = null
            this.dirty = true
            this.refreshColors()
            this.onChange(k.key === 'cover')
          },
        }))
      }
      if (id === 'ground' && a.adjust.cover === 'crop') {
        for (const f of CROP_FIELDS) body.append(numberField({ label: f.label, note: f.note, step: f.step, value: a.adjust[f.key] as number, onSet: (v) => { (a.adjust[f.key] as number) = v ?? 0; touched() } }))
      }
      det.append(g)
    }
    det.append(thingActions({ what: 'area', onRemove: () => this.remove(a.id) },
      button({ label: 'Draw again', icon: 'pencil-square', small: true, title: 'Draw its outline again, keeping what it changes', onClick: () => this.startDraw(a.id) }),
      button({ label: 'Reset', icon: 'arrow-path', small: true, title: 'Put everything in this area back as it was measured', disabled: isNeutral(a.adjust), onClick: () => { a.adjust = { ...NEUTRAL }; this.dirty = true; this.refreshColors(); this.onChange() } })))
    return det
  }

  private roadHeadingAt(a: Area): number {
    if (!this.site) return 0
    let x = 0, y = 0
    for (const [px, py] of a.polygon) { x += px; y += py }
    const st = nearestStation(this.site, x / a.polygon.length, y / a.polygon.length)
    return Math.round(normDeg(bearingOf(st.dir)))
  }

}
