// Which picture stands for what in the game: ways of getting about, spells, weapons and marks on the map.
//
// Asked by id first, then by kind, so a mode, a spell or a weapon somebody adds has a fitting picture before
// anybody has drawn one for it. The pictures are gameicons.ts.
import { GAME_ICONS, type GameIconName } from './gameicons'

const has = (n: string): n is GameIconName => n in GAME_ICONS

const MODES: Record<string, GameIconName> = { hawk: 'm-bird', jetski: 'm-motorboat', 'walk-third': 'm-walk', boat: 'm-motorboat', speedboat: 'm-motorboat', sailboat: 'm-sail', kayak: 'm-canoe', rowboat: 'm-canoe', fly: 'm-camera' }
const SCHEMES: Record<string, GameIconName> = { car: 'm-car', ground: 'm-scooter', foot: 'm-walk', rotor: 'm-helicopter', wing: 'm-plane', flap: 'm-bird', boat: 'm-motorboat' }
/** a way of getting about: by its id, the figure it is drawn as, or how it is steered */
export function modeIcon(id: string | null, o: { figure?: string; scheme?: string; icon?: string } = {}): GameIconName {
  if (o.icon && has(o.icon)) return o.icon
  for (const k of [id ?? 'fly', o.figure ?? '']) {
    if (MODES[k]) return MODES[k]
    if (k && has(`m-${k}`)) return `m-${k}` as GameIconName
  }
  if (/boat|ship|ferry/.test(id ?? '')) return 'm-motorboat'
  if (/sail|yacht/.test(id ?? '')) return 'm-sail'
  if (/canoe|kayak|paddle|row/.test(id ?? '')) return 'm-canoe'
  return SCHEMES[o.scheme ?? ''] ?? 'm-walk'
}

const DOES: Record<string, GameIconName> = { bolt: 's-spark', burst: 's-nova', push: 's-gust', pull: 's-tether', shield: 's-ward', haste: 's-haste', mend: 's-mend', call: 's-stag' }
export const spellIcon = (id: string, does = ''): GameIconName => (has(`s-${id}`) ? (`s-${id}` as GameIconName) : (DOES[does] ?? 's-other'))

const ARMS: [RegExp, GameIconName][] = [
  [/rocket|bazooka|launcher|grenade|bomb/, 'w-rocket'], [/smg|uzi|minigun|submachine/, 'w-smg'], [/shotgun/, 'w-shotgun'], [/crossbow|bow/, 'w-crossbow'], [/rifle|sniper|laser|carbine/, 'w-rifle'],
  [/sword|blade|knife|sabre|machete/, 'w-sword'], [/axe|hatchet/, 'w-axe'], [/bat|crowbar|club|hammer|pipe|wrench/, 'w-bat'], [/pistol|revolver|gun/, 'w-pistol'],
]
export function weaponIcon(id: string | null, kind = ''): GameIconName {
  if (!id) return 'w-fist'
  for (const [re, n] of ARMS) if (re.test(id.toLowerCase())) return n
  return kind === 'melee' ? 'w-bat' : kind === 'thrown' ? 'w-rocket' : 'w-pistol'
}

const MARKS: Record<string, GameIconName> = { goal: 'p-flag', finish: 'p-flag', start: 'p-flag', checkpoint: 'p-flag', pickup: 'p-box', token: 'p-crown' }
/** a mark a program puts on the map: `api.mark(id, at, kind)` takes any of the map's pictures by name */
export const markIcon = (kind: string): GameIconName | undefined => MARKS[kind] ?? (has(`p-${kind}`) ? (`p-${kind}` as GameIconName) : undefined)
