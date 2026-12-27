// The game's own renderer without a browser: three.js, its GLSL, gpu/gl.ts, the Sky and the Clouds, unchanged, in a JavaScript
// engine with wgpu under it. The canvas is a texture and there is no page. rust/tools/three-native.mjs bundles and runs it.
import * as THREE from 'three'
import { GpuGL } from '../../apps/game/src/gpu/gl'
import { Translator } from '../../apps/game/src/gpu/translate'
import { RustCore } from '../../apps/game/src/rust/wasm'
import { Clouds } from '../../apps/game/src/visuals/clouds'
import { Sky } from '../../apps/game/src/visuals/sky'
import { sceneSize } from '../../apps/game/src/visuals/scenesize'
import { DETAIL_N, FIELD_M, FIELD_N, SHAPE_N } from '../../apps/game/src/weather/noise'
import { PRESETS, type PresetName } from '../../apps/game/src/weather/presets'
import { start } from './core'

declare const Deno: { args: string[]; readFile(p: string): Promise<Uint8Array>; readTextFile(p: string): Promise<string>; writeFile(p: string, b: Uint8Array): Promise<void> }
const [dir, web, networkText, out] = Deno.args, W = 1280, H = 720
const module = async (p: string) => WebAssembly.compile((await Deno.readFile(p)) as Uint8Array<ArrayBuffer>)
const core = await RustCore.start(await module(`${dir}/piedmont-simd.wasm`))
// (rust/flag.ts is replaced by this in the bundle: the clouds take their noise from the core)
const noise = core.noise(SHAPE_N, DETAIL_N, FIELD_N, FIELD_M)
;(globalThis as unknown as { __coreIs(c: unknown): void }).__coreIs({ noise: async () => noise })

const adapter = await navigator.gpu.requestAdapter()
if (!adapter) throw new Error('no adapter')
console.log('adapter:', adapter.info.vendor, adapter.info.architecture, adapter.info.device, adapter.info.description, adapter.info.isFallbackAdapter ?? '')
const WANTED = ['float32-filterable', 'float32-blendable', 'rg11b10ufloat-renderable', 'texture-compression-bc', 'depth32float-stencil8', 'indirect-first-instance'], L = adapter.limits
const device = await adapter.requestDevice({ requiredFeatures: WANTED.filter((f) => adapter.features.has(f)) as GPUFeatureName[], requiredLimits: { maxSampledTexturesPerShaderStage: L.maxSampledTexturesPerShaderStage, maxSamplersPerShaderStage: L.maxSamplersPerShaderStage, maxBufferSize: L.maxBufferSize } })
const canvas = { width: W, height: H, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture() { throw new Error('nothing is shown') } }) } as unknown as HTMLCanvasElement
const translator = new Translator(await WebAssembly.instantiate(await module(`${dir}/glsl2wgsl.wasm`), {})), run = translator.run.bind(translator)
// naga writes an array of 24-byte structs into a uniform block with that stride; std140, and our own table of offsets, have 32.
// Chrome takes either, wgpu only the second. Belongs in tools/glsl2wgsl.
const fixed = new Set<string>()
const round = (w: string) => w.replace(/struct (\w+) \{\n(\s*)/g, (all, name: string, gap: string) => { if (!w.includes(`array<${name},`)) return all; fixed.add(name); return `struct ${name} {\n${gap}@align(16) ` })
translator.run = (v, f, points) => { const r = run(v, f, points); return { ...r, vertex: round(r.vertex), fragment: round(r.fragment) } }
const gl = new GpuGL(canvas, device, translator, { antialias: true, alpha: false }, 'native')
gl.blind = true

const renderer = new THREE.WebGLRenderer({ canvas, context: gl as unknown as WebGL2RenderingContext, antialias: true })
renderer.setSize(W, H, false)
Object.assign(sceneSize, { width: W, height: H })
renderer.shadowMap.enabled = true
renderer.toneMapping = THREE.ACESFilmicToneMapping
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, W / H, 1, 60_000), day = new THREE.Vector3(0.5, 0.65, 0.4).normalize()
const sun = new THREE.DirectionalLight(0xfff0dd, 3.2)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
Object.assign(sun.shadow.camera, { left: -500, right: 500, top: 500, bottom: -500, far: 6000 })
scene.add(sun, sun.target, new THREE.HemisphereLight(0xbcd4f0, 0x55603c, 1.1))
const sky = new Sky()
sky.set({ zenith: new THREE.Color(0x2c5aa8), horizon: new THREE.Color(0x9fb6cc), cover: 0, haze: 0.2, sunDir: day, sunColour: new THREE.Color(0.9, 0.85, 0.75), cirrus: 0, clouds: 0 })
scene.add(sky.mesh)
scene.fog = new THREE.FogExp2(0xb9cad9, 0.00006)

