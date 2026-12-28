// The few shapes every model is made of, and the joints they hang on.
//
// A model is a tree of groups (the joints) with at most one mesh each, so a person is a dozen draws
// and a plane three. Everything is a `tube`: a skin stretched over ovals along a line, which is a
// fuselage, a wing, an arm, a horse's neck and a wheel's tyre alike, and smooth where a box is not.
//
// MODEL FRAME: x forward, y up, z right, metres, the origin on the ground under the middle.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** a point of a tube: where, and the oval there (half-width across, half-height) */
export type Ring = [x: number, y: number, z: number, w: number, h?: number]

export interface Skin {
  colour: number
  /** what faces the ground, when it is another colour: a deer's belly */
  belly?: number
  sides?: number
  /** which way the oval's height points where the line itself runs up and down */
  up?: [number, number, number]
}

const col = new THREE.Color(), under = new THREE.Color()

function finish(g: THREE.BufferGeometry, skin: Skin): THREE.BufferGeometry {
  const n = g.getAttribute('normal'), c = new Float32Array(n.count * 3)
  col.setHex(skin.colour)
  under.setHex(skin.belly ?? skin.colour)
  for (let i = 0; i < n.count; i++) {
    const k = skin.belly === undefined ? 0 : Math.min(1, Math.max(0, -n.getY(i) * 2.2 - 0.5))
    c[i * 3] = col.r + (under.r - col.r) * k
    c[i * 3 + 1] = col.g + (under.g - col.g) * k
    c[i * 3 + 2] = col.b + (under.b - col.b) * k
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3))
  g.deleteAttribute('uv')
  return g
}

/** a skin over ovals along a line, closed at both ends */
export function tube(rings: Ring[], skin: Skin): THREE.BufferGeometry {
  const sides = skin.sides ?? 12
  const at = rings.map((r) => new THREE.Vector3(r[0], r[1], r[2]))
  const pos: number[] = [], idx: number[] = []
  const t = new THREE.Vector3(), side = new THREE.Vector3(), top = new THREE.Vector3()
  const up = new THREE.Vector3(...(skin.up ?? [0, 1, 0]))
  rings.forEach((r, i) => {
    t.subVectors(at[Math.min(i + 1, at.length - 1)], at[Math.max(0, i - 1)]).normalize()
    // a line straight up has no "up" across it: forward will do
    if (Math.abs(t.dot(up)) > 0.96) side.crossVectors(t, top.set(-1, 0, 0)).normalize()
    else side.crossVectors(t, up).normalize()
    top.crossVectors(side, t)
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, u = Math.cos(a) * r[3], v = Math.sin(a) * (r[4] ?? r[3])
      pos.push(r[0] + side.x * u + top.x * v, r[1] + side.y * u + top.y * v, r[2] + side.z * u + top.z * v)
    }
  })
  for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < sides; k++) {
    const a = i * sides + k, b = i * sides + ((k + 1) % sides), c = a + sides, d = b + sides
    idx.push(a, c, b, b, c, d)
  }
  for (const [ring, flip] of [[0, true], [rings.length - 1, false]] as const) {
    const c = pos.length / 3
    pos.push(rings[ring][0], rings[ring][1], rings[ring][2])
    for (let k = 0; k < sides; k++) {
      const a = ring * sides + k, b = ring * sides + ((k + 1) % sides)
      if (flip) idx.push(c, a, b)
      else idx.push(c, b, a)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return finish(g, skin)
}

/** a hull's cross-section at x: points from the keel out and up, over the edge and down inside, as [out, up] */
export interface Frame { x: number; at: [out: number, up: number][] }
/**
 * A hull: a skin over frames from stern to bow, the same on both sides, with a hard edge along every line of points
 * (a chine, a gunwale) and smooth between them. Strip `i`, between points i and i+1, has `colours[i]`. `rim` is the
 * point the sides end at: below it the stern is closed on the outside, above it on the inside.
 */
export function hull(frames: Frame[], colours: number[], rim: number): THREE.BufferGeometry {
  const out: THREE.BufferGeometry[] = []
  const skin = (pos: number[], idx: number[], colour: number) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    out.push(finish(g, { colour }))
  }
  for (const side of [1, -1]) for (let j = 0; j + 1 < frames[0].at.length; j++) {
    const pos: number[] = [], idx: number[] = []
    for (const f of frames) for (const [o, u] of [f.at[j], f.at[j + 1]]) pos.push(f.x, u, o * side)
    for (let i = 0; i + 1 < frames.length; i++) {
      const a = i * 2, b = a + 2, c = a + 1, d = a + 3
      if (side > 0) idx.push(a, b, c, c, b, d)
      else idx.push(a, c, b, c, d, b)
    }
    skin(pos, idx, colours[j])
  }
  const last = frames[0].at.length - 1, bow = frames[frames.length - 1]
  // the transom, seen from behind and from in the boat, and the stem
  for (const [f, from, to, back] of [[frames[0], 0, rim, true], [frames[0], rim, last, false], [bow, 0, bow.at[last][1] > bow.at[rim][1] ? last : rim, false]] as const) for (let j = from; j < to; j++) {
    const [o0, u0] = f.at[j], [o1, u1] = f.at[j + 1], x = f.x + (back || f === bow ? 0 : 0.005)
    const up = u1 > u0
    skin([x, u0, -o0, x, u0, o0, x, u1, -o1, x, u1, o1], (up === back) ? [0, 1, 2, 1, 3, 2] : [0, 2, 1, 1, 2, 3], colours[j])
  }
  return merge(out)
}

