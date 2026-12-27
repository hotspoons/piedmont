// Drawing a race: gates across the road, in order, gathered into circuits and stages.
//
// Rich, 2026-09-29: *"where are the waypoints and start and finish fixtures for races?"* — they are
// here. `races.ts` has had the model and the tracker since earlier today (gates as oriented lines,
// penalties, laps, wrong-way detection) with nothing to place them; this is the placing.
//
// A GATE IS DRAWN BY CLICKING THE ROAD, NOT BY DRAGGING A LINE.
//
// A start line is perpendicular to the road and as wide as the road plus a margin, every single
// time — so asking somebody to draw both ends is asking them to do by hand, twice per gate, a
// thing the centreline already knows. One click gives the position, the road gives the bearing, and
// the two posts are placed either side. The ends are still draggable for the one gate that has to
// be off-square.
//
// AND THE DIRECTION IS SHOWN, ALWAYS. `races.ts` says you cross a gate correctly going from the
// right of `a→b` to its left; that is a convention, and a convention nobody can see is a start line
// that will be backwards half the time and will not look wrong until somebody drives it. So every
// gate draws an arrow, and the panel has a button to turn one round.

import * as THREE from 'three'
import { handleMesh, type HeightAt } from '../view/drape'
import { nextId } from '../store/schema'
import type { Site } from '../../world/scene'
import { bodyOf, button, css, doing, dragChip, el, group, nameField, nothingYet, numberField, pair, slider, textField, thingActions, thingList, toggle } from './ui'
import { callout, segmented, textArea } from '../../ui/controls'
import { toast } from '../../ui/shell'
import {
  DEFAULT_ENTRY_R, finishGate, gateForward, gateWidth, midpoint,
  orderedGates, startGate, validateCourse,
  type Course, type CourseDoc, type Gate, type GateRole,
} from '../../game/race/races'
import { loadCourses, saveCourses } from '../store/coursestore'

const COLOUR: Record<GateRole, number> = {
  start: 0x3ddc84,
  finish: 0xff4d4d,
  startfinish: 0xffd400,
  checkpoint: 0x4aa3ff,
  split: 0x9b7bff,
}
const SELECTED = 0x2ee6c0
const ENTRY = 0x3ddc84
/** how far past the road's edge each post stands, so nobody drives round a gate */
const MARGIN_M = 6
const POST_H = 7

export class CourseMode {
  group = new THREE.Group()
  doc: CourseDoc = { version: 1, courses: [] }
  dirty = false
  /** which course is being edited */
  selected: string | null = null
  /** the role the next click on the road will place; 'entry' places the throbber */
  arming: GateRole | 'entry' | null = null
  selectedGate: string | null = null

  private slug = ''
  private site: Site | null = null
  private h: HeightAt = () => 0
  private marks = new THREE.Group()
  private onChange: (structural?: boolean) => void
  private grabbed: { gate: string; end: 'a' | 'b' } | { entry: string } | null = null

  constructor(onChange: (structural?: boolean) => void) {
    this.group.name = 'courses'
    this.group.add(this.marks)
    this.onChange = onChange
  }

  async load(slug: string, h: HeightAt, site: Site | null) {
    this.slug = slug
    this.h = h
    this.site = site
    this.doc = { version: 1, courses: [] } // never the last world's, whatever happens to the read
    this.selected = this.selectedGate = null
    this.restore(await loadCourses(slug))
    this.dirty = false
  }

  /** Show this document instead: what was read, or a step undone. */
  restore(doc: CourseDoc) {
    this.doc = doc
    if (!this.course) this.selected = doc.courses[0]?.id ?? null
    if (!this.course?.gates.some((g) => g.id === this.selectedGate)) this.selectedGate = null
    this.arming = null
    this.rebuild()
  }

  get busy(): boolean {
    return this.arming !== null
  }

  get course(): Course | null {
    return this.doc.courses.find((c) => c.id === this.selected) ?? null
  }

  /* ---- geometry -------------------------------------------------------------------------------- */

