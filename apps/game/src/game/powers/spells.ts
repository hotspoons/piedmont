// What a spell IS, as data: a row says what it does, how hard, how far, and what it costs.
//
// Pure. A spell does one of eight things (`SPELL_DOES`); everything else about it is a number or a
// colour, so a level makes a new one by naming one to start from and changing what differs. `call`
// does nothing here at all: it takes its cost, draws its flash and tells the program, which is how a
// game adds one nobody thought of.

export const SPELL_DOES = {
  bolt: 'throws something that hurts who it meets; with a radius over 1 it bursts where it lands',
  burst: 'hurts and throws everybody round the caster',
  push: 'shoves whoever is in front away',
  pull: 'drags whoever is in front nearer',
  shield: 'takes the next `power` of harm for `lasts` seconds',
  haste: 'their legs go `power` times as fast for `lasts` seconds',
  mend: 'gives back `power` health; with a radius, to friends as well',
  call: 'only says that it was cast: the program does the rest',
} as const
export type SpellDoes = keyof typeof SPELL_DOES
export const SPELL_DOES_IDS = Object.keys(SPELL_DOES) as SpellDoes[]

export interface Spell {
  id: string
  name: string
  note: string
  does: SpellDoes
  /** damage, health, what a shield takes, or how many times as fast: whatever `does` calls for */
  power: number
  /** how far it reaches or flies, m */
  range: number
  /** how wide it is where it works, m */
  radius: number
  /** m/s, for what flies */
  speed: number
  /** 0 flies straight; 1 falls as a stone does */
  drop: number
  /** 0…1: how much it bends towards whoever it was meant for */
  homing: number
  /** m/s it shoves with */
  force: number
  /** seconds, for what stays */
  lasts: number
  /** breath it takes, and seconds until it can be cast again */
  cost: number
  cool: number
  /** '#rrggbb' */
  colour: string
}

const s = (id: string, name: string, note: string, does: SpellDoes, o: Partial<Spell>): Spell => ({
  id, name, note, does, power: 0, range: 0, radius: 0, speed: 0, drop: 0, homing: 0, force: 0, lasts: 0, cost: 15, cool: 1, colour: '#ffd27a', ...o,
})

/** the ones to start from */
export const SPELLS: readonly Spell[] = [
  s('spark', 'Spark', 'a quick bolt that leans towards its target', 'bolt', { power: 24, range: 60, radius: 0.35, speed: 34, homing: 0.5, force: 3, cost: 12, cool: 0.35 }),
  s('flare', 'Flare', 'lobbed, and bursts where it lands', 'bolt', { power: 34, range: 45, radius: 4.5, speed: 20, drop: 0.7, force: 9, cost: 30, cool: 2.5, colour: '#ff8a4a' }),
  s('nova', 'Nova', 'a ring that throws everybody round you', 'burst', { power: 22, radius: 7, force: 10, cost: 40, cool: 5, colour: '#fff1b8' }),
  s('gust', 'Gust', 'a shove of wind', 'push', { power: 4, range: 11, radius: 4, force: 13, cost: 18, cool: 1.4, colour: '#a9e4ff' }),
  s('tether', 'Tether', 'hauls them in', 'pull', { power: 2, range: 20, radius: 3, force: 12, cost: 16, cool: 1.8, colour: '#b9a2ff' }),
  s('ward', 'Ward', 'a shell that takes the blows for a while', 'shield', { power: 60, lasts: 9, cost: 30, cool: 9, colour: '#7fd8ff' }),
  s('haste', 'Haste', 'quick feet', 'haste', { power: 1.7, lasts: 8, cost: 25, cool: 9, colour: '#8dffb0' }),
  s('mend', 'Mend', 'closes the bruises', 'mend', { power: 45, radius: 6, cost: 45, cool: 10, colour: '#8dffb0' }),
]
export const SPELL_IDS = SPELLS.map((x) => x.id)
export const spellPreset = (id: string): Spell | null => { const x = SPELLS.find((p) => p.id === id); return x ? { ...x } : null }

/** a spell of one's own: `base` names one to start from, and whatever else is given replaces that */
export type SpellSpec = Partial<Spell> & { id: string; base?: string }

const LIMITS: Partial<Record<keyof Spell, [number, number]>> = {
  power: [0, 10000], range: [0, 500], radius: [0, 60], speed: [0, 300], drop: [0, 4], homing: [0, 1], force: [0, 60], lasts: [0, 600], cost: [0, 10000], cool: [0, 600],
}
const COLOUR = /^#[0-9a-f]{6}$/i

/** Fill the blanks. Null when there is nothing to go on; a number that is not one keeps the base's. */
export function resolveSpell(what: string | SpellSpec): Spell | null {
  if (typeof what === 'string') return spellPreset(what)
  if (!what || typeof what !== 'object' || typeof what.id !== 'string' || !what.id) return null
  const does = what.does && what.does in SPELL_DOES ? what.does : null
  const from = spellPreset(what.base ?? '') ?? spellPreset(what.id) ?? (does ? s(what.id, what.id, '', does, SPELLS.find((x) => x.does === does) ?? {}) : null)
  if (!from) return null
  const out: Spell = { ...from, id: what.id }
  if (does) out.does = does
  for (const k of ['name', 'note'] as const) if (typeof what[k] === 'string') out[k] = what[k]!
  if (typeof what.colour === 'string' && COLOUR.test(what.colour)) out.colour = what.colour
  for (const [k, [lo, hi]] of Object.entries(LIMITS) as [keyof Spell, [number, number]][]) {
    const v = what[k]
    if (typeof v === 'number' && Number.isFinite(v)) (out as unknown as Record<string, number>)[k] = Math.min(hi, Math.max(lo, v))
  }
  return out
}

/** Everything wrong with a spell written by hand, in words; empty is good. */
export function validateSpell(x: SpellSpec, at = 'spell'): string[] {
  const out: string[] = []
  if (!x || typeof x !== 'object') return [`${at} is an object`]
  if (typeof x.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(x.id)) out.push(`${at}: id is lowercase letters, digits and dashes`)
  if (x.base !== undefined && !spellPreset(x.base)) out.push(`${at}: base ${JSON.stringify(x.base)} is not one of ${SPELL_IDS.join(', ')}`)
  if (x.does !== undefined && !(x.does in SPELL_DOES)) out.push(`${at}: does ${JSON.stringify(x.does)} is not one of ${SPELL_DOES_IDS.join(', ')}`)
  if (!out.length && !resolveSpell(x)) out.push(`${at}: say what it does, or a base to start from`)
  if (x.colour !== undefined && !COLOUR.test(x.colour)) out.push(`${at}: colour is like #ffd27a`)
  for (const [k, [lo, hi]] of Object.entries(LIMITS) as [keyof Spell, [number, number]][]) {
    const v = x[k]
    if (v !== undefined && !(typeof v === 'number' && v >= lo && v <= hi)) out.push(`${at}: ${k} is a number from ${lo} to ${hi}`)
  }
  return out
}
