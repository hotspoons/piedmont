// The street's objects, stood up (PLAN-CITY-SWARM W2).
//
// The bake's `street` array (export.py `_street`) carries every OSM node that is a thing on the
// pavement — lamps, benches, bins, hydrants, bollards, bike racks, post boxes, bus stops, subway
// entrances, flagpoles, statues, fountains — 4 256 of them in dc-core, none of them drawn until
// 2026-12-07. Rich: "is there data we aren't using, like subway and plant markers? We need to
// prioritise getting this in."
//
// This is the PLAIN KIT: one merged vertex-coloured geometry per kind, instanced per cell, stood at
// the OSM position on the ground. The positions ARE the sidewalk (a mapped lamp stands where the
// lamp stands), so no kerb line is needed to place them; a yaw comes from the `direction` tag when
// OSM has one, else from the id, so a re-bake does not turn the benches. Trees and shrubs are
// W3a's (trees.ts); kerb nodes are W1's. The proper models (slop's acorn and cobra lamps, the
// Washington globe, the Metro pylon) replace a kind's geometry here without touching the placing.
//
// Night: the lamp globes and the Metro pylons' caps glow with the windows' own night level
// (visuals/windows.ts `uWindowNight`), so one dial moves the whole street.
import { globeLamp } from './roadside'
import type { Lamp } from '../visuals/lightgrid'
import * as THREE from 'three'
import { steady, steadyLamp } from '../visuals/steadylamp'
import { upkeep } from '../visuals/upkeep'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Manifest } from './site'
import { windowUniforms } from '../visuals/windows'

type StreetPoint = NonNullable<Manifest['street']>[number]

/** which `kind`s draw, and which geometry each uses (several kinds can share one) */
const SHAPE: Record<string, string> = {
  lamp: 'lamp', bench: 'bench', bin: 'bin', hydrant: 'hydrant', bollard: 'bollard', bike_rack: 'bike_rack',
  post_box: 'post_box', bus_stop: 'bus_stop', subway_entrance: 'subway_entrance', flagpole: 'flagpole',
  artwork: 'statue', memorial: 'statue', monument: 'statue', fountain: 'fountain',
  vending: 'cabinet', cabinet: 'cabinet', meter: 'meter', phone: 'cabinet', clock: 'meter', picnic_table: 'bench',
}

/** a box of w × h × d with its foot at y = 0, centred on x and z, coloured */
function box(w: number, h: number, d: number, c: THREE.Color, dx = 0, dy = 0, dz = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d)
  g.translate(dx, h / 2 + dy, dz)
  return paint(g, c)
}
function cyl(r: number, h: number, c: THREE.Color, dx = 0, dy = 0, dz = 0, seg = 8, rTop = r): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, r, h, seg)
  g.translate(dx, h / 2 + dy, dz)
  return paint(g, c)
}
function ball(r: number, c: THREE.Color, dx: number, dy: number, dz: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, 10, 7)
  g.translate(dx, dy, dz)
  return paint(g, c)
}
/** a profile of [radius, height] turned about the post */
function turned(profile: [number, number][], c: THREE.Color, seg = 14): THREE.BufferGeometry {
  return paint(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg), c)
}
/** a short cylinder on its side, `at` along its own axis and y up */
function lying(r: number, len: number, c: THREE.Color, axis: 'x' | 'z', at: number, y: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, 12)
  if (axis === 'x') g.rotateZ(Math.PI / 2)
  else g.rotateX(Math.PI / 2)
  g.translate(axis === 'x' ? at : 0, y, axis === 'z' ? at : 0)
  return paint(g, c)
}
function paint(g: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry {
  const n = g.getAttribute('position').count
  const col = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return g
}
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const plain = parts.map((p) => p.index ? p.toNonIndexed() : p)
  const g = mergeGeometries(plain, false)!
  for (const p of plain) p.dispose()
  return g
}

