// What is in somebody's hand, as a shape: which of five a weapon looks like.
//
// Pure. A weapon is numbers (combat/weapons.ts) and most have no model, so the numbers say what it is: it is
// for hitting with, it is thrown, or it shoots, a short way or a long one.
import type { WeaponDoc } from '../combat/weapons'

export const HELD = ['short', 'long', 'tube', 'club', 'lump'] as const
export type Held = (typeof HELD)[number]

export function heldOf(doc: WeaponDoc | null): Held | null {
  if (!doc) return null
  if (doc.kind === 'melee') return 'club'
  // lobbed from the hand, or sent from the shoulder
  if (doc.kind === 'thrown') return doc.muzzle_ms < 60 ? 'lump' : 'tube'
  return doc.range_m <= 70 && doc.spread_deg < 4 ? 'short' : 'long'
}
/** it is pointed at what it is for */
export const points = (h: Held | null): boolean => h === 'short' || h === 'long' || h === 'tube'
