// A known brand's own logo on its sign, in place of its name in ordinary type.
//
// The bake (piedmont_bake/logos.py) writes an optional `web/logos.json`: one small sheet of logos for
// the map, and which place wears which. A map without it, a brand without a logo and a sheet that
// does not arrive all leave the lettering of shopsigns.ts as it was. The list is fetched with the
// site; the sheet only when the first building that needs it is built.
//
// A logo is drawn as an opaque quad that knows the colour of the board behind it and paints that
// wherever the logo is clear: no sorting, no cut-out edge, and no box round it, at any distance. All the
// logos of a cell are one mesh, and all cells share one material.
import { warmup } from '../gpu/warmup'
import * as THREE from 'three'
import { upkeep } from '../visuals/upkeep'
import { loadBakedTexture } from '../assets/textures'
import { windowUniforms } from '../visuals/windows'
import { DATA_BASE } from './site'

type RGB = [number, number, number]

/** one logo on the sheet */
export interface LogoFace {
  /** left, bottom, right, top on the sheet */
  uv: [number, number, number, number]
  /** width over height */
  aspect: number
  /** cut out, it reads on a light board / on a dark one; neither for a panel with its own background */
  light: boolean
  dark: boolean
  /** a panel of its own colour, not a cut-out */
  box: boolean
  /** the board it is best on, linear */
  back: RGB
}

export interface LogoDoc {
  v: number
  rev: string
  file: string
  ktx2?: string
  size: [number, number]
  /** `from` and what follows it are absent on a sheet made before 2026-12-27, when all came from logo.dev */
  logos: { id: string; name?: string; from?: string; page?: string; licence?: string; author?: string; at: [number, number, number, number]; box: boolean; light: boolean; dark: boolean; back: RGB }[]
  /** ENU x, y, the place's name, and its logo */
  places: [number, number, string, number][]
}

/** Where a map's logos came from, for the credits. */
export interface LogoCredits {
  sources: string[]
  commons: { name: string; page: string; licence: string; author: string }[]
}

export function logoCredits(doc: Pick<LogoDoc, 'logos'>): LogoCredits {
  const web = (u?: string) => (u && /^https:\/\//.test(u) ? u : 'https://commons.wikimedia.org/')
  return {
    sources: [...new Set(doc.logos.map((l) => l.from ?? 'logo.dev'))],
    commons: doc.logos.filter((l) => l.from === 'commons').map((l) => ({ name: l.name ?? l.id, page: web(l.page), licence: l.licence ?? '', author: l.author ?? '' })),
  }
}

/** The logo of a place by name and position: within `reach` metres of a point, or in a box. */
export type LogoFinder = (name: string, x0: number, y0: number, x1: number, y1: number) => LogoFace | null

/** the bake rounds a place's position twice on its way here */
export const REACH = 1.5

export function logoFinder(doc: LogoDoc): LogoFinder {
  const [W, H] = doc.size
  const faces = doc.logos.map((l): LogoFace => {
    const [x, y, w, h] = l.at
    return { uv: [x / W, 1 - (y + h) / H, (x + w) / W, 1 - y / H], aspect: w / h, light: l.light, dark: l.dark, box: l.box, back: l.back }
  })
  const by = new Map<string, [number, number, number][]>()
  for (const [x, y, name, i] of doc.places) {
    if (!faces[i]) continue
    const at = by.get(name)
    if (at) at.push([x, y, i])
    else by.set(name, [[x, y, i]])
  }
  // by place, not by name alone: an independent shop may share a chain's name
  return (name, x0, y0, x1, y1) => {
    const hit = by.get(name)?.find(([x, y]) => x >= x0 - REACH && x <= x1 + REACH && y >= y0 - REACH && y <= y1 + REACH)
    return hit ? faces[hit[2]] : null
  }
}

/** Height and width of a logo on a sign: a wide lockup is as tall as lettering, a round mark fills the board. */
export function logoSize(aspect: number, tallest: number, room = Infinity): [number, number] {
  const h = Math.min(tallest, Math.max(0.42, Math.sqrt(1.6 / aspect)), room / aspect)
  return [h * aspect, h]
}

/** The quads of one cell's logos. */
export class LogoQuads {
  private pos: number[] = []
  private nor: number[] = []
  private col: number[] = []
  private uv: number[] = []
  private glow: number[] = []
  private idx: number[] = []
  private readonly material: THREE.Material
  constructor(material: THREE.Material) { this.material = material }
  /** corners counter-clockwise from the bottom left, site metres; `back` is the board's colour */
  add(p: RGB[], n: RGB, back: RGB, f: LogoFace, glow: number): void {
    const k = this.pos.length / 3, [l, b, r, t] = f.uv
    p.forEach((v, i) => {
      this.pos.push(v[0], v[2], -v[1]); this.nor.push(n[0], n[2], -n[1]); this.col.push(...back); this.glow.push(glow)
      this.uv.push(i === 1 || i === 2 ? r : l, i > 1 ? t : b)
    })
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3)
  }
  mesh(): THREE.Mesh | null {
    if (!this.idx.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('glow', new THREE.Float32BufferAttribute(this.glow, 1))
    g.setIndex(this.idx)
    const m = new THREE.Mesh(g, this.material)
    m.name = 'buildings:logos'
    return m
  }
}

/** white paint, not a lamp; the bake's ALBEDO */
const ALBEDO = 0.62

function logoMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  const mat = upkeep(new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.5, metalness: 0, side: THREE.DoubleSide }), 'thing')
  mat.name = 'logos'
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWindowNight = windowUniforms.uWindowNight
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uWindowNight;')
      .replace('#include <map_fragment>', 'vec4 logo = texture2D( map, vMapUv );')
      .replace('#include <color_fragment>', `diffuseColor.rgb = mix( vColor.rgb, logo.rgb * ${ALBEDO}, logo.a );`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * logo.a * vGlow * uWindowNight * 1.6;')
  }
  mat.customProgramCacheKey = () => 'logosigns-v1'
  return mat
}

