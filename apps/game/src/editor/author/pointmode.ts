// The Points tab: name a place, say how you are there, and drop it on the world.
//
// Modelled on the race gates (coursemode.ts): a kind is armed from the palette or dragged in, a
// click on the ground places it with the nearest road's heading, a handle on the mark drags it,
// the list edits it. The document is src/points.ts.

import * as THREE from 'three'
import type { Site } from '../../world/scene'
import { button, css, doing, dragChip, el, fromCompass, nameField, nothingYet, numberField, pair, paneTabs, select, textField, thingActions, thingList, toCompass, toggle } from './ui'
import { loadDoc, nextId, frameOf } from '../store/schema'
import { frameNotice, guardFrame } from '../store/frameguard'
import type { FrameVerdict } from '../store/framecheck'
import { savePoints, validatePoints, POINT_KINDS, POINT_MODES, type Point, type PointKind, type PointMode as PointHow, type PointsDoc } from '../../game/world/points'
import { modeIds, modeRow } from '../../game/modes/registry'

type HeightAt = (x: number, y: number) => number

const COLOUR: Record<PointKind, number> = { home: 0xffd54f, start: 0x4fc3f7, finish: 0xff8a65, checkpoint: 0xb39ddb, spot: 0xa5d6a7, vehicle: 0x80cbc4 }
const LABEL: Record<PointKind, string> = { home: 'Home', start: 'Start', finish: 'Finish', checkpoint: 'Checkpoint', spot: 'Spot', vehicle: 'Vehicle' }
const ABOUT: Record<PointKind, string> = {
  home: 'Where the world opens',
  start: 'Where a level begins',
  finish: 'Where a level ends',
  checkpoint: 'A place a level passes through',
  spot: 'Any place a program can use',
  vehicle: 'Something to get into: a car, a horse, a boat',
}
/** what can be got into, by name */
/** what there is to get into, a world's own among them: asked each time, since those come and go */
const rides = () => modeIds().filter((id) => modeRow(id).board).map((id) => ({ value: id as string, label: modeRow(id).name }))
const HOW: Record<PointHow, string> = { drive: 'Driving', walk: 'On foot', fly: 'Flying' }

export class PointMode {
  group = new THREE.Group()
  doc: PointsDoc = { version: 1, points: [] }
  dirty = false
  selected: string | null = null
  arming: PointKind | null = null
  /** what the roads say about this file's frame — see store/framecheck.ts */
  frame: FrameVerdict | null = null
  panelTab: 'kinds' | 'points' | 'courses' = 'kinds'
  /** the Courses tab's body: the race gates, rendered by whoever owns them (editor/main.ts) */
  coursesTab: ((root: HTMLElement) => void) | null = null

  private slug = ''
  private site: Site | null = null
  private h: HeightAt = () => 0
  private marks = new THREE.Group()
  private onChange: (structural?: boolean) => void
  private grabbed: string | null = null

  constructor(onChange: (structural?: boolean) => void) {
    this.group.name = 'points'
    this.group.add(this.marks)
    this.onChange = onChange
  }

  async load(slug: string, h: HeightAt, site: Site | null) {
    this.slug = slug
    this.h = h
    this.site = site
    this.doc = { version: 1, points: [] } // never the last world's, whatever happens to the read
    this.selected = null
    // not the game's own loader, which reads a broken file as an empty one: saving that would lose it
    const doc = await loadDoc<PointsDoc>(`/sites/${slug}/points.json`, { version: 1, points: [] })
    this.restore({ ...doc, version: 1, points: doc.points ?? [] })
    this.dirty = false
  }

  /** Show this document instead: what was read, or a step undone. */
  restore(doc: PointsDoc) {
    this.doc = doc
    this.frame = this.site ? guardFrame(doc, this.site, { polygons: [], points: doc.points.map((p) => ({ id: p.id, at: p.at })) }, 'points') : null
    if (!doc.points.some((p) => p.id === this.selected)) this.selected = null
    this.arming = null
    this.rebuild()
  }

  get busy(): boolean {
    return this.arming !== null
  }

