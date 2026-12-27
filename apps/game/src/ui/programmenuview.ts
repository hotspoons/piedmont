// A game's own menu (`api.ui.menu`), drawn over the world while the world goes on. The program's half is in
// game/session/programmenu.ts; this only draws the rows and hands a click back.
import { el } from './shell'
import type { GameMenuView } from '../game/session/programmenu'

export class ProgramMenuView {
  readonly root = el('div', 'gamemenu-own')
  private readonly pick: (i: number) => void
  private readonly keys: () => { pick: string; back: string }
  constructor(pick: (i: number) => void, keys: () => { pick: string; back: string }) {
    this.pick = pick
    this.keys = keys
    this.root.hidden = true
    this.root.setAttribute('role', 'dialog')
  }

  show(v: GameMenuView | null): void {
    this.root.hidden = !v
    this.root.replaceChildren()
    if (!v) return
    this.root.setAttribute('aria-label', v.title)
    const list = el('div', 'go-list')
    list.setAttribute('role', 'listbox')
    v.items.forEach((item, i) => {
      const row = el('button', `go-item${i === v.at ? ' sel' : ''}`)
      row.type = 'button'
      // the keyboard stays with the player
      row.tabIndex = -1
      row.disabled = !!item.off
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(i === v.at))
      row.append(el('span', 'go-label', item.label))
      if (item.detail) row.append(el('span', 'go-detail', item.detail))
      row.onclick = () => this.pick(i)
      list.append(row)
    })
    const k = this.keys(), foot = el('div', 'go-foot')
    foot.append(el('kbd', '', k.pick), el('span', '', 'choose'), el('kbd', '', k.back), el('span', '', v.depth ? 'back' : 'close'))
    if (v.title) this.root.append(el('div', 'go-title', v.title))
    this.root.append(list, foot)
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
  }
}
