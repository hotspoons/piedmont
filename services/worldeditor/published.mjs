// What somebody who is not signed in may read: the worlds an administrator opened, and nothing beside them.
//
// THE GAME'S PAGE HAS TO WORK FOR A STRANGER on a world that is meant for strangers, and it reads a lot: the
// bake's tiles, the documents beside them, levels, built programs, the models and materials they use. Which of
// those are safe to give away is not a second list to keep by hand. It is exactly what a deploy to Cloudflare
// would put on the open internet, so this asks deploy.mjs for that list and answers from it: the same keys, the
// same filtered indexes, a program as it is built and not its source. What is not on the list gets the same
// answer as what does not exist.
//
// Which worlds: the setting `public.worlds`. Empty, as it comes, means none.

const FRESH_MS = 60_000

export class Published {
  /**
   * @param {{ setting: () => string, baked: () => Promise<Iterable<string>>, plan: (worlds: string[]) => Promise<{ objects: object[], problems: string[] }>, log?: Function }} o
   */
  constructor({ setting, baked, plan, log = console.warn }) {
    Object.assign(this, { setting, baked, plan, log })
    this.forget()
  }

  /** Is any world open at all? */
  get open() { return this.setting().trim() !== '' }

  /** The setting changed: what was open a moment ago is not to be served again. */
  forget() {
    this.at = 0
    this.keys = null
    this.making = null
  }

  async #make() {
    const want = this.setting().split(',').map((s) => s.trim()).filter(Boolean)
    const have = [...(await this.baked())]
    const worlds = want.includes('*') ? have : have.filter((s) => want.includes(s))
    if (!worlds.length) return new Map()
    const p = await this.plan(worlds)
    for (const why of p.problems) this.log(`public worlds: ${why}`)
    return new Map(p.objects.map((o) => [o.key, o]))
  }

  /** The deploy's entry for a path, or null. The list is made again every minute, behind the answer. */
  async find(pathname) {
    if (!this.open) return null
    if (Date.now() - this.at > FRESH_MS && !this.making) {
      const mine = this.#make().then(
        (keys) => { if (this.making === mine) { this.keys = keys; this.at = Date.now() } },
        (e) => { this.log(`public worlds: ${e.message}`); if (this.making === mine) this.at = Date.now() },
      ).finally(() => { if (this.making === mine) this.making = null })
      this.making = mine
    }
    if (!this.keys) await this.making
    let key
    try { key = pathname.split('/').filter(Boolean).map(decodeURIComponent).join('/') } catch { return null }
    return this.keys?.get(key) ?? null
  }
}
