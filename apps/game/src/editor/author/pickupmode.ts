// The Pick-ups tab: health, breath, weapons, spells and tokens lying about to be taken.
//
// Modelled on the People tab (peoplemode.ts): what it gives is picked from the palette or dragged in, a
// click on the ground lays it there, a handle drags it, the list edits it. The document is
// game/powers/pickups.ts, `pickups.json`. A spell's own numbers (its harm, its cost) are here too, so a
// world can have one that is nobody else's.
import * as THREE from 'three'
import type { Site } from '../../world/scene'
import { WEAPON_PRESETS } from '../../game/combat/weaponpresets'
import { PICKUP_GIVES, PICKUP_GIVES_IDS, savePickups, validatePickups, type PickupGives, type PickupsDoc, type PlacedPickup } from '../../game/powers/pickups'
import { SPELLS, resolveSpell, type Spell } from '../../game/powers/spells'
import type { FrameVerdict } from '../store/framecheck'
import { frameNotice, guardFrame } from '../store/frameguard'
import { frameOf, loadDoc, nextId } from '../store/schema'
import { circle } from './pointmode'
import { bodyOf, button, css, doing, dragChip, el, group, nameField, nothingYet, numberField, pair, paneTabs, select, textField, thingActions, thingList, toggle } from './ui'

type HeightAt = (x: number, y: number) => number

