// DOORS THAT OPEN, and the buildings behind them, for the few that are close enough to walk into.
//
// The town stays as it is drawn: one mesh a cell, solid boxes for the physics. When somebody comes near
// a building with a door (doorplan.ts), that building alone is opened up: the triangles its doorways go
// through are taken out of the cell's mesh and drawn again without the doorway (cut.ts), the piece that
// was in the way becomes the leaf, an empty shell stands behind it (rooms.ts), and its solid boxes give
// way to walls. When they have gone it is all put back. So a hundred thousand buildings cost nothing but
// a line in a list each, and nothing changes in how any of them looks from outside.
//
// docs/dev/interiors.md says how it fits together and what there is to furnish.
import * as THREE from 'three'
import { addStatic, addSurface } from '@apex/engine/physics/terrain'
import type { WorldPhysics } from '../../game/world/physics'
import { footprintBoxes } from '../../game/world/footprintboxes'
import { dryUniforms, setDry, type DryBox } from '../../visuals/dry'
import { chainCompile } from '../../visuals/shading'
import { noSnow } from '../../visuals/settled'
import { windowUniforms } from '../../visuals/windows'
import type { Lamp } from '../../visuals/lightgrid'
import { reflectance } from '../massing'
import { carve, sew, reaches, type CutBox, type Tri, type Vert } from './cut'
import type { Door, GroundAt, Stood } from './doorplan'
import { furnish, type Thing } from './furnish'
import { partsOf } from './things'
import { bodyRing, doorBox, floorAt, flooded, lampSpots, planInterior, roofOf, shellOf, SHELL_GLOW, solidsOf, type Interior, type RoomUse } from './rooms'

type P2 = [number, number]

/** who doors open for (world metres): where they are, how they move, and the room they need */
export interface Visitor {
  x: number; y: number; z: number
  vx: number; vz: number
  /** half as wide as it is, and how high */
  half: number; height: number
  /** drives, and is let into garages and through loading doors */
  vehicle: boolean
}

export interface InteriorsHost {
  ground: GroundAt
  /** is a point inside some building's outline (site metres) */
  inside: (x: number, y: number) => boolean
  street: (x: number, y: number) => P2 | null
  /** the map's places, `kind` as in `shop=bakery`: who is inside an outline decides how a shop is furnished */
  pois?: () => readonly { x: number; y: number; kind: string }[]
  lamps: (key: string, lamps: Lamp[] | null) => void
}

const CELL = 64
/** m: planned from here, opened up from here, and let go beyond here */
const SEE = 70, NEAR = 34, FAR = 55
/** buildings opened up at once */
const MOST = 8
/** plans remembered (some 6 kB each) before those far away are forgotten: they come out the same again */
const PLANS = 600
/** ms a frame for working out where doors are */
const PLAN_MS = 1
/** what falls on the floor under a lamp, in the light grid's units: a street lamp's pool is about 4 */
const ROOM_LUX: Record<RoomUse, number> = { home: 0.7, garage: 0.4, hall: 0.5, shop: 1.2, lobby: 0.8, upstairs: 0.6, office: 1.0 }
/** sections to a door that lifts */
const SECTIONS = 4

interface Entry { stood: Stood; cell: THREE.Group; x0: number; y0: number; x1: number; y1: number; plan?: Interior | null; up?: Opened }
interface Leaf { mesh: THREE.Object3D; /** 0 hinge, −1/1 the half it is, or the section's middle over the threshold */ part: number }
interface Hung { door: Door; room: number; leaves: Leaf[]; /** 0 shut … 1 open */ t: number; hold: number; collider: ReturnType<typeof addStatic> | null }
interface Cut { index: THREE.BufferAttribute; at: number[]; was: number[] }
interface Opened { e: Entry; it: Interior; group: THREE.Group; shell: THREE.Mesh; /** the storey whose lamps are lit */ level: number; /** what its roof keeps the rain off */ dry: DryBox[]; doors: Hung[]; cuts: Cut[]; physics: WorldPhysics | null; bodies: ReturnType<typeof addStatic>[]; /** what stands in it; absent until it has been furnished */ things?: Thing[]; furniture?: THREE.Mesh }

const uniforms = { uRoomLight: { value: 0.1 }, uDayOutside: { value: new THREE.Color(0.9, 1.0, 1.1) } }

