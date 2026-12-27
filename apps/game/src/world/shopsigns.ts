// The names on the buildings.
//
// The map knows who is in them: downtown Washington has over nine hundred named shops, cafes,
// banks and offices in a patch 1.2 km across, and until now not one of them said so. A shop gets a
// fascia board with its name in the band over its window (visuals/facadeproc.ts leaves that band
// clear), an awning or a sign hung over the pavement on some of them, and a pool of light from its
// window at night; an office or a museum gets its name in plain letters over the door.
//
// Where each goes is pure geometry (`planSigns`, tested). Drawing is one mesh and one single-channel
// texture per building cell. Set in ordinary type, unless the bake found the brand's own logo
// (logosigns.ts): then the board carries that, and the lettering is left out.
import * as THREE from 'three'
import { upkeep } from '../visuals/upkeep'
import type { Lamp } from '../visuals/lightgrid'
import { windowUniforms } from '../visuals/windows'
import { STYLE, storeysFor } from './buildingstyle'
import { buildingKey } from './facades'
import { logoSize, type LogoFace, type LogoFinder, type LogoQuads } from './logosigns'

export interface SignBuilding {
  ring: [number, number][]
  /** pavement level at the wall, and the building's height over it */
  ground: number
  height: number
  style: number
  levels?: number
  tags?: Record<string, string>
  /** one section of a row of shops, which is a row whatever the section's size */
  strip?: boolean
  /** where its names go, metres up in the site, and how tall they may be: a siding fascia, with no band of its own */
  fascia?: { z: number; letter: number }
  /** the whole building's corner: one row, one palette */
  key?: [number, number]
}
export interface SignPoi { x: number; y: number; kind: string; name?: string | null }

export interface Sign {
  text: string
  /** a board with a painted face, or letters fixed straight to the wall */
  board: boolean
  /** site metres: the middle of the sign on the wall face */
  x: number; y: number; z: number
  /** outward normal */
  nx: number; ny: number
  /** the most the wall leaves it, and how tall its letters are */
  room: number
  letter: number
  awning: boolean
  blade: boolean
  /** 0..1, its own number */
  seed: number
  /** a strip mall's letters: lit, in colour, on the band that runs the length of the shops */
  channel?: boolean
  /** that band, drawn with the first sign on each wall: its middle along the wall from this sign, and its length */
  raceway?: { along: number; len: number; seed: number }
  /** the brand's own logo, in place of the lettering */
  logo?: LogoFace
}

const TRADES = /^(shop=|tourism=(hotel|hostel|museum|gallery)|amenity=(restaurant|cafe|fast_food|bar|pub|bank|pharmacy|ice_cream|cinema|theatre|clinic|dentist|doctors|post_office|library|nightclub|veterinary|childcare))/
const OFFICES = /^(office=|amenity=(school|college|university|courthouse|townhall|police|fire_station))/

const frac = (x: number) => x - Math.floor(x)

function inside(r: [number, number][], x: number, y: number): boolean {
  let hit = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit
  }
  return hit
}

