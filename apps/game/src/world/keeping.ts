// WHAT WAS BUILT ROUND THE EYE IS LET GO OF AGAIN.
//
// The pump (scene.ts) builds the world in units round the eye and used to keep them all: after five jumps
// across the Beltway there was twice as much in the scene and on the card as on a fresh page at the same
// place, and a frame took twice as long (probes/stays.mjs).
//
// ONE RULE FOR EVERY KIND. A builder says to its unit's hold what it hung where (`hang`) and what else it
// changed (`also`). That is all it does about it: a unit that has been far from everybody for a while is
// taken down here, last thing first, a few steps a frame, and is then as unbuilt as it was before, so the
// same unit builds it again when somebody comes back. What a unit cannot make again (a dent, a broken post,
// a car driven off) is not the unit's to remember: whoever changed it keeps it by its place in the world and
// puts it on what is built there (game/world/proplist.ts, parkedcars.ts, breakage).
//
// Only plain data and `KeptObject` here: no three.js, so a renderer in another language keeps the rule.

/** as much of a scene object as this needs */
export interface KeptObject {
  parent: KeptObject | null
  children: KeptObject[]
  geometry?: { dispose(): void }
  isInstancedMesh?: boolean
  dispose?(): void
  add(o: KeptObject): unknown
  remove(o: KeptObject): unknown
}
/** as much of a unit of the pump */
export interface KeptUnit { key: string; x: number; z: number; r: number; done: boolean; ready?: boolean }

export interface KeepRules {
  /** further than this from everybody, measured from its edge, a unit may go, metres; 0: nothing ever goes */
  far: number
  /** ... once it has been that far for this long, ms */
  after: number
  /** and no more than this is spent on it in a frame, ms */
  ms: number
}

export interface KeepAsk {
  /** how far the nearest of those who matter is from a unit's edge, or from `box` where it has one, metres: the eye, the player's car */
  away: (u: KeptUnit, box: Hold['box']) => number
  /** would the pump build it again at once? */
  wanted: (u: KeptUnit) => boolean
  /** is somebody in the middle of something with it? */
  busy: (u: KeptUnit) => boolean
}

/** how long what is to take a unit's place is waited for, ms */
const WAIT_MS = 4000

/** how many holds use a shape: one that several share stays on the card until the last of them goes */
const uses = new Map<object, number>()

/** What one unit has put into the world. */
export class Hold {
  /** last time somebody was near, ms */
  seen = 0
  private things: { name?: string; /** all at once ... */ undo?: () => unknown; /** ... or in steps */ out?: () => Generator<void> }[] = []
  /** asked every frame before anything is undone: does what takes its place stand? Not for ever (`WAIT_MS`) */
  first: (() => boolean) | null = null
  /** where it reaches beyond its unit's circle: x0, z0, x1, z1 (a power line, a long path) */
  box: [number, number, number, number] | null = null
  readonly unit: KeptUnit
  constructor(unit: KeptUnit) { this.unit = unit }
  get size(): number { return this.things.length }

  /** put `o` into `parent`, until the unit goes. What is under `o` by then goes too */
  hang<O extends object>(parent: object, o: O): O {
    const p = parent as KeptObject, q = o as unknown as KeptObject
    p.add(q)
    const shapes: object[] = []
    each(q, (c) => { if (c.geometry) { shapes.push(c.geometry); uses.set(c.geometry, (uses.get(c.geometry) ?? 0) + 1) } })
    this.things.push({ out: () => takeOut(q, shapes) })
    return o
  }
  /** something else to undo; a second one of the same name takes the first one's place */
  /** it reaches to here, too */
  reaches(x: number, z: number): void {
    const b = (this.box ??= [x, z, x, z])
    if (x < b[0]) b[0] = x
    if (z < b[1]) b[1] = z
    if (x > b[2]) b[2] = x
    if (z > b[3]) b[3] = z
  }
  also(undo: () => unknown, name?: string): void {
    const had = name === undefined ? undefined : this.things.find((t) => t.name === name)
    if (had) had.undo = undo
    else this.things.push({ name, undo })
  }
  /** undo it all, last thing first; gives way between any two steps */
  *down(): Generator<void> {
    for (let t = this.things.pop(); t; t = this.things.pop()) {
      t.undo?.()
      if (t.out) yield* t.out()
      yield
    }
  }
}

