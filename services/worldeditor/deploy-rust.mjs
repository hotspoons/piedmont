// The Rust game online, on somebody's own Cloudflare account: the page as a Worker's static files, the maps' files in R2.
//
//   python3 rust/tools/site.py <page> <folder> <map>…      makes <folder>/page and <folder>/by
//   node services/worldeditor/deploy-rust.mjs <folder>     puts it online, or up to date
//   node services/worldeditor/deploy-rust.mjs --check      only says what is there
//   node services/worldeditor/deploy-rust.mjs --down       takes the name, the Worker and the bucket away again
//
// (rust/tools/online.sh does the first two, and builds the page.) By environment, so that none of it is ever in a file:
//   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
//   PIEDMONT_NAME       what the Worker and the bucket are called; begins with "piedmont-" (piedmont-game)
//   PIEDMONT_HOST       the address, in a domain of that account; without it there is only the test address
//   PIEDMONT_TEST=1     also at <name>.<account>.workers.dev; without it that address is off
//
// AN UPDATE SENDS ONLY WHAT IS NEW. A map's files are named by what is in them and never change, so those the bucket has are
// left alone and an upload that was cut short goes on where it was. The page and each map's index are one version of the
// Worker: a player has the old game or the new one, never half of each. Files that no map names any more stay for whoever is
// in the middle of a drive, until PIEDMONT_PRUNE=1.
//
// IT TOUCHES NOTHING THAT IS NOT ITS OWN. A Worker of that name without our bucket, a name another Worker has, or a record
// that is there already: it stops, and says so. Nothing is ever overridden.
import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Cloudflare } from './cloudflare.mjs'
import { appAssets, contentType } from './deploy.mjs'

export const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'deploy', 'worker-rust.mjs')
export const PREFIX = 'maps'
/** what every static file is answered with; browsers ask whether one has changed, which is Cloudflare's own rule for them */
export const HEADERS = `/*
  X-Robots-Tag: noindex, nofollow
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: same-origin
`
/** Cloudflare's own: files of a Worker on the free plan, and bytes of one */
const MOST_FILES = 20_000, MOST_BYTES = 25 * 2 ** 20
/** what R2 keeps for nothing, bytes */
export const FREE = 10e9
/** Cloudflare's API takes 1,200 requests in five minutes from one account, and its owner may want some */
const EVERY_MS = 300