const IRON = new THREE.Color(0x2b2d2f)
const PAINT_GREEN = new THREE.Color(0x24402a)
const WOOD = new THREE.Color(0x6b4a2b)
const STEEL = new THREE.Color(0x8d9094)
const RED = new THREE.Color(0xb3261e)
const BLUE = new THREE.Color(0x1f3f8a)
const STONE = new THREE.Color(0xa8a49a)
const BRONZE = new THREE.Color(0x5a4a2a)
const BROWN = new THREE.Color(0x4a3222)
const WHITE = new THREE.Color(0xd8d8d2)
const GLASS = new THREE.Color(0x5c6a6c)
const NAVY = new THREE.Color(0x1c2748)
const CAP = new THREE.Color(0xb9bcbd)
const GLOBE = new THREE.Color(0xfff2d0)

/** the kit's geometries, built once per page; the foot at the origin, facing −Z, metres */
let SHAPES: Record<string, THREE.BufferGeometry> | null = null
/** the glowing parts, as separate geometries on the emissive material */
let GLOWS: Record<string, THREE.BufferGeometry> | null = null
function shapes(): { solid: Record<string, THREE.BufferGeometry>; glow: Record<string, THREE.BufferGeometry> } {
  if (SHAPES && GLOWS) return { solid: SHAPES, glow: GLOWS }
  const solid: Record<string, THREE.BufferGeometry> = {}
  const glow: Record<string, THREE.BufferGeometry> = {}
  // a Washington-style post lamp: a fluted pole, a collar, a globe on top (the globe glows)
  solid.lamp = globeLamp().solid
  glow.lamp = globeLamp().glass
  // a park bench: cast ends with arms, seat slats, a leaning back of four slats
  solid.bench = merge([
    ...[-0.19, -0.095, 0, 0.095].map((z) => box(1.8, 0.03, 0.075, WOOD, 0, 0.42, z)),
    ...[0, 1, 2, 3].map((k) => box(1.8, 0.075, 0.025, WOOD, 0, 0.5 + k * 0.1, 0.17 + k * 0.025)),
    ...[-0.82, 0.82].flatMap((x) => [
      box(0.045, 0.42, 0.045, IRON, x, 0, -0.2), box(0.045, 0.9, 0.045, IRON, x, 0, 0.2), box(0.045, 0.03, 0.44, IRON, x, 0.39, 0),
      box(0.05, 0.03, 0.44, IRON, x, 0.64, 0), box(0.045, 0.24, 0.03, IRON, x, 0.42, -0.2),
    ]),
  ])
  // a slatted litter bin: steel straps round a dark liner, a rolled rim, a domed lid with its mouth
  solid.bin = merge([
    cyl(0.25, 0.86, IRON, 0, 0.06, 0, 14), cyl(0.2, 0.06, IRON, 0, 0, 0, 14), turned([[0.32, 0.9], [0.33, 0.93], [0.31, 0.96], [0.24, 1.03], [0.12, 1.06], [0.12, 1.0]], PAINT_GREEN, 18),
    ...Array.from({ length: 18 }, (_, k) => { const g = box(0.055, 0.84, 0.012, PAINT_GREEN, 0, 0.07, -0.29); g.rotateY((k / 18) * Math.PI * 2); return g }),
  ])
  // a dry-barrel hydrant: flange, barrel, bonnet and operating nut, the pumper cap toward the road, a hose cap each side
  solid.hydrant = merge([
    turned([[0.17, 0], [0.17, 0.05], [0.115, 0.05], [0.1, 0.09], [0.1, 0.5], [0.135, 0.52], [0.135, 0.56], [0.12, 0.6], [0.085, 0.67], [0.035, 0.71], [0.03, 0.71], [0.03, 0.77], [0, 0.77]], RED, 16),
    lying(0.075, 0.1, RED, 'z', -0.14, 0.4), lying(0.085, 0.05, CAP, 'z', -0.2, 0.4),
    ...[-1, 1].flatMap((k) => [lying(0.05, 0.08, RED, 'x', k * 0.13, 0.42), lying(0.058, 0.045, CAP, 'x', k * 0.18, 0.42)]),
  ])
  solid.bollard = merge([turned([[0.11, 0], [0.11, 0.08], [0.075, 0.12], [0.07, 0.8], [0.09, 0.82], [0.09, 0.86], [0.07, 0.88], [0.08, 0.94], [0.05, 1.0], [0, 1.02]], IRON, 14)])
  // an inverted-U rack, one bent pipe on two plates
  {
    const bend = new THREE.CatmullRomCurve3([[-0.38, 0], [-0.38, 0.6], [-0.3, 0.78], [-0.12, 0.85], [0.12, 0.85], [0.3, 0.78], [0.38, 0.6], [0.38, 0]].map(([x, y]) => new THREE.Vector3(x, y, 0)))
    solid.bike_rack = merge([paint(new THREE.TubeGeometry(bend, 24, 0.026, 8), STEEL), cyl(0.07, 0.012, STEEL, -0.38, 0, 0, 10), cyl(0.07, 0.012, STEEL, 0.38, 0, 0, 10)])
  }
  // the blue collection box: four legs, a body with a rounded top, the pull-down door
  {
    const top = new THREE.CylinderGeometry(0.27, 0.27, 0.62, 16, 1, false, 0, Math.PI)
    top.rotateZ(Math.PI / 2)
    top.translate(0, 1.0, 0)
    solid.post_box = merge([
      box(0.62, 0.86, 0.54, BLUE, 0, 0.14, 0), paint(top, BLUE), box(0.46, 0.05, 0.03, STEEL, 0, 1.02, -0.27), box(0.4, 0.2, 0.012, WHITE, 0, 0.62, -0.272),
      ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => box(0.06, 0.16, 0.06, BLUE, x * 0.27, 0, z * 0.23)),
    ])
  }
  // a bus stop flag: post, a two-tone plate with thickness, the timetable case at eye height
  solid.bus_stop = merge([
    cyl(0.035, 2.8, STEEL, 0, 0, 0, 8), box(0.46, 0.2, 0.025, WHITE, 0.2, 2.18, 0), box(0.46, 0.34, 0.025, BLUE, 0.2, 2.38, 0), box(0.3, 0.06, 0.03, WHITE, 0.2, 2.52, 0),
    box(0.24, 0.16, 0.03, WHITE, 0.2, 2.44, 0.0), box(0.3, 0.5, 0.04, IRON, 0, 1.25, -0.03), box(0.25, 0.44, 0.012, WHITE, 0, 1.28, -0.055),
  ])
  // a bus shelter: a glazed back and one end on slim posts, a flat roof, a bench
  solid.shelter = merge([
    ...[[-1.9, 0.62], [0, 0.62], [1.9, 0.62], [-1.9, -0.6], [1.9, -0.6]].map(([x, z]) => box(0.07, 2.35, 0.07, IRON, x, 0, z)),
    box(4.1, 0.1, 1.5, IRON, 0, 2.35, 0), box(3.95, 0.02, 1.35, STEEL, 0, 2.32, 0), box(3.8, 0.06, 0.05, IRON, 0, 0.2, 0.62), box(3.8, 0.06, 0.05, IRON, 0, 2.05, 0.62),
    box(3.74, 1.79, 0.012, GLASS, 0, 0.26, 0.62), box(0.012, 1.79, 1.12, GLASS, 1.9, 0.26, 0), box(2.2, 0.05, 0.36, WOOD, -0.5, 0.45, 0.36), box(0.05, 0.45, 0.3, IRON, -1.4, 0, 0.36), box(0.05, 0.45, 0.3, IRON, 0.4, 0, 0.36),
  ])
  // a newspaper box: pedestal, body, the window with its handle, a sloped head; tinted per box
  solid.newsbox = merge([box(0.36, 0.1, 0.34, IRON), cyl(0.05, 0.3, IRON, 0, 0.1, 0, 8), box(0.46, 0.74, 0.4, WHITE, 0, 0.38, 0), box(0.48, 0.05, 0.42, WHITE, 0, 1.12, 0), box(0.36, 0.38, 0.012, IRON, 0, 0.66, -0.202), box(0.3, 0.02, 0.03, STEEL, 0, 1.06, -0.21), box(0.1, 0.09, 0.03, STEEL, 0.14, 1.17, -0.12)])
  // a Metro entrance: the stairwell's two walls and the brown pylon beside it (its cap glows)
  solid.subway_entrance = merge([
    box(0.12, 1.0, 3.2, STONE, -0.95, 0, 0), box(0.12, 1.0, 3.2, STONE, 0.95, 0, 0), box(1.8, 0.02, 3.2, IRON, 0, 0, 0),
    box(0.35, 2.9, 0.35, BROWN, 1.4, 0, 1.9),
  ])
  glow.subway_entrance = box(0.36, 0.3, 0.36, GLOBE, 1.4, 2.9, 1.9)
  // the stars and stripes, thirteen of them, hanging still
  solid.flagpole = merge([
    cyl(0.16, 0.12, STONE, 0, 0, 0, 14), cyl(0.06, 9, STEEL, 0, 0, 0, 10, 0.035), ball(0.08, BRONZE, 0, 9.05, 0),
    ...Array.from({ length: 13 }, (_, k) => box(k > 5 ? 0.9 : 1.5, 0.9 / 13, 0.015, k % 2 ? WHITE : RED, k > 5 ? 1.09 : 0.79, 7.9 + (k * 0.9) / 13, 0)),
    box(0.6, (0.9 * 7) / 13, 0.016, NAVY, 0.34, 7.9 + (0.9 * 6) / 13, 0),
  ])
  solid.statue = merge([box(1.2, 1.0, 1.2, STONE), cyl(0.3, 1.8, BRONZE, 0, 1.0, 0, 8, 0.22), ball(0.16, BRONZE, 0, 2.95, 0)])
  solid.fountain = merge([cyl(2.0, 0.6, STONE, 0, 0, 0, 16), cyl(1.85, 0.02, new THREE.Color(0x4a7a8a), 0, 0.5, 0, 16), cyl(0.25, 1.4, STONE, 0, 0, 0, 8), cyl(0.7, 0.12, STONE, 0, 1.3, 0, 12)])
  // a controller cabinet on its pad: two doors, their gap, the handle, a vent
  solid.cabinet = merge([
    box(0.95, 0.1, 0.7, STONE), box(0.76, 1.4, 0.48, STEEL, 0, 0.1, 0), box(0.8, 0.04, 0.54, STEEL, 0, 1.5, 0), box(0.68, 1.26, 0.02, STEEL, 0, 0.17, -0.245),
    box(0.012, 1.26, 0.022, IRON, 0, 0.17, -0.246), box(0.03, 0.14, 0.05, IRON, 0.07, 0.8, -0.26), ...[0, 1, 2, 3].map((k) => box(0.22, 0.012, 0.024, IRON, -0.18, 0.3 + k * 0.035, -0.247)),
  ])
  // a parking meter: the pipe, the housing with its domed window
  solid.meter = merge([cyl(0.03, 1.15, STEEL, 0, 0, 0, 8), cyl(0.045, 0.06, IRON, 0, 1.12, 0, 10), box(0.17, 0.2, 0.1, IRON, 0, 1.18, 0), lying(0.085, 0.1, IRON, 'z', 0, 1.38), lying(0.06, 0.106, STEEL, 'z', 0, 1.39), box(0.1, 0.05, 0.106, STEEL, 0, 1.24, 0)])
  for (const g of Object.values(glow)) if (!g.getAttribute('aLampMid')) steadyLamp(g)
  for (const g of [...Object.values(solid), ...Object.values(glow)]) g.computeBoundingSphere()
  SHAPES = solid
  GLOWS = glow
  return { solid, glow }
}

