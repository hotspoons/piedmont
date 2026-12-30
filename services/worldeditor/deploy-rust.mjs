// The Rust game online, on somebody's own Cloudflare account: the page and the maps' files as a Worker's static files.
//
//   python3 rust/tools/site.py <page> <folder> <map>…      makes <folder>/page and <folder>/by
//   node services/worldeditor/deploy-rust.mjs <folder>     puts it online, or up to date
//   node services/worldeditor/deploy-rust.mjs --look <folder>   only says whether the folder could go online
//   node services/worldeditor/deploy-rust.mjs --check      only says what is there, and what was before it
//   node services/worldeditor/deploy-rust.mjs --back [version]  the version before, or that one, is online again, in seconds
//   node services/worldeditor/deploy-rust.mjs --down       takes the name, the Worker and the bucket away again
//
// (rust/tools/online.sh does the first two, builds the page, and tries it in a browser before it goes up.) By environment, so that none of it is ever in a file:
//   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
//   PIEDMONT_NAME       what the Worker and the bucket are called; begins with "piedmont-" (piedmont-game)
//   PIEDMONT_HOST       the address, in a domain of that account; without it there is only the test address
//   PIEDMONT_R2         maps whose files go into an R2 bucket, by comma, or "all"; without it none do
//   PIEDMONT_TEST=1     also at <name>.<account>.workers.dev; without it that address is off
//
// A VISIT COSTS NOTHING. Cloudflare counts what a Worker's script answers, 100,000 a day on the free plan for all Workers of an
// account together, and never what is one of its static files. So everything a page asks for is a static file, and the script is
// only for what is not there. A version may have 20,000 files of 25 MiB each. A map that is too much for that goes into R2
// (PIEDMONT_R2), where each of its files is a request that counts, the first time a player gets it.
//
// AN UPDATE SENDS ONLY WHAT IS NEW. Cloudflare says which files it does not have; a map's are named by what is in them and
// never change. All of it is one version of the Worker: a player has the old game or the new one, never half of each. In the
// bucket, files that no map names any more stay for whoever is in the middle of a drive, and for `--back`, until PIEDMONT_PRUNE=1.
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
/sites/:map/web/by/*
  Cache-Control: public, max-age=31536000, immutable
`
/** by this a Worker is known as ours, with a bucket or without */
const OURS = { type: 'plain_text', name: 'GAME', text: 'piedmont-rust' }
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

/** what must hold before anything is sent; `r2`: the maps that go into the bucket, or "all" */
export async function checkFolder(folder, r2 = '') {
  const assets = await appAssets(path.join(folder, 'page')), all = await objectsOf(folder), wrong = [], objects = []
  const far = new Set(r2.split(',').map((s) => s.trim()).filter(Boolean)), maps = []
  const has = new Map(assets.map((a) => [a.path, a]))
  for (const f of ['/index.html', '/robots.txt', '/sites/index.json', '/version.json', '/favicon.ico', '/LICENSE.txt', '/THIRD-PARTY.txt', '/sites/CREDITS.txt']) if (!has.has(f)) wrong.push(`there is no page${f}`)
  if (has.has('/robots.txt') && !/^Disallow: \/$/m.test(String(has.get('/robots.txt').body))) wrong.push('robots.txt does not keep search engines away')
  for (const a of assets) {
    a.bytes = a.body.byteLength
    if (/\.map$|(^|\/)logos\./i.test(a.path)) wrong.push(`${a.path} must not go online`)
  }
  const keys = new Map(all.map((o) => [o.key, o])), sent = new Set()
  for (const a of [...assets].filter((a) => /^\/sites\/[^/]+\/web\/index\.json$/.test(a.path))) {
    const slug = a.path.split('/')[2], own = new Map()
    maps.push(slug)
    for (const [name, h] of Object.entries(JSON.parse(String(a.body)).files)) {
      const by = `by/${h.slice(0, 2)}/${h}${path.extname(name)}`, o = keys.get(`${PREFIX}/${by}`)
      if (!o) { wrong.push(`${a.path} names ${name}, which is not in by/`); break }
      own.set(by, o)
    }
    for (const [by, o] of own) {
      if (far.has('all') || far.has(slug)) { if (!sent.has(o.key)) { sent.add(o.key); objects.push(o) } }
      else assets.push({ path: `/sites/${slug}/web/${by}`, file: o.file, bytes: o.bytes, contentType: contentType(o.file), map: slug })
    }
  }
  for (const m of far) if (m !== 'all' && !maps.includes(m)) wrong.push(`PIEDMONT_R2 names ${m}, which is not here`)
  for (const a of assets) if (a.bytes > MOST_BYTES) wrong.push(`${a.path} has ${mb(a.bytes)}, and a static file may have ${mb(MOST_BYTES)}${a.map ? ` (PIEDMONT_R2=${a.map} puts that map into a bucket)` : ''}`)
  if (assets.length > MOST_FILES) wrong.push(`${assets.length} static files, and a Worker may have ${MOST_FILES} (PIEDMONT_R2=<map> puts a map into a bucket)`)
  if (wrong.length) throw new Error(wrong.join('; '))
  return { assets, objects, maps }
}

