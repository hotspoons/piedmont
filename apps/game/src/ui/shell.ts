// The shell: the handful of containers both game UIs are built out of.
//
// No framework. This is a 3D viewer whose UI is a drawer, a dialog, some tabs and about two
// hundred fields — a framework would be the largest thing in the bundle and would buy a re-render
// loop nothing here needs, because the scene is the thing that redraws and it does so itself.
//
// What this file *does* buy is that every panel behaves the same way: one Escape key handler, one
// focus trap, one place that knows a dialog is open, one transition curve. That consistency is
// what the old panel did not have, and it is most of what "atrocious" meant.
import { icon, type IconName } from './icons'

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export interface ButtonOpts {
  label?: string
  icon?: IconName
  /** 'primary' fills with the accent, 'danger' is destructive, 'ghost' has no border */
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  /** shown in the tooltip after the label, e.g. 'Tab' */
  key?: string
  title?: string
  /**
   * Greyed out and unclickable.
   *
   * On the element rather than left to the handler: a button that looks pressable and does nothing
   * reads as a broken button, and "push" during a push is exactly the case — the second click is
   * a second push, not a no-op.
   */
  disabled?: boolean
  /** the compact height, for a button inside a row or a heading */
  small?: boolean
  onClick?: (ev: MouseEvent) => void
}

export function button(o: ButtonOpts): HTMLButtonElement {
  const b = el('button', `btn${o.variant && o.variant !== 'default' ? ` ${o.variant}` : ''}${o.small ? ' small' : ''}`)
  b.type = 'button'
  if (o.icon) b.append(icon(o.icon, 16))
  if (o.label) b.append(el('span', 'btn-label', o.label))
  if (!o.label && o.icon) b.classList.add('icon-only')
  const tip = [o.title ?? o.label, o.key ? `(${o.key})` : ''].filter(Boolean).join(' ')
  if (tip) b.title = tip
  if (!o.label) b.setAttribute('aria-label', o.title ?? o.icon ?? 'button')
  if (o.disabled) b.disabled = true
  if (o.onClick) b.onclick = o.onClick
  return b
}

/* ------------------------------------------------------------------------------------------- */

export interface Tab {
  id: string
  label: string
  icon?: IconName
  /** a heading in the strip above this tab and those after it, for a set with many */
  section?: string
  /** built once, the first time the tab is shown — some of these are hundreds of fields */
  build: (host: HTMLElement) => void
  /** shown again after it was built: what is in it may have changed elsewhere */
  shown?: () => void
  /** another tab was chosen: stop what draws or plays */
  left?: () => void
}

/**
 * A tab strip over a body, with the panels built lazily.
 *
 * Lazily matters here: the tuning tabs together are ~200 sliders, and building all of them to show
 * one is the difference between a dialog that opens instantly and one that hitches.
 */
export class Tabs {
  root = el('div', 'tabs')
  private strip = el('div', 'tab-strip')
  private body = el('div', 'tab-body')
  private built = new Set<string>()
  private panels = new Map<string, HTMLElement>()
  private buttons = new Map<string, HTMLButtonElement>()
  current = ''

  private tabs: Tab[]

  constructor(tabs: Tab[], onChange?: (id: string) => void) {
    this.tabs = tabs
    this.strip.setAttribute('role', 'tablist')
    let into: HTMLElement = this.strip
    for (const t of tabs) {
      if (t.section) {
        // a heading and its tabs go to the next line together
        into = el('div', 'tab-group')
        into.setAttribute('role', 'presentation')
        into.append(el('span', 'tab-section', t.section))
        this.strip.append(into)
      }
      const b = el('button', 'tab')
      b.type = 'button'
      b.dataset.tab = t.id
      b.setAttribute('role', 'tab')
      if (t.icon) b.append(icon(t.icon, 16))
      b.append(el('span', '', t.label))
      b.onclick = () => {
        this.show(t.id)
        onChange?.(t.id)
      }
      this.buttons.set(t.id, b)
      into.append(b)
      const panel = el('div', 'tab-panel')
      panel.setAttribute('role', 'tabpanel')
      panel.setAttribute('aria-label', t.label)
      panel.hidden = true
      this.panels.set(t.id, panel)
      this.body.append(panel)
    }
    // one stop in the tab order, arrows inside it: a strip of eleven is otherwise eleven presses
    this.strip.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
      if (!by && e.key !== 'Home' && e.key !== 'End') return
      e.preventDefault()
      e.stopPropagation()
      const n = this.tabs.length
      const at = this.tabs.findIndex((t) => t.id === this.current)
      const next = this.tabs[e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (at + by + n) % n]
      this.show(next.id)
      onChange?.(next.id)
      this.buttons.get(next.id)?.focus()
    })
    this.root.append(this.strip, this.body)
    if (tabs.length) this.show(tabs[0].id)
  }

  show(id: string) {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) return
    const panel = this.panels.get(id)!
    if (this.current && this.current !== id) this.tabs.find((t) => t.id === this.current)?.left?.()
    if (!this.built.has(id)) {
      tab.build(panel)
      this.built.add(id)
    } else if (this.current !== id) tab.shown?.()
    for (const [k, p] of this.panels) p.hidden = k !== id
    for (const [k, b] of this.buttons) {
      b.classList.toggle('on', k === id)
      b.setAttribute('aria-selected', String(k === id))
      b.tabIndex = k === id ? 0 : -1
    }
    this.current = id
    // a strip too long for its box scrolls: the chosen one is kept in it
    const on = this.buttons.get(id)!
    if (this.strip.scrollWidth > this.strip.clientWidth) on.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  /** a small number on a tab; none for zero */
  count(id: string, n: number) {
    const b = this.buttons.get(id)
    if (!b) return
    let c = b.querySelector('.count')
    if (!n) { c?.remove(); return }
    if (!c) b.append((c = el('span', 'count')))
    if (c.textContent !== String(n)) c.textContent = String(n)
  }

  /** What is on screen may have changed elsewhere: the same as leaving the tab and coming back. */
  again() {
    this.tabs.find((t) => t.id === this.current)?.shown?.()
  }

  /** Throw away a built panel so it is rebuilt next time it is shown (site changed, say). */
  invalidate(id?: string) {
    for (const k of id ? [id] : [...this.built]) {
      this.built.delete(k)
      this.panels.get(k)?.replaceChildren()
    }
    if (this.current && !this.built.has(this.current)) this.show(this.current)
  }
}

