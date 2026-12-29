// Who somebody in the world is, as a document: what the editor's People tab writes to `people.json`
// and what a program hands to `api.npcs.add`. The two are the same record.
//
// WHAT THEY CAN DO comes from an actor preset (game/actors/actorpresets.ts), named by `kind`: how fast
// they walk, how much they can take, how hard they hit. A document says only what differs. HOW THEY
// LOOK is a few colours on the one figure everybody shares. WHAT THEY DO is `does`, one of a short
// list, with a handful of numbers.
//
// People are adults, whatever the actor presets hold: a game somebody makes here has fighting in it.
import { ACTOR_PRESETS, actorPresetDoc } from '../actors/actorpresets'
import type { ActorDoc } from '../actors/actorspecs'
import { validateSpell, spellPreset, type SpellSpec } from '../powers/spells'

/** the actor presets a person can be */
export const NPC_KINDS = ['passer-by', 'jogger', 'player-character', 'sprinter', 'thug', 'guard', 'brute'] as const
export type NpcKind = (typeof NPC_KINDS)[number]

/** what somebody does, and what each is for */
export const DOES = {
  stand: 'stays put, and turns to look at whoever comes close',
  wander: 'strolls about within `radius` of where they started, off the road where they can',
  follow: 'keeps up with the player (or `who`), and fights anybody who fights them',
  guard: 'holds a place: goes for any foe who comes within `radius` of it, and goes back',
  chase: 'runs after the player (or `who`) and says so when it has caught them',
  fight: 'looks for the nearest foe within `sight` and fights them',
  flee: 'runs from the nearest foe (or `who`)',
  talk: 'stands, faces whoever comes close and says the next of its lines',
  go: 'goes to `to`, says so when it arrives, and then does what it did before',
} as const
export type Does = keyof typeof DOES
export const DOES_IDS = Object.keys(DOES) as Does[]

/** what they do about being hit, when what they are doing has no opinion */
export const TEMPERS = { timid: 'runs away', steady: 'hits back until it is over', fierce: 'hits back, and goes for foes on sight' } as const
export type Temper = keyof typeof TEMPERS

/** a colour as '#d14b3a', or as a number */
export type Colour = string | number

export interface NpcLook {
  top?: Colour
  legs?: Colour
  skin?: Colour
  hair?: Colour
}

export interface NpcSpec {
  /** what to call them in code: `api.npcs.find('wick')`. One is made up when there is none */
  id?: string
  name?: string
  /** where they start, site metres. A place inside a wall or a pond becomes the nearest one that is not */
  x: number
  y: number
  /** height, for somebody on a roof or a deck; absent, the ground */
  z?: number | null
  /** the way they face, degrees anticlockwise from east */
  yaw_deg?: number
  kind?: NpcKind
  /**
   * whose side they are on. The player's is 'player'; 'neutral' is nobody's; any other word is a side
   * of its own, and a foe of every side but its own unless `api.npcs.stance` says otherwise
   */
  team?: string
  look?: NpcLook
  does?: Does
  temper?: Temper
  /** how far a wanderer strays, a guard's ground reaches, or a follower hangs back, m */
  radius?: number
  /** how far off they notice a foe, m */
  sight?: number
  /** how good they are at it, 0…1: how often they guard, dodge and pick their moment */
  skill?: number
  health?: number
  damage?: number
  /** m/s flat out */
  speed?: number
  /** a weapon they carry, by its preset or build id: a hand weapon changes their blows, any other they shoot */
  weapon?: string
  /** spells they know, by id or as one of your own; with any that reaches, they keep their distance and cast */
  spells?: (string | SpellSpec)[]
  /** what they say when somebody comes up to them, in turn */
  says?: string[]
  /** where a `go` goes */
  to?: { x: number; y: number }
  /** who a `follow`, `chase`, `fight` or `flee` is about: an entity, or an id. Absent: the player, or the nearest foe */
  who?: number | string
  /** the health bar over their head: 'hurt' (the default) shows it once they have been hit */
  bar?: 'hurt' | 'always' | 'never'
}

/** Somebody the editor placed. */
export interface PlacedNpc extends Omit<NpcSpec, 'x' | 'y' | 'z' | 'who' | 'to'> {
  id: string
  name: string
  /** site frame, metres: x east, y north */
  at: [number, number]
  z?: number | null
  yaw_deg: number
  /** this many of them, spread over a few metres; absent: one */
  count?: number
  /** only in this level; absent: whenever the world is played */
  level?: string
  /** true: they are not there until the program asks for them, `api.npcs.place(id)` */
  waits?: boolean
}

export interface PeopleDoc {
  version: 1
  frame?: { kind?: string; epsg?: number; anchor?: { lon: number; lat: number; h?: number } }
  people: PlacedNpc[]
}

export const EMPTY_PEOPLE: PeopleDoc = { version: 1, people: [] }

