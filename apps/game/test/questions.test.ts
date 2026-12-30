import { describe, expect, it } from 'vitest'
import { ActorWorld } from '../src/game/actors/actorworld'
import { defineGame, GameRun, type Answer, type GameApi, type ProgramHost } from '../src/game/session/program'
import type { Question, QuestionsHost } from '../src/game/session/questions'

const host = (questions?: QuestionsHost): ProgramHost => ({
  actors: new ActorWorld(), hide: () => {}, transport: () => {}, preset: () => {}, say: () => {},
  playerAt: () => ({ x: 10, y: 30, z: 0 }), playerSpeed: () => 0, questions,
})
const turn = () => new Promise((r) => setTimeout(r, 0))

describe('api.ask', () => {
  it('answers from the map that is all there, and says what nobody there knows', async () => {
    const got: Answer<unknown>[] = []
    const run = new GameRun(host(), defineGame({ async setup(api) {
      got.push(await api.ask.street(), await api.ask.street({ near: { x: 5000, y: 5000 }, within: 50 }), await api.ask.ground({ x: 1, y: 2 }), await api.ask.shop(), await api.ask.level('errands'), await api.ask.ground({ x: NaN, y: 0 }))
    } }))
    expect(await run.start()).toBe(true)
    // (the dry run's town has a street every 120 m)
    expect(got[0]).toMatchObject({ is: 'yes', found: { x: 0, half: 4 } })
    expect(got.slice(1).map((a) => (a.is === 'yes' ? a.found : a.reason))).toEqual(['no-street', { x: 1, y: 2, z: 0 }, 'not-known', 'not-known', 'not-known'])
    expect(got.every((a) => a.is === 'yes' || a.text.length > 5)).toBe(true)
  })

  it('waits for whoever answers, asks once, and the game goes on meanwhile', async () => {
    const open: { q: Question; tell: (a: Answer<unknown>) => void }[] = []
    let frames = 0, got: Answer<unknown> | null = null
    const run = new GameRun(host({ ask: (q) => new Promise((tell) => open.push({ q, tell })) }), defineGame({ async setup(api) { api.each(() => { frames++ }); got = await api.ask.street({ within: 90 }) } }))
    void run.start()
    for (let i = 0; i < 20; i++) { run.tick(0.1); await turn() }
    expect([open.map((o) => o.q), got, frames]).toEqual([[{ what: 'street', near: { x: 10, y: 30 }, within: 90 }], null, 20])
    open[0].tell({ is: 'unknown', reason: 'not-loaded', text: 'x' })
    await turn()
    expect(got).toMatchObject({ is: 'unknown', reason: 'not-loaded' })
  })

  it('tells a game that was stopped nothing more, and stops one that fails after its answer', async () => {
    let tell: (a: Answer<unknown>) => void = () => {}, after = 0
    const h = host({ ask: () => new Promise((t) => { tell = t }) })
    const one = new GameRun(h, defineGame({ async setup(api: GameApi) { await api.ask.level('evening'); after++ } }))
    void one.start()
    one.stop()
    tell({ is: 'yes', found: {} })
    await turn()
    expect(after).toBe(0)
    const two = new GameRun(h, defineGame({ setup(api: GameApi) { api.after(1, async () => { await api.ask.level('evening'); throw new Error('later') }) } }))
    await two.start()
    two.tick(2)
    tell({ is: 'yes', found: {} })
    await turn()
    expect(two.error).toBe('later')
  })
})
