// A WebGPU device behind the canvas, or null: then the game draws with WebGL as it always has.
import { GpuGL } from './gl'
import { Translator } from './translate'

const WANTED = ['float32-filterable', 'float32-blendable', 'rg11b10ufloat-renderable', 'texture-compression-bc', 'texture-compression-etc2', 'texture-compression-astc', 'texture-compression-unaligned', 'timestamp-query', 'indirect-first-instance', 'depth32float-stencil8']

/** how long a browser gets to answer. A jammed one never does (seen 2026-12-26: a blank page for ever), a slow one takes a second or two */
const PATIENCE_MS = 8000

/** `asked`, or an error after `ms`; whatever arrives too late is handed to `late` */
export function soon<X>(asked: Promise<X>, what: string, late?: (x: X) => void, ms = PATIENCE_MS): Promise<X> {
  return new Promise((yes, no) => {
    let over = false
    const t = setTimeout(() => { over = true; no(new Error(`${what}: no answer in ${ms} ms`)) }, ms)
    asked.then((x) => { clearTimeout(t); if (over) late?.(x); else yes(x) }, (e) => { clearTimeout(t); no(e) })
  })
}

export async function openGpu(canvas: HTMLCanvasElement, attrs: WebGLContextAttributes, base = import.meta.env.BASE_URL): Promise<GpuGL | null> {
  try {
    const adapter = navigator.gpu && await soon(navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), 'requestAdapter')
    if (!adapter) return null
    const L = adapter.limits
    const [device, translator] = await Promise.all([
      soon(adapter.requestDevice({
        requiredFeatures: WANTED.filter((f) => adapter.features.has(f)) as GPUFeatureName[],
        requiredLimits: { maxSampledTexturesPerShaderStage: L.maxSampledTexturesPerShaderStage, maxSamplersPerShaderStage: L.maxSamplersPerShaderStage, maxTextureDimension2D: L.maxTextureDimension2D, maxTextureArrayLayers: L.maxTextureArrayLayers, maxBufferSize: L.maxBufferSize, maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxVertexBuffers: L.maxVertexBuffers, maxVertexAttributes: L.maxVertexAttributes, maxInterStageShaderVariables: L.maxInterStageShaderVariables, maxColorAttachmentBytesPerSample: L.maxColorAttachmentBytesPerSample },
      }), 'requestDevice', (d) => d.destroy()),
      Translator.load(`${base}gpu/glsl2wgsl.wasm`),
    ])
    const i = adapter.info
    return new GpuGL(canvas, device, translator, attrs, [i.vendor, i.architecture, i.description].filter(Boolean).join(' '))
  } catch (e) {
    console.warn('piedmont: WebGPU is there but would not start; drawing with WebGL', e)
    return null
  }
}
