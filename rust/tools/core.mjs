// The wasm core, for Node: what apps/game/src/rust/core.ts is for the page.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DIST } from './bundle.mjs'

export class Core {
  constructor(x, memory) { this.x = x; this.memory = memory }
  static async load(name) {
    const { instance } = await WebAssembly.instantiate(readFileSync(join(DIST, `piedmont-${name}.wasm`)), {})
    return new Core(instance.exports, instance.exports.memory)
  }
  put(bytes) { const p = this.x.pm_alloc(bytes.byteLength); new Uint8Array(this.memory.buffer, p, bytes.byteLength).set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)); return p }
  tile(pack, { anchor, level, dem, bare, maxVerts, lanes }) {
    const p = this.put(pack), a = this.put(Float64Array.of(...anchor, ...level, dem.zmin, dem.zscale, bare?.zmin ?? 0, bare?.zscale ?? 0, 0.25, maxVerts, lanes))
    const t = this.x.pm_tile(p, pack.byteLength, a)
    this.x.pm_free(p, pack.byteLength); this.x.pm_free(a, 104)
    if (!t) throw new Error('pack not read')
    const u = new Uint32Array(this.memory.buffer, t, 17), b = this.memory.buffer, [w, h, , , , , , , verts, n] = u
    return { w, h, verts, dem: new Float32Array(b, u[10], w * h), pos: new Float32Array(b, u[13], verts * 3), uv: new Float32Array(b, u[14], verts * 2), idx: new Uint32Array(b, u[15], n), norm: new Float32Array(b, u[16], verts * 3), free: () => this.x.pm_tile_free(t) }
  }
  traffic(text, seed, n) {
    const bytes = new TextEncoder().encode(text), p = this.put(bytes), t = this.x.pm_traffic_new(p, bytes.length, seed, n)
    this.x.pm_free(p, bytes.length)
    if (!t) throw new Error('network not read')
    return {
      step: (dt, times = 1) => this.x.pm_traffic_step(t, dt, times),
      state: () => new Float64Array(this.memory.buffer, this.x.pm_traffic_state(t), n * 4),
      matrices: () => new Float32Array(this.memory.buffer, this.x.pm_traffic_matrices(t), n * 16),
      free: () => this.x.pm_traffic_free(t),
    }
  }
}
