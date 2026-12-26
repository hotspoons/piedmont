// The Pick-ups tab: health, breath, weapons, spells and tokens lying about to be taken.
//
// Modelled on the People tab (peoplemode.ts): what it gives is picked from the palette or dragged in, a
// click on the ground lays it there, a handle drags it, the list edits it. The document is
// game/powers/pickups.ts, `pickups.json`. A spell's own numbers (its harm, its cost) are here too, so a
// world can have one that is nobody else's.
import * as THREE from 'three'
import type { Site } from '../../world/scene'
import { WEAPON_PRESETS } from '../../game/combat/weaponpresets'
import { PICKUP_GIVES, PICKUP_GIVES_IDS, loadPickups, savePickups, validatePickups, type PickupGives, type PickupsDoc, type PlacedPickup } from '../../game/powers/pickups'
import { SPELLS, resolveSpell, type Spell } from '../../game/powers/spells'
import type { FrameVerdict } from '../store/framecheck'
import { frameNotice, guardFrame } from '../store/frameguard'
import { frameOf, nextId } from '../store/schema'
import { circle } from './pointmode'
import { dragChip, el, paneTabs } from './ui'

type HeightAt = (x: number, y: number) => number

const LABEL: Record<PickupGives, string> = { health: 'Health', breath: 'Breath', weapon: 'Weapon', spell: 'Spell', token: 'Token' }
const COLOUR: Record<PickupGives, number> = { health: 0xff6f61, breath: 0x7fb8ff, weapon: 0xffb545, spell: 0xb9a2ff, token: 0xffe07a }
/** what one of these is most likely wanted for, changed in the list */
const FIRST: Record<PickupGives, Partial<PlacedPickup>> = { health: { again: 30 }, breath: { again: 20 }, weapon: { item: 'crowbar' }, spell: { item: 'spark' }, token: { beam: true } }
/** the numbers of a spell worth changing in one world */
const KNOBS: { id: keyof Spell; label: string; step: number }[] = [
  { id: 'power', label: 'harm, or how much', step: 1 }, { id: 'range', label: 'reach (m)', step: 1 }, { id: 'radius', label: 'width (m)', step: 0.5 }, { id: 'force', label: 'shove (m/s)', step: 1 },
  { id: 'cost', label: 'breath it takes', step: 1 }, { id: 'cool', label: 'seconds between', step: 0.1 }, { id: 'lasts', label: 'lasts (s)', step: 1 },
]

export class PickupMode {
  group = new THREE.Group()
  doc: PickupsDoc = { version: 1, pickups: [] }
  dirty = false
  selected: string | null = null
  arming: PickupGives | null = null
  frame: FrameVerdict | null = null
  panelTab: 'kinds' | 'list' = 'kinds'

  private slug = ''
  private site: Site | null = null
  private h: HeightAt = () => 0
  private marks = new THREE.Group()
  private onChange: (structural?: boolean) => void
  private grabbed: string | null = null

  constructor(onChange: (structural?: boolean) => void) {
    this.group.name = 'pickups'
    this.group.add(this.marks)
    this.onChange = onChange
  }

  async load(slug: string, h: HeightAt, site: Site | null) {
    this.slug = slug
    this.h = h
    this.site = site
    this.doc = await loadPickups(slug)
    this.frame = site ? guardFrame(this.doc, site, { polygons: [], points: this.doc.pickups.map((p) => ({ id: p.id, at: p.at })) }, 'pickups') : null
    this.dirty = false
    this.selected = null
    this.arming = null
    this.rebuild()
  }

  get busy(): boolean { return this.arming !== null }

  private by(id: string | null): PlacedPickup | undefined { return this.doc.pickups.find((p) => p.id === id) }

  /** every row turned by the bake's recorded fit: a frame notice's button (see pointmode.ts) */
  moveIntoFrame() {
    if (this.frame?.state !== 'old' || !this.site) return
    for (const p of this.doc.pickups) p.at = this.frame.move(p.at).map(tenth) as [number, number]
    this.doc.frame = frameOf(this.site.manifest)
    this.frame = { state: 'stamped' }
    this.changed()
  }

