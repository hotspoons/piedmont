// Which world editor a probe talks to: the one that is NAMED, or none.
//
// These probes write programs, settings, catalog entries and tokens. They used to fall back to port
// 8780, which on a machine that serves the live editor is the live editor: on 2026-12-26 a probe run
// without its variable reached it. So there is no fallback. Start one of your own, on this machine only and
// with signing in switched off (a probe has no password), and name it:
//
//   PIEDMONT_EDITOR_AUTH=off node services/worldeditor/server.mjs --port 8791 --host 127.0.0.1 --data /tmp/probe-data
//   PIEDMONT_EDITOR=http://127.0.0.1:8791 node probes/<name>.mjs
const named = process.env.PIEDMONT_EDITOR
if (!named) {
  console.error('This probe changes what is in a world editor. Set PIEDMONT_EDITOR to a test editor, e.g. http://127.0.0.1:8791')
  process.exit(2)
}
export const EDITOR = named.replace(/\/+$/, '')