const LABEL: Record<PickupGives, string> = { health: 'Health', breath: 'Breath', weapon: 'Weapon', spell: 'Spell', token: 'Token' }
const COLOUR: Record<PickupGives, number> = { health: 0xff6f61, breath: 0x7fb8ff, weapon: 0xffb545, spell: 0xb9a2ff, token: 0xffe07a }
/** what one of these is most likely wanted for, changed in the list */
const FIRST: Record<PickupGives, Partial<PlacedPickup>> = { health: { again: 30 }, breath: { again: 20 }, weapon: { item: 'crowbar' }, spell: { item: 'spark' }, token: { beam: true } }
/** the numbers of a spell worth changing in one world */
const KNOBS: { id: keyof Spell; label: string; step: number }[] = [
  { id: 'power', label: 'Harm, or how much', step: 1 }, { id: 'range', label: 'Reach (m)', step: 1 }, { id: 'radius', label: 'Width (m)', step: 0.5 }, { id: 'force', label: 'Shove (m/s)', step: 1 },
  { id: 'cost', label: 'Breath it takes', step: 1 }, { id: 'cool', label: 'Seconds between', step: 0.1 }, { id: 'lasts', label: 'Lasts (s)', step: 1 },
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
    this.doc = { version: 1, pickups: [] } // never the last world's, whatever happens to the read
    this.selected = null
    // not the game's own loader, which reads a broken file as an empty one: saving that would lose it
    const doc = await loadDoc<PickupsDoc>(`/sites/${slug}/pickups.json`, { version: 1, pickups: [] })
    this.restore({ ...doc, version: 1, pickups: Array.isArray(doc.pickups) ? doc.pickups : [] })
    this.dirty = false
  }

  /** Show this document instead: what was read, or a step undone. */
  restore(doc: PickupsDoc) {
    this.doc = doc
    this.frame = this.site ? guardFrame(doc, this.site, { polygons: [], points: doc.pickups.map((p) => ({ id: p.id, at: p.at })) }, 'pickups') : null
    if (!doc.pickups.some((p) => p.id === this.selected)) this.selected = null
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
    if (p && e.key === 'Escape') { this.select(null); return true }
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
    await savePickups(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    const n = this.doc.pickups.length
    return `${n} pick-up${n === 1 ? '' : 's'}`
  }

  panel(root: HTMLElement, go: (p: PlacedPickup) => void) {
    root.replaceChildren()
    const notice = frameNotice(this.frame, () => this.moveIntoFrame())
    if (notice) root.append(notice)
    if (this.arming) root.append(doing(`Click the ground to lay ${THING[this.arming]} there.`, button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.arm(null) })))
    paneTabs(root, [{ id: 'kinds', label: 'Add' }, { id: 'list', label: `Pick-ups (${this.doc.pickups.length})` }], this.panelTab, (id) => {
      this.panelTab = id as 'kinds' | 'list'
      this.onChange(true)
    })
    if (this.panelTab === 'kinds') return this.kindsTab(root)
    if (!this.doc.pickups.length) {
      return void root.append(nothingYet({ icon: 'sparkles', title: 'Nothing to pick up yet', text: 'Health, a weapon, a spell, or a token a program counts.', add: 'Add one', onAdd: () => { this.panelTab = 'kinds'; this.onChange() } }))
    }
    root.append(thingList({
      items: this.doc.pickups.map((p) => ({ id: p.id, name: named(p), sub: `${LABEL[p.gives]}${p.again ? ` · back after ${p.again} s` : ' · taken once'}`, colour: p.colour ?? css(COLOUR[p.gives]) })),
      selected: this.selected,
      noun: 'pick-ups',
      onPick: (id) => this.select(id),
      onGo: (id) => { const p = this.by(id); if (p) go(p) },
      detail: (id) => this.detail(this.by(id)!),
    }))
  }

  private kindsTab(root: HTMLElement) {
    root.append(el('p', 'panel-hint', 'Things to be taken by going there, on foot or in anything. Drag one onto the ground, or click it and then the ground.'))
    const pal = el('div', 'palette one')
    for (const k of PICKUP_GIVES_IDS) pal.append(dragChip({ mode: 'pickups', id: k, label: LABEL[k], note: WHAT[k], on: this.arming === k, onClick: () => this.arm(this.arming === k ? null : k) }))
    root.append(pal)
  }

  private detail(p: PlacedPickup): HTMLElement {
    const det = el('div', 'detail')
    // one place for "absent means the usual": a blank box or a switch put back removes the key
    const put = <K extends keyof PlacedPickup>(k: K, v: PlacedPickup[K] | null | undefined, structural = false) => {
      if (v === null || v === undefined || v === '') delete p[k]
      else p[k] = v
      this.changed(structural)
    }
    const num = (k: 'amount' | 'again' | 'reach', label: string, blank: string, step: number, note?: string) =>
      numberField({ label, value: p[k], step, min: 0, blank, note, onSet: (v) => put(k, v) })

    det.append(
      nameField(p.name ?? '', (v) => { if (v.trim()) p.name = v.trim(); else delete p.name; this.dirty = true; this.onChange(false) }),
      select<PickupGives>({ label: 'Gives', value: p.gives, options: PICKUP_GIVES_IDS.map((k) => ({ value: k, label: LABEL[k] })), note: WHAT[p.gives], onChange: (v) => { delete p.item; delete p.spell; delete p.amount; if (FIRST[v].item) p.item = FIRST[v].item; put('gives', v, true) } }),
    )
    if (p.gives === 'weapon') {
      const own = p.item && !WEAPON_PRESETS.some((w) => w.id === p.item) ? [{ value: p.item, label: p.item }] : []
      det.append(select({ label: 'Which', value: p.item ?? '', options: [...WEAPON_PRESETS.map((w) => ({ value: w.id, label: w.name })), ...own], note: WEAPON_PRESETS.find((w) => w.id === p.item)?.note, onChange: (v) => put('item', v, true) }), num('amount', 'Rounds with it', 'usual', 1, 'Usually two magazines.'))
    } else if (p.gives === 'spell') {
      const base = resolveSpell(p.item ?? 'spark')
      det.append(select({ label: 'Which', value: p.item ?? 'spark', options: SPELLS.map((s) => ({ value: s.id as string, label: s.name })), note: base?.note, onChange: (v) => { delete p.spell; put('item', v, true) } }))
      if (base) {
        const numbers = group('Its numbers in this world', { collapsed: !p.spell })
        for (const k of KNOBS) {
          if (!base[k.id]) continue
          bodyOf(numbers).append(numberField({
            label: k.label, value: p.spell?.[k.id] as number | undefined, step: k.step, min: 0, blank: `${base[k.id]}`,
            onSet: (v) => { const own = { ...p.spell } as Record<string, unknown>; if (v === null) delete own[k.id]; else own[k.id] = v; put('spell', Object.keys(own).length ? own : null) },
          }))
        }
        det.append(numbers)
      }
    } else if (p.gives === 'token') det.append(textField({ label: 'Word for the program', value: p.item ?? '', note: 'A program hears it as the token is taken.', onChange: (v) => put('item', v.trim()) }))
    else det.append(num('amount', 'How much', p.gives === 'health' ? '50' : '60', 5))
    det.append(num('again', 'Back after (s)', 'never', 5, 'Blank: it can be taken once.'))

    const how = group('How it is found', { collapsed: !p.reach && !p.afoot && !p.beam && !p.colour })
    const row = el('div', 'field')
    const input = el('input', 'colour-input')
    input.type = 'color'
    input.setAttribute('aria-label', 'Colour')
    input.value = p.colour ?? css(COLOUR[p.gives])
    input.onchange = () => put('colour', input.value, true)
    row.append(el('span', 'field-label', 'Colour'), input, button({ label: 'Its own', small: true, disabled: !p.colour, onClick: () => put('colour', null, true) }))
    bodyOf(how).append(
      num('reach', 'Taken from (m)', '1.4', 0.2),
      toggle({ label: 'Only on foot', value: !!p.afoot, onChange: (on) => put('afoot', on || null) }),
      toggle({ label: 'A light over it', note: 'Seen from far off.', value: !!p.beam, onChange: (on) => put('beam', on || null) }),
      row,
    )
    const when = group('When', { collapsed: !p.level && !p.waits })
    bodyOf(when).append(
      textField({ label: 'Only in level', value: p.level ?? '', placeholder: 'every level', note: 'The id of a level, as Levels shows it.', onChange: (v) => put('level', v.trim()) }),
      toggle({ label: 'Wait for a program', note: 'It is not there until a program calls for it.', value: !!p.waits, onChange: (on) => put('waits', on || null) }),
    )
    const where = group('Position', { collapsed: true })
    bodyOf(where).append(
      pair(
        numberField({ label: 'East (m)', value: p.at[0], step: 0.5, onSet: (v) => { p.at[0] = v!; this.changed(false) } }),
        numberField({ label: 'North (m)', value: p.at[1], step: 0.5, onSet: (v) => { p.at[1] = v!; this.changed(false) } }),
      ),
      numberField({ label: 'Height above sea level (m)', value: p.z, step: 0.5, blank: 'ground', onSet: (v) => put('z', v) }),
    )
    det.append(how, when, where, el('p', 'panel-hint', `A program finds it as ${p.id}.`), thingActions({ what: 'pick-up', onCopy: () => this.copy(p.id), onRemove: () => this.remove(p.id) }))
    return det
  }
}

const WHAT: Record<PickupGives, string> = {
  health: 'Gives health back.', breath: 'Gives back the breath that spells use.', weapon: 'A weapon for the hand, or rounds for one already held.',
  spell: 'Teaches a spell for the rest of the game.', token: 'Gives nothing itself: a program counts it.',
}
const THING: Record<PickupGives, string> = { health: 'health', breath: 'breath', weapon: 'a weapon', spell: 'a spell', token: 'a token' }
const tenth = (v: number) => Math.round(v * 10) / 10
const named = (p: PlacedPickup) => p.name || (p.item ? p.item.replace(/^./, (c) => c.toUpperCase()) : LABEL[p.gives])
