// `api.ask`: what the map has, asked once and answered when it is known. docs/dev/questions.md.
//
// A map is read a piece at a time round the player, so "is there a street here" may have no answer yet. A program does not
// look again every frame: it awaits. Whoever runs the program answers through `QuestionsHost`; where the whole map is there
// from the start, as on the page and in a dry run, `PlacesHost` answers at once.
import type { AskedKind, Lying, Place, Places, PlacesHost, PlaceWish } from './places'

/** why not: it is known that there is none */
export type NoReason = 'no-map' | 'no-street' | 'no-shop' | 'no-roof' | 'no-ground' | 'no-way-home' | 'no-errands' | 'no-level'
/** why nobody can say: part of the map did not load, it is too far from the player to be read, too many questions wait, or there is nobody here who can answer this one */
export type UnknownReason = 'not-loaded' | 'too-far' | 'too-many' | 'not-known'
/** `text` is a sentence for the player */
export type Answer<T> = { is: 'yes'; found: T } | { is: 'no'; reason: NoReason; text: string } | { is: 'unknown'; reason: UnknownReason; text: string }

export interface AskNear {
  /** round here, site metres; absent, the player */
  near?: { x: number; y: number }
  /** m from there; 400 unless said. What is over a kilometre from the player may be too far to be known */
  within?: number
}
/** the nearest point of a street that cars use. `yaw_deg`: the way it runs, anticlockwise from east; `half`: m from its middle to its edge; `off`: m from where was asked */
export interface StreetFound { x: number; y: number; name: string; yaw_deg: number; half: number; off: number }
/** `kind` as the map says it (`shop=bakery`), `what` in words */
export interface ShopFound { x: number; y: number; name: string; kind: string; what: string; off: number }

/** which of the places round there: the wishes of `api.places.find` that a road or a roof can have */
export type AskPlace = AskNear & Pick<PlaceWish, 'min' | 'clear' | 'apart' | 'up' | 'below' | 'urban' | 'long'>

export interface AskApi {
  /**
   * Somewhere on a street that cars use, or on a flat roof: `api.places.find`, once all the map there is read. By chance, from the
   * seed of `api.places`: the same seed at the same place is the same answer, whatever came first. A road's goes on with `api.places.along`
   */
  place(kind: AskedKind, wish?: AskPlace): Promise<Answer<Place>>
  /** several, `apart` (60 m) from each other: as many as there are, and no if there is none */
  several(kind: AskedKind, n: number, wish?: AskPlace): Promise<Answer<Place[]>>
  /** the nearest street that cars use */
  street(wish?: AskNear): Promise<Answer<StreetFound>>
  /** the nearest shop, or other place people go to; `kind`: only of this, `bakery` or `shop=bakery` */
  shop(wish?: AskNear & { kind?: string }): Promise<Answer<ShopFound>>
  /** the ground at a place, and how high it is */
  ground(at: { x: number; y: number }): Promise<Answer<{ x: number; y: number; z: number }>>
  /** can one of the engine's own levels begin from here: `evening`, the rush hour, or `errands` */
  level(id: string): Promise<Answer<{ id: string; name: string }>>
}

export type Question =
  | { what: 'street'; near: { x: number; y: number }; within: number }
  | { what: 'shop'; near: { x: number; y: number }; within: number; kind?: string }
  | { what: 'around'; near: { x: number; y: number }; within: number }
  | { what: 'ground'; near: { x: number; y: number } }
  | { what: 'level'; id: string }
export interface QuestionsHost {
  /** settles once, whatever becomes of the map. To `around` yes has `Lying`, with `failed` where some of it could not be read */
  ask: (q: Question) => Promise<Answer<unknown>>
}

const TEXT = {
  'no-street': 'There is no street here', 'no-roof': 'There is no roof here to stand on', 'no-ground': 'There is no ground here',
  'not-loaded': 'Part of the map here did not load', 'too-far': 'That is too far away to be known', 'too-many': 'Too many questions at once', 'not-known': 'Nobody here can answer that',
} as const
export const unanswered = (reason: UnknownReason): Answer<never> => ({ is: 'unknown', reason, text: TEXT[reason] })
const no = (reason: 'no-street' | 'no-roof' | 'no-ground'): Answer<never> => ({ is: 'no', reason, text: TEXT[reason] })

