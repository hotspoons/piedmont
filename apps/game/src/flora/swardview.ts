// sward.html: the grass and the fallen leaves on a made-up lawn, verge and wood. Development only: it
// draws in seconds where a world takes a minute, and a shader that does not compile shows up here.
//
//   window.sv.eye(x, y, z, tx, ty, tz)   window.sv.sun(azimuthDeg, elevationDeg)   window.sv.season('autumn')
//   x < 0: rough grass   x 0…2: a paved walk   x > 2: a lawn   z < -14: a wood
import * as THREE from 'three'
import { LOOK, type Season } from '../visuals/season'
import { sceneLightUniforms, setSceneLight } from '../visuals/scenelight'
import { Grass } from '../world/grass'
import { setLodView } from './lodmath'
import { SMALL } from './understorey'
import { writeRow } from './palette'
import { FLOOR_PARS, FloorMap, floorUniforms, GROUND_PASS, LITTER_ROW } from './undergrowth'
import { floorTexture } from '../world/groundcover'

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.appendChild(renderer.domElement)
const scene = new THREE.Scene()
scene.background = new THREE.Color(0xa9c2da)
scene.fog = new THREE.FogExp2(0xa9c2da, 0.002)
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 2000), target = new THREE.Vector3(3, 0, -8)
const height = (x: number, y: number) => 0.5 * Math.sin(x * 0.12) + 0.4 * Math.cos(y * 0.1)
const wood = (_x: number, y: number) => (y > 14 ? 15 : 0)
let season: Season = 'summer'
const grass = new Grass((x, z) => height(x, -z), LOOK[season], false, scene.fog as THREE.FogExp2)
const floor = new FloorMap(floorTexture())
scene.add(grass.mesh)
writeRow(LITTER_ROW, SMALL.find((s) => s.id === 'fallen-leaves')!.colours, SMALL.find((s) => s.id === 'fallen-leaves')!.colours.leaf)
const g = new THREE.PlaneGeometry(160, 160, 160, 160).rotateX(-Math.PI / 2), p = g.attributes.position
for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i), -p.getZ(i)) - 0.01)
g.computeVertexNormals()
// the ground as the worlds paint it, without a photo under it
const earth = new THREE.MeshStandardMaterial({ color: 0x5b5a48, roughness: 1 })
earth.userData.sward = true
earth.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, floorUniforms)
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.0)).xyz; vWN = normal;')
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vWN;\n${FLOOR_PARS}`)
    .replace('#include <map_fragment>', `vec4 spot = swardSpot(vW, normalize(vWN), 1e3, 0.0);\n${GROUND_PASS('vW')}diffuseColor.rgb = groundCover(diffuseColor.rgb, vW, spot);`)
}
const ground = new THREE.Mesh(g, earth), walk = new THREE.Mesh(new THREE.PlaneGeometry(2, 160, 1, 160).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9a958c }))
const wp = walk.geometry.attributes.position
for (let i = 0; i < wp.count; i++) wp.setXYZ(i, wp.getX(i) + 1, height(wp.getX(i) + 1, -wp.getZ(i)) + 0.02, wp.getZ(i))
scene.add(ground, walk)
grass.roots = { ground: [ground], hard: [walk] }
const hemi = new THREE.HemisphereLight(0xc4d8f0, 0x5d5338, 1.3), sun = new THREE.DirectionalLight(0xfff0d8, 4)
scene.add(hemi, sun)
// nothing casts here, but the sampler wants a depth texture to be bound to
renderer.shadowMap.enabled = sun.castShadow = true
sun.shadow.mapSize.set(8, 8)
let az = 140, el = 38, seen = 0
const sward = () => floorUniforms.uSward.value.copy(LOOK[season].grass.base).lerp(LOOK[season].grass.tip, 0.3 * LOOK[season].grass.dry).multiplyScalar(0.72)
sward()
const sv = {
  floorUniforms, THREE, ground,
  grass, camera, renderer,
  eye(x: number, y: number, z: number, tx: number, ty: number, tz: number) { camera.position.set(x, y + height(x, -z), z); target.set(tx, ty + height(tx, -tz), tz) },
  sun(a: number, e: number) { az = a; el = e },
  season(s: Season) { season = s; grass.setLook(LOOK[s]); sward() },
}
;(window as unknown as { sv: typeof sv }).sv = sv
sv.eye(3, 1.6, 6, 2, 0, -8)
renderer.setAnimationLoop((t) => {
  const w = innerWidth, h = innerHeight
  if (renderer.domElement.width !== w || renderer.domElement.height !== h) { renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix() }
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180, dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
  sun.position.copy(dir).multiplyScalar(100)
  const k = (c: THREE.Color, m: number) => c.clone().multiplyScalar(m / Math.PI)
  setSceneLight({ sunDir: dir, sun: k(sun.color, sun.intensity), sky: k(hemi.color, hemi.intensity), side: k(hemi.color.clone().lerp(hemi.groundColor, 0.5), hemi.intensity), ground: k(hemi.groundColor, hemi.intensity) })
  grass.setSun(dir)
  setLodView(camera.position, new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements, h, camera.fov)
  floor.update(camera.position, wood, (x) => [1, x > 1 ? 0 : 1])
  if (floor.version !== seen) { seen = floor.version; grass.maps.invalidate() }
  grass.update(camera.position, renderer)
  grass.tick(t / 1000)
  sceneLightUniforms.uSlShadowMap.value = sun.shadow.map?.depthTexture ?? null
  grass.mesh.visible = !!sun.shadow.map
  renderer.render(scene, camera)
})
