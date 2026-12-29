// Every engine is turned over by its starter before it is held at a speed.
//
// Held at a speed from a standstill, the simulator's crank goes whichever way it happens to lean, and about half of
// the built-in engines went backwards. Backwards an engine is only a pump: some fifty atmospheres in the intake with
// the throttle shut, torque against it at full throttle, and no change of the sound with the pedal. The starter knows
// which way is forwards.
//
// Plain JavaScript, with nothing imported: the page loads this file into the audio thread ahead of the simulator's own
// worklet (enginesound.ts), and Node reads it for the tests and for pipelines/sounds/engines.mjs.

/** quanta of 128 samples on the starter: a quarter of a second at 48 kHz */
export const CRANK_BLOCKS = 100

/**
 * After every load. `es`: setFree(dyno, hold, rpm), setStarter(on), rpm(), followRpm(rpm); `render` makes one quantum
 * and throws it away.
 */
export function crank(es, render) {
  es.setFree(0, 0, 0)
  es.setStarter(1)
  for (let i = 0; i < CRANK_BLOCKS; i++) render()
  es.setStarter(0)
  es.followRpm(es.rpm())
}

// In the audio thread: the simulator's processor, as it registers itself, gets the starter after each load. It is muted
// from before the load until the page has heard that it is done, and it has an audio context to itself, so nothing else
// waits for this and nothing of it is heard.
if (typeof registerProcessor === 'function') {
  const register = globalThis.registerProcessor
  globalThis.registerProcessor = (name, Processor) => {
    if (name === 'apex-enginesim') {
      const hear = Processor.prototype.onMessage
      Processor.prototype.onMessage = function (message) {
        const done = hear.call(this, message)
        if (message.type === 'load' && this.ready) crank(this.api, () => this.api.render(this.buffer, 128))
        return done
      }
    }
    register(name, Processor)
  }
}
