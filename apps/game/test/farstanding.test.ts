// world/farworld.ts `standing`: the world opens when what was asked for stands, not when the clock runs out.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { FarWorld } from '../src/world/farworld'

let sent: { kind: string; id: number }[] = [], far: { onmessage: ((e: { data: unknown }) => void) | null }
beforeEach(() => { sent = []; vi.stubGlobal('Worker', class { onmessage = null; constructor() { far = this as never } postMessage(m: never) { sent.push(m) } }) })
afterEach(() => vi.unstubAllGlobals())

const open = (x: number, y: number) => {
  const w = new FarWorld({ kind: 'start' } as never)
  w.plant({ farMaterial: () => new THREE.MeshBasicMaterial(), mesh: { receiveShadow: false } } as never, 0.5)
  w.setRule({ cellM: 6 } as never, { kinds: [], forced: null } as never, {} as never)
  w.update(new THREE.Vector3(x, 0, -y), { dirX: 0, dirZ: 0, speed: 0, halfDeg: 180, reach: 0 } as never, null)
  return w
}
/** the worker's answers, till it is asked nothing more */
const answer = (not: (m: { id: number }) => boolean = () => false) => { for (let k = 0; k < sent.length; k++) if (sent[k].kind === 'woods' && !not(sent[k])) far.onmessage!({ data: { id: sent[k].id, n: 0, ms: 0 } }) }

it('is done as soon as all that was asked for is here, wherever in a tile one starts', async () => {
  for (const [x, y] of [[0, 0], [-3002.7, 11120.7], [119, 121], [-1, 239]]) {
    sent = []
    const w = open(x, y)
    answer()
    expect(await w.standing(700, 200), `${x}, ${y}`).toBe(true)
  }
})
it('does not call it done while the nearest is missing', async () => {
  const w = open(-3002.7, 11120.7)
  // the tile one stands in, 240 m wide
  answer((m) => { const t = m as unknown as { level: number; x: number; y: number }; return t.level === 0 && t.x === -13 && t.y === 46 })
  expect(await w.standing(700, 80)).toBe(false)
})
