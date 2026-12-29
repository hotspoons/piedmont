// SHADERS MADE BEFORE THEY ARE NEEDED, ONE A FRAME.
//
// A new kind of material costs 15 to 40 ms the first time it is drawn: three writes its text and the text is
// translated for the card. Two of them in one frame are a hitch. So whoever brings a new kind of thing hands it in
// here first, and shows it when the promise is kept.
//
// Until 2026-12-28 this was `renderer.compileAsync` as it comes, which was worse than nothing: a program is made for
// the target that is bound, the world is drawn into the post chain's, and nothing was bound. Each was made twice, the
// second time in the frame it was drawn. The game now says how (`by`), with the chain's target bound.
//
// Nobody has said how (the editor's previews, tests): nothing is made ahead, and nobody waits.
import type { Material, Mesh, Object3D } from 'three'

/** what decides which program a mesh is drawn with, as far as the mesh has a say */
const kindOf = (m: Mesh, mat: Material): string => {
  const q = m as Mesh & { isInstancedMesh?: boolean; instanceColor?: unknown; isSkinnedMesh?: boolean }
  return [mat.uuid, mat.version, q.isInstancedMesh ? 1 : 0, q.instanceColor ? 1 : 0, q.isSkinnedMesh ? 1 : 0, m.receiveShadow ? 1 : 0, ...Object.keys(m.geometry?.attributes ?? {}).sort()].join()
}

/** after the next frame has begun, or a little later where no frame is coming */
const nextFrame = (then: () => void): void => {
  let gone = false
  const go = () => { if (!gone) { gone = true; clearTimeout(t); then() } }
  const t = setTimeout(go, 100)
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go)
}

export class Warmup {
  /** makes the programs of one mesh, its children left out */
  by: ((one: Object3D) => void) | null = null
  private readonly queue: { one: Object3D; done: () => void }[] = []
  private readonly made = new Set<string>()
  private going = false
  private readonly later: (then: () => void) => void
  constructor(later: (then: () => void) => void = nextFrame) { this.later = later }

  /** how many are still to be made */
  get left(): number { return this.queue.length }

  /** everything in here, one kind a frame. `hide`: it is not drawn before it is ready */
  add(root: Object3D, hide = false): Promise<void> {
    if (!this.by) return Promise.resolve()
    const wait: Promise<void>[] = []
    root.traverse((o) => {
      const m = o as Mesh, of = m.material
      if (!of || !(m.isMesh || (o as { isPoints?: boolean }).isPoints || (o as { isLine?: boolean }).isLine || (o as { isSprite?: boolean }).isSprite)) return
      const kind = (Array.isArray(of) ? of : [of]).map((q) => kindOf(m, q)).join('|')
      if (this.made.has(kind)) return
      this.made.add(kind)
      wait.push(new Promise((done) => { this.queue.push({ one: m, done }) }))
    })
    if (!wait.length) return Promise.resolve()
    const was = root.visible
    if (hide) root.visible = false
    if (!this.going) { this.going = true; this.later(this.step) }
    return Promise.all(wait).then(() => { if (hide) root.visible = was })
  }

  private readonly step = (): void => {
    const q = this.queue.shift()
    if (q) {
      // one that cannot be made ahead is made when it is drawn
      try { this.by?.(q.one) } catch { /* the draw says what is wrong with it */ }
      q.done()
    }
    this.going = this.queue.length > 0
    if (this.going) this.later(this.step)
  }
}

/** a mesh by itself, as `renderer.compile` walks it */
export const alone = (o: Object3D): Object3D => ({ traverse: (f: (q: Object3D) => void) => f(o), traverseVisible: () => {} }) as unknown as Object3D

/** the page's one */
export const warmup = new Warmup()
