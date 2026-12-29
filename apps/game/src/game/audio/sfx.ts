// Playing the sound bank: one AudioContext, one bus, clips decoded on first use and placed in
// the world. `soundbank.ts` decides WHAT plays; this is HOW.
//
// Three rules, learned on the engine bus (enginesound.ts) and kept here:
//
//   - the context is made from a user gesture (`unlock`), never at load, or it is born suspended
//     and nothing ever comes out of it;
//   - the player's mute is COMBINED with the tab-hidden mute, never replaced by it, and the bus is
//     ramped before the context is suspended, because suspending mid-sample is a click;
//   - nothing here throws into the frame. A clip that will not fetch or decode is remembered as
//     silent and the game goes on; `stats()` is where a probe finds out.
//
// POSITION. One-shots with an `at` get a PannerNode (equal-power, inverse distance) and the
// listener is the camera, set once a frame by `setListener`. Everything is in three's world frame
// — x east, y up, z south — the frame the car, the camera and the impacts already share, so no
// conversion happens in here. A one-shot without `at` plays straight on the bus (the player's own
// gun: it is where you are).
//
// POLYPHONY. At 14 rounds a second from two guns plus their hits, plus a pile-up, the count climbs
// fast. `MAX_VOICES` one-shots and `MAX_LOOPS` loops sound at once; who gives way is `voices.ts`:
// the least important, then the quietest at the ear. What nobody could hear is not started. The
// panners and gains are made once and used again; only the source is new each time, as Web Audio has it.
//
// MEMORY. A decoded clip is 190 KB a second. `sweep`, twice a second, lets go of the ones longest unused
// past `SFX_MEMORY_MB`, and of a loop's sources once it has been silent a while: the next time it is
// wanted it comes back with other takes, so that no two slides sound the same.
//
// FAMILIES. Every slot belongs to one (soundbank.ts), each with a bus under the player's own slider.

import * as T from '../../tuning'
import { familyOf, SOUND_FAMILIES, SoundBank, type BankManifest, type ResolvedClip, type SoundFamily, type SoundOverrides } from './soundbank'
import { RoarVoice, type Roar } from './roar'
import { atEar, giveVoice, INAUDIBLE, letGo, levelShare, PRIORITY, type Held, type VoiceState } from './voices'

export const MAX_VOICES = 28
export const MAX_LOOPS = 28
/** Hz: the top of what is heard in the open, and through a car's body */
const OPEN_HZ = 20000, MUFFLED_HZ = 1400
/** voices past the limit, for the ones that are fading because another took their place */
const SPARE = 6

export interface PlayOpts {
  /** where, in three's world frame. Absent: on the bus, unplaced */
  at?: { x: number; y: number; z: number }
  /** 0…1 over the clip's own level */
  gain?: number
  /** playback rate; 1 is as recorded. Small random variety is added on top unless `vary` is 0 */
  rate?: number
  /** ± fraction of random rate variety, default 0.06 */
  vary?: number
  /** the override scopes, nearest first: the thing's own document, then the world's */
  scopes?: (SoundOverrides | null | undefined)[]
  /** the distance (m) the clip is heard at full level to. Default SFX_REF_M; an explosion wants more */
  ref?: number
  /** `PRIORITY`: who gives way when there are too many. A sound with no place is the player's own, and matters most */
  priority?: number
  /** whose volume it is under, for a sound that is no slot */
  family?: SoundFamily
}

export interface SfxStats {
  state: 'off' | 'unsupported' | AudioContextState
  bankLoaded: boolean
  decoded: number
  failed: number
  live: number
  loops: number
  /** MB of decoded clips held */
  memory: number
  played: number
  dropped: number
  muted: boolean
}

/** A loop the game keeps a handle on — the squeal — moved and levelled each frame. */
export interface LoopHandle {
  /**
   * `level` 0…1; 0 is silence. In a slot with levels it is also where between the lightest and the heaviest it
   * is, unless `mix` says that by itself. `rate` is the playback rate.
   */
  set(level: number, at?: { x: number; y: number; z: number }, rate?: number, mix?: number): void
  stop(): void
  readonly level: number
}

export interface LoopOpts {
  /** m it is at full level within */
  ref?: number
  /** s of silence after which its sources go */
  linger?: number
  /** s it takes to come most of the way to a new level: short for a tyre, long for the wind */
  ease?: number
  /** it is heard in the car itself, and the car's body does not muffle it */
  inside?: boolean
}