/* ------------------------------------------------------------------------------------------- */

/**
 * The open lightbox, if any. It sits ON TOP of a dialog, so Escape belongs to it first.
 *
 * Registered here rather than handled in the lightbox's own listener, because the app's Escape
 * handler is installed on `window` in the CAPTURE phase at start-up — and two capture listeners
 * on the same target run in REGISTRATION order, so a listener added later cannot get in front of
 * it. `stopImmediatePropagation` from the second one is too late: the first has already closed
 * the dialog. One handler that knows what is on top is the design this file already claims.
 */
let openLightbox: (() => void) | null = null

/**
 * The open dialogs, innermost LAST — so Escape and the scrim know what they are closing.
 *
 * A STACK, not a slot. `open()` used to close whatever was already open, on the reasoning that
 * one modal at a time is the whole point of a modal. But `ask` and `confirm` are dialogs too, so
 * asking a question from inside a panel closed the panel: pressing "New item" in the catalog made
 * the catalog vanish, the item was created into nothing, and what a person saw was their work
 * disappearing (Rich, 2026-09-28: "why after submitting the new item does it just disappear?").
 *
 * A prompt on top of the thing that raised it is the correct behaviour anyway. The stack is what
 * makes Escape mean "the innermost one" rather than "some dialog".
 */
const stack: Dialog[] = []
/** the body says which sides have a panel on them, so what is pinned there can step aside */
function markDocks() {
  document.body?.classList.toggle('dock-left', stack.some((d) => d.side === 'left'))
  document.body?.classList.toggle('dock-right', stack.some((d) => d.side === 'right'))
}
const top = () => stack[stack.length - 1] ?? null

/** what Tab can land on */
const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'

/** Is a dialog open? A page's single-letter shortcuts must not act behind one. */
export const dialogOpen = () => stack.length > 0

export interface DialogOpts {
  title: string
  /** can be dragged, resized and docked to a side (Dialog.dock) — for panels you work WITH, not modals */
  movable?: boolean
  icon?: IconName
  /** 'md' is the common settings size; 'lg' is for the tuning wall of sliders, 'xl' for a library */
  size?: 'sm' | 'md' | 'lg' | 'xl'
  onClose?: () => void
  /**
   * A veto on closing, for a panel with unsaved work in it.
   *
   * Returning false — or a promise of false — leaves the dialog open. It runs for every way out:
   * the X, Escape and a click on the backdrop, which is the point, because a person who has typed
   * into a form loses it to whichever one they happen to use.
   */
  beforeClose?: () => boolean | Promise<boolean>
  /**
   * First refusal on Escape, before the dialog closes.
   *
   * Returning true means the panel has dealt with it — a shape being drawn is cancelled, a
   * selection dropped — and the dialog stays open, so one Escape means "undo what I am doing",
   * not "throw away the panel". Returning false (or leaving this off) closes as it always did.
   */
  onEscape?: () => boolean
}

export class Dialog {
  root = el('div', 'dialog-scrim')
  panel = el('section', 'dialog')
  body = el('div', 'dialog-body')
  private foot = el('footer', 'dialog-foot')
  private lastFocus: Element | null = null
  /** float over a scrim, or a column at one side with the scene live beside it */
  private docked: 'float' | 'left' | 'right' = 'float'
  private size: { w: number; h: number } | null = null
  private at: { x: number; y: number } | null = null
  private prefKey: string
  /** permission granted by `beforeClose`, for exactly the one nested `close()` that follows it */
  private approved = false

  private o: DialogOpts

