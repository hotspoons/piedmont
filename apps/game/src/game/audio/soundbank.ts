// The sound bank: WHICH clip plays for WHAT, with nothing that needs a browser in it.
//
// Rich, 2026-10-09: "find us a free sound bank … different levels of tire squeal based on turning
// force, crash and collision noises (a random set of noises that is picked from), explosion noises
// for missile, missile launching noises, gun firing noises, gun hitting noises. And make sure this
// sound bank is featured in the level editor with the ability to provide custom sounds for any
// vehicle, actor, etc. and feature it in the code editor."
//
// So there are three layers, and this file is the join between them:
//
//   1. THE BANK — `public/sounds/bank.json`, written by pipelines/sounds: bank.py from a sound-effect
//      model's takes, build.py from CC0 recordings (CREDITS.md beside it). It is a map of SLOT → clips. A slot is named for what the game
//      wants to say (`gun.hit` is "a round landed on a car"), never for where the file came from.
//   2. OVERRIDES — a vehicle, an actor or a world may replace any slot with its own clips. They
//      are a `SoundOverrides` record on the document: slot → entries. An entry is a bank clip
//      (`crash-heavy/slam-3`), another slot (`slot:gun.fire.shotgun`), an uploaded file on a
//      catalog asset (`asset:<id>/<file>`) or a URL. The game resolves them here, in scope order:
//      the thing's own, then the world's, then the bank.
//   3. PLAYBACK — `sfx.ts`, which owns the AudioContext, decodes clips and places them. It asks
//      this file what to play and nothing else.
//
// Everything here is pure so the picking and the scoping can be tested
// without an AudioContext, and so the editor and the MCP vocabulary can list the slots.

import { SLOTS } from './slots'

export type SoundSlot = keyof typeof SLOTS
/** whose volume a slot is under */
export type SoundFamily = 'world' | 'weather' | 'vehicles' | 'weapons'
export const SOUND_FAMILIES: readonly SoundFamily[] = ['world', 'weather', 'vehicles', 'weapons']

/** The slots the game plays, out of pipelines/sounds/slots.json. The bank must have every one; an override may name any. */
export const SOUND_SLOTS = Object.keys(SLOTS) as SoundSlot[]

/** What each slot is for — the words the editor and the code editor show beside it. */
export const SLOT_HELP = Object.fromEntries(SOUND_SLOTS.map((k) => [k, SLOTS[k][1]])) as Record<SoundSlot, string>

/** the family of a slot; a slot nobody knows is the world's */
export function familyOf(slot: string): SoundFamily {
  return (SLOTS as Record<string, readonly [SoundFamily, string]>)[slot]?.[0] ?? 'world'
}

export interface BankClip {
  /** path under /sounds/, with the .ogg extension the build wrote */
  file: string
  /** seconds */
  s: number
  /** RMS of the normalised cut, for the editor's level bars */
  rms?: number
  /** and its loudness, of a clip the pipeline measured; a recorded one has none */
  lufs?: number
  /** in an `ordered` slot: which level this is a take of. Several takes of one level are variations of it */
  level?: number
}

export interface BankSlot {
  desc: string
  loop?: boolean
  /** the clips are levels, lightest first, that a loop is mixed from; takes of the same `level` are variations */
  ordered?: boolean
  /** round-robin, not random: a burst is a rhythm (Rich: "cycle through the 3 shotgun samples") */
  cycle?: boolean
  /** only the first N clips play by default; the rest are in the bank for an override to name */
  first?: number
  clips: BankClip[]
}

export interface BankManifest {
  version: number
  formats: string[]
  slots: Record<string, BankSlot>
}

/**
 * A document's own sounds: slot → entries. Absent slots fall through to the next scope. An empty
 * array is "silence for this slot", which a stealth vehicle might actually want.
 */
export type SoundOverrides = Partial<Record<SoundSlot, string[]>>

/** One thing to play, resolved: where it is, how long, whether it loops. */
export interface ResolvedClip {
  /** its loudness, of a clip that was set by measuring (pipelines/sounds/bank.py) */
  lufs?: number
  url: string
  s: number
  loop: boolean
  level?: number
}

