// The Rust core (rust/crates/wasm) as a page, a worker or Node has it. A proof of concept, off unless the
// address says `rust` (docs/dev/specs/PLAN-RUST-ENGINE.md).
//
// Results are looked at where they lie, in the wasm's memory. Two things make such a view stale: freeing
// what it shows, and the memory growing, which gives the page a new buffer. So take one, use it, take it again; and call first
// and look at `memory.buffer` after: `new Uint8Array(memory.buffer, make())` has the old one when `make` grows it.

/** what three.js or a decoder gets of a map tile: views, good until `free` */
export interface CoreTile {
  demSize: [number, number]
  dem: Float32Array<ArrayBufferLike>
  bare: Float32Array<ArrayBufferLike> | null
  chm: Float32Array<ArrayBufferLike> | null
  chmSize: [number, number]
  grid: { pos: Float32Array<ArrayBufferLike>; uv: Float32Array<ArrayBufferLike>; idx: Uint32Array<ArrayBufferLike>; norm: Float32Array<ArrayBufferLike>; cols: number; rows: number }
  free(): void
}
export interface TileJob {
  anchor: readonly [number, number, number]
  level: readonly [number, number, number]
  dem: { zmin: number; zscale: number }
  bare?: { zmin: number; zscale: number } | null
  maxVerts: number
  /** false: the line-by-line port and not the lanes */
  lanes?: boolean
  /** with the wall round its rim that `RimWall` (lod/sheetcover.ts) would add */
  wall?: boolean
}
export interface ThreadRoom { stack: number; tls: number }
type Fn = (...a: number[]) => number

/** Other WebAssembly that comes between: before, instead of, or after a subsystem's own work (rust/crates/core/src/hooks.rs). */
export class CoreModules {
  readonly guests: { name: string; order: number; faults: number; fault: string; calls: number; ms: number; x: Record<string, Fn>; memory: WebAssembly.Memory }[] = []
  async add(name: string, order: number, module: WebAssembly.Module): Promise<void> {
    // it is given nothing: no clock, no network, no page
    const i = await WebAssembly.instantiate(module, {}), x = i.exports as unknown as Record<string, Fn>
    if (x.pm_abi() !== 1) throw new Error(`${name} speaks version ${x.pm_abi()} of the hooks and this is 1`)
    this.guests.push({ name, order, faults: 0, fault: '', calls: 0, ms: 0, x, memory: i.exports.memory as WebAssembly.Memory })
    this.guests.sort((a, b) => a.order - b.order)
  }
  /** a bit for each phase somebody wants */
  wants(sub: number): number {
    let bits = 0
    for (const g of this.guests) if (g.faults < 3) for (let p = 0; p < 3; p++) if (g.x.pm_wants(sub, p)) bits |= 1 << p
    return bits
  }
  /** core to page to module and back: two copies of the batch, whatever the number of things in it */
  hook(core: RustCore, sub: number, phase: number, batch: number, words: number, answer: number): number {
    let any = 0
    const n = this.guests.length
    for (let k = 0; k < n; k++) {
      const g = this.guests[phase === 0 ? k : n - 1 - k]
      if (g.faults >= 3 || !g.x.pm_wants(sub, phase)) continue
      const t = performance.now()
      try {
        const at = g.x.pm_buffer(words)
        new Float64Array(g.memory.buffer, at, words).set(new Float64Array(core.memory.buffer, batch, words))
        if (g.x.pm_hook(sub, phase)) {
          new Float64Array(core.memory.buffer, answer, words).set(new Float64Array(g.memory.buffer, at, words))
          if (!core.x.pm_take_back(sub, phase, answer)) throw new Error('answered something that is not a number')
          any = 1
        }
      } catch (e) { g.faults++; g.fault = String(e) }
      g.calls++
      g.ms += performance.now() - t
      if (any && phase === 1) break
    }
    return any
  }
}

export class RustCore {
  readonly x: Record<string, Fn>
  readonly memory: WebAssembly.Memory
  modules: CoreModules | null = null
  /** a script's say (rust/script/core.ts), and where the cars it is asked about lie */
  each: ((kind: number, n: number, dt: number) => boolean) | null = null
  private asked: [number, number] = [0, 0]
  private args = 0

  private constructor(i: WebAssembly.Instance, memory?: WebAssembly.Memory) {
    this.x = i.exports as unknown as Record<string, Fn>
    this.memory = memory ?? (i.exports.memory as WebAssembly.Memory)
  }
  /** `memory` is for the build with threads: the one memory everybody shares */
  static async start(module: WebAssembly.Module, memory?: WebAssembly.Memory): Promise<RustCore> {
    let core: RustCore | null = null
    const made = await WebAssembly.instantiate(module, {
      ...(memory ? { env: { memory } } : {}),
      host: {
        hook: (sub: number, phase: number, batch: number, words: number, answer: number) => core?.modules?.hook(core, sub, phase, batch, words, answer) ?? 0,
        each: (kind: number, which: number, part: number, n: number, dt: number) => {
          if (!core?.each) return 0
          core.asked = [which, part]
          return core.each(kind, n, dt) ? 1 : 0
        },
      },
    })
    core = new RustCore(made, memory)
    return core
  }
  /** On shared memory: room for one more thread, its stack and its thread-locals. The one who has a stack already asks for it. */
  room(stack = 1 << 20): ThreadRoom {
    const size = Number((this.x as unknown as { __tls_size: WebAssembly.Global }).__tls_size.value)
    return { stack: (this.alloc(stack) + stack) & ~15, tls: (this.alloc(size + 64) + 63) & ~63 }
  }
  /** and in that thread, before anything else is called */
  settle(r: ThreadRoom): void {
    ;(this.x as unknown as { __stack_pointer: WebAssembly.Global }).__stack_pointer.value = r.stack
    this.x.__wasm_init_tls(r.tls)
  }
  alloc(n: number): number { return this.x.pm_alloc(n) }