function each(o: KeptObject, f: (o: KeptObject) => void): void { f(o); for (const c of o.children) each(c, f) }

function* takeOut(o: KeptObject, shapes: object[]): Generator<void> {
  o.parent?.remove(o)
  yield
  const all: KeptObject[] = []
  each(o, (c) => { all.push(c) })
  const counted = new Set(shapes)
  // whoever keeps a list of these things knows by its parent that one is gone, so the groups are taken apart
  let n = 0
  for (const c of all) {
    c.parent?.remove(c)
    if (c.isInstancedMesh) c.dispose?.()
    // one that was changed for another since it was hung is nobody else's
    if (c.geometry && !counted.has(c.geometry) && !uses.has(c.geometry)) c.geometry.dispose()
    if (++n % 8 === 0) yield
  }
  for (const g of shapes) {
    const left = (uses.get(g) ?? 1) - 1
    if (left > 0) uses.set(g, left)
    else { uses.delete(g); (g as { dispose(): void }).dispose(); if (++n % 8 === 0) yield }
  }
}

/** Every hold of a world, and which of them goes next. */
export class Keeping {
  private readonly holds = new Map<string, Hold>()
  private going: { hold: Hold; steps: Generator<void>; since: number } | null = null
  private turn: Hold[] = []
  /** those that may go, the longest unseen first */
  private queue: Hold[] = []
  readonly stats = { gone: 0, ms: 0, worstMs: 0, last: '' }

  get held(): number { return this.holds.size }
  /** the hold of a unit; its builders fill it */
  of(unit: KeptUnit): Hold {
    let h = this.holds.get(unit.key)
    // (another unit of the same name: what the first one had is gone already)
    if (!h || h.unit !== unit) this.holds.set(unit.key, (h = new Hold(unit)))
    return h
  }
  at(key: string): Hold | undefined { return this.holds.get(key) }
  /** forget what stands without undoing it: it has been taken down by other hands */
  forget(key: string): void { this.holds.delete(key) }

  /** Once a frame. */
  step(now: number, who: KeepAsk, rules: KeepRules, clock: () => number = () => performance.now()): void {
    if (rules.far > 0) this.look(now, who, rules)
    if (!this.going && !this.queue.length) return
    const t0 = clock()
    let ms = 0
    while (ms < rules.ms) {
      if (!this.going) {
        const h = this.queue.shift()
        if (!h) break
        const u = h.unit
        if (this.holds.get(u.key) !== h || !this.may(h, now, who, rules)) continue
        u.ready = false
        this.going = { hold: h, steps: h.down(), since: now }
      }
      // one that was begun is finished, whoever comes back: half a street is worse than none
      const u = this.going.hold.unit
      if (who.busy(u)) break
      if (this.going.hold.first && now - this.going.since < WAIT_MS && !this.going.hold.first()) break
      this.going.hold.first = null
      if (this.going.steps.next().done) {
        this.holds.delete(u.key)
        u.done = false
        this.stats.gone++
        this.stats.last = u.key
        this.going = null
      }
      ms = clock() - t0
    }
    this.stats.ms += ms
    if (ms > this.stats.worstMs) this.stats.worstMs = ms
  }

  private may(h: Hold, now: number, who: KeepAsk, rules: KeepRules): boolean {
    const u = h.unit
    return !!u.ready && now - h.seen >= rules.after && who.away(u, h.box) > rules.far && !who.wanted(u) && !who.busy(u)
  }
  /** a few of them a frame: who is near is seen, who has not been seen for a while may go */
  private look(now: number, who: KeepAsk, rules: KeepRules): void {
    if (!this.turn.length) this.turn = [...this.holds.values()]
    for (let n = 0; n < 24 && this.turn.length; n++) {
      const h = this.turn.pop()!
      if (!h.seen || who.away(h.unit, h.box) <= rules.far) { h.seen = now; continue }
      if (this.queue.includes(h) || this.holds.get(h.unit.key) !== h || !this.may(h, now, who, rules)) continue
      const i = this.queue.findIndex((q) => q.seen > h.seen)
      this.queue.splice(i < 0 ? this.queue.length : i, 0, h)
    }
  }
}
