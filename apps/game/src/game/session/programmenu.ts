// A game's own menus and its D-pad: `api.ui.menu` and `api.ui.on`.
//
// Rich, 2026-12-27: the D-pad "should be for game mechanics, probably opening menus, scrolling through
// them, enter and exit menus with a and b, but not bound by default." So the engine binds nothing there.
// A program says what a direction does, and may open a menu, which then has the D-pad, A and B to itself
// (`MENU_CONTROLS` in move/gameinput.ts); the world goes on meanwhile.
//
// Pure: the app sends presses in and draws `view`. A dry run opens menus and presses buttons all the same.
import type { GameButton } from '../move/gameinput'

export type PadDirection = 'up' | 'down' | 'left' | 'right'

export interface GameMenuItem {
  id: string
  label: string
  /** a second, quieter word at the end of the row: a price, how many are left */
  detail?: string
  /** shown, and cannot be chosen */
  off?: boolean
}
export interface GameMenuSpec {
  title: string
  items: GameMenuItem[]
  /** A, Enter or a click. The menu closes, unless `stay`, or unless this opened another one over it */
  pick: (id: string) => void
  /** left with B, or closed any other way */
  closed?: () => void
  /** stay open after a choice: a shop */
  stay?: boolean
  /** the row to begin on */
  at?: string
}
/** An open menu, to change or close from the program. */
export interface GameMenuHandle {
  readonly open: boolean
  /** other rows, with the cursor kept on the one it was on */
  items(items: GameMenuItem[]): void
  close(): void
}
/** what is drawn; null: no menu */
export interface GameMenuView { title: string; items: readonly GameMenuItem[]; at: number; /** how many are under it: B goes back rather than out */ depth: number }

interface Open { spec: GameMenuSpec; items: GameMenuItem[]; at: number; open: boolean }

const rows = (items: unknown): GameMenuItem[] => (Array.isArray(items) ? items : [])
  .filter((i): i is GameMenuItem => !!i && typeof i.id === 'string' && !!i.id)
  .slice(0, 60)
  .map((i) => ({ id: i.id, label: String(i.label ?? i.id), ...(i.detail === undefined ? {} : { detail: String(i.detail) }), ...(i.off ? { off: true } : {}) }))

export class ProgramMenus {
  private readonly stack: Open[] = []
  private readonly fns = new Map<PadDirection, (() => void)[]>()
  private readonly keys = new Map<string, () => void>()
  private readonly guard: (fn: () => void) => void
  /** told whenever what is drawn has changed */
  changed: (view: GameMenuView | null) => void = () => {}
  /** what a direction does that the program has not bound: a game with a list of objectives has it paged (program.ts) */
  spare: (d: PadDirection) => boolean = () => false

  constructor(guard: (fn: () => void) => void) { this.guard = guard }

  get open(): boolean { return this.stack.length > 0 }
  get view(): GameMenuView | null {
    const m = this.stack.at(-1)
    return m ? { title: String(m.spec.title ?? ''), items: m.items, at: m.at, depth: this.stack.length - 1 } : null
  }

  show(spec: GameMenuSpec): GameMenuHandle {
    const items = rows(spec?.items)
    const m: Open = { spec, items, at: Math.max(0, items.findIndex((i) => (spec.at ? i.id === spec.at : !i.off))), open: items.length > 0 && typeof spec.pick === 'function' }
    if (m.open) { this.stack.push(m); this.tell() }
    return {
      get open() { return m.open },
      items: (next) => {
        if (!m.open) return
        const id = m.items[m.at]?.id
        m.items = rows(next)
        if (!m.items.length) { this.close(m); return }
        const i = m.items.findIndex((x) => x.id === id)
        m.at = i >= 0 ? i : Math.min(m.at, m.items.length - 1)
        this.tell()
      },
      close: () => this.close(m),
    }
  }

  /** a direction, while no menu is open. Returns what stops it */
  on(d: PadDirection, fn: () => void, key?: string): () => void {
    const run = () => this.guard(fn)
    this.fns.set(d, [...(this.fns.get(d) ?? []), run])
    if (key) this.keys.set(key, run)
    return () => {
      this.fns.set(d, (this.fns.get(d) ?? []).filter((f) => f !== run))
      if (key && this.keys.get(key) === run) this.keys.delete(key)
    }
  }

  /** a key the program named, `KeyO`: true when it was one and no menu is up */
  key(code: string): boolean {
    const fn = this.keys.get(code)
    if (!fn || this.open) return false
    fn()
    return true
  }

  /** a press from the pad, or from the keys that stand for it. False: it was for nobody here */
  press(b: GameButton): boolean {
    const m = this.stack.at(-1)
    if (!m) {
      if (b === 'confirm' || b === 'back') return false
      const fns = this.fns.get(b) ?? []
      for (const f of fns) f()
      return fns.length > 0 || this.spare(b)
    }
    if (b === 'back') this.close(m)
    else if (b === 'confirm') this.choose(m.at)
    else if (b === 'up' || b === 'down') this.move(m, b === 'down' ? 1 : -1)
    return true
  }

  /** the row under the finger or the cursor, chosen */
  choose(i: number): void {
    const m = this.stack.at(-1), item = m?.items[i]
    if (!m || !item || item.off) return
    m.at = i
    const depth = this.stack.length
    this.guard(() => m.spec.pick(item.id))
    if (!m.spec.stay && m.open && this.stack.length === depth) this.close(m)
    else this.tell()
  }

  private move(m: Open, by: 1 | -1): void {
    const n = m.items.length
    for (let k = 1; k <= n; k++) {
      const i = (m.at + by * k + n * k) % n
      if (m.items[i].off) continue
      m.at = i
      break
    }
    this.tell()
  }

  /** this one, and whatever was opened over it */
  private close(m: Open): void {
    const from = this.stack.indexOf(m)
    if (from < 0) return
    const gone = this.stack.splice(from).reverse()
    for (const g of gone) g.open = false
    this.tell()
    for (const g of gone) if (g.spec.closed) this.guard(g.spec.closed)
  }

  /** the program is over: nothing more is told to it */
  clear(): void {
    const was = this.open
    for (const m of this.stack) m.open = false
    this.stack.length = 0
    this.fns.clear()
    this.keys.clear()
    if (was) this.tell()
  }

  private tell(): void { this.changed(this.view) }
}
