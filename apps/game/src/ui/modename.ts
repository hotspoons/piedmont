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

/** that a hold is being counted, and what it will do: a bar that fills, just over where the prompt is */
export class HoldSign {
  readonly root = el('div', 'holdsign')
  private readonly fill = el('i')
  private readonly text = el('span')
  constructor() {
    const bar = el('div', 'holdsign-bar')
    bar.append(this.fill)
    this.root.append(this.text, bar)
    this.root.hidden = true
  }
  show(k: number, text: string): void {
    this.root.hidden = k <= 0
    if (k <= 0) return
    if (this.text.textContent !== text) this.text.textContent = text
    this.fill.style.transform = `scaleX(${k.toFixed(3)})`
  }
}
