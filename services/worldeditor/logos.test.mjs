// "bake the logo downloading API into the map editor with a maximum number of logos to download per map and
// it only works if you put in the API key" (Rich, 2026-12-26)
import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { NEVER } from './gitrepo.mjs'
import { Runs } from './runs.mjs'
import { Settings } from './settings.mjs'
import { Store } from './store.mjs'

const KEY = 'sk_not_a_real_key'
const until = async (f, ms = 15000) => { const t = Date.now(); while (!(await f())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)) } }
const wired = (s) => ({ logos: () => ({ key: s.get('logos.key'), max: s.value('logos.max'), typed: s.source('logos.key') === 'ui' }) })

/** a volume, and a stand-in for python that says what it was run with */
async function setup(env = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'logos-')), store = new Store(root)
  await store.init()
  const python = path.join(root, 'python')
  await writeFile(python, `#!/bin/sh
shift 2
echo "RAN $* key=$LOGO_DEV_SECRET_KEY max=$PIEDMONT_LOGO_MAX"
if [ "$1" = plan ]; then mkdir -p "$PIEDMONT_DATA/sites/$2/plan"; echo '{"n":3}' > "$PIEDMONT_DATA/sites/$2/plan/shards.json"; fi
if [ "$1 $3" = "shard $FAIL_AT" ]; then exit 3; fi
`)
  await chmod(python, 0o755)
  return { root, store, python, settings: await new Settings(root, env).load() }
}

test('the key is kept where only the service reads it, survives a restart, and is never handed back', async () => {
  const { root, settings } = await setup()
  const saved = await settings.set({ 'logos.key': KEY, 'logos.max': '12' })
  assert.ok(!JSON.stringify(saved).includes(KEY))
  assert.equal(saved.settings.find((s) => s.key === 'logos.key').set, true)
  assert.ok(!(await readFile(settings.file, 'utf8')).includes(KEY))
  assert.equal((await stat(path.join(root, '.logo-dev-key'))).mode & 0o777, 0o600)
  assert.ok(NEVER.includes('.logo-dev-key'))
  const again = await new Settings(root, {}).load()
  assert.equal(again.get('logos.key'), KEY)
  await again.set({ 'logos.key': null })
  assert.equal((await new Settings(root, {}).load()).get('logos.key'), '')
  await assert.rejects(again.set({ 'logos.key': 'two words' }), (e) => !e.message.includes('two words'))
  await rm(root, { recursive: true, force: true })
})

test('a bake here gets the key and the limit, and nothing at all without a key', async () => {
  const { root, store, python, settings } = await setup()
  const runs = new Runs(store, { available: false }, { force: 'local', python, cwd: root, ...wired(settings) })
  const log = async (run) => { await until(async () => /done|failed/.test((await runs.get(run.id)).state)); return readFile(store.logFile(run.id), 'utf8') }
  assert.match(await log(await runs.bake('w')), /RAN fetch w key= max=\n/)
  await settings.set({ 'logos.key': KEY, 'logos.max': '7' })
  assert.match(await log(await runs.bake('w')), new RegExp(`RAN fetch w key=${KEY} max=7`))
  await rm(root, { recursive: true, force: true })
})

test('a Job is told where the key is and never what it is', async () => {
  for (const [env, typed] of [[{}, true], [{ LOGO_DEV_SECRET_KEY: KEY }, false]]) {
    const { root, store, settings } = await setup(env)
    if (typed) await settings.set({ 'logos.key': KEY })
    const made = []
    const k8s = { available: true, namespace: 'default', createJob: async (s) => { made.push(s); return { metadata: { name: s.metadata.name } } }, getJob: async () => ({ status: { succeeded: 1 } }), podsFor: async () => [] }
    const runs = new Runs(store, k8s, { force: 'kubernetes', image: 'i', claim: 'c', resources: {}, logoSecret: 'logo-dev', ...wired(settings) })
    const run = await runs.bake('w')
    await until(async () => (await runs.get(run.id)).state === 'done')
    const text = JSON.stringify(made)
    assert.ok(!text.includes(KEY))
    assert.equal(text.includes('LOGO_DEV_SECRET_KEY_FILE'), typed)
    assert.equal(text.includes('"logo-dev"'), !typed)
    assert.match(text, /PIEDMONT_LOGO_MAX/)
    await rm(root, { recursive: true, force: true })
  }
})

test('a world too big for one bake is planned, baked block by block and finished, on one machine too', async () => {
  const { root, store, python } = await setup()
  const runs = new Runs(store, { available: false }, { force: 'local', python, cwd: root })
  const end = async (run) => { await until(async () => /done|failed/.test((await runs.get(run.id)).state)); return [await runs.get(run.id), (await readFile(store.logFile(run.id), 'utf8')).match(/RAN \w+ \w+( \d)?/g)] }
  const [run, ran] = await end(await runs.bake('w', { sharded: true }))
  assert.equal(run.state, 'done')
  assert.deepEqual(ran, ['RAN plan w', 'RAN shard w 0', 'RAN shard w 1', 'RAN shard w 2', 'RAN finalize w'])
  process.env.FAIL_AT = '1'
  const [bad, upTo] = await end(await runs.bake('w', { sharded: true })).finally(() => { delete process.env.FAIL_AT })
  assert.equal(bad.state, 'failed')
  assert.match(bad.detail, /block 2 of 3: exited 3/)
  assert.equal(upTo.length, 3)
  await rm(root, { recursive: true, force: true })
})
