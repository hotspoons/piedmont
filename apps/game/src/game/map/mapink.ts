// What is written and marked on the map: street names, places, objectives, the way's end, the player.
//
// Drawn with a 2D context over the WebGL picture (mapgl.ts), through the same camera. Marks stand upright and
// keep their size; the player's arrow lies on the ground, so it leans with the map.
import { GAME_ICON_BOX, GAME_ICONS, type GameIconName } from '../../ui/gameicons'
import type { Cell, NameAt, PlaceAt } from './mapcells'
import { FAR, eyeDistance, focal, type MapView, type OnScreen, project, toEdge, unproject } from './mapview'

/** a thing worth finding. `pin`: held at the edge of the picture while it is outside it */
export interface MapMark { id: string; x: number; y: number; kind: MarkKind; icon?: GameIconName; label?: string; pin?: boolean }
export type MarkKind = 'objective' | 'other' | 'waypoint' | 'race' | 'thing' | 'yours'
export interface MapMe { x: number; y: number; yaw: number; /** m/s */ speed?: number }

const COLOUR: Record<MarkKind, string> = { objective: '#ffc533', other: '#ffc533', waypoint: '#ff6f91', race: '#ffffff', thing: '#7fd6a2', yours: '#ffffff' }
const INK = '#0f1215'
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
const shapes = new Map<GameIconName, Path2D>()
const shapeOf = (n: GameIconName): Path2D => { let p = shapes.get(n); if (!p) shapes.set(n, (p = new Path2D(GAME_ICONS[n]))); return p }

function glyph(c: Ctx, name: GameIconName, x: number, y: number, size: number, colour: string) {
  c.save()
  c.translate(x - size / 2, y - size / 2)
  c.scale(size / GAME_ICON_BOX, size / GAME_ICON_BOX)
  c.fillStyle = colour
  c.fill(shapeOf(name))
  c.restore()
}

/** a page of taken squares, so that names do not lie over each other */
class Room {
  private readonly taken = new Set<number>()
  private readonly S = 14
  /** claim a box about (x, y) turned by `a`; false when somebody is there */
  claim(x: number, y: number, w: number, h: number, a = 0): boolean {
    const cells: number[] = [], c = Math.cos(a), s = Math.sin(a), S = this.S
    for (let u = -w / 2; ; u = Math.min(w / 2, u + S * 0.8)) {
      for (let v = -h / 2; ; v = Math.min(h / 2, v + S * 0.8)) {
        const k = Math.floor((x + u * c - v * s) / S) + 5000 + (Math.floor((y + u * s + v * c) / S) + 5000) * 10007
        if (this.taken.has(k)) return false
        cells.push(k)
        if (v >= h / 2) break
      }
      if (u >= w / 2) break
    }
    for (const k of cells) this.taken.add(k)
    return true
  }
}

export interface InkInput { view: MapView; me: MapMe | null; marks: MapMark[]; cells: Cell[]; full: boolean; /** the straight line from the end of the road to the waypoint */ dash: [number, number, number, number] | null }

const FONT = '"IBM Plex Sans", system-ui, sans-serif'
const p: OnScreen = { x: 0, y: 0, depth: 0 }, q: OnScreen = { x: 0, y: 0, depth: 0 }

export class MapInk {
  private readonly c: Ctx
  constructor(canvas: OffscreenCanvas | HTMLCanvasElement) { this.c = canvas.getContext('2d') as Ctx }

