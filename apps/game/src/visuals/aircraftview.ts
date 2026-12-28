// Every aircraft there is, on one sheet: aircraft.html?view=side|front|three&kinds=a320,b738&night=1&gear=0&cols=6
// For looking at their proportions beside a photograph. All to one scale with &scale=1, else each fills its place.
import * as THREE from 'three'
import { KINDS } from '../flights/kinds'
import { liveryOf } from '../flights/livery'
import { craftGeometry } from './flights'
import { flightMaterials, flightUniforms } from './flightshaders'
import { setSceneLight } from './scenelight'

const q = new URLSearchParams(location.search), view = q.get('view') ?? 'three', want = q.get('kinds')?.split(','), list = want ? KINDS.filter((k) => want.includes(k.id)) : KINDS
const down = q.get('gear') !== '0' ? 1 : 0, night = Number(q.get('night') ?? 0), cols = Number(q.get('cols') ?? 7), W = innerWidth, H = innerHeight, rows = Math.ceil(list.length / cols)
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setSize(W, H); renderer.autoClear = false
document.body.append(renderer.domElement)
const scene = new THREE.Scene()
scene.fog = new THREE.FogExp2(0xbfd2ea, 1e-9)
setSceneLight({ sunDir: new THREE.Vector3(0.35, 0.8, 0.6).normalize(), sun: new THREE.Color(1, 0.96, 0.88).multiplyScalar(0.75 * (1 - night)), sky: new THREE.Color(0.3, 0.36, 0.46).multiplyScalar(1 - 0.95 * night), side: new THREE.Color(0.25, 0.28, 0.32).multiplyScalar(1 - 0.95 * night), ground: new THREE.Color(0.16, 0.15, 0.13).multiplyScalar(1 - 0.95 * night) })
flightUniforms.uNight.value = night
const mat = flightMaterials().craft, camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000), biggest = Math.max(...list.map((k) => Math.max(k.length, k.span)))
renderer.setClearColor(night ? 0x0a0d14 : 0x9fb4c6); renderer.clear()
const LINES = ['SWA', 'DAL', 'UAL', 'BAW', 'JBU', 'FDX', 'AFR', 'EZY']
list.forEach((k, i) => {
  const { geo, nose } = craftGeometry(k, 1), l = liveryOf({ id: String(i), airline: k.sort === 'airliner' || k.sort === 'regional' ? LINES[i % LINES.length] : '', military: k.sort === 'military', kind: k })
  const set = (n: string, ...v: number[]) => { const a = geo.getAttribute(n); v.forEach((x, j) => a.setComponent(0, j, x)) }, rgb = (h: string) => new THREE.Color(h).toArray()
  set('iAt', 0, 0, 0, 1); set('iNose', 1, 0, 0); set('iBack', 0, 1, 0); set('iState', down, down, 0.4, 0); set('iBody', ...rgb(l.body)); set('iTail', ...rgb(l.tail)); set('iEngine', ...rgb(l.engine))
  geo.instanceCount = 1
  const m = new THREE.Mesh(geo, mat), cw = W / cols, ch = H / rows, x = (i % cols) * cw, y = H - (Math.floor(i / cols) + 1) * ch
  m.frustumCulled = false; scene.add(m)
  const mid = new THREE.Vector3(nose - k.length / 2, k.height * 0.45, 0), size = q.get('scale') ? biggest : Math.max(k.length, view === 'side' ? k.length : k.span, k.rotor?.d ?? 0), half = (size / 2) * (view === 'three' ? 0.98 : 1.06)
  camera.left = -half; camera.right = half; camera.top = (half * ch) / cw; camera.bottom = -camera.top; camera.updateProjectionMatrix()
  const from = view === 'side' ? [0, 0, 1] : view === 'front' ? [1, 0, 0] : view === 'top' ? [0, 1, 0.001] : [0.75, 0.42, 0.85]
  camera.position.copy(mid).add(new THREE.Vector3(...from).normalize().multiplyScalar(300)); camera.lookAt(mid)
  renderer.setViewport(x, y, cw, ch); renderer.setScissor(x, y, cw, ch); renderer.setScissorTest(true)
  renderer.render(scene, camera)
  scene.remove(m)
  const t = document.createElement('div')
  t.textContent = `${k.name}  ${(geo.index!.count / 3) | 0}`
  t.style.cssText = `position:fixed;left:${x + 6}px;top:${H - y - ch + 4}px;font:11px sans-serif;color:${night ? '#ccd' : '#123'}`
  document.body.append(t)
})
document.title = 'ready'
