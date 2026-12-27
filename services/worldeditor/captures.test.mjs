// A capture on disk: what an upload leaves, and what a delete takes away.
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { after, before, test } from 'node:test'
import { Captures } from './captures.mjs'

let dir, c
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'captures-'))
  c = new Captures(dir)
  await c.init()
})
after(() => rm(dir, { recursive: true, force: true }))

test('a patch during an upload loses neither the patch nor the chapter', async () => {
  await c.create({ id: 'river-road' })
  await Promise.all([
    c.beginChapter('river-road', { camera: 'front', name: 'a.mp4', bytes: 4 }),
    c.update('river-road', { world: 'w1', id: 'other', chapters: [] }),
    c.beginChapter('river-road', { camera: 'back', name: 'b.mp4', bytes: 4 }),
  ])
  const got = await c.get('river-road')
  assert.equal(got.world, 'w1')
  assert.equal(got.id, 'river-road')
  assert.equal(got.chapters.length, 2)
})

test('deleting a capture takes its footage and its half-sent files, and no other capture', async () => {
  await c.create({ id: 'other' })
  const mine = await c.beginChapter('river-road', { camera: 'front', name: 'a.mp4', bytes: 4 })
  await c.append(mine.upload, 0, Readable.from([Buffer.from('ab')]))
  const theirs = await c.beginChapter('other', { camera: 'front', name: 'a.mp4', bytes: 4 })
  await c.append(theirs.upload, 0, Readable.from([Buffer.from('abcd')]))
  await c.remove('river-road')
  assert.equal(await c.get('river-road'), null)
  assert.deepEqual(await readdir(c.uploads), [`${theirs.upload}.part`])
  assert.deepEqual((await c.list()).map((x) => x.id), ['other'])
  await assert.rejects(c.remove('river-road'), { status: 404 })
  await assert.rejects(c.remove('../sites'), { status: 404 })
})
