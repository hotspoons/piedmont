// What a game can do to a type that lives in Rust: read and change a field, add a kind of its own, and
// override one step of it. This file runs as it is in a page and in the native host.
import { type Car, traffic } from '@apex/core'

export default function setup(): void {
  traffic.define('careful', { t: 2.4, s0: 4, pace: 0.8 })
  traffic.define('learner', {
    extends: 'careful',
    a: 1,
    // it stalls: from a stand it takes its time, and nothing it does is sudden
    decide: (car: Car, core: number) => (car.v < 1 ? Math.min(core, 0.3) : Math.max(-5, Math.min(core, 0.8))),
  })
  for (const car of traffic) {
    if (car.i % 10 === 0) traffic.assign(car, 'learner')
    // an existing car, changed where it lies
    else if (car.i % 10 === 1) car.pace = 1.3
  }
}
