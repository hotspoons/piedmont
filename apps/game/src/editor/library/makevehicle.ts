// Make it a vehicle: a model goes in, its wheels are found and shown on it with how sure that is, a person puts right
// what is wrong, and a vehicle type comes out, to try and to save like any other.
//
// Finding and rigging are game/vehicles/rig/, which knows nothing of this page. Here are the picture and the list.
import * as THREE from 'three'
import { MESH_FILE, assetsvc, type AssetItem } from '../../assets/assetsvc'
import type { VehicleDef } from '../../game/vehicles/def'
import { fitRigged, hideNode, parseGlb, type Drawn } from '../../game/vehicles/figure'
import { GLB_LIMITS, lookAtGlb } from '../../game/vehicles/glb'
import { VEHICLES } from '../../game/vehicles/library'
import { resolveVehicle } from '../../game/vehicles/check.mjs'
import type { WholeVehicle } from '../../game/vehicles/types'
import { arranged, opposite, resized, turned, wheelAt, withWheels } from '../../game/vehicles/rig/change'
import { type Found, type FoundWheel, type Layout, findWheels } from '../../game/vehicles/rig/findwheels'
import { readGlb } from '../../game/vehicles/rig/glbtree'
import { type RigModel, type Up, type V3, fitMatrix } from '../../game/vehicles/rig/model'
import { rigFrom } from '../../game/vehicles/rig/rigfrom'
import { type FromFile, treeOf } from '../../game/vehicles/rigdraw'
import { meshVariantOf } from '../../game/vehicle/carmodel'
import { bodyOf, callout, empty, group, keepScroll, select, slider, textField } from '../../ui/controls'
import { Dialog, button, el, toast } from '../../ui/shell'
import { slugify } from './buildscreen'
import { MeshView } from './meshview'
import './makevehicle.css'

export interface Source { name: string; /** what the vehicle file calls it: `asset:<id>`, or the file as a data: address */ gltf: string; bytes: Uint8Array }

const LAYOUTS: { value: Layout; label: string }[] = [
  { value: 'car', label: 'Car: springs and arms at every wheel' }, { value: 'truck', label: 'Truck or bus: stiff axles, two or more' }, { value: 'atv', label: 'ATV: long springs, driven sitting on it' },
  { value: 'trike', label: 'Three-wheeler' }, { value: 'motorcycle', label: 'Motorcycle: fork and swinging arm' }, { value: 'bicycle', label: 'Bicycle' },
]
const rowOf = (...b: HTMLElement[]) => { const r = el('div', 'mv-row'); r.append(...b); return r }
const m2 = (n: number) => String(Math.round(n * 1000) / 1000)
const nameOf = (w: FoundWheel, all: FoundWheel[]) => {
  const axles = Math.max(...all.map((x) => x.axle)), at = w.axle === 0 ? 'Front' : w.axle === axles ? 'Rear' : axles === 2 ? 'Middle' : `Axle ${w.axle + 1}`
  return w.side === 'middle' ? at : `${at} ${w.side}`
}
const sureness = (n: number) => `${n >= 0.8 ? 'sure' : n >= 0.55 ? 'fairly sure' : 'not sure'}, ${Math.round(n * 100)} %`
const colour = (n: number) => (n >= 0.8 ? 0x35d07f : n >= 0.55 ? 0xf0b429 : 0xf0604d)