/** A name short enough to go over a door: what comes before a dash or a bracket, or nothing. */
export function signText(name: string): string | null {
  const t = name.split(/\s+[-–—|(]|\(/)[0].trim().replace(/\s+/g, ' ')
  return t.length >= 2 && t.length <= 44 ? t : null
}

/** Which names go where on one cell's buildings. `street` answers the nearest road point to a point. */
export function planSigns(buildings: SignBuilding[], pois: SignPoi[], street: (x: number, y: number) => [number, number] | null, logoOf?: LogoFinder | null): Sign[] {
  const out: Sign[] = []
  const left = pois.filter((p) => p.name && (TRADES.test(p.kind) || OFFICES.test(p.kind)))
  for (const b of buildings) {
    if (b.style < 0 || b.style === STYLE.deck || b.ring.length < 3) continue
    let area = 0
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    b.ring.forEach(([x, y], i) => {
      const [u, v] = b.ring[(i + 1) % b.ring.length]
      area += x * v - u * y
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    })
    const r = area < 0 ? [...b.ring].reverse() : b.ring
    const fl = storeysFor(b.style, b.height, b.levels)
    // the band over the shop window: the same arithmetic as the facade shader's
    const band = Math.min(fl.ground - 1.05, 3.4) + 0.47
    if (band < 2.4 && !b.fascia) continue
    const over = b.fascia ? b.fascia.z : b.ground + band
    // each wall, how far it stands from a street, and what is already on it
    const walls = r.map((a, i) => {
      const c = r[(i + 1) % r.length]
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1e-6
      const ex = (c[0] - a[0]) / len, ey = (c[1] - a[1]) / len
      const mx = (a[0] + c[0]) / 2 + ey * 1.5, my = (a[1] + c[1]) / 2 - ex * 1.5
      const st = len > 3 ? street(mx, my) : null
      // a wall that looks away from its nearest street is a back or a party wall
      const d = st ? Math.hypot(st[0] - mx, st[1] - my) : Infinity
      const faces = st ? ((st[0] - mx) * ey - (st[1] - my) * ex) / (d || 1) : -1
      return { a, len, ex, ey, d: faces > 0.25 ? d : Infinity, taken: [] as [number, number][] }
    })
    // one storey of shops behind a car park: the whole front carries one band, and every unit has its letters on it
    const strip = b.strip || b.style === STYLE.retail && b.height < 9 && Math.abs(area) / 2 > 450
    const place = (text: string, px: number, py: number, trade: boolean, logo?: LogoFace | null): boolean => {
      let best = -1, score = Infinity
      walls.forEach((w, i) => {
        if (w.len < 3.4 || w.d > (strip ? 160 : 60)) return
        const s = Math.min(w.len, Math.max(0, (px - w.a[0]) * w.ex + (py - w.a[1]) * w.ey))
        const off = Math.hypot(px - (w.a[0] + w.ex * s), py - (w.a[1] + w.ey * s))
        const v = off + w.d * 0.8 - Math.min(w.len, 20) * 0.2
        if (v < score) { score = v; best = i }
      })
      if (best < 0) return false
      const w = walls[best]
      const letter = trade ? 0.42 : 0.5
      const want = Math.min(w.len - 1.2, Math.max(2.2, logo ? logoSize(logo.aspect, LOGO_H)[0] + 0.6 : text.length * letter * 0.62 + 0.8))
      const at = Math.min(w.len - want / 2 - 0.5, Math.max(want / 2 + 0.5, (px - w.a[0]) * w.ex + (py - w.a[1]) * w.ey))
      // along the wall from where it wanted to be, to the first gap that takes it
      for (let k = 0; k < 14; k++) {
        const s = at + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 2.4
        if (s - want / 2 < 0.4 || s + want / 2 > w.len - 0.4) continue
        if (w.taken.some(([p, q]) => s + want / 2 + 0.5 > p && s - want / 2 - 0.5 < q)) continue
        w.taken.push([s - want / 2, s + want / 2])
        const seed = frac(Math.sin(buildingKey(r) % 9973 + s * 12.9898) * 43758.5453)
        out.push({ text, board: trade, x: w.a[0] + w.ex * s, y: w.a[1] + w.ey * s, z: over, nx: w.ey, ny: -w.ex, room: want, letter, awning: trade && seed > 0.62, blade: trade && frac(seed * 7) > 0.6, seed, ...(logo ? { logo } : {}) })
        return true
      }
      return false
    }
    const first = out.length
    const said = new Set<string>()
    let trades = 0
    for (const p of left) {
      if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1 || !inside(r, p.x, p.y)) continue
      const trade = TRADES.test(p.kind)
      // the offices upstairs do not each have a board on the street
      if (!trade && said.size) continue
      const text = signText(p.name!)
      if (!text || said.has(text) || trades > 10) continue
      if (place(text, p.x, p.y, trade, logoOf?.(p.name!, p.x, p.y, p.x, p.y))) { said.add(text); if (trade) trades++ }
    }
    const own = b.tags?.name ? signText(b.tags.name) : null
    if (own && !said.has(own)) {
      const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cy = r.reduce((s, p) => s + p[1], 0) / r.length
      place(own, cx, cy, !!b.tags?.shop || TRADES.test(`amenity=${b.tags?.amenity ?? ''}`), logoOf?.(b.tags!.name, x0, y0, x1, y1))
    }
    if (strip) {
      const key = buildingKey(b.key ? [b.key] : r) % 9973
      // the front is every wall that looks at the car park, however the bays step in and out
      const near = Math.min(...walls.filter((w) => w.len > 8).map((w) => w.d))
      const mine = new Map<(typeof walls)[number], Sign[]>()
      for (let i = first; i < out.length; i++) {
        const q = out[i], w = walls.find((v) => Math.abs((q.x - v.a[0]) * v.ey - (q.y - v.a[1]) * v.ex) < 0.01 && q.nx === v.ey && q.ny === -v.ex)
        q.channel = true; q.awning = q.blade = false; q.letter = b.fascia?.letter ?? 0.5
        if (w) mine.set(w, [...(mine.get(w) ?? []), q])
      }
      // only who is really there: a unit whose tenant nobody mapped has a bare front, never a made-up trade
      // (Rich, 2026-12-26)
      walls.forEach((w) => {
        if (w.len < 5 || w.d > near + 18 || w.d > 160) return
        const list = mine.get(w) ?? []
        if (!list.length || b.fascia) return
        const q = list[0], at = (q.x - w.a[0]) * w.ex + (q.y - w.a[1]) * w.ey
        q.raceway = { along: w.len / 2 - at, len: w.len - 0.5, seed: frac(key * 0.6180339) }
      })
    }
  }
  return out
}

const BOARDS: [number, number, number][] = [
  [0.012, 0.014, 0.016], [0.010, 0.035, 0.026], [0.012, 0.022, 0.060], [0.085, 0.012, 0.012],
  [0.50, 0.49, 0.45], [0.045, 0.028, 0.016], [0.16, 0.055, 0.012], [0.020, 0.055, 0.070],
]
/** a strip mall's band, and the letter colours that read on it */
const BANDS: { wall: [number, number, number]; inks: [number, number, number][] }[] = [
  { wall: [0.52, 0.48, 0.40], inks: [[0.42, 0.02, 0.02], [0.02, 0.05, 0.30], [0.01, 0.14, 0.05], [0.03, 0.03, 0.03]] },
  { wall: [0.60, 0.59, 0.55], inks: [[0.45, 0.02, 0.02], [0.02, 0.06, 0.34], [0.02, 0.15, 0.07]] },
  { wall: [0.06, 0.09, 0.08], inks: [[0.8, 0.78, 0.72], [0.75, 0.5, 0.08], [0.8, 0.78, 0.72]] },
  { wall: [0.30, 0.22, 0.15], inks: [[0.8, 0.78, 0.72], [0.75, 0.55, 0.15]] },
]
const FACES = ['600 PX "Helvetica Neue", Arial, sans-serif', '700 PX Futura, "Avenir Next", "Century Gothic", sans-serif', '600 PX Georgia, "Times New Roman", serif', '700 PX "Gill Sans", "Trebuchet MS", sans-serif', '700 PX "Avenir Next Condensed", "Arial Narrow", Arial, sans-serif']
const SHEET = 2048
const LINE = 56
/** the tallest a logo stands on a board, metres; on a strip mall's band it has a little more */
const LOGO_H = 0.72

/** The signs of one cell as one mesh, and the light their windows throw on the pavement. */
export function* buildSignsSteps(signs: Sign[], logos?: LogoQuads | null): Generator<void, { mesh: THREE.Mesh | null; lamps: Lamp[]; drawn: number }> {
  const lamps: Lamp[] = []
  if (!signs.length || typeof document === 'undefined') return { mesh: null, lamps, drawn: 0 }
  const cv = document.createElement('canvas')
  const g = cv.getContext('2d', { willReadFrequently: true })!
  const font = (s: Sign) => (s.board || s.channel ? FACES[Math.floor(frac(s.seed * 13) * FACES.length)] : FACES[2]).replace('PX', `${LINE * 0.72}px`)
  // lay the names out on shelves first, so the sheet is only as tall as it needs to be
  let x = 8, row = 0
  const slots: { s: Sign; x: number; row: number; w: number }[] = []
  for (const s of signs) {
    if (s.logo) { slots.push({ s, x: 0, row: 0, w: 0 }); continue }
    g.font = font(s)
    const w = Math.min(SHEET - 16, Math.ceil(g.measureText(s.text).width) + 10)
    if (x + w > SHEET - 8) { x = 8; row++ }
    if ((row + 2) * LINE > SHEET) break
    slots.push({ s, x, row, w })
    x += w + 8
  }
  const H = Math.min(SHEET, 2 ** Math.ceil(Math.log2((row + 2) * LINE)))
  cv.width = SHEET
  cv.height = H
  g.fillStyle = '#fff'
  g.textBaseline = 'middle'
  // the last line of the sheet is solid: what boards, awnings and brackets are cut from
  g.fillRect(0, H - 24, SHEET, 24)
  for (const q of slots) {
    if (q.s.logo) continue
    g.font = font(q.s)
    g.fillText(q.s.text, q.x + 5, q.row * LINE + LINE * 0.52, q.w - 10)
  }
  // the sheet is up to four million pixels: read back a band at a time
  const cover = new Uint8Array(SHEET * H), BAND = 256
  for (let y = 0; y < H; y += BAND) {
    yield
    const n = Math.min(BAND, H - y), rgba = g.getImageData(0, y, SHEET, n).data
    for (let i = 0, o = y * SHEET; i < n * SHEET; i++) cover[o + i] = rgba[i * 4 + 3]
  }
  yield
  const tex = new THREE.DataTexture(cover, SHEET, H, THREE.RedFormat, THREE.UnsignedByteType)
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.anisotropy = 8
  tex.needsUpdate = true

  const pos: number[] = [], nor: number[] = [], col: number[] = [], uv: number[] = [], glow: number[] = [], idx: number[] = []
  const solid: [number, number, number, number] = [0.5, (H - 12) / H, 0.5, (H - 12) / H]
  type V = [number, number, number]
  // corners counter-clockwise from the bottom left, site metres (x east, y north, z up)
  const quad = (p: V[], n: V, c: V, t: [number, number, number, number], lit: number) => {
    const k = pos.length / 3
    const u = [[t[0], t[3]], [t[2], t[3]], [t[2], t[1]], [t[0], t[1]]]
    p.forEach((v, i) => { pos.push(v[0], v[2], -v[1]); nor.push(n[0], n[2], -n[1]); col.push(...c); uv.push(u[i][0], u[i][1]); glow.push(lit) })
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3)
  }
  const tone = new Map<string, number>()
  for (const { s } of slots) if (s.raceway) tone.set(`${s.nx.toFixed(3)},${s.z.toFixed(2)}`, s.raceway.seed)
  for (const [i, q] of slots.entries()) {
    if (i % 12 === 11) yield
    const s = q.s
    // along the wall, left to right as read from the street
    const ax = -s.ny, ay = s.nx
    const at = (along: number, out: number, up: number): V => [s.x + ax * along + s.nx * out, s.y + ay * along + s.ny * out, s.z + up]
    const flat: V = [s.nx, s.ny, 0]
    const t: [number, number, number, number] = [q.x / SHEET, (q.row * LINE) / H, (q.x + q.w) / SHEET, ((q.row + 1) * LINE) / H]
    let h = s.letter / 0.72, w = (h * q.w) / LINE
    const fit = Math.min(1, (s.room - 0.3) / w)
    w *= fit; h *= fit
    let board = s.logo?.back ?? BOARDS[Math.floor(frac(s.seed * 29) * BOARDS.length)]
    const dark = board[0] < 0.3
    let ink: V = dark ? (frac(s.seed * 31) > 0.7 ? [0.72, 0.50, 0.16] : [0.78, 0.76, 0.70]) : [0.02, 0.02, 0.022]
    if (s.raceway) {
      const c = BANDS[Math.floor(s.raceway.seed * BANDS.length)].wall
      const l = s.raceway.along - s.raceway.len / 2, e = s.raceway.along + s.raceway.len / 2, d = 0.22, lo = -0.52, hi = 0.52
      quad([at(l, d, lo), at(e, d, lo), at(e, d, hi), at(l, d, hi)], flat, c, solid, 0)
      quad([at(l, 0, hi), at(l, d, hi), at(e, d, hi), at(e, 0, hi)], [0, 0, 1], c, solid, 0)
      quad([at(l, 0, lo), at(e, 0, lo), at(e, d, lo), at(l, d, lo)], [0, 0, -1], c, solid, 0)
      quad([at(e, d, lo), at(e, 0, lo), at(e, 0, hi), at(e, d, hi)], [ax, ay, 0], c, solid, 0)
      quad([at(l, 0, lo), at(l, d, lo), at(l, d, hi), at(l, 0, hi)], [-ax, -ay, 0], c, solid, 0)
      // a thin coping, so the top edge reads against the wall behind
      const cap: V = [c[0] * 0.45, c[1] * 0.45, c[2] * 0.45]
      quad([at(l, d + 0.03, hi - 0.07), at(e, d + 0.03, hi - 0.07), at(e, d + 0.03, hi), at(l, d + 0.03, hi)], flat, cap, solid, 0)
    }
    if (s.channel) {
      // every sign on a building is on the same band, so its palette is the building's
      const inks = BANDS[Math.floor((tone.get(`${s.nx.toFixed(3)},${s.z.toFixed(2)}`) ?? 0) * BANDS.length)].inks
      ink = inks[Math.floor(frac(s.seed * 31) * inks.length)]
    } else if (s.board) {
      const hw = s.room / 2, d = 0.09
      quad([at(-hw, d, -0.35), at(hw, d, -0.35), at(hw, d, 0.35), at(-hw, d, 0.35)], flat, board, solid, 0)
      quad([at(-hw, 0, 0.35), at(-hw, d, 0.35), at(hw, d, 0.35), at(hw, 0, 0.35)], [0, 0, 1], board, solid, 0)
      quad([at(-hw, 0, -0.35), at(hw, 0, -0.35), at(hw, d, -0.35), at(-hw, d, -0.35)], [0, 0, -1], board, solid, 0)
      quad([at(hw, d, -0.35), at(hw, 0, -0.35), at(hw, 0, 0.35), at(hw, d, 0.35)], [ax, ay, 0], board, solid, 0)
      quad([at(-hw, 0, -0.35), at(-hw, d, -0.35), at(-hw, d, 0.35), at(-hw, 0, 0.35)], [-ax, -ay, 0], board, solid, 0)
    } else ink = frac(s.seed * 31) > 0.5 ? [0.025, 0.022, 0.018] : [0.30, 0.20, 0.08]
    const o = s.channel ? 0.27 : s.board ? 0.12 : 0.06
    if (s.logo && logos) {
      const f = s.logo
      let glow = s.channel ? 2.2 : 1.2
      const [lw, lh] = logoSize(f.aspect, s.channel ? 0.84 : LOGO_H, s.room - 0.3)
      let out = o
      const panel = (hw: number, hh: number, from: number, to: number) => {
        quad([at(-hw, to, -hh), at(hw, to, -hh), at(hw, to, hh), at(-hw, to, hh)], flat, board, solid, 0)
        quad([at(-hw, from, hh), at(-hw, to, hh), at(hw, to, hh), at(hw, from, hh)], [0, 0, 1], board, solid, 0)
        quad([at(-hw, from, -hh), at(hw, from, -hh), at(hw, to, -hh), at(-hw, to, -hh)], [0, 0, -1], board, solid, 0)
        quad([at(hw, to, -hh), at(hw, from, -hh), at(hw, from, hh), at(hw, to, hh)], [ax, ay, 0], board, solid, 0)
        quad([at(-hw, from, -hh), at(-hw, to, -hh), at(-hw, to, hh), at(-hw, from, hh)], [-ax, -ay, 0], board, solid, 0)
      }
      if (s.channel) {
        // fixed to the band as it is when it reads there, in a cabinet of its own when it does not
        const wall = BANDS[Math.floor((tone.get(`${s.nx.toFixed(3)},${s.z.toFixed(2)}`) ?? 0) * BANDS.length)].wall
        if (wall[1] > 0.4 ? f.light : f.dark) board = wall
        else { panel(lw / 2 + 0.1, Math.min(0.5, lh / 2 + 0.08), 0.22, 0.34); out = 0.36 }
      } else if (!s.board) {
        // on a wall of any colour: a plate, no bigger than it needs to be
        panel(lw / 2 + 0.12, lh / 2 + 0.1, 0, 0.05)
        out = 0.065
        glow = 0.35
      } else {
        // a mark taller than the lettering's board has one that takes it
        if (lh > 0.6) panel(s.room / 2, lh / 2 + 0.06, 0, 0.1)
      }
      logos.add([at(-lw / 2, out, -lh / 2), at(lw / 2, out, -lh / 2), at(lw / 2, out, lh / 2), at(-lw / 2, out, lh / 2)], flat, board, f, glow)
    } else quad([at(-w / 2, o, -h / 2), at(w / 2, o, -h / 2), at(w / 2, o, h / 2), at(-w / 2, o, h / 2)], flat, ink, t, s.channel ? 2.2 : s.board ? 1 : 0.35)
    if (s.awning) {
      const hw = s.room / 2 + 0.1, top = -0.42, foot = -1.05, out = 1.15
      const c: V = dark ? [board[0] * 2.2 + 0.02, board[1] * 2.2 + 0.02, board[2] * 2.2 + 0.02] : [0.13, 0.02, 0.018]
      const l = Math.hypot(out, top - foot)
      const n: V = [(s.nx * (top - foot)) / l, (s.ny * (top - foot)) / l, out / l]
      const strips = Math.max(2, Math.round((hw * 2) / 0.5))
      for (let i = 0; i < strips; i++) {
        const a = -hw + (2 * hw * i) / strips, b = -hw + (2 * hw * (i + 1)) / strips
        const cc: V = i % 2 && frac(s.seed * 41) > 0.5 ? [0.55, 0.53, 0.48] : c
        quad([at(a, out, foot), at(b, out, foot), at(b, 0.02, top), at(a, 0.02, top)], n, cc, solid, 0.05)
        quad([at(a, out, foot - 0.24), at(b, out, foot - 0.24), at(b, out, foot), at(a, out, foot)], flat, cc, solid, 0.05)
      }
    }
    if (s.blade) {
      // hung at right angles, read by whoever is walking along
      const e = s.room / 2 - 0.2, y0 = -1.0, y1 = -0.5, d0 = 0.25, d1 = 1.25
      const bw = d1 - d0 - 0.12, bh = Math.min(0.34, (bw * LINE) / q.w)
      for (const side of [1, -1]) {
        const n: V = [ax * side, ay * side, 0]
        const off = e + side * 0.03
        const [p, r] = side > 0 ? [d1, d0] : [d0, d1]
        quad([at(off, p, y0), at(off, r, y0), at(off, r, y1), at(off, p, y1)], n, board, solid, 0)
        const m = (d0 + d1) / 2, k = side > 0 ? bw / 2 : -bw / 2, yc = (y0 + y1) / 2
        if (s.logo && logos) {
          const [lw, lh] = logoSize(s.logo.aspect, 0.4, bw), e = side * (lw / 2), d = off + side * 0.012
          logos.add([at(d, m + e, yc - lh / 2), at(d, m - e, yc - lh / 2), at(d, m - e, yc + lh / 2), at(d, m + e, yc + lh / 2)], n, board, s.logo, 0.8)
        } else quad([at(off + side * 0.012, m + k, yc - bh / 2), at(off + side * 0.012, m - k, yc - bh / 2), at(off + side * 0.012, m - k, yc + bh / 2), at(off + side * 0.012, m + k, yc + bh / 2)], n, ink, t, 0.8)
      }
    }
    if (s.board || s.channel) {
      const [lx, ly, lz] = at(0, 1.6, -0.9)
      const warm = frac(s.seed * 5)
      lamps.push({ x: lx, y: lz, z: -ly, r: 13, g: 10.5 + warm, b: 6.5 + warm * 4, range: 9 })
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setAttribute('glow', new THREE.Float32BufferAttribute(glow, 1))
  geo.setIndex(idx)
  const mat = upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, side: THREE.DoubleSide, alphaMap: tex, alphaTest: 0.5 }), 'thing')
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWindowNight = windowUniforms.uWindowNight
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uWindowNight;')
      // one channel, and an edge as sharp as the pixel lets it be at any distance; past the size
      // where strokes thin out under the threshold, a lower one keeps the word a word
      .replace('#include <alphamap_fragment>', `
        float cov = texture2D( alphaMap, vAlphaMapUv ).r;
        vec2 dx = fwidth( vAlphaMapUv ) * vec2( textureSize( alphaMap, 0 ) );
        float thin = clamp( max( dx.x, dx.y ) * 0.12, 0.0, 0.34 );
        diffuseColor.a = cov > 0.5 - thin ? 1.0 : 0.0;`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * uWindowNight * 1.6;')
  }
  mat.customProgramCacheKey = () => 'shopsigns-v1'
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'buildings:signs'
  return { mesh, lamps, drawn: slots.length }
}
