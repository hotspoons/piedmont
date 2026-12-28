// Power lines and their poles — the thing a rural roadside actually has most of.
//
// OSM carries `power=line|minor_line` ways and `power=tower|pole|portal` nodes, and the bake now
// emits both (`manifest.power`). Rich's Crofton region has 247 towers and 304 poles in it and we
// were drawing none of them. Two pieces:
//
//   supports  one instanced mesh per kind: a tapered wooden pole with a crossarm, or a lattice
//             tower as a tapered box frame. Instanced, so a thousand of them is two draw calls.
//   wires     a catenary between consecutive supports — the SAG is the whole point. A straight
//             line between two poles reads as a scratch on the sky; the curve is what your eye
//             knows. Sag is a fraction of the span, which is how real conductors are strung.
//
// The bake says what every vertex of a line hangs from (`on`, bake/powerdoc.py), because a tile has the whole of a
// line that crosses it and only its own share of the towers. A bake from before that leaves it to `nearest` here.
import * as THREE from 'three'
import { upkeep } from '../visuals/upkeep'
import type { Manifest } from './site'
import * as T from '../tuning'

const toWorld = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y)

export interface PowerResult {
  group: THREE.Group
  supports: number
  spans: number
  wireKm: number
}

type V3 = [number, number, number]

/** A bar of three sides between two points: a rolled angle is a line with a light and a dark side from any road. */
function bar(a: V3, b: V3, r: number): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A)
  const len = d.length()
  const g = new THREE.CylinderGeometry(r, r, len, 3, 1, true)
  g.translate(0, len / 2, 0)
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()))
  g.translate(...a)
  return g.toNonIndexed().deleteAttribute('uv')
}

// Every support is one unit tall, stands at the origin and carries its line along Z: arms reach along X.
/** where the conductors hang on each kind, [x, y] in heights, and the earth wire last */
export const HANG: Record<SupportKind, [number, number][]> = {
  tower: [[-0.13, 0.625], [-0.16, 0.745], [-0.12, 0.865], [0.13, 0.625], [0.16, 0.745], [0.12, 0.865], [0, 1]],
  portal: [[-0.27, 0.8], [0, 0.8], [0.27, 0.8], [-0.27, 0.8], [0, 0.8], [0.27, 0.8], [0.17, 1]],
  pole: [[-0.1, 0.955], [0.034, 0.955], [0.1, 0.955], [-0.1, 0.955], [0.034, 0.955], [0.1, 0.955], [0.016, 0.81]],
}
export type SupportKind = 'tower' | 'portal' | 'pole'

/** A wooden pole: a tapered trunk, a crossarm on two braces, three insulators. */
function poleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const trunk = new THREE.CylinderGeometry(0.011, 0.016, 1.03, 9, 1)
  trunk.translate(0, 0.485, 0)
  parts.push(trunk)
  const arm = new THREE.BoxGeometry(0.23, 0.0115, 0.0095)
  arm.translate(0, 0.932, 0.014)
  parts.push(arm, bar([-0.06, 0.93, 0.012], [0, 0.88, 0.012], 0.002), bar([0.06, 0.93, 0.012], [0, 0.88, 0.012], 0.002))
  for (const [x] of HANG.pole.slice(0, 3)) {
    const ins = new THREE.CylinderGeometry(0.003, 0.0045, 0.018, 7)
    ins.translate(x, 0.947, 0.014)
    parts.push(ins)
  }
  return mergeGeometries(parts)
}

/** half the width of the tower's body at a height: splayed feet, a waist under the first arm, a narrow cage */
const bodyAt = (h: number) => (h < 0.62 ? 0.1 + (0.027 - 0.1) * (h / 0.62) : 0.027 - 0.012 * ((h - 0.62) / 0.3))

