// What somebody decides about a brand's logo by hand, and what a world's signs are told.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { AUTHORED } from './gitrepo.mjs'
import { Logos } from './logos.mjs'
import { Runs } from './runs.mjs'
import { Settings } from './settings.mjs'
import { Store } from './store.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const inDir = async (f) => { const root = await mkdtemp(path.join(tmpdir(), 'logos-')); try { await f(root) } finally { await rm(root, { recursive: true, force: true }) } }

test('a brand is switched off, given a picture, and set back, and the old picture goes', () => inDir(async (root) => {
  const l = new Logos(root), saved = async () => JSON.parse(await readFile(path.join(root, 'logos', 'choices.json'), 'utf8')).brands
  await l.set('acme.com', { off: true })
  assert.deepEqual(await saved(), { 'acme.com': { off: true } })
  await l.set('acme.com', { picture: `data:image/png;base64,${PNG.toString('base64')}` })
  assert.deepEqual(await saved(), { 'acme.com': { file: 'acme.com.png' } })
  assert.deepEqual(await readFile(path.join(root, 'logos', 'acme.com.png')), PNG)
  await l.set('acme.com', { picture: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') })
  assert.deepEqual((await readdir(path.join(root, 'logos'))).sort(), ['acme.com.svg', 'choices.json'])
  await l.set('acme.com', {})
  assert.deepEqual([await saved(), await readdir(path.join(root, 'logos'))], [{}, ['choices.json']])
}))

test('two choices at once are both kept', () => inDir(async (root) => {
  const l = new Logos(root)
  await Promise.all(['a.com', 'b.com', 'c.com'].map((d) => l.set(d, { off: true })))
  assert.deepEqual(Object.keys(await l.choices()).sort(), ['a.com', 'b.com', 'c.com'])
}))

test('a name that is no domain and a file that is no picture are refused', () => inDir(async (root) => {
  const l = new Logos(root)
  for (const d of ['../../etc', 'a', 'a.com/..', '__proto__', '']) await assert.rejects(l.set(d, { off: true }), (e) => e.status === 400)
  for (const p of ['<html></html>', 'GIF89a', '<!-- <svg> --><script>']) await assert.rejects(l.set('a.com', { picture: Buffer.from(p).toString('base64') }), (e) => e.status === 400)
  await assert.rejects(l.list('../x'), (e) => e.status === 400)
}))

test('a world says where each logo came from; one baked before that was all logo.dev', () => inDir(async (root) => {
  const web = path.join(root, 'sites', 'w', 'web')
  await mkdir(web, { recursive: true })
  const at = [0, 0, 9, 9], back = [0, 0, 0]
  await writeFile(path.join(web, 'logos.json'), JSON.stringify({ v: 1, rev: 'r', file: 'logos.webp', size: [9, 9], logos: [{ id: 'a.com', name: 'A', from: 'commons', page: 'https://commons.wikimedia.org/x', licence: 'CC BY 4.0', author: 'Ann', at, back }, { id: 'b.com', at, back }], places: [[0, 0, 'A', 0], [1, 1, 'A', 0], [2, 2, 'B', 1]] }))
  const d = await new Logos(root).list('w')
  assert.deepEqual(d.brands.map((b) => [b.name, b.from, b.licence, b.signs]), [['A', 'commons', 'CC BY 4.0', 2], ['b.com', 'logo.dev', null, 1]])
  assert.deepEqual((await new Logos(root).list('none')).brands, [])
}))

test('a choice is authored work, and the sources reach the bake without a key', () => inDir(async (root) => {
  assert.ok(AUTHORED.includes('logos/'))
  const store = new Store(root)
  await store.init()
  await mkdir(path.join(root, 'sites', 'w', 'web'), { recursive: true })
  await writeFile(path.join(root, 'sites', 'w', 'manifest.json'), '{}')
  const settings = await new Settings(root, {}).load()
  await settings.set({ 'logos.sources': 'website,commons,logo.dev' })
  await assert.rejects(settings.set({ 'logos.sources': 'google' }))
  const runs = new Runs(store, { available: false }, { force: 'local', python: '/usr/bin/env', cwd: root, logos: () => ({ sources: settings.get('logos.sources'), sites: settings.value('logos.sites'), key: '', max: 50 }) })
  const python = path.join(root, 'python')
  await writeFile(python, '#!/bin/sh\nshift 2\necho "RAN $* $PIEDMONT_LOGO_SOURCES $PIEDMONT_LOGO_SITES_MAX"\n', { mode: 0o755 })
  runs.cfg.python = python
  const run = await runs.logos('w')
  while (!/done|failed/.test((await runs.get(run.id)).state)) await new Promise((r) => setTimeout(r, 20))
  assert.match(await readFile(store.logFile(run.id), 'utf8'), /RAN logos w website,commons,logo\.dev 600/)
  await assert.rejects(runs.logos('never-baked'), (e) => e.status === 404)
}))
