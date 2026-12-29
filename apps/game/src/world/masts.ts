// Radio masts and cell towers.
//
// Rich, 2026-12-25: "a cell tower came out as a 200 ft tree". The lidar canopy had taken the lattice
// tower on Patuxent River Road for a maple; the bake (masts.py) now takes masts out of the canopy and
// says where the mapped ones stand and how tall they are, and this builds them:
//
//   monopole  a tapered galvanised tube, the usual cell site under 60 m
//   lattice   three legs that draw together, braced all the way up
//   guyed     a slim lattice of one width, held by three wires at each of its levels
//
// A phone mast carries sector panels in threes near its top and stands in a fenced compound with its
// cabinets on gravel. Whole for the site and not by street cell: it is seen from kilometres off.
import * as THREE from 'three'
import { steady, steadyLamp } from '../visuals/steadylamp'
import { upkeep } from '../visuals/upkeep'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Manifest } from './site'
import { windowUniforms } from '../visuals/windows'

export type Mast = NonNullable<Manifest['masts']>[number]
export type MastForm = 'monopole' | 'lattice' | 'guyed'
type V3 = [number, number, number]

/** The map's word for how it is built; else what one of its height and use nearly always is. */
export function mastForm(m: Pick<Mast, 'h_m' | 'made' | 'phone'>): MastForm {
  const made = m.made ?? ''
  if (/guyed/.test(made)) return 'guyed'
  if (/monopole|tube|concrete/.test(made)) return 'monopole'
  if (/lattice|freestanding/.test(made)) return 'lattice'
  if (m.phone) return m.h_m <= 58 ? 'monopole' : m.h_m <= 110 ? 'lattice' : 'guyed'
  return 'guyed'
}

const STEEL: V3 = [0.42, 0.435, 0.44], PANEL: V3 = [0.72, 0.73, 0.72], DARK: V3 = [0.09, 0.095, 0.1], GRAVEL: V3 = [0.36, 0.35, 0.33], PAD: V3 = [0.5, 0.49, 0.46], CABIN: V3 = [0.58, 0.56, 0.5]

function painted(g: THREE.BufferGeometry, c: V3): THREE.BufferGeometry {
  const plain = g.index ? g.toNonIndexed() : g
  if (plain !== g) g.dispose()
  plain.deleteAttribute('uv')
  const n = plain.getAttribute('position').count, col = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) col.set(c, i * 3)
  plain.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return plain
}
/** a bar of three sides from a to b */
function bar(a: V3, b: V3, r: number, c: V3 = STEEL): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), len = d.length()
  const g = new THREE.CylinderGeometry(r, r, len, 3, 1, true)
  g.translate(0, len / 2, 0)
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()))
  g.translate(...a)
  return painted(g, c)
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, c: V3, yaw = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d)
  g.translate(0, h / 2, 0)
  g.rotateY(yaw)
  g.translate(x, y, z)
  return painted(g, c)
}

/** the distance from the axis to a leg, `t` of the way up */
export function legAt(form: MastForm, h: number, t: number): number {
  if (form === 'guyed') return h < 45 ? 0.24 : 0.45
  if (form === 'monopole') return Math.min(0.85, 0.3 + h * 0.011) * (1 - 0.6 * t)
  const foot = Math.min(6, 0.9 + h * 0.045), top = 0.62
  // the lower part draws in, the last fifth is straight
  return top + (foot - top) * Math.max(0, 1 - t / 0.8)
}

/** three or four panels on each of three faces, standing off the mast on a ring of pipe */
function sectors(y: number, r: number, turn: number, each: number): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [], R = Math.max(1.35, r + 1), side = R * 1.6
  for (let k = 0; k < 3; k++) {
    const a = turn + (k * Math.PI * 2) / 3, n: V3 = [Math.sin(a), 0, Math.cos(a)], u: V3 = [Math.cos(a), 0, -Math.sin(a)]
    const at = (s: number, o: number, up: number): V3 => [n[0] * o + u[0] * s, y + up, n[2] * o + u[2] * s]
    for (const up of [0.5, 1.5]) parts.push(bar(at(-side / 2, R, up), at(side / 2, R, up), 0.045))
    parts.push(bar(at(0, r * 0.5, 0.5), at(0, R, 0.5), 0.06), bar(at(0, r * 0.5, 1.5), at(0, R, 1.5), 0.06))
    for (let i = 0; i < each; i++) {
      const s = ((i + 0.5) / each - 0.5) * side, p = at(s, R + 0.16, 0)
      parts.push(box(0.32, 2.1, 0.16, p[0], y - 0.05, p[2], PANEL, a))
      const q = at(s, R - 0.12, 0)
      parts.push(box(0.3, 0.5, 0.2, q[0], y + 0.6, q[2], DARK, a))
    }
  }
  return parts
}