/** a limb: round, from here to there */
export const limb = (a: [number, number, number], b: [number, number, number], ra: number, rb: number, colour: number, sides = 8): THREE.BufferGeometry =>
  tube([[...a, ra * 0.55], [a[0] + (b[0] - a[0]) * 0.08, a[1] + (b[1] - a[1]) * 0.08, a[2] + (b[2] - a[2]) * 0.08, ra], [a[0] + (b[0] - a[0]) * 0.92, a[1] + (b[1] - a[1]) * 0.92, a[2] + (b[2] - a[2]) * 0.92, rb], [...b, rb * 0.55]], { colour, sides })

/** a box, turned if asked, for what really is one */
export function block(w: number, h: number, d: number, at: [number, number, number], colour: number, turn: [number, number, number] = [0, 0, 0]): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d)
  g.rotateX(turn[0]); g.rotateY(turn[1]); g.rotateZ(turn[2])
  g.translate(...at)
  return finish(g, { colour })
}

/** an egg */
export function ball(at: [number, number, number], rx: number, ry: number, rz: number, colour: number, belly?: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 16, 12)
  g.scale(rx, ry, rz)
  g.computeVertexNormals()
  g.translate(...at)
  return finish(g, { colour, belly })
}

/** a wing from root to tip along z: chord and thickness at each end, swept back by `sweep` */
export function wing(at: [number, number, number], span: number, root: number, tip: number, thick: number, sweep: number, rise: number, colour: number, belly?: number): THREE.BufferGeometry {
  const rings: Ring[] = [0, 0.02, 0.5, 0.96, 1].map((f) => {
    const c = (root + (tip - root) * f) / 2 * (f === 0 || f === 1 ? 0.7 : 1)
    return [at[0] - sweep * f, at[1] + rise * f, at[2] + span * f, c, thick * (1 - 0.6 * f) * (f === 1 ? 0.4 : 1)]
  })
  return tube(rings, { colour, belly, sides: 14 })
}

/** a wheel standing in the x–y plane: tyre, rim and spokes or a disc */
export function wheel(radius: number, width: number, opts: { tyre?: number; rim?: number; spokes?: number; hub?: number } = {}): THREE.BufferGeometry {
  const tyre = opts.tyre ?? 0x17181a, rim = opts.rim ?? 0x9a9ea3
  const t = new THREE.TorusGeometry(radius - width / 2, width / 2, 10, 28)
  const out = [finish(t, { colour: tyre })]
  const r = radius - width
  if (opts.spokes) {
    const ring = new THREE.TorusGeometry(r, width * 0.16, 6, 28)
    out.push(finish(ring, { colour: rim }))
    for (let i = 0; i < opts.spokes; i++) {
      const a = (i / opts.spokes) * Math.PI * 2, w = width * 0.12
      out.push(limb([0, 0, 0], [Math.cos(a) * r, Math.sin(a) * r, 0], w * 1.6, w, rim, 5))
    }
  } else out.push(tube([[0, 0, -width * 0.3, r], [0, 0, width * 0.3, r]], { colour: rim, sides: 20 }))
  out.push(tube([[0, 0, -width * 0.6, opts.hub ?? width * 0.5], [0, 0, width * 0.6, opts.hub ?? width * 0.5]], { colour: 0x55595e, sides: 10 }))
  return merge(out)
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false)
  for (const p of parts) p.dispose()
  return g
}

let paint: THREE.MeshStandardMaterial | null = null
let glass: THREE.MeshStandardMaterial | null = null
let blur: THREE.MeshStandardMaterial | null = null
let gel: THREE.MeshStandardMaterial | null = null
/** the shine of a boat's hull */
export const gelOf = () => (gel ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.02 }))
/** one material for every model, the colours being in the vertices */
export const paintOf = () => (paint ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.04 }))
export const glassOf = () => (glass ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.4 }))
/** what a blade is at speed */
export const blurOf = () => (blur ??= new THREE.MeshStandardMaterial({ color: 0x22252a, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, roughness: 1 }))

/** a joint: a group at its pivot, with what hangs on it as one mesh */
export function joint(parent: THREE.Object3D, at: [number, number, number], parts: THREE.BufferGeometry[] = [], material: () => THREE.Material = paintOf): THREE.Group {
  const g = new THREE.Group()
  g.position.set(...at)
  if (parts.length) {
    const m = new THREE.Mesh(merge(parts), material())
    m.castShadow = true
    m.receiveShadow = true
    g.add(m)
  }
  parent.add(g)
  return g
}