  /** bytes into the core's memory: the one copy on the way in */
  put(b: ArrayBufferView): number {
    const p = this.x.pm_alloc(b.byteLength)
    new Uint8Array(this.memory.buffer, p, b.byteLength).set(new Uint8Array(b.buffer, b.byteOffset, b.byteLength))
    return p
  }
  private numbers(a: number[]): number {
    this.args ||= this.x.pm_alloc(128)
    new Float64Array(this.memory.buffer, this.args, 16).set(a)
    return this.args
  }

  /** the address of a tile, for `tileAt` here or on another thread; the pack's `len` bytes are at `p` and are freed */
  tileOf(p: number, len: number, j: TileJob): number {
    const t = this.x.pm_tile(p, len, this.numbers([...j.anchor, ...j.level, j.dem.zmin, j.dem.zscale, j.bare?.zmin ?? 0, j.bare?.zscale ?? 0, 0.25, j.maxVerts, (j.lanes === false ? 0 : 1) + (j.wall ? 2 : 0)]))
    this.x.pm_free(p, len)
    if (!t) throw new Error('the core could not read this tile')
    return t
  }
  tile(pack: Uint8Array, j: TileJob): CoreTile { return this.tileAt(this.tileOf(this.put(pack), pack.byteLength, j)) }
  /** a tile made by any thread on this memory */
  tileAt(t: number): CoreTile {
    const b = this.memory.buffer, [w, h, bw, bh, cw, ch, cols, rows, verts, n, dem, bare, chm, pos, uv, idx, norm] = new Uint32Array(b, t, 17)
    const floats = (at: number, len: number) => new Float32Array(b, at, len)
    return {
      demSize: [w, h], dem: floats(dem, w * h), bare: bare ? floats(bare, bw * bh) : null, chm: chm ? floats(chm, cw * ch) : null, chmSize: [cw, ch],
      grid: { pos: floats(pos, verts * 3), uv: floats(uv, verts * 2), idx: new Uint32Array(b, idx, n), norm: floats(norm, verts * 3), cols, rows },
      free: () => { this.x.pm_tile_free(t) },
    }
  }

  /** the clouds' noise as `noise.worker.ts` posts it, without the block when `shapeN` is 0; `way` as in noise.rs: 0 the port, 2 lanes of doubles, 4 lanes of floats */
  noise(shapeN: number, detailN: number, fieldN: number, metres: number, way = 2) {
    const { x, memory } = this, dn = detailN ** 3 * 4, fn = fieldN ** 2 * 4
    let shape = new Uint8Array(0)
    if (shapeN) {
      const job = x.pm_shape_new(shapeN)
      x.pm_shape_slab(job, way, 0, shapeN)
      const at = x.pm_shape_finish(job)
      shape = new Uint8Array(memory.buffer, at, shapeN ** 3 * 2).slice()
      x.pm_shape_free(job)
    }
    const d = x.pm_detail(detailN), f = x.pm_field(fieldN, metres), b = memory.buffer
    const out = { shape, detail: new Uint8Array(b, d, dn).slice(), field: new Float32Array(b, f, fn).slice(), levels: new Float32Array(b, f + fn * 4, 65).slice() }
    x.pm_free(d, dn); x.pm_free(f, (fn + 65) * 4)
    return out
  }

  /** the traffic; what comes back is also the `Floor` of rust/script/core.ts */
  traffic(network: string, seed: number, cars: number) {
    const text = new TextEncoder().encode(network), p = this.put(text), t = this.x.pm_traffic_new(p, text.byteLength, seed, cars)
    this.x.pm_free(p, text.byteLength)
    if (!t) throw new Error('the core could not read this network')
    const at = this.x.pm_layout(), b = new Uint8Array(this.memory.buffer), layout = new TextDecoder().decode(b.slice(at, b.indexOf(0, at)))
    return {
      layout,
      count: () => cars,
      cars: (): [ArrayBufferLike, number] => [this.memory.buffer, this.x.pm_traffic_cars(t)],
      which: (): [ArrayBufferLike, number] => [this.memory.buffer, this.asked[0]],
      part: (): [ArrayBufferLike, number] => [this.memory.buffer, this.asked[1]],
      op: (code: number, ...a: number[]): number => {
        if (code === 3) return performance.now()
        if (code === 0) this.x.pm_traffic_op(t, 5, this.numbers([this.modules?.wants(1) ?? 0]))
        return this.x.pm_traffic_op(t, code, this.numbers(a))
      },
      /** sixteen floats a car, for an InstancedMesh */
      matrices: () => { const at = this.x.pm_traffic_matrices(t); return new Float32Array(this.memory.buffer, at, cars * 16) },
      free: () => { this.x.pm_traffic_free(t) },
    }
  }
}