/** A lattice tower for two circuits: four legs, crossed bracing on every face, three pairs of tapered arms, a peak. */
function towerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const LEVELS = [0, 0.2, 0.35, 0.46, 0.55, 0.62, 0.68, 0.74, 0.8, 0.86, 0.92]
  const SIDES: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  const corner = (k: number, h: number): V3 => [SIDES[k % 4][0] * bodyAt(h), h, SIDES[k % 4][1] * bodyAt(h)]
  for (let k = 0; k < 4; k++) {
    const foot = corner(k, 0)
    // the leg runs on into the ground: a hillside falls away under one foot of the four
    parts.push(bar([foot[0] * 1.05, -0.06, foot[2] * 1.05], corner(k, 0.62), 0.0045), bar(corner(k, 0.62), corner(k, 0.92), 0.0035), bar(corner(k, 0.92), [0, 1, 0], 0.0025))
    for (let i = 0; i + 1 < LEVELS.length; i++) {
      parts.push(bar(corner(k, LEVELS[i]), corner(k + 1, LEVELS[i + 1]), 0.002), bar(corner(k + 1, LEVELS[i]), corner(k, LEVELS[i + 1]), 0.002))
      if (i) parts.push(bar(corner(k, LEVELS[i]), corner(k + 1, LEVELS[i]), 0.002))
    }
  }
  for (const [x, y] of HANG.tower.slice(0, 6)) {
    const s = Math.sign(x), top = y + 0.055, w = bodyAt(top), tip: V3 = [x, top, 0]
    for (const f of [-1, 1]) {
      parts.push(bar([s * w, top, f * w], tip, 0.0024), bar([s * w, top + 0.035, f * w], tip, 0.002))
      const m = 0.5, mx = s * w + (x - s * w) * m
      parts.push(bar([mx, top, f * w * (1 - m)], [mx, top + 0.035 * (1 - m), f * w * (1 - m)], 0.0015))
    }
    const string = new THREE.CylinderGeometry(0.0045, 0.0045, top - y, 6)
    string.translate(x, (top + y) / 2, 0)
    parts.push(string)
  }
  return mergeGeometries(parts)
}

/** An H-frame: two poles, a beam, a cross between them. */
function portalGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const leg = new THREE.CylinderGeometry(0.009, 0.014, 1.04, 9, 1)
    leg.translate(s * 0.17, 0.48, 0)
    parts.push(leg)
  }
  const beam = new THREE.BoxGeometry(0.6, 0.016, 0.014)
  beam.translate(0, 0.865, 0)
  parts.push(beam, bar([-0.17, 0.8, 0], [0.17, 0.52, 0], 0.0045), bar([0.17, 0.8, 0], [-0.17, 0.52, 0], 0.0045))
  for (const x of [-0.27, 0, 0.27]) {
    const string = new THREE.CylinderGeometry(0.0045, 0.0045, 0.06, 6)
    string.translate(x, 0.83, 0)
    parts.push(string)
  }
  return mergeGeometries(parts)
}

/** the bake writes this where the map has no height; a line's voltage says more */
const UNTAGGED_TOWER_M = 26
export function towerHeight(tagged: number | null | undefined, volts: number): number {
  if (tagged && tagged !== UNTAGGED_TOWER_M) return tagged
  return volts >= 345000 ? 42 : volts >= 200000 ? 34 : UNTAGGED_TOWER_M
}
/** the highest of "230000;115000" */
const voltsOf = (v: unknown): number => Math.max(0, ...String(v ?? '').split(';').map((x) => Number(x) || 0))

/** Merge without pulling in three's addon: same attributes, concatenated. */
function mergeGeometries(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = []
  const nor: number[] = []
  const idx: number[] = []
  for (const g of list) {
    const gi = g.index
    const gp = g.getAttribute('position') as THREE.BufferAttribute
    const gn = g.getAttribute('normal') as THREE.BufferAttribute
    const base = pos.length / 3
    for (let i = 0; i < gp.count; i++) {
      pos.push(gp.getX(i), gp.getY(i), gp.getZ(i))
      nor.push(gn.getX(i), gn.getY(i), gn.getZ(i))
    }
    if (gi) for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i))
    else for (let i = 0; i < gp.count; i++) idx.push(base + i)
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  out.setIndex(idx)
  return out
}

