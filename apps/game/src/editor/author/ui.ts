// What every authoring tool's panel is built from: the tabs, the palette chips you drag onto the
// world, the list of what is placed with the selected thing opened under its row, and the few
// fields the shared control set in `src/ui/controls.ts` does not have.
// `el` is both imported and re-exported: a bare `export { el } from '...'` forwards it to this
// module's consumers WITHOUT binding it in this module's own scope, so nothing below could use it.
// (The frame banner that once lived here is `frameNotice` in store/frameguard.ts now.)
import { button, el } from '../../ui/shell'
import { badge, bodyOf, emptyState, group, select, slider as uiSlider, textField, toggle } from '../../ui/controls'
import type { IconName } from '../../ui/icons'

export { badge, bodyOf, button, el, emptyState, group, select, textField, toggle }

/**
 * A labelled range with its value, and a dot that tells you at a glance whether this knob is
 * still neutral — the whole point of an adjustment area is that almost every knob in it is.
 * Double-click the label to snap back to neutral.
 */
export function slider(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  neutral: number,
  note: string,
  onInput: (v: number) => void,
  more: { unit?: string; percent?: boolean } = {},
): HTMLElement {
  return uiSlider({ label, value, min, max, step, neutral, note, onInput, resettable: true, ...more })
}

/**
 * The two tabs every mode's panel has: what you can ADD, and what is PLACED.
 *
 * Rich, 2026-09-30: *"That has an assets/placed tab set… this would be a great formatting direction
 * to go in for everything in the place editor."* So this is the one strip every mode builds, with
 * the classes `Tabs` in ui/shell.ts emits (`tab-strip` / `tab`) so it IS that control and not a
 * lookalike. Each mode keeps its own `panelTab`; selecting something switches to the placed tab,
 * arming something switches to the palette.
 */
export function paneTabs(root: HTMLElement, tabs: { id: string; label: string }[], current: string, pick: (id: string) => void): void {
  const strip = el('div', 'tab-strip')
  strip.setAttribute('role', 'tablist')
  for (const t of tabs) {
    const b = el('button', `tab${current === t.id ? ' on' : ''}`)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.setAttribute('aria-selected', String(current === t.id))
    b.append(el('span', '', t.label))
    b.onclick = () => pick(t.id)
    strip.append(b)
  }
  root.append(strip)
}

/**
 * The drag protocol every palette shares. The canvas reads one MIME type and gets the mode and
 * the thing as JSON, so a new palette needs no new listener — see `dropThing` in main.ts.
 */
export const DROP_TYPE = 'text/apex-drop'

/**
 * A palette chip you can drag onto the world or click to arm.
 *
 * Rich, 2026-09-30: *"we can drag out of the 'place' palette but no other palette."* Every mode's
 * palette is made of these now: the same chip, the same drag, the same drop.
 */
export function dragChip(o: { mode: string; id: string; label: string; note?: string; on?: boolean; title?: string; colour?: string; onClick: () => void }): HTMLButtonElement {
  const b = el('button', `chip${o.on ? ' on' : ''}`) as HTMLButtonElement
  b.append(el('span', 'nm', o.label))
  b.type = 'button'
  b.dataset.id = o.id
  b.setAttribute('aria-pressed', String(!!o.on))
  if (o.note) b.append(el('span', 'chip-note', o.note))
  if (o.colour) { b.classList.add('keyed'); b.style.setProperty('--key', o.colour) }
  if (o.title) b.title = o.title
  b.draggable = true
  b.ondragstart = (e) => {
    e.dataTransfer?.setData(DROP_TYPE, JSON.stringify({ mode: o.mode, id: o.id }))
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
  }
  b.onclick = o.onClick
  return b
}

/** `#rrggbb` from a three.js colour number. */
export const css = (n: number) => `#${n.toString(16).padStart(6, '0')}`

/** The world's documents write a heading anticlockwise from east; a person reads a compass. */
export const toCompass = (yaw: number) => ((Math.round((90 - yaw) * 10) / 10) % 360 + 360) % 360
export const fromCompass = (deg: number) => ((Math.round((90 - deg) * 10) / 10) % 360 + 360) % 360

/**
 * What the tool is waiting for, and the ways out of it. Shown above everything while a piece is in
 * hand or an outline is half drawn, whichever tab is open.
 */
