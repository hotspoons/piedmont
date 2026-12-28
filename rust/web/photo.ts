// Photographs taken apart away from the page's own thread: a JPEG in, and back come `DOTS`, how wide and high it is, and
// its dots, red green blue and cover, with every smaller copy after it, each half as large (crates/view/src/dress.rs).
const canvas = new OffscreenCanvas(1, 1), ink = canvas.getContext('2d', { willReadFrequently: true })!
onmessage = async (e: MessageEvent<[number, string]>) => {
  const [id, url] = e.data
  try {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${url}: ${r.status}`)
    let from: ImageBitmap = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' })
    const size = [[from.width, from.height]]
    for (let [w, h] = size[0]; w > 1 && h > 1; ) { w >>= 1; h >>= 1; size.push([w, h]) }
    const out = new Uint8Array(12 + size.reduce((n, [w, h]) => n + w * h * 4, 0))
    out.set([68, 79, 84, 83])
    new DataView(out.buffer).setUint32(4, from.width, true)
    new DataView(out.buffer).setUint32(8, from.height, true)
    let at = 12
    for (const [w, h] of size) {
      canvas.width = w; canvas.height = h
      ink.drawImage(from, 0, 0, w, h)
      out.set(ink.getImageData(0, 0, w, h).data, at)
      at += w * h * 4
      from.close()
      from = canvas.transferToImageBitmap()
    }
    from.close()
    postMessage([id, out], { transfer: [out.buffer] })
  } catch (e) { postMessage([id, String(e)]) }
}
