import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { Warmup, alone } from '../src/gpu/warmup'

const box = new THREE.BoxGeometry()
const setup = () => {
  const frames: (() => void)[] = [], made: string[] = []
  const w = new Warmup((then) => frames.push(then))
  w.by = (o) => { made.push(o.name) }
  const mesh = (name: string, mat: THREE.Material) => Object.assign(new THREE.Mesh(box, mat), { name })
  return { w, frames, made, mesh, frame: () => frames.shift()?.() }
}

describe('shaders made ahead', () => {
  it('makes one kind a frame, and each kind once', async () => {
    const { w, made, mesh, frame, frames } = setup(), a = new THREE.MeshBasicMaterial(), b = new THREE.MeshBasicMaterial(), g = new THREE.Group()
    g.add(mesh('a', a), mesh('a again', a), mesh('b', b), new THREE.InstancedMesh(box, a, 2))
    let done = false
    const p = w.add(g).then(() => { done = true })
    expect(made).toEqual([])
    frame()
    expect(made).toEqual(['a'])
    await Promise.resolve()
    expect(done).toBe(false)
    frame(); frame()
    await p
    // (an instanced one of the same material is another program)
    expect(made).toEqual(['a', 'b', ''])
    expect(frames.length).toBe(0)
    void w.add(g)
    expect(w.left).toBe(0)
  })
  it('hides what waits, and shows it as it was', async () => {
    const { w, mesh, frame } = setup(), m = mesh('m', new THREE.MeshBasicMaterial())
    const p = w.add(m, true)
    expect(m.visible).toBe(false)
    frame()
    await p
    expect(m.visible).toBe(true)
  })
  it('goes on after one that cannot be made, and keeps nobody waiting where nobody says how', async () => {
    const { w, mesh, frame } = setup(), m = mesh('m', new THREE.MeshBasicMaterial())
    w.by = () => { throw new Error('no') }
    const p = w.add(m, true)
    frame()
    await p
    expect(m.visible).toBe(true)
    w.by = null
    await w.add(mesh('n', new THREE.MeshBasicMaterial()))
  })
  it('walks one mesh without its children', () => {
    const { mesh } = setup(), m = mesh('m', new THREE.MeshBasicMaterial()), seen: string[] = []
    m.add(mesh('child', new THREE.MeshBasicMaterial()))
    alone(m).traverse((o) => seen.push(o.name))
    expect(seen).toEqual(['m'])
  })
})