/** a loop made here, sample by sample: how loud, how fast, where */
export interface SynthLoop {
  set(level: number, rate: number, at?: { x: number; y: number; z: number }): void
  stop(): void
}

interface Voice extends VoiceState { gain: GainNode; panner: PannerNode; src: AudioBufferSourceNode | null; url: string }
interface Buf extends Held { buf: AudioBuffer | null; wait: Promise<AudioBuffer | null> | null }

/**
 * The clips made by the pipeline are set to −16…−31 LUFS by what they are, with room above for their peaks; the
 * recorded ones stand near full scale, and SFX_MASTER was turned down to suit those. This much (8 dB) puts the made
 * ones where they belong beside the engine: heard on the sliders as they come, a wood is about 15 dB under the car
 * idling and rain on its roof 8.
 */
const MEASURED = 2.5

export class Sfx {
  bank: SoundBank | null = null
  private ctx: AudioContext | null = null
  private bus: GainNode | null = null
  private families: Record<SoundFamily, GainNode> | null = null
  /** the way into each family for what is outside the car: through its body, when the player sits in it */
  private outside: Record<SoundFamily, BiquadFilterNode> | null = null
  private muffled = 0
  private familyGain: Record<SoundFamily, number> = { world: 1, weather: 1, vehicles: 1, weapons: 1 }
  private readonly buffers = new Map<string, Buf>()
  private readonly voices: Voice[] = []
  private readonly loops = new Set<Loop>()
  private readonly ear = { x: 0, y: 0, z: 0 }
  private swept = 0
  private muted = false
  private hiddenMuted = false
  private userMuted = false
  private userGain = 1
  private suspendTimer: ReturnType<typeof setTimeout> | null = null
  private counts = { decoded: 0, failed: 0, played: 0, dropped: 0 }
  private bankPromise: Promise<void> | null = null
  /** the world's own overrides, laid under every document's: a level that wants quieter guns */
  worldScope: SoundOverrides | null = null

  /** The bank manifest, fetched once. Safe to call before the context exists. */
  loadBank(url = '/sounds/bank.json', assetUrl?: (id: string, file: string) => string): Promise<void> {
    if (this.bankPromise) return this.bankPromise
    this.bankPromise = (async () => {
      try {
        const r = await fetch(url)
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const manifest = (await r.json()) as BankManifest
        this.bank = new SoundBank(manifest, { ext: preferredExt(manifest.formats), assetUrl })
      } catch (e) {
        console.warn('[sfx] no sound bank:', e)
      }
    })()
    return this.bankPromise
  }

