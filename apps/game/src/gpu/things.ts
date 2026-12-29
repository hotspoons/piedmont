// What a WebGL object is on the WebGPU side.
import type { Texel } from './formats'
import type { GpuShader } from './translate'

let ids = 1
export const nextId = () => ids++

export class GBuffer {
  readonly id = nextId()
  gpu: GPUBuffer | null = null
  size = 0
  index = false
  /** the submission that last read it: writing now would reach back into draws already recorded */
  used = -1
  /** what was last uploaded whole, for the layouts WebGPU cannot read in place */
  src: ArrayBufferView | null = null
  version = 0
  /** a readPixels on its way back */
  back: { staging: GPUBuffer; row: number; tight: number; h: number; ready: boolean } | null = null
}

export class GTexture {
  readonly id = nextId()
  gpu: GPUTexture | null = null
  target = 0
  texel!: Texel
  w = 0; h = 0; d = 1; levels = 1
  used = -1
  /** bumped when what it samples as changes, so bind groups holding the old view are dropped */
  version = 0
  p: Record<number, number> = {}
  samplerKey = ''
  private readonly views = new Map<string, GPUTextureView>()
  fresh(gpu: GPUTexture) { this.gpu?.destroy(); this.gpu = gpu; this.views.clear(); this.version++ }
  attachment(level: number, layer: number): GPUTextureView { return this.view(`a${level}/${layer}`, { dimension: '2d', baseMipLevel: level, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 }) }
  sampled(dimension: GPUTextureViewDimension): GPUTextureView {
    return this.view(dimension, { dimension, aspect: this.texel.format === 'depth24plus-stencil8' ? 'depth-only' : 'all' })
  }
  private view(k: string, d: GPUTextureViewDescriptor): GPUTextureView { let v = this.views.get(k); if (!v) this.views.set(k, (v = this.gpu!.createView(d))); return v }
  drop() { this.gpu?.destroy(); this.gpu = null; this.views.clear() }
}

export class GRenderbuffer { readonly id = nextId(); tex: GTexture | null = null; samples = 1 }

export interface Attachment { tex: GTexture; level: number; layer: number }
export class GFramebuffer {
  readonly id = nextId()
  color: (Attachment | null)[] = []
  depth: Attachment | null = null
  draw: boolean[] = [true]
  sig = ''
  get first(): Attachment | null { return this.color.find((c) => c) ?? this.depth }
}

export interface AttribPointer { buffer: GBuffer | null; size: number; type: number; norm: boolean; stride: number; offset: number; integer: boolean; divisor: number; on: boolean }
export interface VertexSetup { sig: string; id: number; layouts: GPUVertexBufferLayout[]; buffers: { b: GBuffer | null; at: number; ap?: AttribPointer }[] }
export class GVertexArray {
  readonly id = nextId()
  attribs: AttribPointer[] = []
  index: GBuffer | null = null
  setups = new Map<number, VertexSetup>()
}

export class GShader { src = ''; readonly vertex: boolean; constructor(vertex: boolean) { this.vertex = vertex } }
export interface GLocation { p: GProgram; kind: 'block' | 'sampler'; type: string; at: number; stride: number; len: number }
export class GProgram {
  readonly id = nextId()
  shaders: GShader[] = []
  sh: GpuShader | null = null
  error = ''
  points = false
  vs!: GPUShaderModule; fs!: GPUShaderModule
  block = new ArrayBuffer(16); f = new Float32Array(this.block); i = new Int32Array(this.block); u = new Uint8Array(this.block)
  dirty = true
  /** where its block was last written */
  serial = -1; page = 0; offset = 0
  units = new Int32Array(0)
  active: { name: string; type: number; size: number }[] = []
  locs = new Map<string, GLocation | null>()
  layouts = new Map<string, { group: GPUBindGroupLayout; pipeline: GPUPipelineLayout }>()
  pipes = new Map<string, GPURenderPipeline>()
  groups = new Map<string, GPUBindGroup>()
  /** the bindings as last made up, and for which state of the units */
  epoch = -1; kinds = ''; group: GPUBindGroup | null = null; reads: GTexture[] = []
}
export class GSync { done = false }