const kindOf = (k: string): SupportKind => (k === 'tower' || k === 'portal' ? k : 'pole')
interface Support { x: number; y: number; z: number; h: number; kind: SupportKind; yaw: number | null }

/** metres on a side of the cells the supports and the wires are cut into, so what is behind the camera is not drawn */
const CELL_M = 1024

let wireMaterial: THREE.LineBasicMaterial | null = null
/** a line is a pixel wide however far off it is, and a conductor is not: it thins out with the distance instead */
function wireMat(): THREE.LineBasicMaterial {
  if (wireMaterial) return wireMaterial
  wireMaterial = new THREE.LineBasicMaterial({ color: 0x17191b, transparent: true, opacity: 0.85, depthWrite: false })
  wireMaterial.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWireD;').replace('#include <project_vertex>', '#include <project_vertex>\nvWireD = length(mvPosition.xyz);')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWireD;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= clamp(90.0 / max(vWireD, 1.0), 0.1, 1.0);')
  }
  wireMaterial.customProgramCacheKey = () => 'power-wire'
  return wireMaterial
}

/**
 * Build the poles and the wires.
 *
 * `groundAt` takes world x, z. Supports stand on the ground under them, not on the bake's own
 * sample, so a pole beside the road stands on the road's verge and not two metres under it.
 */
