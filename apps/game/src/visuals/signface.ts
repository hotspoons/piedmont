// Road signs as geometry with lettering that stays sharp.
//
// A sign used to be a 256-pixel picture stretched over a polygon: mush up close, and one texture
// for every legend on the map. Here the plate, its border and its symbols are polygons with their
// colour in the vertices, and every letter is a quad that reads its shape from ONE signed-distance
// sheet of the alphabet. A thousand different street names cost a megabyte and one material, and a
// letter's edge is as sharp as the screen at any distance.
//
// Drawn in Overpass, the open typeface made after the FHWA's Highway Gothic (public/fonts/LICENSES.txt).
//
// The art's own frame is the READER's: u to the reader's right, v up, metres, depth toward the
// reader. The plate faces −Z before the yaw is applied, as every head and kit piece here does.
import * as THREE from 'three'
import { upkeep } from './upkeep'
import fontUrl from '../assets/fonts/overpass.ttf?url'
import { makeRetroreflective, retro } from './retro'
import { chainCompile } from './shading'

const EM = 72 // glyph size on the sheet, px
const SPREAD = 8 // px either side of an edge the distance runs over
const PAGE = 1024
const ASC = 0.8, DESC = 0.24 // of the em, round the baseline
const CAP = 0.7 // Overpass's cap height, of the em
const CHARS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '\u2019\u2013\u00e9\u00f1\u00fc\u00f3\u00e1\u00ed'

interface Glyph { u0: number; v0: number; u1: number; v1: number; adv: number }
const glyphs = new Map<string, Glyph>()
const sheet: { value: THREE.Texture | null } = { value: null }
let loading: Promise<void> | null = null

/** squared distance transform of one line (Felzenszwalb and Huttenlocher), in place */
function edt1d(g: Float64Array, off: number, stride: number, n: number, f: Float64Array, v: Uint16Array, z: Float64Array): void {
  v[0] = 0; z[0] = -1e20; z[1] = 1e20; f[0] = g[off]
  for (let q = 1, k = 0; q < n; q++) {
    f[q] = g[off + q * stride]
    let s = 0
    do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2 } while (s <= z[k] && --k > -1)
    k++
    v[k] = q; z[k] = s; z[k + 1] = 1e20
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const r = v[k]
    g[off + q * stride] = f[r] + (q - r) * (q - r)
  }
}

function buildSheet(): void {
  const H = Math.ceil((ASC + DESC) * EM)
  const cv = document.createElement('canvas')
  cv.width = EM * 2; cv.height = H + SPREAD * 2
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  ctx.font = `700 ${EM}px "Overpass Signs", "IBM Plex Sans", "Helvetica Neue", Arial, sans-serif`
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#fff'
  const data = new Uint8Array(PAGE * PAGE)
  const big = Math.max(cv.width, cv.height)
  const f = new Float64Array(big), z = new Float64Array(big + 1), vv = new Uint16Array(big)
  let x = 0, y = 0
  for (const ch of CHARS) {
    const adv = ctx.measureText(ch).width
    const w = Math.min(cv.width, Math.ceil(adv) + SPREAD * 2), h = cv.height
    if (x + w > PAGE) { x = 0; y += h }
    if (y + h > PAGE) break
    ctx.clearRect(0, 0, cv.width, cv.height)
    ctx.fillText(ch, SPREAD, SPREAD + ASC * EM)
    const px = ctx.getImageData(0, 0, w, h).data
    const out = new Float64Array(w * h), inn = new Float64Array(w * h)
    for (let i = 0; i < w * h; i++) {
      const a = px[i * 4 + 3] / 255
      out[i] = a >= 1 ? 0 : a <= 0 ? 1e20 : Math.max(0, 0.5 - a) ** 2
      inn[i] = a <= 0 ? 0 : a >= 1 ? 1e20 : Math.max(0, a - 0.5) ** 2
    }
    for (const g of [out, inn]) {
      for (let c = 0; c < w; c++) edt1d(g, c, w, h, f, vv, z)
      for (let r = 0; r < h; r++) edt1d(g, r * w, 1, w, f, vv, z)
    }
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const d = Math.sqrt(inn[r * w + c]) - Math.sqrt(out[r * w + c])
      data[(y + r) * PAGE + x + c] = Math.max(0, Math.min(255, Math.round(127.5 + (d / SPREAD) * 127.5)))
    }
    // the quad is the letter's advance box; rows run down the sheet and v runs down it with them
    glyphs.set(ch, { u0: (x + SPREAD) / PAGE, u1: (x + SPREAD + adv) / PAGE, v0: (y + SPREAD + H) / PAGE, v1: (y + SPREAD) / PAGE, adv: adv / EM })
    x += w
  }
  const tex = new THREE.DataTexture(data, PAGE, PAGE, THREE.RedFormat, THREE.UnsignedByteType)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 8
  tex.needsUpdate = true
  sheet.value = tex
}