const md5 = (b) => createHash('md5').update(b).digest('hex')
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`

export function checkName(name) {
  if (!/^piedmont-[a-z0-9-]{1,40}[a-z0-9]$/.test(name)) throw new Error(`"${name}": a name must begin with "piedmont-" and have small letters, digits and dashes`)
  return name
}

/** the maps' files: key in the bucket, file, bytes */
export async function objectsOf(folder) {
  const out = []
  for (const e of await readdir(path.join(folder, 'by'), { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue
    const file = path.join(e.parentPath, e.name), key = `${PREFIX}/${path.relative(folder, file).split(path.sep).join('/')}`
    if (!/\/by\/[0-9a-f]{2}\/[0-9a-f]{24}\.[a-z0-9]{2,5}$/.test(key)) throw new Error(`${file} is not named by what is in it`)
    out.push({ key, file, bytes: (await stat(file)).size })
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : 1))
}

/** what must hold before anything is sent */
export async function checkFolder(folder) {
  const assets = await appAssets(path.join(folder, 'page')), objects = await objectsOf(folder), wrong = []
  const has = new Map(assets.map((a) => [a.path, a]))
  for (const f of ['/index.html', '/robots.txt', '/sites/index.json', '/LICENSE.txt', '/THIRD-PARTY.txt', '/sites/CREDITS.txt']) if (!has.has(f)) wrong.push(`there is no page${f}`)
  if (has.has('/robots.txt') && !/^Disallow: \/$/m.test(String(has.get('/robots.txt').body))) wrong.push('robots.txt does not keep search engines away')
  if (assets.length > MOST_FILES) wrong.push(`${assets.length} static files, and a Worker may have ${MOST_FILES}`)
  for (const a of assets) {
    if (a.body.byteLength > MOST_BYTES) wrong.push(`${a.path} has ${mb(a.body.byteLength)}, and a static file may have ${mb(MOST_BYTES)}`)
    if (/\.map$|(^|\/)logos\./i.test(a.path)) wrong.push(`${a.path} must not go online`)
  }
  const keys = new Set(objects.map((o) => o.key))
  for (const a of assets.filter((a) => /^\/sites\/[^/]+\/web\/index\.json$/.test(a.path))) {
    for (const [name, h] of Object.entries(JSON.parse(String(a.body)).files)) if (!keys.has(`${PREFIX}/by/${h.slice(0, 2)}/${h}${path.extname(name)}`)) { wrong.push(`${a.path} names ${name}, which is not in by/`); break }
  }
  if (wrong.length) throw new Error(wrong.join('; '))
  return { assets, objects }
}

/** `n` hands that take from one list, none sooner than `every` ms after the one before; the first that fails ends all */
async function each(list, n, every, work) {
  let i = 0, at = 0, failed = null
  await Promise.all(Array.from({ length: n }, async () => {
    while (!failed && i < list.length) {
      const o = list[i++], wait = Math.max(0, at - Date.now())
      at = Math.max(at, Date.now()) + every
      if (wait) await new Promise((r) => setTimeout(r, wait))
      try { await work(o) } catch (e) { failed ??= e }
    }
  }))
  if (failed) throw failed
}

/** the bucket is there and ours alone, and so is the Worker, if there is one */
async function owned(cf, accountId, name) {
  const bucket = (await cf.buckets(accountId)).some((b) => b.name === name)
  const bindings = await cf.workerBindings(accountId, name)
  if (bindings && !bindings.some((b) => b.type === 'r2_bucket' && b.bucket_name === name)) throw new Error(`there is a Worker ${name} already, and it is not this game's`)
  return { bucket, worker: !!bindings }
}

