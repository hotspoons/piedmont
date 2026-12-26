// Things lying about to be taken: health, breath, a weapon, a spell, or something a program counts.
//
// Pure: the document the editor writes (`pickups.json`), and the rule for taking one. Who gets what is
// powers.ts's business; what one looks like is powersmesh.ts's.
import { WEAPON_PRESET_IDS } from '../combat/weaponpresets'
import { SPELL_IDS, validateSpell, type SpellSpec } from './spells'

export const PICKUP_GIVES = {
  health: 'puts back `amount` health',
  breath: 'puts back `amount` breath',
  weapon: 'a weapon for the hand: `item` is its preset or build id, `amount` the rounds',
  spell: 'teaches the spell `item`',
  token: 'something to collect: it only tells the program',
} as const
export type PickupGives = keyof typeof PICKUP_GIVES
export const PICKUP_GIVES_IDS = Object.keys(PICKUP_GIVES) as PickupGives[]

export interface PickupSpec {
  id?: string
  name?: string
  gives: PickupGives
  /** which weapon or spell; for a token, any word of the program's own */
  item?: string
  /** how much; absent, what makes sense: 50 health, 60 breath, two magazines */
  amount?: number
  /** site metres. Absent `z`: on whatever is there, a roof if there is one */
  x: number
  y: number
  z?: number | null
  /** seconds until it is there again; absent, it is taken once */
  again?: number
  /** how near counts, m, measured from the edge of whoever comes; 1.4 unless said */
  reach?: number
  /** only somebody on their own two feet can take it */
  afoot?: boolean
  /** a spell of the world's own, for `gives: 'spell'`: starts from `item` and changes what is given */
  spell?: Partial<SpellSpec>
  /** '#rrggbb'; absent, what it gives decides */
  colour?: string
  /** a tall light over it that can be seen from a long way off */
  beam?: boolean
}

export interface PlacedPickup extends Omit<PickupSpec, 'x' | 'y'> {
  id: string
  /** site frame, metres: x east, y north */
  at: [number, number]
  level?: string
  /** true: not there until the program asks, `api.pickups.place(id)` */
  waits?: boolean
}

export interface PickupsDoc {
  version: 1
  frame?: { kind?: string; epsg?: number; anchor?: { lon: number; lat: number; h?: number } }
  pickups: PlacedPickup[]
}
export const EMPTY_PICKUPS: PickupsDoc = { version: 1, pickups: [] }

const COLOURS: Record<PickupGives, string> = { health: '#ff6f61', breath: '#7fb8ff', weapon: '#ffb545', spell: '#b9a2ff', token: '#ffe07a' }

export interface Pickup {
  n: number
  id: string
  name: string
  gives: PickupGives
  item: string
  amount: number | null
  x: number
  y: number
  z: number
  /** the height was found, not given: look again when somebody is near enough for the world to be there */
  loose: boolean
  again: number | null
  /** run seconds it comes back at; 0: it is there */
  backAt: number
  reach: number
  afoot: boolean
  spell: SpellSpec | null
  colour: number
  beam: boolean
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** who might take something this frame */
export interface Taker { x: number; y: number; z: number; girth: number; afoot: boolean }

export class Pickups {
  readonly list: Pickup[] = []
  private seq = 0
  t = 0
  /** what stands at a place, for one with no height of its own */
  private readonly floor: (x: number, y: number, near: number | null) => number | null
  constructor(floor: (x: number, y: number, near: number | null) => number | null) { this.floor = floor }

  add(p: PickupSpec): Pickup | null {
    if (!p || !finite(p.x) || !finite(p.y) || !(p.gives in PICKUP_GIVES) || this.list.length >= 400) return null
    const n = ++this.seq
    let id = typeof p.id === 'string' && p.id ? p.id : `pick-${n}`
    while (this.list.some((x) => x.id === id)) id += '+'
    const item = typeof p.item === 'string' ? p.item : ''
    const col = typeof p.colour === 'string' && /^#[0-9a-f]{6}$/i.test(p.colour) ? p.colour : COLOURS[p.gives]
    const made: Pickup = {
      n, id, name: typeof p.name === 'string' ? p.name : '', gives: p.gives, item, amount: finite(p.amount) ? Math.max(0, p.amount) : null,
      x: p.x, y: p.y, z: finite(p.z) ? p.z : (this.floor(p.x, p.y, null) ?? 0), loose: !finite(p.z),
      again: finite(p.again) && p.again > 0 ? p.again : null, backAt: 0, reach: finite(p.reach) ? Math.min(60, Math.max(0.2, p.reach)) : 1.4, afoot: p.afoot === true,
      spell: p.gives === 'spell' && p.spell ? ({ base: item || undefined, ...p.spell, id: p.spell.id ?? item } as SpellSpec) : null,
      colour: parseInt(col.slice(1), 16), beam: p.beam === true,
    }
    this.list.push(made)
    return made
  }

