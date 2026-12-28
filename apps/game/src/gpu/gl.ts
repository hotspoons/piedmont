// WebGL's interface, WebGPU underneath.
//
// Everything this game draws goes through three's WebGLRenderer and forty-odd files of GLSL hooked into
// it. Rather than write all of that again for another renderer, and then keep two of everything, the
// renderer stays and what it stands on is changed: this class answers the seventy-odd WebGL 2 calls
// three makes, with one WebGPU device. The shaders come through as they are (translate.ts). So the
// WebGL path remains, unchanged, for machines without WebGPU; and what WebGPU can do that WebGL cannot
// (compute, storage buffers, indirect draws) can be added beside it on the same device, reading the
// same textures and buffers (`gl.device`, `GTexture.gpu`, `GBuffer.gpu`).
//
// Three things are worth knowing before changing it:
//
//   ROWS. GL's textures start at the bottom row and WebGPU's at the top. Every texture here is kept in
//   GL's order, drawn that way (the vertex shader's last line turns y over) and read that way, so no
//   shader has to know. Only the canvas is turned, when it is shown.
//
//   ORDER. A GL call takes effect where it stands. WebGPU's writes to buffers and textures happen before
//   everything in the command buffer being recorded. So whatever has been read by a recorded draw
//   (`used === serial`) is sent off first (`flush`) before it is written again.
//
//   PASSES. WebGPU wants the clear and the draws of a target said together. A clear is therefore held
//   (`pend`) until the first draw or the next target, and the pass itself is only noted down (`PassLog`)
//   and played once GL has said where it is resolved to and what of it is not wanted again.
import { BLEND, COMPARE, EQUATION, EXT, TOPOLOGY, texel, vertexFormat, type Texel } from './formats'
import { PassLog } from './passlog'
import { PassTimer, type PassTime } from './passtimer'
import { Quads } from './quads'
import { GBuffer, GFramebuffer, GProgram, GRenderbuffer, GShader, GSync, GTexture, GVertexArray, type Attachment, type AttribPointer, type GLocation, type VertexSetup } from './things'
import type { Translator } from './translate'

type Data = ArrayBufferView | null
type Picture = ImageBitmap | HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | OffscreenCanvas | ImageData | VideoFrame

const PAGE = 4 << 20, BLOCK = 16384
const TYPES: Record<string, number> = { float: 0x1406, vec2: 0x8b50, vec3: 0x8b51, vec4: 0x8b52, int: 0x1404, ivec2: 0x8b53, ivec3: 0x8b54, ivec4: 0x8b55, uint: 0x1405, uvec2: 0x8dc6, uvec3: 0x8dc7, uvec4: 0x8dc8, bool: 0x8b56, mat2: 0x8b5a, mat3: 0x8b5b, mat4: 0x8b5c,
  sampler2D: 0x8b5e, sampler3D: 0x8b5f, samplerCube: 0x8b60, sampler2DShadow: 0x8b62, samplerCubeShadow: 0x8dc5, sampler2DArray: 0x8dc1, sampler2DArrayShadow: 0x8dc4, isampler2D: 0x8dca, usampler2D: 0x8dd2, isampler3D: 0x8dcb, usampler3D: 0x8dd3, usamplerCube: 0x8dd4, usampler2DArray: 0x8dd7, isampler2DArray: 0x8dcf }
const dimensionOf = (t: string): GPUTextureViewDimension => (t.includes('3D') ? '3d' : t.includes('Cube') ? 'cube' : t.includes('Array') ? '2d-array' : '2d')
const WRAP: Record<number, GPUAddressMode> = { 0x2901: 'repeat', 0x812f: 'clamp-to-edge', 0x8370: 'mirror-repeat' }

export class GpuGL {
  /** calls and work since the last frame shown */
  readonly work = { draws: 0, passes: 0, flushes: 0, pipelines: 0, groups: 0 }
  readonly errors: string[] = []
  readonly isGpu = true
  /** draw everything and show nothing: a headless browser has no surface to put it on, and `snapshot` needs none */
  blind = false
  /** the device is gone, and every texture with it: there is nothing to do but start again */
  onLost: ((why: string) => void) | null = null
  /** once, when the first picture has been drawn */
  onShown: (() => void) | null = null
  drawingBufferColorSpace = 'srgb'
  unpackColorSpace = 'srgb'
  private readonly quads: Quads
  private readonly ctx: GPUCanvasContext
  private readonly shown: GPUTextureFormat
  // ---- what is being recorded
  private enc: GPUCommandEncoder | null = null
  private pass: PassLog | null = null
  /** ended, and not yet played: a blit or an invalidate may still say how */
  private sealed: PassLog | null = null
  private timer: PassTimer | null = null
  serial = 0
  private queued = false
  private canvasDirty = false
  // ---- uniform blocks
  private readonly blocks: GPUBindGroupLayout
  private pages: { buf: GPUBuffer; group: GPUBindGroup; cpu: Uint8Array; f: Float32Array }[] = []
  private page = 0
  private cursor = 0
  // ---- GL's state
  private readonly caps = new Set<number>([0xbd0]) // DITHER
  private arrayBuf: GBuffer | null = null
  private packBuf: GBuffer | null = null
  private unpackBuf: GBuffer | null = null
  private readonly noVao = new GVertexArray()
  private vao = this.noVao
  private program: GProgram | null = null
  private readonly canvasFb = new GFramebuffer()
  private readFb: GFramebuffer | null = null
  private drawFb: GFramebuffer | null = null
  private rb: GRenderbuffer | null = null
  private unit = 0
  private readonly units: Map<number, GTexture>[] = Array.from({ length: 32 }, () => new Map())
  private epoch = 0
  private readonly unpack: Record<number, number | boolean> = { 0xcf5: 4, 0xd05: 4, 0x9240: false, 0x9241: false, 0x9243: 0x9244 }
  private vp = [0, 0, 1, 1]
  private sc = [0, 0, 1, 1]
  private clearC = [0, 0, 0, 0]
  private clearZ = 1
  private zeroToOne = false
  private s = { depthFunc: 0x201, depthMask: true, cull: 0x405, front: 0x901, eq: 0x8006, eqA: 0x8006, src: 1, dst: 0, srcA: 1, dstA: 0, mask: 15, factor: 0, units: 0 }
  private sDirty = true
  private sKey = ''
  private areaDirty = true
  private pend: { colour: number[] | null; depth: number | null; stencil: boolean } | null = null
  // ---- what the pass already has set
  private setPipe: GPURenderPipeline | null = null
  private setGroup: GPUBindGroup | null = null
  private setOffset = -1
  private setPage = -1
  private setVerts = -1
  private setIndex: GBuffer | null = null
  private setIndexType = 0
  private readonly samplers = new Map<string, GPUSampler>()
  private readonly blanks = new Map<string, GTexture>()
  private readonly constant: GPUBuffer
  private readonly converted = new Map<string, { gpu: GPUBuffer; version: number }>()

  readonly canvas: HTMLCanvasElement
  readonly device: GPUDevice
  private readonly translator: Translator
  private readonly attrs: WebGLContextAttributes
  readonly adapterName: string