/** Load the lettering once. Resolves with a system face when the font cannot be had, and in a test with none. */
export function signFont(): Promise<void> {
  return (loading ??= (async () => {
    if (typeof document === 'undefined' || typeof FontFace === 'undefined') return
    try {
      const face = new FontFace('Overpass Signs', `url(${fontUrl})`, { weight: '100 900' })
      document.fonts.add(await face.load())
    } catch {
      /* the fallback in the font list */
    }
    buildSheet()
  })())
}

type UV = [number, number]
interface Buf { pos: number[]; nor: number[]; col: number[]; idx: number[]; ink: number[]; sdf: number[] }
const buf = (): Buf => ({ pos: [], nor: [], col: [], idx: [], ink: [], sdf: [] })

/** sheeting colours, as reflectances (linear) */
export const SHEET = {
  // sheeting a few years out in the sun, not the sample card: 0.7 burned out in afternoon light
  white: [0.52, 0.52, 0.5], black: [0.018, 0.018, 0.019], red: [0.4, 0.022, 0.026], green: [0.008, 0.13, 0.062], blue: [0.012, 0.055, 0.26],
  yellow: [0.66, 0.36, 0.012], lime: [0.5, 0.68, 0.035],
} as const
export type Sheet = readonly number[]
const METAL: Sheet = [0.32, 0.325, 0.33]
const POST: Sheet = [0.24, 0.245, 0.25]

export class SignArt {
  private face = buf()
  private metal = buf()
  private o = [0, 0, 0]
  private c = 1
  private s = 0
  /** put the reader's frame at a world (or local) point, facing yaw `ry` (a rotation about Y of a plate that faces −Z) */
  at(x: number, y: number, z: number, ry = 0): this {
    this.o = [x, y, z]; this.c = Math.cos(ry); this.s = Math.sin(ry)
    return this
  }
  private put(b: Buf, u: number, v: number, d: number, n: readonly number[], col: Sheet): number {
    const x = -u, z = -d
    b.pos.push(this.o[0] + x * this.c + z * this.s, this.o[1] + v, this.o[2] - x * this.s + z * this.c)
    const nx = -n[0], nz = -n[2]
    b.nor.push(nx * this.c + nz * this.s, n[1], -nx * this.s + nz * this.c)
    b.col.push(col[0], col[1], col[2])
    return b.pos.length / 3 - 1
  }
  /** a flat polygon on the face; `d` in millimetres off the plate, so layers never fight */
  poly(pts: readonly UV[], col: Sheet, d = 0, v0 = 0): this {
    this.fill(this.face, pts, col, d / 1000 + 0.004, v0)
    return this
  }
  private fill(b: Buf, pts: readonly UV[], col: Sheet, d: number, v0: number, flip = false): void {
    let area = 0
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1] }
    const ring = area < 0 ? [...pts].reverse() : pts
    const k = b.pos.length / 3
    for (const p of ring) { this.put(b, p[0], p[1] + v0, d, [0, 0, flip ? -1 : 1], col); b.ink.push(0, 0, 0, 0); b.sdf.push(0, 0) }
    for (const t of THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p[0], p[1])), [])) flip ? b.idx.push(k + t[0], k + t[2], k + t[1]) : b.idx.push(k + t[0], k + t[1], k + t[2])
  }
  /** the sheet metal a face is laid on: a back and an edge */
  plate(outline: readonly UV[], v0 = 0, thick = 0.004, back = true): this {
    const b = this.metal
    let area = 0
    for (let i = 0; i < outline.length; i++) { const p = outline[i], q = outline[(i + 1) % outline.length]; area += p[0] * q[1] - q[0] * p[1] }
    const pts = area < 0 ? [...outline].reverse() : outline
    if (back) this.fill(b, pts, METAL, -thick, v0, true)
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length]
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
      const n = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l, 0]
      const k = this.put(b, p[0], p[1] + v0, 0.004, n, METAL)
      this.put(b, q[0], q[1] + v0, 0.004, n, METAL); this.put(b, q[0], q[1] + v0, -thick, n, METAL); this.put(b, p[0], p[1] + v0, -thick, n, METAL)
      b.idx.push(k, k + 2, k + 1, k, k + 3, k + 2)
    }
    return this
  }
  /** a square tube standing behind the plate, from v0 to v1 */
  post(u: number, v0: number, v1: number, w = 0.05, d = -0.032): this {
    const b = this.metal, h = w / 2
    const ring: UV[] = [[-h, -h], [h, -h], [h, h], [-h, h]]
    for (let i = 0; i < 4; i++) {
      const p = ring[i], q = ring[(i + 1) % 4]
      const n = [(q[1] - p[1]) / w, 0, -(q[0] - p[0]) / w]
      const k = this.put(b, u + p[0], v0, d + p[1], n, POST)
      this.put(b, u + q[0], v0, d + q[1], n, POST); this.put(b, u + q[0], v1, d + q[1], n, POST); this.put(b, u + p[0], v1, d + p[1], n, POST)
      b.idx.push(k, k + 2, k + 1, k, k + 3, k + 2)
    }
    const k = this.put(b, u - h, v1, d - h, [0, 1, 0], POST)
    this.put(b, u + h, v1, d - h, [0, 1, 0], POST); this.put(b, u + h, v1, d + h, [0, 1, 0], POST); this.put(b, u - h, v1, d + h, [0, 1, 0], POST)
    b.idx.push(k, k + 2, k + 1, k, k + 3, k + 2)
    return this
  }
  /** the width a line of text takes at a cap height, metres */
  static width(text: string, cap: number, squeeze = 1): number {
    let w = 0
    for (const ch of text) w += (glyphs.get(ch)?.adv ?? 0.55)
    return (w * cap * squeeze) / CAP
  }
  /** one line, centred on u with its caps centred on v; squeezed to `max` when it would run wider */
  text(text: string, u: number, v: number, cap: number, ink: Sheet, back: Sheet, max = Infinity, d = 6): this {
    const full = SignArt.width(text, cap)
    const sq = Math.min(1, max / Math.max(full, 1e-6))
    const em = cap / CAP
    let x = u - (full * sq) / 2
    const base = v - cap / 2
    const b = this.face
    // the box no taller than the line needs, so stacked lines do not paint over one another
    const lo = /[gjpqyQ,;]/.test(text) ? DESC : 0.03, hi = 0.76
    const vAt = (g: Glyph, e: number) => g.v0 + ((e + DESC) / (ASC + DESC)) * (g.v1 - g.v0)
    for (const ch of text) {
      const g = glyphs.get(ch)
      const w = (g?.adv ?? 0.55) * em * sq
      if (g && ch !== ' ') {
        const k = this.put(b, x, base - lo * em, d / 1000 + 0.004, [0, 0, 1], back)
        this.put(b, x + w, base - lo * em, d / 1000 + 0.004, [0, 0, 1], back)
        this.put(b, x + w, base + hi * em, d / 1000 + 0.004, [0, 0, 1], back)
        this.put(b, x, base + hi * em, d / 1000 + 0.004, [0, 0, 1], back)
        const vl = vAt(g, -lo), vh = vAt(g, hi)
        b.sdf.push(g.u0, vl, g.u1, vl, g.u1, vh, g.u0, vh)
        for (let i = 0; i < 4; i++) b.ink.push(ink[0], ink[1], ink[2], 1)
        b.idx.push(k, k + 1, k + 2, k, k + 2, k + 3)
      }
      x += w
    }
    return this
  }
  get empty(): boolean { return this.face.idx.length + this.metal.idx.length === 0 }
  faceGeometry(): THREE.BufferGeometry {
    const g = geometry(this.face)
    g.setAttribute('aInk', new THREE.Float32BufferAttribute(this.face.ink, 4))
    g.setAttribute('aSdf', new THREE.Float32BufferAttribute(this.face.sdf, 2))
    return g
  }
  metalGeometry(): THREE.BufferGeometry { return geometry(this.metal) }
}
function geometry(b: Buf): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3))
  g.setIndex(b.idx)
  return g
}