  constructor(o: DialogOpts) {
    this.o = o
    this.prefKey = `apex-dialog.${o.title.toLowerCase().replace(/\W+/g, '-')}.v1`
    this.panel.classList.add(`size-${o.size ?? 'md'}`)
    this.panel.setAttribute('role', 'dialog')
    this.panel.setAttribute('aria-modal', 'true')
    this.panel.setAttribute('aria-label', o.title)

    const head = el('header', 'dialog-head')
    if (o.icon) head.append(icon(o.icon, 18))
    head.append(el('h2', '', o.title))
    if (o.movable) {
      // DOCK, DON'T CLOSE. Tuning is a loop — move a slider, look at the world, move it again —
      // and a modal over a dimmed scene breaks the looking half of it (Rich, 2026-09-26). Docked,
      // the panel is a column at one side, the scrim goes away entirely and the scene is live
      // beside it. Floating, it can be dragged by its title bar and resized from its corner.
      head.append(
        button({ icon: 'chevron-left', variant: 'ghost', title: 'Dock to the left', onClick: () => this.dock('left') }),
        button({ icon: 'squares-2x2', variant: 'ghost', title: 'Float over the scene', onClick: () => this.dock('float') }),
        button({ icon: 'chevron-right', variant: 'ghost', title: 'Dock to the right', onClick: () => this.dock('right') }),
      )
      head.classList.add('draggable')
      this.makeDraggable(head)
    }
    head.append(button({ icon: 'x-mark', variant: 'ghost', title: 'Close', key: 'Esc', onClick: () => this.close() }))
    this.panel.append(head, this.body, this.foot)
    // Tab stays inside a modal. Docked, the panel is a neighbour of the scene and lets go.
    this.panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || this.docked !== 'float') return
      const all = [...this.panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null)
      if (!all.length) return
      const edge = e.shiftKey ? all[0] : all[all.length - 1]
      if (document.activeElement !== edge) return
      e.preventDefault()
      ;(e.shiftKey ? all[all.length - 1] : all[0]).focus()
    })
    if (o.movable) {
      const grip = el('div', 'dialog-grip')
      grip.title = 'Drag to resize'
      this.panel.append(grip)
      this.makeResizable(grip)
    }
    this.foot.hidden = true
    this.root.append(this.panel)

    // A click on the backdrop closes; a click that started inside and ended outside does not,
    // which is what makes dragging a slider to the edge of the dialog survivable.
    this.root.addEventListener('pointerdown', (e) => {
      // a docked panel has no backdrop to click: the rest of the screen is the scene, and clicks
      // belong to it
      // and only when it is the top one: a click on a question's backdrop must not close the
      // panel underneath it as well
      if (e.target === this.root && this.docked === 'float' && top() === this) this.close()
    })
    if (o.movable) {
      try {
        const pref = JSON.parse(localStorage.getItem(this.prefKey) ?? 'null') as { dock?: 'float' | 'left' | 'right'; size?: { w: number; h: number } | null; at?: { x: number; y: number } | null } | null
        if (pref) {
          this.size = pref.size ?? null
          this.at = pref.at ?? null
          if (this.at) { this.panel.style.left = `${this.at.x}px`; this.panel.style.top = `${this.at.y}px`; this.panel.classList.add('placed') }
          this.dock(pref.dock ?? 'float')
        }
      } catch { /* a fresh or blocked browser just gets the default */ }
    }
  }

  /**
   * Where the panel lives. `float` is the old modal, centred over a scrim; `left` and `right` are
   * a column down that side with NO scrim, so the scene stays visible and live while you work.
   * Remembered per dialog, because it is a working preference and not a mode.
   */
  dock(where: 'float' | 'left' | 'right') {
    this.docked = where
    this.root.classList.toggle('docked', where !== 'float')
    this.panel.classList.toggle('dock-left', where === 'left')
    this.panel.classList.toggle('dock-right', where === 'right')
    if (where !== 'float') {
      // a docked panel drops whatever it was dragged or resized to; the side decides its box
      this.panel.style.left = this.panel.style.top = this.panel.style.width = this.panel.style.height = ''
    } else if (this.size) {
      this.panel.style.width = `${this.size.w}px`
      this.panel.style.height = `${this.size.h}px`
    }
    this.savePrefs()
    markDocks()
  }

  private savePrefs() {
    try { localStorage.setItem(this.prefKey, JSON.stringify({ dock: this.docked, size: this.size, at: this.at })) } catch { /* private window */ }
  }

  /**
   * Freeze the panel's current size into an inline one. A floating dialog is `width: 100%` of a
   * full-screen backdrop with a max-width doing the real work, so the moment it is positioned and
   * the caps come off it would fill the window. Called before the first drag or resize.
   */
  private takeOwnBox() {
    if (this.size) return
    const r = this.panel.getBoundingClientRect()
    this.size = { w: Math.round(r.width), h: Math.round(r.height) }
    this.at = this.at ?? { x: Math.round(r.x), y: Math.round(r.y) }
    this.panel.style.width = `${this.size.w}px`
    this.panel.style.height = `${this.size.h}px`
    this.panel.style.left = `${this.at.x}px`
    this.panel.style.top = `${this.at.y}px`
    this.panel.classList.add('placed')
  }

  /** Drag the panel by its title bar; only while floating. */
  private makeDraggable(handle: HTMLElement) {
    handle.addEventListener('pointerdown', (e) => {
      if (this.docked !== 'float' || (e.target as HTMLElement).closest('button')) return
      e.preventDefault()
      handle.setPointerCapture(e.pointerId)
      this.takeOwnBox()
      const r = this.panel.getBoundingClientRect()
      const dx = e.clientX - r.left, dy = e.clientY - r.top
      const move = (m: PointerEvent) => {
        this.at = {
          x: Math.min(innerWidth - 120, Math.max(20 - r.width, m.clientX - dx)),
          y: Math.min(innerHeight - 40, Math.max(0, m.clientY - dy)),
        }
        this.panel.style.left = `${this.at.x}px`
        this.panel.style.top = `${this.at.y}px`
        this.panel.classList.add('placed')
      }
      const up = () => {
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', up)
        this.savePrefs()
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', up)
    })
  }

  /** Resize from the bottom-right grip; only while floating (a docked panel's width is the dock). */
  private makeResizable(grip: HTMLElement) {
    grip.addEventListener('pointerdown', (e) => {
      if (this.docked !== 'float') return
      e.preventDefault()
      e.stopPropagation()
      grip.setPointerCapture(e.pointerId)
      this.takeOwnBox()
      const r = this.panel.getBoundingClientRect()
      const x0 = e.clientX, y0 = e.clientY
      const move = (m: PointerEvent) => {
        this.size = {
          w: Math.round(Math.min(innerWidth - 40, Math.max(320, r.width + (m.clientX - x0)))),
          h: Math.round(Math.min(innerHeight - 40, Math.max(220, r.height + (m.clientY - y0)))),
        }
        this.panel.style.width = `${this.size.w}px`
        this.panel.style.height = `${this.size.h}px`
        this.panel.classList.add('placed')
      }
      const up = () => {
        grip.removeEventListener('pointermove', move)
        grip.removeEventListener('pointerup', up)
        this.savePrefs()
      }
      grip.addEventListener('pointermove', move)
      grip.addEventListener('pointerup', up)
    })
  }

  /** Buttons along the bottom. Called with none, the footer stays hidden. */
  footer(...nodes: (HTMLElement | null)[]): this {
    const real = nodes.filter(Boolean) as HTMLElement[]
    this.foot.replaceChildren(...real)
    this.foot.hidden = real.length === 0
    return this
  }

  open(): this {
    this.lastFocus = document.activeElement
    document.body.append(this.root)
    if (!stack.includes(this)) stack.push(this)
    // stacking is DOM order among equal z-indexes, and `append` already put this last — but a
    // dialog re-opened while another is above it would otherwise sit underneath it.
    else { stack.splice(stack.indexOf(this), 1); stack.push(this) }
    markDocks()
    // next frame, so the transition has a start state to move from
    requestAnimationFrame(() => this.root.classList.add('in'))
    // a docked panel must not steal focus: the keys belong to the car
    if (this.docked === 'float') {
      const first = this.body.querySelector<HTMLElement>(FOCUSABLE) ?? this.panel.querySelector<HTMLElement>(FOCUSABLE)
      first?.focus({ preventScroll: true })
    }
    return this
  }

  close() {
    /*
     * ASKING FIRST, WITHOUT ASKING FOREVER.
     *
     * The answer arrives in a microtask and the only way to act on it is to call `close()` again —
     * which asks again. The first version cleared its guard BEFORE that second call, so a
     * `beforeClose` that says yes produced an unbounded chain of microtasks: the queue never
     * drained, timers never ran, nothing painted, and the tab had to be killed (Rich, 2026-09-28:
     * "Closing the assets form freezes the tab and you need to wait to kill it so you can get the
     * aw snap! screen").
     *
     * So the flag is a one-shot permission that spans the nested call and is cleared after it.
     */
    if (this.o.beforeClose && !this.approved) {
      const answer = this.o.beforeClose()
      if (answer instanceof Promise) {
        // asking is itself a dialog, so this one stays where it is until the answer comes back
        void answer.then((ok) => {
          if (!ok) return
          this.approved = true
          this.close()
          this.approved = false
        })
        return
      }
      if (!answer) return
    }
    const i = stack.indexOf(this)
    if (i >= 0) stack.splice(i, 1)
    markDocks()
    this.root.classList.remove('in')
    const done = () => this.root.remove()
    // match --dur-2; if the transition never fires (reduced motion) remove on the next tick
    this.root.addEventListener('transitionend', done, { once: true })
    setTimeout(done, 300)
    this.o.onClose?.()
    ;(this.lastFocus as HTMLElement | null)?.focus?.()
  }

  get side() {
    return this.docked
  }

  get isOpen() {
    return stack.includes(this)
  }

  /** Ask the panel whether Escape is its business. True means it was consumed and we stay open. */
  escape(): boolean {
    return this.o.onEscape?.() ?? false
  }

  toggle() {
    if (this.isOpen) this.close()
    else this.open()
  }
}

