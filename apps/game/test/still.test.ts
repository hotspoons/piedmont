import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { still } from '../src/visuals/still'

describe('a group that stands still', () => {
  const setUp = () => { const s = new THREE.Scene(), g = still(new THREE.Group()), m = new THREE.Object3D(); s.add(g); g.add(m); s.updateMatrixWorld(); return { s, g, m } }
  it('is placed when something is put into it, however deep', () => {
    const { s, g, m } = setUp(), late = new THREE.Object3D()
    s.updateMatrixWorld()
    late.position.x = 7
    m.add(late)
    s.updateMatrixWorld()
    expect(late.matrixWorld.elements[12]).toBe(7)
    expect(g.children.length).toBe(1)
  })
  it('sees a small change within sixteen frames, and is left alone between', () => {
    const { s, m } = setUp()
    s.updateMatrixWorld()
    let walks = 0
    const own = m.updateMatrix
    m.updateMatrix = function () { walks++; own.call(this) }
    m.position.y = 3
    for (let i = 0; i < 16; i++) s.updateMatrixWorld()
    expect(m.matrixWorld.elements[13]).toBe(3)
    expect(walks).toBe(1)
  })
  it('follows when what holds it is moved', () => {
    const s = new THREE.Scene(), hold = new THREE.Group(), g = still(new THREE.Group())
    s.add(hold); hold.add(g)
    hold.matrixAutoUpdate = false
    s.updateMatrixWorld(); s.updateMatrixWorld()
    hold.position.x = 5; hold.updateMatrix(); hold.matrixWorldNeedsUpdate = true
    s.updateMatrixWorld()
    expect(g.matrixWorld.elements[12]).toBe(5)
  })
})