/* ---- what a document comes to --------------------------------------------------------------- */

/**
 * What each kind can take and give with bare hands. The actor presets' own numbers are for people with
 * guns, where a magazine is thirty rounds; at those a fist fight with one thug is a dozen blows.
 */
const HANDS: Record<NpcKind, { health: number; damage: number; armour: number }> = {
  'passer-by': { health: 60, damage: 4, armour: 0 },
  jogger: { health: 60, damage: 4, armour: 0 },
  'player-character': { health: 140, damage: 14, armour: 0 },
  sprinter: { health: 65, damage: 7, armour: 0 },
  thug: { health: 85, damage: 9, armour: 0 },
  guard: { health: 110, damage: 10, armour: 0.15 },
  brute: { health: 230, damage: 18, armour: 0.2 },
}

/** a spec with every blank filled in: what the crowd runs on */
export interface Resolved {
  name: string
  kind: NpcKind
  actor: ActorDoc
  team: string
  does: Does
  temper: Temper
  radius: number
  sight: number
  skill: number
  says: string[]
  bar: 'hurt' | 'always' | 'never'
  look: { top: number; legs: number; skin: number; hair: number }
}

const TOPS = [0x3d6b8f, 0x8a3b32, 0x4f7a4a, 0xc79a3b, 0x6a4f8a, 0xb5b0a6, 0x2f5f63, 0x9a5b34, 0x5a6472, 0xa34a6a]
const LEGS = [0x2b3444, 0x3b332b, 0x4a4f57, 0x1f2329, 0x5b5344]
const SKINS = [0xe0ac86, 0xc68c64, 0xa9714b, 0x8a5636, 0x5e3a26, 0xefc3a1]
const HAIRS = [0x2a1d15, 0x15110e, 0x5a3a20, 0x8a6a3c, 0x77736d, 0x3a2218]
/** a side's colour when nobody chose one, so two sides can be told apart at a glance */
const SIDES: Record<string, { top: number; legs: number }> = { player: { top: 0x2f8f6b, legs: 0x26343a } }

export function colourOf(c: Colour | undefined): number | null {
  if (typeof c === 'number') return Number.isFinite(c) ? c & 0xffffff : null
  if (typeof c !== 'string') return null
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(c.trim())
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]
  return parseInt(h, 16)
}

/** a small steady number out of a word, for colours that stay put */
function hashOf(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)

/** Fill the blanks. `rand` picks the colours nobody chose. Never throws: a typo gets the default. */
export function resolveNpc(s: Partial<NpcSpec>, rand: () => number = Math.random): Resolved {
  const kind = (NPC_KINDS as readonly string[]).includes(String(s.kind)) ? (s.kind as NpcKind) : 'passer-by'
  const actor = actorPresetDoc(kind)!
  const hands = HANDS[kind]
  actor.body.health = hands.health
  actor.body.armour = hands.armour
  actor.combat.damage = hands.damage
  if (s.health !== undefined) actor.body.health = num(s.health, 1, 60000, actor.body.health)
  if (s.damage !== undefined) actor.combat.damage = num(s.damage, 0, 10000, actor.combat.damage)
  if (s.speed !== undefined) {
    actor.move.run_ms = num(s.speed, 0.2, 14, actor.move.run_ms)
    actor.move.walk_ms = Math.min(actor.move.walk_ms, actor.move.run_ms)
  }
  const team = typeof s.team === 'string' && s.team.trim() ? s.team.trim() : 'neutral'
  const pick = (list: number[]) => list[Math.floor(rand() * list.length) % list.length]
  const side = SIDES[team] ?? (team === 'neutral' ? null : { top: TOPS[hashOf(team) % TOPS.length], legs: LEGS[hashOf(team) % LEGS.length] })
  const does = s.does && s.does in DOES ? s.does : 'stand'
  return {
    name: typeof s.name === 'string' ? s.name : '',
    kind, actor, team, does,
    temper: s.temper && s.temper in TEMPERS ? s.temper : does === 'fight' || does === 'guard' || does === 'chase' ? 'fierce' : team === 'neutral' ? 'timid' : 'steady',
    radius: num(s.radius, 0, 2000, does === 'follow' || does === 'talk' ? 3 : does === 'wander' ? 30 : 15),
    sight: num(s.sight, 0, 1000, 35),
    skill: num(s.skill, 0, 1, 0.4),
    says: Array.isArray(s.says) ? s.says.filter((l): l is string => typeof l === 'string' && !!l.trim()).slice(0, 40) : [],
    bar: s.bar === 'always' || s.bar === 'never' ? s.bar : 'hurt',
    look: {
      top: colourOf(s.look?.top) ?? side?.top ?? pick(TOPS),
      legs: colourOf(s.look?.legs) ?? side?.legs ?? pick(LEGS),
      skin: colourOf(s.look?.skin) ?? pick(SKINS),
      hair: colourOf(s.look?.hair) ?? pick(HAIRS),
    },
  }
}

