// What the vehicle, actor and weapon forms have in common: a card that says what the numbers add up to,
// problems shown on the field they are about, and a redraw that leaves the person where they were.
import { focusField, keepScroll, setFieldError, textField } from '../../ui/controls'
import { el } from '../../ui/shell'

/* ---- the card on top ------------------------------------------------------------------------- */

export interface Glance {
  label: string
  value: string
  /** the small line under the number */
  note?: string
}

/** Four or five results of the whole form. `set` may be called on every step of a drag. */
export function glanceCard(): { el: HTMLElement; set: (items: Glance[]) => void } {
  const card = el('div', 'bld-glance')
  return {
    el: card,
    set(items) {
      card.replaceChildren(...items.map((it) => {
        const cell = el('div', 'bld-glance-cell')
        cell.append(el('span', 'bld-glance-label', it.label), el('span', 'bld-glance-value', it.value))
        if (it.note) cell.append(el('span', 'bld-glance-note', it.note))
        return cell
      }))
    },
  }
}

/* ---- the fields, by the name the document gives them ------------------------------------------ */

interface Entry { node: HTMLElement; label: string; section?: string }

/** "weight (kg)" in a sentence is "weight" */
const spoken = (label: string) => label.replace(/ \(.*\)$/, '')

/**
 * A checker says "spec.mass must be a positive number": right for a file, and nobody filling in a form
 * knows what `spec.mass` is. This knows which field that is, what it is called on screen and where it
 * stands, so the message goes on the field in the form's own words.
 */
export class Fields {
  private readonly by = new Map<string, Entry>()

  add<T extends HTMLElement>(path: string, label: string, node: T, section?: string): T {
    this.by.set(path, { node, label: spoken(label), section })
    return node
  }

  /** the field a message is about: the longest known path it starts with */
  find(message: string): (Entry & { path: string }) | null {
    let best: string | null = null
    for (const path of this.by.keys()) {
      if (message.startsWith(path) && !/[\w]/.test(message.charAt(path.length)) && path.length > (best?.length ?? 0)) best = path
    }
    return best === null ? null : { path: best, ...this.by.get(best)! }
  }

  /** the message with every document name in it said as the label on screen */
  plain(message: string): string {
    let out = message
    for (const [path, { label }] of [...this.by].sort((a, b) => b[0].length - a[0].length)) {
      const leaf = path.split('.').pop()!
      // a bare "mass" or "track" is a word already; only names written as code are swapped on their own
      const names = path.includes('.') || /[_A-Z]/.test(path) ? [path, ...(/[_A-Z]/.test(leaf) ? [leaf] : [])] : []
      for (const n of names) out = out.replace(new RegExp(`(?<![\\w.])${n.replace(/[.[\]]/g, '\\$&')}(?![\\w])`, 'g'), label.toLowerCase())
    }
    return out.charAt(0).toUpperCase() + out.slice(1)
  }
}

/** The list above the form. Each line goes to its field; an error also stands on the field itself. */
export function showReport(host: HTMLElement, report: { errors: string[]; warnings: string[] }, fields: Fields, open: (section: string) => Fields | void, reveal?: () => void): void {
  host.replaceChildren()
  if (!report.errors.length && !report.warnings.length) return
  const box = el('div', 'panel-note bld-report')
  const line = (message: string, cls: string) => {
    const at = fields.find(message)
    const text = fields.plain(message)
    if (at && cls === 'field-error') setFieldError(at.node, text)
    if (!at) { box.append(el('div', cls, text)); return }
    const go = el('button', `bld-report-line ${cls}`, text)
    go.type = 'button'
    go.title = 'Go to this field'
    go.onclick = () => {
      reveal?.()
      // another tab is another drawing of the form, with fields of its own
      const node = ((at.section && open(at.section)) || fields).find(message)?.node ?? at.node
      node.closest('.group.collapsed')?.querySelector<HTMLElement>('.group-head')?.click()
      focusField(node)
    }
    box.append(go)
  }
  if (report.errors.length) box.append(el('strong', '', report.errors.length === 1 ? 'One thing to put right before saving' : `${report.errors.length} things to put right before saving`))
  for (const e of report.errors) line(e, 'field-error')
  for (const w of report.warnings) line(w, 'field-note')
  host.append(box)
}

/* ---- numbers ----------------------------------------------------------------------------------- */

export function numberField(o: { label: string; value: number; step: number; note?: string; set: (v: number) => void }): HTMLElement {
  return textField({
    label: o.label, value: String(o.value), type: 'number', step: o.step, note: o.note,
    onChange: (v) => { const n = Number(v); if (v.trim() !== '' && Number.isFinite(n)) o.set(n) },
  })
}

/* ---- redrawing under somebody's hands ----------------------------------------------------------- */

const FOCUSABLE = 'input, select, textarea, button'
const nameOf = (n: Element) => `${n.tagName}|${n.closest('.field')?.querySelector('.field-label')?.textContent ?? ''}|${(n as HTMLElement).title}|${n.tagName === 'BUTTON' ? n.textContent : ''}`

let down = false
let watching = false
const held = new Set<() => void>()
function watchPointer(): void {
  if (watching) return
  watching = true
  const up = () => { down = false; const all = [...held]; held.clear(); for (const f of all) setTimeout(f) }
  document.addEventListener('pointerdown', () => { down = true }, true)
  document.addEventListener('pointerup', up, true)
  document.addEventListener('pointercancel', up, true)
}

/**
 * A redraw that waits its turn.
 *
 * A number is staged when its box loses focus, which is in the middle of the Tab or the click that
 * took the focus away. Replacing the form right then destroyed the field Tab was going to, and the
 * button under the pointer between its press and its release: the click did nothing. So it waits for
 * the pointer to come up, and puts the focus back on the field of the same name.
 */
export function redrawer(host: HTMLElement, render: () => void): () => void {
  watchPointer()
  let waiting = false
  const same = (name: string) => [...host.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => nameOf(n) === name)
  function run() {
    if (!waiting) return
    if (down) { held.add(run); return }
    waiting = false
    const had = host.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
    const name = had ? nameOf(had) : ''
    const nth = had ? same(name).indexOf(had) : -1
    keepScroll(host, render)
    if (nth >= 0) same(name)[nth]?.focus({ preventScroll: true })
  }
  return () => { if (!waiting) { waiting = true; setTimeout(run) } }
}
