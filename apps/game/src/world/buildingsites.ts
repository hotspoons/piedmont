// WHAT A CELL'S BUILDINGS STAND ON AND ARE, before any wall is drawn: floor, foundation, height, kind.
//
// One plan, asked twice. `buildBuildings` runs it between frames on the ground as it is graded, for the
// building with its doors and signs; the far worker (far.worker.ts) runs it on the bake's ground, for the same
// walls and roof a mile earlier. Both hand the result to `buildMassing`, so what is seen from afar is what
// is found on arriving.
//
// Pure: no THREE, no tuning, no DOM.
import { STYLE } from './buildingstyle'
import { footing } from './footing'
import { hash2, styleFor, type MassInput } from './massing'
import { classifyFootprint, type FacadeClass, type FootprintFacts } from './facades'
import { ccw, frontFrame, frontGround, inFrame, isStrip, isVillage, MOST_FALL, planVillage, walkRing, wallGrounds } from './stripmall'
import type { SignBuilding } from './shopsigns'

/** a footprint with what only the main thread can say of it, as plain data */
export interface SiteFacts {
  ring: [number, number][]
  holes?: [number, number][][]
  height_m?: number
  height_src?: string
  area_m2?: number
  rect?: { w: number; d: number; yaw_deg: number } | null
  roof?: 'flat' | 'pitched' | 'front'
  tags?: Record<string, string>
  /** its class (facades.ts), -1 none; its kind (buildingstyle.ts), -1 a house; and which way the street is, for a row of shops */
  fslot: number
  style: number
  /** a glazed class: a curtain wall is its own windows, and is not dressed */
  glazed?: boolean
  street?: [number, number] | null
}

export interface SitePlan {
  sites: MassInput[]
  signed: SignBuilding[]
  /** the covered walks in front of shops, as rings */
  walks: [number, number][][]
  /** the houses to be dressed: which of the list, and where they stand */
  dress: { i: number; base: number; height: number; grounds: number[] }[]
}

/** what a building is read by, as plain data: the world's classes (facades.ts), the slot of each and which are glazed; and from what height a kind of front is drawn (null: never) */
export interface SiteRule { classes: FacadeClass[] | null; slots: string[]; glazed: boolean[]; minH: number | null }

/** the building's CLASS (facades.ts) and STYLE (buildingstyle.ts), read off its tags; and the street, for a row of shops */
export function factsOf(list: readonly SiteFacts[], rule: SiteRule, nearest: ((x: number, y: number) => [number, number] | null) | null): SiteFacts[] {
  return list.map((b) => {
    const ring = b.ring ?? []
    const fslot = rule.classes ? rule.slots.indexOf(classifyFootprint(b as FootprintFacts, rule.classes)) : -1
    const style = rule.minH !== null && ring.length >= 3 ? styleFor(ring, measuredHeight(b), b.area_m2 ?? 0, b.tags, rule.minH) : -1
    const f: SiteFacts = { ring, holes: b.holes, height_m: b.height_m, height_src: b.height_src, area_m2: b.area_m2, rect: b.rect, roof: b.roof, tags: b.tags, fslot, style, glazed: fslot >= 0 && rule.glazed[fslot] }
    if (nearest && ring.length >= 3 && mayBeShops(f)) {
      let cx = 0, cy = 0
      for (const p of ring) { cx += p[0] / ring.length; cy += p[1] / ring.length }
      f.street = nearest(cx, cy)
    }
    return f
  })
}

type Ground = (x: number, y: number) => number | null

/** an unmeasured one was given a height when it arrived (househeight.ts) */
export const measuredHeight = (b: { height_m?: number }): number => Math.max(2.4, b.height_m ?? 6)
/** may this be a row of shops? Then the street in front of it is asked for */
export const mayBeShops = (b: Pick<SiteFacts, 'style' | 'rect' | 'height_m' | 'holes'>): boolean => b.style === STYLE.retail && !!b.rect && measuredHeight(b) < 14 && !b.holes?.length

