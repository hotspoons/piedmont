// The bridges the map already has, and what kind each one is. The game chooses by its own rules (world/bridges/
// bridgetype.ts); here a person can choose instead, for one bridge at a time. For all the bridges of a place there
// are areas. What is chosen is an item of the kind `bridge_type` in structures.json, and it is built at once.
import type { Site } from '../../world/scene'
import type { BuiltBridge } from '../../world/bridges/bridges'
import { DATA_BASE } from '../../world/site'
import { BRIDGE_CHOICES, isBridgeType, isLevelOrder, nextId, type BridgeTypeItem, type LevelOrderItem, type Structures } from '../store/schema'
import { button, el, numberField, select, thingList } from './ui'

const AUTO = ''
const FIELDS = [['type', 'bridge', 'Kind of bridge'], ['rail', 'bridge_rail', 'At its edges'], ['pier', 'bridge_pier', 'What it stands on'], ['colour', 'bridge_colour', 'Colour']] as const
/** how many of the nearest are listed */
const LISTED = 30

/** what the bake worked out where two lines cross (`web/levels.json`, bake/piedmont_bake/levelfit.py) */
export interface LevelCrossing { over: string; under: string; at: [number, number]; so: string; gap: number }

/** the crossings of a line within `reach` of (x, y), nearest first */
export const crossingsOf = (all: readonly LevelCrossing[], line: string, x: number, y: number, reach: number): LevelCrossing[] => {
  const d = (c: LevelCrossing) => Math.hypot(c.at[0] - x, c.at[1] - y)
  return all.filter((c) => (c.over === line || c.under === line) && d(c) < reach).sort((a, b) => d(a) - d(b))
}

/** what a person said of a crossing, whichever way round */
export const saidOf = (items: Structures['items'], c: LevelCrossing): LevelOrderItem | undefined =>
  items.filter(isLevelOrder).find((i) => ((i.over === c.over && i.under === c.under) || (i.over === c.under && i.under === c.over)) && Math.hypot(i.x - c.at[0], i.y - c.at[1]) < 25)

export class RoadBridges {
  private world: Site | null = null
  get site(): Site | null { return this.world }
  set site(s: Site | null) {
    this.world = s
    this.levels = { crossings: [], names: {} }
    if (!s) return
    void fetch(`${DATA_BASE}/sites/${s.manifest.slug}/web/levels.json`, { cache: 'no-cache' }).then(async (r) => {
      if (r.ok && this.world === s) { this.levels = { crossings: [], names: {}, ...(await r.json()) as object }; this.host.redraw() }
    }).catch(() => { /* a map from before levels.json */ })
  }
  private levels: { crossings: LevelCrossing[]; names: Record<string, string> } = { crossings: [], names: {} }
  /** the id of the bridge in the map, not of an item */
  selected: string | null = null
  private host: { doc: () => Structures; changed: (structural?: boolean) => void; redraw: () => void }
  constructor(host: RoadBridges['host']) { this.host = host }

  private get items(): BridgeTypeItem[] { return this.host.doc().items.filter(isBridgeType) }
  private itemOf(bridge: string): BridgeTypeItem | undefined { return this.items.find((i) => i.bridge === bridge) }
  private nameOf(b: BuiltBridge): string { return b.facts.tags.name ?? (b.facts.on === 'rail' ? 'Railway bridge' : b.facts.on === 'path' ? 'Footbridge' : 'Bridge') }

  /** the world as the document has it */
  show(): void { this.site?.bridges?.tell({ items: this.items }) }

  /** the bridge under a click, or nothing */
  click(pt: { x: number; y: number } | null): void {
    const list = this.site?.bridges?.list() ?? []
    const hit = pt && list.map((b) => ({ b, d: this.site!.bridges!.distanceTo(b.id, pt.x, pt.y) })).filter((q) => q.d < 6).sort((p, q) => p.d - q.d)[0]
    this.selected = hit ? hit.b.id : null
    this.host.redraw()
  }

  private set(b: BuiltBridge, key: 'type' | 'rail' | 'pier' | 'colour' | 'span_m', v: string | number | null): void {
    const doc = this.host.doc()
    let it = this.itemOf(b.id)
    if (!it) {
      it = { id: nextId('bt', doc.items.map((i) => i.id)), name: this.nameOf(b), kind: 'bridge_type', bridge: b.id, x: Math.round(b.at[0]), y: Math.round(-b.at[2]) }
      doc.items.push(it)
    }
    if (v === null || v === AUTO) delete it[key]
    else (it as unknown as Record<string, unknown>)[key] = v
    // nothing said is no item
    if (!it.type && !it.rail && !it.pier && !it.colour && !it.span_m) doc.items = doc.items.filter((i) => i !== it)
    this.show()
    this.host.changed(true)
  }

