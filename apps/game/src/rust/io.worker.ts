// A thread of the Rust core: it fetches a map tile's pack straight into the core's memory and decodes it there, and
// makes slabs of the clouds' noise. On shared memory what goes back is an address. Without it, arrays, copied out once and given away.
import { RustCore, type ThreadRoom, type TileJob } from './wasm'

export type ToThread =
  | { start: WebAssembly.Module; memory?: WebAssembly.Memory; room?: ThreadRoom }
  | { id: number; tile: string; job: TileJob }
  | { id: number; slab: number; way: number; from: number; to: number }
  | { id: number; noise: [number, number, number, number] }
let core: Promise<RustCore>, shared = false

/** the body of an answer into the core's memory, as it comes when its length is known */
async function into(c: RustCore, r: Response): Promise<[number, number]> {
  const n = Number(r.headers.get('content-length')), packed = r.headers.get('content-encoding')
  if (!n || packed || !r.body) { const b = new Uint8Array(await r.arrayBuffer()); return [c.put(b), b.byteLength] }
  const p = c.alloc(n), from = r.body.getReader()
  let at = 0
  for (;;) {
    const { done, value } = await from.read()
    if (done) break
    if (at + value.byteLength > n) throw new Error('more bytes than were promised')
    new Uint8Array(c.memory.buffer, p + at, value.byteLength).set(value)
    at += value.byteLength
  }
  if (at !== n) throw new Error('fewer bytes than were promised')
  return [p, n]
}
async function work(m: ToThread): Promise<[unknown, Transferable[]]> {
  const c = await core
  if ('tile' in m) {
    const r = await fetch(m.tile, { cache: 'no-cache' })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const [p, wire] = await into(c, r), from = performance.now(), at = c.tileOf(p, wire, m.job), ms = performance.now() - from
    if (shared) return [{ wire, at, ms }, []]
    const t = c.tileAt(at), { pos, uv, idx, norm, cols, rows } = t.grid
    const out = { demSize: t.demSize, chmSize: t.chmSize, dem: t.dem.slice(), bare: t.bare?.slice() ?? null, chm: t.chm?.slice() ?? null, grid: { pos: pos.slice(), uv: uv.slice(), idx: idx.slice(), norm: norm.slice(), cols, rows } }
    t.free()
    const g = out.grid
    return [{ wire, tile: out, ms }, [out.dem, out.bare, out.chm, g.pos, g.uv, g.idx, g.norm].flatMap((a) => (a ? [a.buffer as ArrayBuffer] : []))]
  }
  if ('slab' in m) { c.x.pm_shape_slab(m.slab, m.way, m.from, m.to); return [0, []] }
  if ('noise' in m) { const n = c.noise(...m.noise); return [n, [n.shape.buffer, n.detail.buffer, n.field.buffer]] }
  return [0, []]
}
self.onmessage = (ev: MessageEvent<ToThread>) => {
  const m = ev.data
  if ('start' in m) {
    shared = !!m.memory
    core = RustCore.start(m.start, m.memory).then((c) => { if (m.room) c.settle(m.room); return c })
    core.then(() => self.postMessage({ id: 0 }), (e) => self.postMessage({ id: 0, error: String(e) }))
    return
  }
  work(m).then(([ok, give]) => self.postMessage({ id: m.id, ok }, { transfer: give }), (e) => self.postMessage({ id: m.id, error: String(e) }))
}
