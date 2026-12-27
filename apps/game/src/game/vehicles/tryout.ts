// A vehicle being written in the editor, driven in the game before it is saved anywhere.
//
// The editor leaves the definition in this browser's storage and opens the game with `?ride=<id>`; as long as both
// are open, every change arrives in the game as it is made. Nobody else ever sees it.
import { param } from '../../url'
import type { VehicleDef } from './def'
import { VEHICLES } from './registry'

const KEY = 'piedmont.vehicle-tryout'
/** leave it for the game. False when it is too big to be left there: then it has to be saved first */
export function offerTryout(defs: VehicleDef[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(defs)); return true } catch { return false }
}
/** the vehicle this page was opened to try, or null. Its definition goes in front of the world's own of that name */
export function openTryout(): string | null {
  const id = param('ride')
  if (!id) return null
  const read = () => { const s = localStorage.getItem(KEY); if (s) VEHICLES.defineAll(s, 'program', 'tryout') }
  try { read() } catch { /* no storage: what is saved is what there is */ }
  addEventListener('storage', (e) => { if (e.key === KEY) read() })
  return VEHICLES.has(id) ? id : null
}