  /**
   * Turn every point by the bake's recorded UTM→ENU fit — a frame notice's button. A point's
   * heading is anticlockwise from east, so it gains the turn.
   */
  moveIntoFrame() {
    if (this.frame?.state !== 'old' || !this.site) return
    const { move, turnDeg } = this.frame
    for (const p of this.doc.points) {
      p.at = move(p.at).map((v) => Math.round(v * 10) / 10) as [number, number]
      p.yaw_deg = Math.round((p.yaw_deg + turnDeg) * 10) / 10
    }
    this.doc.frame = frameOf(this.site.manifest)
    this.frame = { state: 'stamped' }
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  /** A point's reach — the circle `pick` answers inside — for the editor's hover ring. */
  outline(id: string): [number, number][] | null {
    const p = this.doc.points.find((x) => x.id === id)
    return p ? circle(p.at, 4) : null
  }

  /** Name and place of every point, for the active mode's labels. */
  labels(): { id: string; text: string; at: [number, number] }[] {
    return this.doc.points.map((p) => ({ id: p.id, text: p.name, at: p.at }))
  }

  private rebuild() {
    this.marks.clear()
    for (const p of this.doc.points) this.draw(p)
  }

  /** a post with a coloured head and an arrow along the heading; the head is the drag handle */
  private draw(p: Point) {
    const z = this.zOf(p)
    const colour = COLOUR[p.kind]
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 3, 8), new THREE.MeshBasicMaterial({ color: colour, depthTest: false }))
    post.position.set(p.at[0], z + 1.5, -p.at[1])
    post.renderOrder = 11
    this.marks.add(post)
    const head = new THREE.Mesh(new THREE.SphereGeometry(this.selected === p.id ? 1.1 : 0.8, 12, 10), new THREE.MeshBasicMaterial({ color: colour, depthTest: false }))
    head.position.set(p.at[0], z + 3.2, -p.at[1])
    head.renderOrder = 12
    head.userData = { pointId: p.id }
    this.marks.add(head)
    const yaw = (p.yaw_deg * Math.PI) / 180
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.6, 2.4, 10), new THREE.MeshBasicMaterial({ color: colour, depthTest: false }))
    // the cone points +Y; lay it along the heading: x east = cos, z south = -sin
    arrow.position.set(p.at[0] + Math.cos(yaw) * 2.2, z + 0.6, -p.at[1] - Math.sin(yaw) * 2.2)
    arrow.rotation.z = -Math.PI / 2
    arrow.rotation.y = yaw
    arrow.renderOrder = 11
    this.marks.add(arrow)
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.8, 32), new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, transparent: true, opacity: 0.45, depthWrite: false }))
    ring.rotation.x = -Math.PI / 2
    ring.position.set(p.at[0], z + 0.12, -p.at[1])
    ring.renderOrder = 10
    this.marks.add(ring)
  }

  private zOf(p: Point): number {
    if (typeof p.z === 'number') return p.z
    return this.h(p.at[0], p.at[1]) + (p.lift_m ?? 0)
  }

  arm(kind: PointKind | null) {
    this.arming = kind
    this.onChange()
  }

  /** the heading of the nearest road here, degrees anticlockwise from east; 0 when there is none */
  private roadYaw(x: number, y: number): number {
    const site = this.site
    if (!site) return 0
    const wz = -y
    let best: { d: number; dir: THREE.Vector3 } | null = null
    for (const c of site.chains()) {
      if (!(c.length_m > 1)) continue
      const coarse = Math.max(10, Math.min(40, c.length_m / 40))
      for (let s = 0; s <= c.length_m; s += coarse) {
        const at = c.at(s)
        const d = (at.pos.x - x) ** 2 + (at.pos.z - wz) ** 2
        if (!best || d < best.d) best = { d, dir: at.dir }
      }
    }
    if (!best || best.d > 80 * 80) return 0
    return Math.round((Math.atan2(-best.dir.z, best.dir.x) * 180) / Math.PI)
  }

  placeAt(pt: { x: number; y: number }, kind: PointKind = this.arming ?? 'spot'): string {
    const id = nextId(kind === 'home' ? 'home' : kind === 'start' ? 'start' : 'pt', this.doc.points.map((p) => p.id))
    const p: Point = { id, name: `${LABEL[kind]} ${this.doc.points.filter((q) => q.kind === kind).length + 1}`, kind, at: [Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10], yaw_deg: this.roadYaw(pt.x, pt.y) }
    if (kind === 'vehicle') p.vehicle = 'drive'
    if (kind === 'home' && !this.doc.home) this.doc.home = id
    this.doc.points.push(p)
    if (this.site) this.doc.frame = frameOf(this.site.manifest)
    this.dirty = true
    this.arming = null
    this.selected = id
    this.panelTab = 'points'
    this.rebuild()
    this.onChange()
    return id
  }

  dropAt(pt: { x: number; y: number }, kind: string): boolean {
    if (!(POINT_KINDS as readonly string[]).includes(kind)) return false
    this.placeAt(pt, kind as PointKind)
    return true
  }

  click(pt: { x: number; y: number } | null) {
    if (this.arming && pt) return void this.placeAt(pt)
    if (!pt) return this.select(null)
    const hit = this.pick(pt)
    this.select(hit?.id ?? null)
  }

  pick(pt: { x: number; y: number }): { id: string; size: number } | null {
    let best: { id: string; size: number; d: number } | null = null
    for (const p of this.doc.points) {
      const d = Math.hypot(pt.x - p.at[0], pt.y - p.at[1])
      if (d <= 4 && (!best || d < best.d)) best = { id: p.id, size: 50, d }
    }
    return best ? { id: best.id, size: best.size } : null
  }

  select(id: string | null) {
    this.selected = id
    if (id) this.panelTab = 'points'
    this.rebuild()
    this.onChange()
  }

  grab(ray: THREE.Raycaster): boolean {
    const hit = ray.intersectObjects(this.marks.children, false).find((h) => (h.object.userData as { pointId?: string }).pointId)
    this.grabbed = (hit?.object.userData as { pointId?: string } | undefined)?.pointId ?? null
    if (this.grabbed) this.selected = this.grabbed
    return this.grabbed !== null
  }

  dragTo(pt: { x: number; y: number } | null) {
    if (!this.grabbed || !pt) return
    const p = this.doc.points.find((x) => x.id === this.grabbed)
    if (!p) return
    p.at = [Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10]
    this.dirty = true
    this.rebuild()
    this.onChange(false)
  }

  drop() {
    if (!this.grabbed) return
    this.grabbed = null
    this.onChange()
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.arming) { this.arm(null); return true }
    const p = this.doc.points.find((x) => x.id === this.selected)
    if (!p) return false
    if (e.key === 'Escape') { this.select(null); return true }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.remove(p.id); return true }
    const k = e.key.toLowerCase()
    if (k !== 'z' && k !== 'x') return false
    p.yaw_deg = ((p.yaw_deg + (k === 'z' ? 1 : -1) * (e.shiftKey ? 45 : 5)) % 360 + 360) % 360
    this.dirty = true
    this.rebuild()
    this.onChange()
    return true
  }

  remove(id: string) {
    this.doc.points = this.doc.points.filter((p) => p.id !== id)
    if (this.doc.home === id) this.doc.home = null
    if (this.selected === id) this.selected = null
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  async save(): Promise<string> {
    const problems = validatePoints(this.doc)
    if (problems.length) throw new Error(problems.join('; '))
    await savePoints(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    return `${this.doc.points.length} point${this.doc.points.length === 1 ? '' : 's'}`
  }

  panel(root: HTMLElement, go: (p: Point) => void) {
    root.replaceChildren()
    const notice = frameNotice(this.frame, () => this.moveIntoFrame())
    if (notice) root.append(notice)
    if (this.arming) root.append(doing(`Click the ground to put the ${LABEL[this.arming].toLowerCase()} there.`, button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.arm(null) })))
    const tabs = [{ id: 'kinds', label: 'Add' }, { id: 'points', label: `Points (${this.doc.points.length})` }, ...(this.coursesTab ? [{ id: 'courses', label: 'Races' }] : [])]
    paneTabs(root, tabs, this.panelTab, (id) => {
      this.panelTab = id as 'kinds' | 'points' | 'courses'
      this.onChange(true)
    })
    if (this.panelTab === 'courses' && this.coursesTab) {
      const host = el('div', 'courses-tab')
      root.append(host)
      this.coursesTab(host)
      return
    }
    if (this.panelTab === 'kinds') return this.kindsTab(root)
    this.pointsTab(root, go)
  }

  private kindsTab(root: HTMLElement) {
    root.append(el('p', 'panel-hint', 'Mark the places that matter: where you arrive, where a level starts and ends. Drag one onto the ground, or click it and then the ground.'))
    const pal = el('div', 'palette one')
    for (const k of POINT_KINDS) pal.append(dragChip({ mode: 'points', id: k, label: LABEL[k], note: ABOUT[k], colour: css(COLOUR[k]), on: this.arming === k, onClick: () => this.arm(this.arming === k ? null : k) }))
    root.append(pal)
    const home = this.doc.home ? this.doc.points.find((p) => p.id === this.doc.home) : null
    root.append(el('p', 'panel-hint', home ? `The world opens at “${home.name}”.` : 'There is no home yet, so the world opens where its photograph was taken.'))
  }

  private pointsTab(root: HTMLElement, go: (p: Point) => void) {
    if (!this.doc.points.length) {
      return void root.append(nothingYet({ icon: 'flag', title: 'No points yet', text: 'A home says where the world opens. A start and a finish make a level.', add: 'Add a point', onAdd: () => { this.panelTab = 'kinds'; this.onChange() } }))
    }
    root.append(thingList({
      items: this.doc.points.map((p) => ({ id: p.id, name: p.name, sub: `${this.doc.home === p.id ? 'The world opens here' : p.kind === 'vehicle' ? rides().find((r) => r.value === p.vehicle)?.label ?? LABEL.vehicle : LABEL[p.kind]}${p.mode ? ` · ${HOW[p.mode].toLowerCase()}` : ''}`, colour: css(COLOUR[p.kind]) })),
      selected: this.selected,
      noun: 'points',
      onPick: (id) => this.select(id),
      onGo: (id) => { const p = this.doc.points.find((x) => x.id === id); if (p) go(p) },
      detail: (id) => this.detail(this.doc.points.find((x) => x.id === id)!),
    }))
  }

  private detail(p: Point): HTMLElement {
    const det = el('div', 'detail')
    const set = (fn: () => void, structural = false) => { fn(); this.dirty = true; this.rebuild(); this.onChange(structural) }
    det.append(
      nameField(p.name, (v) => { p.name = v.trim() || p.id; this.dirty = true; this.onChange(false) }),
      select<PointKind>({ label: 'What it is', value: p.kind, options: POINT_KINDS.map((k) => ({ value: k, label: LABEL[k] })), note: ABOUT[p.kind], onChange: (v) => set(() => { p.kind = v; if (v === 'vehicle') p.vehicle ??= 'drive'; else delete p.vehicle }, true) }),
      ...(p.kind === 'vehicle' ? [select<string>({ label: 'What stands here', value: p.vehicle ?? 'drive', options: rides(), note: 'A boat goes on the nearest water.', onChange: (v) => set(() => { p.vehicle = v }, true) })] : []),
      toggle({ label: 'The world opens here', note: 'When no level says where to start.', value: this.doc.home === p.id, onChange: (on) => set(() => { this.doc.home = on ? p.id : null }, true) }),
      select<PointHow | ''>({ label: 'You arrive', value: p.mode ?? '', options: [{ value: '', label: 'As the level says' }, ...POINT_MODES.map((m) => ({ value: m, label: HOW[m] }))], onChange: (v) => set(() => { if (v) p.mode = v; else delete p.mode }) }),
      textField({ label: 'What it says', value: p.note ?? '', placeholder: 'Nothing', note: 'Shown to the player on arrival.', onChange: (v) => set(() => { if (v.trim()) p.note = v.trim(); else delete p.note }) }),
      pair(
        numberField({ label: 'East (m)', value: p.at[0], step: 0.5, onSet: (v) => set(() => { p.at[0] = v! }) }),
        numberField({ label: 'North (m)', value: p.at[1], step: 0.5, onSet: (v) => set(() => { p.at[1] = v! }) }),
      ),
      pair(
        numberField({ label: 'Faces (°)', value: toCompass(p.yaw_deg), step: 5, onSet: (v) => set(() => { p.yaw_deg = fromCompass(v!) }) }),
        numberField({ label: 'Above ground (m)', value: p.lift_m ?? 0, step: 0.5, min: 0, onSet: (v) => set(() => { if (v) p.lift_m = v; else delete p.lift_m }) }),
      ),
      numberField({ label: 'Height above sea level (m)', value: p.z, step: 0.5, blank: 'ground', note: `For a place inside a tunnel or on a roof. The ground is at ${this.h(p.at[0], p.at[1]).toFixed(1)} m here.`, onSet: (v) => set(() => { if (v === null) delete p.z; else p.z = v }) }),
      thingActions({ what: 'point', onRemove: () => this.remove(p.id) }),
    )
    return det
  }
}

/** A ring of `n` points about a centre, for a hover outline. */
export function circle(c: [number, number], r: number, n = 24): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < n; i++) out.push([c[0] + r * Math.cos((2 * Math.PI * i) / n), c[1] + r * Math.sin((2 * Math.PI * i) / n)])
  return out
}
