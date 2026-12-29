// plants.html: one plant, or the whole catalogue, under a plain sun. Development only.
//
//   window.pv.show('white-oak', 'open')   window.pv.lineup('open')   window.pv.season('autumn')
//   window.pv.eye(x, y, z, tx, ty, tz)    window.pv.sun(azimuthDeg, elevationDeg)
//   window.pv.sheet('white-oak')          the leaf sheet itself, flat
import * as THREE from 'three'
import type { Season } from '../visuals/season'
import { BY_ID, forestForm, SPECIES, type Habit, type Species } from './catalog'
import { leafSheet } from './leafatlas'
import { lodUniforms, pixelScale } from './lodmath'
import { rampFor, writeRow } from './palette'
import { plantMaterials, plantUniforms } from './plantmaterial'
import { growPlant } from './treegen'

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
document.body.appendChild(renderer.domElement)
const scene = new THREE.Scene()
scene.background = new THREE.Color(0x9fbad6)
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 2000)
const hemi = new THREE.HemisphereLight(0xc4d8f0, 0x5d5338, 1.5)
const sun = new THREE.DirectionalLight(0xfff0d8, 3.6)
sun.castShadow = true
sun.shadow.mapSize.set(4096, 4096)
sun.shadow.bias = -0.0006
sun.shadow.normalBias = 0.05
scene.add(hemi, sun, sun.target)
const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: 0x5b5a35 }))
ground.rotation.x = -Math.PI / 2
ground.receiveShadow = true
scene.add(ground)
const stage = new THREE.Group()
scene.add(stage)

let season: Season = 'summer'
let sunAz = 140, sunEl = 42
const target = new THREE.Vector3(0, 8, 0)
const built = new Map<string, { group: THREE.Group; s: Species; row: number; stats: Record<string, number> }>()

function build(id: string, habit: Habit) {
  const key = `${id}|${habit}`
  const had = built.get(key)
  if (had) return had
  const s = BY_ID.get(id)!
  const row = built.size
  const t0 = performance.now()
  const sheet = leafSheet(s.twig, 1024, row + 1)
  const t1 = performance.now()
  const f = habit === 'forest' && !s.noForest ? forestForm(s.form) : s.form
  const plant = growPlant(f, s.twig.card, 7 + row, 1, sheet.cover)
  const t2 = performance.now()
  const m = plantMaterials(sheet, s.bark, row, plant.height)
  m.own.uMelt.value = 1 // no card here to hand over to
  const t3 = performance.now()
  writeRow(row, s.colours, rampFor(s.colours, season, s.evergreen))
  const group = new THREE.Group()
  const im = (g: THREE.BufferGeometry, mat: THREE.Material, d: THREE.Material) => {
    const x = new THREE.InstancedMesh(g, mat, 1)
    x.setMatrixAt(0, new THREE.Matrix4())
    x.castShadow = x.receiveShadow = true
    x.customDepthMaterial = d
    x.frustumCulled = false
    group.add(x)
  }
  im(plant.wood, m.wood, m.woodDepth)
  im(plant.leaves, m.leaf, m.leafDepth)
  const out = { group, s, row, stats: { cover: sheet.cover, height: plant.height, radius: plant.radius, cards: plant.cards, woodTris: plant.woodPrefix[0] / 3, sheetMs: t1 - t0, growMs: t2 - t1, barkMs: t3 - t2 } }
  built.set(key, out)
  return out
}

function placeSun() {
  const a = (sunAz * Math.PI) / 180, e = (sunEl * Math.PI) / 180
  sun.target.position.copy(target).setY(0)
  sun.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(120).add(sun.target.position)
  const r = 45, c = sun.shadow.camera
  c.left = c.bottom = -r; c.right = c.top = r; c.near = 10; c.far = 260
  c.updateProjectionMatrix()
}

const pv = {
  THREE, renderer, scene, camera, uniforms: plantUniforms, list: () => SPECIES.map((s) => s.id),
  show(id: string, habit: Habit = 'open') {
    stage.clear()
    const b = build(id, habit)
    b.group.position.set(0, 0, 0)
    stage.add(b.group)
    return b.stats
  },
  lineup(habit: Habit = 'open', ids = SPECIES.map((s) => s.id), gap = 15, across = 6) {
    stage.clear()
    return ids.map((id, i) => {
      const b = build(id, habit)
      b.group.position.set((i % across) * gap - ((across - 1) * gap) / 2, 0, -Math.floor(i / across) * gap * 1.6)
      stage.add(b.group)
      return [id, Object.values(b.stats).map((v) => Math.round(v * 10) / 10)]
    })
  },
  season(s: Season) { season = s; for (const b of built.values()) writeRow(b.row, b.s.colours, rampFor(b.s.colours, s, b.s.evergreen)) },
  eye(x: number, y: number, z: number, tx: number, ty: number, tz: number) { camera.position.set(x, y, z); target.set(tx, ty, tz) },
  sun(az: number, el: number) { sunAz = az; sunEl = el },
  sheet(id: string) {
    const s = leafSheet(BY_ID.get(id)!.twig, 1024, 1)
    stage.clear()
    for (const [i, map] of [s.map, s.aux].entries()) {
      const q = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ map, alphaTest: i ? 0 : 0.5, side: THREE.DoubleSide }))
      q.position.set(i * 4.2 - 2.1, 4, 0)
      stage.add(q)
    }
    pv.eye(0, 4, 9, 0, 4, 0)
  },
}
;(window as unknown as { pv: typeof pv }).pv = pv

renderer.setAnimationLoop((t) => {
  const w = innerWidth, h = innerHeight
  if (renderer.domElement.width !== w || renderer.domElement.height !== h) { renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix() }
  camera.lookAt(target)
  placeSun()
  plantUniforms.uPlantTime.value = t / 1000
  lodUniforms.uLodEye.value = camera.position
  lodUniforms.uLodPx.value = pixelScale(h, camera.fov)
  renderer.render(scene, camera)
})
pv.show('white-oak')
pv.eye(0, 5, 32, 0, 11, 0)
