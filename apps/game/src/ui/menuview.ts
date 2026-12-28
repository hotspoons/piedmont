// The Escape menu on screen: a list down the left, and what the chosen line holds on the right.
//
// The sections are DATA (gamemenu.ts makes them) and this file draws them and moves the cursor. The
// items are the engine's own `MenuItem` kinds, so a setting is still a getter and a setter; what is
// different from the engine's MenuStack is that a section shows its contents while you are only
// looking at the list, and that a switch is a switch and a slider is a slider under the mouse.
//
// Nothing here runs per frame except `handle`, which reads twelve booleans. The DOM is built when a
// section is opened and touched when a value changes.
import type { MenuItem } from '@apex/engine/app/Menus'
import type { UiEdges } from '@apex/engine/input/UiEdges'
import { icon, type IconName } from './icons'
import { el } from './shell'

export interface MenuSection {
  id: string
  label: string
  icon: IconName
  /** a quiet word beside it: the season in force, "off" */
  value?: () => string
  /** a line at the top of the right side */
  note?: string
  danger?: boolean
  /** start a new block in the list */
  gap?: boolean
  /** choose it and this happens, with nothing to show on the right */
  run?: () => void
  /** what the right side holds */
  items?: () => MenuItem[]
}

export interface MenuHead { title: string; place: string; detail: string }

/** up to this many options are all on screen at once; more and the row steps through them */
const SEGMENTS = 4
const SEGMENT_CHARS = 30

interface Row { item: MenuItem; el: HTMLElement; sync: () => void }

export class MenuView {
  readonly el = el('div', 'menu hidden')
  private nav = el('nav', 'menu-nav')
  private pane = el('section', 'menu-pane')
  private foot = el('footer', 'menu-foot')
  private sections: MenuSection[] = []
  private navRows: HTMLButtonElement[] = []
  private rows: Row[] = []
  private at = 0
  private row = -1
  private inPane = false
  private cover: { node: HTMLElement; back: () => void } | null = null
  private head: MenuHead = { title: '', place: '', detail: '' }
  onNavigate: (() => void) | null = null
  onSelect: (() => void) | null = null
  /** back, from the list itself */
  onLeave: (() => void) | null = null
  /** the names of the keys, for the line at the bottom */
  hints: () => { select: string; back: string; adjust: string } = () => ({ select: 'Enter', back: 'Esc', adjust: '← →' })

  constructor(parent: HTMLElement) {
    this.el.setAttribute('role', 'dialog')
    this.el.setAttribute('aria-modal', 'true')
    this.el.setAttribute('aria-label', 'Pause menu')
    const box = el('div', 'menu-box')
    box.append(this.nav, this.pane, this.foot)
    this.el.append(box)
    parent.append(this.el)
  }

  get open(): boolean { return !this.el.classList.contains('hidden') }
  get section(): string | null { return this.open ? (this.sections[this.at]?.id ?? null) : null }
  /** is the cursor on the right side? */
  get inside(): boolean { return this.inPane }

  show(head: MenuHead, sections: MenuSection[], at = sections[0]?.id, inside = false): void {
    this.head = head
    this.sections = sections
    this.at = Math.max(0, sections.findIndex((s) => s.id === at))
    this.el.classList.remove('hidden')
    this.uncover()
    this.drawNav()
    this.drawPane()
    this.enter(inside && this.rows.length > 0)
  }

  close(): void {
    this.uncover()
    this.el.classList.add('hidden')
  }

  /** read every value again; the shape of the menu has not changed */
  refresh(): void {
    if (!this.open) return
    for (const r of this.rows) r.sync()
    this.navRows.forEach((b, i) => {
      const v = b.querySelector('.menu-nav-value')
      const t = this.sections[i].value?.() ?? ''
      if (v && v.textContent !== t) v.textContent = t
    })
  }

  /** the sections changed under an open menu: draw again, the cursor where it was if that is still there */
  redraw(sections: MenuSection[]): void {
    const id = this.sections[this.at]?.id
    const label = this.rows[this.row]?.item.label
    const inside = this.inPane
    this.sections = sections
    this.at = Math.max(0, sections.findIndex((s) => s.id === id))
    this.drawNav()
    this.drawPane()
    const at = this.rows.findIndex((r) => r.item.label === label && r.item.kind !== 'info')
    if (at >= 0) this.row = at
    this.enter(inside && this.sections[this.at]?.id === id && this.rows.some((r) => r.item.kind !== 'info'))
  }

