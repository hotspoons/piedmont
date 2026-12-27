// A DRY RUN: a program played for five seconds against a world with nothing in it, to see whether it runs.
//
// It runs in a worker of its own (dryrun.worker.ts). A program with a loop that never ends would hold the
// page it runs in for good, and the page is the editor with the program in it, unsaved.
import { ActorWorld } from '../../game/actors/actorworld'
import { GameRun, type FinishResult, type GameDef, type ProgramHost, type Transport } from '../../game/session/program'
import { formatAmount } from '../../game/session/finish'
import { rewriteImports } from '../../game/session/programload'

/** The finish screen in one line: "Mission complete · $1,340 (2 lines) · car", or "no screen". */
function finishLine(r: FinishResult): string {
  if (!r.screen) return `${r.title} · no screen`
  const w = r.winnings ? ` · ${formatAmount(r.winnings.total, r.winnings.currency)}${r.winnings.lines.length ? ` (${r.winnings.lines.length} line${r.winnings.lines.length === 1 ? '' : 's'})` : ''}` : ''
  return `${r.title}${w} · ${r.show ?? 'car or character'}`
}

/** What a dry run found out. Every field is something a person would otherwise have to play for. */
export interface DryRun {
  ok: boolean
  /** the throw, if the program stopped */
  error: string | null
  goal: string
  zones: string[]
  hidden: string[]
  transport: Transport | null
  presets: string[]
  messages: string[]
  score: number
  outcome: string | null
  /** what the finish screen would show: the headline, the winnings, the turntable — null while running */
  finish: string | null
  /** simulated seconds stepped */
  played: number
}

/**
 * Load the emitted JavaScript and play it against a host with nothing behind it.
 *
 * A BLOB MODULE, so it is a real ES module with real `import` semantics rather than `eval` — a
 * program's `import { defineGame } from '@apex/program'` has to resolve, and it resolves to the
 * app's own module because that is what a level will run against. The import map is done by
 * rewriting the specifier, which is crude and is exactly right here: there is one module to
 * resolve and shipping an import-map polyfill to resolve it would be the larger mistake.
 */
export async function dryRunHere(js: string, { seconds = 5, step = 0.05 }: { seconds?: number; step?: number } = {}): Promise<DryRun> {
  const state = {
    hidden: new Set<string>(),
    transport: null as Transport | null,
    presets: [] as string[],
    said: [] as string[],
  }
  const actors = new ActorWorld()
  const host: ProgramHost = {
    actors,
    hide: (what, hidden) => { if (hidden) state.hidden.add(what); else state.hidden.delete(what) },
    transport: (m) => { state.transport = m },
    preset: (id) => { state.presets.push(typeof id === 'string' ? id : '(inline)') },
    say: (t) => { state.said.push(t) },
    // the stub player sits at the origin and does not move: a dry run is about whether the program
    // RUNS, and a program whose only path to a win is the player driving somewhere is correctly
    // reported as "no outcome in five seconds" rather than made to pass by a fake drive
    playerAt: () => ({ x: 0, y: 0, z: 0 }),
    playerSpeed: () => 0,
    setTime: () => {},
    setWeather: () => {},
  }

  const blob = URL.createObjectURL(new Blob([rewriteImports(js)], { type: 'text/javascript' }))
  const base: DryRun = {
    ok: false, error: null, goal: '', zones: [], hidden: [], transport: null, presets: [], messages: [],
    score: 0, outcome: null, finish: null, played: 0,
  }
  try {
    const mod = (await import(/* @vite-ignore */ blob)) as { default?: GameDef }
    const def = mod.default
    if (!def || typeof def !== 'object') {
      return { ...base, error: 'the program has no default export — it should end with `export default defineGame({ ... })`' }
    }
    const run = new GameRun(host, def)
    const started = await run.start()
    let played = 0
    if (started) {
      for (let t = 0; t < seconds - 1e-9 && !run.outcome && !run.error; t += step) {
        run.tick(step)
        played = t + step
      }
    }
    return {
      ok: !run.error,
      error: run.error,
      goal: run.goalText,
      zones: run.zoneNames,
      hidden: [...state.hidden],
      transport: state.transport,
      presets: state.presets,
      messages: run.messages.map((m) => m.text),
      score: run.score,
      outcome: run.outcome,
      finish: run.result ? finishLine(run.result) : null,
      played: +played.toFixed(2),
    }
  } catch (e) {
    return { ...base, error: String((e as Error)?.message ?? e) }
  } finally {
    URL.revokeObjectURL(blob)
  }
}

/** ms it may take, loading and all, before it is taken to be stuck */
const PATIENCE = 8000

/** The same, where it cannot take the page with it. */
export function dryRun(js: string, patience = PATIENCE): Promise<DryRun> {
  if (typeof Worker === 'undefined') return dryRunHere(js)
  return new Promise((done) => {
    const w = new Worker(new URL('./dryrun.worker.ts', import.meta.url), { type: 'module' })
    const end = (r: DryRun) => { clearTimeout(late); w.terminate(); done(r) }
    const failed = (error: string) => end({ ok: false, error, goal: '', zones: [], hidden: [], transport: null, presets: [], messages: [], score: 0, outcome: null, finish: null, played: 0 })
    let late = 0 as unknown as ReturnType<typeof setTimeout>
    w.onmessage = (e: MessageEvent<DryRun | 'ready'>) => {
      if (e.data !== 'ready') return end(e.data)
      // (its own modules are loaded: from here the time is the program's)
      late = setTimeout(() => failed(`it was still busy after ${Math.round(patience / 1000)} seconds and was stopped: look for a loop that never ends`), patience)
      w.postMessage(js)
    }
    w.onerror = (e) => failed(e.message || 'the dry run could not be started')
  })
}
