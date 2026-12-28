/**
 * Which road gives way in height where two roads share a node. The bake's `intersections` answers
 * it at a crossroads; everywhere else (a street that is two ways end to end, a dual carriageway
 * joining, a side road) the roads at the node decide it between them: the better class, then the
 * longer, then the id, so that one of any two always yields. The same rule is in
 * bake/piedmont_bake/grade.py (`_outranks`), which grades the ground the roads are drawn on.
 *
 * The roads are found by the NODE. A junction's `with` holds the other roads' names, not their
 * ids, so looking them up by id found nothing and left two ways that share an end at two heights:
 * 0.57 m in Crain Highway.
 */
export interface RankedRoad { id?: string | null; highway?: string | null; length_m?: number | null; junctions?: { node?: number | null }[] | null }

const RANK: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 6, living_street: 7, service: 8 }
const rank = (hw?: string | null) => RANK[(hw ?? '').replace(/_link$/, '')] ?? 9

/** < 0 when `a` keeps its grade and `b` comes to it */
export function byPrecedence(a: RankedRoad, b: RankedRoad): number {
  const ia = a.id ?? '', ib = b.id ?? ''
  return rank(a.highway) - rank(b.highway) || (b.length_m ?? 0) - (a.length_m ?? 0) || (ia < ib ? -1 : ia > ib ? 1 : 0)
}

/**
 * Does a junction join the spine? It names the roads it joins. A ramp may end on the avenue under a motorway, right
 * below the motorway's own line, and that avenue does not meet the motorway. (grade.py `_meets_spine`)
 */
export function joinsSpine(j: { with?: readonly string[] | null }, spine: { id?: string | null; ident?: string | null }): boolean {
  const me = [spine.ident, spine.id].filter((q): q is string => !!q)
  return !me.length || !j.with || me.some((q) => j.with!.includes(q))
}

/** node -> the roads that have a junction there; `add` takes the roads that have arrived since */
export class NodeRoads {
  private at = new Map<number, number[]>()
  private n = 0
  add(roads: { br: RankedRoad }[]): void {
    for (; this.n < roads.length; this.n++) for (const j of roads[this.n].br.junctions ?? []) {
      if (j.node == null) continue
      const l = this.at.get(j.node)
      if (!l) this.at.set(j.node, [this.n])
      else if (!l.includes(this.n)) l.push(this.n)
    }
  }
  /** has road `k` this node? */
  has(node: number | null | undefined, k: number): boolean { return node != null && !!this.at.get(node)?.includes(k) }
  /** the road road `i` must meet at `node`, or -1 when it is the first of them */
  above(roads: { br: RankedRoad }[], i: number, node: number | null | undefined): number {
    let best = i
    for (const k of (node != null && this.at.get(node)) || []) if (byPrecedence(roads[k].br, roads[best].br) < 0) best = k
    return best === i ? -1 : best
  }
}
