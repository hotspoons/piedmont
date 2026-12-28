// Unpacks the triangles of a .glb that packs them with Draco, for whoever reads a model here and has no page to do it.
// It is the decoder the page loads (apps/game/public/assets/vendor/draco), run as it is: that file is written for a
// script tag, so it is read as text and asked for the one function it makes.
import { readFileSync } from 'node:fs'

const FILE = new URL('../../apps/game/public/assets/vendor/draco/draco_decoder.js', import.meta.url)
let ready = null

/** a function for readGlb's `unpack`, or null where the decoder is not there */
export function undraco() {
  return (ready ??= (async () => {
    let text
    try { text = readFileSync(FILE, 'utf8') } catch { return null }
    const d = await new Function('process', `${text}\nreturn DracoDecoderModule`)(undefined)()
    return (bytes, attributes) => {
      const decoder = new d.Decoder(), buffer = new d.DecoderBuffer(), mesh = new d.Mesh()
      try {
        buffer.Init(new Int8Array(bytes), bytes.length)
        const how = decoder.DecodeBufferToMesh(buffer, mesh)
        if (!how.ok()) throw new Error(how.error_msg())
        const points = mesh.num_points(), faces = mesh.num_faces()
        const many = (count, size, Kind, kind, read) => {
          const at = d._malloc(count * size)
          try { read(count * size, at); return new Kind(d[kind].buffer, at, count).slice() } finally { d._free(at) }
        }
        const positions = many(points * 3, 4, Float32Array, 'HEAPF32', (n, at) => decoder.GetAttributeDataArrayForAllPoints(mesh, decoder.GetAttributeByUniqueId(mesh, attributes.POSITION), d.DT_FLOAT32, n, at))
        const index = many(faces * 3, 4, Uint32Array, 'HEAPU32', (n, at) => decoder.GetTrianglesUInt32Array(mesh, n, at))
        return { positions, index }
      } finally { d.destroy(mesh); d.destroy(buffer); d.destroy(decoder) }
    }
  })())
}
