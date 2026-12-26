// Climate and sky are added to a bake: a map that was never defined here can have them, one never baked cannot.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Runs } from './runs.mjs'
import { Store } from './store.mjs'

test('refresh runs on any baked map, and says so when there is no bake', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'runs-refresh-'))
  try {
    const store = new Store(root)
    await store.init()
    await mkdir(path.join(root, 'sites', 'a-bake', 'web'), { recursive: true })
    await writeFile(path.join(root, 'sites', 'a-bake', 'manifest.json'), '{}')
    // `true` stands in for python: the arguments are what is under test
    const runs = new Runs(store, { available: false }, { python: 'true', cwd: root })
    const ended = async (run) => { while ((await runs.get(run.id)).state === 'running' || (await runs.get(run.id)).state === 'starting') await new Promise((r) => setTimeout(r, 20)) }
    const one = await runs.refresh('a-bake')
    assert.deepEqual(one.args, ['refresh', 'a-bake'])
    await ended(one)
    await assert.rejects(runs.refresh('never-baked'), (e) => e.status === 404)
    await assert.rejects(runs.refresh('../sites'), (e) => e.status === 404)
    const all = await runs.refresh('all')
    assert.deepEqual(all.args, ['refresh', 'all'])
    await ended(all)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