/** how hard it is to knock over: a brute stands where a passer-by falls */
export const steadyOf = (a: ActorDoc): number => Math.min(160, Math.max(30, 18 + a.body.mass * 0.55))

/** one spec per person for a placed row: a row of five is five people round the same spot */
export function peopleOf(p: PlacedNpc): NpcSpec[] {
  const { at, count, level: _level, waits: _waits, ...rest } = p
  const n = Math.max(1, Math.min(60, Math.floor(count ?? 1)))
  return Array.from({ length: n }, (_, i) => {
    // a sunflower: evenly spread, whatever the number
    const r = i === 0 ? 0 : 1.6 * Math.sqrt(i), a = i * 2.399963
    return { ...rest, id: i === 0 ? p.id : `${p.id}/${i + 1}`, x: at[0] + Math.cos(a) * r, y: at[1] + Math.sin(a) * r }
  })
}

/** Every problem with a document, in words; empty is valid. */
export function validatePeople(doc: PeopleDoc): string[] {
  const out: string[] = []
  const ids = new Set<string>()
  if (!Array.isArray(doc?.people)) return ['people is a list']
  for (const [i, p] of doc.people.entries()) {
    const at = `people[${i}]${p?.id ? ` (${p.id})` : ''}`
    if (!p?.id || !/^[a-z0-9][a-z0-9_-]*$/.test(p.id)) out.push(`${at}: id is lowercase letters, digits and dashes`)
    else if (ids.has(p.id)) out.push(`${at}: id ${p.id} is used twice`)
    if (p?.id) ids.add(p.id)
    if (!Array.isArray(p?.at) || p.at.length !== 2 || !p.at.every((v) => Number.isFinite(v))) out.push(`${at}: at is [x, y] metres`)
    if (!Number.isFinite(p?.yaw_deg)) out.push(`${at}: yaw_deg is a number`)
    if (p?.kind !== undefined && !(NPC_KINDS as readonly string[]).includes(p.kind)) out.push(`${at}: kind ${JSON.stringify(p.kind)} is not one of ${NPC_KINDS.join(', ')}`)
    if (p?.does !== undefined && !(p.does in DOES)) out.push(`${at}: does ${JSON.stringify(p.does)} is not one of ${DOES_IDS.join(', ')}`)
    if (p?.temper !== undefined && !(p.temper in TEMPERS)) out.push(`${at}: temper ${JSON.stringify(p.temper)} is not one of ${Object.keys(TEMPERS).join(', ')}`)
    for (const [k, c] of Object.entries(p?.look ?? {})) if (colourOf(c as Colour) === null) out.push(`${at}: look.${k} ${JSON.stringify(c)} is not a colour like #3d6b8f`)
    if (p?.count !== undefined && !(Number.isInteger(p.count) && p.count >= 1 && p.count <= 60)) out.push(`${at}: count is 1 to 60`)
    if (p?.spells !== undefined) {
      if (!Array.isArray(p.spells)) out.push(`${at}: spells is a list`)
      else for (const s of p.spells) if (typeof s === 'string') { if (!spellPreset(s)) out.push(`${at}: there is no spell ${JSON.stringify(s)}`) } else out.push(...validateSpell(s, `${at}: spell`))
    }
    if (p?.skill !== undefined && !(p.skill >= 0 && p.skill <= 1)) out.push(`${at}: skill is 0 to 1`)
    for (const k of ['radius', 'sight', 'health', 'damage', 'speed'] as const) if (p?.[k] !== undefined && !(Number.isFinite(p[k]) && p[k]! >= 0)) out.push(`${at}: ${k} is a number, 0 or more`)
  }
  return out
}

/** what a kind is like, for a picker */
export const kindNote = (k: NpcKind): string => ACTOR_PRESETS.find((p) => p.id === k)?.note ?? ''

export async function loadPeople(slug: string, base = ''): Promise<PeopleDoc> {
  try {
    const r = await fetch(`${base}/sites/${slug}/people.json`, { cache: 'no-cache' })
    const text = r.ok ? (await r.text()).trimStart() : ''
    // a dev server answers a missing file with the page
    if (!text.startsWith('{')) return { ...EMPTY_PEOPLE, people: [] }
    const doc = JSON.parse(text) as PeopleDoc
    return { ...doc, version: 1, people: Array.isArray(doc.people) ? doc.people : [] }
  } catch {
    return { ...EMPTY_PEOPLE, people: [] }
  }
}

export async function savePeople(slug: string, doc: PeopleDoc): Promise<number> {
  const r = await fetch(`/sites/${slug}/people.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc, null, 1) })
  const j = (await r.json()) as { ok: boolean; bytes?: number; error?: string }
  if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
  return j.bytes ?? 0
}
