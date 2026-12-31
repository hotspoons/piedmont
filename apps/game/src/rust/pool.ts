// The Rust core and its threads. Shared memory needs a page that is cross-origin isolated (COOP and COEP). With it three.js
// reads a tile where Rust left it, and without it there is one thread and each result is copied once.
import type { ToThread } from './io.worker'
import { type CoreTile, RustCore, type TileJob } from './wasm'

type Job = ToThread extends infer T ? (T extends { id: number } ? Omit<T, 'id'> : never) : never
export type TileArrays = Omit<CoreTile, 'free'>

/** of the gigabyte the build with threads may grow to (rust/tools/build-wasm.sh) */
const LIVE_MAX = 600 << 20

export class CorePool {
  readonly shared: boolean
  readonly core: RustCore
  readonly tally = { tiles: 0, freed: 0, ms: 0, wire: 0 }
  private threads: { w: Worker; busy: number }[] = []
  private waiting = new Map<number, { ok(v: unknown): void; fail(e: Error): void }>()
  private seq = 0
  /** bytes of tiles given out and not back yet */
  private live = 0
  /**
   * For whoever does not say when he is done with a tile: its memory goes back when none of its arrays is held any more. That is
   * safe and may be long after, since the collector does not know how much hangs on so small an object.
   */
  private held = new FinalizationRegistry<{ left: number; free(): void }>((t) => { if (--t.left === 0) t.free() })

  private constructor(core: RustCore, shared: boolean) { this.core = core; this.shared = shared }

  /** `base` is where the wasm files are; they are not part of the ordinary build */
  static async start(base: string, threads = Math.min(4, Math.max(1, navigator.hardwareConcurrency - 1)), shared = globalThis.crossOriginIsolated === true): Promise<CorePool> {
    const r = await fetch(`${base}piedmont-${shared ? 'threads' : 'simd'}.wasm`)
    // (a server that answers everything with its index page answers this too)
    if (!r.ok || !r.headers.get('content-type')?.includes('wasm')) throw new Error('the core is not on this server (rust/README.md)')
    const module = await WebAssembly.compileStreaming(r)
    const memory = shared ? new WebAssembly.Memory({ initial: WebAssembly.Module.imports(module).some((i) => i.kind === 'memory') ? 64 : 1, maximum: 16384, shared: true }) : undefined
    const pool = new CorePool(await RustCore.start(module, memory), shared)
    await Promise.all(Array.from({ length: shared ? threads : 1 }, () => pool.hire(module, memory)))
    return pool
  }
  get size(): number { return this.threads.length }
  private hire(module: WebAssembly.Module, memory?: WebAssembly.Memory): Promise<void> {
    const w = new Worker(new URL('./io.worker.ts', import.meta.url), { type: 'module' }), t = { w, busy: 0 }
    return new Promise((ok, fail) => {
      w.onerror = (e) => { fail(new Error(e.message)); for (const j of this.waiting.values()) j.fail(new Error(e.message)); this.waiting.clear() }
      w.onmessage = (ev: MessageEvent<{ id: number; ok?: unknown; error?: string }>) => {
        const { id, error } = ev.data
        if (!id) { if (error) fail(new Error(error)); else { this.threads.push(t); ok() } return }
        t.busy--
        const j = this.waiting.get(id)
        this.waiting.delete(id)
        if (error) j?.fail(new Error(error)); else j?.ok(ev.data.ok)
      }
      w.postMessage({ start: module, memory, room: memory && this.core.room() } satisfies ToThread)
    })
  }
  private ask<T>(job: Job, t = this.threads.reduce((a, b) => (b.busy < a.busy ? b : a))): Promise<T> {
    const id = ++this.seq
    t.busy++
    return new Promise<T>((ok, fail) => { this.waiting.set(id, { ok: ok as (v: unknown) => void, fail }); t.w.postMessage({ id, ...job }) })
  }

  /**
   * Fetched, decoded and meshed off this thread. Null: too much is out already, and the caller has to do without. After `free`
   * nobody may look at the arrays again; without it they last as long as they are held.
   */
  async tile(url: string, job: TileJob): Promise<{ wire: number; ms: number; tile: TileArrays; free(): void } | null> {
    if (this.live > LIVE_MAX) return null
    const r = await this.ask<{ wire: number; ms: number; at?: number; tile?: TileArrays }>({ tile: url, job })
    this.tally.tiles++; this.tally.ms += r.ms; this.tally.wire += r.wire
    if (r.tile) return { wire: r.wire, ms: r.ms, tile: r.tile, free() {} }
    const { free: back, ...tile } = this.core.tileAt(r.at!), g = tile.grid, all = [tile.dem, tile.bare, tile.chm, g.pos, g.uv, g.idx, g.norm].filter((a) => a !== null), size = all.reduce((n, a) => n + a.byteLength, 0)
    let out = true
    const free = () => { if (!out) return; out = false; back(); this.live -= size; this.tally.freed++ }
    const t = { left: all.length, free }
    this.live += size
    for (const a of all) this.held.register(a, t)
    return { wire: r.wire, ms: r.ms, tile, free }
  }

  /** the clouds' noise: the block in slabs over the threads, the rest here on the first of them */
  async noise(shapeN: number, detailN: number, fieldN: number, metres: number, way = 2) {
    if (!this.shared) return this.ask<ReturnType<RustCore['noise']>>({ noise: [shapeN, detailN, fieldN, metres] })
    const { x, memory } = this.core, rest = this.ask<ReturnType<RustCore['noise']>>({ noise: [0, detailN, fieldN, metres] }), shape = await this.shape(shapeN, way), out = await rest
    const at = x.pm_shape_finish(shape)
    out.shape = new Uint8Array(memory.buffer, at, shapeN ** 3 * 2).slice()
    x.pm_shape_free(shape)
    return out
  }
  /** the address of a `ShapeJob` whose slabs are done */
  async shape(n: number, way = 2, threads = this.size): Promise<number> {
    const job = this.core.x.pm_shape_new(n), parts = threads * 4
    await Promise.all(Array.from({ length: parts }, (_, i) => this.ask({ slab: job, way, from: Math.floor((n * i) / parts), to: Math.floor((n * (i + 1)) / parts) }, this.threads[i % threads])))
    return job
  }
}

/** the page's own, or null and a word on the console: the TypeScript does the work then, as it does without `?rust` */
export async function pagePool(): Promise<CorePool | null> {
  try {
    const p = await CorePool.start(`${import.meta.env.BASE_URL}rust/`)
    console.info(`the Rust core: ${p.size} threads, ${p.shared ? 'shared memory' : 'results are copied (this page is not cross-origin isolated)'}`)
    Object.assign(globalThis, { rustCore: p })
    return p
  } catch (e) { console.warn('the Rust core did not start; the TypeScript does its work', e); return null }
}
