// Authored structures: what the road does where the lidar could not tell.
//
// Bowie's horse bridge is the case that made this mode: a covered bridleway crosses Race Track
// Road at s≈2351, the 2014 lidar under it is junk, and OSM knows only that something crosses.
// Nothing measured will ever produce a dark timber box over the road there — a human has to say
// "a bridge, here, this high" — so this mode authors INTERVALS on the spine, not polygons: an
// along-track [s_start, s_end] and a kind. Along-track metres survive a re-bake that moves the
// centreline sideways; an x/y footprint would leave the bridge beside the road.
//
// Everything drawn here goes through the viewer's own `buildBridges` (src/structures.ts), so the
// bridge the editor shows is the bridge the game shows — same fit, same abutments, same slab
// stand-in when the asset has no model yet. `flatten` cannot be previewed live: the viewer applies
// it to the spline before the scene is built, so its ribbon marks the interval and the grade
// changes on the next reload.
import * as THREE from 'three'
import { pavedWidth } from '../../world/props'
import type { Site } from '../../world/scene'
import { buildBridges } from '../../world/structures'
import type { CatalogEntry as ViewerCatalogEntry } from '../../world/placements'
import type { Catalog, CatalogEntry } from './catalog'
import { handleMesh } from '../view/drape'
import { loadStructures, nextId, saveStructures, STRUCTURE_KINDS, isBridgeType, isLevelOrder, type StructureItem, type StructureKind, type Structures } from '../store/schema'
import { button, css, doing, dragChip, el, nameField, nothingYet, numberField, pair, paneTabs, select, thingActions, thingList } from './ui'
import { callout } from '../../ui/controls'
import { RoadBridges } from './roadbridges'

const COLOR: Record<StructureKind, number> = { bridge_over: 0xd98c3f, flatten: 0xffdc00, suppress: 0xe2564f }
const SELECT = 0x2ee6c0
const PICK = 0xff8a2b
const STEP = 2 // m between spine samples, for the station table and the ribbons
const DEFAULT_CLEARANCE = 4.5
const SPAN_MARGIN = 6 // m added to the paved width for a default span: verge and abutment each side

export class StructureMode {
  group = new THREE.Group()
  doc: Structures = { version: 1, items: [] }
  dirty = false
  selected: string | null = null
  catalog: Catalog = { assets: [] }

  private slug = ''
  private site: Site | null = null
  /** spine samples every STEP m, world frame — the click snaps to the nearest of these */
  private table: { s: number; x: number; z: number }[] = []
  private ribbons = new Map<string, THREE.Mesh>()
  private bridges = new Map<string, THREE.Group>()
  /** build serial per bridge: a slow model load must not land on top of a newer rebuild */
  private builds = new Map<string, number>()
  private handles = new THREE.Group()
  private pickGroup = new THREE.Group()
  /** picking an interval: null = not picking, `{ s0: null }` = waiting for the first click */
  private picker: { s0: number | null; kind: StructureKind } | null = null
  private grabbed: 'start' | 'end' | null = null
  /** the bridges the map already has, and what kind each is */
  readonly kinds: RoadBridges
  /** `false` = only a value changed; the panel must not be rebuilt under the pointer. */
  private onChange: (structural?: boolean) => void
  /** the panel's live readout while picking: "s 2351.5 · paved 9.1 m" */
  private hover: HTMLElement | null = null

  constructor(onChange: (structural?: boolean) => void) {
    this.group.name = 'authored-structures'
    this.group.add(this.handles, this.pickGroup)
    this.onChange = onChange
    this.kinds = new RoadBridges({ doc: () => this.doc, changed: (structural) => { this.dirty = true; this.onChange(structural) }, redraw: () => this.onChange() })
  }

  /** the intervals of the main road; the kinds of bridges are `kinds`' */
  private get along(): StructureItem[] { return this.doc.items.filter((i): i is StructureItem => !isBridgeType(i) && !isLevelOrder(i)) }

