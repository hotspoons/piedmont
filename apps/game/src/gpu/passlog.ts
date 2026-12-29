// A render pass, held until it is known how it ends.
//
// WebGPU asks at the start of a pass what is to become of it: whether its multisampled colour is kept,
// and where it is resolved to. GL says so afterwards, with a blit and an invalidate. Answering "keep
// everything, resolve later" sends a frame's worth of four-sample texels out to memory and back, and on
// a tile-based GPU (every Mac and phone) that is the dearest thing in the frame. So the draws are noted
// here, and played to the encoder once GL has said the rest.
import type { GFramebuffer } from './things'

const PIPE = 0, GROUP = 1, GROUP_AT = 2, VERTS = 3, INDEX = 4, DRAW = 5, INDEXED = 6, VIEW = 7, SCISSOR = 8

export class PassLog {
  readonly fb: GFramebuffer
  readonly to: GPURenderPassDescriptor & { colorAttachments: (GPURenderPassColorAttachment | null)[] }
  /** what was asked for once it had ended, in order */
  readonly after: ((e: GPUCommandEncoder) => void)[] = []
  name = ''
  private readonly ops: number[] = []
  private readonly refs: unknown[] = []
  constructor(fb: GFramebuffer, to: PassLog['to']) { this.fb = fb; this.to = to }

  setPipeline(p: GPURenderPipeline) { if (!this.name) this.name = p.label; this.ops.push(PIPE); this.refs.push(p) }
  setBindGroup(i: number, g: GPUBindGroup, at?: number[]) { if (at) this.ops.push(GROUP_AT, i, at[0]); else this.ops.push(GROUP, i); this.refs.push(g) }
  setVertexBuffer(i: number, b: GPUBuffer, at = 0) { this.ops.push(VERTS, i, at); this.refs.push(b) }
  setIndexBuffer(b: GPUBuffer, f: GPUIndexFormat) { this.ops.push(INDEX, f === 'uint32' ? 1 : 0); this.refs.push(b) }
  draw(n: number, k = 1, first = 0, firstInstance = 0) { this.ops.push(DRAW, n, k, first, firstInstance) }
  drawIndexed(n: number, k = 1, first = 0) { this.ops.push(INDEXED, n, k, first) }
  setViewport(x: number, y: number, w: number, h: number) { this.ops.push(VIEW, x, y, w, h) }
  setScissorRect(x: number, y: number, w: number, h: number) { this.ops.push(SCISSOR, x, y, w, h) }

  play(enc: GPUCommandEncoder): void {
    const p = enc.beginRenderPass(this.to), o = this.ops, refs = this.refs, at = [0]
    let r = 0
    for (let i = 0; i < o.length;) switch (o[i]) {
      case PIPE: p.setPipeline(refs[r++] as GPURenderPipeline); i += 1; break
      case GROUP: p.setBindGroup(o[i + 1], refs[r++] as GPUBindGroup); i += 2; break
      case GROUP_AT: at[0] = o[i + 2]; p.setBindGroup(o[i + 1], refs[r++] as GPUBindGroup, at); i += 3; break
      case VERTS: p.setVertexBuffer(o[i + 1], refs[r++] as GPUBuffer, o[i + 2]); i += 3; break
      case INDEX: p.setIndexBuffer(refs[r++] as GPUBuffer, o[i + 1] ? 'uint32' : 'uint16'); i += 2; break
      case DRAW: p.draw(o[i + 1], o[i + 2], o[i + 3], o[i + 4]); i += 5; break
      case INDEXED: p.drawIndexed(o[i + 1], o[i + 2], o[i + 3]); i += 4; break
      case VIEW: p.setViewport(o[i + 1], o[i + 2], o[i + 3], o[i + 4], 0, 1); i += 5; break
      default: p.setScissorRect(o[i + 1], o[i + 2], o[i + 3], o[i + 4]); i += 5
    }
    p.end()
    for (const f of this.after) f(enc)
  }
}
