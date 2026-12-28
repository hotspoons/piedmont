// What is thrown, hit and broken: which sound a thing makes as it comes off, and the rockets on their way.

import type { LoopHandle, Sfx } from './sfx'
import type { SoundSlot } from './soundbank'

/** by the name the solid world has for it (game/world/worldbodies.ts) */
export function breakSlot(kind: string): SoundSlot {
  if (/letterbox|utility|bench|fence|timber|wood|picnic|^power/.test(kind)) return 'break.wood'
  if (/glass|shelter|phone/.test(kind)) return 'break.glass'
  if (/wall|concrete|bollard|planter|hydrant:stone/.test(kind)) return 'break.stone'
  return 'break.metal'
}

/** what a thing of this weight sounds like against one of forty kilos, which is what was recorded */
export const breakRate = (kg: number): number => Math.min(1.5, Math.max(0.7, (40 / Math.max(1, kg)) ** 0.14))

type Flying = { x: number; y: number; z: number }

/** the nearest rockets in the air, a loop each */
export class RocketSounds {
  private readonly loops: LoopHandle[]
  private readonly at: (Flying | null)[]
  constructor(sfx: Sfx, voices = 3) {
    this.loops = Array.from({ length: voices }, () => sfx.loop('missile.fly.loop', [], { ref: 14, linger: 4, ease: 0.04 }))
    this.at = this.loops.map(() => null)
  }

  /** `each` hands over every one that flies; the ones that were heard already keep their loop */
  tick(each: ((fn: (at: Flying) => void) => void) | null): void {
    const { at, loops } = this
    this.live.length = 0
    each?.(this.take)
    for (let i = 0; i < at.length; i++) if (at[i] && !this.live.includes(at[i]!)) at[i] = null
    for (const p of this.live) if (!at.includes(p)) { const i = at.indexOf(null); if (i < 0) break; at[i] = p }
    for (let i = 0; i < loops.length; i++) loops[i].set(at[i] ? 1 : 0, at[i] ?? undefined)
  }
  private readonly live: Flying[] = []
  private readonly take = (p: Flying): void => { this.live.push(p) }
}