  async load(slug: string, site: Site, catalog: Catalog) {
    this.slug = slug
    this.site = site
    this.catalog = catalog
    this.kinds.site = site
    this.kinds.selected = null
    this.selected = null
    this.grabbed = null
    this.doc = { version: 1, items: [] } // never the last world's, whatever happens to the read
    this.table = []
    const len = site.manifest.spine.length_m
    for (let s = 0; s <= len + 1e-6; s += STEP) {
      const p = site.spineAt(Math.min(s, len)).pos
      this.table.push({ s: Math.min(s, len), x: p.x, z: p.z })
    }
    await this.restore(await loadStructures(slug))
    this.dirty = false
  }

  /** Show this document instead: what was read, or a step undone. */
  async restore(doc: Structures) {
    this.doc = doc
    this.picker = null
    this.kinds.show()
    if (!doc.items.some((i) => i.id === this.selected)) this.selected = null
    await this.rebuild()
  }

  get picking() {
    return this.picker !== null
  }

  // --- the spine -------------------------------------------------------------------------------
  /**
   * Snap a ground point to the spine: the along-track s of the nearest point on it, and how far
   * the click was from the centreline (signed, left of travel positive — the manifest's convention).
   * Nearest sample first, then the exact foot on the segment either side of it.
   */
  nearest(x: number, y: number): { s: number; lateral: number } {
    const z = -y
    let bi = 0
    let bd = Infinity
    for (let i = 0; i < this.table.length; i++) {
      const t = this.table[i]
      const d = (t.x - x) ** 2 + (t.z - z) ** 2
      if (d < bd) {
        bd = d
        bi = i
      }
    }
    let best = { s: this.table[bi]?.s ?? 0, lateral: Math.sqrt(bd) }
    for (const j of [bi - 1, bi + 1]) {
      const a = this.table[bi], b = this.table[j]
      if (!a || !b) continue
      const dx = b.x - a.x, dz = b.z - a.z
      const L2 = dx * dx + dz * dz
      if (L2 < 1e-9) continue
      const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2))
      const fx = a.x + dx * u, fz = a.z + dz * u
      const d = Math.hypot(x - fx, z - fz)
      if (d < best.lateral) {
        // sign: which side of the travel direction the click is on (left positive)
        const cross = dx * (z - fz) - dz * (x - fx)
        best = { s: a.s + (b.s - a.s) * u, lateral: d * (cross > 0 ? 1 : -1) }
      }
    }
    return { s: Math.round(best.s * 10) / 10, lateral: best.lateral }
  }

  /**
   * Paved width at station s, from the same OSM tags the viewer paves from (scene.ts::lanesAt /
   * twoWayAt — replicated, because `Site` does not expose them). A two-way road carries an outer
   * shoulder each side; a one-way carriageway an inner one on the median side.
   */
  pavedWidthAt(s: number): number {
    const segs = this.site?.manifest.spine.segments ?? []
    const tg = segs.find((g) => g.s_start - 0.5 <= s && s <= g.s_end + 0.5)?.tags ?? {}
    const n = Number(tg.lanes)
    const lanes = Number.isFinite(n) && n > 0 ? n : 2
    let twoWay = !['motorway', 'motorway_link', 'trunk_link', 'primary_link'].includes(tg.highway ?? '')
    if (tg.oneway === 'yes' || tg.oneway === '-1') twoWay = false
    if (tg.oneway === 'no') twoWay = true
    return pavedWidth(lanes, twoWay)
  }

  /** The brief's default: the pavement plus a verge and an abutment each side. */
  defaultSpan(s: number): number {
    return Math.round((this.pavedWidthAt(s) + SPAN_MARGIN) * 10) / 10
  }

  private roadY(s: number): number {
    return this.site?.spineAt(s).pos.y ?? 0
  }

  // --- geometry ----------------------------------------------------------------------------------
  private colorFor(it: StructureItem) {
    return it.id === this.selected ? SELECT : COLOR[it.kind]
  }

  /** A translucent strip lying on the pavement between the two ends, as wide as the road. */
  private ribbonMesh(it: StructureItem): THREE.Mesh {
    const site = this.site!
    const a = Math.min(it.s_start, it.s_end), b = Math.max(it.s_start, it.s_end)
    const pos: number[] = []
    const idx: number[] = []
    const n = Math.max(1, Math.ceil((b - a) / STEP))
    for (let i = 0; i <= n; i++) {
      const s = a + ((b - a) * i) / n
      const { pos: p, dir } = site.spineAt(s)
      const half = this.pavedWidthAt(s) / 2 + 0.6
      const sx = -dir.z, sz = dir.x
      const k = 1 / (Math.hypot(sx, sz) || 1)
      // spineAt already floats a hand above the pavement; a little more keeps the strip off it
      pos.push(p.x - sx * k * half, p.y + 0.25, p.z - sz * k * half, p.x + sx * k * half, p.y + 0.25, p.z + sz * k * half)
      if (i < n) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: this.colorFor(it), transparent: true, opacity: it.id === this.selected ? 0.4 : 0.22, side: THREE.DoubleSide, depthWrite: false }))
    m.renderOrder = 10
    m.userData.structureId = it.id
    return m
  }

  private async rebuild() {
    for (const m of this.ribbons.values()) {
      m.geometry.dispose()
      this.group.remove(m)
    }
    this.ribbons.clear()
    for (const b of this.bridges.values()) this.group.remove(b)
    this.bridges.clear()
    this.builds.clear()
    await Promise.all(this.along.map((it) => this.remesh(it.id)))
    this.refreshHandles()
    this.refreshPick()
  }

  /** Rebuild one item's ribbon and (for a bridge) its model. Async only because a model may load. */
  private async remesh(id: string) {
    const old = this.ribbons.get(id)
    if (old) {
      old.geometry.dispose()
      this.group.remove(old)
      this.ribbons.delete(id)
    }
    const ob = this.bridges.get(id)
    if (ob) {
      this.group.remove(ob)
      this.bridges.delete(id)
    }
    const it = this.along.find((x) => x.id === id)
    if (!it || !this.site) return
    const ribbon = this.ribbonMesh(it)
    this.group.add(ribbon)
    this.ribbons.set(id, ribbon)
    if (it.kind !== 'bridge_over') return
    const serial = (this.builds.get(id) ?? 0) + 1
    this.builds.set(id, serial)
    const site = this.site
    // The viewer's builder, so the editor never shows a bridge the game would draw differently.
    const cat = new Map<string, ViewerCatalogEntry>()
    for (const a of this.catalog.assets) cat.set(a.id, a)
    const g = await buildBridges([it], cat, (s) => site.spineAt(s), (x, z) => site.groundAt(x, z) ?? site.heightAt(x, -z), (s) => this.pavedWidthAt(s))
    if (this.builds.get(id) !== serial || !this.along.includes(it)) return // superseded meanwhile
    g.traverse((o) => (o.userData.structureId = id))
    // a bridge is a structure in the world, not an authoring mark: solid in every mode (view/emphasis.ts)
    g.userData.emphasisKeep = true
    this.group.add(g)
    this.bridges.set(id, g)
  }

  private refreshColors() {
    for (const it of this.along) {
      const m = this.ribbons.get(it.id)
      if (!m) continue
      const mat = m.material as THREE.MeshBasicMaterial
      mat.color.setHex(this.colorFor(it))
      mat.opacity = it.id === this.selected ? 0.4 : 0.22
    }
  }

  /** Two draggable spheres on the spine at the selected interval's ends. */
  private refreshHandles() {
    this.handles.clear()
    const it = this.along.find((x) => x.id === this.selected)
    if (!it || !this.site) return
    for (const end of ['start', 'end'] as const) {
      const s = end === 'start' ? it.s_start : it.s_end
      const p = this.site.spineAt(s).pos
      const m = handleMesh(SELECT)
      m.position.set(p.x, p.y + 0.8, p.z)
      m.userData = { end }
      this.handles.add(m)
    }
  }

  private refreshPick() {
    this.pickGroup.clear()
    if (!this.picker || this.picker.s0 === null || !this.site) return
    const p = this.site.spineAt(this.picker.s0).pos
    const m = handleMesh(PICK, 1.8)
    m.position.set(p.x, p.y + 0.8, p.z)
    this.pickGroup.add(m)
  }

  // --- editing -------------------------------------------------------------------------------------
  /** Wait for two clicks on the road, for a structure of this kind. */
  startPick(kind: StructureKind = 'bridge_over') {
    this.select(null)
    this.picker = { s0: null, kind }
    this.refreshPick()
    this.onChange()
  }

  cancelPick() {
    this.picker = null
    this.refreshPick()
    this.onChange()
  }

  /** A crossing OSM knows about inside the interval names the new structure, when there is one. */
  private nameFor(a: number, b: number, kind: StructureKind): string {
    const c = this.site?.manifest.crossings.find((x) => x.relation === 'over' && x.s >= a - 5 && x.s <= b + 5)
    if (c) return `${c.name ?? c.kind ?? 'Crossing'} bridge`
    return kind === 'bridge_over' ? 'New bridge' : STRUCTURE_KINDS.find((k) => k.kind === kind)?.label ?? kind
  }

  private bridgeDefaults(it: StructureItem) {
    const mid = (it.s_start + it.s_end) / 2
    it.clearance_m ??= DEFAULT_CLEARANCE
    it.asset ??= this.bridgeAssets()[0]?.id
    it.span_m ??= this.defaultSpan(mid)
    it.yaw_offset_deg ??= 0
  }

  bridgeAssets(): CatalogEntry[] {
    return this.catalog.assets.filter((a) => a.category === 'bridge')
  }

  private async add(s0: number, s1: number, kind: StructureKind = 'bridge_over') {
    const a = Math.min(s0, s1), b = Math.max(s0, s1)
    if (b - a < 0.5) return
    const it: StructureItem = { id: nextId('st', this.doc.items.map((i) => i.id)), name: this.nameFor(a, b, kind), kind, s_start: a, s_end: b }
    if (kind === 'bridge_over') this.bridgeDefaults(it)
    this.doc.items.push(it)
    this.dirty = true
    await this.remesh(it.id)
    this.select(it.id)
  }

  select(id: string | null) {
    if (id) this.panelTab = 'placed'
    this.selected = id
    this.refreshColors()
    this.refreshHandles()
    this.onChange()
  }

  remove(id: string) {
    this.doc.items = this.doc.items.filter((i) => i.id !== id)
    void this.remesh(id) // with the item gone this only takes the meshes down
    this.dirty = true
    if (this.selected === id) this.select(null)
    else this.onChange()
  }

  /** Change the selected item and redraw it; `structural` when the panel's shape changes too. */
  private mutate(fn: (it: StructureItem) => void, structural = false) {
    const it = this.along.find((x) => x.id === this.selected)
    if (!it) return
    fn(it)
    if (it.s_end < it.s_start) [it.s_start, it.s_end] = [it.s_end, it.s_start]
    this.dirty = true
    void this.remesh(it.id).then(() => this.refreshColors())
    this.refreshHandles()
    this.onChange(structural)
  }

  setKind(kind: StructureKind) {
    this.mutate((it) => {
      it.kind = kind
      if (kind === 'bridge_over') this.bridgeDefaults(it)
      else {
        delete it.clearance_m
        delete it.asset
        delete it.span_m
        delete it.yaw_offset_deg
      }
    }, true)
  }

  // --- input, delegated from main -------------------------------------------------------------------
  /** A click on the ground: an interval end while picking, else select the interval under it. */
  click(pt: { x: number; y: number } | null) {
    if (this.picker) {
      if (!pt) return
      const { s } = this.nearest(pt.x, pt.y)
      if (this.picker.s0 === null) {
        this.picker.s0 = s
        this.refreshPick()
        this.onChange()
        return
      }
      const { s0, kind } = this.picker
      if (Math.abs(s - s0) < 0.5) return // the same place twice is a double click, not an interval
      this.picker = null
      this.refreshPick()
      void this.add(s0, s, kind)
      return
    }
    if (this.panelTab === 'kinds of bridge') return this.kinds.click(pt)
    if (!pt) return this.select(null)
    const { s, lateral } = this.nearest(pt.x, pt.y)
    if (Math.abs(lateral) > this.pavedWidthAt(s) / 2 + 4) return this.select(null)
    // shortest interval wins, so a bridge inside a long flatten is still reachable
    const hits = this.along.filter((i) => s >= i.s_start - 1 && s <= i.s_end + 1).sort((p, q) => p.s_end - p.s_start - (q.s_end - q.s_start))
    this.select(hits[0]?.id ?? null)
  }

  /** Is this tool in the middle of something? Then the click is its own (picking an interval's ends). */
  get busy(): boolean {
    return this.picker !== null
  }

  /**
   * The interval under a ground point, without taking the click — so a click from any mode can
   * land on a structure (main.ts `routeClick`). `size` is the ribbon's area: the shortest interval
   * wins, as it does inside this mode.
   */
  pick(pt: { x: number; y: number }): { id: string; size: number } | null {
    if (!this.table.length || !this.doc.items.length) return null
    const { s, lateral } = this.nearest(pt.x, pt.y)
    const half = this.pavedWidthAt(s) / 2
    if (Math.abs(lateral) > half + 4) return null
    const hits = this.along.filter((i) => s >= i.s_start - 1 && s <= i.s_end + 1).sort((p, q) => p.s_end - p.s_start - (q.s_end - q.s_start))
    const it = hits[0]
    return it ? { id: it.id, size: Math.max(1, it.s_end - it.s_start) * 2 * half } : null
  }

  /** The ribbon's edge — both sides of the interval — for the editor's hover ring. */
  outline(id: string): [number, number][] | null {
    const it = this.along.find((x) => x.id === id)
    if (!it || !this.site) return null
    const a = Math.min(it.s_start, it.s_end), b = Math.max(it.s_start, it.s_end)
    const left: [number, number][] = [], right: [number, number][] = []
    const n = Math.max(1, Math.ceil((b - a) / 10))
    for (let i = 0; i <= n; i++) {
      const s = a + ((b - a) * i) / n
      const { pos: p, dir } = this.site.spineAt(s)
      const half = this.pavedWidthAt(s) / 2 + 0.6
      const l = Math.hypot(dir.x, dir.z) || 1
      const sx = -dir.z / l, sz = dir.x / l
      left.push([p.x - sx * half, -(p.z - sz * half)])
      right.push([p.x + sx * half, -(p.z + sz * half)])
    }
    return [...left, ...right.reverse()]
  }

  /** Each structure's name at the middle of its interval, for the active mode's labels. */
  labels(): { id: string; text: string; at: [number, number] }[] {
    if (!this.site) return []
    return this.along.map((it) => {
      const p = this.site!.spineAt((it.s_start + it.s_end) / 2).pos
      return { id: it.id, text: it.name, at: [p.x, -p.z] as [number, number] }
    })
  }

  /** Track the pointer while picking so the panel can show where the click would land. */
  hoverAt(pt: { x: number; y: number } | null) {
    if (!this.hover) return
    if (!pt) {
      this.hover.textContent = ''
      return
    }
    const { s } = this.nearest(pt.x, pt.y)
    this.hover.textContent = `${s.toFixed(0)} m along the road, which is ${this.pavedWidthAt(s).toFixed(1)} m wide here`
  }

  /** Did the pointer land on an end handle? Then the drag is ours and orbit stands down. */
  grab(ray: THREE.Raycaster): boolean {
    if (this.picker) return false
    const hit = ray.intersectObjects(this.handles.children, false)[0]
    this.grabbed = hit ? (hit.object.userData.end as 'start' | 'end') : null
    return this.grabbed !== null
  }

  dragTo(pt: { x: number; y: number } | null) {
    if (!this.grabbed || !pt) return
    const { s } = this.nearest(pt.x, pt.y)
    const end = this.grabbed
    const it = this.along.find((x) => x.id === this.selected)
    if (!it) return
    if (end === 'start') it.s_start = s
    else it.s_end = s
    this.dirty = true
    // move the sphere now; the ribbon and bridge rebuild on drop — a model load per pointer move is not authoring
    const m = this.handles.children.find((h) => h.userData.end === end)
    const p = this.site?.spineAt(s).pos
    if (m && p) m.position.set(p.x, p.y + 0.8, p.z)
    this.onChange(false)
  }

  drop() {
    if (!this.grabbed) return
    this.grabbed = null
    this.mutate(() => {}, true)
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.panelTab === 'kinds of bridge') {
      this.kinds.click(null)
      return true
    }
    if (e.key === 'Escape' && this.picker) {
      this.cancelPick()
      return true
    }
    if (!this.selected) return false
    switch (e.key) {
      case 'Delete': case 'Backspace': this.remove(this.selected); return true
      case 'Escape': this.select(null); return true
      // Z and X turn things; Q and E fly the camera. See the note in `place.ts`.
      case 'z': case 'Z': this.spin(e.shiftKey ? -15 : -1); return true
      case 'x': case 'X': this.spin(e.shiftKey ? 15 : 1); return true
    }
    return false
  }

  private spin(d: number) {
    this.mutate((it) => {
      if (it.kind === 'bridge_over') it.yaw_offset_deg = ((it.yaw_offset_deg ?? 0) + d + 540) % 360 - 180
    })
  }

  /** Points along the selected interval, for main's flyTo. */
  flyToSelected(fly: (pts: [number, number][]) => void) {
    const it = this.along.find((x) => x.id === this.selected)
    if (!it || !this.site) return
    const pts: [number, number][] = []
    const pad = Math.max(20, (it.span_m ?? 0) / 2)
    for (const s of [it.s_start - pad, (it.s_start + it.s_end) / 2, it.s_end + pad]) {
      const p = this.site.spineAt(Math.max(0, s)).pos
      pts.push([p.x - pad, -p.z - pad], [p.x + pad, -p.z + pad])
    }
    fly(pts)
  }

  async save(): Promise<string> {
    await saveStructures(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    return `${this.doc.items.length} bridge${this.doc.items.length === 1 ? '' : 's'} and road fixes`
  }

  // --- panel ------------------------------------------------------------------------------------------
  panel(root: HTMLElement, fly: (pts: [number, number][]) => void) {
    root.replaceChildren()
    this.hover = null
    if (this.picker) {
      this.hover = el('span', 'mono')
      const n = doing(this.picker.s0 === null ? 'Click the road where it starts.' : `Starts ${this.picker.s0.toFixed(0)} m along. Now click where it ends.`, button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.cancelPick() }))
      n.append(this.hover)
      root.append(n)
    }
    paneTabs(root, [{ id: 'kinds', label: 'Add' }, { id: 'placed', label: `Placed (${this.along.length})` }, { id: 'kinds of bridge', label: 'Kinds' }], this.panelTab, (id) => {
      this.panelTab = id as typeof this.panelTab
      this.onChange()
    })
    if (this.panelTab === 'kinds') this.kindsTab(root)
    else if (this.panelTab === 'kinds of bridge') this.kinds.panel(root, fly)
    else this.placedTab(root, fly)
  }

  panelTab: 'kinds' | 'placed' | 'kinds of bridge' = 'kinds'

  /** A kind dropped on the road: an interval eighty metres long, centred where it landed. */
  dropAt(pt: { x: number; y: number }, kind: string): boolean {
    if (!this.site || !STRUCTURE_KINDS.some((k) => k.kind === kind)) return false
    const { s, lateral } = this.nearest(pt.x, pt.y)
    if (Math.abs(lateral) > 60) return false
    void this.add(Math.max(0, s - 40), Math.min(this.site.manifest.spine.length_m, s + 40), kind as StructureKind)
    this.panelTab = 'placed'
    return true
  }

  private kindsTab(root: HTMLElement) {
    root.append(el('p', 'panel-hint', 'Put a bridge over the main road, or correct what was measured on it. Drag one onto the road, or click it and mark where it starts and ends.'))
    const palette = el('div', 'palette one')
    for (const k of STRUCTURE_KINDS) {
      const on = this.picker?.kind === k.kind
      palette.append(dragChip({ mode: 'structures', id: k.kind, label: k.label, note: k.note, colour: css(COLOR[k.kind]), on, onClick: () => (on ? this.cancelPick() : this.startPick(k.kind)) }))
    }
    root.append(palette)
  }

  private placedTab(root: HTMLElement, fly: (pts: [number, number][]) => void) {
    if (!this.along.length) {
      return void root.append(nothingYet({ icon: 'rectangle-group', title: 'Nothing here yet', text: 'The main road is as it was measured, with the bridges the map knows about.', add: 'Add a bridge', onAdd: () => { this.panelTab = 'kinds'; this.onChange() } }))
    }
    root.append(thingList({
      items: this.along.map((it) => ({ id: it.id, name: it.name, sub: `${STRUCTURE_KINDS.find((k) => k.kind === it.kind)?.label ?? it.kind} · ${it.s_start.toFixed(0)} to ${it.s_end.toFixed(0)} m`, colour: css(COLOR[it.kind]) })),
      selected: this.selected,
      noun: 'structures',
      onPick: (id) => this.select(id),
      onGo: (id) => { this.select(id); this.flyToSelected(fly) },
      detail: (id) => this.detail(this.along.find((x) => x.id === id)!),
    }))
  }

  private detail(it: StructureItem): HTMLElement {
    const det = el('div', 'detail')
    const mid = (it.s_start + it.s_end) / 2
    const set = (fn: (q: StructureItem) => void) => this.mutate(fn)
    det.append(
      nameField(it.name, (v) => { it.name = v; this.dirty = true; this.onChange(false) }),
      select<StructureKind>({ label: 'What it does', value: it.kind, note: STRUCTURE_KINDS.find((k) => k.kind === it.kind)?.note, options: STRUCTURE_KINDS.map((k) => ({ value: k.kind, label: k.label })), onChange: (v) => this.setKind(v) }),
      pair(
        numberField({ label: 'Starts at (m)', value: it.s_start, step: 0.5, min: 0, onSet: (v) => set((q) => { q.s_start = v! }) }),
        numberField({ label: 'Ends at (m)', value: it.s_end, step: 0.5, min: 0, onSet: (v) => set((q) => { q.s_end = v! }) }),
      ),
    )
    if (it.kind === 'bridge_over') {
      const bridges = this.bridgeAssets()
      det.append(
        bridges.length
          ? select({ label: 'Model', value: it.asset ?? '', options: [...(it.asset && !bridges.some((a) => a.id === it.asset) ? [{ value: it.asset, label: `${it.asset} (not in the library)` }] : []), ...bridges.map((a) => ({ value: a.id, label: `${a.name}${a.glb ? '' : ' (plain slab)'}` }))], onChange: (v) => set((q) => { q.asset = v || undefined }) })
          : callout('The library has no bridge model, so a plain slab is drawn. Add a model with the class Bridge in Assets.', 'info'),
        numberField({ label: 'Height above the road (m)', value: it.clearance_m ?? DEFAULT_CLEARANCE, step: 0.1, min: 0, onSet: (v) => set((q) => { q.clearance_m = v! }) }),
        numberField({ label: 'Length across the road (m)', note: `The road and its edges need ${this.defaultSpan(mid)} m here.`, value: it.span_m ?? this.defaultSpan(mid), step: 0.5, min: 1, onSet: (v) => set((q) => { q.span_m = v! }) }),
        numberField({ label: 'Turned by (°)', note: '0 is square across the road. Z and X turn it.', value: it.yaw_offset_deg ?? 0, step: 1, onSet: (v) => set((q) => { q.yaw_offset_deg = v! }) }),
      )
    } else if (it.kind === 'flatten') {
      const rise = this.roadY(it.s_end) - this.roadY(it.s_start)
      det.append(el('p', 'panel-hint', `The road will ${Math.abs(rise) < 0.05 ? 'stay level' : `${rise > 0 ? 'climb' : 'drop'} ${Math.abs(rise).toFixed(1)} m evenly`} over ${(it.s_end - it.s_start).toFixed(0)} m, a slope of ${((Math.abs(rise) / Math.max(1, it.s_end - it.s_start)) * 100).toFixed(1)}%. You see it after saving.`))
    } else {
      const n = this.site?.manifest.structures.filter((st) => st.s_start >= it.s_start - 1 && st.s_end <= it.s_end + 1).length ?? 0
      det.append(n ? el('p', 'panel-hint', `${n} measured bridge${n === 1 ? ' is' : 's are'} in here and will be gone after saving.`) : callout('No measured bridge lies wholly between these two points, so this changes nothing yet. Drag its ends to cover one.', 'warn'))
    }
    det.append(thingActions({ what: 'bridge', onRemove: () => this.remove(it.id) }))
    return det
  }
}
