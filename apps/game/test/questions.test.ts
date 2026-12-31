import { describe, expect, it } from 'vitest'
import { ActorWorld } from '../src/game/actors/actorworld'
import { defineGame, GameRun, type Answer, type GameApi, type ProgramHost } from '../src/game/session/program'
import { Places, TOWN, type PlaceRoad } from '../src/game/session/places'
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

  it('finds places by chance, the same from the same seed whichever answer comes first', async () => {
    const road = (key: string, y: number): PlaceRoad => ({ key, name: key, length: 300, half: 4, lanes: 2, urban: true, at: (s) => ({ x: s - 150, y, z: 0, dx: 1, dy: 0 }) })
    const all = { roads: [road('a', 20), road('b', 60), road('c', 100)], roofs: [{ x: 5, y: 40, z: 9, up: 9, yaw_deg: 0 }, { x: 40, y: 40, z: 7, up: 7, yaw_deg: 0 }] }
    const play = async (last: boolean) => {
      const open: { q: Question; tell: (a: Answer<unknown>) => void }[] = [], got: Record<string, unknown> = {}
      const run = new GameRun(host({ ask: (q) => new Promise((tell) => open.push({ q, tell })) }), defineGame({ async setup(api) {
        api.places.seed(5)
        await Promise.all([api.ask.several('road', 3, { within: 120 }).then((a) => { got.roads = a }), api.ask.place('roof', { within: 90 }).then((a) => { got.roof = a; if (a.is === 'yes') got.z = a.found.z }), api.ask.place('road', { within: 200, long: 100 }).then((a) => { got.road = a; got.on = a.is === 'yes' && api.places.along(a.found, 45) })])
      } }))
      void run.start()
      for (let i = 0; i < 40; i++) {
        await turn()
        const o = last ? open.pop() : open.shift()
        o?.tell(o.q.what === 'around' ? { is: 'yes', found: all } : { is: 'yes', found: { z: 100 } })
      }
      // (which number a road has is this run's business)
      return JSON.parse(JSON.stringify(got, (k, v) => (k === 'road' && typeof v === 'number' ? undefined : v)))
    }
    const one = await play(false)
    expect(one).toEqual(await play(true))
    expect(one).toMatchObject({ roads: { is: 'yes', found: [{ z: 100 }, {}, {}] }, roof: { is: 'yes' }, on: { kind: 'road' } })
    expect([109, 107]).toContain(one.z)
  })

  it('says why there is no such place', async () => {
    const ask = async (a: Answer<unknown>) => {
      let got: Answer<unknown> | null = null
      const run = new GameRun(host({ ask: async () => a }), defineGame({ async setup(api) { got = await api.ask.place('roof') } }))
      await run.start()
      return got
    }
    expect(await ask({ is: 'yes', found: { roads: [], roofs: [] } })).toMatchObject({ is: 'no', reason: 'no-roof' })
    expect(await ask({ is: 'yes', found: { roads: [], roofs: [], failed: true } })).toMatchObject({ is: 'unknown', reason: 'not-loaded' })
    expect(await ask({ is: 'unknown', reason: 'too-far', text: 'x' })).toMatchObject({ is: 'unknown', reason: 'too-far' })
  })

  it('keeps a road what it is when more of the map comes', () => {
    const road = (key: string, y: number): PlaceRoad => ({ key, name: key, length: 300, half: 4, lanes: 1, urban: true, at: (s) => ({ x: s - 150, y, z: 0, dx: 1, dy: 0 }) })
    let roads = [road('m', 0)]
    const p = new Places({ ...TOWN, roads: () => roads, grows: () => true }, () => ({ x: 0, y: 0 }), 3)
    const at = p.api.find('road', { max: 60 })!
    roads = [road('a', 900), road('b', 40), road('m', 0)]
    expect(p.api.along(at, 10)).toMatchObject({ name: 'm', y: 0 })
    expect(new Set(p.api.several('road', 12, { max: 60, apart: 5 }).map((q) => q.name))).toEqual(new Set(['b', 'm']))
  })
})