export function doing(text: string, ...actions: HTMLElement[]): HTMLElement {
  const n = el('div', 'doing')
  n.setAttribute('role', 'status')
  n.append(el('span', 'doing-text', text), ...actions)
  return n
}

export interface Thing {
  id: string
  name: string
  /** the second line: what it is, in a few words */
  sub?: string
  colour?: string
  /** something is wrong with it: said in the row, in the warning colour */
  bad?: string | null
}

/** Never more rows than this at once: a grown town is ten thousand buildings. */
export const MOST_ROWS = 200

/** Which of a long list to draw: those that match, the selected one always among them. */
export function shownThings<T extends Thing>(items: T[], find: string, selected: string | null, most = MOST_ROWS): { shown: T[]; matched: number } {
  const q = find.trim().toLowerCase()
  const hit = q ? items.filter((t) => `${t.name} ${t.sub ?? ''} ${t.id}`.toLowerCase().includes(q)) : items
  const shown = hit.slice(0, most)
  const sel = selected ? items.find((t) => t.id === selected) : null
  if (sel && !shown.includes(sel)) shown.unshift(sel)
  return { shown, matched: hit.length }
}

/**
 * What is placed, as a list, with the selected thing's fields opened under its own row.
 *
 * The list stays when something is selected (Rich, 2026-09-30: "The list of stunts disappears from
 * the editor when you select one"). Every row is a button, so it is reached and opened by keyboard.
 */
export function thingList<T extends Thing>(o: {
  items: T[]
  selected: string | null
  /** 'areas', 'zones': for the search box and the count */
  noun: string
  onPick: (id: string | null) => void
  onGo: (id: string) => void
  detail: (id: string) => HTMLElement
}): HTMLElement {
  const root = el('div', 'things')
  const list = el('div', 'list')
  const draw = () => {
    const { shown, matched } = shownThings(o.items, finds.get(o.noun) ?? '', o.selected)
    list.replaceChildren()
    for (const t of shown) {
      const on = t.id === o.selected
      const row = el('div', `list-row thing${on ? ' on sel' : ''}`)
      const main = el('button', 'list-main')
      main.type = 'button'
      main.dataset.thing = t.id
      main.setAttribute('aria-expanded', String(on))
      const nm = el('span', 'nm', t.name)
      main.append(nm)
      if (t.bad) main.append(el('span', 'list-sub bad', t.bad))
      else if (t.sub) main.append(el('span', 'list-sub', t.sub))
      main.onclick = () => o.onPick(on ? null : t.id)
      if (t.colour) { const dot = el('i', 'thing-dot'); dot.style.background = t.colour; row.append(dot) }
      row.append(main, button({ icon: 'viewfinder-circle', variant: 'ghost', small: true, title: `Go to ${t.name}`, key: t.id === o.selected ? 'C' : undefined, onClick: () => o.onGo(t.id) }))
      list.append(row)
      if (on) list.append(o.detail(t.id))
    }
    if (!shown.length) list.append(el('p', 'empty', `Nothing here matches “${(finds.get(o.noun) ?? '').trim()}”.`))
    if (matched > shown.length) list.append(el('p', 'empty', `The first ${MOST_ROWS} of ${matched.toLocaleString()} ${o.noun}. Search to see the others.`))
  }
  if (o.items.length > 12) {
    const f = textField({ label: `Search ${o.items.length.toLocaleString()} ${o.noun}`, value: finds.get(o.noun) ?? '', stack: true, onChange: () => {}, onInput: (v) => { finds.set(o.noun, v); draw() } })
    f.classList.add('thing-find')
    root.append(f)
  } else finds.delete(o.noun)
  draw()
  root.append(list)
  return root
}
/** what is typed in each list's search box, kept across a redraw */
const finds = new Map<string, string>()

/** Change the selected row's name as it is typed, without redrawing the list. */
export function renameRow(within: HTMLElement, name: string): void {
  const nm = within.closest('.things')?.querySelector('.thing.on .nm')
  if (nm) nm.textContent = name
}

/** The name, live in the list as it is typed. */
export function nameField(value: string, set: (v: string) => void): HTMLElement {
  const f: HTMLElement = textField({ label: 'Name', value, onChange: (v) => set(v), onInput: (v) => { set(v); renameRow(f, v || 'unnamed') } })
  return f
}