/** a library item's id as words */
export const itemName = (item: AssetItem) => { const s = item.id.replace(/[_-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1) }

/** the file of a library item, the one the game draws */
export async function sourceOf(item: AssetItem): Promise<Source> {
  const kind = meshVariantOf(item)
  if (!kind) throw new Error(`${item.id} has no model yet.`)
  const r = await fetch(assetsvc.fileUrl(item.id, MESH_FILE[kind]))
  if (!r.ok) throw new Error(`The model could not be fetched (${r.status}).`)
  return { name: itemName(item), gltf: `asset:${item.id}`, bytes: new Uint8Array(await r.arrayBuffer()) }
}
/** a file from the person's own machine. What is no .glb and can be read here is written as one */
export async function sourceFrom(file: File): Promise<Source> {
  let bytes = new Uint8Array(await file.arrayBuffer())
  const kind = /\.([a-z]+)$/i.exec(file.name)?.[1].toLowerCase() ?? ''
  if (kind !== 'glb') {
    const text = () => new TextDecoder().decode(bytes), grey = new THREE.MeshStandardMaterial({ color: 0x9aa4b2, roughness: 0.65 }), one = (g: THREE.BufferGeometry) => { if (!g.getAttribute('normal')) g.computeVertexNormals(); return new THREE.Mesh(g, grey) }
    let root: THREE.Object3D
    if (kind === 'obj') { root = new (await import('three/addons/loaders/OBJLoader.js')).OBJLoader().parse(text()); root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = grey }) }
    else if (kind === 'stl') root = one(new (await import('three/addons/loaders/STLLoader.js')).STLLoader().parse(bytes.buffer))
    else if (kind === 'ply') root = one(new (await import('three/addons/loaders/PLYLoader.js')).PLYLoader().parse(bytes.buffer))
    else throw new Error(`A .${kind} file cannot be read here. Export it as .glb: in Blender, File, Export, glTF 2.0.`)
    bytes = new Uint8Array(await new (await import('three/addons/exporters/GLTFExporter.js')).GLTFExporter().parseAsync(root, { binary: true }) as ArrayBuffer)
  }
  if (bytes.length > GLB_LIMITS.inside) throw new Error(`${file.name} is ${(bytes.length / 1048576).toFixed(1)} MB; up to ${GLB_LIMITS.inside / 1048576} MB travels inside a vehicle. Import it into the asset library, and make it a vehicle there.`)
  let s = ''
  for (let k = 0; k < bytes.length; k += 32768) s += String.fromCharCode(...bytes.subarray(k, k + 32768))
  return { name: file.name.replace(/\.[a-z]+$/i, '').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), gltf: `data:model/gltf-binary;base64,${btoa(s)}`, bytes }
}

/** what the page knows of a file: its scene, and the plain tree the finder reads */
async function open(bytes: Uint8Array): Promise<{ file: Awaited<ReturnType<typeof parseGlb>>; model: RigModel }> {
  const look = lookAtGlb(bytes)
  if (!look.ok) throw new Error(look.errors[0])
  const file = await parseGlb(bytes), tree = readGlb(bytes)
  // packed triangles are unpacked by the loader already
  return { file, model: tree.packed || tree.error ? treeOf(file.scene, file.parser as unknown as FromFile).model : tree.model }
}
/** has it wheels? Quietly, to offer it after an import */
export async function looksLikeVehicle(bytes: Uint8Array): Promise<Found | null> {
  try { const f = findWheels((await open(bytes)).model); return f.layout && f.sure >= 0.45 ? f : null } catch { return null }
}