export function planSites(list: readonly SiteFacts[], G: Ground): SitePlan {
  const g = planSitesSteps(list, G)
  for (;;) { const r = g.next(); if (r.done) return r.value }
}

export function* planSitesSteps(list: readonly SiteFacts[], G: Ground): Generator<void, SitePlan> {
  const out: SitePlan = { sites: [], signed: [], walks: [], dress: [] }, { sites, signed, walks } = out
  const corners = new Map<string, number>()
  const cornerKey = (x: number, y: number) => `${Math.floor(x / 2)},${Math.floor(y / 2)}`
  for (const [i, bd] of list.entries()) for (const [x, y] of bd.ring ?? []) corners.set(cornerKey(x, y), corners.has(cornerKey(x, y)) && corners.get(cornerKey(x, y)) !== i ? -1 : i)
  /**
   * A row of shops with a front to a street, as the strip it is (stripmall.ts): one floor over the highest
   * ground along its shopfronts, whatever the hill behind does. False: it is not one, or its hill is too much for one.
   */
  const shopRow = (bd: SiteFacts, height: number): boolean => {
    const { tags, style, fslot, height_src: heightSrc } = bd, area = bd.area_m2 ?? 0
    const ring = ccw(bd.ring), key = ring[0]
    const f = frontFrame(ring, bd.rect!.yaw_deg, bd.street ?? null)
    // a corner shared with a neighbour is a party wall: a city's row, and not one that stands behind a car park
    const attached = ring.some(([x, y]) => corners.get(cornerKey(x, y)) === -1)
    if (!isStrip(ring, f, { area, height, tags, attached })) return false
    const seed = hash2(key[0], key[1])
    if (isVillage(seed, tags, bd.roof)) {
      const plan = planVillage(ring, f, height, G, seed)
      if (plan) {
        sites.push({ ring, height, heightSrc, area, base: plan.walk, foot: plan.foot, style, key, village: plan })
        walks.push(walkRing(plan))
        const b = plan.block
        signed.push({ ring: [inFrame(f, 0, 0), inFrame(f, 0, -f.D), inFrame(f, f.L, -f.D), inFrame(f, f.L, 0)], ground: b.soffit - 3, height: 6, style, key, strip: true, fascia: { z: b.eave - 0.6, letter: 0.46 }, tags })
        return true
      }
    }
    const edge = frontGround(f, G, [0.6]), stand = footing(ring, G, height, false)
    if (!edge || !stand || edge.hi - edge.lo > MOST_FALL) return false
    const base = edge.hi + 0.1, h = Math.max(3, stand.base + stand.height - base)
    sites.push({ ring, height: h, heightSrc, area, rect: null, base, foot: Math.min(stand.foot, base - 0.6), fslot, style, key, rises: wallGrounds(ring, G) })
    signed.push({ ring, ground: base, height: h, style, key, strip: true, tags })
    return true
  }
  for (const [i, bd] of list.entries()) {
    yield
    const { ring, style, fslot, tags } = bd
    if (!ring || ring.length < 3) continue
    const measured = measuredHeight(bd)
    if (mayBeShops(bd) && shopRow(bd, measured)) continue
    // the floor clears the highest ground at its walls, and stands on a foundation from there down
    const stand = footing(ring, G, measured, style < 0)
    if (!stand) continue
    const { base, foot, height: h, grounds } = stand, levels = Number(tags?.['building:levels']) || undefined
    if (style >= 0) signed.push({ ring, ground: base, height: h, style, levels, tags })
    sites.push({ ring, holes: bd.holes, height: h, heightSrc: bd.height_src, area: bd.area_m2 ?? 0, rect: bd.rect ?? null, base, foot, fslot, style, rises: style >= 0 ? wallGrounds(ccw(ring), G) : undefined, levels })
    // a styled building's windows are the procedural facade's (visuals/facadeproc.ts), not the kit's
    if (style < 0 && !bd.glazed) out.dress.push({ i, base, height: h, grounds })
  }
  return out
}