  outline(id: string): [number, number][] | null {
    const p = this.by(id)
    return p ? circle(p.at, 1.2) : null
  }

  labels(): { id: string; text: string; at: [number, number] }[] {
    return this.doc.pickups.map((p) => ({ id: p.id, text: named(p), at: p.at }))
  }

  private changed(structural = true) {
    this.dirty = true
    this.rebuild()
    this.onChange(structural)
  }

  private rebuild() {
    this.marks.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose() })
    this.marks.clear()
    for (const p of this.doc.pickups) {
      const z = typeof p.z === 'number' ? p.z : this.h(p.at[0], p.at[1])
      const color = p.colour ? parseInt(p.colour.slice(1), 16) : COLOUR[p.gives]
      const mark = (g: THREE.BufferGeometry, up: number, opacity = 1) => {
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: opacity < 1, opacity, depthWrite: false, depthTest: false }))
        m.renderOrder = 11
        m.position.set(p.at[0], z + up, -p.at[1])
        this.marks.add(m)
        return m
      }
      mark(new THREE.OctahedronGeometry(this.selected === p.id ? 0.75 : 0.5), 1).userData.pickupId = p.id
      const reach = p.reach ?? 1.4
      mark(new THREE.RingGeometry(Math.max(0.05, reach - 0.15), reach, 40).rotateX(-Math.PI / 2), 0.12, 0.6)
    }
  }

  arm(gives: PickupGives | null) {
    this.arming = gives
    this.onChange()
  }

  placeAt(pt: { x: number; y: number }, gives: PickupGives = this.arming ?? 'health'): string {
    const id = nextId('pick', this.doc.pickups.map((p) => p.id))
    this.doc.pickups.push({ id, gives, at: [tenth(pt.x), tenth(pt.y)], ...FIRST[gives] })
    if (this.site) this.doc.frame = frameOf(this.site.manifest)
    this.arming = null
    this.selected = id
    this.panelTab = 'list'
    this.changed()
    return id
  }

  dropAt(pt: { x: number; y: number }, gives: string): boolean {
    if (!(gives in PICKUP_GIVES)) return false
    this.placeAt(pt, gives as PickupGives)
    return true
  }

  click(pt: { x: number; y: number } | null) {
    if (this.arming && pt) return void this.placeAt(pt)
    this.select(pt ? this.pick(pt)?.id ?? null : null)
  }

  pick(pt: { x: number; y: number }): { id: string; size: number } | null {
    let best: { id: string; d: number } | null = null
    for (const p of this.doc.pickups) {
      const d = Math.hypot(pt.x - p.at[0], pt.y - p.at[1])
      if (d <= 1.6 && (!best || d < best.d)) best = { id: p.id, d }
    }
    return best ? { id: best.id, size: 8 } : null
  }

  select(id: string | null) {
    this.selected = id
    if (id) this.panelTab = 'list'
    this.rebuild()
    this.onChange()
  }

  grab(ray: THREE.Raycaster): boolean {
    const hit = ray.intersectObjects(this.marks.children, false).find((h) => (h.object.userData as { pickupId?: string }).pickupId)
    this.grabbed = (hit?.object.userData as { pickupId?: string } | undefined)?.pickupId ?? null
    if (this.grabbed) this.selected = this.grabbed
    return this.grabbed !== null
  }

  dragTo(pt: { x: number; y: number } | null) {
    const p = this.by(this.grabbed)
    if (!p || !pt) return
    p.at = [tenth(pt.x), tenth(pt.y)]
    this.changed(false)
  }

  drop() {
    if (!this.grabbed) return
    this.grabbed = null
    this.onChange()
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.arming) { this.arm(null); return true }
    const p = this.by(this.selected)
    if (!p || (e.key !== 'Delete' && e.key !== 'Backspace')) return false
    this.remove(p.id)
    return true
  }

  remove(id: string) {
    this.doc.pickups = this.doc.pickups.filter((p) => p.id !== id)
    if (this.selected === id) this.selected = null
    this.changed()
  }

  copy(id: string) {
    const p = this.by(id)
    if (!p) return
    const twin: PlacedPickup = { ...structuredClone(p), id: nextId('pick', this.doc.pickups.map((q) => q.id)), at: [tenth(p.at[0] + 2), p.at[1]] }
    this.doc.pickups.push(twin)
    this.selected = twin.id
    this.changed()
  }

  async save(): Promise<string> {
    const problems = validatePickups(this.doc)
    if (problems.length) throw new Error(problems.join('; '))
    const bytes = await savePickups(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    const n = this.doc.pickups.length
    return `saved ${n} pick-up${n === 1 ? '' : 's'} (${bytes} bytes) to ${this.slug}/pickups.json`
  }

  panel(root: HTMLElement, go: (p: PlacedPickup) => void) {
    root.replaceChildren()
    paneTabs(root, [{ id: 'kinds', label: 'Kinds' }, { id: 'list', label: `Placed (${this.doc.pickups.length})` }], this.panelTab, (id) => {
      this.panelTab = id as 'kinds' | 'list'
      this.onChange(true)
    })
    if (this.panelTab === 'kinds') {
      root.append(el('h2', '', this.arming ? `click the ground to lay a ${LABEL[this.arming].toLowerCase()} there` : 'drag one in, or pick it and click the ground'))
      const pal = el('div', 'palette')
      for (const k of PICKUP_GIVES_IDS) pal.append(dragChip({ mode: 'pickups', id: k, label: LABEL[k], note: PICKUP_GIVES[k], on: this.arming === k, onClick: () => this.arm(this.arming === k ? null : k) }))
      root.append(pal, el('p', 'dim', "Taken by going there, on foot or in anything. A program hears of it: api.pickups.on('taken', …)."))
      return
    }
    const notice = frameNotice('pickups.json', this.frame, () => this.moveIntoFrame())
    if (notice) root.append(notice)
    if (!this.doc.pickups.length) { root.append(el('p', 'dim', 'nothing placed yet')); return }
    const list = el('div', 'list')
    for (const p of this.doc.pickups) {
      const row = el('div', `list-row${this.selected === p.id ? ' on' : ''}`)
      const btn = el('button', 'list-main')
      btn.append(el('span', 'nm', named(p)), el('span', 'mono', `${p.id} · ${p.gives}${p.item ? ` · ${p.item}` : ''}`))
      btn.onclick = () => { this.select(p.id); go(p) }
      row.append(btn)
      list.append(row)
      if (this.selected === p.id) list.append(this.detail(p))
    }
    root.append(list)
  }

  private detail(p: PlacedPickup): HTMLElement {
    const det = el('div', 'detail')
    const field = (label: string, input: HTMLElement) => { const w = el('label', 'field text'); w.append(el('span', 'field-label', label), input); det.append(w) }
    const text = (label: string, value: string, hint: string, set: (v: string) => void) => {
      const i = el('input', 'input wide') as HTMLInputElement
      i.value = value
      i.placeholder = hint
      i.onchange = () => { set(i.value.trim()); this.changed() }
      field(label, i)
    }
    const pick = <T extends string>(label: string, value: T, options: readonly (readonly [T, string, string?])[], set: (v: T) => void) => {
      const s = el('select', 'input') as HTMLSelectElement
      for (const [v, name, note] of options) s.append(Object.assign(document.createElement('option'), { value: v, textContent: name, title: note ?? '' }))
      s.value = value
      s.onchange = () => { set(s.value as T); this.changed() }
      field(label, s)
    }
    /** blank is what it is unless somebody says; the placeholder says what that is */
    const num = (label: string, value: number | null | undefined, hint: string | number, step: number, set: (v: number | null) => void) => {
      const i = el('input', 'input') as HTMLInputElement
      i.type = 'number'
      i.step = String(step)
      i.placeholder = String(hint)
      i.value = value === null || value === undefined ? '' : String(value)
      i.onchange = () => { const v = i.value.trim() === '' ? null : Number(i.value); set(v !== null && Number.isFinite(v) ? v : null); this.changed() }
      field(label, i)
    }
    const tick = (label: string, k: 'afoot' | 'beam' | 'waits') => {
      const i = el('input', '') as HTMLInputElement
      i.type = 'checkbox'
      i.checked = !!p[k]
      i.onchange = () => { if (i.checked) p[k] = true; else delete p[k]; this.changed() }
      field(label, i)
    }
    const maybe = (k: 'amount' | 'again' | 'reach' | 'z') => (v: number | null) => { if (v === null) delete p[k]; else p[k] = v }

    text('name', p.name ?? '', 'said as it is taken', (v) => { if (v) p.name = v; else delete p.name })
    pick('gives', p.gives, PICKUP_GIVES_IDS.map((k) => [k, LABEL[k], PICKUP_GIVES[k]] as const), (v) => { p.gives = v; delete p.item; delete p.spell; delete p.amount; if (FIRST[v].item) p.item = FIRST[v].item })
    det.append(el('p', 'dim', PICKUP_GIVES[p.gives]))
    if (p.gives === 'weapon') {
      const own = p.item && !WEAPON_PRESETS.some((w) => w.id === p.item) ? [[p.item, p.item] as const] : []
      pick('which', p.item ?? '', [...WEAPON_PRESETS.map((w) => [w.id, w.name, w.note] as const), ...own], (v) => { p.item = v })
      num('rounds with it', p.amount, 'two magazines', 1, maybe('amount'))
    } else if (p.gives === 'spell') {
      pick('which', p.item ?? 'spark', SPELLS.map((s) => [s.id, s.name, s.note] as const), (v) => { p.item = v; if (p.spell) delete p.spell })
      const base = resolveSpell(p.item ?? 'spark')
      if (base) {
        det.append(el('p', 'dim', `${base.note}. Change a number and this world has its own.`))
        for (const k of KNOBS) {
          if (!base[k.id]) continue
          num(k.label, p.spell?.[k.id] as number | undefined, base[k.id], k.step, (v) => {
            const own = { ...p.spell } as Record<string, unknown>
            if (v === null) delete own[k.id]; else own[k.id] = v
            if (Object.keys(own).length) p.spell = own; else delete p.spell
          })
        }
      }
    } else if (p.gives === 'token') text('word for the program', p.item ?? '', 'e.item', (v) => { if (v) p.item = v; else delete p.item })
    else num('how much', p.amount, p.gives === 'health' ? 50 : 60, 5, maybe('amount'))
    num('back after (s)', p.again, 'taken once', 5, maybe('again'))
    num('taken from (m)', p.reach, 1.4, 0.2, maybe('reach'))
    tick('only on foot', 'afoot')
    tick('a light over it, seen from far off', 'beam')
    const wrap = el('span', 'row'), c = el('input', 'input') as HTMLInputElement
    c.type = 'color'
    c.value = p.colour ?? `#${COLOUR[p.gives].toString(16).padStart(6, '0')}`
    c.onchange = () => { p.colour = c.value; this.changed() }
    const any = el('button', p.colour ? '' : 'on', 'its own')
    any.onclick = (e) => { e.preventDefault(); delete p.colour; this.changed() }
    wrap.append(c, any)
    field('colour', wrap)
    text('only in level', p.level ?? '', 'every level', (v) => { if (v) p.level = v; else delete p.level })
    tick('waits for the program', 'waits')
    num('x (m east)', p.at[0], '', 0.5, (v) => { p.at[0] = v ?? p.at[0] })
    num('y (m north)', p.at[1], '', 0.5, (v) => { p.at[1] = v ?? p.at[1] })
    num('height (m)', p.z, 'what is there', 0.5, maybe('z'))
    const acts = el('div', 'row')
    const twin = el('button', '', 'another like this')
    twin.onclick = () => this.copy(p.id)
    const del = el('button', 'danger', 'remove')
    del.onclick = () => this.remove(p.id)
    acts.append(twin, del)
    det.append(acts)
    return det
  }
}

const tenth = (v: number) => Math.round(v * 10) / 10
const named = (p: PlacedPickup) => p.name || (p.item ? p.item.replace(/^./, (c) => c.toUpperCase()) : LABEL[p.gives])
