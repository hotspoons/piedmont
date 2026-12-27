// A scuffle: somebody to talk to, a friend at your shoulder, and three waves of trouble.
//
// The example for people and fighting (docs/guide/people.md). It names nothing on the map: everybody
// is put near wherever the player is standing, and a place inside a wall becomes the nearest that is
// not. Copy it and change the numbers.
import { defineGame, type GameApi } from '@apex/program'

const WAVES = [
  [{ kind: 'thug' }, { kind: 'thug' }],
  [{ kind: 'thug' }, { kind: 'sprinter' }, { kind: 'thug' }],
  [{ kind: 'thug' }, { kind: 'brute', skill: 0.6, bar: 'always', name: 'The Foreman' }, { kind: 'thug' }],
] as const

export default defineGame({
  title: 'Scuffle',
  about: 'Three waves of trouble, a friend at your shoulder and your fists.',
  anywhere: true,
  setup(api: GameApi) {
    api.transport('walk-third')
    api.ui.mode('game')
    let wave = -1
    let started = false

    /** a spot this far from the player, this many degrees round from the way they face */
    const near = (metres: number, round: number) => {
      const p = api.player() ?? { x: 0, y: 0, heading_deg: 0 }
      const a = ((p.heading_deg + round) * Math.PI) / 180
      return { x: p.x + Math.sin(a) * metres, y: p.y + Math.cos(a) * metres }
    }

    const next = () => {
      wave++
      if (wave >= WAVES.length) {
        api.finish({ title: 'Quiet again', text: 'The street is yours.', stats: [{ label: 'Health left', value: Math.round(api.health.get()) }] })
        return
      }
      api.goal(`Wave ${wave + 1} of ${WAVES.length}`)
      WAVES[wave].forEach((who, i) => api.npcs.add({ ...who, ...near(16, i * 24 - 24), team: 'grey', does: 'fight', sight: 60 }))
      if (wave) api.health.heal(40)
    }

    api.goal('Talk to Wick')
    api.npcs.add({ ...near(5, 0), id: 'wick', name: 'Wick', team: 'player', does: 'talk', radius: 4, look: { top: '#c79a3b', hair: '#77736d' }, says: ['Evening. Mind the grey ones.', 'Guard just as they swing and you turn it aside.'] })
    // passers-by, who want no part of it
    for (let i = 0; i < 6; i++) api.npcs.add({ ...near(14, 60 * i), does: 'wander', radius: 25 })

    api.npcs.on('talk', (e) => {
      if (e.id !== 'wick' || started) return
      started = true
      api.after(3, () => {
        api.npcs.say('wick', 'Here they come. I am with you.')
        api.npcs.tell('wick', { does: 'follow' })
        next()
      })
    })

    // one fall ends it
    api.fight.rise(null)
    api.npcs.on('out', (e) => {
      if (e.id === 'player') { api.lose('You were knocked out.'); return }
      const who = api.npcs.get(e.who)
      if (who?.team !== 'grey') return
      api.score.add(who.kind === 'brute' ? 300 : 100, who.kind === 'brute' ? 'The Foreman' : 'Knock-outs')
      if (!api.npcs.list({ team: 'grey', standing: true }).length) api.after(2, next)
    })
  },
})