  /** something over the right side that owns the keys: a rebind being captured */
  overlay(node: HTMLElement, back: () => void): void {
    this.uncover()
    const c = el('div', 'menu-cover')
    c.append(node)
    this.pane.append(c)
    this.cover = { node: c, back }
  }
  uncover(): void {
    this.cover?.node.remove()
    this.cover = null
  }

  /** one step back. False when there was nowhere to go but out. */
  back(): boolean {
    if (this.cover) { this.cover.back(); return true }
    if (this.inPane) { this.enter(false); this.onNavigate?.(); return true }
    return false
  }

  handle(ui: UiEdges): void {
    if (!this.open || this.cover) return
    if (ui.back) { if (!this.back()) this.onLeave?.(); return }
    if (this.inPane) {
      if (ui.menuUp) this.stepRow(-1)
      if (ui.menuDown) this.stepRow(1)
      const r = this.rows[this.row]
      if (!r) return
      if (ui.menuLeft) this.adjust(r, -1)
      if (ui.menuRight) this.adjust(r, 1)
      if (ui.confirm) this.confirm(r)
      return
    }
    if (ui.menuUp) this.stepNav(-1)
    if (ui.menuDown) this.stepNav(1)
    if (ui.confirm || (ui.menuRight && this.sections[this.at]?.items)) this.choose(this.at)
  }

  // ---- the list ------------------------------------------------------------------------------

  private drawNav(): void {
    const head = el('header', 'menu-head')
    head.append(el('h1', '', this.head.title), el('p', 'menu-place', this.head.place))
    if (this.head.detail) head.append(el('p', 'menu-detail', this.head.detail))
    const list = el('div', 'menu-list')
    this.navRows = this.sections.map((s, i) => {
      const b = el('button', `item menu-nav-row${s.danger ? ' danger' : ''}${s.gap ? ' gap' : ''}`)
      b.type = 'button'
      b.append(icon(s.icon, 18), el('span', 'label', s.label))
      if (s.value) b.append(el('span', 'menu-nav-value', s.value()))
      if (s.items) b.append(icon('chevron-right', 14))
      // the mouse on the list has the list, wherever the cursor was: it used to stay on the right side until Escape
      b.onpointermove = (e) => {
        if ((!e.movementX && !e.movementY) || e.buttons || this.cover || (this.at === i && !this.inPane)) return
        if (this.at !== i) { this.inPane = false; this.setNav(i) }
        this.enter(false)
      }
      b.onclick = () => this.choose(i)
      list.append(b)
      return b
    })
    this.nav.replaceChildren(head, list)
  }

  private setNav(i: number): void {
    this.at = i
    this.drawPane()
    this.markNav()
  }

  private stepNav(by: number): void {
    const n = this.sections.length
    if (!n) return
    this.setNav((this.at + by + n) % n)
    this.navRows[this.at]?.scrollIntoView({ block: 'nearest' })
    this.onNavigate?.()
  }

  private choose(i: number): void {
    const s = this.sections[i]
    if (!s) return
    if (i !== this.at) { this.at = i; this.drawPane() }
    this.onSelect?.()
    if (s.run) s.run()
    else this.enter(true)
  }

  private markNav(): void {
    this.navRows.forEach((b, i) => {
      const on = i === this.at
      b.classList.toggle('selected', on && !this.inPane)
      b.classList.toggle('current', on)
      if (on) b.setAttribute('aria-current', 'true')
      else b.removeAttribute('aria-current')
    })
    if (!this.inPane) this.navRows[this.at]?.focus({ preventScroll: true })
  }

  /** move the cursor to the right side, or back to the list */
  private enter(on: boolean): void {
    const free = (r?: Row) => !!r && r.item.kind !== 'info'
    if (on && !this.rows.some(free)) on = false
    this.inPane = on
    this.el.classList.toggle('inside', on)
    if (on && !free(this.rows[this.row])) this.row = this.rows.findIndex(free)
    this.markNav()
    this.markRow()
    this.hint()
  }

  // ---- the right side --------------------------------------------------------------------------

