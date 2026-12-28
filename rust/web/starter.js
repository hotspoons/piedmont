// Goes before the engine simulator's own worklet (tools/build-web.sh puts the two into one file). An engine that is held at
// a speed from a standstill turns whichever way it leans, and most lean backwards: a pump, that sounds of nothing one
// does with the pedal. So whatever was loaded is first turned over by its own starter, as speaker/src/simulator.rs does it.
{
  const register = globalThis.registerProcessor
  globalThis.registerProcessor = (name, Its) => register(name, class extends Its {
    async onMessage(message) {
      await super.onMessage(message)
      if (message.type !== 'load' || !this.ready) return
      const a = this.api, on = (n) => { let sum = 0; for (let i = 0; i < n; i++) { a.render(this.buffer, 128); sum += a.manifold() } return sum / n }
      a.setPedal(0)
      for (const blocks of [100, 30, 300]) {
        a.setFree(0, 0, 0)
        a.setStarter(1)
        on(blocks)
        a.setStarter(0)
        a.followRpm(1000)
        on(100)
        // (it breathes in with its throttle shut: it goes round the right way)
        if (on(50) < 101300) return
      }
      this.port.postMessage({ type: 'backwards' })
    }
  })
}