  /**
   * The first user gesture — the same `pointerdown`/`keydown` hook the engine uses. Creates the
   * context the first time; resumes it afterwards if it was suspended by the browser.
   */
  unlock(): void {
    if (typeof AudioContext === 'undefined') return
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive' })
        this.bus = this.ctx.createGain()
        this.bus.gain.value = this.muted ? 0 : this.busGain()
        this.bus.connect(this.ctx.destination)
        const of = (f: SoundFamily) => { const g = this.ctx!.createGain(); g.gain.value = this.familyGain[f]; g.connect(this.bus!); return g }
        this.families = { world: of('world'), weather: of('weather'), vehicles: of('vehicles'), weapons: of('weapons') }
        const through = (f: SoundFamily) => { const q = this.ctx!.createBiquadFilter(); q.type = 'lowpass'; q.Q.value = 0.3; q.frequency.value = OPEN_HZ; q.connect(this.families![f]); return q }
        this.outside = { world: through('world'), weather: through('weather'), vehicles: through('vehicles'), weapons: through('weapons') }
        this.muffled = 0
        const l = this.ctx.listener
        if (l.forwardX) { l.forwardX.value = 0; l.forwardY.value = 0; l.forwardZ.value = -1; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0 }
      } catch {
        this.ctx = null
        return
      }
    }
    if (this.ctx.state === 'suspended' && !this.muted) void this.ctx.resume().catch(() => { /* still not allowed */ })
  }

  /** a context already made — the editor's preview shares one with its engine bench */
  get context(): AudioContext | null {
    return this.ctx
  }

  /** the camera, once a frame, in three's world frame */
  setListener(pos: { x: number; y: number; z: number }, forward: { x: number; y: number; z: number }, up: { x: number; y: number; z: number }): void {
    this.ear.x = pos.x; this.ear.y = pos.y; this.ear.z = pos.z
    const ctx = this.ctx
    if (!ctx) return
    if (ctx.currentTime - this.swept > 0.5) this.sweep(ctx.currentTime)
    const l = ctx.listener
    const t = ctx.currentTime
    if (l.positionX) {
      l.positionX.setTargetAtTime(pos.x, t, 0.02); l.positionY.setTargetAtTime(pos.y, t, 0.02); l.positionZ.setTargetAtTime(pos.z, t, 0.02)
      l.forwardX.setTargetAtTime(forward.x, t, 0.02); l.forwardY.setTargetAtTime(forward.y, t, 0.02); l.forwardZ.setTargetAtTime(forward.z, t, 0.02)
      l.upX.setTargetAtTime(up.x, t, 0.02); l.upY.setTargetAtTime(up.y, t, 0.02); l.upZ.setTargetAtTime(up.z, t, 0.02)
    } else {
      // Safari before 14.1: the deprecated setters are all there is
      ;(l as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(pos.x, pos.y, pos.z)
      ;(l as unknown as { setOrientation(...a: number[]): void }).setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z)
    }
  }

  /** One of a slot's clips, now. Returns false when nothing could play (no bank, muted, silent slot, too far to hear). */
  play(slot: string, o: PlayOpts = {}): boolean {
    const ctx = this.ctx, bus = this.bus, bank = this.bank
    if (!ctx || !bus || !bank || this.muted) return false
    const family = o.family ?? familyOf(slot)
    if (this.loudness(o, family) < INAUDIBLE) return false
    const clip = bank.pick(slot, o.scopes ? [...o.scopes, this.worldScope] : [this.worldScope])
    if (!clip) return false
    const b = this.buffer(clip)
    if (b.wait) {
      // the first time a slot is heard its clip is still decoding; a 30 ms late gunshot is fine,
      // a crash sound half a second after the crash is not — so one-shots wait at most briefly
      const started = performance.now()
      void b.wait.then((buf) => { if (buf && performance.now() - started < 400) this.start(buf, o, family, clip.url) })
      return true
    }
    if (!b.buf) return false
    return this.start(b.buf, o, family, clip.url)
  }

  /** A sound made here, sample by sample, rather than recorded: thunder, which is never twice the same. */
  sound(make: (rate: number) => Float32Array<ArrayBuffer>, o: PlayOpts = {}): boolean {
    const ctx = this.ctx
    if (!ctx || !this.bus || this.muted) return false
    const data = make(ctx.sampleRate), buf = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buf.copyToChannel(data, 0)
    return this.start(buf, o, o.family ?? 'world', '')
  }

  /** `sound`, going round until it is stopped. `make` gives whole turns of it, whose end meets its beginning */
  synth(make: (rate: number) => Float32Array<ArrayBuffer>, ref = T.SFX_REF_M, family: SoundFamily = 'vehicles'): SynthLoop {
    let v: { src: AudioBufferSourceNode; gain: GainNode; panner: PannerNode } | null = null, stopped = false
    return {
      set: (level, rate, at) => {
        const ctx = this.ctx, bus = this.bus
        if (!ctx || !bus || stopped || (!v && level <= 0)) return
        if (!v) {
          const data = make(ctx.sampleRate), buf = ctx.createBuffer(1, data.length, ctx.sampleRate)
          buf.copyToChannel(data, 0)
          v = { src: ctx.createBufferSource(), gain: ctx.createGain(), panner: this.panner(ctx, ref) }
          v.src.buffer = buf; v.src.loop = true; v.gain.gain.value = 0
          v.src.connect(v.gain); v.gain.connect(v.panner); v.panner.connect(this.families![family]); v.src.start()
        }
        v.gain.gain.setTargetAtTime(Math.min(1, Math.max(0, level)), ctx.currentTime, 0.06)
        v.src.playbackRate.setTargetAtTime(Math.max(0.05, rate), ctx.currentTime, 0.05)
        if (at) place(v.panner, at, ctx.currentTime)
      },
      stop: () => {
        stopped = true
        if (!v) return
        v.src.stop(); v.src.disconnect(); v.gain.disconnect(); v.panner.disconnect()
        v = null
      },
    }
  }

  /** Decode a slot's clips ahead of time — called once the bank is known, for the slots a car fires. */
  warm(slots: string[], scopes: (SoundOverrides | null | undefined)[] = []): void {
    const bank = this.bank
    if (!bank || !this.ctx) return
    for (const slot of slots) for (const c of bank.resolve(slot, [...scopes, this.worldScope])) this.buffer(c)
  }

  /**
   * A loop with a handle: the caller says every frame how loud, where and how fast. The slot's takes are chosen
   * when it is first heard and again after it has been silent for a while; a slot with levels has one take of
   * each running and is a crossfade between them. A handle that is silent costs nothing but itself.
   */
  loop(slot: string, scopes: (SoundOverrides | null | undefined)[] = [], o: LoopOpts = {}): LoopHandle {
    const l = new Loop(this, slot, scopes, o)
    this.loops.add(l)
    return l
  }
  /** what a `Loop` needs of this */
  readonly inner = {
    ready: () => (this.ctx && this.bank && !this.muted ? this.ctx : null),
    clips: (slot: string, scopes: (SoundOverrides | null | undefined)[]) => this.bank!.loopClips(slot, [...scopes, this.worldScope]),
    buffer: (c: ResolvedClip) => this.buffer(c),
    out: (slot: string, inside: boolean) => (inside ? this.families! : this.outside!)[familyOf(slot)],
    panner: (ref: number) => this.panner(this.ctx!, ref),
    use: (url: string, by: number) => { const b = this.buffers.get(url); if (b) { b.users += by; b.used = this.ctx?.currentTime ?? 0 } },
    gone: (l: Loop) => { this.loops.delete(l) },
    ear: this.ear,
  }

  /** twice a second: the loops past the limit fall silent, quietest first; silent ones let go; so do clips past the budget */
  private sweep(now: number): void {
    this.swept = now
    let n = 0
    for (const l of this.loops) if (l.playing) { n++; l.gate(true); if (now - l.heard > l.linger) { l.release(); n-- } }
    for (; n > MAX_LOOPS; n--) {
      let least: Loop | null = null
      for (const l of this.loops) if (l.playing && l.open && (!least || l.loud < least.loud)) least = l
      least?.gate(false)
    }
    this.trim()
  }

  private trim(): void {
    for (const url of letGo(this.buffers, T.SFX_MEMORY_MB * 1e6)) this.buffers.delete(url)
  }

  private roaring: RoarVoice | null = null
  /** the engine of the jet the player is in, once a frame; null when there is none */
  roar(r: Roar | null, power = 0, boost = false): void {
    if (!r) { this.roaring?.stop(); this.roaring = null; return }
    if (!this.ctx || !this.bus) return
    this.roaring ??= new RoarVoice(this.ctx, this.families!.vehicles)
    this.roaring.set(r, power, boost)
  }

  /** the tab is hidden or unfocused, or the game is paused */
  setMuted(muted: boolean): void {
    this.hiddenMuted = muted
    this.applyMute()
  }

  /** the player's volume (Settings → Audio: master × sfx) and mute, over the SFX_MASTER knob */
  setUserAudio(gain: number, muted: boolean): void {
    this.userGain = Number.isFinite(gain) ? Math.min(1, Math.max(0, gain)) : 1
    this.userMuted = muted
    this.applyMute()
    if (!this.muted && this.bus && this.ctx) this.bus.gain.setTargetAtTime(this.busGain(), this.ctx.currentTime, 0.03)
  }

  /** 0 in the open … 1 in a car with its windows up: what is outside loses its top and some of its level */
  muffle(k: number): void {
    if (!this.outside || !this.ctx || Math.abs(k - this.muffled) < 0.01) return
    this.muffled = k
    for (const f of SOUND_FAMILIES) {
      this.outside[f].frequency.setTargetAtTime(OPEN_HZ * (MUFFLED_HZ / OPEN_HZ) ** k, this.ctx.currentTime, 0.12)
    }
  }

  /** the player's slider of each family (Settings → Audio) */
  setFamilies(g: Partial<Record<SoundFamily, number>>): void {
    for (const f of SOUND_FAMILIES) {
      const v = g[f]
      if (v === undefined || !Number.isFinite(v)) continue
      this.familyGain[f] = Math.min(1, Math.max(0, v))
      if (this.families && this.ctx) this.families[f].gain.setTargetAtTime(this.familyGain[f], this.ctx.currentTime, 0.03)
    }
  }

  /** a knob moved: the bus follows SFX_MASTER without a settings round-trip */
  refreshGain(): void {
    if (!this.muted && this.bus && this.ctx) this.bus.gain.setTargetAtTime(this.busGain(), this.ctx.currentTime, 0.03)
  }

  stats(): SfxStats {
    return {
      state: typeof AudioContext === 'undefined' ? 'unsupported' : this.ctx ? this.ctx.state : 'off',
      bankLoaded: !!this.bank,
      ...this.counts,
      live: this.voices.reduce((n, v) => n + (v.busy ? 1 : 0), 0),
      loops: [...this.loops].reduce((n, l) => n + (l.playing ? 1 : 0), 0),
      memory: Math.round([...this.buffers.values()].reduce((n, b) => n + b.bytes, 0) / 1e5) / 10,
      muted: this.muted,
    }
  }

  /** what sounds at this moment and how loud at the ear, for a probe */
  heard(): { what: string; loop: boolean; loud: number }[] {
    const out: { what: string; loop: boolean; loud: number }[] = []
    for (const l of this.loops) if (l.playing) out.push({ what: l.slot, loop: true, loud: l.loud })
    for (const v of this.voices) if (v.busy) out.push({ what: v.url.replace(/^.*sounds\//, '') || 'made', loop: false, loud: v.loud })
    return out.sort((a, b) => b.loud - a.loud)
  }

  private busGain(): number {
    return T.SFX_MASTER * this.userGain
  }

  private applyMute(): void {
    const muted = this.hiddenMuted || this.userMuted
    if (this.muted === muted) return
    this.muted = muted
    const ctx = this.ctx, bus = this.bus
    if (!ctx || !bus) return
    const RAMP = 0.08
    if (muted) {
      bus.gain.setTargetAtTime(0, ctx.currentTime, RAMP / 3)
      this.suspendTimer = setTimeout(() => {
        this.suspendTimer = null
        if (this.muted) void ctx.suspend().catch(() => { /* closing */ })
      }, RAMP * 4 * 1000)
    } else {
      if (this.suspendTimer !== null) { clearTimeout(this.suspendTimer); this.suspendTimer = null }
      void ctx.resume().then(() => bus.gain.setTargetAtTime(this.busGain(), ctx.currentTime, RAMP / 3)).catch(() => { /* going away */ })
    }
  }

  private buffer(clip: ResolvedClip): Buf {
    const have = this.buffers.get(clip.url), ctx = this.ctx!
    if (have) { have.used = ctx.currentTime; return have }
    const b: Buf = { buf: null, wait: null, bytes: 0, users: 0, used: ctx.currentTime }
    b.wait = (async () => {
      try {
        const r = await fetch(clip.url)
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        b.buf = await ctx.decodeAudioData(await r.arrayBuffer())
        // a set of samples made louder once, here, rather than one more gain on every voice that plays them
        if (clip.lufs !== undefined) for (let c = 0; c < b.buf.numberOfChannels; c++) { const x = b.buf.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] *= MEASURED }
        b.bytes = b.buf.length * b.buf.numberOfChannels * 4
        this.counts.decoded++
        // at once, not at the next sweep: a skid and a storm may ask for a dozen in the same second
        b.users++
        this.trim()
        b.users--
      } catch (e) {
        this.counts.failed++
        console.warn(`[sfx] ${clip.url}:`, e)
      }
      b.wait = null
      return b.buf
    })()
    this.buffers.set(clip.url, b)
    return b
  }

  private loudness(o: PlayOpts, family: SoundFamily): number {
    const g = Math.min(2, Math.max(0, o.gain ?? 1)) * this.familyGain[family]
    return o.at ? atEar(g, Math.hypot(o.at.x - this.ear.x, o.at.y - this.ear.y, o.at.z - this.ear.z), o.ref ?? T.SFX_REF_M) : g
  }

  private panner(ctx: AudioContext, ref: number): PannerNode {
    const p = ctx.createPanner()
    p.panningModel = 'equalpower'
    p.distanceModel = 'inverse'
    p.refDistance = Math.max(0.5, ref)
    p.maxDistance = Math.max(ref + 1, T.SFX_MAX_M)
    p.rolloffFactor = 1
    return p
  }

  private start(buf: AudioBuffer, o: PlayOpts, family: SoundFamily, url: string): boolean {
    const ctx = this.ctx!, now = ctx.currentTime, loud = this.loudness(o, family)
    const priority = o.priority ?? (o.at ? PRIORITY.normal : PRIORITY.mine)
    if (!this.voices.length) {
      for (let i = 0; i < MAX_VOICES + SPARE; i++) this.voices.push({ busy: false, priority: 0, loud: 0, since: 0, gain: ctx.createGain(), panner: this.panner(ctx, T.SFX_REF_M), src: null, url: '' })
    }
    let i = giveVoice(this.voices, MAX_VOICES, priority, loud, now)
    if (i >= 0 && this.voices[i].busy) {
      // the one that gives way is faded, not cut, and the new one takes a spare
      const old = this.voices[i]
      old.gain.gain.setTargetAtTime(0, now, 0.006)
      old.priority = -1
      old.loud = 0
      try { old.src?.stop(now + 0.04) } catch { /* done */ }
      i = this.voices.findIndex((v) => !v.busy)
    }
    if (i < 0) { this.counts.dropped++; return false }
    const v = this.voices[i], src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (o.vary ?? 0.06))
    v.gain.gain.cancelScheduledValues(now)
    v.gain.gain.setValueAtTime(Math.min(2, Math.max(0, o.gain ?? 1)), now)
    src.connect(v.gain)
    const out = o.at ? this.outside![family] : this.families![family]
    if (o.at) {
      const p = v.panner
      p.refDistance = Math.max(0.5, o.ref ?? T.SFX_REF_M)
      p.maxDistance = Math.max(p.refDistance + 1, T.SFX_MAX_M)
      jump(p, o.at, now)
      v.gain.connect(p); p.connect(out)
    } else v.gain.connect(out)
    v.busy = true; v.priority = priority; v.loud = loud; v.since = now; v.src = src; v.url = url
    this.inner.use(url, 1)
    src.onended = () => {
      src.disconnect(); v.gain.disconnect(); v.panner.disconnect()
      this.inner.use(url, -1)
      v.busy = false; v.src = null
    }
    src.start()
    this.counts.played++
    return true
  }
}

