// A vehicle of a game's own, with something it does that no number can say: a buggy that jumps, on a spring that has
// to be wound up again by driving.
//
// The DATA says what it is, in the format of docs/guide/vehicles.md: the same words as a file in the editor, so it can
// move there and back. The HOOKS say what it does beside that. They get the vehicle once a step and may change what
// the player asks for (`before`), what became of it (`after`), and what the dashboard shows (`gauges`).
//
// Whatever a program brings goes away with it when it ends.
import { defineGame, type VehicleDef, type VehicleHooks } from '@apex/program'

const SPRINGER: VehicleDef = {
  vehicle: 1,
  id: 'springer',
  name: 'Springer',
  note: 'drive to wind the spring up; the hop key lets it go',
  // everything not said here is the ATV's: its looks, its seat, its lamps, its camera
  extends: 'atv',
  movement: { top: 24, soft: 1 },
}

/** m of road that wind it up, and m/s it goes up with, wound right up */
const ROAD = 60, KICK = 9

const hooks: VehicleHooks = {
  // `own` is this vehicle's to keep things in; it is empty when somebody gets on
  spawn: (v) => { v.own.wound = 1 },
  before: (v, dt) => {
    const wound = Math.min(1, (v.own.wound as number) + (Math.abs(v.state.speed) * dt) / ROAD)
    v.own.wound = wound
    if (!v.keys.jump || !v.state.grounded || wound < 0.25) return
    v.push(0, KICK * wound, 0)
    v.own.wound = 0
  },
  gauges: (v) => [{ label: 'Spring', value: `${Math.round((v.own.wound as number) * 100)}%` }],
}

export default defineGame({
  setup(api) {
    // the answer says what is wrong with it, in words; it is in the console too
    const made = api.vehicles.define(SPRINGER, hooks)
    if (!made.ok) { api.say(made.errors[0]); return }
    api.goal('Wind it up, and hop')
    api.vehicles.ride('springer')
  },
})
