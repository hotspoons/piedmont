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
  DOES_IDS, NPC_KINDS, TEMPERS, colourOf, kindNote, resolveNpc, savePeople, validatePeople,
  type Does, type NpcKind, type NpcLook, type PeopleDoc, type PlacedNpc, type Temper,
} from '../../game/npc/npcspecs'
import { SPELLS, SPELL_IDS } from '../../game/powers/spells'
import { WEAPON_PRESETS } from '../../game/combat/weaponpresets'
import type { FrameVerdict } from '../store/framecheck'
import { frameNotice, guardFrame } from '../store/frameguard'
import { frameOf, loadDoc, nextId } from '../store/schema'
import { circle } from './pointmode'
import { bodyOf, button, css, doing, dragChip, el, fromCompass, group, nameField, nothingYet, numberField, pair, paneTabs, select, textField, thingActions, thingList, toCompass, toggle } from './ui'
import { slider, textArea } from '../../ui/controls'
import { ask } from '../../ui/shell'

type HeightAt = (x: number, y: number) => number

const LABEL: Record<NpcKind, string> = { 'passer-by': 'Passer-by', jogger: 'Jogger', 'player-character': 'All-rounder', sprinter: 'Sprinter', thug: 'Thug', guard: 'Guard', brute: 'Brute' }
/** what somebody of this kind is most likely wanted for: the palette's first guess, changed in the list */
const FIRST: Record<NpcKind, Partial<PlacedNpc>> = {
  'passer-by': { does: 'wander' }, jogger: { does: 'wander', radius: 80 }, 'player-character': { does: 'follow', team: 'player' },
  sprinter: { does: 'chase', team: 'rivals' }, thug: { does: 'fight', team: 'rivals' }, guard: { does: 'guard', team: 'rivals' }, brute: { does: 'guard', team: 'rivals' },
}
const SLOTS: { id: keyof NpcLook; label: string }[] = [{ id: 'top', label: 'Shirt' }, { id: 'legs', label: 'Trousers' }, { id: 'skin', label: 'Skin' }, { id: 'hair', label: 'Hair' }]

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
    this.doc = { version: 1, people: [] } // never the last world's, whatever happens to the read
    this.selected = null
    // not the game's own loader, which reads a broken file as an empty one: saving that would lose it
    const doc = await loadDoc<PeopleDoc>(`/sites/${slug}/people.json`, { version: 1, people: [] })
    this.restore({ ...doc, version: 1, people: Array.isArray(doc.people) ? doc.people : [] })
    this.dirty = false
  }

  /** Show this document instead: what was read, or a step undone. */
  restore(doc: PeopleDoc) {
    this.doc = doc
    this.frame = this.site ? guardFrame(doc, this.site, { polygons: [], points: doc.people.map((p) => ({ id: p.id, at: p.at })) }, 'people') : null
    if (!doc.people.some((p) => p.id === this.selected)) this.selected = null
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
    const colour = sideColour(r.team)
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
    if (e.key === 'Escape') { this.select(null); return true }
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
    await savePeople(this.slug, this.doc)
    this.dirty = false
    this.onChange()
    const n = this.doc.people.length
    return `${n} ${n === 1 ? 'person' : 'people'}`
  }

  panel(root: HTMLElement, go: (p: PlacedNpc) => void) {
    root.replaceChildren()
    const notice = frameNotice(this.frame, () => this.moveIntoFrame())
    if (notice) root.append(notice)
    if (this.arming) root.append(doing(`Click the ground to stand a ${LABEL[this.arming].toLowerCase()} there.`, button({ label: 'Cancel', key: 'Esc', small: true, onClick: () => this.arm(null) })))
    paneTabs(root, [{ id: 'kinds', label: 'Add' }, { id: 'people', label: `People (${this.doc.people.length})` }], this.panelTab, (id) => {
      this.panelTab = id as 'kinds' | 'people'
      this.onChange(true)
    })
    if (this.panelTab === 'kinds') return this.kindsTab(root)
    this.peopleTab(root, go)
  }

  private kindsTab(root: HTMLElement) {
    root.append(el('p', 'panel-hint', 'Put people in the world: passers-by, friends, a gang. Drag one onto the ground, or click them and then the ground. They are there whenever the world is played.'))
    const pal = el('div', 'palette one')
    for (const k of NPC_KINDS) pal.append(dragChip({ mode: 'people', id: k, label: LABEL[k], note: kindNote(k), on: this.arming === k, onClick: () => this.arm(this.arming === k ? null : k) }))
    root.append(pal)
  }

  private peopleTab(root: HTMLElement, go: (p: PlacedNpc) => void) {
    if (!this.doc.people.length) {
      return void root.append(nothingYet({ icon: 'user', title: 'Nobody here yet', text: 'Somebody to talk to, race past or fight.', add: 'Add somebody', onAdd: () => { this.panelTab = 'kinds'; this.onChange() } }))
    }
    root.append(thingList({
      items: this.doc.people.map((p) => {
        const does = resolveNpc(p as never, () => 0).does
        return { id: p.id, name: `${p.name}${(p.count ?? 1) > 1 ? ` ×${p.count}` : ''}`, sub: `${LABEL[p.kind ?? 'passer-by']} · ${DO[does].toLowerCase()} · ${sideName(p.team)}`, colour: css(sideColour(p.team)) }
      }),
      selected: this.selected,
      noun: 'people',
      onPick: (id) => this.select(id),
      onGo: (id) => { const p = this.by(id); if (p) go(p) },
      detail: (id) => this.detail(this.by(id)!),
    }))
  }

  private detail(p: PlacedNpc): HTMLElement {
    const det = el('div', 'detail')
    const r = resolveNpc(p as never, () => 0)
    // one place for "absent means the usual": a blank box or a slider put back removes the key
    const put = <K extends keyof PlacedNpc>(k: K, v: PlacedNpc[K] | null, structural = false) => {
      if (v === null || v === undefined) delete p[k]
      else p[k] = v
      this.changed(structural)
    }
    const num = <K extends keyof PlacedNpc>(k: K, label: string, usual: number, step: number, max?: number, note?: string) =>
      numberField({ label, value: p[k] as number | undefined, step, min: 0, max, note, blank: `${Math.round(usual * 10) / 10}`, onSet: (v) => put(k, v as PlacedNpc[K] | null) })

    det.append(
      nameField(p.name, (v) => { p.name = v.trim() || p.id; this.dirty = true; this.onChange(false) }),
      select<NpcKind>({ label: 'Kind', value: r.kind, options: NPC_KINDS.map((k) => ({ value: k, label: LABEL[k] })), note: kindNote(r.kind), onChange: (v) => put('kind', v, true) }),
      select<Does>({ label: 'What they do', value: r.does, options: DOES_IDS.filter((d) => d !== 'go' || r.does === 'go').map((d) => ({ value: d, label: DO[d] })), note: WHAT[r.does], onChange: (v) => put('does', v, true) }),
    )
    if (r.does === 'talk' || p.says?.length) {
      det.append(textArea({ label: 'What they say', value: (p.says ?? []).join('\n'), rows: 3, note: r.does === 'talk' ? 'One line each, said in turn to whoever comes close.' : 'Only somebody who talks says these.', onChange: (v) => { const l = v.split('\n').map((t) => t.trim()).filter(Boolean); put('says', l.length ? l : null) } }))
    }
    if (r.does !== 'stand' && r.does !== 'talk') det.append(num('radius', RADIUS[r.does] ?? 'Within (m)', r.radius, 1, 2000))

    const sides = [...new Set(['neutral', 'player', 'rivals', ...this.doc.people.map((q) => q.team ?? 'neutral')])]
    const fight = group('Sides and fighting', { collapsed: r.team === 'neutral' && !p.temper && !p.weapon && !p.spells?.length })
    bodyOf(fight).append(
      select({
        label: 'Side', value: r.team, note: 'Different sides fight each other. Nobody fights those on no side.',
        options: [...sides.map((v) => ({ value: v, label: sideName(v) })), { value: NEW_SIDE, label: 'A new side…' }],
        onChange: (v) => {
          if (v !== NEW_SIDE) return put('team', v === 'neutral' ? null : v, true)
          void ask({ title: 'A new side', label: 'Its name', ok: 'Add' }).then((name) => (name?.trim() ? put('team', name.trim(), true) : this.onChange()))
        },
      }),
      select<Temper | ''>({ label: 'When somebody hits them', value: p.temper ?? '', options: [{ value: '', label: `As usual: ${TEMPER[r.temper].toLowerCase()}` }, ...(Object.keys(TEMPERS) as Temper[]).map((t) => ({ value: t, label: TEMPER[t] }))], onChange: (v) => put('temper', v || null) }),
      select({ label: 'In their hand', value: p.weapon ?? '', options: [{ value: '', label: 'Nothing' }, ...WEAPON_PRESETS.filter((w) => w.doc.attach !== 'mount').map((w) => ({ value: w.id, label: w.name }))], onChange: (v) => put('weapon', v || null) }),
      textField({
        label: 'Spells', value: (p.spells ?? []).map((s) => (typeof s === 'string' ? s : s.id)).join(', '), placeholder: 'none', note: `Any of: ${SPELLS.map((s) => s.id).join(', ')}.`,
        // one with its own numbers keeps them
        onChange: (v) => { const l = v.split(/[\s,]+/).filter((id) => SPELL_IDS.includes(id as never)).map((id) => (p.spells ?? []).find((s) => typeof s !== 'string' && s.id === id) ?? id); put('spells', (l.length ? l : null) as PlacedNpc['spells'] | null, true) },
      }),
      slider({ label: 'Skill', value: r.skill, min: 0, max: 1, step: 0.05, neutral: 0.4, percent: true, resettable: true, note: 'How well they fight', onInput: (v) => put('skill', Math.abs(v - 0.4) < 0.001 ? null : v) }),
      num('sight', 'Notices others within (m)', 35, 1, 1000),
      num('health', 'Health', resolveNpc({ ...p, health: undefined } as never, () => 0).actor.body.health, 10, 60000),
      num('damage', 'Damage of a hit', resolveNpc({ ...p, damage: undefined } as never, () => 0).actor.combat.damage, 1, 10000),
      select<'hurt' | 'always' | 'never'>({ label: 'Health bar', value: p.bar ?? 'hurt', options: [{ value: 'hurt', label: 'Once hurt' }, { value: 'always', label: 'Always' }, { value: 'never', label: 'Never' }], onChange: (v) => put('bar', v === 'hurt' ? null : v) }),
    )
    det.append(fight)

    const look = group('Clothes and looks', { collapsed: !p.look })
    for (const { id, label } of SLOTS) {
      const hex = colourOf(p.look?.[id])
      const row = el('div', 'field')
      const input = el('input', 'colour-input')
      input.type = 'color'
      input.setAttribute('aria-label', label)
      input.value = css(hex ?? r.look[id])
      input.onchange = () => { p.look = { ...p.look, [id]: input.value }; this.changed() }
      const any = button({ label: 'Any', small: true, title: 'Let the game choose', disabled: hex === null, onClick: () => { if (p.look) { delete p.look[id]; if (!Object.keys(p.look).length) delete p.look } this.changed() } })
      row.append(el('span', 'field-label', label), input, any)
      bodyOf(look).append(row)
    }
    det.append(look)

    const when = group('How many, and when', { collapsed: !p.count && !p.level && !p.waits })
    bodyOf(when).append(
      numberField({ label: 'How many', value: p.count ?? 1, step: 1, min: 1, max: 60, note: 'More than one stand a few metres apart.', onSet: (v) => put('count', Math.round(v!) === 1 ? null : Math.round(v!), true) }),
      num('speed', 'Top speed (m/s)', resolveNpc({ ...p, speed: undefined } as never, () => 0).actor.move.run_ms, 0.5, 14),
      textField({ label: 'Only in level', value: p.level ?? '', placeholder: 'every level', note: 'The id of a level, as Levels shows it.', onChange: (v) => put('level', v.trim() || null) }),
      toggle({ label: 'Wait for a program', note: 'They are not there until a program calls for them.', value: !!p.waits, onChange: (on) => put('waits', on || null) }),
    )
    det.append(when)

    const where = group('Position', { collapsed: true })
    bodyOf(where).append(
      pair(
        numberField({ label: 'East (m)', value: p.at[0], step: 0.5, onSet: (v) => { p.at[0] = v!; this.changed(false) } }),
        numberField({ label: 'North (m)', value: p.at[1], step: 0.5, onSet: (v) => { p.at[1] = v!; this.changed(false) } }),
      ),
      numberField({ label: 'Faces (°)', value: toCompass(p.yaw_deg), step: 5, note: '0 is north, 90 is east. Z and X turn them.', onSet: (v) => { p.yaw_deg = fromCompass(v!); this.changed(false) } }),
      numberField({ label: 'Height above sea level (m)', value: p.z, step: 0.5, blank: 'ground', onSet: (v) => put('z', v) }),
    )
    det.append(where, el('p', 'panel-hint', `A program finds them as ${p.id}.`), thingActions({ what: 'person', onCopy: () => this.copy(p.id), onRemove: () => this.remove(p.id) }))
    return det
  }
}

