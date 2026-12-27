// The logos on a world's shop signs: where each came from, and what somebody decided by hand.
//
// The bake finds them (bake/piedmont_bake/logos.py) and writes `sites/<slug>/web/logos.json`. A choice
// made here is kept in `logos/choices.json` on the volume, by the brand's domain, and holds for every
// world: a brand switched off is lettered, and a picture put here goes before every source. Nothing
// changes on a sign until the logos of a world are updated (a `logos` run) or it is baked again.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const DOMAIN = /^(?=.{4,120}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,30}$/
const MAX_BYTES = 4 * 1024 * 1024
const refuse = (message, status = 400) => Object.assign(new Error(message), { status })
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8').catch(() => 'null'))

/** What the bytes are, whatever they were called. An SVG is kept and never served: the bake cleans and draws it. */
function kindOf(b) {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  if (/^\ufeff?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(b.toString('utf8', 0, 4096))) return 'svg'
  return null
}

export class Logos {
  #turn = Promise.resolve()
  constructor(root) {
    this.root = root
    this.dir = path.join(root, 'logos')
  }

  async choices() {
    const doc = await readJson(path.join(this.dir, 'choices.json'))
    return doc?.brands && typeof doc.brands === 'object' ? doc.brands : {}
  }

  /** Every logo on one world's signs, and every brand with a choice of its own. */
  async list(slug) {
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug ?? '')) throw refuse('which world?')
    const doc = await readJson(path.join(this.root, 'sites', slug, 'web', 'logos.json'))
    const signs = new Map()
    for (const [, , , i] of doc?.places ?? []) signs.set(i, (signs.get(i) ?? 0) + 1)
    const brands = (doc?.logos ?? []).map((l, i) => ({ id: l.id, name: l.name ?? l.id, from: l.from ?? 'logo.dev', page: l.page ?? null, licence: l.licence ?? null, author: l.author ?? null, at: l.at, back: l.back, signs: signs.get(i) ?? 0 }))
    return { sheet: doc ? { file: doc.file, size: doc.size, rev: doc.rev } : null, brands, choices: await this.choices() }
  }

  /** `{off: true}`, `{picture: <base64>}`, or `{}` to go back to what the bake finds. One at a time. */
  set(domain, body = {}) {
    const next = this.#turn.then(() => this.#set(domain, body))
    this.#turn = next.catch(() => {})
    return next
  }

  async #set(domain, body) {
    if (!DOMAIN.test(domain ?? '')) throw refuse('a brand is named by its domain, like example.com')
    const brands = await this.choices()
    const old = brands[domain]?.file
    let choice = null
    if (body.off === true) choice = { off: true }
    else if (body.picture) {
      const bytes = Buffer.from(String(body.picture).replace(/^data:[^,]*,/, ''), 'base64')
      if (!bytes.length || bytes.length > MAX_BYTES) throw refuse('a logo is a picture of up to 4 MB')
      const kind = kindOf(bytes)
      if (!kind) throw refuse('a logo is a PNG, JPEG, WebP or SVG')
      choice = { file: `${domain}.${kind}` }
      await mkdir(this.dir, { recursive: true })
      await writeFile(path.join(this.dir, choice.file), bytes)
    }
    if (choice) brands[domain] = choice
    else delete brands[domain]
    await mkdir(this.dir, { recursive: true })
    const file = path.join(this.dir, 'choices.json')
    await writeFile(`${file}.tmp`, `${JSON.stringify({ v: 1, brands }, null, 1)}\n`)
    await rename(`${file}.tmp`, file)
    if (typeof old === 'string' && old !== choice?.file && path.basename(old) === old) await rm(path.join(this.dir, old), { force: true })
    return { id: domain, choice }
  }
}