type Place = { x: number; y: number; z: number }

/** see `Sfx.loop` */
class Loop implements LoopHandle {
  level = 0
  /** its level at the ear, and when that was last anything */
  loud = 0
  heard = 0
  open = true
  readonly linger: number
  private readonly sfx: Sfx
  readonly slot: string
  private readonly scopes: (SoundOverrides | null | undefined)[]
  private readonly ref: number
  private readonly ease: number
  private readonly inside: boolean
  private voices: { src: AudioBufferSourceNode; gain: GainNode; url: string; was: number }[] | null = null
  private panner: PannerNode | null = null
  private building = false
  private stopped = false
  private rate = 1
  private readonly at = { x: NaN, y: NaN, z: NaN }

  constructor(sfx: Sfx, slot: string, scopes: (SoundOverrides | null | undefined)[], o: LoopOpts) {
    this.sfx = sfx; this.slot = slot; this.scopes = scopes
    this.ref = o.ref ?? T.SFX_REF_M; this.linger = o.linger ?? 3; this.ease = o.ease ?? 0.05; this.inside = !!o.inside
  }
  get playing(): boolean { return this.voices !== null }
  gate(open: boolean): void {
    if (open === this.open) return
    this.open = open
    if (!open && this.voices) for (const v of this.voices) { v.gain.gain.setTargetAtTime(0, this.sfx.context!.currentTime, 0.1); v.was = 0 }
  }

