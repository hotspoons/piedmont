// THE GAMES THAT COME WITH THE ENGINE: every program in `apps/game/programs/` that says it can be played
// `anywhere`, built into the page. They need no editor behind it, so they play on a published world, on any
// map, from the Escape menu, from the address (`#<world>?game=<id>`) or as the program of a level.
//
// To add one, write the program there, find its places by rule (`api.places`) and give it `anywhere: true`,
// a `title` and an `about`. Nothing else lists it.
import type { GameDef } from './program'

export interface BuiltinGame { id: string; title: string; about: string; def: GameDef }

/** the folder a level names one under: `builtin/lamplighters.ts` */
const FOLDER = 'builtin/'

export function gamesOf(files: Record<string, GameDef>): BuiltinGame[] {
  return Object.entries(files)
    .filter(([, def]) => def?.anywhere)
    .map(([file, def]) => { const id = file.split('/').pop()!.replace(/\.ts$/, ''); return { id, title: def.title ?? id, about: def.about ?? '', def } })
    .sort((a, b) => a.title.localeCompare(b.title))
}

export const GAMES = gamesOf(import.meta.glob<GameDef>('../../../programs/*.ts', { eager: true, import: 'default' }))

export const builtinPath = (id: string): string => `${FOLDER}${id}.ts`
/** the game with this id, or named by a level as `builtin/<id>.ts` */
export function builtinGame(name: string): BuiltinGame | null {
  const id = name.startsWith(FOLDER) ? name.slice(FOLDER.length).replace(/\.ts$/, '') : name
  return GAMES.find((g) => g.id === id) ?? null
}
/** does this program path mean one of them? */
export const isBuiltin = (path: string): boolean => path.startsWith(FOLDER)
