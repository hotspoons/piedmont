// three's finished GLSL to WGSL: the WebAssembly build of tools/glsl2wgsl (naga, from wgpu).
export interface GpuUniform { name: string; type: string; len: number; at: number; stride: number }
export interface GpuSampler { name: string; type: string; /** 1 vertex, 2 fragment */ stages: number }
export interface GpuShader {
  vertex: string; fragment: string
  /** bytes of the uniform block; the first sixteen are ours (depth range, viewport) */
  size: number
  attributes: { name: string; type: string; loc: number }[]
  outputs: { loc: number; type: string }[]
  depth: boolean
  uniforms: GpuUniform[]
  samplers: GpuSampler[]
}
interface Wasm { memory: WebAssembly.Memory; gpu_alloc(n: number): number; gpu_free(p: number, n: number): void; gpu_translate(v: number, vn: number, f: number, fln: number, points: number): number }

export class Translator {
  stats = { programs: 0, ms: 0 }
  private readonly w: Wasm
  constructor(w: WebAssembly.Instance) { this.w = w.exports as unknown as Wasm }
  static async load(url = '/gpu/glsl2wgsl.wasm'): Promise<Translator> {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`gpu: ${url} ${r.status}`)
    return new Translator((await WebAssembly.instantiate(await r.arrayBuffer(), {})).instance)
  }
  /** throws with naga's own words when it cannot */
  run(vertex: string, fragment: string, points: boolean): GpuShader {
    const t0 = performance.now(), w = this.w, enc = new TextEncoder()
    const put = (s: string): [number, number] => { const b = enc.encode(s), p = w.gpu_alloc(b.length); new Uint8Array(w.memory.buffer).set(b, p); return [p, b.length] }
    const [v, vn] = put(vertex), [f, fn] = put(fragment)
    const o = w.gpu_translate(v, vn, f, fn, points ? 1 : 0)
    const n = new DataView(w.memory.buffer).getUint32(o, true)
    const s = new TextDecoder().decode(new Uint8Array(w.memory.buffer, o + 4, n))
    w.gpu_free(o, n + 4); w.gpu_free(v, vn); w.gpu_free(f, fn)
    this.stats.programs++
    this.stats.ms += performance.now() - t0
    if (s[0] === '!') throw new Error(s.slice(1))
    return JSON.parse(s) as GpuShader
  }
}