/** what is online by now against what was sent: the version, and some of the maps' files, which the script must have no part in */
export async function live({ url, assets, version, log = console.log, fetch = globalThis.fetch, wait = 3000, tries = 40 }) {
  const wrong = []
  let has = null
  // (every place of Cloudflare's has it some seconds later)
  for (let i = 0; i < tries && has !== version; i++) {
    if (i) await new Promise((y) => setTimeout(y, wait))
    has = await fetch(`${url}/version.json`, { cache: 'no-store' }).then(async (r) => (r.ok ? (await r.json()).version : null)).catch(() => null)
  }
  if (has !== version) wrong.push(`it says it is version ${has}, and not ${version}`)
  const some = assets.filter((a) => a.map), few = some.filter((_, i) => i % Math.max(1, Math.floor(some.length / 12)) === 0)
  /** what is wrong with one file; nothing: it is as it was sent */
  const faults = async (a) => {
    try {
      const r = await fetch(url + (a.path === '/index.html' ? '/' : a.path), { cache: 'no-store' }), out = []
      if (!r.ok) return [`${a.path}: ${r.status}`]
      if (md5(Buffer.from(await r.arrayBuffer())) !== md5(a.body ?? await readFile(a.file))) out.push(`${a.path} is another file there`)
      if (r.headers.get('x-answered-by')) out.push(`${a.path} was answered by the script, which counts`)
      if (a.map && !/immutable/.test(r.headers.get('cache-control') ?? '')) out.push(`${a.path} is not kept by browsers`)
      return out
    } catch (e) { return [`${a.path}: ${e.message}`] }
  }
  // (one place may have the new version.json while another still answers with the old files: each has as long as the version had.
  // Where the version itself never came, once is enough)
  let late = 0
  const looked = await Promise.all([...assets.filter((a) => ['/index.html', '/main.js', '/favicon.ico'].includes(a.path)), ...few].map(async (a) => {
    let bad = await faults(a)
    if (bad.length && has === version) late++
    for (let i = 1; i < tries && bad.length && has === version; i++) { await new Promise((y) => setTimeout(y, wait)); bad = await faults(a) }
    return bad
  }))
  wrong.push(...looked.flat())
  if (wrong.length) throw new Error(`${url} is not as it should be, after ${Math.round((tries - 1) * wait / 1000)} s of asking again: ${wrong.slice(0, 5).join('; ')}. \`--back\` puts the version before online again`)
  log(`live: ${url} is version ${version}; ${few.length} of the maps' files looked at, none of them answered by the script${late ? `; ${late} files were there only when asked again` : ''}`)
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
  if (bindings && !bindings.some((b) => (b.type === 'r2_bucket' && b.bucket_name === name) || (b.name === OURS.name && b.text === OURS.text))) throw new Error(`there is a Worker ${name} already, and it is not this game's`)
  return { bucket, worker: !!bindings }
}

export async function up({ cf, accountId, name, folder, host = null, test = false, prune = false, r2 = '', log = console.log, every = EVERY_MS, look = live }) {
  checkName(name)
  const { assets, objects } = await checkFolder(folder, r2), bytes = objects.reduce((n, o) => n + o.bytes, 0)
  const version = JSON.parse(String(assets.find((a) => a.path === '/version.json').body)).version
  log(`version ${version}: ${assets.length} static files, ${mb(assets.reduce((n, a) => n + a.bytes, 0))}${objects.length ? `; for the bucket ${objects.length} files, ${mb(bytes)}` : ''}`)
  const is = await owned(cf, accountId, name)
  // the name is looked at first: a page that cannot have it need not be sent
  let zone = null, has = null
  if (host) {
    zone = (await cf.zones(accountId)).find((z) => host.endsWith(`.${z.name}`))
    if (!zone) throw new Error(`the token sees no domain that ${host} is in`)
    has = (await cf.domains(accountId)).find((d) => d.hostname === host) ?? null
    if (has && has.service !== name) throw new Error(`${host} is another Worker's`)
  }
  const before = is.worker ? (await cf.deployments(accountId, name))?.[0]?.version : null
  if (!is.bucket && objects.length) { log('making the bucket'); await cf.createBucket(accountId, name); is.bucket = true }

  const there = new Map((is.bucket ? await cf.listObjects(accountId, name, '') : []).map((o) => [o.key, o]))
  const kept = [...there.values()].reduce((n, o) => n + o.size, 0), send = objects.filter((o) => there.get(o.key)?.size !== o.bytes)
  if (kept + send.reduce((n, o) => n + o.bytes, 0) > FREE) throw new Error(`that would be more than the ${mb(FREE)} R2 keeps for nothing`)
  if (objects.length) log(`${objects.length - send.length} of the maps' files are there, ${send.length} to send, ${mb(send.reduce((n, o) => n + o.bytes, 0))}, ${Math.ceil((send.length * every) / 60000)} minutes or more`)
  let sent = 0
  await each(send, 12, every, async (o) => {
    await cf.putObject(accountId, name, o.key, await readFile(o.file), contentType(o.file))
    if (++sent % 200 === 0) log(`  ${sent} of ${send.length}`)
  })
  // what R2 says it has, against what is here: how many, how large, and the sum of each
  const now = new Map((is.bucket ? await cf.listObjects(accountId, name, `${PREFIX}/`) : []).map((o) => [o.key, o])), bad = []
  for (const o of objects) {
    const r = now.get(o.key)
    if (r?.size !== o.bytes || r.etag !== md5(await readFile(o.file))) bad.push(o.key)
  }
  if (bad.length) throw new Error(`${bad.length} files are not in the bucket as they are here, the first ${bad[0]}`)
  if (objects.length) log(`the bucket has all ${objects.length}, and their sums are right`)

  await cf.deployWorker(accountId, name, { script: await readFile(WORKER, 'utf8'), assets, assetConfig: { html_handling: 'auto-trailing-slash', not_found_handling: 'none', _headers: HEADERS }, bindings: [OURS, ...(is.bucket ? [{ type: 'r2_bucket', name: 'DATA', bucket_name: name }] : []), { type: 'plain_text', name: 'PREFIX', text: PREFIX }], log })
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
  if (before) log(`before it was ${before}; to have that again: node services/worldeditor/deploy-rust.mjs --back ${before}`)
  for (const u of urls) await look({ url: u, assets, version, log })
  return { urls, sent, objects: objects.length, bytes, version, before }
}

