// Every plant's colour, in one small table texture: a row a plant, a ramp of leaf colours along it,
// then its flowers, then its wood. The mesh, the far card and the undergrowth all read this, so a
// season is a rewrite of the table and a tree cannot change colour when it changes technique.
import * as THREE from 'three'
import type { Season } from '../visuals/season'

/** leaf colours from the leaf that has turned least to the one that has turned most */
export type Ramp = [number, number, number, number]

export interface Colours {
  /** the leaf in full summer: shade leaf … sun leaf */
  leaf: Ramp
  /** the same tree in mid autumn. Mixed on one crown, as they are */
  autumn?: Ramp
  spring?: Ramp
  flower?: number
  /** dark (furrow) … light (ridge), then the patch colour */
  wood: [number, number, number]
}

export const PAL_W = 64
export const PAL_ROWS = 64
const LEAF_N = 32, FLOWER_AT = 32, WOOD_AT = 48

const data = new Uint8Array(PAL_W * PAL_ROWS * 4)
export const paletteTexture = new THREE.DataTexture(data, PAL_W, PAL_ROWS, THREE.RGBAFormat, THREE.UnsignedByteType)
paletteTexture.colorSpace = THREE.SRGBColorSpace
paletteTexture.minFilter = paletteTexture.magFilter = THREE.LinearFilter
paletteTexture.generateMipmaps = false
paletteTexture.needsUpdate = true

const rgb = (h: number): [number, number, number] => [(h >> 16) & 255, (h >> 8) & 255, h & 255]
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t)

function ramp(c: number[][], t: number): number[] {
  const x = Math.min(0.9999, Math.max(0, t)) * (c.length - 1)
  const i = Math.floor(x)
  return mix(c[i], c[i + 1], x - i)
}

/** the ramp a plant wears in a season */
export function rampFor(c: Colours, season: Season, evergreen: boolean): Ramp {
  if (evergreen) return c.leaf
  if (season === 'autumn') return c.autumn ?? [0x8a7a3a, 0xa8803a, 0xb07038, 0x8a5a30]
  if (season === 'spring') return c.spring ?? (c.leaf.map((h) => {
    const [r, g, b] = rgb(h)
    return (Math.min(255, r * 1.35 + 18) << 16) | (Math.min(255, g * 1.25 + 14) << 8) | Math.min(255, b * 0.95)
  }) as Ramp)
  if (season === 'winter') return [0x5c4636, 0x6e4e36, 0x7a5638, 0x4e3c30]
  return c.leaf
}

const toLinear = (v: number) => (v /= 255) <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
const toByte = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)

/**
 * The catalogue's leaves were picked by eye off sunlit photographs, so they hold the sun already: two to
 * four times what a leaf reflects, and too pure. A broadleaf in summer gives back about 0.05, 0.09, 0.03.
 * This brings a green there, keeps one species lighter than the next, and touches a turned leaf less
 * (there is no chlorophyll left in it to eat the light).
 */
export function leafTone(srgb: number[], amount = 1): number[] {
  const c = srgb.map(toLinear), l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  if (l < 1e-5) return srgb
  const green = Math.min(1, Math.max(0, ((c[1] - c[0]) / Math.max(c[1], 1e-5)) * 2.6))
  const dull = 0.077 * Math.pow(l / 0.13, 0.62), to = Math.min(l, dull + (l * 0.72 - dull) * (1 - green))
  const grey = 0.12 + 0.08 * green
  return c.map((v, i) => srgb[i] + (toByte(to * (v / l + (1 - v / l) * grey)) - srgb[i]) * amount)
}

/** `tone`: how far to bring the leaves to what a leaf reflects (blades are matched to the ground they stand on) */
export function writeRow(row: number, c: Colours, leaf: Ramp, dry = 0, tone = 1): void {
  const put = (x: number, v: number[]) => {
    const o = (row * PAL_W + x) * 4
    data[o] = v[0]; data[o + 1] = v[1]; data[o + 2] = v[2]; data[o + 3] = 255
  }
  // a filtered edge between leaf and wood reads the flower's texels for a pixel: with no flower they must be neither
  const l = leaf.map(rgb), w = c.wood.map(rgb), fl = c.flower === undefined ? mix(leafTone(rgb(leaf[1]), tone), rgb(c.wood[1]), 0.4) : rgb(c.flower), straw = rgb(0xb09a62)
  for (let x = 0; x < LEAF_N; x++) put(x, mix(leafTone(ramp(l, x / (LEAF_N - 1)), tone), straw, dry))
  for (let x = FLOWER_AT; x < WOOD_AT; x++) put(x, mix(mix(fl.map((v) => v * 0.62), fl, (x - FLOWER_AT) / 15), straw, Math.min(1, dry * 1.3)))
  // first half of the wood: dark to light; second half: the same toward the patch colour
  for (let x = 0; x < 8; x++) put(WOOD_AT + x, mix(w[0], w[1], x / 7))
  for (let x = 0; x < 8; x++) put(WOOD_AT + 8 + x, mix(w[0], w[2], x / 7))
  paletteTexture.needsUpdate = true
}

export const PALETTE_GLSL = /* glsl */ `
  uniform sampler2D uPal;
  // t: where on the leaf ramp; kind: 1 leaf, 0.5 flower, 0 wood; shade: the drawn light and dark
  vec3 plantColour(float row, float t, float kind, float shade, float patch_) {
    float v = (row + 0.5) / ${PAL_ROWS.toFixed(1)};
    if (kind > 0.75) return texture2D(uPal, vec2((0.5 + clamp(t, 0.0, 1.0) * 31.0) / 64.0, v)).rgb * (0.55 + 0.85 * shade);
    if (kind > 0.25) return texture2D(uPal, vec2((32.5 + clamp(shade, 0.0, 1.0) * 15.0) / 64.0, v)).rgb;
    float s = clamp(shade, 0.0, 1.0) * 7.0;
    return mix(texture2D(uPal, vec2((48.5 + s) / 64.0, v)).rgb, texture2D(uPal, vec2((56.5 + s) / 64.0, v)).rgb, patch_) * 0.8;
  }
`