/* ------------------------------------------------------------------------------------------- */

export interface DrawerItem {
  id: string
  label: string
  icon: IconName
  hint?: string
  key?: string
  onClick: () => void
}

/**
 * The hamburger drawer: the app's front door.
 *
 * Everything that is a *place to go* or a *thing to do to the whole app* lives here. Everything
 * that is a *setting* lives in the settings dialog. That split is the entire information
 * architecture, and keeping to it is why there is no longer a row of eleven unlabelled buttons.
 */
export class Drawer {
  root = el('aside', 'drawer')
  private scrim = el('div', 'drawer-scrim')
  private body = el('div', 'drawer-body')
  open = false

  constructor(title: string, subtitle = '') {
    const head = el('header', 'drawer-head')
    const h = el('div', 'drawer-title')
    h.append(el('h1', '', title))
    if (subtitle) h.append(el('p', 'drawer-sub', subtitle))
    head.append(h, button({ icon: 'x-mark', variant: 'ghost', title: 'Close menu', onClick: () => this.set(false) }))
    this.root.append(head, this.body)
    this.scrim.onclick = () => this.set(false)
    document.body.append(this.scrim, this.root)
  }

  section(label: string): HTMLElement {
    const s = el('div', 'drawer-section')
    if (label) s.append(el('h3', '', label))
    this.body.append(s)
    return s
  }

