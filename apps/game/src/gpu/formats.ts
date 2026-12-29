// GL's names for texels, as WebGPU's.
const G = (typeof WebGL2RenderingContext === 'undefined' ? {} : WebGL2RenderingContext) as unknown as Record<string, number>

export interface Texel { format: GPUTextureFormat; /** bytes per texel, or per block */ bytes: number; block?: [number, number]; kind: 'float' | 'uint' | 'sint' | 'depth'; /** 32-bit float: blends and filters only with a feature */ wide?: boolean; /** channels the source has when it has fewer than the texel */ from?: number }

const T = (format: GPUTextureFormat, bytes: number, kind: Texel['kind'] = 'float', more: Partial<Texel> = {}): Texel => ({ format, bytes, kind, ...more })
const sized: Record<string, Texel> = {
  R8: T('r8unorm', 1), RG8: T('rg8unorm', 2), RGBA8: T('rgba8unorm', 4), SRGB8_ALPHA8: T('rgba8unorm-srgb', 4), RGB8: T('rgba8unorm', 4, 'float', { from: 3 }), SRGB8: T('rgba8unorm-srgb', 4, 'float', { from: 3 }),
  R16F: T('r16float', 2), RG16F: T('rg16float', 4), RGBA16F: T('rgba16float', 8), RGB16F: T('rgba16float', 8, 'float', { from: 3 }),
  R32F: T('r32float', 4, 'float', { wide: true }), RG32F: T('rg32float', 8, 'float', { wide: true }), RGBA32F: T('rgba32float', 16, 'float', { wide: true }), RGB32F: T('rgba32float', 16, 'float', { wide: true, from: 3 }),
  R11F_G11F_B10F: T('rg11b10ufloat', 4), RGB9_E5: T('rgb9e5ufloat', 4), RGB10_A2: T('rgb10a2unorm', 4),
  R8UI: T('r8uint', 1, 'uint'), RG8UI: T('rg8uint', 2, 'uint'), RGBA8UI: T('rgba8uint', 4, 'uint'), R16UI: T('r16uint', 2, 'uint'), RG16UI: T('rg16uint', 4, 'uint'), RGBA16UI: T('rgba16uint', 8, 'uint'), R32UI: T('r32uint', 4, 'uint'), RG32UI: T('rg32uint', 8, 'uint'), RGBA32UI: T('rgba32uint', 16, 'uint'),
  R8I: T('r8sint', 1, 'sint'), RGBA8I: T('rgba8sint', 4, 'sint'), R16I: T('r16sint', 2, 'sint'), R32I: T('r32sint', 4, 'sint'), RGBA32I: T('rgba32sint', 16, 'sint'),
  DEPTH_COMPONENT16: T('depth16unorm', 2, 'depth'), DEPTH_COMPONENT24: T('depth24plus', 4, 'depth'), DEPTH_COMPONENT32F: T('depth32float', 4, 'depth'), DEPTH24_STENCIL8: T('depth24plus-stencil8', 4, 'depth'),
}
const byEnum = new Map<number, Texel>()
for (const k in sized) if (G[k] !== undefined) byEnum.set(G[k], sized[k])

// compressed: the extension's constants, by number
const B = (format: GPUTextureFormat, bytes: number, w = 4, h = 4): Texel => ({ format, bytes, block: [w, h], kind: 'float' })
const bc: [number, Texel][] = [[0x83f0, B('bc1-rgba-unorm', 8)], [0x83f1, B('bc1-rgba-unorm', 8)], [0x83f2, B('bc2-rgba-unorm', 16)], [0x83f3, B('bc3-rgba-unorm', 16)], [0x8c4c, B('bc1-rgba-unorm-srgb', 8)], [0x8c4d, B('bc1-rgba-unorm-srgb', 8)], [0x8c4e, B('bc2-rgba-unorm-srgb', 16)], [0x8c4f, B('bc3-rgba-unorm-srgb', 16)],
  [0x8e8c, B('bc7-rgba-unorm', 16)], [0x8e8d, B('bc7-rgba-unorm-srgb', 16)], [0x8e8e, B('bc6h-rgb-float', 16)], [0x8e8f, B('bc6h-rgb-ufloat', 16)], [0x8dbb, B('bc4-r-unorm', 8)], [0x8dbd, B('bc5-rg-unorm', 16)]]