  set(l: number, at?: Place, rate = 1, mix?: number): void {
    const level = Number.isFinite(l) ? Math.min(1, Math.max(0, l)) : 0
    this.level = level
    if (this.stopped || (!this.voices && level <= 0)) return
    const ctx = this.sfx.inner.ready()
    if (!ctx) return
    const ear = this.sfx.inner.ear
    this.loud = at ? atEar(level, Math.hypot(at.x - ear.x, at.y - ear.y, at.z - ear.z), this.ref) : level
    // too far or too soft to hear is silence too
    const on = this.loud > INAUDIBLE * 0.5
    if (on) this.heard = ctx.currentTime
    if (!this.voices) { if (on) this.build(ctx, !!at); return }
    if (!this.open) return
    const t = ctx.currentTime, n = this.voices.length
    const where = Math.min(1, Math.max(0, mix ?? level))
    for (let i = 0; i < n; i++) {
      const v = this.voices[i], g = on ? level * levelShare(i, n, where) : 0
      // the browser is only told of what can be heard to have changed
      if (Math.abs(g - v.was) > 0.004 + v.was * 0.01 || (g === 0 && v.was !== 0)) { v.gain.gain.setTargetAtTime(g, t, this.ease); v.was = g }
      if (Math.abs(rate - this.rate) > 0.004) v.src.playbackRate.setTargetAtTime(Math.max(0.05, rate), t, 0.08)
    }
    if (Math.abs(rate - this.rate) > 0.004) this.rate = rate
    if (at && this.panner && !(Math.abs(at.x - this.at.x) + Math.abs(at.y - this.at.y) + Math.abs(at.z - this.at.z) < 0.02)) {
      place(this.panner, at, t)
      this.at.x = at.x; this.at.y = at.y; this.at.z = at.z
    }
  }