  private drawPane(): void {
    const s = this.sections[this.at]
    this.uncover()
    this.rows = []
    this.row = -1
    if (!s?.items) {
      this.pane.replaceChildren()
      this.pane.classList.add('bare')
      return
    }
    this.pane.classList.remove('bare')
    const head = el('header', 'menu-pane-head')
    const back = el('button', 'btn ghost icon-only menu-back')
    back.type = 'button'
    back.setAttribute('aria-label', 'Back to the menu')
    back.append(icon('chevron-left', 18))
    back.onclick = () => this.enter(false)
    head.append(back, el('h2', '', s.label))
    const body = el('div', 'menu-rows')
    if (s.note) body.append(el('p', 'menu-note', s.note))
    this.rows = s.items().map((item, i) => {
      const r = this.makeRow(item)
      if (item.kind !== 'info') {
        r.el.onpointermove = (e) => { if ((e.movementX || e.movementY) && (this.row !== i || !this.inPane)) this.setRow(i) }
        r.el.onpointerdown = () => this.setRow(i)
      }
      body.append(r.el)
      return r
    })
    this.pane.replaceChildren(head, body)
  }

  private makeRow(item: MenuItem): Row {
    const row = el('div', `item menu-row ${item.kind}`)
    const text = el('span', 'label', item.label)
    if ('hint' in item && item.hint) text.append(el('span', 'hint', item.hint))
    row.append(text)
    let sync = () => {}
    const say = (role: string, now?: string) => {
      if (row.getAttribute('role') !== role) row.setAttribute('role', role)
      row.setAttribute('aria-label', now === undefined ? item.label : `${item.label}, ${now}`)
    }
    if (item.kind !== 'info') row.tabIndex = -1

    if (item.kind === 'info') {
      row.classList.toggle('heading', !item.value)
      if (item.value) {
        const v = el('span', 'value')
        row.append(v)
        sync = () => keycaps(v, item.value!())
      }
    } else if (item.kind === 'action') {
      row.classList.toggle('danger', !!item.danger)
      row.append(icon('chevron-right', 14))
      say('button')
      row.onclick = () => this.confirm(this.rows.find((r) => r.el === row))
    } else if (item.kind === 'toggle') {
      const track = el('span', 'switch-track')
      track.append(el('span', 'switch-thumb'))
      row.append(track)
      sync = () => {
        const on = item.get()
        row.classList.toggle('on', on)
        say('switch', on ? 'on' : 'off')
        row.setAttribute('aria-checked', String(on))
      }
      row.onclick = () => this.confirm(this.rows.find((r) => r.el === row))
    } else if (item.kind === 'choice') {
      const set = (i: number) => { item.set(i); this.changed() }
      if (item.options.length <= SEGMENTS && item.options.join('').length <= SEGMENT_CHARS) {
        const box = el('span', 'segmented')
        const bs = item.options.map((o, i) => {
          const b = el('button', 'seg', o)
          b.type = 'button'
          b.tabIndex = -1
          b.onclick = (e) => { e.stopPropagation(); if (item.get() !== i) set(i) }
          return b
        })
        box.append(...bs)
        row.append(box)
        sync = () => {
          const at = item.get()
          bs.forEach((b, i) => b.classList.toggle('on', i === at))
          say('group', item.options[at])
        }
      } else {
        const v = el('span', 'v')
        const step = (by: number, name: IconName, what: string) => {
          const b = el('button', 'step')
          b.type = 'button'
          b.tabIndex = -1
          b.setAttribute('aria-label', what)
          b.append(icon(name, 14))
          b.onclick = (e) => { e.stopPropagation(); set((item.get() + by + item.options.length) % item.options.length) }
          return b
        }
        const box = el('span', 'value stepper')
        box.append(step(-1, 'chevron-left', 'Previous'), v, step(1, 'chevron-right', 'Next'))
        row.append(box)
        sync = () => { v.textContent = item.options[item.get()] ?? ''; say('group', v.textContent) }
      }
    } else if (item.kind === 'slider') {
      const fmt = item.format ?? ((v: number) => String(v))
      const range = el('input', 'range')
      range.type = 'range'
      range.tabIndex = -1
      range.min = String(item.min)
      range.max = String(item.max)
      // a drag is fine-grained; the keys move by the item's own step
      range.step = String(item.step >= 1 ? 1 : item.step / 10)
      range.setAttribute('aria-label', item.label)
      const v = el('span', 'v')
      range.oninput = () => { item.set(Number(range.value)); this.changed() }
      const box = el('span', 'value')
      box.append(range, v)
      row.append(box)
      sync = () => {
        const x = item.get()
        if (document.activeElement !== range || Number(range.value) !== x) range.value = String(x)
        range.style.setProperty('--fill', `${((x - item.min) / (item.max - item.min || 1)) * 100}%`)
        v.textContent = fmt(x)
        say('group', v.textContent)
      }
    } else {
      const v = el('span', 'value')
      const clear = el('button', 'btn ghost icon-only small')
      clear.type = 'button'
      clear.tabIndex = -1
      clear.title = 'Take the keys off this'
      clear.setAttribute('aria-label', `Take the keys off ${item.label}`)
      clear.append(icon('x-mark', 14))
      clear.onclick = (e) => { e.stopPropagation(); item.onClear(); this.changed() }
      row.append(v, clear)
      sync = () => { keycaps(v, item.get()); say('button', item.get()) }
      row.onclick = () => this.confirm(this.rows.find((r) => r.el === row))
    }
    sync()
    return { item, el: row, sync }
  }