  /** A navigation row. Returns it so a caller can mark it current or update its hint. */
  item(into: HTMLElement, o: DrawerItem): HTMLButtonElement {
    const b = el('button', 'drawer-item')
    b.append(icon(o.icon, 18))
    const t = el('span', 'drawer-item-text')
    t.append(el('span', 'drawer-item-label', o.label))
    if (o.hint) t.append(el('span', 'drawer-item-hint', o.hint))
    b.append(t)
    if (o.key) b.append(el('kbd', '', o.key))
    b.onclick = () => {
      o.onClick()
      this.set(false)
    }
    into.append(b)
    return b
  }

  /** Anything that is not a row — a theme switch, a site picker. */
  custom(into: HTMLElement, node: HTMLElement) {
    into.append(node)
  }

  set(open: boolean) {
    this.open = open
    this.root.classList.toggle('in', open)
    this.scrim.classList.toggle('in', open)
    if (open) this.root.querySelector<HTMLElement>('button')?.focus()
  }

  toggle() {
    this.set(!this.open)
  }
}

/* ------------------------------------------------------------------------------------------- */

let toastHost: HTMLElement | null = null
let statusNode: HTMLElement | null = null

/**
 * A transient line of status over the scene.
 *
 * Replaces `#status`, which was a div that different parts of the app wrote into and then raced
 * each other to clear with their own setTimeout.
 */
/*
 * ASK AND CONFIRM, in the app rather than in the browser chrome.
 *
 * `prompt()` and `confirm()` work, and they look like 1998 — a grey box with the hostname above
 * it, no styling, no validation until you have already pressed OK, and on some browsers a
 * "prevent this page from creating additional dialogs" checkbox that silently disables the app.
 * There was a full Dialog class here the whole time; the native calls were shortcuts
 * (Rich, 2026-09-27: "got hit with this unintuitive mess ... make these more production grade").
 *
 * Both return a Promise, so the call sites read the same way the native ones did.
 */

/** One line of text, validated as it is typed. Resolves null if dismissed. */
export function ask(o: {
  title: string
  label: string
  value?: string
  placeholder?: string
  /** return a message to block OK, or null when the value is usable */
  validate?: (v: string) => string | null
  ok?: string
  icon?: IconName
}): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false
    const finish = (v: string | null) => { if (!done) { done = true; resolve(v) } }
    const d = new Dialog({ title: o.title, size: 'sm', icon: o.icon, onClose: () => finish(null) })

    const field = el('label', 'field text stack')
    field.append(el('span', 'field-label', o.label))
    const input = el('input', 'input wide')
    input.type = 'text'
    input.value = o.value ?? ''
    if (o.placeholder) input.placeholder = o.placeholder
    field.append(input)
    const why = el('p', 'field-error')
    why.hidden = true

    const accept = button({
      label: o.ok ?? 'OK',
      variant: 'primary',
      onClick: () => {
        const v = input.value.trim()
        const bad = o.validate?.(v) ?? (v ? null : `${o.label} is required`)
        if (bad) { why.textContent = bad; why.hidden = false; input.focus(); return }
        finish(v)
        d.close()
      },
    })
    // Validate WHILE TYPING, not after OK. A rule you are told about only once you have committed
    // is a rule you have to guess at.
    input.oninput = () => {
      const bad = o.validate?.(input.value.trim()) ?? null
      why.textContent = bad ?? ''
      why.hidden = !bad
      accept.disabled = !!bad || !input.value.trim()
    }
    input.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); accept.click() }
    }
    accept.disabled = !(o.value ?? '').trim()

    d.body.append(field, why)
    d.footer(button({ label: 'Cancel', onClick: () => d.close() }), accept).open()
    requestAnimationFrame(() => { input.focus(); input.select() })
  })
}

/** A yes/no. `danger` colours the confirming button, for the ones that destroy something. */
export function confirm(o: {
  title: string
  message: string
  ok?: string
  danger?: boolean
  icon?: IconName
}): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    const finish = (v: boolean) => { if (!done) { done = true; resolve(v) } }
    const d = new Dialog({ title: o.title, size: 'sm', icon: o.icon, onClose: () => finish(false) })
    d.body.append(el('p', 'dialog-message', o.message))
    d.footer(
      button({ label: 'Cancel', onClick: () => d.close() }),
      button({
        label: o.ok ?? 'OK',
        variant: o.danger ? 'danger' : 'primary',
        onClick: () => { finish(true); d.close() },
      }),
    ).open()
  })
}

export type ToastKind = 'info' | 'ok' | 'warn' | 'danger'

const TOAST_ICON: Record<ToastKind, IconName> = { info: 'information-circle', ok: 'check-circle', warn: 'exclamation-triangle', danger: 'exclamation-triangle' }

function toastBox(): HTMLElement {
  if (!toastHost) {
    toastHost = el('div', 'toasts')
    // announced by a screen reader without taking the focus
    toastHost.setAttribute('role', 'status')
    toastHost.setAttribute('aria-live', 'polite')
  }
  if (!toastHost.isConnected) document.body.append(toastHost)
  return toastHost
}

function toastNode(message: string, kind: ToastKind): HTMLElement {
  const n = el('div', `toast ${kind}`)
  n.append(icon(TOAST_ICON[kind], 16), el('span', 'toast-text', message))
  return n
}

function dismiss(n: HTMLElement) {
  n.classList.remove('in')
  setTimeout(() => n.remove(), 200)
}

