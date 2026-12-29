// The one line under a mode's name when the player gets into it: what its buttons do that nobody would
// guess, by the player's own bindings and for the hand they are using. What it can do is the registry's.
import { keyLabel, padBindingLabel, type KeyBindings, type PadBindings } from '@apex/engine/input/bindings'
import type { ModeRow } from '../game/modes/registry'

export function modeHint(row: ModeRow, o: { onPad: boolean; keys: KeyBindings; pad: PadBindings }): string {
  const m = row.motion, k = (a: string) => keyLabel(o.keys[a]?.[0] ?? ''), p = (a: string) => padBindingLabel(o.pad[a]?.[0] ?? '')
  if (row.animal) return `${o.onPad ? p('strike') : k('strike')}: bite or graze · ${o.onPad ? p('poop') : k('poop')}: leave a heap`
  if (m?.model !== 'air') return ''
  const say: string[] = []
  if (row.roar) say.push(o.onPad ? `${p('throttle')} to the floor: afterburner` : `hold ${k('sprint')}: afterburner`)
  if (m.stunts) say.push(o.onPad ? 'stick over: roll, the bank stays · stick back: pull, and that is the turn' : `${k('steerLeft')} / ${k('steerRight')}: roll, the bank stays · ${k('rise')} / ${k('sink')}: pull and push`)
  return say.join(' · ')
}