/** the version before the one that is online, or the one that is named, is online again; its files are still Cloudflare's */
export async function back({ cf, accountId, name, version = null, log = console.log }) {
  const is = await owned(cf, accountId, checkName(name)), all = is.worker ? await cf.deployments(accountId, name) : []
  const now = all[0]?.version, to = version ?? all.find((d) => d.version && d.version !== now)?.version
  if (!to) throw new Error('there is no version before this one')
  if (to === now) throw new Error(`${to} is online already`)
  if (!all.some((d) => d.version === to)) throw new Error(`${to} was never online here`)
  await cf.deployVersion(accountId, name, to)
  log(`online again: ${to}. To undo that: --back ${now}`)
  return to
}

export async function check({ cf, accountId, name, log = console.log }) {
  const is = await owned(cf, accountId, checkName(name)), all = is.bucket ? await cf.listObjects(accountId, name, '') : []
  const hosts = (await cf.domains(accountId)).filter((d) => d.service === name).map((d) => d.hostname)
  log(`bucket: ${is.bucket ? `${all.length} objects, ${mb(all.reduce((n, o) => n + o.size, 0))}` : 'none'}; Worker: ${is.worker ? 'there' : 'none'}; addresses: ${hosts.join(', ') || 'none'}`)
  const were = is.worker ? await cf.deployments(accountId, name) : []
  for (const [i, d] of were.slice(0, 6).entries()) log(`${i ? 'before' : 'online'}: ${d.version}, since ${d.at}`)
  return { ...is, objects: all, hosts, were }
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
  if (what === '--look') {
    checkFolder(path.resolve(process.argv[3] ?? '.'), env.PIEDMONT_R2 ?? '').then(({ assets, objects }) => {
      const most = assets.reduce((m, a) => (a.bytes > m.bytes ? a : m))
      console.log(`it could go online: ${assets.length} static files of ${MOST_FILES}, ${mb(assets.reduce((n, a) => n + a.bytes, 0))}, the largest ${most.path} with ${mb(most.bytes)} of ${mb(MOST_BYTES)}; for a bucket ${objects.length}`)
    }).catch((e) => { console.error(e.message); process.exit(1) })
  } else if (!what || !env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) { console.error('node services/worldeditor/deploy-rust.mjs <folder> | --look <folder> | --check | --back [version] | --down, with CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID'); process.exit(2) }
  else {
  // (over the API and not R2's S3 address: that wants a secret made from the token itself, which is not always to be had)
  const o = { cf: new Cloudflare(env.CLOUDFLARE_API_TOKEN, { objectsVia: 'rest' }), accountId: env.CLOUDFLARE_ACCOUNT_ID, name: env.PIEDMONT_NAME || 'piedmont-game' }
  const run = what === '--check' ? check(o) : what === '--down' ? down(o) : what === '--back' ? back({ ...o, version: process.argv[3] ?? null }) : up({ ...o, folder: path.resolve(what), host: env.PIEDMONT_HOST || null, test: !!env.PIEDMONT_TEST, prune: !!env.PIEDMONT_PRUNE, r2: env.PIEDMONT_R2 ?? '' })
  run.catch((e) => { console.error(String(e.message).replaceAll(o.accountId, '<account>')); process.exit(1) })
  }
}
