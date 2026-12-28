// What a program's list and its waypoint become on the map. Pure.
import type { GameIconName } from '../../ui/gameicons'
import type { MapMark } from './mapink'

export interface JobMarks {
  /** the marks that stand in the world: `obj:<id>` an objective, `goal` the program's waypoint, anything else a thing */
  marks: readonly { id: string; x: number; y: number; kind: string }[]
  items: readonly { id: string; title: string }[]
  selected: string | null
  /** where the player is being sent now */
  goal: { x: number; y: number } | null
  /** the waypoint's own words */
  text?: string
  icon: (kind: string) => GameIconName | undefined
}

/** the waypoint has a mark of its own only where no objective stands on the same place */
export function jobMarks(o: JobMarks): MapMark[] {
  const listed = new Map(o.items.map((i) => [`obj:${i.id}`, i])), out: MapMark[] = []
  let covered = false
  for (const m of o.marks) {
    if (m.id === 'goal') continue
    const item = listed.get(m.id)
    if (!item) { out.push({ id: m.id, x: m.x, y: m.y, kind: 'thing', icon: o.icon(m.kind) }); continue }
    const here = !!o.goal && Math.hypot(m.x - o.goal.x, m.y - o.goal.y) < 8, chosen = here || item.id === o.selected
    covered ||= here
    out.push({ id: m.id, x: m.x, y: m.y, kind: chosen ? 'objective' : 'other', label: item.title, pin: chosen })
  }
  const g = o.marks.find((m) => m.id === 'goal')
  if (g && !covered) out.push({ id: 'goal', x: g.x, y: g.y, kind: 'objective', label: o.text || 'Where to go', pin: true })
  return out
}