/** One mast, its foot at the origin, y up, metres. */
export function mastGeometry(m: Pick<Mast, 'h_m' | 'made' | 'phone'>, seed = 0): THREE.BufferGeometry {
  const form = mastForm(m), h = m.h_m, parts: THREE.BufferGeometry[] = []
  const r = (t: number) => legAt(form, h, t)
  if (form === 'monopole') {
    const g = new THREE.CylinderGeometry(r(1), r(0), h + 1, 14, 1)
    g.translate(0, h / 2 - 0.5, 0)
    parts.push(painted(g, STEEL))
    const flange = new THREE.CylinderGeometry(r(0) + 0.22, r(0) + 0.22, 0.5, 14)
    flange.translate(0, 0.15, 0)
    parts.push(painted(flange, PAD))
  } else {
    const levels: number[] = [0]
    // a bay is about as tall as it is wide, and never so many that a far mast costs a house
    while (levels[levels.length - 1] < h - 0.5 && levels.length < 46) {
      const y = levels[levels.length - 1], step = Math.max(h / 44, 1.4, r(y / h) * 1.9)
      levels.push(h - (y + step) < step * 0.5 ? h : y + step)
    }
    const leg = form === 'guyed' ? 0.045 : 0.05 + h * 0.0007, brace = form === 'guyed' ? 0.022 : 0.03 + h * 0.0002
    const at = (k: number, y: number): V3 => { const a = seed + (k * Math.PI * 2) / 3, q = r(y / h); return [Math.sin(a) * q, y, Math.cos(a) * q] }
    for (let i = 1; i < levels.length; i++) for (let k = 0; k < 3; k++) {
      const [y0, y1] = [levels[i - 1], levels[i]], foot = at(k, y0)
      parts.push(bar(i === 1 ? [foot[0], -0.8, foot[2]] : foot, at(k, y1), leg))
      parts.push(bar(at(k, y0), at(k + 1, y1), brace), bar(at(k, y1), at(k + 1, y1), brace))
      if (form === 'lattice') parts.push(bar(at(k + 1, y0), at(k, y1), brace))
    }
    for (let k = 0; k < 3 && form === 'lattice'; k++) { const f = at(k, 0); parts.push(box(1, 0.9, 1, f[0], -0.6, f[2], PAD)) }
    if (form === 'guyed') parts.push(box(1.2, 0.9, 1.2, 0, -0.6, 0, PAD))
  }
  if (m.phone) {
    parts.push(...sectors(h - 2.4, r(1), seed, 4))
    if (h > 34) parts.push(...sectors(h - 6.6, r(1 - 6 / h), seed + 0.35, 3))
    if (h > 55) parts.push(...sectors(h - 11, r(1 - 11 / h), seed, 3))
  }
  // the rod on top
  parts.push(bar([0, h - 0.2, 0], [0, h + 1.8, 0], 0.025))
  const out = mergeGeometries(parts, false)!
  for (const p of parts) p.dispose()
  return out
}

/** The guys of a guyed mast as line ends, `ground(x, z)` giving the anchors' heights relative to its foot. */
export function guyLines(m: Pick<Mast, 'h_m' | 'made' | 'phone'>, seed: number, ground: (x: number, z: number) => number): number[] {
  if (mastForm(m) !== 'guyed') return []
  const h = m.h_m, n = Math.max(2, Math.min(6, Math.round(h / 24))), out: number[] = []
  for (let k = 0; k < 3; k++) {
    const a = seed + (k * Math.PI * 2) / 3, R = h * 0.62, x = Math.sin(a) * R, z = Math.cos(a) * R, y = ground(x, z), q = legAt('guyed', h, 1)
    for (let i = 1; i <= n; i++) out.push(Math.sin(a) * q, (h * i) / n - 0.5, Math.cos(a) * q, x, y, z)
  }
  return out
}

/** half the side of a phone mast's fenced ground */
export const compoundHalf = (m: Pick<Mast, 'h_m' | 'made' | 'phone'>): number => (m.phone ? Math.max(5.5, legAt(mastForm(m), m.h_m, 0) + 3.5) : 0)