  find(id: string | number): Pickup | null { return this.list.find((p) => (typeof id === 'number' ? p.n === id : p.id === id)) ?? null }
  remove(id: string | number): boolean {
    const p = this.find(id)
    if (p) this.list.splice(this.list.indexOf(p), 1)
    return !!p
  }
  clear(): void { this.list.length = 0 }

  /**
   * One frame: what was taken. The way there since the last frame counts, so nobody at sixty miles an
   * hour passes through one between two frames. `may` can refuse: health for somebody who has all of it.
   */
  step(dt: number, who: Taker, was: { x: number; y: number; z: number } | null, may: (p: Pickup) => boolean): Pickup[] {
    this.t += dt
    let out: Pickup[] | null = null
    for (const p of this.list) {
      if (p.backAt) { if (this.t >= p.backAt) p.backAt = 0; else continue }
      const r = p.reach + who.girth
      if (Math.abs(who.x - p.x) > 90 || Math.abs(who.y - p.y) > 90) continue
      if (p.loose) {
        const z = this.floor(p.x, p.y, who.z)
        if (z !== null) p.z = z
      }
      if (p.afoot && !who.afoot) continue
      if (gapTo(p, was ?? who, who) > r || Math.abs(who.z - p.z) > Math.max(2.2, p.reach) + (who.afoot ? 0 : 1)) continue
      if (!may(p)) continue
      ;(out ??= []).push(p)
    }
    for (const p of out ?? []) if (p.again) p.backAt = this.t + p.again; else this.list.splice(this.list.indexOf(p), 1)
    return out ?? NOTHING
  }
}
const NOTHING: Pickup[] = []

/** how near the way from `a` to `b` comes to a point, on the flat; a jump of more than 60 m is not a way */
function gapTo(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
  const t = l2 > 0 && l2 < 3600 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 1
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y)
}

export const pickupOf = (p: PlacedPickup): PickupSpec => { const { at, level: _l, waits: _w, ...rest } = p; return { ...rest, x: at[0], y: at[1] } }

/** Every problem with a document, in words; empty is valid. */
export function validatePickups(doc: PickupsDoc): string[] {
  if (!Array.isArray(doc?.pickups)) return ['pickups is a list']
  const out: string[] = [], ids = new Set<string>()
  for (const [i, p] of doc.pickups.entries()) {
    const at = `pickups[${i}]${p?.id ? ` (${p.id})` : ''}`
    if (!p?.id || !/^[a-z0-9][a-z0-9_-]*$/.test(p.id)) out.push(`${at}: id is lowercase letters, digits and dashes`)
    else if (ids.has(p.id)) out.push(`${at}: id ${p.id} is used twice`)
    if (p?.id) ids.add(p.id)
    if (!Array.isArray(p?.at) || p.at.length !== 2 || !p.at.every(finite)) out.push(`${at}: at is [x, y] metres`)
    if (!p?.gives || !(p.gives in PICKUP_GIVES)) { out.push(`${at}: gives ${JSON.stringify(p?.gives)} is not one of ${PICKUP_GIVES_IDS.join(', ')}`); continue }
    // a weapon may be somebody's own build, which only the library knows; a spell is one of ours or says what it is
    if (p.gives === 'weapon' && !p.item) out.push(`${at}: item names a weapon: ${WEAPON_PRESET_IDS.join(', ')}, or a build's id`)
    if (p.gives === 'spell' && !p.spell && !SPELL_IDS.includes(p.item ?? '')) out.push(`${at}: item ${JSON.stringify(p.item)} is not one of ${SPELL_IDS.join(', ')}`)
    if (p.gives === 'spell' && p.spell) out.push(...validateSpell({ base: p.item || undefined, ...p.spell, id: p.spell.id ?? p.item ?? '' }, `${at}: spell`))
    for (const k of ['amount', 'again', 'reach'] as const) if (p[k] !== undefined && !(finite(p[k]) && p[k]! >= 0)) out.push(`${at}: ${k} is a number, 0 or more`)
    if (p.colour !== undefined && !/^#[0-9a-f]{6}$/i.test(p.colour)) out.push(`${at}: colour is like #ffd27a`)
  }
  return out
}

export async function loadPickups(slug: string): Promise<PickupsDoc> {
  try {
    const r = await fetch(`/sites/${slug}/pickups.json`, { cache: 'no-cache' })
    const text = r.ok ? (await r.text()).trimStart() : ''
    // a dev server answers a missing file with the page
    if (!text.startsWith('{')) return structuredClone(EMPTY_PICKUPS)
    const doc = JSON.parse(text) as PickupsDoc
    return { ...doc, version: 1, pickups: Array.isArray(doc.pickups) ? doc.pickups : [] }
  } catch { return structuredClone(EMPTY_PICKUPS) }
}

export async function savePickups(slug: string, doc: PickupsDoc): Promise<number> {
  const r = await fetch(`/sites/${slug}/pickups.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc, null, 1) })
  const j = (await r.json()) as { ok: boolean; bytes?: number; error?: string }
  if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
  return j.bytes ?? 0
}
