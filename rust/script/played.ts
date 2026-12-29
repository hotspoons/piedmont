// A player that is no person, for games in both versions: it fights by the public API at fixed seconds and writes down what
// the game says and when. Where it stands is the host's part: at the first light with a beam, six seconds of every twelve
// (`play-games.mjs` for the web game's own modules, `crates/host/tests/live.rs` for the engine).
import type { GameApi, GameDef } from '../../apps/game/src/game/session/program'

export interface Line { t: number; what: string; text: string }
export const lines: Line[] = []
export const played = (def: GameDef): GameDef => ({ ...def, async setup(api: GameApi) {
  let t = 0, goal = '', hit = 0, foes = ''
  const note = (what: string, text: string) => { lines.push({ t: Math.round(t * 10) / 10, what, text }) }
  const say = api.say.bind(api), set = api.goal.bind(api), finish = api.finish.bind(api)
  const own = Object.assign(Object.create(api), {
    say: (s: string, k?: never) => { note('says', s); say(s, k) },
    // (without the clock in it, which is another each second)
    goal: (s: string | null) => { const g = (s ?? '').replace(/\d+:\d\d/, 'm:ss'); if (g !== goal) { goal = g; note('goal', g) } set(s) },
    finish: (r: Parameters<GameApi['finish']>[0]) => { finish(r); note('ends', JSON.stringify(r)); note('score', String(api.score.get())); console.log(`PLAYED ${JSON.stringify(lines)}`) },
  }) as GameApi
  api.npcs.on('talk', (e) => note('talk', `${e.id ?? ''}`))
  api.npcs.on('out', (e) => note('out', e.id === 'player' ? 'player' : (api.npcs.get(e.who)?.kind ?? '?')))
  api.pickups.on('taken', (e) => { if (e.gives === 'token') note('taken', e.id) })
  await def.setup(own)
  api.each((dt) => {
    t += dt
    api.health.set(140)
    if (api.npcs.get('warden')) api.health.hurt(40 * dt, 'warden')
    // the nearest foe that stands, once a second
    if (t - hit > 1) {
      hit = t
      const near = api.npcs.list({ standing: true }).filter((n) => n.team === 'grey').sort((a, b) => a.distance - b.distance || a.entity - b.entity)[0]
      if (near) api.health.hurt(45, near.entity)
      const now = `${api.npcs.list({ standing: true }).length} stand`
      if (now !== foes) { foes = now; note('people', now) }
    }
  })
} })
