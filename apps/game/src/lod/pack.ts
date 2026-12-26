/** `pack-1`: uint32 LE header length, header JSON, then the blobs at their offsets. */
export function readPack(buf: ArrayBuffer): Map<string, Uint8Array> {
  const view = new DataView(buf)
  const headerLen = view.getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headerLen))) as { rev: number; files: Record<string, [number, number]> }
  const body = 4 + headerLen
  const out = new Map<string, Uint8Array>()
  for (const [name, [off, len]] of Object.entries(header.files)) out.set(name, new Uint8Array(buf, body + off, len))
  return out
}
