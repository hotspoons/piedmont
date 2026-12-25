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
import type { Lamp } from '../visuals/lightgrid'
import * as THREE from 'three'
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
  solid.lamp = merge([cyl(0.09, 3.6, IRON, 0, 0, 0, 10, 0.07), cyl(0.16, 0.25, IRON, 0, 3.55), cyl(0.2, 0.08, IRON, 0, 0, 0, 10)])
  glow.lamp = ball(0.3, GLOBE, 0, 4.05, 0)
  // a park bench: two cast ends, slats, a back
  solid.bench = merge([
    box(1.8, 0.05, 0.45, WOOD, 0, 0.42, 0), box(1.8, 0.4, 0.04, WOOD, 0, 0.5, 0.2),
    box(0.06, 0.45, 0.45, IRON, -0.85, 0, 0), box(0.06, 0.45, 0.45, IRON, 0.85, 0, 0),
    box(0.06, 0.45, 0.05, IRON, -0.85, 0.45, 0.2), box(0.06, 0.45, 0.05, IRON, 0.85, 0.45, 0.2),
  ])
  solid.bin = merge([cyl(0.3, 0.9, PAINT_GREEN, 0, 0, 0, 10), cyl(0.32, 0.06, IRON, 0, 0.9, 0, 10)])
  solid.hydrant = merge([cyl(0.13, 0.72, RED, 0, 0, 0, 10), ball(0.15, RED, 0, 0.76, 0), cyl(0.07, 0.14, RED, 0.18, 0.45, 0, 6), cyl(0.07, 0.14, RED, -0.18, 0.45, 0, 6), cyl(0.2, 0.06, RED, 0, 0.2, 0, 10)])
  solid.bollard = merge([cyl(0.09, 0.95, IRON, 0, 0, 0, 10), ball(0.1, IRON, 0, 0.97, 0)])
  // an inverted-U rack: two posts and a bar
  solid.bike_rack = merge([cyl(0.025, 0.8, STEEL, -0.4, 0, 0, 6), cyl(0.025, 0.8, STEEL, 0.4, 0, 0, 6), (() => { const g = new THREE.CylinderGeometry(0.025, 0.025, 0.85, 6); g.rotateZ(Math.PI / 2); g.translate(0, 0.8, 0); return paint(g, STEEL) })()])
  solid.post_box = merge([box(0.6, 1.1, 0.55, BLUE, 0, 0.2, 0), box(0.62, 0.1, 0.57, BLUE, 0, 1.3, 0), box(0.5, 0.2, 0.5, IRON, 0, 0, 0)])
  solid.bus_stop = merge([cyl(0.04, 2.8, STEEL, 0, 0, 0, 6), box(0.55, 0.35, 0.03, BLUE, 0, 2.4, 0)])
  // a Metro entrance: the stairwell's two walls and the brown pylon beside it (its cap glows)
  solid.subway_entrance = merge([
    box(0.12, 1.0, 3.2, STONE, -0.95, 0, 0), box(0.12, 1.0, 3.2, STONE, 0.95, 0, 0), box(1.8, 0.02, 3.2, IRON, 0, 0, 0),
    box(0.35, 2.9, 0.35, BROWN, 1.4, 0, 1.9),
  ])
  glow.subway_entrance = box(0.36, 0.3, 0.36, GLOBE, 1.4, 2.9, 1.9)
  solid.flagpole = merge([cyl(0.06, 9, STEEL, 0, 0, 0, 8, 0.035), ball(0.08, STEEL, 0, 9.05, 0), box(1.5, 0.9, 0.02, RED, 0.78, 7.9, 0)])
  solid.statue = merge([box(1.2, 1.0, 1.2, STONE), cyl(0.3, 1.8, BRONZE, 0, 1.0, 0, 8, 0.22), ball(0.16, BRONZE, 0, 2.95, 0)])
  solid.fountain = merge([cyl(2.0, 0.6, STONE, 0, 0, 0, 16), cyl(1.85, 0.02, new THREE.Color(0x4a7a8a), 0, 0.5, 0, 16), cyl(0.25, 1.4, STONE, 0, 0, 0, 8), cyl(0.7, 0.12, STONE, 0, 1.3, 0, 12)])
  solid.cabinet = box(0.7, 1.5, 0.5, STEEL)
  solid.meter = merge([cyl(0.03, 1.3, STEEL, 0, 0, 0, 6), box(0.18, 0.3, 0.1, STEEL, 0, 1.2, 0)])
  for (const g of [...Object.values(solid), ...Object.values(glow)]) g.computeBoundingSphere()
  SHAPES = solid
  GLOWS = glow
  return { solid, glow }
}

let solidMat: THREE.MeshStandardMaterial | null = null
let glowMat: THREE.MeshStandardMaterial | null = null
function materials() {
  if (!solidMat) solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.15 })
  if (!glowMat) {
    glowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: new THREE.Color(0xffd79a), emissiveIntensity: 2.4 })
    // lit by the windows' night level: dark by day, a warm globe at night
    glowMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindowNight = windowUniforms.uWindowNight
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uWindowNight;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uWindowNight;')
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
export function buildStreetKit(manifest: Manifest, groundAt: (x: number, z: number) => number | null): StreetKitResult {
  const group = new THREE.Group()
  group.name = 'streetkit'
  const counts: Record<string, number> = {}
  const skipped: Record<string, number> = {}
  const lamps: Lamp[] = []
  const pts = manifest.street ?? []
  if (!pts.length) return { group, counts, skipped, lamps }
  const byShape = new Map<string, StreetPoint[]>()
  for (const p of pts) {
    const shape = SHAPE[p.kind]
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
      const x = p.x, z = -p.y
      const y = groundAt(x, z) ?? p.z
      // OSM `direction` is a compass bearing the object faces; the kit faces −Z, which is north
      const dir = p.tags?.direction !== undefined ? Number(p.tags.direction) : NaN
      const yaw = Number.isFinite(dir) ? -(dir * Math.PI) / 180 : hashYaw(p.id)
      q.setFromAxisAngle(up, yaw)
      // a tagged height scales the pole kinds; the rest stand as built
      const sy = (shape === 'lamp' || shape === 'flagpole' || shape === 'bus_stop') && p.h_m && p.h_m > 1 ? p.h_m / (shape === 'lamp' ? 4.3 : shape === 'flagpole' ? 9 : 2.8) : 1
      s.set(1, sy, 1)
      pos.set(x, y, z)
      // a globe: every way at once, warm, about a third of a cobra head's throw
      if (shape === 'lamp') lamps.push({ x, y: y + 4.05 * sy, z, r: 34, g: 26, b: 16, range: 18 })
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
      im.name = `streetkit:${shape}`
      group.add(im)
    }
  }
  return { group, counts, skipped, lamps }
}