let faceMat: THREE.MeshStandardMaterial | null = null
/** prismatic sheeting: a painted plate by day, the brightest thing in your headlights by night */
export function signMaterial(): THREE.MeshStandardMaterial {
  if (faceMat) return faceMat
  faceMat = upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0 }), 'thing')
  faceMat.name = 'signs'
  makeRetroreflective(faceMat, retro.uniforms, 1)
  retro.add(faceMat, 'sign')
  chainCompile(faceMat, (s) => {
    s.uniforms.signSdf = sheet as { value: unknown }
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aInk;\nattribute vec2 aSdf;\nvarying vec4 vInk;\nvarying vec2 vSdf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInk = aInk;\nvSdf = aSdf;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D signSdf;\nvarying vec4 vInk;\nvarying vec2 vSdf;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  {
    // texels of the sheet per pixel: the distance runs over ${2 * SPREAD} of them, so this is the edge's width
    vec2 sdx = dFdx(vSdf) * ${PAGE}.0, sdy = dFdy(vSdf) * ${PAGE}.0;
    float tpp = max(0.35, sqrt(max(dot(sdx, sdx), dot(sdy, sdy))));
    if (vInk.a > 0.5) {
      float sd = (texture2D(signSdf, vSdf).r - 0.5) * ${2 * SPREAD}.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, vInk.rgb, clamp(sd / tpp + 0.5, 0.0, 1.0));
    }
  }`)
  }, 'sign-sdf')
  return faceMat
}
let metalMat: THREE.MeshStandardMaterial | null = null
/** galvanised steel and mill aluminium */
export function signMetal(): THREE.MeshStandardMaterial {
  return (metalMat ??= upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 }), 'thing'))
}