/** the window. `done` gets the vehicle, to go on with it in its form */
export async function makeVehicle(src: Source, done: (def: VehicleDef) => void): Promise<void> {
  const { file, model } = await open(src.bytes)
  let found = findWheels(model), layout: Layout = found.layout ?? 'car', firm = 0.5, name = src.name, chosen = -1, adding = false, moving = false, frame = 0
  const dialog = new Dialog({ title: 'Make it a vehicle', icon: 'cube', size: 'xl', onClose: () => { cancelAnimationFrame(frame); view.dispose() }, onEscape: () => { if (!adding) return false; adding = false; draw(); return true } })
  const view = new MeshView({ remember: 'make-vehicle', spin: false }), left = el('div', 'vt-view'), right = el('div', 'mv-form'), split = el('div', 'vt-split'), hint = el('div', 'vt-facts'), go = el('div', 'mv-row')
  left.append(view.root, hint, go)
  split.append(left, right)
  dialog.body.append(split)

  /* ---- the picture: the model in the vehicle's space, a ring for every wheel, the arms ---- */
  const root = new THREE.Group(), still = new THREE.Group(), marks = new THREE.Group()
  still.matrixAutoUpdate = false
  still.add(file.scene)
  for (const ref of found.leave) hideNode(file.scene, file.parser as unknown as FromFile, ref)
  root.add(still, marks)
  let drawn: Drawn | null = null
  const def = () => {
    let id = slugify(name).replace(/^[^a-z]+/, '').slice(0, 40) || 'vehicle'
    for (let n = 2, base = id; VEHICLES.has(id); n++) id = `${base}-${n}`
    return rigFrom(found, { id, name: name.trim() || 'My vehicle', gltf: src.gltf, layout, firm })
  }
  /** can it be made as it stands? */
  const able = () => new Set(found.wheels.map((w) => w.axle)).size > 1
  function place(): void {
    still.matrix.fromArray(fitMatrix(found.fit))
    still.matrixWorldNeedsUpdate = true
    marks.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
    marks.clear()
    const seen = (c: number, o = 0.95) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: o, toneMapped: false })
    for (const [i, w] of found.wheels.entries()) for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(w.radius, w.radius * (i === chosen ? 0.05 : 0.025), 8, 48), seen(i === chosen ? 0xffffff : colour(w.sure), s * (w.at[2] || 1) > 0 ? 0.95 : 0.35))
      ring.position.set(w.at[0], w.at[1], w.at[2] + (s * w.width) / 2)
      if (w.axis) ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...w.axis))
      ring.renderOrder = 20
      marks.add(ring)
    }
    if (able()) for (const a of def().def.rig!.axles) for (const w of a.wheels) for (const [arm, c] of [[a.upper, 0x4aa8ff], [a.lower, 0x4aa8ff]] as const) if (arm) {
      const s = Math.sign(w.at[2]), g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(w.at[0], arm.in[1], s * arm.in[0]), new THREE.Vector3(w.at[0], arm.out[1], s * arm.out[0])]), l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: c, depthTest: false, transparent: true }))
      l.renderOrder = 21
      marks.add(l)
    }
    // the way it goes
    const nose = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(found.size.length / 2 || 1, 0.03, 0), (found.size.length || 2) * 0.25, 0xffffff, (found.size.length || 2) * 0.07, (found.size.length || 2) * 0.05)
    marks.add(nose)
  }

  /** the vehicle itself, springs and steering going to and fro, from a second reading of the file */
  async function show(on: boolean): Promise<void> {
    moving = on
    cancelAnimationFrame(frame)
    if (drawn) { drawn.root.removeFromParent(); drawn = null }
    still.visible = marks.visible = true
    if (on && able()) {
      const made = resolveVehicle(def().def, { get: (id: string) => VEHICLES.get(id)?.raw ?? null })
      if ('error' in made && made.error) { toast(made.error, 'danger', 6000); moving = false; draw(); return }
      const whole = (made as { def: WholeVehicle }).def, again = await parseGlb(src.bytes)
      if (!moving) return
      drawn = fitRigged('make-vehicle', again.scene, whole, lookAtGlb(src.bytes), again.parser as unknown as FromFile)
      root.add(drawn.root)
      still.visible = marks.visible = false
      const rig = whole.rig!, wheels = rig.axles.flatMap((a, i) => a.wheels.map((w) => ({ bump: a.bump ?? 0.08, w, i }))), from = performance.now()
      let was = from
      const step = (now: number) => {
        const t = (now - from) / 1000
        drawn?.move({ phase: t * 1.2, steer: Math.sin(t * 0.9) * 0.55, effort: 0.5, rider: false, wheels: { ask: Math.sin(t * 0.9) * 0.55, travel: wheels.map(({ bump, w, i }) => bump * (0.25 + 0.75 * Math.sin(t * 2.2 + i * 1.3 + (w.at[2] > 0 ? 1.6 : 0)))) } }, (now - was) / 1000)
        was = now
        frame = requestAnimationFrame(step)
      }
      frame = requestAnimationFrame(step)
    }
    draw()
  }

  /* ---- the list ---- */
  function wheelsAre(list: (Pick<FoundWheel, 'at' | 'radius' | 'width' | 'axis'> & { sure?: number; why?: string })[]): void {
    found = withWheels(model, found, list)
    if (found.layout) layout = found.layout
    chosen = Math.min(chosen, found.wheels.length - 1)
    draw()
  }
  const draw = (): void => keepScroll(right, fill)
  function fill(): void {
    place()
    right.replaceChildren()
    hint.textContent = adding ? 'Click a wheel on the model.' : `${m2(found.size.length)} × ${m2(found.size.width)} × ${m2(found.size.height)} m. The white arrow points the way it drives.`
    if (found.doubts.length) right.append(callout(found.doubts.join('\n'), 'warn'))
    const list = group(`Wheels (${found.wheels.length})`, { note: 'green rings are sure, yellow and red ones want a look' }), b = bodyOf(list)
    if (!found.wheels.length) b.append(empty('None yet.'))
    for (const [i, w] of found.wheels.entries()) {
      const row = el('button', `mv-wheel${i === chosen ? ' on' : ''}`), dot = el('span', 'mv-dot')
      row.type = 'button'
      row.setAttribute('aria-expanded', String(i === chosen))
      dot.style.background = `#${colour(w.sure).toString(16).padStart(6, '0')}`
      row.append(dot, el('strong', '', nameOf(w, found.wheels)), el('span', 'dim', sureness(w.sure)), el('span', 'mv-why', w.why))
      row.onclick = () => { chosen = chosen === i ? -1 : i; draw() }
      b.append(row)
      if (i !== chosen) continue
      const box = el('div', 'vt-sub'), num = (label: string, v: number, set: (n: number) => Partial<FoundWheel>) => textField({ label, value: m2(v), onChange: (s) => { const n = Number(s); if (Number.isFinite(n)) wheelsAre(found.wheels.map((x, k) => (k === i ? { ...x, ...set(n), sure: 1, why: 'you put it there' } : x))) } })
      box.append(
        num('Forward of the middle (m)', w.at[0], (n) => ({ at: [n, w.at[1], w.at[2]] as V3 })), num('Height of its middle (m)', w.at[1], (n) => ({ at: [w.at[0], n, w.at[2]] as V3 })), num('To the right (m)', w.at[2], (n) => ({ at: [w.at[0], w.at[1], n] as V3 })),
        num('Radius (m)', w.radius, (n) => ({ radius: Math.max(0.02, n) })), num('Width (m)', w.width, (n) => ({ width: Math.max(0.005, n) })),
        rowOf(
          button({ label: 'Not a wheel', icon: 'trash', small: true, onClick: () => { chosen = -1; wheelsAre(found.wheels.filter((_, k) => k !== i)) } }),
          ...(w.side !== 'middle' ? [button({ label: 'The same on the other side', small: true, onClick: () => { const o = opposite(w), rest = found.wheels.filter((x) => Math.hypot(x.at[0] - o.at[0], x.at[2] - o.at[2]) > o.radius * 0.6); wheelsAre([...rest, { ...o, sure: 1, why: 'you put it there' }]) } })] : []),
        ),
      )
      b.append(box)
    }
    b.append(rowOf(button({ label: adding ? 'Click a wheel on the model' : 'Add a wheel', icon: 'plus', small: true, onClick: () => { adding = !adding; if (moving) void show(false); else draw() } })))
    right.append(list)

    const kind = group('What it is'), k = bodyOf(kind)
    k.append(
      textField({ label: 'Name', value: name, onChange: (v) => { name = v; draw() } }),
      select<Layout>({ label: 'Kind', value: layout, stack: true, options: LAYOUTS, onChange: (v) => { layout = v; refresh() } }),
      textField({ label: 'Length (m)', value: m2(found.size.length), note: 'Everything else follows it.', onChange: (v) => { const n = Number(v); if (n > 0) { found = resized(found, n); refresh() } } }),
      slider({ label: 'Springs', value: firm, min: 0, max: 1, step: 0.05, note: '0 is soft with a long way to go, 1 is stiff', onInput: (v) => { firm = v; place() } }),
      select<Up | ''>({ label: 'Which way is up in the file', value: found.fit.up, options: [['y', 'Y, as glTF has it'], ['z', 'Z, as Blender has it'], ['-z', 'Minus Z'], ['x', 'X'], ['-x', 'Minus X'], ['-y', 'Upside down']].map(([value, label]) => ({ value: value as Up, label })), onChange: (v) => { found = findWheels(model, { up: v as Up }); layout = found.layout ?? layout; chosen = -1; refresh() } }),
      rowOf(button({ label: 'The other end is the front', icon: 'arrow-path', small: true, onClick: () => { found = turned(found); refresh() } })),
    )
    right.append(kind)
    const why = [...found.notes, ...(able() ? def().why : []), ...found.passed.map((p) => `Not taken for a wheel: ${p.name}, because ${p.why}.`)]
    if (why.length) { const g = group('How this was worked out', { collapsed: true }), ul = el('ul', 'mv-notes'); for (const w of why) ul.append(el('li', '', w)); bodyOf(g).append(ul); right.append(g) }

    const make = button({ label: 'Make it', icon: 'check', variant: 'primary', title: 'Goes on in its form, where everything can be changed, tried and saved', onClick: () => { const r = def(); dialog.close(); done(r.def) } }), see = button({ label: moving ? 'Stop' : 'See it move', icon: moving ? 'x-mark' : 'play', title: 'Springs and steering, here in the picture', onClick: () => void show(!moving) })
    make.disabled = see.disabled = !able()
    go.replaceChildren(make, see)
  }
  function refresh(): void { if (moving) void show(true); else draw() }

  view.onPick((p) => {
    if (moving) return
    // from the place on the shown model to the vehicle's own space
    const at = root.worldToLocal(p.clone()), v: V3 = [at.x, at.y, at.z]
    if (adding) { adding = false; const c = wheelAt(model, found, v), rest = found.wheels.filter((x) => Math.hypot(x.at[0] - c.at[0], x.at[1] - c.at[1], x.at[2] - c.at[2]) > c.radius * 0.5), list = arranged([...rest, { ...c, sure: 1, why: 'you put it there' }]); chosen = list.findIndex((w) => w.at === c.at); wheelsAre(list); return }
    const i = found.wheels.findIndex((w) => Math.hypot(v[0] - w.at[0], v[1] - w.at[1]) < w.radius * 1.05 && Math.abs(v[2] - w.at[2]) < w.width * 0.8 + w.radius * 0.1)
    if (i >= 0) { chosen = i; draw() }
  })
  place()
  dialog.open()
  view.show(root)
  draw()
}
