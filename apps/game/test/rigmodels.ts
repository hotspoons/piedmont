// Small vehicles made in code, for the wheel finder: written as real .glb files, so that the reader is tried with them.
// They are drawn in the vehicle's own space (x forward, y up, z right, metres) and laid the way glTF wants a thing to
// face, or any other way a test asks for.

export interface Shape { p: number[]; i: number[] }
export interface Part { name?: string; shape?: Shape; at?: [number, number, number]; kids?: Part[]; copies?: [number, number, number][]; material?: string }

export const join = (...s: Shape[]): Shape => { const o: Shape = { p: [], i: [] }; for (const x of s) { const n = o.p.length / 3; o.p.push(...x.p); o.i.push(...x.i.map((k) => k + n)) } return o }
export const shift = (s: Shape, x: number, y: number, z: number): Shape => ({ p: s.p.map((v, k) => v + [x, y, z][k % 3]), i: [...s.i] })
export const turn = (s: Shape, m: (x: number, y: number, z: number) => [number, number, number]): Shape => { const p: number[] = []; for (let k = 0; k < s.p.length; k += 3) p.push(...m(s.p[k], s.p[k + 1], s.p[k + 2])); return { p, i: [...s.i] } }
export function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Shape {
  const p: number[] = []
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) p.push(x, y, z)
  return { p, i: [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3] }
}
/** a ring or, with no hole, a drum, about the z axis */
export function drum(r: number, w: number, hole = 0, n = 28): Shape {
  const p: number[] = [], i: number[] = []
  for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); for (const [q, z] of [[r, -w / 2], [r, w / 2], [hole, w / 2], [hole, -w / 2]]) p.push(c * q, s * q, z) }
  for (let k = 0; k < n; k++) for (let e = 0; e < 4; e++) { const a = k * 4 + e, b = k * 4 + ((e + 1) % 4), c = ((k + 1) % n) * 4 + e, d = ((k + 1) % n) * 4 + ((e + 1) % 4); i.push(a, c, b, b, c, d) }
  return { p, i }
}
/** tyre, rim with spokes, disc */
export const tyre = (r: number, w: number): Shape => drum(r, w, r * 0.68)
export const rim = (r: number, w: number, side: number): Shape => join(drum(r * 0.67, w * 0.9, r * 0.6), ...Array.from({ length: 5 }, (_, k) => { const a = (k / 5) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return turn(box(0, -r * 0.05, side * w * 0.3 - 0.01, r * 0.6, r * 0.05, side * w * 0.3 + 0.01), (x, y, z) => [x * c - y * s, x * s + y * c, z]) }))
export const caliper = (r: number, side: number): Shape => box(r * 0.3, -r * 0.18, -side * 0.02 - 0.04, r * 0.55, r * 0.18, -side * 0.02 + 0.04)
export const wheel = (r: number, w: number, side: number): Shape => join(tyre(r, w), rim(r, w, side))

export interface Four { base?: number; track?: number; r?: number; w?: number; rear?: { r: number; w: number } }
/** the four places: front left, front right, rear left, rear right */
export function corners(o: Four = {}): { key: string; at: [number, number, number]; side: number; r: number; w: number }[] {
  const { base = 2.7, track = 1.56, r = 0.33, w = 0.22 } = o, back = o.rear ?? { r, w }
  return [['FL', 1, -1], ['FR', 1, 1], ['RL', -1, -1], ['RR', -1, 1]].map(([key, x, z]) => { const q = x === 1 ? { r, w } : back; return { key: key as string, at: [(x as number) * base / 2, q.r, (z as number) * track / 2] as [number, number, number], side: z as number, ...q } })
}
/** a saloon: a tub between the wheels, wings over them, a cabin. Shorter in front than behind */
export function carBody(o: Four = {}): Shape {
  const { base = 2.7, track = 1.56, r = 0.33, w = 0.22 } = o, half = track / 2 + w / 2 + 0.03, f = base / 2 + r * 2.4, b = -base / 2 - r * 3, top = r * 2 + 0.12, gap = r + 0.1
  return join(box(b, r * 0.7, -half + w + 0.08, f, top, half - w - 0.08), box(b, top, -half, f, top + 0.25, half), box(-base * 0.4, top + 0.25, -half * 0.8, base * 0.22, top + 0.72, half * 0.8),
    ...[-1, 1].map((s) => box(-base / 2 + gap, r * 0.6, Math.min(s * half, s * (half - 0.06)), base / 2 - gap, top, Math.max(s * half, s * (half - 0.06)))))
}
/** one skin of everything a rule calls solid, in cubes: what comes out of a picture */
export function skin(solid: (x: number, y: number, z: number) => boolean, lo: number[], hi: number[], cell: number): Shape {
  const n = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k]) / cell)), at = new Map<string, number>(), p: number[] = [], i: number[] = []
  const has = (x: number, y: number, z: number) => solid(lo[0] + (x + 0.5) * cell, lo[1] + (y + 0.5) * cell, lo[2] + (z + 0.5) * cell)
  const v = (x: number, y: number, z: number) => { const k = `${x},${y},${z}`; let q = at.get(k); if (q === undefined) { q = p.length / 3; at.set(k, q); p.push(lo[0] + x * cell, lo[1] + y * cell, lo[2] + z * cell) } return q }
  const FACES = [[[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]], [[-1, 0, 0], [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]], [[0, 1, 0], [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]], [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]], [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [[0, 0, -1], [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]]] as [number[], number[][]][]
  for (let x = 0; x < n[0]; x++) for (let y = 0; y < n[1]; y++) for (let z = 0; z < n[2]; z++) {
    if (!has(x, y, z)) continue
    for (const [d, c] of FACES) if (!has(x + d[0], y + d[1], z + d[2])) { const q = c.map((k) => v(x + k[0], y + k[1], z + k[2])); i.push(q[0], q[1], q[2], q[0], q[2], q[3]) }
  }
  return { p, i }
}

