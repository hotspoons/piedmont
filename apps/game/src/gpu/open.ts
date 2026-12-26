// A WebGPU device behind the canvas, or null: then the game draws with WebGL as it always has.
import { GpuGL } from './gl'
import { Translator } from './translate'

const WANTED = ['float32-filterable', 'float32-blendable', 'rg11b10ufloat-renderable', 'texture-compression-bc', 'texture-compression-etc2', 'texture-compression-astc', 'texture-compression-unaligned', 'timestamp-query', 'indirect-first-instance', 'depth32float-stencil8']

export async function openGpu(canvas: HTMLCanvasElement, attrs: WebGLContextAttributes, base = import.meta.env.BASE_URL): Promise<GpuGL | null> {
  try {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) return null
    const L = adapter.limits
    const [device, translator] = await Promise.all([
      adapter.requestDevice({
        requiredFeatures: WANTED.filter((f) => adapter.features.has(f)) as GPUFeatureName[],
        requiredLimits: { maxSampledTexturesPerShaderStage: L.maxSampledTexturesPerShaderStage, maxSamplersPerShaderStage: L.maxSamplersPerShaderStage, maxTextureDimension2D: L.maxTextureDimension2D, maxTextureArrayLayers: L.maxTextureArrayLayers, maxBufferSize: L.maxBufferSize, maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxVertexBuffers: L.maxVertexBuffers, maxVertexAttributes: L.maxVertexAttributes, maxInterStageShaderVariables: L.maxInterStageShaderVariables, maxColorAttachmentBytesPerSample: L.maxColorAttachmentBytesPerSample },
      }),
      Translator.load(`${base}gpu/glsl2wgsl.wasm`),
    ])
    const i = adapter.info
    return new GpuGL(canvas, device, translator, attrs, [i.vendor, i.architecture, i.description].filter(Boolean).join(' '))
  } catch (e) {
    console.warn('piedmont: WebGPU is there but would not start; drawing with WebGL', e)
    return null
  }
}