/** from a map that is all there. Shops and the engine's levels are not in `PlacesHost`: nobody knows */
export function fromPlaces(h: PlacesHost, q: Question): Answer<unknown> {
  if (q.what === 'ground') { const z = h.ground(q.near.x, q.near.y); return z === null ? no('no-ground') : { is: 'yes', found: { x: q.near.x, y: q.near.y, z } } }
  if (q.what === 'around') return { is: 'yes', found: { roads: h.roads(), roofs: h.roofs() } }
  if (q.what !== 'street') return unanswered('not-known')
  let best: StreetFound | null = null
  for (const r of h.roads()) {
    const n = Math.max(1, Math.ceil(r.length / 5))
    for (let i = 0; i <= n; i++) {
      const p = r.at((i / n) * r.length), off = Math.hypot(p.x - q.near.x, p.y - q.near.y)
      if (off <= q.within && (!best || off < best.off)) best = { x: p.x, y: p.y, name: r.name, yaw_deg: (Math.atan2(p.dy, p.dx) * 180) / Math.PI, half: r.half, off }
    }
  }
  return best ? { is: 'yes', found: best } : no('no-street')
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** `live`: does the program still run? One that was stopped is told nothing more, so nothing after its `await` happens */
export function questionsApi(host: QuestionsHost | undefined, places: PlacesHost, chance: Places, at: () => { x: number; y: number } | null, live: () => boolean): AskApi {
  const hear = async (q: Question | null): Promise<Answer<unknown>> => { try { return !q ? unanswered('not-known') : host ? await host.ask(q) : fromPlaces(places, q) } catch { return unanswered('not-known') } }
  const tell = <T>(a: Promise<Answer<unknown>>): Promise<Answer<T>> => new Promise((tell) => { void a.then((a) => { if (live()) tell(a as Answer<T>) }) })
  const put = <T>(q: Question | null): Promise<Answer<T>> => tell<T>(hear(q))
  const good = (p: { x: number; y: number } | undefined | null) => (p && fin(p.x) && fin(p.y) ? { x: p.x, y: p.y } : null)
  const near = (w: AskNear | undefined) => ({ near: good(w?.near) ?? good(at()) ?? { x: 0, y: 0 }, within: fin(w?.within) ? Math.max(1, w!.within!) : 400 })
  /** all there is round the place, and then some of it by chance */
  const some = async (kind: AskedKind, n: number, w: AskPlace): Promise<Answer<Place[]>> => {
    if ((kind !== 'road' && kind !== 'roof') || !fin(n)) return unanswered('not-known')
    const { near: o, within } = near(w), seed = chance.draw()
    const a = (await hear({ what: 'around', near: o, within })) as Answer<Lying & { failed?: boolean }>
    if (a.is !== 'yes') return a
    const out = chance.pick(kind, Math.min(200, Math.max(1, n)), { ...w, near: o, max: within }, seed, a.found)
    if (!out.length) return a.found.failed ? unanswered('not-loaded') : no(kind === 'road' ? 'no-street' : 'no-roof')
    // (the map says where a street is, and the ground how high)
    for (const p of host ? out : []) {
      const g = (await hear({ what: 'ground', near: { x: p.x, y: p.y } })) as Answer<{ z: number }>
      if (g.is !== 'yes') return g
      p.z = kind === 'roof' ? g.found.z + (a.found.roofs.find((r) => r.x === p.x && r.y === p.y)?.up ?? 0) : g.found.z
    }
    return { is: 'yes', found: out }
  }
  return {
    place: (kind, w) => tell<Place>(some(kind, 1, w ?? {}).then((a) => (a.is === 'yes' ? { is: 'yes', found: a.found[0] } : a))),
    several: (kind, n, w) => tell<Place[]>(some(kind, n, { ...w, apart: w?.apart ?? 60 })),
    street: (w) => put({ what: 'street', ...near(w) }),
    shop: (w) => put({ what: 'shop', ...near(w), ...(typeof w?.kind === 'string' && w.kind ? { kind: w.kind } : {}) }),
    ground: (p) => { const near = good(p); return put(near && { what: 'ground', near }) },
    level: (id) => put(typeof id === 'string' && id ? { what: 'level', id } : null),
  }
}
