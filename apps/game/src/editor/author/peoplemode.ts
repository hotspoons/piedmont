// The People tab: put somebody in the world, say whose side they are on and what they do.
//
// Modelled on the Points tab (pointmode.ts): a kind is picked from the palette or dragged in, a click
// on the ground stands them there, a handle drags them, the list edits them. The document is
// game/npc/npcspecs.ts, `people.json`, and every field there has a control here. What is drawn is the
// figure the game draws, in the colours chosen, with a ring for how far they go.
import * as THREE from 'three'
import type { Site } from '../../world/scene'
import { Person } from '../../game/modes/figures'
import {
  DOES, DOES_IDS, NPC_KINDS, TEMPERS, colourOf, kindNote, loadPeople, resolveNpc, savePeople, validatePeople,
  type Does, type NpcKind, type NpcLook, type PeopleDoc, type PlacedNpc, type Temper,
} from '../../game/npc/npcspecs'
import { WEAPON_PRESETS } from '../../game/combat/weaponpresets'
import { SPELL_IDS } from '../../game/powers/spells'
import type { FrameVerdict } from '../store/framecheck'
import { frameNotice, guardFrame } from '../store/frameguard'
import { frameOf, nextId } from '../store/schema'
import { circle } from './pointmode'
import { dragChip, el, paneTabs } from './ui'

type HeightAt = (x: number, y: number) => number

const LABEL: Record<NpcKind, string> = { 'passer-by': 'Passer-by', jogger: 'Jogger', 'player-character': 'All-rounder', sprinter: 'Sprinter', thug: 'Thug', guard: 'Guard', brute: 'Brute' }
/** what somebody of this kind is most likely wanted for: the palette's first guess, changed in the list */
const FIRST: Record<NpcKind, Partial<PlacedNpc>> = {
  'passer-by': { does: 'wander' }, jogger: { does: 'wander', radius: 80 }, 'player-character': { does: 'follow', team: 'player' },
  sprinter: { does: 'chase', team: 'rivals' }, thug: { does: 'fight', team: 'rivals' }, guard: { does: 'guard', team: 'rivals' }, brute: { does: 'guard', team: 'rivals' },
}
const SLOTS: { id: keyof NpcLook; label: string }[] = [{ id: 'top', label: 'shirt' }, { id: 'legs', label: 'trousers' }, { id: 'skin', label: 'skin' }, { id: 'hair', label: 'hair' }]

export class PeopleMode {
  group = new THREE.Group()
  doc: PeopleDoc = { version: 1, people: [] }
  dirty = false
  selected: string | null = null
  arming: NpcKind | null = null
  /** what the roads say about this file's frame (store/framecheck.ts) */
  frame: FrameVerdict | null = null
  panelTab: 'kinds' | 'people' = 'kinds'

  private slug = ''
  private site: Site | null = null
  private h: HeightAt = () => 0
  private marks = new THREE.Group()
  private onChange: (structural?: boolean) => void
  private grabbed: string | null = null

  constructor(onChange: (structural?: boolean) => void) {
    this.group.name = 'people'
    this.group.add(this.marks)
    this.onChange = onChange
  }

  async load(slug: string, h: HeightAt, site: Site | null) {
    this.slug = slug
    this.h = h
    this.site = site
    this.doc = await loadPeople(slug, '')
    this.frame = site ? guardFrame(this.doc, site, { polygons: [], points: this.doc.people.map((p) => ({ id: p.id, at: p.at })) }, 'people') : null
    this.dirty = false
    this.selected = null
    this.arming = null
    this.rebuild()
  }

  get busy(): boolean { return this.arming !== null }

  private by(id: string | null): PlacedNpc | undefined { return this.doc.people.find((p) => p.id === id) }

  /** every row turned by the bake's recorded fit: a frame notice's button (see pointmode.ts) */
  moveIntoFrame() {
    if (this.frame?.state !== 'old' || !this.site) return
    const { move, turnDeg } = this.frame
    for (const p of this.doc.people) {
      p.at = move(p.at).map(tenth) as [number, number]
      p.yaw_deg = tenth(p.yaw_deg + turnDeg)
    }
    this.doc.frame = frameOf(this.site.manifest)
    this.frame = { state: 'stamped' }
    this.changed()
  }

  outline(id: string): [number, number][] | null {
    const p = this.by(id)
    return p ? circle(p.at, 1.5) : null
  }