export interface ResolveOpts {
  /** the extension the browser can decode: 'ogg' where Vorbis works, 'mp3' otherwise */
  ext: 'ogg' | 'mp3'
  /** where the bank is served from. Default '/sounds/' */
  base?: string
  /** an uploaded file on a catalog asset: `asset:<id>/<file>` */
  assetUrl?: (id: string, file: string) => string
}

/** Is this a slot the game knows? Narrowing, for documents read off disk. */
export function isSoundSlot(s: string): s is SoundSlot {
  return (SOUND_SLOTS as readonly string[]).includes(s)
}

/**
 * What is wrong with an overrides record, as the vehicle and actor validators report it. An
 * unknown slot is an error — it would silently never play — and an entry that is not a string is
 * too. Entry *contents* are not checked here: whether a file exists is the editor's job, and the
 * game treats a clip that will not load as a silent one.
 */
export function validateSoundOverrides(o: unknown, prefix = 'sounds'): string[] {
  const errors: string[] = []
  if (o === undefined || o === null) return errors
  if (typeof o !== 'object' || Array.isArray(o)) return [`${prefix} must be an object of slot → clips`]
  for (const [slot, entries] of Object.entries(o as Record<string, unknown>)) {
    if (!isSoundSlot(slot)) { errors.push(`${prefix}.${slot} is not a sound slot — one of ${SOUND_SLOTS.join(', ')}`); continue }
    if (!Array.isArray(entries)) { errors.push(`${prefix}.${slot} must be a list of clips`); continue }
    for (const [i, e] of entries.entries()) {
      if (typeof e !== 'string' || !e.trim()) errors.push(`${prefix}.${slot}[${i}] must be a clip: a bank path, slot:<name>, asset:<id>/<file> or a URL`)
    }
  }
  return errors
}

/**
 * The bank, plus the arithmetic of choosing from it.
 *
 * `pick` never returns the same clip twice running for a slot — two identical crash sounds a
 * frame apart is the thing people notice about game audio — and it keeps that memory per slot so
 * the gun's variety is not reset by a tyre squeal.
 */
export class SoundBank {
  readonly manifest: BankManifest
  private readonly opts: ResolveOpts
  private last = new Map<string, string>()
  private readonly base: string

  constructor(manifest: BankManifest, opts: ResolveOpts) {
    this.manifest = manifest
    this.opts = opts
    this.base = opts.base ?? '/sounds/'
  }

  /** every slot the bank has, with its description — for the editor and the vocabulary */
  slots(): { slot: SoundSlot; desc: string; clips: number; loop: boolean }[] {
    return SOUND_SLOTS.map((slot) => {
      const s = this.manifest.slots[slot]
      return { slot, desc: SLOT_HELP[slot], clips: s?.clips.length ?? 0, loop: !!s?.loop }
    })
  }

  /** the bank's own clips for a slot, as entries an override could name */
  bankEntries(slot: string): string[] {
    return (this.manifest.slots[slot]?.clips ?? []).map((c) => c.file.replace(/\.ogg$/, ''))
  }

  /**
   * The clips a slot resolves to under these scopes, nearest first: a vehicle's own record, then
   * the world's, then the bank. The first scope that MENTIONS the slot wins, even with an empty
   * list — that is how a document asks for silence.
   */
  resolve(slot: string, scopes: (SoundOverrides | null | undefined)[] = [], depth = 0): ResolvedClip[] {
    const loop = !!this.manifest.slots[slot]?.loop
    for (let i = 0; i < scopes.length; i++) {
      const entries = scopes[i]?.[slot as SoundSlot]
      // a slot that names itself means the next one out: a truck's own horn is the world's, or the bank's
      if (entries) return entries.flatMap((e) => this.entry(e, loop, e === `slot:${slot}` ? scopes.slice(i + 1) : scopes, depth))
    }
    const b = this.manifest.slots[slot]
    const own = b?.first ? (b.clips ?? []).slice(0, b.first) : (b?.clips ?? [])
    return own.map((c) => ({ url: this.clipUrl(c.file), s: c.s, loop, ...(c.lufs === undefined ? {} : { lufs: c.lufs }), ...(c.level === undefined ? {} : { level: c.level }) }))
  }