const etc: [number, Texel][] = [[0x9274, B('etc2-rgb8unorm', 8)], [0x9275, B('etc2-rgb8unorm-srgb', 8)], [0x9278, B('etc2-rgba8unorm', 16)], [0x9279, B('etc2-rgba8unorm-srgb', 16)], [0x9270, B('eac-r11unorm', 8)], [0x9272, B('eac-rg11unorm', 16)]]
const astcSizes = ['4x4', '5x4', '5x5', '6x5', '6x6', '8x5', '8x6', '8x8', '10x5', '10x6', '10x8', '10x10', '12x10', '12x12']
for (const [k, v] of [...bc, ...etc]) byEnum.set(k, v)
astcSizes.forEach((s, i) => { const [w, h] = s.split('x').map(Number); byEnum.set(0x93b0 + i, B(`astc-${s}-unorm` as GPUTextureFormat, 16, w, h)); byEnum.set(0x93d0 + i, B(`astc-${s}-unorm-srgb` as GPUTextureFormat, 16, w, h)) })
export const EXT = {
  s3tc: { COMPRESSED_RGB_S3TC_DXT1_EXT: 0x83f0, COMPRESSED_RGBA_S3TC_DXT1_EXT: 0x83f1, COMPRESSED_RGBA_S3TC_DXT3_EXT: 0x83f2, COMPRESSED_RGBA_S3TC_DXT5_EXT: 0x83f3 },
  s3tcSrgb: { COMPRESSED_SRGB_S3TC_DXT1_EXT: 0x8c4c, COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT: 0x8c4d, COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT: 0x8c4e, COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT: 0x8c4f },
  bptc: { COMPRESSED_RGBA_BPTC_UNORM_EXT: 0x8e8c, COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT: 0x8e8d, COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT: 0x8e8e, COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT: 0x8e8f },
  rgtc: { COMPRESSED_RED_RGTC1_EXT: 0x8dbb, COMPRESSED_RED_GREEN_RGTC2_EXT: 0x8dbd },
  etc: { COMPRESSED_RGB8_ETC2: 0x9274, COMPRESSED_SRGB8_ETC2: 0x9275, COMPRESSED_RGBA8_ETC2_EAC: 0x9278, COMPRESSED_SRGB8_ALPHA8_ETC2_EAC: 0x9279, COMPRESSED_R11_EAC: 0x9270, COMPRESSED_RG11_EAC: 0x9272 },
  astc: Object.fromEntries(astcSizes.flatMap((s, i) => [[`COMPRESSED_RGBA_ASTC_${s}_KHR`, 0x93b0 + i], [`COMPRESSED_SRGB8_ALPHA8_ASTC_${s}_KHR`, 0x93d0 + i]])),
}

/** an internal format, sized or (for texImage2D's old spelling) not */
export function texel(internal: number, type?: number): Texel {
  const t = byEnum.get(internal)
  if (t) return t
  const half = type === G.HALF_FLOAT, full = type === G.FLOAT
  const pick = (a: string, b: string, c: string) => sized[full ? c : half ? b : a]
  if (internal === G.RGBA) return pick('RGBA8', 'RGBA16F', 'RGBA32F')
  if (internal === G.RGB) return pick('RGB8', 'RGB16F', 'RGB32F')
  if (internal === G.RG) return pick('RG8', 'RG16F', 'RG32F')
  if (internal === G.RED || internal === G.ALPHA || internal === G.LUMINANCE) return pick('R8', 'R16F', 'R32F')
  if (internal === G.DEPTH_COMPONENT) return full ? sized.DEPTH_COMPONENT32F : type === G.UNSIGNED_SHORT ? sized.DEPTH_COMPONENT16 : sized.DEPTH_COMPONENT24
  if (internal === G.DEPTH_STENCIL) return sized.DEPTH24_STENCIL8
  throw new Error(`gpu: no texel for 0x${internal.toString(16)}`)
}

export const TOPOLOGY: Record<number, GPUPrimitiveTopology> = { 0: 'triangle-list', 1: 'line-list', 2: 'line-list', 3: 'line-strip', 4: 'triangle-list', 5: 'triangle-strip' }
export const COMPARE: GPUCompareFunction[] = ['never', 'less', 'equal', 'less-equal', 'greater', 'not-equal', 'greater-equal', 'always'] // GL.NEVER is 0x200
export const BLEND: Record<number, GPUBlendFactor> = { 0: 'zero', 1: 'one', 0x300: 'src', 0x301: 'one-minus-src', 0x302: 'src-alpha', 0x303: 'one-minus-src-alpha', 0x304: 'dst-alpha', 0x305: 'one-minus-dst-alpha', 0x306: 'dst', 0x307: 'one-minus-dst', 0x308: 'src-alpha-saturated', 0x8001: 'constant', 0x8002: 'one-minus-constant', 0x8003: 'constant', 0x8004: 'one-minus-constant' }
export const EQUATION: Record<number, GPUBlendOperation> = { 0x8006: 'add', 0x800a: 'subtract', 0x800b: 'reverse-subtract', 0x8007: 'min', 0x8008: 'max' }

/** a vertex attribute's format; null when WebGPU has none that lies like it in memory */
export function vertexFormat(type: number, size: number, norm: boolean, integer: boolean): { f: GPUVertexFormat; bytes: number } | null {
  const n = size === 1 ? '' : `x${size}`
  if (type === G.FLOAT) return { f: `float32${n}` as GPUVertexFormat, bytes: 4 * size }
  if (type === G.UNSIGNED_INT) return { f: `uint32${n}` as GPUVertexFormat, bytes: 4 * size }
  if (type === G.INT) return { f: `sint32${n}` as GPUVertexFormat, bytes: 4 * size }
  if (size === 3) return null
  const b = type === G.BYTE || type === G.UNSIGNED_BYTE ? 1 : 2, u = type === G.UNSIGNED_BYTE || type === G.UNSIGNED_SHORT
  if (type === G.HALF_FLOAT) return { f: `float16${n}` as GPUVertexFormat, bytes: 2 * size }
  if (!norm && !integer) return null
  return { f: `${norm ? (u ? 'unorm' : 'snorm') : u ? 'uint' : 'sint'}${b * 8}${n}` as GPUVertexFormat, bytes: b * size }
}
