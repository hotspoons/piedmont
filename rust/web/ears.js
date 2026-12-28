// The page's audio thread: crates/mixer as a small wasm of its own, and nothing else. What the simulated engine made comes
// in at its input; orders and clips come over the port. It has no fetch, so the wasm is handed to it.
class Ears extends AudioWorkletProcessor {
  constructor(o) {
    super()
    const { module } = o.processorOptions
    this.m = new WebAssembly.Instance(module, {}).exports
    this.m.boot(sampleRate)
    this.port.onmessage = ({ data }) => {
      if (data.clip !== undefined) { this.give(data.all); this.m.clip(data.clip, data.rate, data.channels) }
      else if (data.peak) this.port.postMessage(this.m.peak())
      else { this.give(data); this.m.take() }
    }
  }
  /** (the memory may have grown and be another one, so it is looked at each time) */
  give(v) { const at = this.m.give(v.length); new Float32Array(this.m.memory.buffer, at, v.length).set(v) }
  process(inputs, outputs) {
    const engine = inputs[0]?.[0], [left, right] = outputs[0]
    if (engine) this.give(engine)
    const at = this.m.block(engine ? 1 : 0), b = new Float32Array(this.m.memory.buffer, at, 256)
    left.set(b.subarray(0, 128))
    ;(right ?? left).set(b.subarray(128))
    return true
  }
}
registerProcessor('piedmont-ears', Ears)