/** Up to three at a time, newest at the bottom; the same words twice in a row are said once. */
export function toast(message: string, kind: ToastKind = 'info', ms = 3200) {
  clearStatus()
  if (ms <= 0) return status(message)
  const box = toastBox()
  const live = [...box.querySelectorAll<HTMLElement>('.toast.in')]
  for (const n of live) if (n.querySelector('.toast-text')?.textContent === message) n.remove()
  if (live.length >= 3) dismiss(live[0])
  const n = toastNode(message, kind)
  box.append(n)
  requestAnimationFrame(() => n.classList.add('in'))
  // a long sentence needs longer than a short one
  setTimeout(() => dismiss(n), Math.max(ms, Math.min(9000, message.length * 60)))
}

/** A message that stays until something replaces or clears it — loading, mostly. */
export function status(message: string) {
  if (!message) return clearStatus()
  if (!statusNode?.isConnected) {
    statusNode = toastNode(message, 'info')
    toastBox().prepend(statusNode)
  }
  const text = statusNode.querySelector('.toast-text')!
  if (text.textContent !== message) text.textContent = message
  statusNode.classList.add('in')
}

export function clearStatus() {
  if (statusNode) dismiss(statusNode)
  statusNode = null
}

/* ------------------------------------------------------------------------------------------- */

/**
 * One Escape handler for the whole app, and one place that knows whether a text field has focus.
 *
 * Call once at start-up. Returns nothing to unbind because both UIs live for the life of the page.
 */
export function installShellKeys(drawer: () => Drawer | null) {
  installTooltips()
  addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return
      const d = drawer()
      // a context menu is on top of everything, including a lightbox
      if (openMenu) {
        openMenu()
        e.stopPropagation()
        return
      }
      if (openLightbox) {
        openLightbox()
        e.stopPropagation()
      } else if (top()) {
        // the panel gets first refusal — Escape cancels a shape before it closes the dialog
        const t = top()!
        if (!t.escape()) t.close()
        e.stopPropagation()
      } else if (d?.open) {
        d.set(false)
        e.stopPropagation()
      }
    },
    true, // capture: the scene's own Escape handling must not get there first
  )
}

/** True when the keystroke is going into a text field and the app should keep its hands off. */
export function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  if (!t) return false
  if (t.isContentEditable || /^(input|select|textarea)$/i.test(t.tagName)) return true
  /*
   * THE EDIT CONTEXT API, which is how Monaco 0.57 takes text.
   *
   * It is neither an input nor a contenteditable: the focused element is a plain
   * `<div class="native-edit-context">` with `isContentEditable === false`, and the characters
   * reach it through an `EditContext` object rather than through the DOM. So every keystroke in
   * the code editor looked to this function like a keystroke at the page, and the world editor's
   * single-letter shortcuts fired: typing "n" in a program opened the new-world form and threw
   * away what had been typed (Rich, 2026-09-28: "as soon as I press n, takes me to the define
   * screen").
   *
   * Asked of the element first, because that is the platform feature and it is what any future
   * editor will use too; the class is the belt-and-braces for a browser without it.
   */
  if ((t as { editContext?: unknown }).editContext) return true
  return !!t.closest?.('.monaco-editor, [role="textbox"], [contenteditable]')
}

/*
 * A LIGHTBOX. Click a thumbnail, see the thing.
 *
 * Rich, 2026-09-28: "clicking a thumbnail should open it in a lightbox from that interface".
 *
 * Thumbnails in these panels are ~90 px wide and the things they stand for are decisions — which
 * of six drawings gets reconstructed into a mesh. You cannot make that decision at 90 px, and the
 * only way to see one properly was to open the file URL in another tab.
 *
 * It takes a LIST and an index rather than one image, because the decision is a comparison: the
 * arrow keys step through the set without going back to the grid between each one.
 */
export interface LightboxItem {
  src: string
  caption?: string
  /** marked as the current choice, whatever "choice" means to the caller */
  current?: boolean
}

export function lightbox(o: {
  items: LightboxItem[]
  index?: number
  /** an action on the item being looked at — "use this one", say. Closes after it runs. */
  action?: { label: string; icon?: IconName; onPick: (index: number) => void }
}): void {
  if (!o.items.length) return
  let i = Math.min(Math.max(0, o.index ?? 0), o.items.length - 1)

  const root = el('div', 'lightbox')
  const figure = el('figure', 'lightbox-figure')
  const img = el('img', 'lightbox-img')
  const cap = el('figcaption', 'lightbox-cap')
  figure.append(img, cap)

  const close = () => {
    removeEventListener('keydown', onKey, true)
    if (openLightbox === close) openLightbox = null
    root.classList.remove('in')
    setTimeout(() => root.remove(), 200)
  }
  const step = (by: number) => {
    i = (i + by + o.items.length) % o.items.length
    show()
  }
  function show() {
    const item = o.items[i]
    img.src = item.src
    img.alt = item.caption ?? ''
    cap.textContent = [item.caption, o.items.length > 1 ? `${i + 1} of ${o.items.length}` : '']
      .filter(Boolean).join(' · ')
    pick?.classList.toggle('hidden', !!item.current)
  }
  function onKey(e: KeyboardEvent) {
    // Escape is NOT handled here — see `openLightbox`. The app's handler runs first whatever this
    // one does, so it is the one that has to know a lightbox is on top.
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
    else return
  }

  const bar = el('div', 'lightbox-bar')
  let pick: HTMLButtonElement | null = null
  if (o.action) {
    pick = button({
      label: o.action.label,
      icon: o.action.icon,
      variant: 'primary',
      onClick: () => { o.action!.onPick(i); close() },
    })
    bar.append(pick)
  }
  bar.append(button({ icon: 'x-mark', variant: 'ghost', title: 'Close', key: 'Esc', onClick: close }))

  if (o.items.length > 1) {
    root.append(
      button({ icon: 'chevron-left', variant: 'ghost', title: 'Previous', onClick: () => step(-1) }),
    )
  }
  root.append(figure, bar)
  if (o.items.length > 1) {
    root.append(button({ icon: 'chevron-right', variant: 'ghost', title: 'Next', onClick: () => step(1) }))
  }
  // A click on the backdrop closes; one on the picture does not, so dragging to compare is safe.
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close() })
  // CAPTURE, because the editors bind their own Escape and arrow handlers on window and the
  // lightbox is on top of whatever raised it — the keys belong to it while it is open.
  addEventListener('keydown', onKey, true)
  openLightbox = close
  document.body.append(root)
  show()
  requestAnimationFrame(() => root.classList.add('in'))
}