/** A number typed exactly. A blank or a word goes back to what it was, unless blank means something. */
export function numberField(o: {
  label: string
  value: number | null | undefined
  step?: number
  min?: number
  max?: number
  note?: string
  /** what blank means, shown while it is blank; without it a blank is refused */
  blank?: string
  onSet: (v: number | null) => void
}): HTMLElement {
  const show = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(Math.round(v * 100) / 100))
  let was = show(o.value)
  const f = textField({
    label: o.label, value: was, type: 'number', step: o.step, note: o.note, placeholder: o.blank,
    onChange: (raw) => {
      const input = f.querySelector('input')!
      const t = raw.trim()
      if (t === '' && o.blank !== undefined) { was = ''; return o.onSet(null) }
      let v = Number(t)
      if (t === '' || !Number.isFinite(v)) { input.value = was; return }
      if (o.min !== undefined) v = Math.max(o.min, v)
      if (o.max !== undefined) v = Math.min(o.max, v)
      was = show(v)
      input.value = was
      o.onSet(v)
    },
  })
  return f
}

/** Two short fields side by side: east and north, start and end. */
export function pair(a: HTMLElement, b: HTMLElement): HTMLElement {
  const n = el('div', 'field-pair')
  n.append(a, b)
  return n
}

/** The buttons under a thing's fields. Remove is last and asks nothing: undo puts it back. */
export function thingActions(o: { onCopy?: () => void; onRemove: () => void; what: string }, ...more: HTMLElement[]): HTMLElement {
  const n = el('div', 'panel-actions thing-actions')
  if (o.onCopy) n.append(button({ label: 'Copy', icon: 'document-duplicate', small: true, title: `Put another ${o.what} like this beside it`, onClick: o.onCopy }))
  n.append(...more, button({ label: 'Remove', icon: 'trash', variant: 'danger', key: 'Del', small: true, onClick: o.onRemove }))
  return n
}

/** Nothing placed yet: what would go here, and the way to the tab that adds it. */
export function nothingYet(o: { icon: IconName; title: string; text: string; add: string; onAdd: () => void }): HTMLElement {
  return emptyState({ icon: o.icon, title: o.title, text: o.text, actions: [button({ label: o.add, icon: 'plus', variant: 'primary', onClick: o.onAdd })] })
}

/**
 * A polygon hugging the road nearest a point: `halfLen` metres either way along it, `halfWidth`
 * either side. What a traffic level dropped on a road becomes. Site metres, x east, y north.
 */
export function roadStrip(
  chains: { index: number; length_m: number; half: number; at: (s: number) => { pos: { x: number; z: number }; dir: { x: number; z: number } } }[],
  pt: { x: number; y: number },
  halfLen: number,
  extraWidth = 3,
): [number, number][] | null {
  type Chain = (typeof chains)[number]
  let bestChain: Chain | null = null
  let bestS = 0
  let bestD = Infinity
  const consider = (c: Chain, s: number) => {
    const p = c.at(s).pos
    const d = Math.hypot(p.x - pt.x, -p.z - pt.y)
    if (d < bestD) { bestChain = c; bestS = s; bestD = d }
  }
  // coarse over every chain, then fine around the best: the chains are long and the answer only
  // needs to be within a metre
  for (const c of chains) for (let s = 0; s <= c.length_m; s += 20) consider(c, s)
  const coarse = bestChain as Chain | null
  if (coarse) for (let s = Math.max(0, bestS - 20); s <= Math.min(coarse.length_m, bestS + 20); s += 2) consider(coarse, s)
  const fine = bestChain as Chain | null
  const best = fine ? { chain: fine, s: bestS, d: bestD } : null
  if (!best || best.d > 40) return null
  const c = best.chain
  const s0 = Math.max(0, best.s - halfLen)
  const s1 = Math.min(c.length_m, best.s + halfLen)
  if (s1 - s0 < 10) return null
  const half = c.half + extraWidth
  const left: [number, number][] = []
  const right: [number, number][] = []
  for (let s = s0; s <= s1 + 1e-6; s += Math.min(10, (s1 - s0) / 4)) {
    const at = c.at(Math.min(s, s1))
    const x = at.pos.x, y = -at.pos.z
    const dx = at.dir.x, dy = -at.dir.z
    const l = Math.hypot(dx, dy) || 1
    left.push([+(x - (dy / l) * half).toFixed(1), +(y + (dx / l) * half).toFixed(1)])
    right.push([+(x + (dy / l) * half).toFixed(1), +(y - (dx / l) * half).toFixed(1)])
  }
  return [...left, ...right.reverse()]
}
