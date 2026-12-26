// The world editor's MCP token, for a probe.
//
// The service gives it to nobody who does not have it already, so a probe reads it where an
// operator does: PIEDMONT_EDITOR_MCP_TOKEN, or the file on the editor's volume. PIEDMONT_EDITOR_DATA
// names that volume when it is not the repository's `data`.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The token, or null when this machine cannot see it. */
export function editorToken() {
  if (process.env.PIEDMONT_EDITOR_MCP_TOKEN) return process.env.PIEDMONT_EDITOR_MCP_TOKEN
  const file = path.join(process.env.PIEDMONT_EDITOR_DATA ?? path.join(REPO, 'data'), 'agent', 'mcp-token.json')
  try { return JSON.parse(readFileSync(file, 'utf8')).token ?? null } catch { return null }
}

/** Sign a Playwright browser context in to agent access, so its pages attach to the bridge. */
export async function signIn(context, origin, token = editorToken()) {
  if (!token) return false
  const r = await context.request.post(`${origin}/api/agent/mcp/session`, { data: { token } })
  return r.ok()
}