  labels(): { id: string; text: string; at: [number, number] }[] {
    return this.doc.people.map((p) => ({ id: p.id, text: `${p.name}${(p.count ?? 1) > 1 ? ` ×${p.count}` : ''}`, at: p.at }))
  }

  private changed(structural = true) {
    this.dirty = true
    this.rebuild()
    this.onChange(structural)
  }

  private rebuild() {
    this.marks.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      if (m.material && (m.userData as { own?: boolean }).own) (m.material as THREE.Material).dispose()
    })
    this.marks.clear()
    for (const p of this.doc.people) this.draw(p)
  }

  private draw(p: PlacedNpc) {
    const z = typeof p.z === 'number' ? p.z : this.h(p.at[0], p.at[1])
    // the colours nobody chose are the game's to pick; here they are the first of its list, every time
    const r = resolveNpc(p as never, () => 0)
    const figure = new Person({ top: r.look.top, legs: r.look.legs })
    figure.root.position.set(p.at[0], z, -p.at[1])
    figure.root.rotation.y = (p.yaw_deg * Math.PI) / 180
    figure.root.scale.setScalar(r.actor.body.height / 1.8)
    this.marks.add(figure.root)
    const colour = r.team === 'neutral' ? 0xb0b7bf : r.team === 'player' ? 0x4fc38a : 0xe0503a
    const mark = (g: THREE.BufferGeometry, opacity = 1) => {
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, transparent: opacity < 1, opacity, depthWrite: false, depthTest: false }))
      m.userData.own = true
      m.renderOrder = 11
      this.marks.add(m)
      return m
    }
    const ring = (radius: number, wide: number, opacity: number) => {
      const m = mark(new THREE.RingGeometry(radius - wide, radius, 48), opacity)
      m.rotation.x = -Math.PI / 2
      m.position.set(p.at[0], z + 0.15, -p.at[1])
    }
    // the handle: a ball over the head, which is what the pointer takes hold of from high up
    const ball = mark(new THREE.SphereGeometry(this.selected === p.id ? 0.55 : 0.4, 12, 10))
    ball.position.set(p.at[0], z + r.actor.body.height + 0.9, -p.at[1])
    ball.userData.personId = p.id
    ring(1.1, 0.2, 0.7)
    // how far they stray, or what they hold
    if (this.selected === p.id && (r.does === 'wander' || r.does === 'guard') && r.radius > 1.5) ring(r.radius, 0.35, 0.5)
  }

  arm(kind: NpcKind | null) {
    this.arming = kind
    this.onChange()
  }

  placeAt(pt: { x: number; y: number }, kind: NpcKind = this.arming ?? 'passer-by'): string {
    const id = nextId('who', this.doc.people.map((p) => p.id))
    const n = this.doc.people.filter((q) => q.kind === kind).length + 1
    this.doc.people.push({ id, name: `${LABEL[kind]} ${n}`, kind, at: [tenth(pt.x), tenth(pt.y)], yaw_deg: 0, ...FIRST[kind] })
    if (this.site) this.doc.frame = frameOf(this.site.manifest)
    this.arming = null
    this.selected = id
    this.panelTab = 'people'
    this.changed()
    return id
  }

  dropAt(pt: { x: number; y: number }, kind: string): boolean {
    if (!(NPC_KINDS as readonly string[]).includes(kind)) return false
    this.placeAt(pt, kind as NpcKind)
    return true
  }

  click(pt: { x: number; y: number } | null) {
    if (this.arming && pt) return void this.placeAt(pt)
    this.select(pt ? this.pick(pt)?.id ?? null : null)
  }

  pick(pt: { x: number; y: number }): { id: string; size: number } | null {
    let best: { id: string; d: number } | null = null
    for (const p of this.doc.people) {
      const d = Math.hypot(pt.x - p.at[0], pt.y - p.at[1])
      if (d <= 2 && (!best || d < best.d)) best = { id: p.id, d }
    }
    return best ? { id: best.id, size: 12 } : null
  }

  select(id: string | null) {
    this.selected = id
    if (id) this.panelTab = 'people'
    this.rebuild()
    this.onChange()
  }

  grab(ray: THREE.Raycaster): boolean {
    const hit = ray.intersectObjects(this.marks.children, false).find((h) => (h.object.userData as { personId?: string }).personId)
    this.grabbed = (hit?.object.userData as { personId?: string } | undefined)?.personId ?? null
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
    if (!p) return false
    if (e.key === 'Delete' || e.key === 'Backspace') { this.remove(p.id); return true }
    const k = e.key.toLowerCase()
    if (k === 'z' || k === 'x') {
      p.yaw_deg = (((p.yaw_deg + (k === 'z' ? 1 : -1) * (e.shiftKey ? 45 : 5)) % 360) + 360) % 360
      this.changed()
      return true
    }
    return false
  }

  remove(id: string) {
    this.doc.people = this.doc.people.filter((p) => p.id !== id)
    if (this.selected === id) this.selected = null
    this.changed()
  }

  /** the same person again, a few steps off */
  copy(id: string) {
    const p = this.by(id)
    if (!p) return
    const twin: PlacedNpc = { ...structuredClone(p), id: nextId('who', this.doc.people.map((q) => q.id)), at: [tenth(p.at[0] + 2), tenth(p.at[1])] }
    this.doc.people.push(twin)
    this.selected = twin.id
    this.changed()
  }

  async save(): Promise<string> {
    const problems = validatePeople(this.doc)
    if (problems.length) throw new Error(problems.join('; '))
    const bytes = await savePeople(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    const n = this.doc.people.length
    return `saved ${n} ${n === 1 ? 'person' : 'people'} (${bytes} bytes) to ${this.slug}/people.json`
  }

  panel(root: HTMLElement, go: (p: PlacedNpc) => void) {
    root.replaceChildren()
    paneTabs(root, [{ id: 'kinds', label: 'Kinds' }, { id: 'people', label: `People (${this.doc.people.length})` }], this.panelTab, (id) => {
      this.panelTab = id as 'kinds' | 'people'
      this.onChange(true)
    })
    if (this.panelTab === 'kinds') return this.kindsTab(root)
    this.peopleTab(root, go)
  }

  private kindsTab(root: HTMLElement) {
    root.append(el('h2', '', this.arming ? `click the ground to stand a ${LABEL[this.arming].toLowerCase()} there` : 'drag one in, or pick it and click the ground'))
    const pal = el('div', 'palette')
    for (const k of NPC_KINDS) pal.append(dragChip({ mode: 'people', id: k, label: LABEL[k], note: kindNote(k), on: this.arming === k, onClick: () => this.arm(this.arming === k ? null : k) }))
    root.append(pal, el('p', 'dim', 'They are there whenever the world is played. A program finds them by id: api.npcs.find(id).'))
  }

  private peopleTab(root: HTMLElement, go: (p: PlacedNpc) => void) {
    const notice = frameNotice('people.json', this.frame, () => this.moveIntoFrame())
    if (notice) root.append(notice)
    if (!this.doc.people.length) { root.append(el('p', 'dim', 'nobody placed yet')); return }
    const list = el('div', 'list')
    for (const p of this.doc.people) {
      const row = el('div', `list-row${this.selected === p.id ? ' on' : ''}`)
      const btn = el('button', 'list-main')
      btn.append(el('span', 'nm', `${p.name}${(p.count ?? 1) > 1 ? ` ×${p.count}` : ''}`), el('span', 'mono', `${p.id} · ${p.does ?? 'stand'} · ${p.team ?? 'neutral'}`))
      btn.onclick = () => { this.select(p.id); go(p) }
      row.append(btn)
      list.append(row)
      if (this.selected === p.id) list.append(this.detail(p))
    }
    root.append(list)
  }

  private detail(p: PlacedNpc): HTMLElement {
    const det = el('div', 'detail')
    const r = resolveNpc(p as never, () => 0)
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
      s.title = options.find(([v]) => v === value)?.[2] ?? ''
      s.onchange = () => { set(s.value as T); this.changed() }
      field(label, s)
    }
    /** blank is what the kind has; the placeholder says what that is */
    const num = (label: string, value: number | null | undefined, hint: string | number, step: number, set: (v: number | null) => void) => {
      const i = el('input', 'input') as HTMLInputElement
      i.type = 'number'
      i.step = String(step)
      i.placeholder = String(hint)
      i.value = value === null || value === undefined ? '' : String(value)
      i.onchange = () => { const v = i.value.trim() === '' ? null : Number(i.value); set(v !== null && Number.isFinite(v) ? v : null); this.changed() }
      field(label, i)
    }
    const maybe = <K extends keyof PlacedNpc>(k: K) => (v: number | null) => { if (v === null) delete p[k]; else (p as unknown as Record<string, unknown>)[k as string] = v }

    text('name', p.name, 'shown when they speak', (v) => { p.name = v || p.id })
    pick('kind', r.kind, NPC_KINDS.map((k) => [k, LABEL[k], kindNote(k)] as const), (v) => { p.kind = v })
    text('side', p.team ?? '', 'neutral; player; or any name', (v) => { if (v) p.team = v; else delete p.team })
    pick('does', r.does, DOES_IDS.filter((d) => d !== 'go').map((d) => [d, d, DOES[d]] as const), (v: Does) => { p.does = v })
    det.append(el('p', 'dim', DOES[r.does]))
    pick('when hit', p.temper ?? '', [['', `as they do (${r.temper})`], ...(Object.keys(TEMPERS) as Temper[]).map((t) => [t, t, TEMPERS[t]] as const)] as const, (v: Temper | '') => { if (v) p.temper = v; else delete p.temper })
    if (r.does !== 'stand' && r.does !== 'talk') num('radius (m)', p.radius, r.radius, 1, maybe('radius'))
    num('sees foes within (m)', p.sight, r.sight, 1, maybe('sight'))
    num('skill 0…1', p.skill, r.skill, 0.1, maybe('skill'))
    num('how many', p.count, 1, 1, maybe('count'))
    num('health', p.health, r.actor.body.health, 10, maybe('health'))
    num('damage', p.damage, r.actor.combat.damage, 1, maybe('damage'))
    num('top speed (m/s)', p.speed, r.actor.move.run_ms, 0.5, maybe('speed'))
    pick('in the hand', p.weapon ?? '', [['', 'nothing'], ...WEAPON_PRESETS.filter((w) => w.doc.attach !== 'mount').map((w) => [w.id, w.name, w.note] as const)] as const, (v: string) => { if (v) p.weapon = v; else delete p.weapon })
    text('spells', (p.spells ?? []).map((s) => (typeof s === 'string' ? s : s.id)).join(', '), SPELL_IDS.join(', '), (v) => {
      const l = v.split(/[\s,]+/).filter(Boolean).map((id) => (p.spells ?? []).find((s) => typeof s !== 'string' && s.id === id) ?? id)
      if (l.length) p.spells = l; else delete p.spells
    })
    const says = el('textarea', 'input wide') as HTMLTextAreaElement
    says.rows = 3
    says.placeholder = 'one line each; said in turn to whoever comes close, when what they do is talk'
    says.value = (p.says ?? []).join('\n')
    says.onchange = () => { const l = says.value.split('\n').map((s) => s.trim()).filter(Boolean); if (l.length) p.says = l; else delete p.says; this.changed() }
    field('says', says)

    for (const { id, label } of SLOTS) {
      const wrap = el('span', 'row')
      const i = el('input', 'input') as HTMLInputElement
      i.type = 'color'
      const hex = colourOf(p.look?.[id])
      i.value = `#${(hex ?? r.look[id]).toString(16).padStart(6, '0')}`
      i.onchange = () => { p.look = { ...p.look, [id]: i.value }; this.changed() }
      const any = el('button', hex === null ? 'on' : '', 'any')
      any.title = 'let the game choose'
      any.onclick = (e) => { e.preventDefault(); if (p.look) { delete p.look[id]; if (!Object.keys(p.look).length) delete p.look } this.changed() }
      wrap.append(i, any)
      field(label, wrap)
    }
    pick('health bar', p.bar ?? 'hurt', [['hurt', 'once hurt'], ['always', 'always'], ['never', 'never']], (v) => { if (v === 'hurt') delete p.bar; else p.bar = v })
    text('only in level', p.level ?? '', 'every level', (v) => { if (v) p.level = v; else delete p.level })
    const waits = el('input', '') as HTMLInputElement
    waits.type = 'checkbox'
    waits.checked = !!p.waits
    waits.onchange = () => { if (waits.checked) p.waits = true; else delete p.waits; this.changed() }
    field('waits for the program', waits)
    num('x (m east)', p.at[0], '', 0.5, (v) => { p.at[0] = v ?? p.at[0] })
    num('y (m north)', p.at[1], '', 0.5, (v) => { p.at[1] = v ?? p.at[1] })
    num('heading° (Z/X)', p.yaw_deg, '', 5, (v) => { p.yaw_deg = (((v ?? 0) % 360) + 360) % 360 })
    num('height (m)', p.z, 'the ground', 0.5, maybe('z'))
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
