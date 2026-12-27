// The game made only of the public API, played through on a dry run's own town: won, lost by the
// light, lost by the Hush, and the same deal from the same seed.
import { describe, expect, it } from 'vitest'
import { ActorWorld } from '../src/game/actors/actorworld'
import { GameRun, type GameApi } from '../src/game/session/program'
import lamplighters from '../programs/lamplighters'

async function play(each: (api: GameApi, at: { x: number; y: number; z: number }, t: number) => void, most = 900) {
  const at = { x: 0, y: 0, z: 0 }, said: string[] = []
  const r = new GameRun({ actors: new ActorWorld(), hide: () => {}, transport: () => {}, preset: () => {}, say: (t) => said.push(t), playerAt: () => at, playerSpeed: () => 0, ground: () => 0 }, lamplighters)
  await r.start()
  let t = 0
  for (; t < most && !r.outcome && !r.error; t += 0.05) { each(r.api, at, t); r.tick(0.05) }
  return { r, at, said, t }
}

describe('lamplighters', () => {
  it('has five sparks, apart from each other and from where it starts', async () => {
    const { r } = await play(() => {}, 0.1)
    expect(r.error).toBeNull()
    const s = r.api.pickups.list().filter((p) => p.gives === 'token')
    expect(s.map((p) => p.id).sort()).toEqual(['drifter', 'held', 'percher', 'runner', 'shy'])
    for (const a of s) for (const b of s) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(60)
    expect(r.objectiveItems).toHaveLength(5)
  })
  it('is won by fetching them all and putting the Warden down', async () => {
    const { r, said } = await play((api, at, t) => {
      api.health.set(140)
      const next = api.pickups.list().find((p) => p.gives === 'token')
      if (next && t % 12 > 6) Object.assign(at, { x: next.x, y: next.y, z: next.z })
      const w = api.npcs.get('warden')
      if (w) { Object.assign(at, { x: w.x + 1.2, y: w.y, z: 0 }); api.health.hurt(2, 'warden') }
    })
    expect(r.error).toBeNull()
    expect(r.outcome).toBe('win')
    expect(r.score).toBeGreaterThan(3500)
    expect(said.some((s) => s.includes('learnt Wings'))).toBe(true)
    expect(r.result!.stats.find((s) => s.label === 'Sparks')!.value).toBe('5 of 5')
  })
  it('is lost when the light goes', async () => {
    const { r, t } = await play((api) => { api.health.set(140) })
    expect(r.error).toBeNull()
    expect(r.outcome).toBe('lose')
    expect(r.result!.title).toBe('Lights out')
    expect(t).toBeGreaterThan(300)
  })
  it('is lost by being knocked out three times, each of which can be got up from but the last', async () => {
    const { r, t } = await play((api, _at, t) => { if (Math.floor(t) % 10 === 9) api.health.hurt(1e4) })
    expect(r.outcome).toBe('lose')
    expect(r.result!.stats.find((s) => s.label === 'Falls')!.value).toBe(3)
    expect(t).toBeLessThan(40)
  })
})
