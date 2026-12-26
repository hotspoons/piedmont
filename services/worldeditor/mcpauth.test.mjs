// The parts of the token that a booted server on one configuration cannot show.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { McpAuth, sameOrigin } from './mcpauth.mjs'

const URL0 = new URL('http://localhost/api/agent/mcp/config')
const auth = (env) => new McpAuth({ dataDir: mkdtempSync(path.join(tmpdir(), 'we-auth-')), env }).load()
const cookie = (a, req = { headers: {} }) => a.cookie(req).split(';')[0]

test('with the token switched off, tools are open and the token is still a secret', async () => {
  const a = await auth({ PIEDMONT_EDITOR_MCP_AUTH: 'off' })
  const stranger = { headers: {} }
  assert.equal(a.check(stranger, URL0).ok, true)
  assert.equal(a.checkPage(stranger, URL0).ok, true)
  assert.equal(a.authorised(stranger, URL0), false)
  assert.equal(a.describe(a.authorised(stranger, URL0)).token, null)
})

test('a token from the environment is named, not shown, and one editor’s cookie is not another’s', async () => {
  const a = await auth({ PIEDMONT_EDITOR_MCP_TOKEN: 'from-the-secret-0001' })
  const b = await auth({ PIEDMONT_EDITOR_MCP_TOKEN: 'from-the-secret-0002' })
  assert.deepEqual(a.describe(), { required: true, source: 'env', authorised: false, token: null, where: 'PIEDMONT_EDITOR_MCP_TOKEN' })
  await assert.rejects(a.set('another-token-entirely'), /change it there/)
  // two editors on one host share a cookie jar
  const jar = { headers: { cookie: `${cookie(a)}; ${cookie(b)}` } }
  assert.equal(a.authorised(jar, URL0), true)
  assert.equal(b.authorised(jar, URL0), true)
  assert.equal(b.authorised({ headers: { cookie: cookie(a) } }, URL0), false)
})

test('Secure over https, and the proxy’s host counts as our own', async () => {
  const a = await auth({})
  assert.match(a.cookie({ headers: { 'x-forwarded-proto': 'https' } }), /; Secure$/)
  assert.doesNotMatch(a.cookie({ headers: {} }), /Secure/)
  const page = (headers, env) => sameOrigin({ headers }, env)
  assert.equal(page({}), true)
  assert.equal(page({ origin: 'https://ed.example', host: '10.0.0.4:8780', 'x-forwarded-host': 'ed.example, inner' }), true)
  assert.equal(page({ origin: 'https://ed.example', host: '10.0.0.4:8780' }), false)
  assert.equal(page({ origin: 'https://ed.example', host: '10.0.0.4:8780' }, { PIEDMONT_EDITOR_PUBLIC_URL: 'https://ed.example' }), true)
})
