// A .glb somebody hands over, looked at before anything draws it. The file is a stranger's: it is held to a size,
// it may not fetch anything from anywhere, and what it says it holds is counted from its own table before a
// loader is let near it. No three here: the editor, the page and the tests ask the same.

export const GLB_LIMITS = {
  /** the file itself, from the library and inside a definition */
  bytes: 40 * 1024 * 1024, inside: 4 * 1024 * 1024,
  triangles: 400_000, meshes: 500, nodes: 3000, images: 40,
  /** a picture's side, px: a small file can say it is enormous */
  side: 4096,
}
export interface GlbReport { ok: boolean; errors: string[]; triangles: number; nodes: string[]; materials: string[]; images: number }

interface Gltf {
  buffers?: { uri?: string; byteLength?: number }[]; images?: { uri?: string; bufferView?: number; mimeType?: string }[]
  bufferViews?: { byteOffset?: number; byteLength: number }[]; accessors?: { count: number }[]
  meshes?: { primitives: { indices?: number; mode?: number; attributes: Record<string, number> }[] }[]
  nodes?: { name?: string; mesh?: number }[]; materials?: { name?: string }[]
}

export function lookAtGlb(bytes: Uint8Array, most = GLB_LIMITS.bytes): GlbReport {
  const out: GlbReport = { ok: false, errors: [], triangles: 0, nodes: [], materials: [], images: 0 }
  const no = (e: string) => { out.errors.push(e); return out }
  if (bytes.length > most) return no(`The model is ${mb(bytes.length)} MB; the most is ${mb(most)} MB.`)
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 20 || v.getUint32(0, true) !== 0x46546c67) return no('This is not a .glb file. In Blender: File, Export, glTF 2.0, format glTF Binary.')
  if (v.getUint32(4, true) !== 2) return no('This is an old .glb: export it again as glTF 2.0.')
  const len = v.getUint32(12, true)
  if (v.getUint32(16, true) !== 0x4e4f534a || 20 + len > bytes.length) return no('The file is cut short.')
  let g: Gltf
  try { g = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len))) } catch { return no('The file is damaged: its table cannot be read.') }
  if (!g || typeof g !== 'object') return no('The file is damaged: its table is empty.')
  try {
    for (const x of [...(g.buffers ?? []), ...(g.images ?? [])]) if (x.uri !== undefined && !/^data:/i.test(x.uri)) { out.errors.push(`The model fetches "${String(x.uri).slice(0, 60)}" from elsewhere. Export it as one .glb with everything inside.`); break }
    const bin = 20 + len + 8
    out.nodes = (g.nodes ?? []).map((n) => n.name ?? '').filter(Boolean)
    out.materials = (g.materials ?? []).map((n) => n.name ?? '').filter(Boolean)
    out.images = g.images?.length ?? 0
    // a mesh is drawn as often as nodes name it
    const tris = (g.meshes ?? []).map((m) => m.primitives.reduce((n, p) => n + ((p.mode ?? 4) === 4 ? (g.accessors?.[p.indices ?? p.attributes.POSITION]?.count ?? 0) / 3 : 0), 0))
    for (const n of g.nodes ?? []) if (n.mesh !== undefined) out.triangles += tris[n.mesh] ?? 0
    out.triangles = Math.round(out.triangles)
    const over = (n: number, is: number, what: string) => { if (n > is) out.errors.push(`The model has ${n.toLocaleString('en')} ${what}; the most is ${is.toLocaleString('en')}.`) }
    over(out.triangles, GLB_LIMITS.triangles, 'triangles')
    over(g.nodes?.length ?? 0, GLB_LIMITS.nodes, 'nodes')
    over(g.meshes?.length ?? 0, GLB_LIMITS.meshes, 'meshes')
    over(out.images, GLB_LIMITS.images, 'pictures')
    if (!out.triangles) out.errors.push('There is nothing to see in the model: it has no triangles.')
    for (const im of g.images ?? []) {
      const b = im.bufferView === undefined ? null : g.bufferViews?.[im.bufferView]
      const s = pictureSize(b ? bytes.subarray(bin + (b.byteOffset ?? 0), bin + (b.byteOffset ?? 0) + b.byteLength) : head(im.uri ?? ''))
      if (!s) { out.errors.push('A picture in the model is of a kind that is not read here: use PNG, JPEG or WebP.'); break }
      if (Math.max(...s) > GLB_LIMITS.side) { out.errors.push(`A picture in the model is ${s[0]} by ${s[1]} pixels; the most is ${GLB_LIMITS.side} a side.`); break }
    }
  } catch { return no('The file is damaged: its table does not make sense.') }
  out.ok = !out.errors.length
  return out
}
/** the start of a picture written into the table as text */
const head = (uri: string) => { try { return Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1).slice(0, 262144)), (c) => c.charCodeAt(0)) } catch { return new Uint8Array() } }
const mb = (n: number) => Math.round(n / 1048576 * 10) / 10

/** width and height as a PNG's, a JPEG's or a WebP's own head says; null when it says nothing */
export function pictureSize(b: Uint8Array): [number, number] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length > 24 && v.getUint32(0) === 0x89504e47) return [v.getUint32(16), v.getUint32(20)]
  if (b.length > 4 && v.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null
      const m = b[i + 1]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [v.getUint16(i + 7), v.getUint16(i + 5)]
      i += 2 + v.getUint16(i + 2)
    }
  }
  if (b.length > 30 && v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) {
    const kind = v.getUint32(12)
    if (kind === 0x56503858) return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))]
    if (kind === 0x56503820) return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff]
    if (kind === 0x5650384c) { const n = v.getUint32(21, true); return [1 + (n & 0x3fff), 1 + ((n >> 14) & 0x3fff)] }
  }
  return null
}