  /** one clip for a one-shot slot, not the one that played last */
  pick(slot: string, scopes: (SoundOverrides | null | undefined)[] = []): ResolvedClip | null {
    const clips = this.resolve(slot, scopes)
    if (!clips.length) return null
    if (clips.length === 1) return clips[0]
    const prev = this.last.get(slot)
    if (this.manifest.slots[slot]?.cycle) {
      const i = prev ? clips.findIndex((x) => x.url === prev) : -1
      const c = clips[(i + 1) % clips.length]
      this.last.set(slot, c.url)
      return c
    }
    let c = clips[Math.floor(Math.random() * clips.length)]
    if (c.url === prev) c = clips[(clips.indexOf(c) + 1 + Math.floor(Math.random() * (clips.length - 1))) % clips.length]
    this.last.set(slot, c.url)
    return c
  }

  /**
   * What a loop plays now: one take of every level of an `ordered` slot, lightest first, or one clip of any other.
   * Another call gives other takes. In a document's own list every entry is a level, in the order it is written.
   */
  loopClips(slot: string, scopes: (SoundOverrides | null | undefined)[] = [], rnd: () => number = Math.random): ResolvedClip[] {
    if (!this.manifest.slots[slot]?.ordered) { const c = this.pick(slot, scopes); return c ? [c] : [] }
    const levels = new Map<number, ResolvedClip[]>()
    let n = 1000
    for (const c of this.resolve(slot, scopes)) { const k = c.level ?? n++, at = levels.get(k); if (at) at.push(c); else levels.set(k, [c]) }
    return [...levels].sort((a, b) => a[0] - b[0]).map(([, c]) => c[Math.min(c.length - 1, Math.floor(rnd() * c.length))])
  }

  /** forget what played last — a test wants determinism, a scene change wants a fresh start */
  reset(): void {
    this.last.clear()
  }

  private clipUrl(file: string): string {
    return this.base + file.replace(/\.ogg$/, '') + '.' + this.opts.ext
  }

  private entry(e: string, loop: boolean, scopes: (SoundOverrides | null | undefined)[], depth: number): ResolvedClip[] {
    if (e.startsWith('slot:')) {
      // another slot's clips — guarded against a slot that points at itself
      return depth > 3 ? [] : this.resolve(e.slice(5), scopes, depth + 1)
    }
    if (e.startsWith('asset:')) {
      const rest = e.slice(6)
      const i = rest.indexOf('/')
      if (i <= 0 || !this.opts.assetUrl) return []
      return [{ url: this.opts.assetUrl(rest.slice(0, i), rest.slice(i + 1)), s: 0, loop }]
    }
    if (/^(https?:)?\/\//.test(e) || e.startsWith('/') || e.startsWith('data:') || e.startsWith('blob:')) return [{ url: e, s: 0, loop }]
    // a bank clip, with or without its extension; the manifest supplies its length
    const bare = e.replace(/\.(ogg|mp3)$/, '')
    const known = Object.values(this.manifest.slots).flatMap((s) => s.clips).find((c) => c.file.replace(/\.ogg$/, '') === bare)
    return [{ url: this.clipUrl(bare + '.ogg'), s: known?.s ?? 0, loop, ...(known?.lufs === undefined ? {} : { lufs: known.lufs }) }]
  }
}

/** A crash, graded off the physics impulse (N·s) into a slot, with the gain it deserves. */
export function crashSlot(peakNs: number, light: number, heavy: number): { slot: SoundSlot; gain: number; glass: boolean } | null {
  if (!(peakNs > 0) || peakNs < light * 0.35) return null
  if (peakNs < light) return { slot: 'crash.light', gain: 0.5 + 0.5 * (peakNs / light), glass: false }
  if (peakNs < heavy) return { slot: 'crash.medium', gain: 0.8 + 0.2 * ((peakNs - light) / Math.max(1, heavy - light)), glass: false }
  return { slot: 'crash.heavy', gain: 1, glass: peakNs > heavy * 1.5 }
}