/** one kit shape, for whoever else stands things on a kerb (roadside.ts) */
export const kitShape = (name: string): THREE.BufferGeometry => shapes().solid[name]

let solidMat: THREE.MeshStandardMaterial | null = null
let glowMat: THREE.MeshStandardMaterial | null = null
function materials() {
  if (!solidMat) solidMat = upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.15 }), 'thing')
  if (!glowMat) {
    glowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: new THREE.Color(0xffd79a), emissiveIntensity: 2.4 })
    // lit by the windows' night level: dark by day, a warm globe at night
    glowMat.onBeforeCompile = (shader) => {
      steady(shader)
      shader.uniforms.uWindowNight = windowUniforms.uWindowNight
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uWindowNight;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uWindowNight * vLampShare;')
    }
    glowMat.customProgramCacheKey = () => 'streetkit-glow'
  }
  return { solidMat, glowMat }
}

/** a stable yaw (radians) from the id, so a re-bake does not turn the benches */
function hashYaw(id: string | null | undefined): number {
  let h = 2166136261
  for (const ch of id ?? '') h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return ((h >>> 0) % 3600) / 3600 * Math.PI * 2
}

export interface StreetKitResult {
  group: THREE.Group
  /** how many of each kind stood, and how many kinds had no shape (trees, shrubs, kerbs, stations… by design) */
  counts: Record<string, number>
  skipped: Record<string, number>
  /** the light each standing lamp throws, for visuals/lightgrid.ts */
  lamps: Lamp[]
}