/* ------------------------------------------------------------------------------------------- */

/**
 * A menu at a point — for right-clicking a row.
 *
 * Rich, 2026-09-28: "Context menu would be nice on the folder controls". The tree's actions are
 * icon buttons that appear on hover, which is fine for the two you use constantly and poor for the
 * six a folder has: at that count they are a row of unlabelled glyphs, and half of them are off
 * the end of a narrow inspector. The same actions, with their names on, on the button everybody
 * already presses to ask "what can I do with this".
 *
 * ONE OPEN AT A TIME, and it closes on anything that is not a choice: a click elsewhere, Escape,
 * a scroll, or the window changing size. A menu that survives the thing it was about scrolling
 * away is a menu that acts on something else.
 */
export interface MenuItem {
  label: string
  icon?: IconName
  danger?: boolean
  onPick: () => void
}

let openMenu: (() => void) | null = null

export function contextMenu(at: { x: number; y: number }, items: (MenuItem | 'separator')[]): void {
  openMenu?.()
  const root = el('div', 'ctx-menu')
  root.setAttribute('role', 'menu')
  const back = document.activeElement as HTMLElement | null
  const close = () => {
    openMenu = null
    removeEventListener('pointerdown', away, true)
    removeEventListener('resize', close)
    removeEventListener('wheel', close, true)
    root.remove()
  }
  const away = (e: PointerEvent) => { if (!root.contains(e.target as Node)) close() }

  for (const item of items) {
    if (item === 'separator') { root.append(el('div', 'ctx-sep')); continue }
    const b = el('button', `ctx-item${item.danger ? ' danger' : ''}`)
    if (item.icon) b.append(icon(item.icon, 14))
    b.setAttribute('role', 'menuitem')
    b.append(el('span', '', item.label))
    b.onclick = () => { close(); item.onPick() }
    root.append(b)
  }

  // placed off-screen first so it can be measured, then flipped if it would hang off an edge
  root.style.left = '-9999px'
  root.style.top = '0'
  document.body.append(root)
  const r = root.getBoundingClientRect()
  root.style.left = `${Math.max(4, Math.min(at.x, innerWidth - r.width - 4))}px`
  root.style.top = `${Math.max(4, Math.min(at.y, innerHeight - r.height - 4))}px`

  openMenu = () => { close(); back?.focus?.() }
  const rows = [...root.querySelectorAll<HTMLElement>('.ctx-item')]
  rows[0]?.focus({ preventScroll: true })
  root.addEventListener('keydown', (e) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!by) return
    e.preventDefault()
    e.stopPropagation()
    rows[(rows.indexOf(document.activeElement as HTMLElement) + by + rows.length) % rows.length]?.focus()
  })
  addEventListener('pointerdown', away, true)
  addEventListener('resize', close)
  addEventListener('wheel', close, true)
}

/** Close whatever menu or panel is hanging open. */
export const closePopover = () => openMenu?.()

/**
 * Hang a panel under a button: placed on screen, closed by a click elsewhere or a resize. Returns
 * the function that closes it. What is in it, and its keys, are the caller's.
 */
export function placePopover(root: HTMLElement, anchor: HTMLElement): () => void {
  openMenu?.()
  const close = () => {
    openMenu = null
    removeEventListener('pointerdown', away, true)
    removeEventListener('resize', close)
    anchor.setAttribute('aria-expanded', 'false')
    root.remove()
  }
  // a press on the button is the button's own: it closes the panel it opened
  const away = (e: PointerEvent) => { if (!root.contains(e.target as Node) && !anchor.contains(e.target as Node)) close() }
  const r = anchor.getBoundingClientRect()
  root.style.left = `${Math.max(8, r.left)}px`
  root.style.top = `${r.bottom + 6}px`
  document.body.append(root)
  anchor.setAttribute('aria-expanded', 'true')
  openMenu = () => { close(); anchor.focus?.() }
  addEventListener('pointerdown', away, true)
  addEventListener('resize', close)
  return close
}

/* ------------------------------------------------------------------------------------------- */

export interface Command {
  /** what it does, in the words on its button */
  label: string
  /** the heading it sits under */
  group: string
  /** extra words to match, and the quiet second line */
  hint?: string
  icon?: IconName
  key?: string
  run: () => void
}

/** Every word typed must be somewhere in the text. A match at the start of a word ranks first. */
export function matchCommand(q: string, c: Pick<Command, 'label' | 'group' | 'hint'>): number {
  const label = c.label.toLowerCase()
  const all = `${label} ${c.group} ${c.hint ?? ''}`.toLowerCase()
  let score = 0
  for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    if (!all.includes(w)) return -1
    score += label.startsWith(w) ? 4 : label.includes(` ${w}`) ? 3 : label.includes(w) ? 2 : 1
  }
  return score
}