export function buildPower(manifest: Manifest, groundAt: (x: number, z: number) => number | null): PowerResult {
  const group = new THREE.Group()
  group.name = 'power'
  const data = manifest.power
  if (!data || (!data.lines?.length && !data.supports?.length)) return { group, supports: 0, spans: 0, wireKm: 0 }

  const support: Support[] = (data.supports ?? []).map((s) => {
    const p = toWorld(s.x, s.y, 0)
    const kind = kindOf(s.kind)
    return { x: p.x, y: groundAt(p.x, p.z) ?? s.z, z: p.z, h: s.height_m || (kind === 'pole' ? 10 : UNTAGGED_TOWER_M), kind, yaw: s.yaw ?? null }
  })
  const nearest = (x: number, z: number) => {
    let best: Support | null = null
    let bd = 25 * 25
    for (const s of support) {
      const d = (s.x - x) ** 2 + (s.z - z) ** 2
      if (d < bd) { bd = d; best = s }
    }
    return best
  }

  // --- which way each support looks, and how tall its line makes it: before anything is hung
  const runs = (data.lines ?? []).map((ln) => {
    const volts = voltsOf((ln as { voltage?: unknown }).voltage)
    const high = ln.kind === 'line'
    const at = (ln.coords ?? []).map((c, i): Support => {
      const p = toWorld(c[0], c[1], 0), on = ln.on?.[i]
      if (on) return { x: p.x, y: groundAt(p.x, p.z) ?? c[2], z: p.z, h: on[1], kind: kindOf(on[0]), yaw: on[2] }
      const s = nearest(p.x, p.z)
      if (s) return s
      return { x: p.x, y: groundAt(p.x, p.z) ?? c[2], z: p.z, h: high ? towerHeight(null, volts) : 10, kind: high ? 'tower' : 'pole', yaw: null }
    })
    if (!ln.on) at.forEach((s, i) => {
      if (s.kind === 'tower') s.h = Math.max(s.h, towerHeight(s.h, volts))
      if (s.yaw !== null) return
      // half way between the span that comes in and the one that goes out
      const a = at[i - 1] ?? s, b = at[i + 1] ?? s
      const la = Math.hypot(s.x - a.x, s.z - a.z) || 1, lb = Math.hypot(b.x - s.x, b.z - s.z) || 1
      const dx = (s.x - a.x) / la + (b.x - s.x) / lb, dz = (s.z - a.z) / la + (b.z - s.z) / lb
      if (Math.hypot(dx, dz) > 1e-3) s.yaw = Math.atan2(dx, dz)
    })
    return { at, high }
  })

  // --- the supports, a mesh for each kind in each cell ----------------------------------------
  const wood = upkeep(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.115, 0.082, 0.056), roughness: 0.95 }), 'stone')
  const steel = upkeep(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.3, 0.305, 0.3), roughness: 0.65, metalness: 0.2 }), 'thing')
  const GEO: Record<SupportKind, () => THREE.BufferGeometry> = { pole: poleGeometry, tower: towerGeometry, portal: portalGeometry }
  const cellOf = (x: number, z: number) => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`
  for (const kind of ['pole', 'tower', 'portal'] as SupportKind[]) {
    const cells = new Map<string, Support[]>()
    for (const s of support) if (s.kind === kind) cells.set(cellOf(s.x, s.z), [...(cells.get(cellOf(s.x, s.z)) ?? []), s])
    if (!cells.size) continue
    const geo = GEO[kind]()
    for (const list of cells.values()) {
      const mesh = new THREE.InstancedMesh(geo, kind === 'pole' ? wood : steel, list.length)
      mesh.name = `power:${kind}`
      mesh.castShadow = true
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0)
      list.forEach((a, i) => {
        const h = a.h * T.POWER_HEIGHT_SCALE
        mesh.setMatrixAt(i, m.compose(new THREE.Vector3(a.x, a.y, a.z), q.setFromAxisAngle(up, a.yaw ?? 0), new THREE.Vector3(h, h, h)))
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
      group.add(mesh)
    }
  }

  // --- the wires ---------------------------------------------------------------------------
  const wires = new Map<string, number[]>()
  let spans = 0
  let wire = 0
  /** where conductor k hangs on a support, for a span that runs (dx, dz) */
  const hang = (s: Support, k: number, dx: number, dz: number) => {
    const yaw = s.yaw ?? Math.atan2(dx, dz), h = s.h * T.POWER_HEIGHT_SCALE
    // the same wire is on the same side of the line at both ends, whichever way the support was turned
    const flip = Math.sin(yaw) * dx + Math.cos(yaw) * dz < 0 ? -1 : 1
    const [x, y] = HANG[s.kind][k]
    return new THREE.Vector3(s.x + Math.cos(yaw) * x * h * flip, s.y + y * h, s.z - Math.sin(yaw) * x * h * flip)
  }
  for (const { at, high } of runs) {
    for (let i = 0; i < at.length - 1; i++) {
      const a = at[i], b = at[i + 1]
      const dx = b.x - a.x, dz = b.z - a.z, span = Math.hypot(dx, dz)
      if (span < 1 || span > 600) continue
      spans++
      wire += span
      const key = cellOf(a.x, a.z)
      let pts = wires.get(key)
      if (!pts) wires.set(key, (pts = []))
      // catenary, approximated by a parabola: sag is what makes a wire look like a wire
      const sag = Math.min(T.POWER_SAG_MAX, span * T.POWER_SAG)
      const n = Math.max(2, Math.min(16, Math.round(span / 12)))
      for (const k of high && a.kind === 'tower' && b.kind === 'tower' ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 6]) {
        const p = hang(a, k, dx, dz), e = hang(b, k, dx, dz)
        const s = k === 6 ? sag * 0.7 : sag // the earth wire is strung tighter
        for (let j = 0; j < n; j++) for (const t of [j / n, (j + 1) / n]) pts.push(p.x + (e.x - p.x) * t, p.y + (e.y - p.y) * t - s * 4 * t * (1 - t), p.z + (e.z - p.z) * t)
      }
    }
  }
  for (const pts of wires.values()) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    const lines = new THREE.LineSegments(geo, wireMat())
    lines.name = 'power:wires'
    group.add(lines)
  }
  return { group, supports: support.length, spans, wireKm: Math.round(wire / 100) / 10 }
}