/** forward to +z and right to -x, as glTF would have it */
export const GLTF_WAY = [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1]
export function glb(parts: Part[], way: number[] = GLTF_WAY): Uint8Array<ArrayBuffer> {
  const nodes: Record<string, unknown>[] = [], meshes: unknown[] = [], accessors: unknown[] = [], views: unknown[] = [], chunks: Uint8Array[] = [], materials: { name: string }[] = [], made = new Map<Shape, number>()
  let size = 0, copied = false
  const view = (a: Float32Array | Uint32Array) => { views.push({ buffer: 0, byteOffset: size, byteLength: a.byteLength }); chunks.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); size += a.byteLength; return views.length - 1 }
  const vec = (l: number[]) => { const lo = [0, 1, 2].map((k) => l.reduce((m, v, i) => (i % 3 === k && v < m ? v : m), Infinity)), hi = [0, 1, 2].map((k) => l.reduce((m, v, i) => (i % 3 === k && v > m ? v : m), -Infinity)); accessors.push({ bufferView: view(Float32Array.from(l)), componentType: 5126, count: l.length / 3, type: 'VEC3', min: lo.map(Math.fround), max: hi.map(Math.fround) }); return accessors.length - 1 }
  const add = (part: Part): number => {
    const at = nodes.length, n: Record<string, unknown> = {}
    nodes.push(n)
    if (part.name) n.name = part.name
    if (part.at) n.translation = part.at
    if (part.shape) {
      let m = made.get(part.shape)
      if (m === undefined) {
        const position = vec(part.shape.p)
        accessors.push({ bufferView: view(Uint32Array.from(part.shape.i)), componentType: 5125, count: part.shape.i.length, type: 'SCALAR' })
        const name = part.material ?? 'Paint', known = materials.findIndex((x) => x.name === name)
        if (known < 0) materials.push({ name })
        made.set(part.shape, (m = meshes.push({ primitives: [{ attributes: { POSITION: position }, indices: accessors.length - 1, material: known < 0 ? materials.length - 1 : known }] }) - 1))
      }
      n.mesh = m
    }
    if (part.copies) { copied = true; n.extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: vec(part.copies.flat()) } } } }
    if (part.kids) n.children = part.kids.map(add)
    return at
  }
  nodes.push({ name: 'Scene_Root', matrix: way })
  nodes[0].children = parts.map(add)
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, ...(copied ? { extensionsUsed: ['EXT_mesh_gpu_instancing'] } : {}), scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, materials, accessors, bufferViews: views, buffers: [{ byteLength: size }] }))
  const pad = (4 - (json.length % 4)) % 4, out = new Uint8Array(28 + json.length + pad + size), v = new DataView(out.buffer)
  v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true)
  v.setUint32(12, json.length + pad, true); v.setUint32(16, 0x4e4f534a, true)
  out.set(json, 20); out.fill(32, 20 + json.length, 20 + json.length + pad)
  const b = 20 + json.length + pad
  v.setUint32(b, size, true); v.setUint32(b + 4, 0x004e4942, true)
  let o = b + 8
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}

/* ---- whole vehicles --------------------------------------------------------------------------- */