/**
 * Stand a cell's street objects up. `groundAt` is world (x, z) → height, as the other builders take
 * it; the bake's own z is the fallback where the ground is not built yet.
 */
export function buildStreetKit(
  manifest: Manifest, groundAt: (x: number, z: number) => number | null,
  /** the nearest carriageway's edge and the way off that road: what stands by a street faces it, and nothing stands in it */
  road?: (x: number, z: number) => { d: number; gx: number; gz: number },
): StreetKitResult {
  const group = new THREE.Group()
  group.name = 'streetkit'
  const counts: Record<string, number> = {}
  const skipped: Record<string, number> = {}
  const lamps: Lamp[] = []
  const pts = manifest.street ?? []
  if (!pts.length) return { group, counts, skipped, lamps }
  const byShape = new Map<string, StreetPoint[]>()
  for (const p of pts) {
    const shape = p.kind === 'bus_stop' && p.tags?.shelter === 'yes' ? 'shelter' : SHAPE[p.kind]
    if (!shape) { skipped[p.kind] = (skipped[p.kind] ?? 0) + 1; continue }
    counts[p.kind] = (counts[p.kind] ?? 0) + 1
    const a = byShape.get(shape)
    if (a) a.push(p)
    else byShape.set(shape, [p])
  }
  const { solid, glow } = shapes()
  const { solidMat, glowMat } = materials()
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const s = new THREE.Vector3()
  const pos = new THREE.Vector3()
  for (const [shape, list] of byShape) {
    const geo = solid[shape]
    const glowGeo = glow[shape]
    const mesh = new THREE.InstancedMesh(geo, solidMat, list.length)
    const glowMesh = glowGeo ? new THREE.InstancedMesh(glowGeo, glowMat, list.length) : null
    list.forEach((p, i) => {
      let x = p.x, z = -p.y
      const e = road?.(x, z)
      const beside = !!e && e.d < 12
      // half the thing's depth and a foot of kerb
      const clear = shape === 'shelter' ? 1.3 : 0.45
      if (e && e.d > -6 && e.d < clear && shape !== 'bollard') { x += e.gx * (clear - e.d); z += e.gz * (clear - e.d) }
      const y = groundAt(x, z) ?? p.z
      // OSM `direction` is a compass bearing the object faces; the kit faces −Z, which is north
      const dir = p.tags?.direction !== undefined ? Number(p.tags.direction) : NaN
      const yaw = Number.isFinite(dir) ? -(dir * Math.PI) / 180 : beside ? Math.atan2(e.gx, e.gz) : hashYaw(p.id)
      q.setFromAxisAngle(up, yaw)
      // a tagged height scales the pole kinds; the rest stand as built
      const sy = (shape === 'lamp' || shape === 'flagpole' || shape === 'bus_stop') && p.h_m && p.h_m > 1 ? p.h_m / (shape === 'lamp' ? 4.76 : shape === 'flagpole' ? 9 : 2.8) : 1
      s.set(1, sy, 1)
      pos.set(x, y, z)
      // a globe: every way at once, warm, about a third of a cobra head's throw
      if (shape === 'lamp') lamps.push({ x, y: y + 4.32 * sy, z, r: 72, g: 57, b: 38, range: 26 })
      m.compose(pos, q, s)
      mesh.setMatrixAt(i, m)
      glowMesh?.setMatrixAt(i, m)
    })
    for (const im of [mesh, glowMesh]) {
      if (!im) continue
      im.instanceMatrix.needsUpdate = true
      im.computeBoundingSphere()
      im.castShadow = shape !== 'fountain'
      im.receiveShadow = true
      // solid like the rest of the furniture (worldbodies.ts), but for a stair you walk down and the glow
      im.name = `furniture:kit:${shape}${shape === 'subway_entrance' || im === glowMesh ? ':face' : ''}`
      group.add(im)
    }
  }
  return { group, counts, skipped, lamps }
}