let paletteOpen: (() => void) | null = null

/**
 * The command palette: type a few letters, press Enter.
 *
 * The commands are asked for each time it opens, so a list of worlds is the list of now.
 */
export function commandPalette(commands: () => Command[], placeholder = 'Search for a screen, a world or an action') {
  if (paletteOpen) { paletteOpen(); return }
  const all = commands()
  const back = document.activeElement as HTMLElement | null
  const scrim = el('div', 'cmdk-scrim')
  const box = el('div', 'cmdk')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', 'Command palette')
  const field = el('div', 'cmdk-field')
  const input = el('input')
  input.placeholder = placeholder
  input.setAttribute('aria-label', placeholder)
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-expanded', 'true')
  input.setAttribute('aria-controls', 'cmdk-list')
  field.append(icon('magnifying-glass', 18), input, el('kbd', '', 'Esc'))
  const list = el('div', 'cmdk-list')
  list.id = 'cmdk-list'
  list.setAttribute('role', 'listbox')
  box.append(field, list)
  scrim.append(box)

  let shown: Command[] = []
  let at = 0
  const close = () => { paletteOpen = null; removeEventListener('keydown', keys, true); scrim.remove(); back?.focus?.() }
  const run = (c?: Command) => { if (c) { close(); c.run() } }
  const mark = () => {
    list.querySelectorAll('.list-row').forEach((n, i) => {
      n.classList.toggle('on', i === at)
      n.setAttribute('aria-selected', String(i === at))
      if (i === at) { n.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', n.id) }
    })
  }
  const draw = () => {
    const q = input.value.trim()
    shown = q
      ? all.map((c) => ({ c, s: matchCommand(q, c) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.c)
      : all.slice(0, 80)
    at = 0
    list.replaceChildren()
    let group = ''
    shown.forEach((c, i) => {
      if (!q && c.group !== group) list.append(el('div', 'cmdk-group', (group = c.group)))
      const row = el('button', 'list-row')
      row.type = 'button'
      row.id = `cmdk-${i}`
      row.tabIndex = -1
      row.setAttribute('role', 'option')
      if (c.icon) row.append(icon(c.icon, 16))
      const main = el('span', 'list-main')
      main.append(el('span', 'list-title', c.label))
      if (c.hint) main.append(el('span', 'list-sub', c.hint))
      row.append(main)
      if (q) row.append(el('span', 'list-end', c.group))
      if (c.key) row.append(el('kbd', '', c.key))
      row.onpointermove = () => { if (at !== i) { at = i; mark() } }
      row.onclick = () => run(c)
      list.append(row)
    })
    if (!shown.length) list.append(el('p', 'empty', `Nothing matches "${q}"`))
    mark()
  }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
    else if (e.key === 'ArrowDown') { at = Math.min(shown.length - 1, at + 1); mark() }
    else if (e.key === 'ArrowUp') { at = Math.max(0, at - 1); mark() }
    else if (e.key === 'Enter') run(shown[at])
    else if (e.key !== 'Tab') { e.stopPropagation(); return }
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  input.oninput = draw
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close() })
  addEventListener('keydown', keys, true)
  paletteOpen = close
  document.body.append(scrim)
  draw()
  input.focus()
}

/**
 * Tooltips in the page's own style, from the `title` every control already has.
 *
 * The title is lifted off while the tip shows, or the browser would draw its own over it, and put
 * back after. A control focused from the keyboard shows its tip too, which a native title never does.
 */
export function installTooltips() {
  const tip = el('div', 'tip')
  tip.setAttribute('role', 'tooltip')
  let owner: HTMLElement | null = null
  let text = ''
  let timer = 0
  const hide = () => {
    clearTimeout(timer)
    if (owner && text && !owner.title) owner.title = text
    owner = null
    tip.classList.remove('in')
  }
  const show = (n: HTMLElement) => {
    if (n === owner) return
    hide()
    // a button that already says it needs no bubble that says it again
    if (!n.title || n.title === n.textContent?.trim()) return
    owner = n
    text = n.title
    n.removeAttribute('title')
    timer = window.setTimeout(() => {
      if (!owner?.isConnected) return hide()
      tip.textContent = text
      if (!tip.isConnected) document.body.append(tip)
      const r = owner.getBoundingClientRect()
      const t = tip.getBoundingClientRect()
      const below = r.bottom + 8 + t.height < innerHeight
      tip.style.left = `${Math.max(6, Math.min(innerWidth - t.width - 6, r.left + r.width / 2 - t.width / 2))}px`
      tip.style.top = `${below ? r.bottom + 8 : r.top - t.height - 8}px`
      tip.classList.add('in')
    }, 350)
  }
  addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return
    const n = (e.target as Element | null)?.closest?.<HTMLElement>('[title]')
    if (n) show(n)
    else if (owner && !owner.contains(e.target as Node)) hide()
  })
  addEventListener('focusin', (e) => {
    const n = e.target as HTMLElement
    if (n.title && n.matches(':focus-visible') && !n.matches('input, select, textarea')) show(n)
    else hide()
  })
  addEventListener('pointerdown', hide, true)
  addEventListener('scroll', hide, true)
  addEventListener('keydown', hide, true)
}
