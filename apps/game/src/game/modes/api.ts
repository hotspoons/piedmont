// THE PUBLIC SURFACE of the ways of getting about: what a program (`api.modes`), a probe
// (`piedmont.modes`) and the rest of the app may hold on to. Everything else under game/modes may
// change; this stays (docs/dev/modes.md).
import { isMode, modeNow, type ModeId } from './registry'

/** where something is put, in the site's frame: x east, y north, metres; yaw_deg counter-clockwise from east */
export interface ModePlace { x: number; y: number; yaw_deg?: number }

export interface ModeEvent {
  /** the mode now */
  mode: ModeId | null
  /** the mode before */
  was: ModeId | null
  /** what was got into or out of: absent from a `change` made with Tab, the menu or a program */
  vehicle?: ModeId
  /** a car that was standing parked until now */
  parked?: boolean
  /** a car taken out of the traffic, and whether there was somebody at the wheel */
  traffic?: 'driven' | 'empty'
  x: number
  y: number
}
/** `enter` and `exit`: into and out of something, on the ground. `change`: the mode is another, whatever the reason */
export type ModeEventKind = 'enter' | 'exit' | 'change'

export interface ModesApi {
  /** the mode the player is in; null in the free camera */
  current(): ModeId | null
  /** what Tab goes through, in its order */
  offered(): ModeId[]
  /** get about this way, here or at a place; null is the free camera. A level may do this whatever is offered */
  set(id: ModeId | null, at?: ModePlace): boolean
  /** offer these and no others; null gives the world's own list back */
  offer(ids: readonly ModeId[] | null): void
  /** true: the player may not change how they get about, nor get in or out */
  lock(on: boolean): void
  /**
   * false: Tab, V, B and the menu no longer change the way of getting about, so that what the player
   * rides is what they find; getting in and out still works. `lock` stops that too
   */
  keys(on: boolean): void
  /** into the nearest thing within reach, as the key does */
  enter(): boolean
  /** out of what the player is in, as the key does */
  exit(): boolean
  /** leave a vehicle standing somewhere for the player to find; 0 when it cannot be */
  place(id: ModeId, at: ModePlace): number
  /** take one that `place` made away again, if nobody is in it */
  remove(vehicle: number): void
  on(kind: ModeEventKind, fn: (e: ModeEvent) => void): () => void
}

/** who wants to know, and telling them; one listener that throws does not stop the rest */
export class ModeEvents {
  private readonly fns = new Map<ModeEventKind, Set<(e: ModeEvent) => void>>()
  on(kind: ModeEventKind, fn: (e: ModeEvent) => void): () => void {
    let set = this.fns.get(kind)
    if (!set) this.fns.set(kind, (set = new Set()))
    set.add(fn)
    return () => { set.delete(fn) }
  }
  tell(kind: ModeEventKind, e: ModeEvent): void {
    for (const fn of [...(this.fns.get(kind) ?? [])]) try { fn(e) } catch (err) { console.warn('modes:', err) }
  }
}

/**
 * One program's hold on it: what it took away, put down and listened for goes with it.
 * `run` calls the program's own functions, so that one that throws stops the program and says so.
 */
export function programModes(m: ModesApi | undefined, cleanups: (() => void)[], run: (fn: () => void) => void): ModesApi {
  const place = (at: ModePlace | undefined) => (at && Number.isFinite(at.x) && Number.isFinite(at.y) ? at : undefined)
  const known = (id: unknown): id is ModeId => typeof id === 'string' && isMode(id)
  let held = false
  // a game written when walking in first person was a mode of its own hears the name it knows
  let old = false, now = false
  const heard = (id: ModeId): ModeId => { if (modeNow(id) !== id) old = true; else if (id === modeNow('walk')) now = true; return id }
  const tell = <T extends ModeId | null | undefined>(id: T): T | ModeId => (old && !now && id === modeNow('walk') ? 'walk' : id)
  const hold = () => { if (!held) { held = true; cleanups.push(() => { m?.offer(null); m?.lock(false); m?.keys(true) }) } }
  return {
    current: () => tell(m?.current() ?? null),
    offered: () => (m?.offered() ?? []).map((id) => tell(id)),
    set: (id, at) => (id === null || known(id) ? m?.set(id === null ? null : heard(id), place(at)) ?? false : false),
    offer: (ids) => { hold(); m?.offer(Array.isArray(ids) ? ids.filter(known).map(heard) : null) },
    lock: (on) => { hold(); m?.lock(!!on) },
    keys: (on) => { hold(); m?.keys(!!on) },
    enter: () => m?.enter() ?? false,
    exit: () => m?.exit() ?? false,
    place: (id, at) => {
      const n = known(id) && place(at) ? m?.place(id, at) ?? 0 : 0
      if (n) cleanups.push(() => m?.remove(n))
      return n
    },
    remove: (n) => m?.remove(n),
    on: (kind, fn) => { const off = m?.on(kind, (e) => run(() => fn(old && !now ? { ...e, mode: tell(e.mode), was: tell(e.was) } : e))) ?? (() => {}); cleanups.push(off); return off },
  }
}