// the map's tiles, decoded and meshed by the core, and looked at in its memory
const m = JSON.parse(await Deno.readTextFile(`${web}/manifest.json`)), p = m.layers.pyramid, a = m.frame.anchor, photos: Record<string, { w: number; h: number }> = JSON.parse(await Deno.readTextFile(`${dir}/photos.json`))
const list = (p.list as { z: number; x: number; y: number; dem?: { zmin: number; zscale: number } }[]).filter((e) => e.z === p.zmax && e.dem)
const ground = new THREE.Group()
for (const e of list) {
  const pack = await Deno.readFile(`${web}/${p.dir}/${e.z}/${e.x}_${e.y}.pack`), addr = core.tileOf(core.put(pack), pack.byteLength, { anchor: [a.lon, a.lat, a.h], level: [e.z, e.x, e.y], dem: e.dem!, maxVerts: 14_000 })
  const key = `${e.x}_${e.y}`, size = photos[key], g = new THREE.BufferGeometry()
  let map: THREE.DataTexture | null = null
  if (size) { map = new THREE.DataTexture(await Deno.readFile(`${dir}/photos/${key}.rgba`), size.w, size.h); map.colorSpace = THREE.SRGBColorSpace; map.generateMipmaps = true; map.minFilter = THREE.LinearMipmapLinearFilter; map.magFilter = THREE.LinearFilter; map.anisotropy = 8; map.needsUpdate = true }
  g.userData.at = addr
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, color: map ? 0xffffff : 0x60704a, roughness: 1 }))
  mesh.receiveShadow = true
  ground.add(mesh)
}
// The traffic has to be there before anything is looked at: unshared memory that grows leaves every view of it empty.
const eye = (Deno.args[4] ?? '-1243.6,75,-1016.3,-1197.9,35,-1160.3').split(',').map(Number), floor = core.traffic(await Deno.readTextFile(networkText), 7, 2000), traffic = start(floor)
traffic.step(1 / 30, 900)
let triangles = 0
for (const o of ground.children as THREE.Mesh[]) {
  const t = core.tileAt(o.geometry.userData.at as number).grid
  o.geometry.setAttribute('position', new THREE.BufferAttribute(t.pos as Float32Array, 3)).setAttribute('normal', new THREE.BufferAttribute(t.norm as Float32Array, 3)).setAttribute('uv', new THREE.BufferAttribute(t.uv as Float32Array, 2)).setIndex(new THREE.BufferAttribute(t.idx as Uint32Array, 1))
  triangles += t.idx.length / 3
}
scene.add(ground)
ground.updateMatrixWorld(true)
const ray = new THREE.Raycaster(), high = (x: number, z: number) => { ray.set(new THREE.Vector3(x, 2000, z), new THREE.Vector3(0, -1, 0)); return ray.intersectObject(ground)[0]?.point.y ?? 0 }

// the cars are read through the class a script has
const cars = new THREE.InstancedMesh(new THREE.BoxGeometry(4.6, 1.5, 1.9).translate(0, 0.95, 0), new THREE.MeshPhysicalMaterial({ roughness: 0.4, metalness: 0.3, clearcoat: 1 }), 2000)
let n = 0
const at = new THREE.Matrix4(), turn = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0)
for (const c of traffic) {
  if (c.out || Math.hypot(c.x - eye[0], -c.y - eye[2]) > 1500) continue
  cars.setMatrixAt(n, at.compose(new THREE.Vector3(c.x, high(c.x, -c.y), -c.y), turn.setFromAxisAngle(up, c.yaw), one))
  cars.setColorAt(n++, new THREE.Color().setHSL((c.i * 0.618) % 1, 0.6, 0.45))
}
cars.count = n
cars.castShadow = cars.receiveShadow = true
scene.add(cars)

camera.position.set(eye[0], eye[1], eye[2])
camera.lookAt(eye[3], eye[4], eye[5])
sun.target.position.set(eye[3], eye[4], eye[5])
sun.position.copy(sun.target.position).addScaledVector(day, 3000)
const clouds = new Clouds(scene, camera, sky.u)
clouds.on = Deno.args[6] !== 'off'
clouds.setAir(PRESETS[(Deno.args[5] ?? 'clear') as PresetName])
clouds.setLight({ dir: day, sun: new THREE.Color(1, 0.94, 0.86), sky: new THREE.Color(0.22, 0.3, 0.44), ground: new THREE.Color(0.08, 0.09, 0.07) })
clouds.ground = high(eye[0], eye[2])
for (let i = 0; i < 100 && !clouds.ready; i++) { clouds.tick(i / 30); await new Promise((r) => setTimeout(r, 50)) }

const took: number[] = []
for (let i = 0; i < 12; i++) {
  const t = performance.now()
  clouds.tick(5 + i / 30)
  renderer.render(scene, camera)
  await gl.snapshot()
  took.push(performance.now() - t)
}
took.sort((x, y) => x - y)
const s = renderer.info
console.log(`three r${THREE.REVISION}: ${s.render.calls} draws, ${s.render.triangles} triangles (the ground ${triangles}), ${s.programs?.length} programs, ${n} cars; ${took[6].toFixed(0)} ms a frame (${took[0].toFixed(0)} to ${took[11].toFixed(0)}) with reading it back; clouds ready: ${clouds.ready}`)
console.log('structs given their std140 size:', [...fixed].join(' '))
console.log('errors:', JSON.stringify(gl.errors))
const pic = await gl.snapshot()
await Deno.writeFile(out, new Uint8Array(pic.data.buffer))
