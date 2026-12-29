// Which of the two draws: WebGL, or WebGPU underneath the same renderer (gl.ts).
//
// The player says so in Display (`settings.renderer`); `#world?gpu` and `?gpu=off` say so for one page.
// WebGPU must never be a way to be locked out of the game, so a start that did not reach its first frame,
// and a device lost while playing, both put the next page of this tab back on WebGL.
export type Drawer = 'webgl' | 'webgpu'
type Shelf = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const TRYING = 'piedmont.gpu.trying', FAILED = 'piedmont.gpu.failed'

export class GpuChoice {
  private readonly shelf: Shelf | null
  constructor(shelf: Shelf | null) { this.shelf = shelf }

  /** `asked`: the address's word (null when it has none), which is obeyed whatever happened before */
  wants(setting: Drawer | undefined, asked: string | null): boolean {
    if (asked !== null) return asked !== 'off'
    if (setting !== 'webgpu') return false
    if (this.read(TRYING)) { this.clear(TRYING); this.failed('it did not reach its first frame') }
    return this.read(FAILED) === null
  }
  /** why this tab is on WebGL though the player asked for the other */
  get why(): string | null { return this.read(FAILED) }
  starting(): void { this.write(TRYING, '1') }
  /** the first frame is on the screen, or the player left before it was */
  started(): void { this.clear(TRYING) }
  failed(why: string): void { this.write(FAILED, why) }
  /** the player chose again */
  forget(): void { this.clear(TRYING); this.clear(FAILED) }

  // a private window may refuse the shelf: then nothing is remembered, and nothing breaks
  private read(k: string): string | null { try { return this.shelf?.getItem(k) ?? null } catch { return null } }
  private write(k: string, v: string): void { try { this.shelf?.setItem(k, v) } catch { /* private window */ } }
  private clear(k: string): void { try { this.shelf?.removeItem(k) } catch { /* private window */ } }
}