/** what a floor is laid with, as a shade over its colour. It fades to plain where a board is less than a pixel or two */
const FLOOR = `
float roomHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float roomNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(roomHash(i), roomHash(i + vec2(1.0, 0.0)), f.x), mix(roomHash(i + vec2(0.0, 1.0)), roomHash(i + 1.0), f.x), f.y); }
/** 1 on a line at every whole number, as wide as half on each side, and never thinner than a pixel without fading */
float roomLine(float x, float wide) { float w = fwidth(x) + 1e-5, d = abs(fract(x + 0.5) - 0.5); return (1.0 - smoothstep(wide, wide + w, d)) * clamp(wide * 3.0 / w, 0.0, 1.0); }
vec3 roomFloor(float kind, vec2 p) {
  float px = max(fwidth(p.x), fwidth(p.y));
  if (kind < 1.5) {
    float row = floor(p.y / 0.125), u = p.x / 1.35 + roomHash(vec2(row, 3.0));
    float tone = roomHash(vec2(row, floor(u))), grain = roomNoise(vec2(p.x * 3.0 + tone * 40.0, p.y * 90.0));
    float near = 1.0 - smoothstep(0.03, 0.12, px);
    return vec3(1.0 + near * ((tone - 0.5) * 0.34 + (grain - 0.5) * 0.16)) * (1.0 - 0.5 * near * max(roomLine(p.y / 0.125, 0.012), roomLine(u, 0.0015)));
  }
  if (kind < 2.5) {
    vec2 q = p / 0.45;
    float near = 1.0 - smoothstep(0.1, 0.4, px);
    return vec3(1.0 + near * (roomHash(floor(q)) - 0.5) * 0.10) * (1.0 - 0.28 * max(roomLine(q.x, 0.008), roomLine(q.y, 0.008)));
  }
  if (kind < 3.5) return vec3(1.0 + (1.0 - smoothstep(0.004, 0.02, px)) * (roomNoise(p * 160.0) - 0.5) * 0.4 + (roomNoise(p * 1.7) - 0.5) * 0.08);
  return vec3(0.92 + 0.16 * roomNoise(p * 0.9) + 0.06 * (roomNoise(p * 7.0) - 0.5)) * (1.0 - 0.35 * max(roomLine(p.x / 3.0, 0.0015), roomLine(p.y / 3.0, 0.0015)));
}`