/** A map's logos: the list now, the sheet when somebody needs it. */
export class SiteLogos {
  private sheet: Promise<THREE.Material | null> | null = null
  readonly find: LogoFinder
  readonly credits: LogoCredits
  private readonly base: string
  private readonly doc: LogoDoc
  private readonly renderer?: THREE.WebGLRenderer
  private constructor(base: string, doc: LogoDoc, renderer?: THREE.WebGLRenderer) {
    this.base = base; this.doc = doc; this.renderer = renderer; this.find = logoFinder(doc); this.credits = logoCredits(doc)
  }

  /** null when the map has none, which is not an error */
  static async load(slug: string, renderer?: THREE.WebGLRenderer): Promise<SiteLogos | null> {
    const base = `${DATA_BASE}/sites/${slug}/web/`
    try {
      const r = await fetch(`${base}logos.json`, { cache: 'no-cache', signal: AbortSignal.timeout(30000) })
      // a static host may answer a missing file with its front page
      if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) return null
      const doc = (await r.json()) as LogoDoc
      return doc.v === 1 && doc.logos?.length && doc.places?.length ? new SiteLogos(base, doc, renderer) : null
    } catch {
      return null
    }
  }

  /** The shared material once its sheet is here; null when it cannot be had, and the signs are lettered. */
  material(): Promise<THREE.Material | null> {
    return (this.sheet ??= new Promise((done) => {
      // a network that never answers, not a slow page: a build holds the main thread for seconds at a time
      const late = setTimeout(() => done(null), 45000)
      const q = `?v=${this.doc.rev}`
      loadBakedTexture(this.base, { file: this.doc.file + q, ktx2: this.doc.ktx2 && this.doc.ktx2 + q }, this.renderer, (t) => {
        clearTimeout(late)
        t.anisotropy = 8
        if (!(t as unknown as { isCompressedTexture?: boolean }).isCompressedTexture) t.minFilter = THREE.LinearMipmapLinearFilter
        const mat = logoMaterial(t), one = new LogoQuads(mat)
        one.add([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [0, 1, 0], [1, 1, 1], { id: '', uv: [0, 0, 1, 1] } as unknown as LogoFace, 0)
        void warmup.add(one.mesh()!).then(() => done(mat))
      }, () => { clearTimeout(late); done(null) })
    }))
  }
}