  draw(o: InkInput, dpr: number): void {
    const { view: v, full } = o, c = this.c, cv = c.canvas, W = Math.max(1, Math.round(v.w * dpr)), H = Math.max(1, Math.round(v.h * dpr))
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H }
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, v.w, v.h)
    const room = new Room()
    const marks = o.marks.map((m) => ({ m, at: { ...project(v, m.x, m.y) } }))
    for (const { at } of marks) if (at.depth > 0) room.claim(at.x, at.y - 8, 26, 30)
    if (o.dash) this.dashes(v, o.dash)
    if (full) this.names(v, o.cells, room)
    this.places(v, o.cells, room, full)
    const order: MarkKind[] = ['yours', 'thing', 'other', 'race', 'objective', 'waypoint']
    marks.sort((a, b) => order.indexOf(a.m.kind) - order.indexOf(b.m.kind))
    for (const { m, at } of marks) this.mark(v, m, at, full, o.me)
    if (o.me) this.arrow(v, o.me, full)
    this.north(v, full)
  }

  private dashes(v: MapView, [ax, ay, bx, by]: [number, number, number, number]) {
    const c = this.c, L = Math.hypot(bx - ax, by - ay), n = Math.min(400, Math.ceil((L * v.scale) / 9))
    if (n < 2) return
    c.fillStyle = COLOUR.waypoint
    for (let i = 0; i <= n; i++) {
      project(v, ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n, 0, p)
      if (p.depth <= 0 || p.x < 0 || p.y < 0 || p.x > v.w || p.y > v.h) continue
      c.globalAlpha = 0.8
      c.beginPath(); c.arc(p.x, p.y, 1.6, 0, 7); c.fill()
    }
    c.globalAlpha = 1
  }

  private names(v: MapView, cells: Cell[], room: Room) {
    const c = this.c, f = focal(v), most = eyeDistance(v) * (1 + (FAR - 1) * 0.45), found: { n: NameAt; x: number; y: number; k: number }[] = []
    for (const cell of cells) for (const n of cell.names) {
      if (n.kind === 'road' && n.rank < 6 && v.scale < 0.22) continue
      if (n.kind === 'road' && n.rank < 8 && v.scale < 0.06) continue
      project(v, n.x, n.y, 0, p)
      if (p.depth <= 0 || p.depth > most || p.x < -20 || p.y < -10 || p.x > v.w + 20 || p.y > v.h + 10) continue
      found.push({ n, x: p.x, y: p.y, k: f / p.depth })
    }
    // the great roads first, and of two alike the one nearer the middle: it moves least as the map does
    found.sort((a, b) => b.n.rank - a.n.rank || a.n.x - b.n.x || a.n.y - b.n.y)
    const said = new Map<string, { x: number; y: number }[]>()
    let drawn = 0
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    for (const { n, x, y, k } of found) {
      if (drawn > 160) break
      const size = n.kind === 'road' ? (n.rank >= 8 ? 12.5 : n.rank >= 6 ? 11.5 : 10.5) : 11
      const others = said.get(n.text)
      if (others?.some((s) => Math.hypot(s.x - x, s.y - y) < 260)) continue
      c.font = `${n.kind === 'water' ? 'italic ' : ''}${n.rank >= 8 ? 600 : 500} ${size}px ${FONT}`
      const w = c.measureText(n.text).width
      let a = 0
      if (n.kind !== 'area' && n.a !== undefined && n.room) {
        project(v, n.x - Math.cos(n.a) * 10 / k, n.y - Math.sin(n.a) * 10 / k, 0, p)
        project(v, n.x + Math.cos(n.a) * 10 / k, n.y + Math.sin(n.a) * 10 / k, 0, q)
        const long = (Math.hypot(q.x - p.x, q.y - p.y) / 20) * n.room * k
        if (long < w * 0.9) continue
        a = Math.atan2(q.y - p.y, q.x - p.x)
        if (a > Math.PI / 2) a -= Math.PI
        else if (a < -Math.PI / 2) a += Math.PI
      } else if (n.room * k < w * 0.8) continue
      if (!room.claim(x, y, w + 8, size + 5, a)) continue
      c.save()
      c.translate(x, y)
      c.rotate(a)
      c.lineWidth = 3
      c.strokeStyle = 'rgb(20 23 26 / 88%)'
      c.fillStyle = n.kind === 'water' ? '#7fb3cf' : n.kind === 'area' ? '#86917f' : n.rank >= 8 ? '#fbfaf5' : '#dadcd8'
      c.strokeText(n.text, 0, 0)
      c.fillText(n.text, 0, 0)
      c.restore()
      drawn++
      if (others) others.push({ x, y })
      else said.set(n.text, [{ x, y }])
    }
  }

  private places(v: MapView, cells: Cell[], room: Room, full: boolean) {
    const at = full ? 0.3 : 0.28
    if (v.scale < at) return
    const c = this.c, found: { p: PlaceAt; x: number; y: number }[] = [], most = eyeDistance(v) * (full ? 2.4 : 2)
    for (const cell of cells) for (const o of cell.places) {
      // the corner shows only what a player might want in passing
      if (!full && o.rank < 4) continue
      if (full && v.scale < 0.7 && o.rank < 5) continue
      project(v, o.x, o.y, 0, p)
      if (p.depth <= 0 || p.depth > most || p.x < 0 || p.y < 0 || p.x > v.w || p.y > v.h) continue
      found.push({ p: o, x: p.x, y: p.y })
    }
    found.sort((a, b) => b.p.rank - a.p.rank || a.p.x - b.p.x)
    const size = full ? 15 : 11, words = full && v.scale > 0.9
    c.textAlign = 'center'
    c.textBaseline = 'top'
    c.font = `500 10.5px ${FONT}`
    let n = 0
    for (const { p: o, x, y } of found) {
      if (++n > (full ? 260 : 14)) break
      if (!room.claim(x, y, size + 6, size + 6)) continue
      if (full) { c.fillStyle = 'rgb(20 23 26 / 80%)'; c.beginPath(); c.arc(x, y, size * 0.72, 0, 7); c.fill() }
      glyph(c, o.icon, x, y, size * (full ? 0.86 : 1), full ? '#c9d2cc' : 'rgb(214 222 216 / 72%)')
      if (words && o.name) {
        const w = Math.min(150, c.measureText(o.name).width)
        if (!room.claim(x, y + size * 0.75 + 8, w, 12)) continue
        c.lineWidth = 3
        c.lineJoin = 'round'
        c.strokeStyle = 'rgb(20 23 26 / 88%)'
        c.fillStyle = '#b8c1bb'
        c.strokeText(o.name, x, y + size * 0.75 + 2, 150)
        c.fillText(o.name, x, y + size * 0.75 + 2, 150)
      }
    }
  }

  private mark(v: MapView, m: MapMark, at: OnScreen, full: boolean, me: MapMe | null) {
    const c = this.c, big = full ? 1.25 : 1, r = (m.kind === 'other' ? 5 : m.icon ? 9 : 7) * big, edge = full ? 26 : 13
    let { x, y } = at, out = false
    if (at.depth <= 0 || x < edge || y < edge || x > v.w - edge || y > v.h - edge) {
      if (!m.pin) { if (at.depth <= 0 || x < -r || y < -r || x > v.w + r || y > v.h + r) return }
      else {
        // which way it lies on the ground, as the picture has the ground turned
        out = true
        project(v, me && !full ? me.x : v.x, me && !full ? me.y : v.y, 0, p)
        const cx = Math.max(edge, Math.min(v.w - edge, p.x)), cy = Math.max(edge, Math.min(v.h - edge, p.y))
        const dx = m.x - (me && !full ? me.x : v.x), dy = m.y - (me && !full ? me.y : v.y)
        const e = at.depth > 0 ? { dx: at.x - cx, dy: at.y - cy } : { dx: dx * Math.sin(v.yaw) - dy * Math.cos(v.yaw), dy: -(dx * Math.cos(v.yaw) + dy * Math.sin(v.yaw)) }
        ;({ x, y } = toEdge(v.w, v.h, edge, cx, cy, e.dx, e.dy))
      }
    }
    const colour = COLOUR[m.kind]
    c.lineWidth = 2
    c.strokeStyle = INK
    c.fillStyle = m.kind === 'other' ? INK : colour
    c.beginPath()
    if (m.kind === 'waypoint' && !out) {
      // a pin that stands on the place itself
      glyph(c, 'p-pin', x, y - 11 * big, 30 * big, INK)
      glyph(c, 'p-pin', x, y - 11 * big, 25 * big, colour)
    } else if (m.kind === 'objective' || m.kind === 'other' || m.kind === 'waypoint') {
      const d = r * 1.15
      c.moveTo(x, y - d); c.lineTo(x + d, y); c.lineTo(x, y + d); c.lineTo(x - d, y); c.closePath()
      c.stroke(); c.fill()
      if (m.kind === 'other') { c.lineWidth = 1.8; c.strokeStyle = colour; c.stroke() }
      else if (!m.icon) { c.fillStyle = INK; c.beginPath(); c.arc(x, y, r * 0.3, 0, 7); c.fill() }
    } else { c.arc(x, y, r, 0, 7); c.stroke(); c.fill() }
    if (m.icon && m.kind !== 'waypoint') glyph(c, m.icon, x, y, r * 1.35, INK)
    if (full && m.label && !out) {
      c.font = `600 12.5px ${FONT}`
      c.textAlign = 'left'
      c.textBaseline = 'middle'
      c.lineWidth = 3.5
      c.lineJoin = 'round'
      c.strokeStyle = 'rgb(15 18 21 / 90%)'
      c.fillStyle = m.kind === 'race' || m.kind === 'yours' ? '#fff' : colour
      const ly = m.kind === 'waypoint' ? y - 13 : y
      c.strokeText(m.label, x + r + 8, ly)
      c.fillText(m.label, x + r + 8, ly)
    }
  }

  private arrow(v: MapView, me: MapMe, full: boolean) {
    project(v, me.x, me.y, 0, p)
    if (p.depth <= 0) return
    const c = this.c, m = p.depth / focal(v), size = (full ? 12 : 10) * m, cos = Math.cos(me.yaw), sin = Math.sin(me.yaw)
    // on the ground, and longer than it is wide: from the side of the eye it is still an arrow
    const pts = [[1.45, 0], [-0.95, 0.88], [-0.42, 0], [-0.95, -0.88]].map(([a, b]) => project(v, me.x + (cos * a - sin * b) * size, me.y + (sin * a + cos * b) * size, 0))
    c.beginPath()
    pts.forEach((s, i) => (i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y)))
    c.closePath()
    c.lineJoin = 'round'
    c.lineWidth = 4.5
    c.strokeStyle = 'rgb(12 14 17 / 85%)'
    c.stroke()
    c.fillStyle = '#fff'
    c.fill()
  }

  private north(v: MapView, full: boolean) {
    if (full) return
    const c = this.c, cx = v.w / 2, cy = v.h / 2
    // north on the ground from the middle, as the picture shows it
    const g = unproject(v, cx, cy), D = eyeDistance(v) * 0.02
    project(v, g.x, g.y, 0, p)
    project(v, g.x, g.y + D, 0, q)
    const e = toEdge(v.w, v.h, 9, cx, cy, q.x - p.x, q.y - p.y)
    // clear of health and breath, which lie on the lower edge
    e.y = Math.min(e.y, v.h - 20)
    c.font = `700 11px ${FONT}`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineWidth = 3
    c.lineJoin = 'round'
    c.strokeStyle = 'rgb(12 14 17 / 85%)'
    c.strokeText('N', e.x, e.y + 0.5)
    c.fillStyle = '#f2f1ea'
    c.fillText('N', e.x, e.y + 0.5)
  }
}
