import type { PassLog } from './passlog'
// The few passes WebGL does for itself and WebGPU leaves to us: mip levels, depth resolves, scissored clears, the canvas.
const FULL = /* wgsl */ `
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(q.x * 2.0 - 1.0, q.y * 2.0 - 1.0, CLEARZ, 1.0), vec2f(q.x, 1.0 - q.y));
}`
export class Quads {
  private readonly pipes = new Map<string, GPURenderPipeline>()
  private readonly linear: GPUSampler
  private readonly nearest: GPUSampler
  private readonly clearBuf: GPUBuffer
  private readonly d: GPUDevice
  constructor(d: GPUDevice) {
    this.d = d
    this.linear = d.createSampler({ minFilter: 'linear', magFilter: 'linear' })
    this.nearest = d.createSampler({})
    this.clearBuf = d.createBuffer({ size: 256 * 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  }
  private pipe(key: string, frag: string, targets: GPUColorTargetState[], depth?: GPUDepthStencilState, count = 1, z = '0.0'): GPURenderPipeline {
    let p = this.pipes.get(key)
    if (!p) {
      const module = this.d.createShaderModule({ code: FULL.replace('CLEARZ', z) + frag })
      this.pipes.set(key, (p = this.d.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets }, depthStencil: depth, multisample: { count } })))
    }
    return p
  }
  /** `from` over all of `to`; `flip` turns GL's rows (bottom first) into the canvas's */
  blit(enc: GPUCommandEncoder, from: GPUTextureView, to: GPUTextureView, format: GPUTextureFormat, filter: boolean, flip = false): void {
    const uv = flip ? 'vec2f(v.uv.x, 1.0 - v.uv.y)' : 'v.uv'
    const p = this.pipe(`b${format}${flip}`, `@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
@fragment fn fs(v: V) -> @location(0) vec4f { return textureSampleLevel(t, s, ${uv}, 0.0); }`, [{ format }])
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: to, loadOp: 'clear', storeOp: 'store' }] })
    pass.setPipeline(p)
    pass.setBindGroup(0, this.d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: from }, { binding: 1, resource: filter ? this.linear : this.nearest }] }))
    pass.draw(3)
    pass.end()
  }
  /** the first sample of a multisampled depth, as WebGL's blit does */
  resolveDepth(enc: GPUCommandEncoder, from: GPUTextureView, to: GPUTextureView, format: GPUTextureFormat): void {
    const p = this.pipe(`d${format}`, `@group(0) @binding(0) var t: texture_depth_multisampled_2d;
@fragment fn fs(v: V) -> @builtin(frag_depth) f32 { return textureLoad(t, vec2i(v.p.xy), 0); }`, [], { format, depthWriteEnabled: true, depthCompare: 'always' })
    const stencil = format.includes('stencil') ? { stencilLoadOp: 'clear' as const, stencilStoreOp: 'store' as const } : {}
    const pass = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: to, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1, ...stencil } })
    pass.setPipeline(p)
    pass.setBindGroup(0, this.d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: from }] }))
    pass.draw(3)
    pass.end()
  }
  private at = 0
  private readonly cache = new Map<string, GPUBindGroup>()
  /** clear what the scissor lets through, inside a pass */
  clear(pass: PassLog, formats: (GPUTextureFormat | null)[], depthFormat: GPUTextureFormat | null, count: number, colour: number[] | null, mask: number, depth: number | null): void {
    const n = formats.length
    const outs = formats.map((_, i) => `@location(${i}) c${i}: vec4f`).join(', ')
    const z = depth === null ? 0 : depth
    const frag = n ? `struct O { ${outs} } @group(0) @binding(0) var<uniform> c: vec4f; @fragment fn fs() -> O { return O(${formats.map(() => 'c').join(', ')}); }` : '@fragment fn fs() {}'
    const p = this.pipe(`c${formats}|${depthFormat}|${count}|${colour ? mask : 0}|${depth}`, frag, formats.map((f) => (f ? { format: f, writeMask: colour ? mask : 0 } : null)) as GPUColorTargetState[],
      depthFormat ? { format: depthFormat, depthWriteEnabled: depth !== null, depthCompare: 'always' } : undefined, count, z.toFixed(6))
    pass.setPipeline(p)
    if (n) {
      const key = (colour ?? [0, 0, 0, 0]).join() + `|${formats}|${depthFormat}|${count}|${colour ? mask : 0}|${depth}`
      let g = this.cache.get(key)
      if (!g) {
        const o = (this.at++ % 64) * 256
        if (this.at > 64) this.cache.clear()
        this.d.queue.writeBuffer(this.clearBuf, o, new Float32Array(colour ?? [0, 0, 0, 0]))
        this.cache.set(key, (g = this.d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.clearBuf, offset: o, size: 16 } }] })))
      }
      pass.setBindGroup(0, g)
    }
    pass.draw(3)
  }
}
