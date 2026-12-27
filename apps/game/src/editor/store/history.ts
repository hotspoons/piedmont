// Undo and redo for everything placed in a world.
//
// Each tool owns one JSON document. This keeps the text of each as it was after the last change, so
// a step is "this document went from A to B" whatever the tool did to it: no tool has to describe
// its own edits, and a tool added later is undoable for free. A drag or a slider is one step,
// because the editor calls `commit` when the gesture ends (editor/main.ts).

export interface Step {
  /** which document: 'areas', 'place', … */
  key: string
  /** the document's text before, or after, depending on which way you are going */
  text: string
  /** what it did, in words: "Removed Red barn" */
  what: string
}

interface Entry { key: string; before: string; after: string; what: string }

/** the arrays a document may hold its things in */
const LISTS = ['areas', 'items', 'zones', 'fixtures', 'courses', 'points', 'people', 'pickups'] as const
type Named = { id: string; name?: string; asset?: string }

/** What changed between two versions of a document, in words. */
export function describeChange(before: unknown, after: unknown): string {
  const list = (d: unknown): Named[] => {
    const o = (d ?? {}) as Record<string, unknown>
    const k = LISTS.find((x) => Array.isArray(o[x]))
    return k ? (o[k] as Named[]) : []
  }
  const a = new Map(list(before).map((x) => [x.id, x]))
  const b = new Map(list(after).map((x) => [x.id, x]))
  const added = [...b.values()].filter((x) => !a.has(x.id))
  const removed = [...a.values()].filter((x) => !b.has(x.id))
  const changed = [...b.values()].filter((x) => a.has(x.id) && JSON.stringify(a.get(x.id)) !== JSON.stringify(x))
  const say = (verb: string, xs: Named[]) => `${verb} ${xs.length === 1 ? xs[0].name || xs[0].asset || xs[0].id : `${xs.length} things`}`
  if (added.length && removed.length) return `Replaced ${removed.length} with ${added.length}`
  if (removed.length) return say('Removed', removed)
  if (added.length) return say('Added', added)
  if (changed.length) return say('Changed', changed)
  return 'Changed the settings'
}

export class History {
  private now = new Map<string, string>()
  private saved = new Map<string, string>()
  private past: Entry[] = []
  private future: Entry[] = []
  private readonly maxSteps: number
  private readonly maxChars: number

  /** `maxChars` bounds the memory: a town of ten thousand buildings is two megabytes of text a step. */
  constructor(maxSteps = 200, maxChars = 60_000_000) {
    this.maxSteps = maxSteps
    this.maxChars = maxChars
  }

  /**
   * A document was read. The same text as the one held (the world was rebuilt after a save) keeps
   * its steps; anything else is somebody else's edit, and undoing across it would lose theirs.
   */
  begin(key: string, doc: unknown): void {
    const text = JSON.stringify(doc)
    if (this.now.has(key) && this.now.get(key) !== text) {
      this.past = this.past.filter((e) => e.key !== key)
      this.future = this.future.filter((e) => e.key !== key)
    }
    this.now.set(key, text)
    this.saved.set(key, text)
  }

  /** The document may have changed. True when it had, and a step was kept. */
  commit(key: string, doc: unknown): boolean {
    const text = JSON.stringify(doc)
    const before = this.now.get(key)
    if (before === undefined) { this.begin(key, doc); return false }
    if (before === text) return false
    this.past.push({ key, before, after: text, what: describeChange(JSON.parse(before), doc) })
    this.future = []
    this.now.set(key, text)
    let chars = 0
    for (let i = this.past.length - 1; i >= 0; i--) {
      chars += this.past[i].before.length + this.past[i].after.length
      // the newest step is kept whatever its size
      if (i < this.past.length - 1 && (chars > this.maxChars || this.past.length - i > this.maxSteps)) { this.past.splice(0, i + 1); break }
    }
    return true
  }

  /** The document is on disk as it is now. A save may stamp it, which is not a step of anybody's. */
  markSaved(key: string, doc: unknown): void {
    const text = JSON.stringify(doc)
    this.now.set(key, text)
    this.saved.set(key, text)
  }

  /** Is this document different from the one on disk? */
  differs(key: string): boolean {
    return this.now.get(key) !== this.saved.get(key)
  }

  undo(): Step | null {
    const e = this.past.pop()
    if (!e) return null
    this.future.push(e)
    this.now.set(e.key, e.before)
    return { key: e.key, text: e.before, what: e.what }
  }

  redo(): Step | null {
    const e = this.future.pop()
    if (!e) return null
    this.past.push(e)
    this.now.set(e.key, e.after)
    return { key: e.key, text: e.after, what: e.what }
  }

  /** what the next undo and redo would take back, for the buttons */
  get next(): { undo: string | null; redo: string | null } {
    return { undo: this.past.at(-1)?.what ?? null, redo: this.future.at(-1)?.what ?? null }
  }

  clear(): void {
    this.now.clear()
    this.saved.clear()
    this.past = []
    this.future = []
  }
}
