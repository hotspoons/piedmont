// Who may be heard, in numbers only: which voice gives way to a new sound, which loops are worth playing,
// and which decoded clips to let go. sfx.ts does what this says; nothing here needs a browser.

/** how much a one-shot matters when there are too many: a wreck is never cut off by a footstep */
export const PRIORITY = { idle: 0, step: 1, ambient: 2, normal: 3, loud: 4, mine: 5 } as const

export interface VoiceState { busy: boolean; priority: number; /** its level at the ear, 0…1 */ loud: number; /** when it began, s */ since: number }

/** level at the ear of something played at `gain`, `d` metres off, that is at full level within `ref` */
export function atEar(gain: number, d: number, ref: number): number {
  return d <= ref ? gain : (gain * ref) / d
}

/** under this nobody hears it under anything else, and it is not started */
export const INAUDIBLE = 0.004

/**
 * The voice a new one-shot gets: a free one while fewer than `most` sound; else the least of those that sound, if
 * the new one is worth more; else -1, and it is not played. Least is by priority, then by level at the ear, a
 * voice that has been going a while counting for less.
 */
export function giveVoice(v: readonly VoiceState[], most: number, priority: number, loud: number, now: number): number {
  let free = -1, busy = 0, least = -1, worth = Infinity
  for (let i = 0; i < v.length; i++) {
    const q = v[i]
    if (!q.busy) { if (free < 0) free = i; continue }
    busy++
    const w = q.priority * 10 + q.loud / (1 + Math.max(0, now - q.since))
    if (w < worth) { worth = w; least = i }
  }
  if (busy < most) return free
  return priority * 10 + loud > worth ? least : -1
}

/** the share of level `i` of `n` in a mix at `t`, 0…1: neighbours fade into each other, as loud between two as on either */
export function levelShare(i: number, n: number, t: number): number {
  if (n <= 1) return 1
  const d = Math.abs(t * (n - 1) - i)
  return d >= 1 ? 0 : Math.cos((d * Math.PI) / 2)
}

export interface Held { bytes: number; /** voices playing it now */ users: number; /** when it was last asked for, s */ used: number }

/** The clips to let go, longest unused first, until what is held fits in `budget` bytes. What is playing stays. */
export function letGo<K>(held: Map<K, Held>, budget: number): K[] {
  let total = 0
  for (const h of held.values()) total += h.bytes
  if (total <= budget) return []
  const out: K[] = []
  for (const [k, h] of [...held].filter(([, h]) => h.users === 0).sort((a, b) => a[1].used - b[1].used)) {
    if (total <= budget) break
    total -= h.bytes
    out.push(k)
  }
  return out
}
