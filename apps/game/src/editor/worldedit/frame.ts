// The editor's frame: the rail of screens down the left side, and the world picker in the bar.
//
// THE RAIL IS THE WORK, in the order you do it: make a world, dress it, turn it into levels; then
// what those are made of; then sending it out. The number keys follow the same order. Everything
// about this installation (git, services, the agent) is behind the one Settings button in the bar.
import { badge, emptyState } from '../../ui/controls'
import { closePopover, el, placePopover } from '../../ui/shell'
import { icon, type IconName } from '../../ui/icons'
import type { World } from './api'

export type Mode = 'world' | 'place' | 'stage' | 'assets' | 'program' | 'shell' | 'splats' | 'deploy'

export interface Screen {
  mode: Mode
  label: string
  icon: IconName
  /** what you do there, for the tooltip and the command palette */
  hint: string
  /** a line above it: the first of a new group */
  first?: boolean
}

export const SCREENS: Screen[] = [
  { mode: 'world', label: 'World', icon: 'map', hint: 'Find a place, draw its area and bake it' },
  { mode: 'place', label: 'Place', icon: 'cube', hint: 'Put buildings, trees, zones and races in a baked world' },
  { mode: 'stage', label: 'Levels', icon: 'flag', hint: 'Give a world a goal, a vehicle, traffic and rules' },
  { mode: 'assets', label: 'Assets', icon: 'swatch', hint: 'Models, textures, vehicles, characters and sounds', first: true },
  { mode: 'program', label: 'Program', icon: 'document-text', hint: 'Write the code that runs in a level' },
  { mode: 'shell', label: 'Shell', icon: 'command-line', hint: 'A command line over worlds, levels and programs' },
  { mode: 'splats', label: 'Captures', icon: 'camera', hint: 'Turn video of a real place into a scene' },
  { mode: 'deploy', label: 'Deploy', icon: 'cloud-arrow-up', hint: 'Put a playable copy on the web', first: true },
]

/**
 * The rail. A button carries `seg` and its mode in `data-value`, which is what the probes and any
 * script that drives this page look for.
 */
export function buildRail(onPick: (m: Mode) => void): { root: HTMLElement; set: (m: Mode) => void } {
  const root = el('nav', 'we-rail')
  root.setAttribute('aria-label', 'Screens')
  SCREENS.forEach((s, i) => {
    if (s.first) root.append(el('span', 'we-rail-gap'))
    const b = el('button', 'seg')
    b.type = 'button'
    b.dataset.value = s.mode
    b.title = `${s.hint} (${i + 1})`
    b.append(icon(s.icon, 20), el('span', '', s.label))
    b.onclick = () => onPick(s.mode)
    root.append(b)
  })
  return {
    root,
    set: (m) => {
      for (const b of root.querySelectorAll<HTMLButtonElement>('.seg')) {
        const on = b.dataset.value === m
        b.classList.toggle('on', on)
        if (on) b.setAttribute('aria-current', 'page')
        else b.removeAttribute('aria-current')
      }
    },
  }
}

/** The name somebody typed, or the file name written as a name. */
export function worldName(w: Pick<World, 'slug' | 'name'>): string {
  if (w.name && w.name !== w.slug) return w.name
  return w.slug.replace(/[-_]+/g, ' ').replace(/(^|\s)[a-z]/g, (c) => c.toUpperCase())
}

/** "6.2 km across", or nothing when the world has no size on file. */
export function worldSize(w: Pick<World, 'radius_m'>): string {
  if (!Number.isFinite(w.radius_m)) return ''
  const m = w.radius_m * 2
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km across` : `${Math.round(m)} m across`
}

export function worldBadge(w: World): HTMLElement {
  return w.baked ? badge('Baked', 'ok') : badge('Not baked')
}

/**
 * The world picker: every world with a filter, and the ways to get another one.
 *
 * On a fresh install the list is empty, so the actions under it are what this is for.
 */
export function openWorldPicker(anchor: HTMLElement, o: {
  worlds: World[]
  selected: string | null
  onPick: (slug: string) => void
  onNew: () => void
  /** rows for import and export; each closes the picker itself */
  extra: (close: () => void) => HTMLElement[]
}): void {
  if (anchor.getAttribute('aria-expanded') === 'true') return closePopover()
  const root = el('div', 'world-menu')
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-label', 'Choose a world')
  const close = placePopover(root, anchor)

  const field = el('label', 'search-field')
  const input = el('input')
  input.type = 'search'
  input.placeholder = 'Find a world'
  input.setAttribute('aria-label', 'Find a world')
  field.append(icon('magnifying-glass', 15), input)

  const list = el('div', 'world-list')
  const sorted = [...o.worlds].sort((a, b) => Number(!!b.baked) - Number(!!a.baked) || worldName(a).localeCompare(worldName(b)))
  const draw = () => {
    const q = input.value.trim().toLowerCase()
    const shown = sorted.filter((w) => `${worldName(w)} ${w.slug} ${w.note ?? ''}`.toLowerCase().includes(q))
    list.replaceChildren(...shown.map((w) => {
      const row = el('button', `list-row world-row${w.slug === o.selected ? ' on' : ''}`)
      row.type = 'button'
      if (w.slug === o.selected) row.setAttribute('aria-current', 'true')
      const main = el('span', 'list-main')
      main.append(el('span', 'list-title world-slug', worldName(w)), el('span', 'list-sub', [w.slug, worldSize(w)].filter(Boolean).join(' · ')))
      row.append(main, worldBadge(w))
      row.onclick = () => { close(); o.onPick(w.slug) }
      return row
    }))
    if (!shown.length) {
      list.append(sorted.length
        ? el('p', 'empty', `No world matches "${input.value.trim()}"`)
        : emptyState({ icon: 'map', title: 'No worlds yet', text: 'Start one from a place on the map, or import one.' }))
    }
  }
  input.oninput = draw
  root.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter' && e.target === input) { list.querySelector<HTMLElement>('.world-row')?.click(); return }
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!by) return
    e.preventDefault()
    const stops = [input, ...root.querySelectorAll<HTMLElement>('button')]
    stops[(stops.indexOf(document.activeElement as HTMLElement) + by + stops.length) % stops.length]?.focus()
  })
  draw()

  const make = el('button', 'list-row world-new')
  make.type = 'button'
  make.append(icon('plus', 16), el('span', 'list-main', 'New world'))
  make.onclick = () => { close(); o.onNew() }
  const foot = el('div', 'world-foot')
  foot.append(make, ...o.extra(close))
  root.append(...(sorted.length > 6 ? [field] : []), list, foot)
  ;(sorted.length > 6 ? input : root.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true })
}
