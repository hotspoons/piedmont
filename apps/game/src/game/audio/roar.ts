// A jet's noise, made and not recorded: wind through a filter that opens with the engine, and under it a
// rumble for the burner. One voice, for what the player is in; silent it is stopped, and costs nothing.

/** Hz: where the engine's hiss opens to, and where its burner rumbles */
export interface Roar { body: number; burner: number }

/** how loud and how open, from the lever and the burner; pure, for the test */
export function roarMix(r: Roar, power: number, boost: boolean): { body: number; hz: number; burner: number } {
  const p = Math.min(1, Math.max(0, power))
  return { body: 0.1 + p * 0.2, hz: r.body * (0.45 + p * 0.55) * (boost ? 0.8 : 1), burner: boost ? 0.75 : p * 0.12 }
}

export class RoarVoice {
  private readonly ctx: AudioContext
  private readonly src: AudioBufferSourceNode
  private readonly low: BiquadFilterNode
  private readonly deep: BiquadFilterNode
  private readonly body: GainNode
  private readonly burner: GainNode
  constructor(ctx: AudioContext, bus: AudioNode) {
    this.ctx = ctx
    const n = ctx.sampleRate * 3, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1
    // its end is its beginning, so the loop has no click
    const f = Math.floor(ctx.sampleRate * 0.05)
    for (let i = 0; i < f; i++) d[n - f + i] = d[n - f + i] * (1 - i / f) + d[i] * (i / f)
    this.src = ctx.createBufferSource()
    this.src.buffer = buf; this.src.loop = true
    this.low = ctx.createBiquadFilter(); this.low.type = 'lowpass'; this.low.Q.value = 0.8
    this.deep = ctx.createBiquadFilter(); this.deep.type = 'lowpass'; this.deep.Q.value = 2.5
    this.body = ctx.createGain(); this.burner = ctx.createGain()
    this.body.gain.value = this.burner.gain.value = 0
    this.src.connect(this.low).connect(this.body).connect(bus)
    this.src.connect(this.deep).connect(this.burner).connect(bus)
    this.src.start(0, 0.1)
  }
  set(r: Roar, power: number, boost: boolean): void {
    const m = roarMix(r, power, boost), t = this.ctx.currentTime
    this.low.frequency.setTargetAtTime(m.hz, t, 0.2)
    this.deep.frequency.setTargetAtTime(r.burner, t, 0.2)
    this.body.gain.setTargetAtTime(m.body, t, 0.15)
    this.burner.gain.setTargetAtTime(m.burner, t, boost ? 0.08 : 0.3)
  }
  stop(): void {
    const t = this.ctx.currentTime
    this.body.gain.setTargetAtTime(0, t, 0.1); this.burner.gain.setTargetAtTime(0, t, 0.1)
    this.src.stop(t + 0.6)
    this.src.onended = () => { this.body.disconnect(); this.burner.disconnect() }
  }
}
