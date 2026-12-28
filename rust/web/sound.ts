// What the page is heard through. The game says what plays (`page.sounds`: orders for the mixer, clips that are wanted, the
// engine one is in); here are the browser's parts: an audio context with two worklets, the engine simulator's and the
// mixer's (ears.js), and `fetch` with the browser's own decoder for the clips. All of it is optional: whatever is missing,
// the game goes on without it, and `state()` says what.
import type { Page } from './piedmont_web.js'

type Motor = { named?: string; script?: string } | null
const at = (f: string) => new URL(`./sounds/${f}`, document.baseURI).href
const bytes = async (f: string) => { const r = await fetch(at(f)); if (!r.ok || r.headers.get('content-type')?.startsWith('text/html')) throw new Error(`${f}: ${r.ok ? 'not there' : r.status}`); return r }
/** the clips set by measuring are this much louder (`sfx::MEASURED`) */
const MEASURED = 2.5

export function sound(page: Page) {
  let why = '', engine = '', context: AudioContext | undefined, ears: AudioWorkletNode | undefined, motor: AudioWorkletNode | undefined, wants: Motor = null, has = '', loads = 0, peak = 0
  const ending = new Audio().canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'mp3'
  const queue: string[] = []
  let out = 0
  const next = () => {
    while (context && ears && out < 6 && queue.length) {
      const [id, louder, file] = queue.shift()!.split(' ')
      out++
      bytes(`${file}.${ending}`).then((r) => r.arrayBuffer()).then((b) => context!.decodeAudioData(b)).then((b) => {
        const n = Math.min(2, b.numberOfChannels), all = new Float32Array(n * b.length)
        for (let c = 0; c < n; c++) b.copyFromChannel(all.subarray(c * b.length, (c + 1) * b.length), c)
        if (louder === '1') for (let i = 0; i < all.length; i++) all[i] *= MEASURED
        const size = all.length * 4
        ears!.port.postMessage({ clip: +id, rate: b.sampleRate, channels: n, all }, [all.buffer])
        page.clip_came(+id, size, b.duration)
      }).catch((e: Error) => { console.warn(`no sound of ${file}: ${e.message}`); page.clip_came(+id) }).finally(() => { out--; next() })
    }
  }
  /** Browsers let a page be heard only after a key or a click, so it begins there. A pad's button is none in most of them. */
  const begin = async () => {
    if (context) { if (context.state === 'suspended' && !document.hidden) void context.resume().catch(() => {}); return }
    if (typeof AudioContext === 'undefined' || !('audioWorklet' in AudioContext.prototype)) { why = 'this browser has no AudioWorklet'; return }
    const c = context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })
    void c.resume().catch(() => {})
    try {
      const [bank, module] = await Promise.all([bytes('bank.json').then((r) => r.text()), bytes('mixer.wasm').then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)), c.audioWorklet.addModule(at('ears.js'))])
      ears = new AudioWorkletNode(c, 'piedmont-ears', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { module } })
      ears.onprocessorerror = () => { why = 'the mixer stopped' }
      ears.port.onmessage = ({ data }) => { peak = data }
      ears.connect(c.destination)
      page.bank(bank)
      next()
    } catch (e) { why = e instanceof Error ? e.message : `${e}`; console.warn(`no sound: ${why}`); return }
    // (the engine is another matter: without it all the rest is heard)
    try {
      const [wasmBinary] = await Promise.all([bytes('enginesim.wasm').then((r) => r.arrayBuffer()), c.audioWorklet.addModule(at('enginesim.js'))])
      const m = new AudioWorkletNode(c, 'apex-enginesim', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] })
      m.port.onmessage = ({ data }) => {
        if (data.type === 'ready') { motor = m; m.connect(ears!); load() }
        // (each load sets its loudness back; at 1 it cuts its own peaks off)
        else if (data.type === 'loaded') { engine = data.name; m.port.postMessage({ type: 'param', id: 0, value: 0.25 }); if (--loads === 0) m.port.postMessage({ type: 'mute', value: !wants }) }
        else if (data.type === 'backwards') console.warn(`${engine}: this engine runs backwards after three starts, and sounds of little`)
        else if (data.type === 'error') { engine = `none: ${data.error}`; loads = 0; console.warn(`no engine is heard: ${data.error}`) }
      }
      m.port.postMessage({ type: 'init', wasmBinary }, [wasmBinary])
    } catch (e) { engine = `none: ${e instanceof Error ? e.message : e}`; console.warn(engine) }
  }
  const load = () => {
    if (!motor) return
    // while it compiles a script it makes no sound, and what was left of the last one is not heard either
    motor.port.postMessage({ type: 'mute', value: true })
    if (wants) { loads++; motor.port.postMessage(wants.script ? { type: 'load', source: wants.script } : { type: 'load', path: wants.named }) } else engine = ''
  }
  for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, () => void begin(), { capture: true })
  document.addEventListener('visibilitychange', () => { if (context) void (document.hidden ? context.suspend() : context.resume()).catch(() => {}) })
  return {
    /** once a picture */
    tick() {
      const orders = page.sounds()
      if (!ears || !context) return
      ears.port.postMessage(orders, [orders.buffer])
      for (const l of page.clips().split('\n')) if (l) queue.push(l)
      if (queue.length) next()
      const source = page.motor()
      if (source !== has) { has = source; wants = JSON.parse(source); load() }
      if (motor && wants) {
        motor.parameters.get('rpm')!.setTargetAtTime(page.rpm(), context.currentTime, 0.02)
        motor.parameters.get('pedal')!.setTargetAtTime(page.pedal(), context.currentTime, 0.02)
      }
    },
    /** how it stands; the loudest sample is that since this was last asked */
    state() { ears?.port.postMessage({ peak: true }); return { on: context?.state ?? 'waits for a key or a click', why, engine, peak, late: (context?.baseLatency ?? 0) * 1000, waiting: queue.length + out, ...JSON.parse(page.heard()) } },
  }
}