  panel(root: HTMLElement, fly: (pts: [number, number][]) => void): void {
    root.append(el('p', 'panel-hint', 'What kind of bridge each one is. The game chooses from how long and how high it is and what it crosses. Click a bridge to choose yourself. For many at once, draw an area.'))
    const eye = this.site?.bridges?.eye(), all = this.site?.bridges?.list() ?? []
    if (!all.length) return void root.append(el('p', 'panel-hint', 'No bridge is near. They are listed as you come to them.'))
    const far = (b: BuiltBridge) => (eye && Number.isFinite(eye.x) ? Math.hypot(b.at[0] - eye.x, b.at[2] - eye.z) : 0)
    const list = all.filter((b) => b.facts.length > 6 || this.itemOf(b.id) || b.id === this.selected).sort((a, b) => Number(b.id === this.selected) - Number(a.id === this.selected) || far(a) - far(b)).slice(0, LISTED)
    root.append(thingList({
      items: list.map((b) => ({ id: b.id, name: this.nameOf(b), sub: `${this.labelOf(b.design.type)}${this.itemOf(b.id) ? ', chosen' : ''} · ${b.facts.length.toFixed(0)} m long, ${b.facts.high.toFixed(0)} m up`, colour: this.itemOf(b.id) ? 'var(--accent)' : 'var(--line-2)' })),
      selected: this.selected,
      noun: 'bridges',
      onPick: (id) => { this.selected = id; this.host.redraw() },
      onGo: (id) => { this.selected = id; const b = all.find((q) => q.id === id); if (b) { const r = Math.max(25, b.r); fly([[b.at[0] - r, -b.at[2] - r], [b.at[0] + r, -b.at[2] + r]]) } this.host.redraw() },
      detail: (id) => this.detail(all.find((b) => b.id === id)!),
    }))
  }

  private labelOf(type: string): string { return BRIDGE_CHOICES.bridge.find((o) => o.value === type)?.label ?? type }

  private detail(b: BuiltBridge): HTMLElement {
    const det = el('div', 'detail'), it = this.itemOf(b.id)
    for (const [key, words, label] of FIELDS) {
      const now = b.design[key], options = BRIDGE_CHOICES[words]
      det.append(select<string>({ label, value: it?.[key] ?? AUTO, note: key === 'type' && !it?.type ? `Because: ${b.design.why}.` : undefined, options: [{ value: AUTO, label: it?.[key] ? 'Let the game choose' : `${options.find((o) => o.value === now)?.label ?? now} (the game's choice)` }, ...options], onChange: (v) => this.set(b, key, v) }))
    }
    det.append(
      numberField({ label: 'Between piers (m)', value: it?.span_m, step: 1, min: 4, max: 1500, blank: `about ${b.design.span.toFixed(0)}`, note: 'A pier moves or goes where a road below is in its way.', onSet: (v) => this.set(b, 'span_m', v) }),
      button({ label: 'Reset', icon: 'arrow-path', small: true, title: 'Let the game choose everything again', disabled: !it, onClick: () => { const doc = this.host.doc(); doc.items = doc.items.filter((i) => i !== it); this.show(); this.host.changed(true) } }),
    )
    this.order(det, b)
    return det
  }

  /** who is above whom at each crossing of this bridge, and a button to turn it round */
  private order(det: HTMLElement, b: BuiltBridge): void {
    const line = b.id.split('@')[0], x = b.at[0], y = -b.at[2], doc = this.host.doc()
    const list = crossingsOf(this.levels.crossings, line, x, y, Math.max(30, b.r + 10)).slice(0, 8)
    for (const c of list) {
      const said = saidOf(doc.items, c), over = (said ?? c).over === line, other = c.over === line ? c.under : c.over
      const name = this.levels.names[other] ?? (other.startsWith('w') ? 'a railway' : 'a road without a name')
      det.append(button({
        label: `${over ? 'Over' : 'Under'} ${name}${said ? ' (next bake)' : ''}`, icon: 'arrow-path', small: true,
        title: said ? 'Leave it to the bake again' : `Put it ${over ? 'under' : 'over'} ${name}. The next bake does it.`,
        onClick: () => {
          if (said) doc.items = doc.items.filter((i) => i !== said)
          else doc.items.push({ id: nextId('lo', doc.items.map((i) => i.id)), name: this.nameOf(b), kind: 'level_order', over: c.under, under: c.over, x: Math.round(c.at[0]), y: Math.round(c.at[1]) })
          this.host.changed(true)
        },
      }))
    }
  }
}