  /** one setting can move another (a detail level resets others): read them all again */
  private changed(): void {
    this.refresh()
  }

  private setRow(i: number): void {
    this.row = i
    if (!this.inPane) this.enter(true)
    else this.markRow()
  }

  private stepRow(by: number): void {
    const n = this.rows.length
    for (let k = 1, i = this.row; k <= n; k++) {
      i = (i + by + n) % n
      if (this.rows[i].item.kind !== 'info') { this.row = i; break }
    }
    this.markRow()
    // the heading above the first row comes into view with it
    const first = this.rows.findIndex((r) => r.item.kind !== 'info') === this.row
    if (first) this.pane.querySelector('.menu-rows')?.scrollTo({ top: 0 })
    else this.rows[this.row]?.el.scrollIntoView({ block: 'nearest' })
    this.onNavigate?.()
  }

  private markRow(): void {
    this.rows.forEach((r, i) => r.el.classList.toggle('selected', this.inPane && i === this.row))
    const now = this.rows[this.row]?.el
    // a range being dragged keeps its focus, or the drag ends under the finger
    if (this.inPane && now && !now.contains(document.activeElement)) now.focus({ preventScroll: true })
    this.hint()
  }

  private adjust(r: Row, by: number): void {
    const it = r.item
    if (it.kind === 'toggle') it.set(by > 0)
    else if (it.kind === 'choice') it.set((it.get() + by + it.options.length) % it.options.length)
    else if (it.kind === 'slider') it.set(Math.min(it.max, Math.max(it.min, Number((it.get() + by * it.step).toFixed(4)))))
    else if (by < 0) { this.enter(false); this.onNavigate?.(); return }
    else return
    this.changed()
    this.onNavigate?.()
  }

  private confirm(r?: Row): void {
    if (!r) return
    const it = r.item
    this.onSelect?.()
    if (it.kind === 'action') it.onSelect()
    else if (it.kind === 'toggle') it.set(!it.get())
    else if (it.kind === 'choice') it.set((it.get() + 1) % it.options.length)
    else if (it.kind === 'remap') it.onRemap()
    this.changed()
  }

  private hint(): void {
    const h = this.hints()
    const kind = this.inPane ? this.rows[this.row]?.item.kind : null
    const parts: [string, string][] = !this.inPane
      ? [[h.select, 'choose'], [h.back, 'back to the world']]
      : kind === 'choice' || kind === 'slider' ? [[h.adjust, 'change'], [h.back, 'back']]
        : kind === 'toggle' ? [[h.select, 'switch'], [h.back, 'back']]
          : kind === 'remap' ? [[h.select, 'set a new key'], [h.back, 'back']] : [[h.select, 'choose'], [h.back, 'back']]
    this.foot.replaceChildren(...parts.map(([k, what]) => {
      const n = el('span')
      n.append(el('kbd', '', k), what)
      return n
    }))
  }
}

/** "W / ↑ · RT" as key caps: the words between the separators are keys */
function keycaps(host: HTMLElement, text: string): void {
  if (host.dataset.text === text) return
  host.dataset.text = text
  host.replaceChildren()
  for (const [i, part] of text.split('·').entries()) {
    for (const k of part.split(' / ')) {
      const t = k.trim()
      if (t && t !== '—') host.append(el('kbd', i ? 'pad' : '', t))
    }
  }
  if (!host.childElementCount) host.append(el('span', 'none', 'not set'))
}