  /*
   * EVERY RACE IS DRAWN, not only the selected one. Rich, 2026-10-10: "we need all the items
   * visible from this editor all the time" — a second circuit's gates were invisible until you
   * picked it from the list, so the map could not tell you there was one. The selected race is
   * drawn solid with its handles; the others at half strength and with none, so a press on one
   * cannot start dragging a gate of a race you are not editing.
   */
  private rebuild() {
    this.marks.clear()
    for (const c of this.doc.courses) {
      const on = c.id === this.selected
      const from = this.marks.children.length
      for (const g of c.gates) this.drawGate(g, on)
      if (c.entry) this.drawEntry(c, on)
      if (on) continue
      for (const o of this.marks.children.slice(from)) {
        o.traverse((m) => {
          const mat = (m as THREE.Mesh).material as THREE.Material | undefined
          if (!mat) return
          mat.transparent = true
          mat.opacity *= 0.5
        })
      }
    }
  }

  /**
   * The throbber: where you drive in to commit to this race.
   *
   * A RING ON THE GROUND, drawn the same way the game draws it, so what you place is what a player
   * sees. Its handle is at the centre, so dragging moves the whole marker; the radius is a slider,
   * because a radius is not a thing anybody drags accurately.
   */
  private drawEntry(c: Course, handles = true) {
    const e = c.entry!
    const r = e.r || DEFAULT_ENTRY_R
    const z = this.h(e.x, e.y)
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r * 0.72, r, 48),
      new THREE.MeshBasicMaterial({ color: ENTRY, side: THREE.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(e.x, z + 0.15, -e.y)
    ring.renderOrder = 10
    this.marks.add(ring)
    if (!handles) return
    const hm = handleMesh(ENTRY, 3)
    hm.position.set(e.x, z + 1.4, -e.y)
    hm.userData = { entryFor: c.id }
    this.marks.add(hm)
  }

  /**
   * One gate: two posts, a banner between them, and an arrow through the middle.
   *
   * The arrow is the important part. Without it the only way to discover that a gate faces the
   * wrong way is to drive at it and not be counted.
   */
  private drawGate(g: Gate, handles = true) {
    const on = handles && g.id === this.selectedGate
    const colour = on ? SELECTED : COLOUR[g.role]
    const za = this.h(g.a[0], g.a[1])
    const zb = this.h(g.b[0], g.b[1])

    for (const [p, z] of [[g.a, za], [g.b, zb]] as const) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.35, POST_H, 8),
        new THREE.MeshBasicMaterial({ color: colour }),
      )
      post.position.set(p[0], z + POST_H / 2, -p[1])
      post.userData = { gateId: g.id }
      this.marks.add(post)
    }

    const banner = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(g.a[0], za + POST_H, -g.a[1]),
        new THREE.Vector3(g.b[0], zb + POST_H, -g.b[1]),
      ]),
      new THREE.LineBasicMaterial({ color: colour, depthTest: false }),
    )
    banner.renderOrder = 11
    this.marks.add(banner)

    const m = midpoint(g)
    const f = gateForward(g)
    const zm = this.h(m.x, m.y)
    const arrow = new THREE.ArrowHelper(
      new THREE.Vector3(f.x, 0, -f.y).normalize(),
      new THREE.Vector3(m.x, zm + 1.2, -m.y),
      12, colour, 4, 2.5,
    )
    this.marks.add(arrow)

    if (on) {
      for (const [p, z] of [[g.a, za], [g.b, zb]] as const) {
        const hm = handleMesh(SELECTED, 2.4)
        hm.position.set(p[0], z + 1, -p[1])
        hm.userData = { gateId: g.id, end: p === g.a ? 'a' : 'b' }
        this.marks.add(hm)
      }
    }
  }

  /* ---- editing --------------------------------------------------------------------------------- */

  arm(role: GateRole | 'entry' | null) {
    this.arming = role
    this.onChange()
  }

  newCourse(kind: 'circuit' | 'stage') {
    const id = nextId(kind === 'circuit' ? 'ci' : 'st', this.doc.courses.map((c) => c.id))
    this.doc.courses.push({
      id,
      name: `${kind === 'circuit' ? 'Circuit' : 'Stage'} ${this.doc.courses.filter((c) => c.kind === kind).length + 1}`,
      kind,
      laps: kind === 'circuit' ? 3 : undefined,
      penalty_s: 10,
      gates: [],
    })
    this.dirty = true
    this.selected = id
    this.selectedGate = null
    this.rebuild()
    this.onChange()
  }

  removeCourse(id: string) {
    this.doc.courses = this.doc.courses.filter((c) => c.id !== id)
    if (this.selected === id) this.selected = this.doc.courses[0]?.id ?? null
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  /**
   * Put a gate across the road under the pointer.
   *
   * ACROSS, not along: the two posts are placed on the road's own normal, half a gate either side,
   * so the line is square to the traffic without anybody aiming it. The width is the road plus a
   * margin, because a gate you can drive round is a gate that does nothing.
   *
   * The DIRECTION is the road's direction of travel: `races.ts` counts a crossing as forward when
   * you pass from the right of `a→b` to its left, so `a` goes on the LEFT of the road and `b` on
   * the right. Getting that backwards is the one mistake that looks correct from above.
   */
  placeAt(pt: { x: number; y: number }): string | null {
    const c = this.course
    const site = this.site
    if (!c || !site || !this.arming) return null

    /*
     * THE ENTRY GOES WHERE YOU CLICKED, not on the nearest road. A throbber beside the road, in a
     * lay-by or on a forecourt, is a perfectly good place to start a race from — and snapping it to
     * the centreline would make that impossible to author.
     */
    if (this.arming === 'entry') {
      this.selectedGate = null
      c.entry = { x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10, r: c.entry?.r || DEFAULT_ENTRY_R }
      this.dirty = true
      this.arming = null
      this.rebuild()
      this.onChange()
      return null
    }
    const near = this.nearestOnAnyChain(pt.x, pt.y)
    if (!near || near.dist > 80) {
      toast('No road close enough there. A gate goes across a road.', 'warn')
      return null
    }

    const dirX = near.dir.x
    const dirY = -near.dir.z
    const len = Math.hypot(dirX, dirY) || 1
    // the road's LEFT normal, which is a→b's own direction: forward becomes right-to-left
    const lx = -dirY / len
    const ly = dirX / len
    const half = (near.half ?? 6) + MARGIN_M

    const id = nextId('g', c.gates.map((g) => g.id))
    const role = this.arming
    const order = role === 'checkpoint' || role === 'split'
      ? Math.max(0, ...orderedGates(c).map((g) => g.order ?? 0)) + 1
      : undefined
    const gate: Gate = {
      id,
      name: `${ROLE[role]}${order ? ` ${order}` : ''}`,
      role,
      a: [near.pos.x + lx * half, -near.pos.z + ly * half],
      b: [near.pos.x - lx * half, -near.pos.z - ly * half],
      ...(order === undefined ? {} : { order }),
    }
    c.gates.push(gate)
    this.dirty = true
    this.arming = null
    this.selectedGate = id
    this.rebuild()
    this.onChange()
    return id
  }

  /** The nearest point on any driveable chain, with the road's half-width where it is known. */
  private nearestOnAnyChain(x: number, y: number) {
    const site = this.site
    if (!site) return null
    const wz = -y
    let best: { s: number; pos: THREE.Vector3; dir: THREE.Vector3; dist: number; half?: number } | null = null
    for (const c of site.chains()) {
      if (!(c.length_m > 1)) continue
      const coarse = Math.max(10, Math.min(40, c.length_m / 40))
      let bs = 0
      let bd = Infinity
      for (let s = 0; s <= c.length_m; s += coarse) {
        const p = c.at(s).pos
        const d = (p.x - x) ** 2 + (p.z - wz) ** 2
        if (d < bd) { bd = d; bs = s }
      }
      for (let s = Math.max(0, bs - coarse); s <= Math.min(c.length_m, bs + coarse); s += coarse / 8) {
        const p = c.at(s).pos
        const d = (p.x - x) ** 2 + (p.z - wz) ** 2
        if (d < bd) { bd = d; bs = s }
      }
      const dist = Math.sqrt(bd)
      if (!best || dist < best.dist) {
        const at = c.at(bs)
        best = { s: bs, pos: at.pos, dir: at.dir, dist }
      }
    }
    return best
  }

  selectGate(id: string | null) {
    this.selectedGate = id
    this.rebuild()
    this.onChange()
  }

  removeGate(id: string) {
    const c = this.course
    if (!c) return
    c.gates = c.gates.filter((g) => g.id !== id)
    if (this.selectedGate === id) this.selectedGate = null
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  /** Turn a gate round — the fix for the one mistake that is invisible from above. */
  flipGate(id: string) {
    const g = this.course?.gates.find((x) => x.id === id)
    if (!g) return
    const a = g.a
    g.a = g.b
    g.b = a
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  /* ---- input ----------------------------------------------------------------------------------- */

  click(pt: { x: number; y: number } | null) {
    if (this.arming && pt) return void this.placeAt(pt)
    if (!pt) return this.selectGate(null)
    const c = this.course
    if (!c) return
    // the nearest gate MIDPOINT, which is where somebody aims
    let best: { id: string; d: number } | null = null
    for (const g of c.gates) {
      const m = midpoint(g)
      const d = Math.hypot(pt.x - m.x, pt.y - m.y)
      if (d < gateWidth(g) && (!best || d < best.d)) best = { id: g.id, d }
    }
    this.selectGate(best?.id ?? null)
  }

  grab(ray: THREE.Raycaster): boolean {
    const hit = ray.intersectObjects(this.marks.children, false)[0]
    const d = hit?.object.userData as { gateId?: string; end?: 'a' | 'b'; entryFor?: string } | undefined
    this.grabbed = d?.entryFor ? { entry: d.entryFor }
      : d?.gateId && d.end ? { gate: d.gateId, end: d.end }
      : null
    return this.grabbed !== null
  }

  dragTo(pt: { x: number; y: number } | null) {
    if (!this.grabbed || !pt) return
    if ('entry' in this.grabbed) {
      const c = this.doc.courses.find((x) => x.id === (this.grabbed as { entry: string }).entry)
      if (!c?.entry) return
      c.entry.x = Math.round(pt.x * 10) / 10
      c.entry.y = Math.round(pt.y * 10) / 10
      this.dirty = true
      this.rebuild()
      this.onChange(false)
      return
    }
    const g = this.course?.gates.find((x) => x.id === (this.grabbed as { gate: string }).gate)
    if (!g) return
    g[(this.grabbed as { end: 'a' | 'b' }).end] = [Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10]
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
    if (!this.selectedGate) return false
    if (e.key === 'Escape') { this.selectGate(null); return true }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.removeGate(this.selectedGate); return true }
    return false
  }

  async save(): Promise<string> {
    await saveCourses(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    return `${this.doc.courses.length} race${this.doc.courses.length === 1 ? '' : 's'}`
  }

  /* ---- the panel --------------------------------------------------------------------------------- */

  panel(root: HTMLElement, go: (g: Gate) => void) {
    root.replaceChildren()
    const c = this.course
    if (this.arming) {
      root.append(doing(!c ? 'Make a race first.' : this.arming === 'entry' ? `Click the ground where you drive in to start ${c.name}.` : `Click the road to put the ${ROLE[this.arming].toLowerCase()} of ${c.name} across it.`,
        button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.arm(null) })))
    }
    const add = (kind: 'circuit' | 'stage') => button({ label: kind === 'circuit' ? 'New circuit' : 'New stage', icon: 'plus', small: true, title: kind === 'circuit' ? 'Laps of one line, with splits between' : 'From a start to a finish, through checkpoints', onClick: () => this.newCourse(kind) })
    if (!this.doc.courses.length) {
      const none = nothingYet({ icon: 'flag', title: 'No races yet', text: 'A stage runs from a start to a finish through checkpoints. A circuit is laps of one line.', add: 'New stage', onAdd: () => this.newCourse('stage') })
      none.append(add('circuit'))
      root.append(none)
      return
    }
    const bar = el('div', 'panel-actions')
    bar.append(add('stage'), add('circuit'))
    root.append(bar)
    root.append(thingList({
      items: this.doc.courses.map((q) => {
        const wrong = validateCourse(q).errors.length
        return { id: q.id, name: q.name, sub: this.about(q), bad: wrong ? 'Not finished: it cannot be raced yet' : null, colour: css(COLOUR.startfinish) }
      }),
      selected: this.selected,
      noun: 'races',
      onPick: (id) => { this.selected = id; this.selectedGate = null; this.rebuild(); this.onChange() },
      onGo: (id) => { const q = this.doc.courses.find((x) => x.id === id); const g = q && (startGate(q) ?? q.gates[0]); if (g) go(g); else toast('This race has no gates yet, so there is nowhere to go.') },
      detail: (id) => this.detail(this.doc.courses.find((x) => x.id === id)!, go),
    }))
  }

  private about(c: Course): string {
    const n = orderedGates(c).length
    return c.kind === 'circuit' ? `Circuit · ${c.laps ?? 1} lap${(c.laps ?? 1) === 1 ? '' : 's'} · ${n} split${n === 1 ? '' : 's'}` : `Stage · ${n} checkpoint${n === 1 ? '' : 's'}`
  }


  /**
   * A gate kind dragged from the palette onto the road: laid square across it there, in the race
   * that is selected — or in a new one of the right kind when none is.
   */
  dropAt(pt: { x: number; y: number }, role: string): boolean {
    if (!this.course) this.newCourse(role === 'startfinish' || role === 'split' ? 'circuit' : 'stage')
    this.arming = role as GateRole | 'entry'
    const id = this.placeAt(pt)
    this.arming = null
    this.onChange()
    return !!id || role === 'entry'
  }

  /** A gate's span, or an entry ring, for the editor's hover ring. */
  outline(id: string): [number, number][] | null {
    if (id.startsWith('entry:')) {
      const c = this.doc.courses.find((x) => x.id === id.slice(6))
      if (!c?.entry) return null
      const r = c.entry.r || DEFAULT_ENTRY_R
      return Array.from({ length: 32 }, (_, i) => [c.entry!.x + r * Math.cos((i * Math.PI) / 16), c.entry!.y + r * Math.sin((i * Math.PI) / 16)] as [number, number])
    }
    for (const c of this.doc.courses) {
      const g = c.gates.find((x) => x.id === id)
      if (!g) continue
      // a thin box along the gate line, as wide as `pick`'s reach
      const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1]
      const l = Math.hypot(dx, dy) || 1
      const nx = (-dy / l) * 4, ny = (dx / l) * 4
      return [[g.a[0] + nx, g.a[1] + ny], [g.b[0] + nx, g.b[1] + ny], [g.b[0] - nx, g.b[1] - ny], [g.a[0] - nx, g.a[1] - ny]]
    }
    return null
  }

  /** Each race's name, on its entry ring or its first gate, for the active mode's labels. */
  labels(): { id: string; text: string; at: [number, number] }[] {
    const out: { id: string; text: string; at: [number, number] }[] = []
    for (const c of this.doc.courses) {
      const g = c.gates[0]
      const at: [number, number] | null = c.entry ? [c.entry.x, c.entry.y] : g ? [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2] : null
      if (at) out.push({ id: c.id, text: c.name, at })
    }
    return out
  }

  /** The gate nearest a point, for the cross-mode click: any race's, within a post's reach. */
  pick(pt: { x: number; y: number }): { id: string; size: number } | null {
    let best: { id: string; size: number; d: number } | null = null
    for (const c of this.doc.courses) {
      for (const g of c.gates) {
        const mx = (g.a[0] + g.b[0]) / 2, my = (g.a[1] + g.b[1]) / 2
        const w = gateWidth(g)
        const d = Math.hypot(pt.x - mx, pt.y - my)
        if (d <= w / 2 + 4 && (!best || d < best.d)) best = { id: g.id, size: w * 8, d }
      }
      if (c.entry && Math.hypot(pt.x - c.entry.x, pt.y - c.entry.y) <= (c.entry.r || DEFAULT_ENTRY_R)) {
        const r = c.entry.r || DEFAULT_ENTRY_R
        if (!best) best = { id: `entry:${c.id}`, size: Math.PI * r * r, d: 0 }
      }
    }
    return best ? { id: best.id, size: best.size } : null
  }

  /** Select a gate (or an entry ring) by the id `pick` gave, switching to its race. */
  select(id: string | null) {
    if (!id) { this.selectedGate = null; this.rebuild(); this.onChange(); return }
    const entry = id.startsWith('entry:') ? id.slice(6) : null
    const c = entry ? this.doc.courses.find((x) => x.id === entry) : this.doc.courses.find((x) => x.gates.some((g) => g.id === id))
    if (!c) return
    this.selected = c.id
    this.selectedGate = entry ? null : id
    this.rebuild()
    this.onChange()
  }

  private detail(c: Course, go: (g: Gate) => void): HTMLElement {
    const det = el('div', 'detail')
    const set = (fn: () => void, structural = false) => { fn(); this.dirty = true; this.rebuild(); this.onChange(structural) }
    det.append(nameField(c.name, (v) => { c.name = v; this.dirty = true; this.onChange(false) }))

    const report = validateCourse(c)
    const words = [...report.errors, ...report.warnings]
    if (words.length) {
      const text = el('div')
      for (const w of words) text.append(el('p', '', `${w.charAt(0).toUpperCase()}${w.slice(1)}.`))
      det.append(callout(text, 'warn'))
    }

    // the gates this kind of race takes, to drag onto the road
    const palette = el('div', 'palette')
    const roles: (GateRole | 'entry')[] = c.kind === 'circuit' ? ['startfinish', 'split', 'entry'] : ['start', 'checkpoint', 'finish', 'entry']
    for (const id of roles) {
      const only = id === 'entry' ? !!c.entry : id !== 'checkpoint' && id !== 'split' && c.gates.some((g) => g.role === id)
      palette.append(dragChip({ mode: 'races', id, label: ROLE[id], note: only ? 'Placed' : ABOUT[id], colour: css(id === 'entry' ? ENTRY : COLOUR[id]), on: this.arming === id, onClick: () => this.arm(this.arming === id ? null : id) }))
    }
    const gates = group(`Gates (${c.gates.length})`, { note: 'Drag one onto the road, or click it and then the road. It is laid square across.' })
    bodyOf(gates).append(palette)
    const ordered = [startGate(c), ...orderedGates(c), finishGate(c)].filter((g, i, a) => g && a.indexOf(g) === i) as Gate[]
    // a gate of the other kind of race has no place in the order, and must still be reachable to remove
    const all = [...ordered, ...c.gates.filter((g) => !ordered.includes(g))]
    const list = el('div', 'list')
    for (const g of all) {
      const on = g.id === this.selectedGate
      const row = el('div', `list-row${on ? ' on' : ''}`)
      const main = el('button', 'list-main')
      main.type = 'button'
      main.dataset.gate = g.id
      main.setAttribute('aria-expanded', String(on))
      main.append(el('span', 'nm', g.name || ROLE[g.role]), el('span', 'list-sub', `${ROLE[g.role]} · ${gateWidth(g).toFixed(0)} m wide${g.optional ? ' · may be missed' : ''}`))
      main.onclick = () => this.selectGate(on ? null : g.id)
      const dot = el('i', 'thing-dot')
      dot.style.background = css(COLOUR[g.role])
      row.append(dot, main)
      if (g.role === 'checkpoint' || g.role === 'split') {
        const seq = orderedGates(c), at = seq.indexOf(g)
        row.append(
          button({ icon: 'chevron-up', variant: 'ghost', small: true, title: 'Earlier', disabled: at <= 0, onClick: () => this.shift(c, g, -1) }),
          button({ icon: 'chevron-down', variant: 'ghost', small: true, title: 'Later', disabled: at === seq.length - 1, onClick: () => this.shift(c, g, 1) }),
        )
      }
      row.append(button({ icon: 'viewfinder-circle', variant: 'ghost', small: true, title: `Go to ${g.name || ROLE[g.role]}`, onClick: () => go(g) }))
      list.append(row)
      if (on) list.append(this.gateDetail(g))
    }
    if (all.length) bodyOf(gates).append(list)
    det.append(gates)

    const rules = group('Rules')
    bodyOf(rules).append(segmented<'circuit' | 'stage'>({ label: 'Kind of race', value: c.kind, options: [{ value: 'stage', label: 'Stage' }, { value: 'circuit', label: 'Circuit' }], onChange: (v) => set(() => { c.kind = v; if (v === 'circuit') c.laps ??= 3 }, true) }))
    if (c.kind === 'circuit') bodyOf(rules).append(numberField({ label: 'Laps', value: c.laps ?? 3, step: 1, min: 1, max: 99, onSet: (v) => set(() => { c.laps = Math.round(v!) }) }))
    bodyOf(rules).append(slider('For a missed gate', c.penalty_s ?? 10, 0, 60, 1, 10, 'Added to the time', (v) => { c.penalty_s = Math.round(v); this.dirty = true; this.onChange(false) }, { unit: 's' }))
    det.append(rules)

    const start = group('How it starts', { collapsed: !!c.entry && !c.intro && !c.outro })
    if (c.entry) {
      bodyOf(start).append(
        slider('Ring to drive into', c.entry.r || DEFAULT_ENTRY_R, 5, 60, 1, DEFAULT_ENTRY_R, 'How close you must come', (v) => { c.entry!.r = Math.round(v); this.dirty = true; this.rebuild(); this.onChange(false) }, { unit: 'm' }),
        button({ label: 'Remove the ring', icon: 'trash', small: true, onClick: () => set(() => { delete c.entry }, true) }),
      )
    } else bodyOf(start).append(callout('It has no entry ring, so only a level or a program can start it. Put a ring on the ground to let anybody drive in.', 'info', button({ label: 'Add a ring', small: true, onClick: () => this.arm('entry') })))
    bodyOf(start).append(
      textArea({ label: 'Said before it starts', value: c.intro ?? '', rows: 2, onChange: (v) => set(() => { if (v.trim()) c.intro = v.trim(); else delete c.intro }) }),
      textArea({ label: 'Said at the end', value: c.outro ?? '', rows: 2, onChange: (v) => set(() => { if (v.trim()) c.outro = v.trim(); else delete c.outro }) }),
    )
    det.append(start)

    det.append(thingActions({ what: 'race', onRemove: () => this.removeCourse(c.id) }))
    return det
  }

  /** Move a gate one place along the order they are taken in, and number them all afresh. */
  private shift(c: Course, g: Gate, by: number) {
    const seq = orderedGates(c)
    const i = seq.indexOf(g), j = i + by
    if (i < 0 || j < 0 || j >= seq.length) return
    ;[seq[i], seq[j]] = [seq[j], seq[i]]
    seq.forEach((x, n) => { x.order = n + 1 })
    this.dirty = true
    this.rebuild()
    this.onChange()
  }

  private gateDetail(g: Gate): HTMLElement {
    const det = el('div', 'detail inner')
    const set = (fn: () => void, structural = false) => { fn(); this.dirty = true; this.rebuild(); this.onChange(structural) }
    const post = (end: 'a' | 'b', label: string) => pair(
      numberField({ label: `${label}, east (m)`, value: g[end][0], step: 0.5, onSet: (v) => set(() => { g[end][0] = v! }) }),
      numberField({ label: `${label}, north (m)`, value: g[end][1], step: 0.5, onSet: (v) => set(() => { g[end][1] = v! }) }),
    )
    det.append(textField({ label: 'Name', value: g.name, onChange: (v) => set(() => { g.name = v.trim() }, true) }))
    if (g.role === 'checkpoint') det.append(toggle({ label: 'May be missed', note: 'No time is added for driving past it.', value: !!g.optional, onChange: (on) => set(() => { if (on) g.optional = true; else delete g.optional }, true) }))
    const posts = group('Position', { collapsed: true, note: 'Or drag the two balls at its ends.' })
    bodyOf(posts).append(post('a', 'Left post'), post('b', 'Right post'))
    det.append(posts, thingActions({ what: 'gate', onRemove: () => this.removeGate(g.id) },
      button({ label: 'Turn round', icon: 'arrow-path', small: true, title: 'The arrow is the way that counts', onClick: () => this.flipGate(g.id) })))
    return det
  }
}

const ROLE: Record<GateRole | 'entry', string> = { start: 'Start', finish: 'Finish', startfinish: 'Start and finish', checkpoint: 'Checkpoint', split: 'Split', entry: 'Entry ring' }
const ABOUT: Record<GateRole | 'entry', string> = { start: 'The clock starts', finish: 'The clock stops', startfinish: 'The lap line', checkpoint: 'In order, or time is added', split: 'A time on the way round', entry: 'Drive in to begin' }