const DO: Record<Does, string> = { stand: 'Stands about', wander: 'Wanders', follow: 'Follows you', guard: 'Guards this place', chase: 'Chases you', fight: 'Looks for a fight', flee: 'Runs away', talk: 'Talks', go: 'Goes somewhere' }
const WHAT: Record<Does, string> = {
  stand: 'Stays put, and turns to look at whoever comes close.', wander: 'Strolls about, off the road where they can.', follow: 'Keeps up with you, and fights anybody who fights you.',
  guard: 'Goes for any enemy who comes close, and goes back.', chase: 'Runs after you until they catch you.', fight: 'Finds the nearest enemy and fights them.', flee: 'Runs from the nearest enemy.',
  talk: 'Faces whoever comes close and says the next line.', go: 'A program sends them there.',
}
const RADIUS: Partial<Record<Does, string>> = { wander: 'Strays up to (m)', guard: 'Guards within (m)', follow: 'Stays within (m)' }
const TEMPER: Record<Temper, string> = { timid: 'Runs away', steady: 'Hits back until it is over', fierce: 'Hits back, and attacks enemies on sight' }
const NEW_SIDE = '\u0000new'
const sideName = (t?: string) => (!t || t === 'neutral' ? 'On no side' : t === 'player' ? 'On your side' : t === 'rivals' ? 'Rivals' : t)
const sideColour = (t?: string) => (!t || t === 'neutral' ? 0xb0b7bf : t === 'player' ? 0x4fc38a : 0xe0503a)
const tenth = (v: number) => Math.round(v * 10) / 10
