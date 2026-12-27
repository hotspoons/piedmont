// A dry run answers, whatever the program does.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/game/session/programload', () => ({ rewriteImports: (js: string) => js }))
import { dryRun, type DryRun } from '../src/editor/program/dryrun'

/** a worker that is ready, and then does what `answer` says */
const worker = (answer: (post: (r: DryRun) => void) => void) => {
  const w = { stopped: false }
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: unknown }) => void) | null = null
    onerror: ((e: { message: string }) => void) | null = null
    constructor() { queueMicrotask(() => this.onmessage?.({ data: 'ready' })) }
    postMessage(): void { answer((r) => this.onmessage?.({ data: r })) }
    terminate(): void { w.stopped = true }
  })
  return w
}

describe('a dry run in its worker', () => {
  it('passes on what came of it, and puts the worker away', async () => {
    const w = worker((post) => post({ ok: true, played: 5 } as DryRun))
    expect(await dryRun('x')).toMatchObject({ ok: true, played: 5 })
    expect(w.stopped).toBe(true)
  })
  it('stops a program that never ends, and says what to look for', async () => {
    const w = worker(() => {}), r = await dryRun('x', 30)
    expect(r.ok).toBe(false)
    expect(r.error).toContain('never ends')
    expect(w.stopped).toBe(true)
  })
})
