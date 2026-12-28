// The way of getting about, named for a moment when it changes: what it is, and what Tab and Shift+Tab
// would give next. It fades by itself and never takes a click.
import type { GameIconName } from './gameicons'
import { icon } from './icons'
import { button, el } from './shell'

const SHOWN_MS = 1900

export class ModeName {
  readonly root = el('div', 'modename')
  private readonly pic = el('span', 'modename-pic')
  private readonly before = el('span', 'modename-side')
  private readonly name = el('span', 'modename-name')
  private readonly after = el('span', 'modename-side')
  private readonly note = el('div', 'modename-note')
  private timer = 0

  constructor() {
    const row = el('div', 'modename-row')
    row.append(this.before, this.name, this.after)
    this.root.append(this.pic, row, this.note)
    this.root.setAttribute('role', 'status')
  }

  show(name: string, note = '', before = '', after = '', pic?: GameIconName): void {
    this.pic.replaceChildren(...(pic ? [icon(pic, 40)] : []))
    this.name.textContent = name
    this.note.textContent = note
    this.before.textContent = before
    this.after.textContent = after
    this.root.classList.add('on')
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.root.classList.remove('on'), SHOWN_MS + note.length * 35)
  }
}

/** what the key would do here: get into this, or out. A button as well, for a hand without a keyboard */
export class RidePrompt {
  readonly root = el('div', 'rideprompt')
  private now = ''
  private readonly press: () => void
  constructor(press: () => void) { this.press = press }

  /** null takes it down */
  show(what: { key: string; text: string } | null, also: { key: string; text: string; press: () => void } | null = null): void {
    const now = [what, also].map((w) => (w ? `${w.key}|${w.text}` : '')).join('||')
    if (now === this.now) return
    this.now = now
    this.root.replaceChildren()
    for (const w of [what && { ...what, press: this.press }, also]) {
      if (!w) continue
      const b = button({ label: w.text, onClick: w.press })
      // the keyboard stays with the player
      b.tabIndex = -1
      if (w.key) b.prepend(el('kbd', '', w.key))
      this.root.append(b)
    }
  }
}

/** round the ring at this radius, in the units of its picture */
const RING = 2 * Math.PI * 15

/**
 * That a long press is being counted, and what it will do: a ring that fills. The one sign for all of them, over where
 * the prompt is, or round a point of the screen where the press is about that point.
 */
export class HoldSign {
  readonly root = el('div', 'holdsign')
  private readonly fill: SVGCircleElement
  private readonly text = el('span')
  constructor() {
    const ring = el('div', 'holdsign-ring')
    ring.innerHTML = '<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/><circle cx="18" cy="18" r="15"/></svg>'
    this.fill = ring.querySelectorAll('circle')[1]
    this.fill.style.strokeDasharray = `${RING}`
    this.root.append(ring, this.text)
    this.root.hidden = true
  }
  /** `k` 0…1, 0 takes it away; `at` in pixels of the page */
  show(k: number, text: string, at: { x: number; y: number } | null = null): void {
    this.root.hidden = k <= 0
    if (k <= 0) return
    if (this.text.textContent !== text) this.text.textContent = text
    this.root.classList.toggle('at', !!at)
    this.root.style.translate = at ? `${at.x}px ${at.y}px` : ''
    this.fill.style.strokeDashoffset = `${RING * (1 - Math.min(1, k))}`
  }
}