/** Its compound as [solid things, the wire of its fence]; `y(x, z)` is the ground relative to the foot. */
export function compoundGeometry(half: number, y: (x: number, z: number) => number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const solid: THREE.BufferGeometry[] = [], net: number[] = [], H = 2.4
  // gravel, laid on the ground it has
  const n = 6, pos: number[] = [], idx: number[] = []
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = half * ((2 * i) / n - 1), z = half * ((2 * j) / n - 1); pos.push(x, y(x, z) + 0.05, z) }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2) }
  const pad = new THREE.BufferGeometry()
  pad.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  pad.setIndex(idx)
  pad.computeVertexNormals()
  solid.push(painted(pad, GRAVEL))
  // the cabin and two cabinets, along one side
  solid.push(box(3.2, 2.7, 2.3, -half + 2.4, y(-half + 2.4, half - 1.9) - 0.1, half - 1.9, CABIN), box(3.5, 0.14, 2.6, -half + 2.4, y(-half + 2.4, half - 1.9) + 2.6, half - 1.9, PAD))
  for (const s of [0, 1]) solid.push(box(0.8, 1.7, 0.75, half - 1.6 - s * 1.2, y(half - 1.6 - s * 1.2, half - 1.4), half - 1.4, PANEL))
  const c: [number, number][] = [[-half, -half], [half, -half], [half, half], [-half, half]]
  for (let k = 0; k < 4; k++) {
    const [ax, az] = c[k], [bx, bz] = c[(k + 1) % 4], m = Math.max(2, Math.round((2 * half) / 3))
    for (let i = 0; i < m; i++) {
      const p = (t: number, up: number): V3 => { const x = ax + (bx - ax) * t, z = az + (bz - az) * t; return [x, y(x, z) + up, z] }
      const [t0, t1] = [i / m, (i + 1) / m]
      solid.push(bar(p(t0, -0.4), p(t0, H + 0.1), 0.035), bar(p(t0, H), p(t1, H), 0.022))
      net.push(...p(t0, 0), ...p(t1, 0), ...p(t1, H), ...p(t0, 0), ...p(t1, H), ...p(t0, H))
    }
  }
  const wire = new THREE.BufferGeometry()
  wire.setAttribute('position', new THREE.Float32BufferAttribute(net, 3))
  wire.computeVertexNormals()
  const out = mergeGeometries(solid, false)!
  for (const p of solid) p.dispose()
  return [out, wire]
}

let mats: { steel: THREE.MeshStandardMaterial; net: THREE.MeshStandardMaterial; guy: THREE.LineBasicMaterial; lamp: THREE.MeshStandardMaterial } | null = null
function materials() {
  if (mats) return mats
  const lamp = new THREE.MeshStandardMaterial({ color: 0x5a0e08, emissive: new THREE.Color(0xff2a12), emissiveIntensity: 5, roughness: 0.4 })
  // the red light on anything over 60 m, lit with the windows
  lamp.onBeforeCompile = (s) => {
    steady(s)
    s.uniforms.uWindowNight = windowUniforms.uWindowNight
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWindowNight;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uWindowNight * vLampShare;')
  }
  lamp.customProgramCacheKey = () => 'mast-lamp'
  // a line is a pixel wide however far it is, and seven kilometres off that is a rope ten metres thick: six of them each
  // way stood on the horizon as a pyramid. It thins with the distance instead.
  const guy = new THREE.LineBasicMaterial({ color: 0x3c4043, transparent: true, opacity: 0.35, depthWrite: false })
  guy.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vAway;').replace('#include <fog_vertex>', '#include <fog_vertex>\nvAway = -mvPosition.z;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAway;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= clamp(250.0 / max(vAway, 1.0), 0.0, 1.0);')
  }
  guy.customProgramCacheKey = () => 'mast-guy'
  mats = {
    steel: upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }), 'thing'),
    net: new THREE.MeshStandardMaterial({ color: 0x8b8f90, roughness: 0.8, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
    guy,
    lamp,
  }
  return mats
}

/** a stable turn from the id, so a re-bake does not turn the mast */
const turnOf = (id: string | number | null | undefined): number => { let h = 2166136261; for (const ch of String(id ?? '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (((h >>> 0) % 3600) / 3600) * Math.PI * 2 }

/** Stand one mast on the ground: a group at its foot, built again when the ground under it is better known. */
export function buildMast(m: Mast, groundAt: (x: number, z: number) => number | null): THREE.Group | null {
  const x = m.x, z = -m.y, foot = groundAt(x, z)
  if (foot === null || !Number.isFinite(foot)) return null
  const seed = turnOf(m.id), y = (dx: number, dz: number) => (groundAt(x + dx, z + dz) ?? foot) - foot
  const { steel, net, guy, lamp } = materials(), group = new THREE.Group()
  const add = (o: THREE.Object3D, name: string, shadow = true) => { o.name = name; o.castShadow = shadow; o.receiveShadow = shadow; group.add(o) }
  add(new THREE.Mesh(mastGeometry(m, seed), steel), 'power:mast')
  const half = compoundHalf(m)
  if (half) {
    const [solid, wire] = compoundGeometry(half, y)
    add(new THREE.Mesh(solid, steel), 'power:mast-compound')
    add(new THREE.Mesh(wire, net), 'power:mast:face', false)
  }
  const lines = guyLines(m, seed, y)
  if (lines.length) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3))
    add(new THREE.LineSegments(g, guy), 'power:mast-guys:face', false)
  }
  if (m.h_m > 60) {
    const g = new THREE.SphereGeometry(0.28, 8, 6)
    g.translate(0, m.h_m + 0.3, 0)
    add(new THREE.Mesh(steadyLamp(g), lamp), 'power:mast-lamp:face', false)
  }
  group.position.set(x, foot, z)
  group.name = 'mast'
  return group
}