const NAMES: Record<string, (k: string) => string> = {
  plain: (k) => `Wheel_${k}`, words: (k) => `${k[0] === 'F' ? 'Front' : 'Rear'}${k[1] === 'L' ? 'Left' : 'Right'}Tire`, german: (k) => `Rad_${k[0] === 'F' ? 'V' : 'H'}${k[1]}`, none: () => '', numbers: (k) => `Cylinder.${k}`.replace(/[FLR]+$/, (s) => ({ FL: '001', FR: '002', RL: '003', RR: '004' })[s]!),
}
export const namedCar = (names: keyof typeof NAMES, o: Four = {}): Part[] => [{ name: names === 'none' ? '' : 'Body', shape: carBody(o) }, ...corners(o).map((c) => ({ name: NAMES[names](c.key), at: c.at, shape: wheel(c.r, c.w, c.side) }))]
/** tyre, rim, disc and caliper as nodes by themselves, in a group or loose */
export const partedCar = (grouped: boolean): Part[] => [{ name: 'Body', shape: carBody() }, ...corners().flatMap((c): Part[] => {
  const kids: Part[] = [{ name: `Tyre_${c.key}`, shape: tyre(c.r, c.w) }, { name: `Rim_${c.key}`, shape: rim(c.r, c.w, c.side) }, { name: `BrakeDisc_${c.key}`, shape: drum(0.16, 0.02, 0.05) }, { name: `Caliper_${c.key}`, shape: caliper(c.r, c.side) }]
  return grouped ? [{ name: `Corner_${c.key}`, at: c.at, kids }] : kids.map((k) => ({ ...k, at: c.at }))
})]
export const oneMeshWheels = (): Part[] => [{ name: 'Body', shape: carBody() }, { name: 'Wheels', shape: join(...corners().map((c) => shift(wheel(c.r, c.w, c.side), ...c.at))) }]
export const mergedCar = (o: Four = {}): Part[] => [{ name: 'mesh_0', shape: join(carBody(o), ...corners(o).map((c) => shift(join(wheel(c.r, c.w, c.side), caliper(c.r, c.side)), ...c.at))) }]
export const copiedWheels = (): Part[] => [{ name: 'Body', shape: carBody() }, { name: 'Wheel', shape: wheel(0.33, 0.22, 1), copies: corners().map((c) => c.at) }]
/** a spare on the tailgate and one flat in the boot, and a steering wheel */
export const extras = (named: boolean): Part[] => [
  { name: named ? 'SteeringWheel' : 'Torus.007', at: [0.35, 0.98, -0.35], shape: turn(drum(0.19, 0.03, 0.16), (x, y, z) => { const a = 0.42; const [f, u, r] = [z, y, x]; return [f * Math.cos(a) - u * -Math.sin(a), u * Math.cos(a) - f * Math.sin(a), r] }) },
  { name: named ? 'Spare_Wheel' : 'Torus.008', at: [-2.45, 0.85, 0], shape: turn(wheel(0.33, 0.2, 1), (x, y, z) => [z, y, x]) },
  { name: named ? 'spare_tyre_boot' : 'Torus.009', at: [-1.9, 0.92, 0], shape: turn(wheel(0.33, 0.2, 1), (x, y, z) => [x, z, y]) },
]
export const motorcycle = (named = false): Part[] => [
  { name: 'Frame', shape: join(box(-0.45, 0.35, -0.12, 0.4, 0.85, 0.12), box(-0.8, 0.75, -0.13, -0.1, 0.9, 0.13)) }, { name: 'Handlebar', shape: box(0.42, 1.0, -0.38, 0.47, 1.04, 0.38) },
  { name: named ? 'fork' : 'Cube.003', shape: join(box(0.42, 0.35, -0.11, 0.7, 0.95, -0.08), box(0.42, 0.35, 0.08, 0.7, 0.95, 0.11)) },
  { name: named ? 'front_wheel' : 'Cylinder', at: [0.72, 0.31, 0], shape: wheel(0.31, 0.12, 1) }, { name: named ? 'rear_wheel' : 'Cylinder.001', at: [-0.7, 0.31, 0], shape: wheel(0.31, 0.17, 1) },
]
const ATV: Four = { base: 1.25, track: 0.9, r: 0.28, w: 0.2, rear: { r: 0.28, w: 0.26 } }
export const atv = (): Part[] => [{ name: 'Body', shape: join(box(-0.8, 0.35, -0.2, 0.75, 0.75, 0.2), box(-0.85, 0.72, -0.5, -0.35, 0.78, 0.5), box(0.35, 0.72, -0.5, 0.85, 0.78, 0.5)) }, { name: 'Handlebar', shape: box(0.3, 0.95, -0.38, 0.35, 1, 0.38) }, ...corners(ATV).map((c, i) => ({ name: `Cylinder.00${i}`, at: c.at, shape: wheel(c.r, c.w, c.side) }))]
export const trike = (): Part[] => [{ name: 'Body', shape: join(box(-0.7, 0.3, -0.35, 0.6, 0.7, 0.35), box(-0.7, 0.7, -0.35, -0.3, 1, 0.35)) }, { at: [0.85, 0.25, 0], shape: wheel(0.25, 0.12, 1) }, { at: [-0.6, 0.25, -0.5], shape: wheel(0.25, 0.14, -1) }, { at: [-0.6, 0.25, 0.5], shape: wheel(0.25, 0.14, 1) }]
/** three axles, the two at the back on double tyres */
export const lorry = (): Part[] => {
  const r = 0.5, at: Part[] = []
  for (const s of [-1, 1]) { at.push({ at: [2.9, r, s * 1.0], shape: wheel(r, 0.3, s) }); for (const x of [-1.6, -2.95]) for (const z of [0.78, 1.1]) at.push({ at: [x, r, s * z], shape: wheel(r, 0.28, s) }) }
  return [{ name: 'Cab', shape: box(2, 0.6, -0.8, 4, 1.1, 0.8) }, { name: 'Cab2', shape: box(2, 1.1, -1.22, 4.1, 2.9, 1.22) }, { name: 'Load', shape: join(box(-4, 0.75, -0.45, 2, 1.1, 0.45), box(-4, 1.12, -1.25, 1.9, 3.4, 1.25)) }, ...at]
}
export const fusedCar = (): Part[] => {
  const c = corners({ w: 0.24 }), half = 0.92
  const solid = (x: number, y: number, z: number) => {
    if (c.some((w) => Math.hypot(x - w.at[0], y - w.at[1]) < w.r && Math.abs(z - w.at[2]) < w.w / 2)) return true
    if (Math.abs(z) > half || x < -2.35 || x > 2.15) return false
    if (y > 0.8 && y < 1.02) return true
    if (y >= 1.02) return y < 1.42 && x > -1.3 + (y - 1) && x < 0.7 - (y - 1) * 1.2 && Math.abs(z) < 0.72
    if (y < 0.24) return false
    return Math.abs(z) < 0.72 || !c.some((w) => Math.hypot(x - w.at[0], y - w.at[1]) < 0.41)
  }
  return [{ name: 'geometry_0', shape: skin(solid, [-2.5, 0, -1], [2.3, 1.5, 1], 0.02) }]
}
/** as somebody parked it: the front wheels steered, all of them leaning in a little */
export const parkedCar = (): Part[] => [{ name: 'Body', shape: carBody() }, ...corners().map((c): Part => {
  const lean = 0.06 * -c.side, steer = c.key[0] === 'F' ? 0.35 : 0
  return { at: c.at, shape: turn(wheel(c.r, c.w, c.side), (x, y, z) => { const q = y * Math.cos(lean) - z * Math.sin(lean), w = y * Math.sin(lean) + z * Math.cos(lean); return [x * Math.cos(steer) + w * Math.sin(steer), q, -x * Math.sin(steer) + w * Math.cos(steer)] }) }
})]
export const trailer = (): Part[] => [{ name: 'Box', shape: box(-1.2, 0.5, -0.7, 1.2, 1.2, 0.7) }, ...[-1, 1].map((s): Part => ({ name: 'Wheel', at: [0, 0.3, s * 0.85], shape: wheel(0.3, 0.18, s) }))]
export const house = (): Part[] => [{ name: 'Walls', shape: box(-5, 0, -4, 5, 3, 4) }, { name: 'Roof', shape: box(-5.2, 3, -4.2, 5.2, 3.4, 4.2) }, { name: 'Chimney', at: [2, 4, 1], shape: turn(drum(0.3, 1.4), (x, y, z) => [x, z, y]) }]
/** water butts, standing up: round, low and in fours, and no wheels */
export const table = (): Part[] => [{ name: 'Top', shape: box(-1, 0.7, -0.6, 1, 0.78, 0.6) }, ...corners({ base: 1.7, track: 1 }).map((c): Part => ({ name: 'Leg', at: [c.at[0], 0.35, c.at[2]], shape: turn(drum(0.05, 0.7), (x, y, z) => [x, z, y]) }))]
