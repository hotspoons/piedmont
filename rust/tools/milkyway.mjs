// node tools/milkyway.mjs: the web game's picture of the Milky Way (pipelines/sky, NASA's Deep Star Maps 2020) as the engine
// has it, crates/view/src/milkyway.bin: its colour small, which has no detail in it, and its light in strips, each of which
// is unpacked in a few milliseconds. Every one is a JPEG with its length before it.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
const at = (p) => new URL(p, import.meta.url).pathname
const sharp = createRequire(at('../../package.json'))('sharp')
const [W, H, STRIPS, HUE] = [3072, 1536, 6, 512]
const { data, info } = await sharp(at('../../apps/game/public/assets/sky/milkyway.jpg')).removeAlpha().raw().toBuffer({ resolveWithObject: true })
const line = Float64Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
const root = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
// dots of the light as they are, those of the colour as the mean of many, by how bright each is
const k = info.width / HUE, light = Buffer.alloc(info.width * info.height), sums = new Float64Array(HUE * (HUE / 2) * 4)
for (let i = 0; i < light.length; i++) {
  const c = [0, 1, 2].map((j) => line[data[i * 3 + j]]), l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  light[i] = root(l)
  const o = (Math.floor(Math.floor(i / info.width) / k) * HUE + Math.floor((i % info.width) / k)) * 4
  for (let j = 0; j < 3; j++) sums[o + j] += c[j]
  sums[o + 3] += l
}
// (a colour against its own light, half of it so that twice as much fits; where there is no light it is white)
const hue = Buffer.alloc(HUE * (HUE / 2) * 3)
for (let i = 0; i < hue.length / 3; i++) for (let j = 0; j < 3; j++) hue[i * 3 + j] = Math.min(255, Math.round(127.5 * ((sums[i * 4 + j] + 0.01) / (sums[i * 4 + 3] + 0.01))))
const small = await sharp(light, { raw: { width: info.width, height: info.height, channels: 1 } }).resize(W, H).toColourspace('b-w').raw().toBuffer()
const parts = [await sharp(hue, { raw: { width: HUE, height: HUE / 2, channels: 3 } }).jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer()]
for (let s = 0, h = H / STRIPS; s < STRIPS; s++) parts.push(await sharp(small.subarray(s * h * W, (s + 1) * h * W), { raw: { width: W, height: h, channels: 1 } }).jpeg({ quality: 82, mozjpeg: true, progressive: false }).toBuffer())
const long = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
const out = Buffer.concat(parts.flatMap((p) => [long(p.length), p]))
writeFileSync(at('../crates/view/src/milkyway.bin'), out)
console.log(`${STRIPS} strips of ${W} x ${H / STRIPS}, and the colour: ${out.length} bytes`)