/** plain paint, with a little light of its own: nothing in here has the sky to light it */
function shellMaterial(outside: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 })
  chainCompile(mat, (shader) => {
    if (!outside) noSnow(shader)
    shader.uniforms.uRoomLight = uniforms.uRoomLight
    shader.uniforms.uDayOutside = uniforms.uDayOutside
    shader.uniforms.uWindowNight = windowUniforms.uWindowNight
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow;\nattribute vec2 laid;\nvarying float vGlow;\nvarying vec2 vLaid;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;\nvLaid = laid;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRoomLight;\nuniform vec3 uDayOutside;\nuniform float uWindowNight;\nvarying float vGlow;\nvarying vec2 vLaid;' + FLOOR)
      .replace('#include <color_fragment>', '#include <color_fragment>\nif (vGlow < -0.5) diffuseColor.rgb *= roomFloor(-vGlow, vLaid);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (vGlow > 1.5) totalEmissiveRadiance += vec3(1.0, 0.93, 0.80) * mix(0.6, 1.2, uWindowNight);
        else if (vGlow > 0.5) totalEmissiveRadiance += uDayOutside * mix(0.55, 0.02, uWindowNight);
        else totalEmissiveRadiance += diffuseColor.rgb * uRoomLight;`)
  }, outside ? 'interior-front' : 'interior-shell')
  return mat
}

function shellMesh(tris: readonly Tri[], mat: THREE.Material): THREE.Mesh {
  const n = tris.length * 3, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), glow = new Float32Array(n), laid = new Float32Array(n * 2)
  let i = 0
  for (const t of tris) for (const v of t) { pos.set(v.slice(0, 3), i * 3); col.set(v.slice(3, 6), i * 3); laid[i * 2] = v[SHELL_GLOW + 1] ?? 0; laid[i * 2 + 1] = v[SHELL_GLOW + 2] ?? 0; glow[i++] = v[SHELL_GLOW] }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.setAttribute('glow', new THREE.BufferAttribute(glow, 1))
  g.setAttribute('laid', new THREE.BufferAttribute(laid, 2))
  g.computeVertexNormals()
  return new THREE.Mesh(g, mat)
}

/** all the furniture of a building as one mesh, in the shell's own paint: one draw */
export function thingsMesh(things: readonly Thing[], mat: THREE.Material): THREE.Mesh {
  const all = things.map((t) => partsOf(t.what, t.w, t.d, t.h, t.seed)), n = all.reduce((s, p) => s + p.length, 0) * 30
  const pos = new Float32Array(n * 3), norm = new Float32Array(n * 3), col = new Float32Array(n * 3)
  let i = 0
  for (const [k, t] of things.entries()) {
    const fx = Math.sin(t.yaw), fy = Math.cos(t.yaw)
    for (const p of all[k]) {
      const c = p.colour.map(reflectance)
      const quad = (q: [number, number, number][], nu: number, nv: number, nz: number) => {
        for (const j of [0, 1, 2, 0, 2, 3]) {
          const [u, v, z] = q[j]
          pos[i] = t.at[0] + fy * u + fx * v; pos[i + 1] = t.z + z; pos[i + 2] = -(t.at[1] - fx * u + fy * v)
          norm[i] = fy * nu + fx * nv; norm[i + 1] = nz; norm[i + 2] = -(-fx * nu + fy * nv)
          col[i] = c[0]; col[i + 1] = c[1]; col[i + 2] = c[2]
          i += 3
        }
      }
      const { u0, u1, v0, v1, z0, z1 } = p
      // seen from outside each is anticlockwise; the underside is never seen
      quad([[u0, v1, z1], [u1, v1, z1], [u1, v0, z1], [u0, v0, z1]].map((q) => q as [number, number, number]).reverse(), 0, 0, 1)
      quad([[u0, v1, z0], [u0, v1, z1], [u1, v1, z1], [u1, v1, z0]], 0, 1, 0)
      quad([[u1, v0, z0], [u1, v0, z1], [u0, v0, z1], [u0, v0, z0]], 0, -1, 0)
      quad([[u1, v1, z0], [u1, v1, z1], [u1, v0, z1], [u1, v0, z0]], 1, 0, 0)
      quad([[u0, v0, z0], [u0, v0, z1], [u0, v1, z1], [u0, v1, z0]], -1, 0, 0)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(norm, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(n), 1))
  g.setAttribute('laid', new THREE.BufferAttribute(new Float32Array(n * 2), 2))
  const m = new THREE.Mesh(g, mat)
  m.name = 'interior:things'
  m.receiveShadow = true
  return m
}

/** a mesh out of cut triangles, drawn with what the mesh they came from is drawn with */
function meshLike(src: THREE.Mesh, tris: readonly Tri[], layout: Layout): THREE.Mesh {
  const g = new THREE.BufferGeometry(), n = tris.length * 3
  let o = 0
  for (const { name, size } of layout) {
    const a = new Float32Array(n * size)
    let i = 0
    for (const t of tris) for (const v of t) { for (let k = 0; k < size; k++) a[i * size + k] = v[o + k]; i++ }
    g.setAttribute(name, new THREE.BufferAttribute(a, size))
    o += size
  }
  const m = new THREE.Mesh(g, src.material)
  m.castShadow = src.castShadow
  m.receiveShadow = src.receiveShadow
  m.customDepthMaterial = src.customDepthMaterial
  return m
}

type Layout = { name: string; size: number }[]
const layoutOf = (g: THREE.BufferGeometry): Layout => {
  const l = Object.entries(g.attributes).map(([name, a]) => ({ name, size: a.itemSize }))
  return [...l.filter((q) => q.name === 'position'), ...l.filter((q) => q.name !== 'position')]
}

const ease = (t: number) => t * t * (3 - 2 * t)
const M1 = new THREE.Matrix4(), M2 = new THREE.Matrix4(), AXIS = new THREE.Vector3()

export class Interiors {
  readonly root = new THREE.Group()
  /** for a probe: buildings known, planned, opened up, and what the last opening cost, ms */
  readonly stats = { known: 0, planned: 0, open: 0, ms: 0, worst: 0 }
  on = true
  private readonly grid = new Map<string, Entry[]>()
  private readonly up = new Set<Entry>()
  private readonly plans = new Set<Entry>()
  private readonly mat = shellMaterial(false)
  /** the frames and steps of the doors nobody drew: it snows on those */
  private readonly porch = shellMaterial(true)
  private readonly h: InteriorsHost
  private looked = { x: Infinity, z: Infinity, t: 0 }
  private near: { e: Entry; d: number }[] = []

  constructor(h: InteriorsHost) {
    this.h = h
    // the shadow and layer rules go by name, and these are buildings
    this.root.name = 'buildings'
  }

  /** a cell has been drawn: `list` is what stands in it */
  addCell(cell: THREE.Group, list: readonly Stood[]): void {
    for (const stood of list) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const [x, y] of stood.mass.ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
      const e: Entry = { stood, cell, x0, y0, x1, y1 }
      for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
        const k = `${i},${j}`, l = this.grid.get(k)
        if (l) l.push(e); else this.grid.set(k, [e])
      }
      this.stats.known++
    }
    this.looked.x = Infinity
  }
  /** the cell goes: whatever is open in it is shut first, its triangles back in the mesh they came from */
  removeCell(cell: THREE.Group): void {
    const mine = new Set<Entry>()
    for (const [k, l] of this.grid) {
      if (!l.some((e) => e.cell === cell)) continue
      const left = l.filter((e) => e.cell !== cell || !mine.add(e))
      if (left.length) this.grid.set(k, left); else this.grid.delete(k)
    }
    for (const e of mine) { if (e.up) this.close(e); this.plans.delete(e) }
    this.stats.known -= mine.size
    this.near = this.near.filter((q) => !mine.has(q.e))
    this.looked.x = Infinity
  }

  /** the building a point is in, if it is one that can be walked into: site metres */
  at(x: number, y: number): Interior | null {
    for (const e of this.grid.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      if (x < e.x0 || x > e.x1 || y < e.y0 || y > e.y1) continue
      const it = this.planOf(e)
      if (it?.rooms.some((r) => insideRing(r.ring, x, y))) return it
    }
    return null
  }

  /** the ground floor under a point, m, where somebody could stand on one: over the ground a house is raised on. Site metres */
  floorAt(x: number, y: number): number | null {
    const r = this.roomAt(x, y) ? this.at(x, y)?.rooms.find((q) => !q.level && insideRing(q.ring, x, y)) : undefined
    return r ? floorAt(r, x, y) : null
  }

  /** is there a room to stand in here now: one whose building is opened up. Site metres */
  roomAt(x: number, y: number): boolean {
    for (const e of this.up) if (e.plan!.rooms.some((r) => insideRing(r.ring, x, y))) return true
    return false
  }

  /** a lift within reach of somebody standing at height `z`: how far its doors are, and where it goes. Site metres */
  liftNear(x: number, y: number, z: number, reach: number): { d: number; up: boolean; to: { at: P2; yaw: number; z: number } } | null {
    for (const e of this.up) {
      const it = e.plan!, l = it.lift
      if (!l) continue
      const far = (p: P2) => Math.hypot(p[0] - x, p[1] - y), step = (d: { at: P2; yaw: number }): P2 => [d.at[0] + Math.sin(d.yaw) * 1.3, d.at[1] + Math.cos(d.yaw) * 1.3]
      const floors = it.rooms.filter((r) => r.holes.includes(l.core)), low = floors.find((r) => !r.level)
      if (Math.abs(z - l.roof.z) < 1 && far(l.roof.at) <= reach && low) return { d: far(l.roof.at), up: false, to: { at: step(l), yaw: l.yaw, z: low.floor } }
      if (far(l.at) <= reach && floors.some((r) => Math.abs(z - r.floor) < 1)) return { d: far(l.at), up: true, to: { at: step(l.roof), yaw: l.roof.yaw, z: l.roof.z } }
    }
    return null
  }

  /** the nearest doors to a point, nearest first (site metres): for a level, a probe or the editor */
  doorsNear(x: number, y: number, reach = 60): { door: Door; d: number; open: number; interior: Interior }[] {
    const out: { door: Door; d: number; open: number; interior: Interior }[] = []
    for (const e of this.within(x, y, reach)) for (const [i, door] of (this.planOf(e)?.doors ?? []).entries()) {
      const d = Math.hypot(door.at[0] - x, door.at[1] - y)
      if (d <= reach) out.push({ door, d, open: e.up?.doors[i]?.t ?? 0, interior: e.plan! })
    }
    return out.sort((a, b) => a.d - b.d)
  }

  /** put everything back as it was drawn: before the walls are painted another colour, or the physics goes */
  reset(): void {
    for (const e of [...this.up]) this.close(e)
    setDry([])
    dryUniforms.uIndoors.value = 0
    this.looked.x = Infinity
  }

  /**
   * Once a frame. `who` comes to the doors, and the buildings opened up are the ones near them; `things`
   * stand about (cars left in a garage), and no door shuts on one; `others` go through what is open and
   * have doors opened for them, but no building is opened up on their account.
   */
  update(dt: number, who: Visitor | null, things: readonly { x: number; z: number }[], physics: WorldPhysics | null, others: readonly Visitor[] = []): void {
    if (!this.on || !who) { if (this.up.size) this.reset(); return }
    uniforms.uRoomLight.value = 0.10 - 0.05 * windowUniforms.uWindowNight.value
    const x = who.x, y = -who.z
    this.looked.t += dt
    if (this.looked.t > 0.5 || Math.hypot(this.looked.x - who.x, this.looked.z - who.z) > 4) {
      this.looked = { x: who.x, z: who.z, t: 0 }
      // a little ahead of somebody who is moving
      const ax = x + who.vx * 1.2, ay = y - who.vz * 1.2
      this.near = [...this.within(ax, ay, SEE)].map((e) => ({ e, d: apart(e, x, y) })).sort((a, b) => a.d - b.d)
      setDry(this.near.flatMap((q) => q.e.up?.dry ?? []))
      if (this.plans.size > PLANS) for (const e of this.plans) if (!e.up && apart(e, x, y) > SEE * 2) { e.plan = undefined; this.plans.delete(e) }
    }
    // nearest first, and a little a frame: plan for a millisecond, or open one building up. A building at
    // hand does not wait for the plans of those across the street
    const t0 = performance.now()
    const next = this.near.findIndex((q) => q.e.plan === undefined)
    const want = this.near.filter((q) => q.e.plan && (q.d < NEAR || q.e.up)).slice(0, MOST)
    const fresh = want.find((q) => !q.e.up)
    if (next >= 0 && !(fresh && fresh.d <= this.near[next].d)) {
      for (let i = next; i < this.near.length && performance.now() - t0 < PLAN_MS; i++) this.planOf(this.near[i].e)
    } else {
      if (fresh) {
        this.open(fresh.e, physics)
        this.stats.ms = performance.now() - t0
        this.stats.worst = Math.max(this.stats.worst, this.stats.ms)
      } else {
        const bare = want.find((q) => !q.e.up!.things)
        if (bare) this.furnish(bare.e.up!)
      }
      const keep = new Set(want.map((q) => q.e))
      // a building with something standing in it stays open: shut, its solid boxes would be round a car
      const kept = (e: Entry) => things.some((q) => q.x > e.x0 && q.x < e.x1 && -q.z > e.y0 && -q.z < e.y1)
      for (const e of this.up) if (apart(e, x, y) > (keep.has(e) ? FAR : NEAR) && !kept(e)) { this.close(e); break }
    }
    let indoors = 0
    for (const e of this.up) {
      const o = e.up!
      if (o.physics !== physics) this.solid(o, physics)
      const inside = x > e.x0 && x < e.x1 && y > e.y0 && y < e.y1
      // (not on its roof)
      if (inside && o.it.rooms.some((r) => who.y < r.ceiling && insideRing(r.ring, x, y))) indoors = 1
      const level = inside ? o.it.rooms.reduce((l, r) => (who.y + 0.7 > r.floor ? Math.max(l, r.level) : l), 0) : 0
      if (level !== o.level) { o.level = level; this.light(o) }
      let any = inside
      for (const d of o.doors) {
        this.move(o, d, dt, who, things, others)
        any ||= d.t > 0
      }
      o.shell.visible = any
      if (o.furniture) o.furniture.visible = any
    }
    dryUniforms.uIndoors.value = indoors
    this.stats.open = this.up.size
  }

  private *within(x: number, y: number, r: number): Generator<Entry> {
    const seen = new Set<Entry>()
    for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++) for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (const e of this.grid.get(`${i},${j}`) ?? []) if (!seen.has(e)) { seen.add(e); if (apart(e, x, y) <= r) yield e }
    }
  }

  private planOf(e: Entry): Interior | null {
    if (e.plan !== undefined) return e.plan
    const m = e.stood.mass.ring
    // asked here and not when the cell was drawn: a cell is thousands
    let cx = 0, cy = 0
    for (const p of m) { cx += p[0] / m.length; cy += p[1] / m.length }
    e.stood.street ??= e.stood.house?.street ?? this.h.street(cx, cy)
    this.stats.planned++
    this.plans.add(e)
    return (e.plan = planInterior(e.stood, this.h.ground, this.h.inside))
  }

  // ---- opening a building up -----------------------------------------------------------------------

  private open(e: Entry, physics: WorldPhysics | null): void {
    if (flooded(e.plan!, this.h.ground)) { e.plan = planInterior(e.stood, this.h.ground, this.h.inside); if (!e.plan) return }
    const it = e.plan!, group = new THREE.Group(), cuts: Cut[] = []
    group.name = 'interior'
    const doors: Hung[] = it.doors.map((door) => ({ door, room: door.room, leaves: [], t: 0, hold: 0, collider: null }))
    const find = (name: string) => e.cell.children.find((c) => c.name === name) as THREE.Mesh | undefined
    const wall = find('buildings:massing'), trim = find('buildings:dressing')
    // the wall gives way behind every door; the drawn door in front of it is lifted off whole
    const wallCut = wall && this.cut(wall, it.doors.map((d) => doorBox(d, 0.3, 0.3)), cuts, true)
    const trimCut = trim && it.doors.some((d) => d.drawn) ? this.cut(trim, it.doors.map((d) => doorBox(d, 0.12, 0.02)), cuts, false) : undefined
    for (const c of [wallCut, trimCut]) if (c?.rest.length) group.add(meshLike(c.src, c.rest, c.layout))
    for (const [i, d] of doors.entries()) {
      const from = d.door.drawn && trimCut?.taken[i].length ? trimCut : wallCut
      this.hang(d, from ? { src: from.src, layout: from.layout, tris: from.taken[i] } : null, group)
      this.place(it, d)
    }
    const s = shellOf(it, this.h.ground)
    const shell = shellMesh([...s.faces, ...s.floors], this.mat)
    shell.name = 'interior:shell'
    shell.receiveShadow = true
    shell.visible = false
    group.add(shell)
    // a door nobody drew shows its frame and its steps while it is shut
    if (s.front.length) {
      const front = shellMesh(s.front, this.porch)
      front.name = 'interior:front'
      front.castShadow = front.receiveShadow = true
      group.add(front)
    }
    this.root.add(group)
    group.updateMatrixWorld(true)
    e.up = { e, it, group, shell, level: 0, dry: dryBoxes(e.stood), doors, cuts, physics: null, bodies: [] }
    this.up.add(e)
    this.solid(e.up, physics)
    this.light(e.up)
  }

  /** The lamps of the storey somebody is on: light goes through floors here, and each would light the one under it. */
  private light(o: Opened): void {
    this.h.lamps(`rooms:${o.it.id}`, o.it.rooms.filter((r) => r.level === o.level).flatMap((r) => {
      // hung under the ceiling and shining down, so that the ceiling beside one is not burnt out
      const z = Math.max(r.floor + 1.8, r.ceiling - 0.25), h = z - r.floor, k = Math.min(45, ROOM_LUX[r.use] * h * h)
      return lampSpots(r).slice(0, 24).map((p) => ({ x: p[0], y: z, z: -p[1], r: k, g: k * 0.86, b: k * 0.66, range: Math.max(7, h * 2.6), dx: 0, dy: -1, dz: 0, cosInner: 0.8, cosOuter: 0.04 }))
    }))
  }

  private furnish(o: Opened): void {
    const m = o.e.stood.mass, p = m.ring[0], seed = Math.abs(p[0] * 0.731 + p[1] * 1.377) % 1000
    o.things = furnish(o.it, seed, { kinds: this.h.pois?.().filter((q) => insideRing(m.ring, q.x, q.y)).map((q) => q.kind), storeys: m.height > 5.2 ? 2 : 1 })
    if (o.things.length) {
      o.furniture = thingsMesh(o.things, this.mat)
      o.furniture.visible = o.shell.visible
      o.group.add(o.furniture)
      o.furniture.updateMatrixWorld(true)
    }
    if (o.physics) this.stand(o, o.physics)
  }

  /** what the furniture is to walk into: a box each */
  private stand(o: Opened, physics: WorldPhysics): void {
    for (const t of o.things ?? []) if (t.solid) {
      const s = Math.sin(t.yaw), c = Math.cos(t.yaw)
      o.bodies.push(addStatic(physics.phys, { kind: 'box', x: t.at[0] + (s * t.d) / 2, y: t.z + t.h / 2, z: -(t.at[1] + (c * t.d) / 2), size: [t.w / 2, t.h / 2, t.d / 2], yaw: Math.atan2(s, -c), layer: 'structure', events: true }))
    }
  }

  private close(e: Entry): void {
    const o = e.up
    if (!o) return
    for (const c of o.cuts) {
      const a = c.index.array as Uint32Array
      c.at.forEach((t, i) => { for (let k = 0; k < 3; k++) a[t + k] = c.was[i * 3 + k]; c.index.addUpdateRange(t, 3) })
      c.index.needsUpdate = true
    }
    this.unsolid(o)
    this.root.remove(o.group)
    o.group.traverse((m) => { if ((m as THREE.Mesh).isMesh) (m as THREE.Mesh).geometry.dispose() })
    this.h.lamps(`rooms:${o.it.id}`, null)
    e.up = undefined
    this.up.delete(e)
  }

  /**
   * Take the triangles that reach into these boxes out of a cell's mesh, and split them there. The mesh
   * keeps its vertices: only its index forgets them, until `close` puts them back.
   */
  private cut(src: THREE.Mesh, boxes: CutBox[], cuts: Cut[], walls: boolean): { src: THREE.Mesh; layout: Layout; rest: Tri[]; taken: Tri[][] } {
    const g = src.geometry, layout = layoutOf(g), index = g.index!, ix = index.array as Uint32Array
    const pos = g.getAttribute('position').array as Float32Array, norm = g.getAttribute('normal')?.array as Float32Array | undefined
    const pane = g.getAttribute('pane')?.array as Float32Array | undefined
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
    for (const b of boxes) { const r = Math.hypot(b.hw, b.hd); x0 = Math.min(x0, b.x - r); x1 = Math.max(x1, b.x + r); z0 = Math.min(z0, b.z - r); z1 = Math.max(z1, b.z + r) }
    const px = (i: number, k: number) => pos[i * 3 + k]
    const at: number[] = [], was: number[] = [], tris: Tri[] = []
    const vert = (i: number): Vert => {
      const v: number[] = []
      for (const { name, size } of layout) { const a = g.getAttribute(name).array; for (let k = 0; k < size; k++) v.push(a[i * size + k]) }
      return v
    }
    /** the edges of what is cut, by where they are: whoever shares one is sewn to it */
    const edges = new Set<string>(), beside: number[] = []
    const edge = (i: number, j: number) => { const k = (n: number) => `${Math.round(px(n, 0) * 1e3)},${Math.round(px(n, 1) * 1e3)},${Math.round(px(n, 2) * 1e3)}`, p = k(i), q = k(j); return p < q ? `${p}|${q}` : `${q}|${p}` }
    const take = (t: number) => { const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]]; at.push(t); was.push(a, b, c); tris.push([vert(a), vert(b), vert(c)]) }
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t], b = ix[t + 1], c = ix[t + 2], ax = pos[a * 3], bx = pos[b * 3], cx = pos[c * 3]
      if ((ax < x0 && bx < x0 && cx < x0) || (ax > x1 && bx > x1 && cx > x1)) continue
      const az = pos[a * 3 + 2], bz = pos[b * 3 + 2], cz = pos[c * 3 + 2]
      if ((az < z0 && bz < z0 && cz < z0) || (az > z1 && bz > z1 && cz > z1) || a === b) continue
      // of the dressing, only a door's own joinery (kinds 3 and 4 in dressingdraw.ts)
      if (!walls && !(pane && (pane[a * 4 + 3] === 3 || pane[a * 4 + 3] === 4))) continue
      // of the massing, only the wall it is in: not the walk in front of it, nor a neighbour's roof
      const hit = boxes.some((q) => (!walls || !norm || Math.abs(norm[a * 3] * q.nx + norm[a * 3 + 2] * q.nz) > 0.9) && reaches(q, px, a, b, c))
      if (!hit) { if (walls) beside.push(t); continue }
      take(t)
      if (walls) edges.add(edge(a, b)).add(edge(b, c)).add(edge(c, a))
    }
    for (const t of beside) if (edges.has(edge(ix[t], ix[t + 1])) || edges.has(edge(ix[t + 1], ix[t + 2])) || edges.has(edge(ix[t + 2], ix[t]))) take(t)
    for (const t of at) { ix[t] = ix[t + 1] = ix[t + 2] = 0; index.addUpdateRange(t, 3) }
    if (at.length) { index.needsUpdate = true; cuts.push({ index, at, was }) }
    const { rest, taken } = carve(tris, boxes)
    return { src, layout, rest: walls ? sew(rest, tris) : rest, taken }
  }

  /** the leaf, or its halves or sections: the front of it is what was cut out, over a plain slab */
  private hang(d: Hung, from: { src: THREE.Mesh; layout: Layout; tris: Tri[] } | null, group: THREE.Group): void {
    const door = d.door, whole = doorBox(door, 0.3, 0.3)
    const parts: { part: number; box: CutBox }[] = []
    if (door.kind === 'hinge') parts.push({ part: 0, box: whole })
    else if (door.kind === 'slide') for (const s of [-1, 1]) {
      const [ax, az] = [-whole.nz, whole.nx]
      parts.push({ part: s, box: { ...whole, x: whole.x + (ax * s * whole.hw) / 2, z: whole.z + (az * s * whole.hw) / 2, hw: whole.hw / 2 } })
    } else for (let i = 0; i < SECTIONS; i++) {
      const hh = whole.hh / SECTIONS
      parts.push({ part: (2 * i + 1) * hh, box: { ...whole, y: door.z + (2 * i + 1) * hh, hh } })
    }
    const colour = (door.tint ?? [0.5, 0.5, 0.5]).map(reflectance)
    for (const { part, box } of parts) {
      const leaf = new THREE.Group()
      leaf.matrixAutoUpdate = false
      if (from) { const front = carve(from.tris, [box]).taken[0]; if (front.length) leaf.add(meshLike(from.src, front, from.layout)) }
      const slab = shellMesh(slabOf(box, -0.05, door.drawn ? 0.02 : -0.006, colour), this.mat)
      slab.castShadow = from?.src.castShadow ?? true
      leaf.add(slab)
      group.add(leaf)
      d.leaves.push({ mesh: leaf, part })
    }
  }

  // ---- opening and shutting -----------------------------------------------------------------------

  private move(o: Opened, d: Hung, dt: number, who: Visitor, things: readonly { x: number; z: number }[], others: readonly Visitor[]): void {
    const door = d.door
    const room = o.it.rooms[d.room]?.ring ?? null
    // somebody who stands talking on the step does not hold the door open
    const want = wants(door, who, room) || others.some((q) => Math.hypot(q.vx, q.vz) > 0.3 && wants(door, q, room))
    if (want) d.hold = 1.2
    else {
      d.hold -= dt
      // nothing is shut on whatever stands in the way
      if (d.t > 0 && [things, others].flat().some((q) => { const [u, v] = facing(door, q.x, -q.z); return Math.abs(u) < door.w / 2 + 0.8 && Math.abs(v) < 2.6 })) d.hold = 0.4
    }
    const to = d.hold > 0 ? 1 : 0, was = d.t
    const rate = door.kind === 'lift' ? 0.62 : door.kind === 'slide' ? 1.5 : 1.9
    d.t = to ? Math.min(1, d.t + dt * rate) : Math.max(0, d.t - dt * rate * 0.7)
    if (d.t !== was) this.place(o.it, d)
    const solid = d.t < 0.45
    if (d.collider && d.collider.isEnabled() !== solid) d.collider.setEnabled(solid)
  }

  private place(it: Interior, d: Hung): void {
    const door = d.door, n = [Math.sin(door.yaw), Math.cos(door.yaw)], along = [-Math.cos(door.yaw), Math.sin(door.yaw)], t = ease(d.t)
    const X = door.at[0], Z = -door.at[1]
    for (const l of d.leaves) {
      const m = l.mesh.matrix
      if (door.kind === 'hinge') {
        // about the jamb it is hung from, into the room
        const u = -door.w / 2 + 0.03, px = X + along[0] * u, pz = Z - along[1] * u
        m.makeTranslation(px, 0, pz).multiply(M1.makeRotationY(t * 1.5)).multiply(M2.makeTranslation(-px, 0, -pz))
      } else if (door.kind === 'slide') {
        // the halves are numbered the way the wall is cut, which runs against `along`
        const s = l.part * (door.w / 2 - 0.05) * t, back = Math.min(1, d.t * 8) * 0.07
        m.makeTranslation(-along[0] * s - n[0] * back, 0, along[1] * s + n[1] * back)
      } else {
        // up its track, round the bend at the head, and back under the ceiling
        const head = Math.max(0.08, Math.min(0.24, (it.rooms[d.room]?.ceiling ?? door.z + door.h + 0.3) - door.z - door.h - 0.05))
        const s = l.part + t * (door.h + 0.12), over = s - door.h, a = Math.min(1, Math.max(0, over / 0.36)) * (Math.PI / 2)
        const y = door.z + (over <= 0 ? s : door.h + head * Math.sin(a))
        const back = Math.min(1, t * 10) * 0.06 + (over <= 0 ? 0 : over < 0.36 ? 0.24 * (1 - Math.cos(a)) : 0.24 + over - 0.36)
        const y0 = door.z + l.part
        m.makeTranslation(X - n[0] * back, y, Z + n[1] * back)
          .multiply(M1.makeRotationAxis(AXIS.set(along[0], 0, -along[1]), a))
          .multiply(M2.makeTranslation(-X, -y0, -Z))
      }
      l.mesh.matrixWorldNeedsUpdate = true
    }
  }

  // ---- what is solid ------------------------------------------------------------------------------

  private solid(o: Opened, physics: WorldPhysics | null): void {
    this.unsolid(o)
    o.physics = physics
    if (!physics) return
    physics.hollow(o.e.stood.mass.ring, true)
    for (const s of solidsOf(o.e.stood, o.it)) {
      o.bodies.push(addStatic(physics.phys, { kind: 'box', x: s.x, y: (s.z0 + s.z1) / 2, z: -s.y, size: [s.hx, (s.z1 - s.z0) / 2, s.hy], yaw: s.yaw, layer: 'structure', events: true }))
    }
    // the floors, in site metres as the engine wants them
    const { floors, slopes } = shellOf(o.it, this.h.ground), v = [...floors, ...slopes].flat()
    const floor = addSurface(physics.phys, Float32Array.from(v.flatMap((q) => [q[0], -q[2], q[1]])), Uint32Array.from(v.keys()), { layer: 'track', flags: 0 })
    if (floor) o.bodies.push(floor)
    this.stand(o, physics)
    for (const d of o.doors) {
      const b = doorBox(d.door, 0.02, 0.05)
      d.collider = addStatic(physics.phys, { kind: 'box', x: b.x, y: b.y, z: b.z, size: [b.hw, b.hh, 0.05], yaw: Math.atan2(b.nx, b.nz), layer: 'structure', events: true })
      d.collider.setEnabled(d.t < 0.45)
      o.bodies.push(d.collider)
    }
  }

  private unsolid(o: Opened): void {
    const p = o.physics
    if (p) {
      for (const c of o.bodies) { const b = c.parent(); if (b) p.phys.world.removeRigidBody(b) }
      p.hollow(o.e.stood.mass.ring, false)
    }
    o.bodies = []
    o.physics = null
    for (const d of o.doors) d.collider = null
  }
}

/** a point in a door's own frame: along it, and out of it */
function facing(d: Door, x: number, y: number): [number, number] {
  const s = Math.sin(d.yaw), c = Math.cos(d.yaw), dx = x - d.at[0], dy = y - d.at[1]
  return [-c * dx + s * dy, s * dx + c * dy]
}

/** Does it open for them? They have to fit, and to be coming to it, not going by. */
export function wants(d: Door, who: Visitor, room: P2[] | null): boolean {
  const [u, v] = facing(d, who.x, -who.z)
  if (Math.abs(who.y - d.z) > 2.2 || who.half * 2 > d.w - 0.04 || who.height > d.h + 0.15) return false
  if (Math.abs(u) < d.w / 2 + 0.3 && Math.abs(v) < 1.4 + (who.vehicle ? 1.6 : 0)) return true
  if (!who.vehicle || d.kind !== 'lift') {
    if (Math.hypot(u, v) > 2.8) return false
    // a garage is shut to somebody walking past, and opens to somebody who is in it
    return d.kind !== 'lift' || (!!room && insideRing(room, who.x, -who.z))
  }
  const speed = Math.hypot(who.vx, who.vz)
  if (speed > 14 || Math.abs(u) > d.w / 2 + 2 || v > 14 || v < -9) return false
  const s = Math.sin(d.yaw), c = Math.cos(d.yaw), out = s * who.vx - c * who.vz
  // coming at it, from either side, or standing on the drive in front of it
  return out * v < -0.4 * Math.abs(v) && Math.abs(out) > speed * 0.6 ? true : speed < 1 && v < 6
}

/** a building as boxes on the map, foot to roof */
function dryBoxes(b: Stood): DryBox[] {
  const m = b.mass, ring = bodyRing(b), yaw = m.rect ? (m.rect.yaw_deg * Math.PI) / 180 : 0, c = Math.cos(yaw), s = Math.sin(yaw)
  return footprintBoxes(ring, yaw, m.holes).map((q) => ({ x: q.x, z: -q.y, hx: q.hx, hz: q.hy, c, s, y0: m.foot ?? m.base - 0.6, y1: roofOf(m)?.deck ?? m.base + m.height }))
}

const insideRing = (r: P2[], x: number, y: number): boolean => {
  let hit = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit
  return hit
}

/** m from a point to a building's bounds */
const apart = (e: Entry, x: number, y: number): number => Math.hypot(Math.max(e.x0 - x, 0, x - e.x1), Math.max(e.y0 - y, 0, y - e.y1))

/** a plain slab the size of a leaf, `z0..z1` out from the wall's face, as shell triangles */
function slabOf(b: CutBox, z0: number, z1: number, colour: number[]): Tri[] {
  const ax = -b.nz, az = b.nx, out: Tri[] = []
  // the box is centred on the wall's face
  const v = (u: number, h: number, o: number): Vert => [b.x + ax * u * b.hw + b.nx * o, b.y + h * b.hh, b.z + az * u * b.hw + b.nz * o, colour[0], colour[1], colour[2], 0]
  const quad = (p: Vert, q: Vert, r: Vert, s: Vert) => { out.push([p, q, r], [p, r, s]) }
  quad(v(1, -1, z1), v(-1, -1, z1), v(-1, 1, z1), v(1, 1, z1))
  quad(v(-1, -1, z0), v(1, -1, z0), v(1, 1, z0), v(-1, 1, z0))
  quad(v(-1, -1, z1), v(-1, -1, z0), v(-1, 1, z0), v(-1, 1, z1))
  quad(v(1, -1, z0), v(1, -1, z1), v(1, 1, z1), v(1, 1, z0))
  quad(v(-1, 1, z0), v(1, 1, z0), v(1, 1, z1), v(-1, 1, z1))
  quad(v(1, -1, z0), v(-1, -1, z0), v(-1, -1, z1), v(1, -1, z1))
  return out
}