export async function up({ cf, accountId, name, folder, host = null, test = false, prune = false, log = console.log, every = EVERY_MS }) {
  checkName(name)
  const { assets, objects } = await checkFolder(folder), bytes = objects.reduce((n, o) => n + o.bytes, 0)
  log(`page: ${assets.length} files, ${mb(assets.reduce((n, a) => n + a.body.byteLength, 0))}; maps: ${objects.length} files, ${mb(bytes)}`)
  const is = await owned(cf, accountId, name)
  // the name is looked at first: a page that cannot have it need not be sent
  let zone = null, has = null
  if (host) {
    zone = (await cf.zones(accountId)).find((z) => host.endsWith(`.${z.name}`))
    if (!zone) throw new Error(`the token sees no domain that ${host} is in`)
    has = (await cf.domains(accountId)).find((d) => d.hostname === host) ?? null
    if (has && has.service !== name) throw new Error(`${host} is another Worker's`)
  }
  if (!is.bucket) { log('making the bucket'); await cf.createBucket(accountId, name) }

  const there = new Map((is.bucket ? await cf.listObjects(accountId, name, '') : []).map((o) => [o.key, o]))
  const kept = [...there.values()].reduce((n, o) => n + o.size, 0), send = objects.filter((o) => there.get(o.key)?.size !== o.bytes)
  if (kept + send.reduce((n, o) => n + o.bytes, 0) > FREE) throw new Error(`that would be more than the ${mb(FREE)} R2 keeps for nothing`)
  log(`${objects.length - send.length} of the maps' files are there, ${send.length} to send, ${mb(send.reduce((n, o) => n + o.bytes, 0))}, ${Math.ceil((send.length * every) / 60000)} minutes or more`)
  let sent = 0
  await each(send, 12, every, async (o) => {
    await cf.putObject(accountId, name, o.key, await readFile(o.file), contentType(o.file))
    if (++sent % 200 === 0) log(`  ${sent} of ${send.length}`)
  })
  // what R2 says it has, against what is here: how many, how large, and the sum of each
  const now = new Map((await cf.listObjects(accountId, name, `${PREFIX}/`)).map((o) => [o.key, o])), bad = []
  for (const o of objects) {
    const r = now.get(o.key)
    if (r?.size !== o.bytes || r.etag !== md5(await readFile(o.file))) bad.push(o.key)
  }
  if (bad.length) throw new Error(`${bad.length} files are not in the bucket as they are here, the first ${bad[0]}`)
  log(`the bucket has all ${objects.length}, and their sums are right`)

  await cf.deployWorker(accountId, name, { script: await readFile(WORKER, 'utf8'), assets, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none', _headers: HEADERS }, bindings: [{ type: 'r2_bucket', name: 'DATA', bucket_name: name }, { type: 'plain_text', name: 'PREFIX', text: PREFIX }], log })
  await cf.enableSubdomain(accountId, name, test)
  const urls = []
  if (test) urls.push(`https://${name}.${await cf.workersSubdomain(accountId)}.workers.dev`)
  if (host) {
    if (!has) await cf.attachDomain(accountId, { zoneId: zone.id, hostname: host, service: name })
    urls.push(`https://${host}`)
  }
  const old = [...now.keys()].filter((k) => !objects.some((o) => o.key === k))
  if (prune) await each(old, 12, every, (k) => cf.deleteObject(accountId, name, k))
  if (old.length) log(`${old.length} files no map names any more ${prune ? 'are gone' : 'stay (PIEDMONT_PRUNE=1 takes them away)'}`)
  for (const u of urls) log(`online: ${u}`)
  return { urls, sent, objects: objects.length, bytes }
}

export async function check({ cf, accountId, name, log = console.log }) {
  const is = await owned(cf, accountId, checkName(name)), all = is.bucket ? await cf.listObjects(accountId, name, '') : []
  const hosts = (await cf.domains(accountId)).filter((d) => d.service === name).map((d) => d.hostname)
  log(`bucket: ${is.bucket ? `${all.length} objects, ${mb(all.reduce((n, o) => n + o.size, 0))}` : 'none'}; Worker: ${is.worker ? 'there' : 'none'}; addresses: ${hosts.join(', ') || 'none'}`)
  return { ...is, objects: all, hosts }
}

export async function down({ cf, accountId, name, log = console.log, every = EVERY_MS }) {
  const is = await owned(cf, accountId, checkName(name))
  for (const d of (await cf.domains(accountId)).filter((d) => d.service === name)) { await cf.detachDomain(accountId, d.id); log(`${d.hostname} is free again`) }
  if (is.worker) { await cf.deleteWorker(accountId, name); log('the Worker is gone') }
  if (is.bucket) {
    await each(await cf.listObjects(accountId, name, ''), 12, every, (o) => cf.deleteObject(accountId, name, o.key))
    await cf.deleteBucket(accountId, name)
    log('the bucket is gone')
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env, what = process.argv[2]
  if (!what || !env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) { console.error('node services/worldeditor/deploy-rust.mjs <folder> | --check | --down, with CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID'); process.exit(2) }
  // (over the API and not R2's S3 address: that wants a secret made from the token itself, which is not always to be had)
  const o = { cf: new Cloudflare(env.CLOUDFLARE_API_TOKEN, { objectsVia: 'rest' }), accountId: env.CLOUDFLARE_ACCOUNT_ID, name: env.PIEDMONT_NAME || 'piedmont-game' }
  const run = what === '--check' ? check(o) : what === '--down' ? down(o) : up({ ...o, folder: path.resolve(what), host: env.PIEDMONT_HOST || null, test: !!env.PIEDMONT_TEST, prune: !!env.PIEDMONT_PRUNE })
  run.catch((e) => { console.error(String(e.message).replaceAll(o.accountId, '<account>')); process.exit(1) })
}
