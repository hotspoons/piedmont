// Sprint: lights along the road ahead, and a car of this game's own to fetch them in. Only the public API
// (docs/guide/programs.md), so it plays in a page as it does natively; a test of the native engine drives it.
import { defineGame } from '@apex/program'

export default defineGame({
  title: 'Sprint',
  about: 'Five lights along the road. The handbrake hops.',
  anywhere: true,
  async setup(api) {
    // a car as data, on one of the library's; and what no number says, as a hook on each step of it
    const made = api.vehicles.define({ vehicle: 1, id: 'hopper', name: 'Hopper', extends: 'hot-hatch', paints: ['#e08a1e'] }, {
      before: (v) => {
        if (!v.keys.jump) return
        v.keys.jump = false
        if (v.state.grounded) { v.push(0, 5, 0); v.own.hops = ((v.own.hops as number | undefined) ?? 0) + 1 }
      },
      gauges: (v) => [{ label: 'Hops', value: (v.own.hops as number | undefined) ?? 0 }],
    })
    if (!made.ok) { api.say(made.errors[0]); return }
    api.vehicles.ride('hopper')

    // the street the player is on, or else the next one
    let street = await api.ask.place('road', { within: 40 })
    for (const within of [120, 400]) if (street.is === 'no') street = await api.ask.place('road', { within })
    let at = street.is === 'yes' ? street.found : null, left = 0, t = 0
    for (let i = 0; i < 5 && at; i++) {
      at = api.places.along(at, 45)
      if (at && api.pickups.add({ id: `light-${i}`, name: `Light ${i + 1}`, gives: 'token', x: at.x, y: at.y, reach: 5, beam: true })) left++
    }
    // (a game with nothing to fetch could never end)
    if (!left) { api.finish({ outcome: 'abandoned', title: 'No lights today', text: `${street.is === 'yes' ? 'There is no room for a light here' : street.text}. Sprint needs a street: try it from somewhere else.`, winnings: null }); return }
    const all = left
    const goal = () => api.goal(`${left} of ${all} lights left`)
    goal()
    api.each((dt) => { t += dt })
    api.pickups.on('taken', () => {
      left--
      api.score.add(100, 'Lights')
      goal()
      if (!left) api.finish({ title: 'All of them', stats: [{ label: 'Time', value: `${t.toFixed(1)} s` }] })
    })
  },
})