  private build(ctx: AudioContext, placed: boolean): void {
    if (this.building) return
    const s = this.sfx.inner, clips = s.clips(this.slot, this.scopes)
    if (!clips.length) return
    this.building = true
    void Promise.all(clips.map((c) => { const b = s.buffer(c); return b.wait ?? b.buf })).then((bufs) => {
      this.building = false
      if (this.stopped || this.voices) return
      const out = s.out(this.slot, this.inside)
      if (placed) { this.panner = s.panner(this.ref); this.panner.connect(out); this.at.x = NaN }
      this.voices = []
      this.rate = 1
      this.heard = ctx.currentTime
      for (const [i, buf] of bufs.entries()) {
        if (!buf) continue
        const src = ctx.createBufferSource(), gain = ctx.createGain()
        src.buffer = buf; src.loop = true
        gain.gain.value = 0
        src.connect(gain); gain.connect(this.panner ?? out)
        // from anywhere in it: two of the same are not in step, and none begins as it did last time
        src.start(0, Math.random() * buf.duration)
        s.use(clips[i].url, 1)
        this.voices.push({ src, gain, url: clips[i].url, was: 0 })
      }
    })
  }

  /** its sources gone, the handle still good */
  release(): void {
    for (const v of this.voices ?? []) { try { v.src.stop() } catch { /* already */ } v.src.disconnect(); v.gain.disconnect(); this.sfx.inner.use(v.url, -1) }
    this.panner?.disconnect()
    this.voices = null; this.panner = null; this.open = true
  }
  stop(): void {
    this.stopped = true
    const ctx = this.sfx.context
    if (this.voices && ctx) for (const v of this.voices) v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02)
    setTimeout(() => this.release(), 120)
    this.sfx.inner.gone(this)
  }
}

/** at once: a voice used again must not slide over from where the last sound was */
function jump(p: PannerNode, at: Place, t: number): void {
  if (!p.positionX) { place(p, at, t); return }
  p.positionX.cancelScheduledValues(t); p.positionY.cancelScheduledValues(t); p.positionZ.cancelScheduledValues(t)
  p.positionX.setValueAtTime(at.x, t); p.positionY.setValueAtTime(at.y, t); p.positionZ.setValueAtTime(at.z, t)
}

function place(p: PannerNode, at: { x: number; y: number; z: number }, t: number): void {
  if (p.positionX) { p.positionX.setTargetAtTime(at.x, t, 0.01); p.positionY.setTargetAtTime(at.y, t, 0.01); p.positionZ.setTargetAtTime(at.z, t, 0.01) }
  else (p as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(at.x, at.y, at.z)
}

/** ogg where Vorbis decodes (Chrome, Firefox, Edge), mp3 where it does not (Safari). */
export function preferredExt(formats: string[]): 'ogg' | 'mp3' {
  if (!formats.includes('mp3')) return 'ogg'
  if (!formats.includes('ogg')) return 'mp3'
  try {
    const a = document.createElement('audio')
    return a.canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'mp3'
  } catch {
    return 'ogg'
  }
}