  constructor(canvas: HTMLCanvasElement, device: GPUDevice, translator: Translator, attrs: WebGLContextAttributes, adapterName: string) {
    this.canvas = canvas; this.device = device; this.translator = translator; this.attrs = attrs; this.adapterName = adapterName
    this.ctx = canvas.getContext('webgpu') as unknown as GPUCanvasContext
    this.shown = navigator.gpu.getPreferredCanvasFormat()
    this.ctx.configure({ device, format: this.shown, alphaMode: attrs.alpha ? 'premultiplied' : 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC })
    this.quads = new Quads(device)
    this.blocks = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 3, buffer: { type: 'uniform', hasDynamicOffset: true } }] })
    this.constant = device.createBuffer({ size: 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST })
    device.queue.writeBuffer(this.constant, 0, new Float32Array([0, 0, 0, 1]))
    void device.lost.then((i) => { this.lost = true; this.complain(`device lost (${i.reason}): ${i.message}`); if (i.reason !== 'destroyed') this.onLost?.(`the graphics device was lost: ${i.message}`) })
    device.addEventListener('uncapturederror', (e) => this.complain((e as GPUUncapturedErrorEvent).error.message))
  }
  private complain(m: string) {
    if (this.errors.length < 40 && !this.errors.includes(m)) { this.errors.push(m); console.error('gpu:', m) }
  }
  get drawingBufferWidth() { return this.canvas.width }
  get drawingBufferHeight() { return this.canvas.height }

  // =================================================================== recording
  /** where the next thing goes, after whatever pass was waiting */
  private encoder(): GPUCommandEncoder {
    const enc = this.bare(), p = this.sealed
    if (p) {
      this.sealed = null
      if (this.timer) p.to.timestampWrites = this.timer.writes(`${p.name || 'clear'} ${p.fb.first?.tex.w}x${p.fb.first?.tex.h}`)
      p.play(enc)
    }
    return enc
  }
  private bare(): GPUCommandEncoder {
    if (!this.enc) {
      this.enc = this.device.createCommandEncoder()
      if (!this.queued) { this.queued = true; queueMicrotask(() => { this.queued = false; this.present() }) }
    }
    return this.enc
  }
  /** send what is recorded; the next thing written cannot reach back past it */
  flush(): void {
    this.endPass()
    if (this.sealed) this.encoder()
    if (!this.enc) return
    for (let i = 0; i <= this.page && i < this.pages.length; i++) {
      const n = i < this.page ? PAGE : this.cursor
      if (n) this.device.queue.writeBuffer(this.pages[i].buf, 0, this.pages[i].cpu as Uint8Array<ArrayBuffer>, 0, n)
    }
    this.device.queue.submit([this.enc.finish()])
    this.enc = null
    this.serial++
    this.page = this.cursor = 0
    this.work.flushes++
  }
  /** put the canvas's picture on the canvas. Runs by itself once the frame's own code is done */
  present(): void {
    this.endPass()
    const c = this.canvasFb.color[0]
    if (!this.blind && this.canvasDirty && c?.tex.gpu && this.canvas.width && this.canvas.height) {
      this.canvasDirty = false
      let from = c
      if (this.canvasSamples > 1) { from = { tex: this.canvasResolve!, level: 0, layer: 0 }; this.resolveColour(this.canvasFb, 0, from) }
      this.quads.blit(this.encoder(), from.tex.sampled('2d'), this.ctx.getCurrentTexture().createView(), this.shown, false, true)
      this.flush()
      if (this.onShown) { const f = this.onShown; this.onShown = null; void this.device.queue.onSubmittedWorkDone().then(f) }
      return
    }
    this.flush()
  }
  /** the last frame, as a picture: a WebGPU canvas is blank to whoever copies it after it has been shown */
  async snapshot(): Promise<ImageData> {
    this.present()
    const c = this.sizeCanvas().color[0]!, many = this.canvasSamples > 1, t = many ? this.canvasResolve! : c.tex
    if (many) this.resolveColour(this.canvasFb, 0, { tex: t, level: 0, layer: 0 })
    const { w, h } = t, row = Math.ceil((w * 4) / 256) * 256
    const staging = this.device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    this.encoder().copyTextureToBuffer({ texture: t.gpu! }, { buffer: staging, bytesPerRow: row }, [w, h, 1])
    this.flush()
    await staging.mapAsync(GPUMapMode.READ)
    const m = new Uint8Array(staging.getMappedRange()), out = new ImageData(w, h)
    for (let y = 0; y < h; y++) out.data.set(m.subarray((h - 1 - y) * row, (h - 1 - y) * row + w * 4), y * w * 4)
    for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255
    staging.destroy()
    return out
  }
  private get canvasSamples() { return this.attrs.antialias ? 4 : 1 }
  private canvasResolve: GTexture | null = null
  private sizeCanvas(): GFramebuffer {
    const f = this.canvasFb, w = Math.max(1, this.canvas.width), h = Math.max(1, this.canvas.height)
    if (f.color[0]?.tex.w !== w || f.color[0]?.tex.h !== h) {
      this.flush()
      const n = this.canvasSamples
      const make = (t: Texel, samples: number) => { const x = new GTexture(); x.target = 0xde1; this.allocate(x, t, w, h, 1, 1, samples); return x }
      f.color[0]?.tex.drop(); f.depth?.tex.drop(); this.canvasResolve?.drop()
      f.color = [{ tex: make(texel(0x8058), n), level: 0, layer: 0 }]
      f.depth = { tex: make(texel(0x81a6), n), level: 0, layer: 0 }
      this.canvasResolve = n > 1 ? make(texel(0x8058), 1) : null
      f.sig = ''
    }
    return f
  }
  private signature(f: GFramebuffer): string {
    if (f.sig) return f.sig
    const n = (f.first?.tex.gpu?.sampleCount) ?? 1
    return (f.sig = `${f.color.map((c, i) => (c && f.draw[i] !== false ? c.tex.texel.format : '-')).join()}|${f.depth?.tex.texel.format ?? '-'}|${n}`)
  }
  private target(): GFramebuffer { return this.drawFb ?? this.sizeCanvas() }
  private endPass(): void {
    if (this.pend) this.beginPass()
    if (this.pass) this.seal()
  }
  private seal() { if (this.sealed) this.encoder(); this.sealed = this.pass; this.pass = null }
  private beginPass(): PassLog {
    const f = this.target(), p = this.pend
    this.pend = null
    if (this.pass) this.seal()
    this.encoder()
    if (f === this.canvasFb) this.canvasDirty = true
    const [r, g, b, a] = p?.colour ?? [0, 0, 0, 0]
    const colorAttachments: (GPURenderPassColorAttachment | null)[] = f.color.map((c, i) => {
      if (!c || f.draw[i] === false) return null
      c.tex.used = this.serial
      return { view: c.tex.attachment(c.level, c.layer), loadOp: p?.colour ? 'clear' : 'load', storeOp: 'store', clearValue: { r, g, b, a } }
    })
    let depthStencilAttachment: GPURenderPassDepthStencilAttachment | undefined
    if (f.depth) {
      const d = f.depth
      d.tex.used = this.serial
      depthStencilAttachment = { view: d.tex.attachment(d.level, d.layer), depthLoadOp: p?.depth != null ? 'clear' : 'load', depthStoreOp: 'store', depthClearValue: p?.depth ?? 1 }
      if (d.tex.texel.format.includes('stencil')) { depthStencilAttachment.stencilLoadOp = p?.stencil ? 'clear' : 'load'; depthStencilAttachment.stencilStoreOp = 'store'; depthStencilAttachment.stencilClearValue = 0 }
    }
    this.pass = new PassLog(f, { colorAttachments, depthStencilAttachment })
    this.work.passes++
    this.setPipe = this.setGroup = this.setIndex = null
    this.setOffset = this.setPage = this.setVerts = -1
    this.areaDirty = true
    return this.pass
  }
  clear(bits: number): void {
    const f = this.target(), at = f.first
    if (!at) return
    const w = Math.max(1, at.tex.w >> at.level), h = Math.max(1, at.tex.h >> at.level)
    const colour = bits & 0x4000 && this.s.mask ? this.clearC.slice() : null
    const depth = bits & 0x100 && this.s.depthMask && f.depth ? this.clearZ : null
    if (!colour && depth === null) return
    const [x, y, sw, sh] = this.sc
    const part = this.caps.has(0xc11) && (x > 0 || y > 0 || x + sw < w || y + sh < h)
    if (part || (colour && this.s.mask !== 15)) {
      const pass = this.pass ?? this.beginPass()
      this.area(pass, w, h)
      pass.setViewport(0, 0, w, h)
      const on = f.color.map((c, i) => (c && f.draw[i] !== false ? c.tex.texel.format : null))
      this.quads.clear(pass, on, f.depth?.tex.texel.format ?? null, at.tex.gpu!.sampleCount, colour, this.s.mask, depth)
      this.setPipe = null
      this.setPage = -1
      this.areaDirty = true
      return
    }
    if (this.pass) this.seal()
    const p = (this.pend ??= { colour: null, depth: null, stencil: false })
    if (colour) p.colour = colour
    if (depth !== null) p.depth = depth
    if (bits & 0x400) p.stencil = true
  }
  /** false: nothing can get through the scissor */
  private area(pass: PassLog, w: number, h: number): boolean {
    const [x, y, vw, vh] = this.vp
    pass.setViewport(x, y, Math.max(0, vw), Math.max(0, vh))
    if (!this.caps.has(0xc11)) { pass.setScissorRect(0, 0, w, h); return true }
    const x0 = Math.min(w, Math.max(0, this.sc[0])), y0 = Math.min(h, Math.max(0, this.sc[1]))
    const x1 = Math.min(w, Math.max(0, this.sc[0] + this.sc[2])), y1 = Math.min(h, Math.max(0, this.sc[1] + this.sc[3]))
    pass.setScissorRect(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0))
    return x1 > x0 && y1 > y0
  }

  // =================================================================== textures
  private allocate(t: GTexture, x: Texel, w: number, h: number, d: number, levels: number, samples = 1): void {
    if (t.used === this.serial) this.flush()
    const renders = !x.block && x.format !== 'rgb9e5ufloat'
    const cube = t.target === 0x8513
    levels = Math.min(levels, 1 + Math.floor(Math.log2(Math.max(w, h))))
    const usage = GPUTextureUsage.TEXTURE_BINDING | (samples > 1 ? 0 : GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC) | (renders ? GPUTextureUsage.RENDER_ATTACHMENT : 0)
    t.texel = x; t.w = w; t.h = h; t.d = d; t.levels = levels
    t.fresh(this.device.createTexture({ size: [w, h, cube ? 6 : d], format: x.format, usage, mipLevelCount: levels, sampleCount: samples, dimension: t.target === 0x806f ? '3d' : '2d' }))
    this.epoch++
  }
  private bound(target: number): GTexture | null { return this.units[this.unit].get(target >= 0x8515 && target <= 0x851a ? 0x8513 : target) ?? null }
  createTexture() { return new GTexture() }
  isTexture(t: unknown) { return t instanceof GTexture }
  deleteTexture(t: GTexture | null) {
    if (!t) return
    if (t.used === this.serial) this.flush()
    for (const u of this.units) for (const [k, v] of u) if (v === t) u.delete(k)
    t.drop(); this.epoch++
  }
  activeTexture(u: number) { this.unit = u - 0x84c0 }
  bindTexture(target: number, t: GTexture | null) {
    const u = this.units[this.unit]
    if (t) { if (u.get(target) === t) return; if (!t.target) t.target = target; u.set(target, t) } else if (!u.delete(target)) return
    this.epoch++
  }
  texParameteri(target: number, k: number, v: number) { const t = this.bound(target); if (t && t.p[k] !== v) { t.p[k] = v; t.samplerKey = ''; this.epoch++ } }
  texParameterf(target: number, k: number, v: number) { this.texParameteri(target, k, v) }
  texStorage2D(target: number, levels: number, internal: number, w: number, h: number) { const t = this.bound(target); if (t) this.allocate(t, texel(internal), w, h, 1, levels) }
  texStorage3D(target: number, levels: number, internal: number, w: number, h: number, d: number) { const t = this.bound(target); if (t) this.allocate(t, texel(internal), w, h, d, levels) }

  /** texels from memory into one level, as the unpack state says they lie */
  private write(t: GTexture, level: number, x: number, y: number, z: number, w: number, h: number, d: number, data: ArrayBufferView, from = 0): void {
    if (!t.gpu || !w || !h) return
    if (t.used === this.serial) this.flush()
    const X = t.texel, el = (data as Uint8Array).BYTES_PER_ELEMENT ?? 1
    const src = X.from ? (X.bytes / 4) * X.from : X.bytes
    const row0 = Number(this.unpack[0xcf2] || w), align = Number(this.unpack[0xcf5])
    const stride = Math.ceil((row0 * src) / align) * align, rows = Number(this.unpack[0x806e] || h)
    let offset = from * el + Number(this.unpack[0xcf4] ?? 0) * src + (Number(this.unpack[0xcf3] ?? 0) + Number(this.unpack[0x806d] ?? 0) * rows) * stride
    let bytes = new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), bytesPerRow = stride, rowsPerImage = rows
    const flip = !!this.unpack[0x9240]
    if (X.from || flip) {
      const out = new Uint8Array(w * h * d * X.bytes), n = X.bytes / 4
      const one = n === 1 ? [255] : n === 2 ? [0, 0x3c] : [0, 0, 0x80, 0x3f]
      for (let k = 0; k < d; k++) for (let j = 0; j < h; j++) {
        const s = offset + (k * rows + (flip ? h - 1 - j : j)) * stride, o = (k * h + j) * w * X.bytes
        if (!X.from) { out.set(bytes.subarray(s, s + w * X.bytes), o); continue }
        for (let i = 0; i < w; i++) { for (let b = 0; b < src; b++) out[o + i * X.bytes + b] = bytes[s + i * src + b]; for (let b = 0; b < n; b++) out[o + i * X.bytes + src + b] = one[b] }
      }
      bytes = out; offset = 0; bytesPerRow = w * X.bytes; rowsPerImage = h
    }
    if (X.kind === 'depth' && X.format !== 'depth16unorm') return
    this.device.queue.writeTexture({ texture: t.gpu, mipLevel: level, origin: [x, y, z] }, bytes, { offset, bytesPerRow, rowsPerImage }, [w, h, d])
  }
  private paint(t: GTexture, level: number, x: number, y: number, z: number, src: Picture): void {
    if (!t.gpu) return
    if (t.used === this.serial) this.flush()
    if (typeof ImageData !== 'undefined' && src instanceof ImageData) return this.write(t, level, x, y, z, src.width, src.height, 1, src.data)
    const w = (src as HTMLImageElement).naturalWidth || (src as HTMLVideoElement).videoWidth || (src as ImageBitmap).width, h = (src as HTMLImageElement).naturalHeight || (src as HTMLVideoElement).videoHeight || (src as ImageBitmap).height
    this.device.queue.copyExternalImageToTexture({ source: src as ImageBitmap, flipY: !!this.unpack[0x9240] }, { texture: t.gpu, mipLevel: level, origin: [x, y, z], premultipliedAlpha: !!this.unpack[0x9241] }, [Math.min(w, Math.max(1, t.w >> level)), Math.min(h, Math.max(1, t.h >> level))])
  }
  private layer(target: number) { return target >= 0x8515 && target <= 0x851a ? target - 0x8515 : 0 }
  /** texImage2D may be told of a level at a time, or of six faces: the texture is made at the first that does not fit */
  private room(target: number, level: number, internal: number, type: number, w: number, h: number, d = 1): GTexture | null {
    const t = this.bound(target)
    if (!t || !w || !h) return null
    const x = texel(internal, type)
    const same = t.gpu && t.texel.format === x.format && Math.max(1, t.w >> level) === w && Math.max(1, t.h >> level) === h && t.d === d
    if (level === 0) { if (!same) this.allocate(t, x, w, h, d, 1) } else if (t.gpu && level >= t.levels) this.deepen(t)
    return t
  }
  private full(t: GTexture) { return 1 + Math.floor(Math.log2(Math.max(t.w, t.h))) }
  private deepen(t: GTexture): void {
    const old = t.gpu!, x = t.texel, had = t.levels, layers = t.target === 0x8513 ? 6 : t.d
    if (t.used === this.serial) this.flush()
    const keep = { ...t, gpu: null }
    t.gpu = null
    this.allocate(t, x, keep.w, keep.h, keep.d, this.full(t))
    this.endPass()
    const enc = this.encoder()
    for (let l = 0; l < had; l++) enc.copyTextureToTexture({ texture: old, mipLevel: l }, { texture: t.gpu!, mipLevel: l }, [Math.max(1, keep.w >> l), Math.max(1, keep.h >> l), layers])
    this.flush()
    old.destroy()
  }
  texImage2D(target: number, level: number, internal: number, ...a: unknown[]) {
    if (a.length <= 3) {
      const src = a[2] as Picture & { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number }
      const t = this.room(target, level, internal, a[1] as number, src.naturalWidth || src.videoWidth || (src as ImageBitmap).width, src.naturalHeight || src.videoHeight || (src as ImageBitmap).height)
      if (t) this.paint(t, level, 0, 0, this.layer(target), src)
      return
    }
    const [w, h, , , type, data, from] = a as [number, number, number, number, number, Data, number?]
    const t = this.room(target, level, internal, type, w, h)
    if (t && data && ArrayBuffer.isView(data)) this.write(t, level, 0, 0, this.layer(target), w, h, 1, data, from)
  }
  texSubImage2D(target: number, level: number, x: number, y: number, ...a: unknown[]) {
    const t = this.bound(target)
    if (!t) return
    if (a.length <= 3) return this.paint(t, level, x, y, this.layer(target), a[2] as Picture)
    const [w, h, , , data, from] = a as [number, number, number, number, unknown, number?]
    if (ArrayBuffer.isView(data)) this.write(t, level, x, y, this.layer(target), w, h, 1, data, from)
    else if (data && typeof data === 'object') this.paint(t, level, x, y, this.layer(target), data as Picture)
  }
  texImage3D(target: number, level: number, internal: number, w: number, h: number, d: number, _b: number, _f: number, type: number, data: Data, from?: number) {
    const t = this.room(target, level, internal, type, w, h, d)
    if (t && data) this.write(t, level, 0, 0, 0, w, h, d, data, from)
  }
  texSubImage3D(target: number, level: number, x: number, y: number, z: number, w: number, h: number, d: number, _f: number, _t: number, data: unknown, from?: number) {
    const t = this.bound(target)
    if (!t || !data) return
    if (ArrayBuffer.isView(data)) this.write(t, level, x, y, z, w, h, d, data, from)
    else this.paint(t, level, x, y, z, data as Picture)
  }
  private pack(t: GTexture, level: number, x: number, y: number, z: number, w: number, h: number, d: number, data: ArrayBufferView) {
    if (!t.gpu) return
    if (t.used === this.serial) this.flush()
    const [bw, bh] = t.texel.block!, cw = Math.ceil(w / bw), ch = Math.ceil(h / bh)
    this.device.queue.writeTexture({ texture: t.gpu, mipLevel: level, origin: [x, y, z] }, data as Uint8Array<ArrayBuffer>, { bytesPerRow: cw * t.texel.bytes, rowsPerImage: ch }, [cw * bw, ch * bh, d])
  }
  compressedTexImage2D(target: number, level: number, internal: number, w: number, h: number, _b: number, data: ArrayBufferView) { const t = this.room(target, level, internal, 0, w, h); if (t) this.pack(t, level, 0, 0, this.layer(target), w, h, 1, data) }
  compressedTexSubImage2D(target: number, level: number, x: number, y: number, w: number, h: number, _f: number, data: ArrayBufferView) { const t = this.bound(target); if (t) this.pack(t, level, x, y, this.layer(target), w, h, 1, data) }
  compressedTexImage3D(target: number, level: number, internal: number, w: number, h: number, d: number, _b: number, data: ArrayBufferView) { const t = this.room(target, level, internal, 0, w, h, d); if (t) this.pack(t, level, 0, 0, 0, w, h, d, data) }
  compressedTexSubImage3D(target: number, level: number, x: number, y: number, z: number, w: number, h: number, d: number, _f: number, data: ArrayBufferView) { const t = this.bound(target); if (t) this.pack(t, level, x, y, z, w, h, d, data) }
  generateMipmap(target: number) {
    const t = this.bound(target)
    if (!t?.gpu || t.texel.block || t.texel.kind !== 'float' || t.target === 0x806f) return
    if (t.levels === 1 && Math.max(t.w, t.h) > 1) this.deepen(t)
    this.endPass()
    const enc = this.encoder(), layers = t.target === 0x8513 ? 6 : t.d
    for (let z = 0; z < layers; z++) for (let l = 1; l < t.levels; l++) this.quads.blit(enc, t.attachment(l - 1, z), t.attachment(l, z), t.texel.format, true)
    t.used = this.serial
  }
  pixelStorei(k: number, v: number | boolean) { this.unpack[k] = v }

  // =================================================================== buffers
  createBuffer() { return new GBuffer() }
  isBuffer(b: unknown) { return b instanceof GBuffer }
  deleteBuffer(b: GBuffer | null) { if (!b) return; if (b.used === this.serial) this.flush(); b.gpu?.destroy(); b.gpu = null }
  private at(target: number): GBuffer | null { return target === 0x8893 ? this.vao.index : target === 0x88eb ? this.packBuf : target === 0x88ec ? this.unpackBuf : this.arrayBuf }
  bindBuffer(target: number, b: GBuffer | null) {
    if (target === 0x8893) { this.vao.index = b; if (b) b.index = true } else if (target === 0x88eb) this.packBuf = b; else if (target === 0x88ec) this.unpackBuf = b; else this.arrayBuf = b
  }
  bufferData(target: number, data: number | ArrayBufferView | ArrayBuffer | null) {
    const b = this.at(target)
    if (!b || data === null) return
    if (b.used === this.serial) this.flush()
    const bytes = typeof data === 'number' ? data : data.byteLength, size = Math.max(4, (bytes + 3) & ~3)
    if (!b.gpu || b.gpu.size !== size) {
      b.gpu?.destroy()
      b.gpu = this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE })
      for (const v of [this.vao]) v.setups.clear()
    }
    b.size = bytes; b.version++
    if (typeof data === 'number') { b.src = null; return }
    const view = ArrayBuffer.isView(data) ? data : new Uint8Array(data)
    // (kept for the layouts WebGPU cannot read: whole floats and indices are never one)
    b.src = target === 0x8893 || view instanceof Float32Array ? null : view
    this.put(b, 0, new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength))
  }
  bufferSubData(target: number, at: number, data: ArrayBufferView | ArrayBuffer, from = 0, length = 0) {
    const b = this.at(target)
    if (!b?.gpu) return
    if (b.used === this.serial) this.flush()
    b.version++
    const el = (data as Uint8Array).BYTES_PER_ELEMENT ?? 1, o = ArrayBuffer.isView(data) ? data.byteOffset : 0
    const buf = (ArrayBuffer.isView(data) ? data.buffer : data) as ArrayBuffer
    this.put(b, at, new Uint8Array(buf, o + from * el, length ? length * el : data.byteLength - from * el))
  }
  private put(b: GBuffer, at: number, u: Uint8Array<ArrayBuffer>) {
    if (!u.length) return
    if (u.length & 3 || at & 3) {
      // WebGPU writes in fours: what is over the end is padding, and a start between two is not something three does
      const p = new Uint8Array((u.length + 3) & ~3); p.set(u); u = p
    }
    this.device.queue.writeBuffer(b.gpu!, at & ~3, u, 0, Math.min(u.length, b.gpu!.size - at))
  }
  getBufferSubData(target: number, at: number, dst: ArrayBufferView) {
    const b = this.at(target)
    if (!b?.back?.ready) return
    const { staging, row, tight, h } = b.back, m = new Uint8Array(staging.getMappedRange()), out = new Uint8Array(dst.buffer as ArrayBuffer, dst.byteOffset, dst.byteLength)
    for (let y = 0; y < h; y++) out.set(m.subarray(y * row, y * row + Math.min(tight, out.length - at - y * tight)), at + y * tight)
    staging.unmap(); staging.destroy(); b.back = null
  }
  readBuffer() {}
  /** into a buffer it comes back with the fence; straight into memory WebGPU has no way to wait, and it says so */
  readPixels(x: number, y: number, w: number, h: number, _f: number, _t: number, to: number | ArrayBufferView | null) {
    const a = (this.readFb ?? this.sizeCanvas()).first
    if (!a) return
    if (typeof to !== 'number' || !this.packBuf) { this.complain('readPixels into memory: use readRenderTargetPixelsAsync'); return }
    this.endPass()
    const tight = w * a.tex.texel.bytes, row = Math.ceil(tight / 256) * 256
    const staging = this.device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    this.encoder().copyTextureToBuffer({ texture: a.tex.gpu!, mipLevel: a.level, origin: [x, y, a.layer] }, { buffer: staging, bytesPerRow: row }, [w, h, 1])
    this.flush()
    const back = { staging, row, tight, h, ready: false }
    this.packBuf.back = back
    this.lastBack = staging.mapAsync(GPUMapMode.READ).then(() => { back.ready = true }, () => {})
  }
  private lastBack: Promise<void> = Promise.resolve()
  fenceSync() { const s = new GSync(); this.flush(); void this.lastBack.then(() => { s.done = true }); return s }
  clientWaitSync(s: GSync) { return s.done ? 0x911a : 0x911b }
  getSyncParameter(s: GSync) { return s.done ? 0x9119 : 0x9118 }
  deleteSync() {}

  // =================================================================== framebuffers
  createFramebuffer() { return new GFramebuffer() }
  deleteFramebuffer(f: GFramebuffer | null) { if (!f) return; if (this.drawFb === f) this.bindFramebuffer(0x8ca9, null); if (this.readFb === f) this.readFb = null }
  isFramebuffer(f: unknown) { return f instanceof GFramebuffer }
  bindFramebuffer(target: number, f: GFramebuffer | null) {
    if (target !== 0x8ca8 && this.drawFb !== f) { this.endPass(); this.drawFb = f }
    if (target !== 0x8ca9) this.readFb = f
  }
  private attach(target: number, point: number, a: Attachment | null) {
    const f = target === 0x8ca8 ? this.readFb : this.drawFb
    if (!f) return
    if (f === this.drawFb) this.endPass()
    if (point === 0x8d00 || point === 0x821a) f.depth = a
    else if (point >= 0x8ce0 && point < 0x8cf0) f.color[point - 0x8ce0] = a
    f.sig = ''
  }
  framebufferTexture2D(target: number, point: number, tt: number, t: GTexture | null, level: number) { this.attach(target, point, t ? { tex: t, level, layer: this.layer(tt) } : null) }
  framebufferTextureLayer(target: number, point: number, t: GTexture | null, level: number, layer: number) { this.attach(target, point, t ? { tex: t, level, layer } : null) }
  createRenderbuffer() { return new GRenderbuffer() }
  deleteRenderbuffer(r: GRenderbuffer | null) { if (r?.tex) { if (r.tex.used === this.serial) this.flush(); r.tex.drop() } }
  isRenderbuffer(r: unknown) { return r instanceof GRenderbuffer }
  bindRenderbuffer(_t: number, r: GRenderbuffer | null) { this.rb = r }
  renderbufferStorage(t: number, internal: number, w: number, h: number) { this.renderbufferStorageMultisample(t, 1, internal, w, h) }
  renderbufferStorageMultisample(_t: number, samples: number, internal: number, w: number, h: number) {
    const r = this.rb
    if (!r) return
    const t = (r.tex ??= new GTexture())
    t.target = 0xde1
    this.allocate(t, texel(internal), Math.max(1, w), Math.max(1, h), 1, 1, samples > 1 ? 4 : 1)
  }
  framebufferRenderbuffer(target: number, point: number, _rt: number, r: GRenderbuffer | null) { this.attach(target, point, r?.tex ? { tex: r.tex, level: 0, layer: 0 } : null) }
  checkFramebufferStatus() { return 0x8cd5 }
  drawBuffers(b: number[]) { const f = this.target(); const d = b.map((x) => x !== 0); if (d.length === f.draw.length && d.every((x, i) => x === f.draw[i])) return; this.endPass(); f.draw = d; f.sig = '' }
  invalidateFramebuffer(target: number, points: number[]) {
    const f = target === 0x8ca8 ? this.readFb : this.drawFb, p = this.sealed
    if (!f || !p || p.fb !== f) return
    for (const at of points) {
      const c = at >= 0x8ce0 && at < 0x8cf0 ? p.to.colorAttachments[at - 0x8ce0] : null, d = p.to.depthStencilAttachment
      if (c) c.storeOp = 'discard'
      if ((at === 0x8d00 || at === 0x821a) && d && !p.after.length) { d.depthStoreOp = 'discard'; if (d.stencilStoreOp) d.stencilStoreOp = 'discard' }
    }
  }
  /** in the pass that drew it, if that is still waiting; else in one of its own */
  private resolveColour(f: GFramebuffer, i: number, to: Attachment) {
    const from = f.color[i]!, view = to.tex.attachment(to.level, to.layer)
    from.tex.used = to.tex.used = this.serial
    const had = this.sealed?.fb === f ? this.sealed.to.colorAttachments[i] : null
    if (had && !had.resolveTarget) { had.resolveTarget = view; return }
    this.encoder().beginRenderPass({ colorAttachments: [{ view: from.tex.attachment(from.level, from.layer), resolveTarget: view, loadOp: 'load', storeOp: 'store' }] }).end()
  }
  /** after the waiting pass if it drew this, so that pass can still be told more; else now */
  private afterPass(f: GFramebuffer, work: (e: GPUCommandEncoder) => void) { if (this.sealed?.fb === f) this.sealed.after.push(work); else work(this.encoder()) }
  blitFramebuffer(x0: number, y0: number, x1: number, y1: number, X0: number, Y0: number, _X1: number, _Y1: number, bits: number) {
    this.endPass()
    const from = this.readFb ?? this.sizeCanvas(), to = this.target()
    if (bits & 0x4000) from.color.forEach((a, i) => {
      const b = to.color[i]
      if (!a?.tex.gpu || !b?.tex.gpu) return
      a.tex.used = b.tex.used = this.serial
      const s = a.tex.gpu, d = b.tex.gpu
      if (s.sampleCount > 1) this.resolveColour(from, i, b)
      else if (a.tex.texel.format === b.tex.texel.format) this.afterPass(from, (e) => e.copyTextureToTexture({ texture: s, mipLevel: a.level, origin: [x0, y0, a.layer] }, { texture: d, mipLevel: b.level, origin: [X0, Y0, b.layer] }, [x1 - x0, y1 - y0, 1]))
      else this.quads.blit(this.encoder(), a.tex.attachment(a.level, a.layer), b.tex.attachment(b.level, b.layer), b.tex.texel.format, false)
    })
    if (bits & 0x100 && from.depth && to.depth) {
      const a = from.depth, b = to.depth, s = a.tex.gpu!, d = b.tex.gpu!
      a.tex.used = b.tex.used = this.serial
      if (s.sampleCount > 1) this.afterPass(from, (e) => this.quads.resolveDepth(e, a.tex.sampled('2d'), b.tex.attachment(b.level, b.layer), b.tex.texel.format))
      else this.afterPass(from, (e) => e.copyTextureToTexture({ texture: s, origin: [0, 0, a.layer] }, { texture: d, origin: [0, 0, b.layer] }, [a.tex.w, a.tex.h, 1]))
    }
    if (to === this.canvasFb) this.canvasDirty = true
  }
  /** what each pass of the frame `draw` draws costs the GPU, in ms, longest first */
  async profile(draw: () => void): Promise<PassTime[]> {
    if (!this.device.features.has('timestamp-query')) return []
    this.flush()
    const t = (this.timer = new PassTimer(this.device))
    draw()
    this.present()
    this.timer = null
    return (await t.read()).sort((a, b) => b.ms - a.ms)
  }
  copyTexSubImage2D(target: number, level: number, dx: number, dy: number, x: number, y: number, w: number, h: number) { this.copyIn(target, level, dx, dy, this.layer(target), x, y, w, h) }
  copyTexSubImage3D(target: number, level: number, dx: number, dy: number, dz: number, x: number, y: number, w: number, h: number) { this.copyIn(target, level, dx, dy, dz, x, y, w, h) }
  private copyIn(target: number, level: number, dx: number, dy: number, dz: number, x: number, y: number, w: number, h: number) {
    this.endPass()
    const t = this.bound(target), a = (this.readFb ?? this.sizeCanvas()).first
    if (!t?.gpu || !a?.tex.gpu) return
    if (a.tex.texel.format !== t.texel.format) { this.complain(`copyTexSubImage ${a.tex.texel.format} → ${t.texel.format}`); return }
    this.encoder().copyTextureToTexture({ texture: a.tex.gpu, mipLevel: a.level, origin: [x, y, a.layer] }, { texture: t.gpu, mipLevel: level, origin: [dx, dy, dz] }, [w, h, 1])
    t.used = a.tex.used = this.serial
  }

  // =================================================================== programs
  createShader(type: number) { return new GShader(type === 0x8b31) }
  shaderSource(s: GShader, src: string) { s.src = src }
  compileShader() {}
  deleteShader() {}
  getShaderParameter() { return true }
  getShaderInfoLog() { return '' }
  getShaderSource(s: GShader) { return s.src }
  createProgram() { return new GProgram() }
  isProgram(p: unknown) { return p instanceof GProgram }
  attachShader(p: GProgram, s: GShader) { p.shaders.push(s) }
  detachShader() {}
  bindAttribLocation() {}
  deleteProgram(p: GProgram | null) { if (p) { p.pipes.clear(); p.groups.clear() } }
  validateProgram() {}
  /** the browser reads a long shader at about a millisecond a kilobyte: the same text is read once */
  private module(label: string, code: string): GPUShaderModule {
    let m = this.modules.get(code)
    if (!m) { m = this.device.createShaderModule({ label, code }); this.modules.set(code, m) }
    return m
  }
  private readonly modules = new Map<string, GPUShaderModule>()
  linkProgram(p: GProgram) {
    const vs = p.shaders.find((s) => s.vertex)!.src, fs = p.shaders.find((s) => !s.vertex)!.src
    p.points = /\bgl_PointSize\b/.test(vs)
    try {
      const sh = (p.sh = this.translator.run(vs, fs, p.points))
      const label = /#define SHADER_NAME (.*)/.exec(fs)?.[1] ?? 'shader'
      p.vs = this.module(label, sh.vertex)
      p.fs = this.module(label, sh.fragment)
      if (sh.size > BLOCK) throw new Error(`uniform block of ${sh.size} bytes`)
      p.block = new ArrayBuffer(sh.size); p.f = new Float32Array(p.block); p.i = new Int32Array(p.block); p.u = new Uint8Array(p.block)
      p.units = new Int32Array(sh.samplers.length)
      p.active = sh.uniforms.map((u) => ({ name: u.name, type: TYPES[u.type], size: u.len }))
      sh.samplers.forEach((s) => {
        const m = /^(.*)\[(\d+)\]$/.exec(s.name)
        const name = m ? `${m[1]}[0]` : s.name, size = m ? +m[2] + 1 : 1, had = p.active.find((a) => a.name === name)
        if (had) had.size = Math.max(had.size, size); else p.active.push({ name, type: TYPES[s.type], size })
      })
    } catch (e) {
      p.error = `${(e as Error).message}`
      this.complain(`${/#define SHADER_NAME (.*)/.exec(fs)?.[1] ?? 'shader'}: ${p.error}`)
    }
  }
  getProgramParameter(p: GProgram, k: number) { return k === 0x8b86 ? p.active.length : k === 0x8b89 ? (p.sh?.attributes.length ?? 0) : k === 0x8a36 ? 0 : !p.error }
  getProgramInfoLog(p: GProgram) { return p.error }
  getActiveUniform(p: GProgram, i: number) { return p.active[i] }
  getActiveAttrib(p: GProgram, i: number) { const a = p.sh!.attributes[i]; return { name: a.name, type: TYPES[a.type], size: 1 } }
  getAttribLocation(p: GProgram, name: string) { return p.sh?.attributes.find((a) => a.name === name)?.loc ?? -1 }
  getUniformBlockIndex() { return 0xffffffff }
  getUniformLocation(p: GProgram, name: string): GLocation | null {
    let l = p.locs.get(name)
    if (l !== undefined) return l
    l = null
    const m = /^(.*)\[(\d+)\]$/.exec(name), base = m ? m[1] : name, k = m ? +m[2] : 0
    const u = p.sh?.uniforms.find((x) => x.name === name || x.name === `${base}[0]`)
    if (u) l = { p, kind: 'block', type: u.type, at: u.at + k * u.stride, stride: u.stride, len: u.len - k }
    else {
      const s = p.sh?.samplers.findIndex((x) => x.name === name || x.name === `${base}[${k}]`) ?? -1
      if (s >= 0 || p.active.some((a) => a.name === `${base}[0]`)) l = { p, kind: 'sampler', type: base, at: s, stride: 0, len: 1 }
    }
    p.locs.set(name, l)
    return l
  }
  useProgram(p: GProgram | null) { this.program = p }

  // ---- uniforms: into the program's own copy of its block; a draw sends it if it changed
  private f1(l: GLocation | null, a: number, b?: number, c?: number, d?: number) {
    if (!l || l.kind !== 'block') return
    const f = l.p.f, o = l.at >> 2
    if (f[o] === a && (b === undefined || f[o + 1] === b) && (c === undefined || f[o + 2] === c) && (d === undefined || f[o + 3] === d)) return
    f[o] = a; if (b !== undefined) f[o + 1] = b; if (c !== undefined) f[o + 2] = c; if (d !== undefined) f[o + 3] = d
    l.p.dirty = true
  }
  private i1(l: GLocation | null, a: number, b?: number, c?: number, d?: number) {
    if (!l) return
    if (l.kind === 'sampler') { if (l.at >= 0 && l.p.units[l.at] !== a) { l.p.units[l.at] = a; l.p.epoch = -1 } return }
    if (l.type === 'float') return this.f1(l, a)
    const i = l.p.i, o = l.at >> 2
    i[o] = a; if (b !== undefined) i[o + 1] = b; if (c !== undefined) i[o + 2] = c; if (d !== undefined) i[o + 3] = d
    l.p.dirty = true
  }
  uniform1f(l: GLocation | null, a: number) { this.f1(l, a) }
  uniform2f(l: GLocation | null, a: number, b: number) { this.f1(l, a, b) }
  uniform3f(l: GLocation | null, a: number, b: number, c: number) { this.f1(l, a, b, c) }
  uniform4f(l: GLocation | null, a: number, b: number, c: number, d: number) { this.f1(l, a, b, c, d) }
  uniform1i(l: GLocation | null, a: number) { this.i1(l, a) }
  uniform2i(l: GLocation | null, a: number, b: number) { this.i1(l, a, b) }
  uniform3i(l: GLocation | null, a: number, b: number, c: number) { this.i1(l, a, b, c) }
  uniform4i(l: GLocation | null, a: number, b: number, c: number, d: number) { this.i1(l, a, b, c, d) }
  uniform1ui(l: GLocation | null, a: number) { this.i1(l, a) }
  uniform2ui(l: GLocation | null, a: number, b: number) { this.i1(l, a, b) }
  uniform3ui(l: GLocation | null, a: number, b: number, c: number) { this.i1(l, a, b, c) }
  uniform4ui(l: GLocation | null, a: number, b: number, c: number, d: number) { this.i1(l, a, b, c, d) }
  private fv(l: GLocation | null, v: ArrayLike<number>, n: number, into: Float32Array | Int32Array | undefined) {
    if (!l || !into) return
    const c = Math.max(1, Math.min(l.len, Math.floor(v.length / n))), st = (l.stride || n * 4) >> 2, o = l.at >> 2
    for (let k = 0; k < c; k++) for (let j = 0; j < n; j++) into[o + k * st + j] = v[k * n + j]
    l.p.dirty = true
  }
  private iv(l: GLocation | null, v: ArrayLike<number>, n: number) {
    if (l?.kind === 'sampler') { for (let k = 0; k < v.length; k++) this.i1(k ? this.getUniformLocation(l.p, `${l.type}[${k}]`) : l, v[k]); return }
    this.fv(l, v, n, l?.type === 'float' ? l.p.f : l?.p.i)
  }
  uniform1fv(l: GLocation | null, v: ArrayLike<number>) { this.fv(l, v, 1, l?.p.f) }
  uniform2fv(l: GLocation | null, v: ArrayLike<number>) { this.fv(l, v, 2, l?.p.f) }
  uniform3fv(l: GLocation | null, v: ArrayLike<number>) { this.fv(l, v, 3, l?.p.f) }
  uniform4fv(l: GLocation | null, v: ArrayLike<number>) { this.fv(l, v, 4, l?.p.f) }
  uniform1iv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 1) }
  uniform2iv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 2) }
  uniform3iv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 3) }
  uniform4iv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 4) }
  uniform1uiv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 1) }
  uniform2uiv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 2) }
  uniform3uiv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 3) }
  uniform4uiv(l: GLocation | null, v: ArrayLike<number>) { this.iv(l, v, 4) }
  uniformMatrix3fv(l: GLocation | null, _t: boolean, v: ArrayLike<number>) {
    if (!l) return
    const f = l.p.f, o = l.at >> 2, c = Math.max(1, Math.floor(v.length / 9))
    for (let k = 0; k < c; k++) for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) f[o + k * 12 + j * 4 + i] = v[k * 9 + j * 3 + i]
    l.p.dirty = true
  }
  uniformMatrix4fv(l: GLocation | null, _t: boolean, v: ArrayLike<number>) { if (!l) return; l.p.f.set(v as Float32Array, l.at >> 2); l.p.dirty = true }

  // =================================================================== vertices
  createVertexArray() { return new GVertexArray() }
  deleteVertexArray(v: GVertexArray | null) { if (v && this.vao === v) this.vao = this.noVao }
  isVertexArray(v: unknown) { return v instanceof GVertexArray }
  bindVertexArray(v: GVertexArray | null) { this.vao = v ?? this.noVao }
  private attrib(i: number): AttribPointer { return (this.vao.attribs[i] ??= { buffer: null, size: 4, type: 0x1406, norm: false, stride: 0, offset: 0, integer: false, divisor: 0, on: false }) }
  enableVertexAttribArray(i: number) { const a = this.attrib(i); if (!a.on) { a.on = true; this.vao.setups.clear() } }
  disableVertexAttribArray(i: number) { const a = this.attrib(i); if (a.on) { a.on = false; this.vao.setups.clear() } }
  vertexAttribPointer(i: number, size: number, type: number, norm: boolean, stride: number, offset: number) { Object.assign(this.attrib(i), { buffer: this.arrayBuf, size, type, norm, stride, offset, integer: false }); this.vao.setups.clear() }
  vertexAttribIPointer(i: number, size: number, type: number, stride: number, offset: number) { Object.assign(this.attrib(i), { buffer: this.arrayBuf, size, type, norm: false, stride, offset, integer: true }); this.vao.setups.clear() }
  vertexAttribDivisor(i: number, d: number) { const a = this.attrib(i); if (a.divisor !== d) { a.divisor = d; this.vao.setups.clear() } }
  vertexAttrib1fv() {} vertexAttrib2fv() {} vertexAttrib3fv() {} vertexAttrib4fv() {}
  private setups = 0
  private setup(p: GProgram): VertexSetup {
    let s = this.vao.setups.get(p.id)
    if (s) return s
    const slots: { key: string; b: GBuffer | null; at: number; stride: number; mode: GPUVertexStepMode; attrs: GPUVertexAttribute[]; ap?: AttribPointer }[] = []
    for (const a of p.sh!.attributes) {
      const n = a.type === 'mat4' ? 4 : a.type === 'mat3' ? 3 : 1, integral = /^[iu]/.test(a.type)
      for (let k = 0; k < n; k++) {
        const loc = a.loc + k, ap = this.vao.attribs[loc]
        if (!ap?.on || !ap.buffer) {
          let z = slots.find((x) => x.key === 'none')
          if (!z) slots.push((z = { key: 'none', b: null, at: 0, stride: 0, mode: 'vertex', attrs: [] }))
          z.attrs.push({ shaderLocation: loc, offset: 0, format: integral ? 'sint32x4' : 'float32x4' })
          continue
        }
        const mode: GPUVertexStepMode = ap.divisor || p.points ? 'instance' : 'vertex'
        const f = vertexFormat(ap.type, ap.size, ap.norm, ap.integer)
        const stride = ap.stride || (f?.bytes ?? 0)
        if (!f || stride & 3 || ap.offset & 3) { slots.push({ key: `own${loc}`, b: ap.buffer, at: 0, stride: ap.size * 4, mode, attrs: [{ shaderLocation: loc, offset: 0, format: (integral ? `sint32` : 'float32') + (ap.size > 1 ? `x${ap.size}` : '') as GPUVertexFormat }], ap }); continue }
        const row = Math.floor(ap.offset / stride) * stride, key = `${ap.buffer.id}/${stride}/${mode}/${row}`
        let z = slots.find((x) => x.key === key)
        if (!z) slots.push((z = { key, b: ap.buffer, at: row, stride, mode, attrs: [] }))
        z.attrs.push({ shaderLocation: loc, offset: ap.offset - row, format: f.f })
      }
    }
    const layouts = slots.map((x): GPUVertexBufferLayout => ({ arrayStride: x.stride, stepMode: x.mode, attributes: x.attrs }))
    s = { id: ++this.setups, sig: layouts.map((l) => `${l.arrayStride}${l.stepMode![0]}${[...l.attributes].map((a) => `${a.shaderLocation}:${a.offset}:${a.format}`)}`).join(';'), layouts, buffers: slots.map((x) => ({ b: x.b, at: x.at, ap: x.ap })) }
    this.vao.setups.set(p.id, s)
    return s
  }
  /** a layout WebGPU cannot read (three bytes to a vertex, whole numbers read as fractions): its own copy, as floats */
  private asFloats(b: GBuffer, a: AttribPointer): GPUBuffer {
    const k = `${b.id}/${a.offset}/${a.size}/${a.type}/${a.stride}/${a.norm}`, had = this.converted.get(k)
    if (had?.version === b.version) return had.gpu
    const A = a.type === 0x1401 ? Uint8Array : a.type === 0x1400 ? Int8Array : a.type === 0x1403 ? Uint16Array : a.type === 0x1402 ? Int16Array : a.type === 0x1405 ? Uint32Array : a.type === 0x1404 ? Int32Array : Float32Array
    const el = A.BYTES_PER_ELEMENT, top = a.norm ? (a.type === 0x1401 ? 255 : a.type === 0x1400 ? 127 : a.type === 0x1403 ? 65535 : 32767) : 1
    const stride = a.stride || a.size * el, n = b.src ? Math.floor((b.src.byteLength - a.offset + stride - a.size * el) / stride) : 0
    if (!b.src) this.complain('vertex data in a layout that needs its source, which is gone')
    const out = new Float32Array(Math.max(1, n) * a.size), ints = new Int32Array(out.buffer)
    if (b.src) {
      const v = new DataView(b.src.buffer, b.src.byteOffset, b.src.byteLength)
      const get = (o: number) => (A === Uint8Array ? v.getUint8(o) : A === Int8Array ? v.getInt8(o) : A === Uint16Array ? v.getUint16(o, true) : A === Int16Array ? v.getInt16(o, true) : A === Uint32Array ? v.getUint32(o, true) : A === Int32Array ? v.getInt32(o, true) : v.getFloat32(o, true))
      for (let i = 0; i < n; i++) for (let j = 0; j < a.size; j++) { const x = get(a.offset + i * stride + j * el); if (a.integer) ints[i * a.size + j] = x; else out[i * a.size + j] = a.norm ? Math.max(-1, x / top) : x }
    }
    const gpu = this.device.createBuffer({ size: out.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST })
    this.device.queue.writeBuffer(gpu, 0, out)
    this.converted.set(k, { gpu, version: b.version })
    return gpu
  }

  // =================================================================== state
  enable(c: number) { if (!this.caps.has(c)) { this.caps.add(c); this.sDirty = this.areaDirty = true } }
  disable(c: number) { if (this.caps.delete(c)) this.sDirty = this.areaDirty = true }
  isEnabled(c: number) { return this.caps.has(c) }
  viewport(x: number, y: number, w: number, h: number) { this.vp = [x, y, w, h]; this.areaDirty = true }
  scissor(x: number, y: number, w: number, h: number) { this.sc = [x, y, w, h]; this.areaDirty = true }
  clearColor(r: number, g: number, b: number, a: number) { this.clearC = [r, g, b, a] }
  clearDepth(d: number) { this.clearZ = Math.min(1, Math.max(0, d)) }
  clearStencil() {} stencilMask() {} stencilFunc() {} stencilOp() {} stencilMaskSeparate() {} stencilFuncSeparate() {} stencilOpSeparate() {}
  clearBufferiv() {} clearBufferuiv() {}
  clearBufferfv(b: number, i: number, v: ArrayLike<number>) { if (b === 0x1800 && i === 0) { const c = this.clearC; this.clearC = [v[0], v[1], v[2], v[3]]; this.clear(0x4000); this.clearC = c } }
  private st<K extends keyof GpuGL['s']>(k: K, v: GpuGL['s'][K]) { if (this.s[k] !== v) { this.s[k] = v; this.sDirty = true } }
  depthFunc(f: number) { this.st('depthFunc', f) }
  depthMask(m: boolean) { this.st('depthMask', !!m) }
  depthRange() {}
  colorMask(r: boolean, g: boolean, b: boolean, a: boolean) { this.st('mask', (r ? 1 : 0) | (g ? 2 : 0) | (b ? 4 : 0) | (a ? 8 : 0)) }
  cullFace(f: number) { this.st('cull', f) }
  frontFace(f: number) { this.st('front', f) }
  lineWidth() {} hint() {} finish() {} polygonOffset(f: number, u: number) { this.st('factor', f); this.st('units', u) }
  blendColor() {}
  blendEquation(e: number) { this.st('eq', e); this.st('eqA', e) }
  blendEquationSeparate(a: number, b: number) { this.st('eq', a); this.st('eqA', b) }
  blendFunc(a: number, b: number) { this.blendFuncSeparate(a, b, a, b) }
  blendFuncSeparate(a: number, b: number, c: number, d: number) { this.st('src', a); this.st('dst', b); this.st('srcA', c); this.st('dstA', d) }
  sampleCoverage() {}

  // =================================================================== drawing
  private pipeline(p: GProgram, v: VertexSetup, mode: number, kinds: string, f: GFramebuffer, indexType: number): GPURenderPipeline {
    if (this.sDirty) {
      const s = this.s, on = this.caps
      this.sKey = `${on.has(0xb71) ? s.depthFunc & 7 : 'x'}${on.has(0xb71) && s.depthMask ? 1 : 0}${on.has(0xb44) ? s.cull & 15 : 'n'}${s.front & 1}${on.has(0xbe2) ? `b${s.src},${s.dst},${s.srcA},${s.dstA},${s.eq},${s.eqA}` : ''}m${s.mask}${on.has(0x8037) && (s.factor || s.units) ? `o${s.factor},${s.units}` : ''}${on.has(0x809e) ? 'c' : ''}`
      this.sDirty = false
    }
    const strip = mode === 5 || mode === 3 ? indexType : 0
    const key = `${v.sig}|${mode}${strip}|${kinds}|${this.signature(f)}|${this.sKey}`
    let q = p.pipes.get(key)
    if (q) return q
    const s = this.s, on = this.caps, sh = p.sh!, samples = f.first!.tex.gpu!.sampleCount
    const targets = f.color.map((c, i): GPUColorTargetState | null => {
      if (!c || f.draw[i] === false) return null
      const written = sh.outputs.some((o) => o.loc === i), x = c.tex.texel
      const blend: GPUBlendState | undefined = on.has(0xbe2) && x.kind === 'float' && written && (!x.wide || this.device.features.has('float32-blendable')) ? {
        color: s.eq === 0x8007 || s.eq === 0x8008 ? { operation: EQUATION[s.eq], srcFactor: 'one', dstFactor: 'one' } : { operation: EQUATION[s.eq], srcFactor: BLEND[s.src], dstFactor: BLEND[s.dst] },
        alpha: s.eqA === 0x8007 || s.eqA === 0x8008 ? { operation: EQUATION[s.eqA], srcFactor: 'one', dstFactor: 'one' } : { operation: EQUATION[s.eqA], srcFactor: BLEND[s.srcA], dstFactor: BLEND[s.dstA] },
      } : undefined
      return { format: x.format, writeMask: written ? s.mask : 0, blend }
    })
    const tri = TOPOLOGY[mode].startsWith('triangle'), offset = tri && on.has(0x8037), test = on.has(0xb71)
    q = this.device.createRenderPipeline({
      label: /#define SHADER_NAME (.*)/.exec(p.shaders[1]?.src ?? '')?.[1],
      layout: p.layouts.get(kinds)!.pipeline,
      vertex: { module: p.vs, buffers: v.layouts },
      fragment: { module: p.fs, targets },
      primitive: { topology: TOPOLOGY[mode], stripIndexFormat: strip ? (strip === 0x1405 ? 'uint32' : 'uint16') : undefined, cullMode: on.has(0xb44) && !p.points ? (s.cull === 0x404 ? 'front' : 'back') : 'none', frontFace: s.front === 0x901 ? 'cw' : 'ccw' },
      depthStencil: f.depth ? { format: f.depth.tex.texel.format, depthWriteEnabled: test && s.depthMask, depthCompare: test ? COMPARE[s.depthFunc & 7] : 'always', depthBias: offset ? Math.round(s.units) : 0, depthBiasSlopeScale: offset ? s.factor : 0 } : undefined,
      multisample: { count: samples, alphaToCoverageEnabled: samples > 1 && on.has(0x809e) && !!targets[0] && !sh.depth },
    })
    this.work.pipelines++
    p.pipes.set(key, q)
    return q
  }
  private sampler(t: GTexture, compare: boolean, plain: boolean): GPUSampler {
    let k = t.samplerKey
    if (!k) {
      const p = t.p, min = p[0x2801] ?? 0x2702, mag = p[0x2800] ?? 0x2601
      k = t.samplerKey = `${min}/${mag}/${p[0x2802] ?? 0x2901}/${p[0x2803] ?? 0x2901}/${p[0x8072] ?? 0x2901}/${p[0x84fe] ?? 1}/${p[0x884d] ?? 0x203}`
    }
    const key = `${k}${compare ? 'c' : ''}${plain ? 'p' : ''}`
    let s = this.samplers.get(key)
    if (!s) {
      const [min, mag, ws, wt, wr, an, fn] = k.split('/').map(Number)
      const mips = min >= 0x2700, minL = !plain && (min === 0x2601 || min === 0x2701 || min === 0x2703), magL = !plain && mag === 0x2601, mipL = !plain && (min === 0x2702 || min === 0x2703)
      s = this.device.createSampler({ addressModeU: WRAP[ws], addressModeV: WRAP[wt], addressModeW: WRAP[wr], minFilter: minL ? 'linear' : 'nearest', magFilter: magL ? 'linear' : 'nearest', mipmapFilter: mipL ? 'linear' : 'nearest', lodMaxClamp: mips ? 32 : 0, maxAnisotropy: minL && magL && mipL && !compare ? Math.max(1, Math.min(16, an)) : 1, compare: compare ? COMPARE[fn & 7] : undefined })
      this.samplers.set(key, s)
    }
    return s
  }
  private blank(type: string): GTexture {
    let t = this.blanks.get(type)
    if (!t) {
      t = new GTexture()
      const dim = dimensionOf(type)
      t.target = dim === 'cube' ? 0x8513 : dim === '3d' ? 0x806f : dim === '2d-array' ? 0x8c1a : 0xde1
      this.allocate(t, type.includes('Shadow') ? texel(0x81a6) : type[0] === 'u' ? texel(0x8d7c) : type[0] === 'i' ? texel(0x8d8e) : texel(0x8058), 1, 1, 1, 1)
      this.blanks.set(type, t)
    }
    return t
  }
  /** the program's textures as a bind group, and what kinds they are, which is part of its pipeline's layout */
  private bind(p: GProgram): void {
    if (p.epoch === this.epoch) { for (const t of p.reads) t.used = this.serial; return }
    const sh = p.sh!
    let key = '', kinds = ''
    p.reads.length = 0
    const got = sh.samplers.map((s, i) => {
      const dim = dimensionOf(s.type), target = dim === 'cube' ? 0x8513 : dim === '3d' ? 0x806f : dim === '2d-array' ? 0x8c1a : 0xde1
      const shadow = s.type.includes('Shadow'), want = shadow ? 'depth' : s.type[0] === 'u' ? 'uint' : s.type[0] === 'i' ? 'sint' : 'float'
      let t = this.units[p.units[i]]?.get(target)
      const kind = t?.gpu ? t.texel.kind : ''
      if (!kind || (kind !== want && !(want === 'float' && kind === 'depth'))) t = this.blank(s.type)
      const plain = want === 'float' && (t!.texel.kind === 'depth' || (!!t!.texel.wide && !this.device.features.has('float32-filterable')))
      const samp = this.sampler(t!, shadow, plain || want === 'uint' || want === 'sint')
      kinds += shadow ? 'd' : want === 'uint' ? 'u' : want === 'sint' ? 'i' : plain ? 'p' : 'f'
      key += `${t!.id}.${t!.version}.${t!.samplerKey}|`
      p.reads.push(t!)
      return { t: t!, samp, dim, shadow }
    })
    p.kinds = kinds
    let L = p.layouts.get(kinds)
    if (!L) {
      const entries: GPUBindGroupLayoutEntry[] = []
      sh.samplers.forEach((s, i) => {
        const k = kinds[i], visibility = s.stages
        entries.push({ binding: i * 2, visibility, texture: { viewDimension: dimensionOf(s.type), sampleType: k === 'd' ? 'depth' : k === 'u' ? 'uint' : k === 'i' ? 'sint' : k === 'p' ? 'unfilterable-float' : 'float' } })
        entries.push({ binding: i * 2 + 1, visibility, sampler: { type: k === 'd' ? 'comparison' : k === 'f' ? 'filtering' : 'non-filtering' } })
      })
      const group = this.device.createBindGroupLayout({ entries })
      p.layouts.set(kinds, (L = { group, pipeline: this.device.createPipelineLayout({ bindGroupLayouts: [this.blocks, group] }) }))
    }
    let g = p.groups.get(key)
    if (!g) {
      if (p.groups.size > 400) p.groups.clear()
      const entries: GPUBindGroupEntry[] = []
      got.forEach((x, i) => { entries.push({ binding: i * 2, resource: x.t.sampled(x.dim) }, { binding: i * 2 + 1, resource: x.samp }) })
      p.groups.set(key, (g = this.device.createBindGroup({ layout: L.group, entries })))
      this.work.groups++
    }
    p.group = g
    p.epoch = this.epoch
    for (const t of p.reads) t.used = this.serial
  }
  private newPage() {
    const buf = this.device.createBuffer({ size: PAGE + BLOCK, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), cpu = new Uint8Array(PAGE)
    return { buf, cpu, f: new Float32Array(cpu.buffer), group: this.device.createBindGroup({ layout: this.blocks, entries: [{ binding: 0, resource: { buffer: buf, size: BLOCK } }] }) }
  }
  /** everything a draw needs in the pass; null when there is nothing to draw with or onto */
  private ready(mode: number, indexType: number): PassLog | null {
    const p = this.program
    if (!p?.sh || p.error) return null
    const f = this.target(), at = f.first
    if (!at?.tex.gpu) return null
    const v = this.setup(p)
    this.bind(p)
    const q = this.pipeline(p, v, mode, p.kinds, f, indexType)
    const pass = !this.pass || this.pend ? this.beginPass() : this.pass
    if (this.areaDirty) { this.areaDirty = !this.area(pass, Math.max(1, at.tex.w >> at.level), Math.max(1, at.tex.h >> at.level)); if (this.areaDirty) return null }
    if (q !== this.setPipe) { pass.setPipeline(q); this.setPipe = q }
    const a = this.zeroToOne ? 1 : 0.5, b = this.zeroToOne ? 0 : 0.5, F = p.f
    if (F[0] !== a || F[1] !== b || (p.points && (F[2] !== this.vp[2] || F[3] !== this.vp[3]))) { F[0] = a; F[1] = b; F[2] = this.vp[2]; F[3] = this.vp[3]; p.dirty = true }
    if (p.dirty || p.serial !== this.serial) {
      const n = p.u.length
      if (this.cursor + n > PAGE) { this.page++; this.cursor = 0 }
      const pg = (this.pages[this.page] ??= this.newPage())
      pg.f.set(p.f, this.cursor >> 2)
      p.offset = this.cursor; p.page = this.page; p.serial = this.serial; p.dirty = false
      this.cursor = (this.cursor + n + 255) & ~255
    }
    if (p.offset !== this.setOffset || p.page !== this.setPage) { pass.setBindGroup(0, this.pages[p.page].group, [p.offset]); this.setOffset = p.offset; this.setPage = p.page }
    if (p.group !== this.setGroup) { pass.setBindGroup(1, p.group!); this.setGroup = p.group }
    if (v.id !== this.setVerts) {
      this.setVerts = v.id
      v.buffers.forEach((x, i) => { if (!x.b) pass.setVertexBuffer(i, this.constant); else if (x.ap) pass.setVertexBuffer(i, this.asFloats(x.b, x.ap)); else if (x.b.gpu) pass.setVertexBuffer(i, x.b.gpu, x.at) })
    }
    for (const x of v.buffers) if (x.b) x.b.used = this.serial
    this.work.draws++
    return pass
  }
  drawArrays(mode: number, first: number, count: number) { this.drawArraysInstanced(mode, first, count, 1) }
  drawArraysInstanced(mode: number, first: number, count: number, n: number) {
    if (count <= 0 || n <= 0) return
    const pass = this.ready(mode, 0)
    if (!pass) return
    if (mode === 0) pass.draw(6, count, 0, first); else pass.draw(count, n, first)
  }
  drawElements(mode: number, count: number, type: number, offset: number) { this.drawElementsInstanced(mode, count, type, offset, 1) }
  drawRangeElements(mode: number, _a: number, _b: number, count: number, type: number, offset: number) { this.drawElementsInstanced(mode, count, type, offset, 1) }
  drawElementsInstanced(mode: number, count: number, type: number, offset: number, n: number) {
    const ix = this.vao.index
    if (count <= 0 || n <= 0 || !ix?.gpu) return
    if (type === 0x1401 || mode === 0) { this.complain('byte indices or indexed points'); return }
    const pass = this.ready(mode, type)
    if (!pass) return
    if (this.setIndex !== ix || this.setIndexType !== type) { pass.setIndexBuffer(ix.gpu, type === 0x1405 ? 'uint32' : 'uint16'); this.setIndex = ix; this.setIndexType = type }
    ix.used = this.serial
    pass.drawIndexed(count, n, offset / (type === 0x1405 ? 4 : 2))
  }

  // =================================================================== questions
  getError() { return 0 }
  private lost = false
  isContextLost() { return this.lost }
  getContextAttributes() { return this.attrs }
  getShaderPrecisionFormat() { return { rangeMin: 127, rangeMax: 127, precision: 23 } }
  getSupportedExtensions() { return ['EXT_clip_control', 'EXT_color_buffer_float', 'EXT_color_buffer_half_float', 'OES_texture_float_linear', 'EXT_texture_filter_anisotropic', 'WEBGL_debug_renderer_info'].concat(this.has('texture-compression-bc') ? ['WEBGL_compressed_texture_s3tc', 'WEBGL_compressed_texture_s3tc_srgb', 'EXT_texture_compression_bptc', 'EXT_texture_compression_rgtc'] : [], this.has('texture-compression-astc') ? ['WEBGL_compressed_texture_astc'] : [], this.has('texture-compression-etc2') ? ['WEBGL_compressed_texture_etc'] : []) }
  private has(f: string) { return this.device.features.has(f) }
  getExtension(n: string): unknown {
    if (!this.getSupportedExtensions().includes(n)) return null
    switch (n) {
      case 'EXT_clip_control': return { LOWER_LEFT_EXT: 0x8ca1, UPPER_LEFT_EXT: 0x8ca2, NEGATIVE_ONE_TO_ONE_EXT: 0x935e, ZERO_TO_ONE_EXT: 0x935f, clipControlEXT: (_o: number, d: number) => { this.zeroToOne = d === 0x935f } }
      case 'EXT_texture_filter_anisotropic': return { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff }
      case 'WEBGL_debug_renderer_info': return { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 }
      case 'WEBGL_compressed_texture_s3tc': return EXT.s3tc
      case 'WEBGL_compressed_texture_s3tc_srgb': return EXT.s3tcSrgb
      case 'EXT_texture_compression_bptc': return EXT.bptc
      case 'EXT_texture_compression_rgtc': return EXT.rgtc
      case 'WEBGL_compressed_texture_etc': return EXT.etc
      case 'WEBGL_compressed_texture_astc': return { ...EXT.astc, getSupportedProfiles: () => ['ldr'] }
      default: return {}
    }
  }
  getParameter(k: number): unknown {
    const L = this.device.limits
    switch (k) {
      case 0x1f02: return 'WebGL 2.0 (on WebGPU)'
      case 0x8b8c: return 'WebGL GLSL ES 3.00'
      case 0x1f00: case 0x9245: return 'WebGPU'
      case 0x1f01: case 0x9246: return this.adapterName
      case 0xd33: case 0x851c: case 0x84e8: return L.maxTextureDimension2D
      case 0x8073: return L.maxTextureDimension3D
      case 0x88ff: return L.maxTextureArrayLayers
      case 0x8872: case 0x8b4c: return Math.min(32, L.maxSampledTexturesPerShaderStage, L.maxSamplersPerShaderStage)
      case 0x8b4d: return 32
      case 0x8869: return Math.min(16, L.maxVertexAttributes)
      case 0x8dfb: case 0x8dfd: return 1024
      case 0x8dfc: return Math.min(30, L.maxInterStageShaderVariables)
      case 0x8d57: return 4
      case 0x80a9: return this.canvasSamples
      case 0x8a2f: return 24
      case 0x84ff: return 16
      case 0xba2: return this.vp.slice()
      case 0xc10: return this.sc.slice()
      case 0x8b9a: return 0x1406
      case 0x8b9b: return 0x1908
      case 0x8cdf: case 0x8824: return 8
      case 0xcf2: case 0xcf3: case 0xcf4: case 0x806d: case 0x806e: return this.unpack[k] ?? 0
      default: return this.unpack[k] ?? null
    }
  }
}
// GL's constants, which three reads off the context
if (typeof WebGL2RenderingContext !== 'undefined') for (const k of Object.keys(WebGL2RenderingContext)) {
  const v = (WebGL2RenderingContext as unknown as Record<string, unknown>)[k]
  if (typeof v === 'number') Object.defineProperty(GpuGL.prototype, k, { value: v, enumerable: true })
}
