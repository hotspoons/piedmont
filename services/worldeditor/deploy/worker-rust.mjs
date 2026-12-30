// The Rust game online: the page and its maps are this Worker's static files.
//
// `services/worldeditor/deploy-rust.mjs` uploads this as the Worker's one module. Cloudflare answers whatever is a static
// file (the page, robots.txt, the list of maps, each map's index.json, and the files of a map that is not in R2) by itself:
// that is free, and this is not even started. What this answers counts, and says so (x-answered-by). Here comes only what is
// no such file:
//   /sites/<map>/web/by/3f/3f09….pack   a file of a map, named by what is in it (rust/tools/name-files.py). It never
//                                       changes, so a browser and Cloudflare's edge keep it for good; the bucket, if there is one, has it
//                                       under <PREFIX>/by/…, once for all maps
//   /sites/<map>/courses.json and such  what people may put beside a map: "nothing", when it is not there
//   anything else                       is not there, and says so
// It only reads. Every answer tells search engines to stay away, as the static files do (HEADERS in deploy-rust.mjs).

const FILE = /^\/sites\/[\w-]+\/web\/(by\/[0-9a-f]{2}\/[0-9a-f]{24}\.[a-z0-9]{2,5})$/
const BESIDE = /^\/sites\/[\w-]+\/(courses|stunts|points|zones)\.json$/

const COMMON = { 'x-answered-by': 'script', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin' }

const plain = (status, text) => new Response(text, { status, headers: { ...COMMON, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })

export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(405, 'This only reads.\n')
    const url = new URL(req.url)
    if (BESIDE.test(url.pathname)) return new Response(null, { status: 204, headers: { ...COMMON, 'cache-control': 'public, max-age=300' } })
    const key = FILE.exec(url.pathname)?.[1]
    if (!key || !env.DATA) return plain(404, 'Not here.\n')
    // (without what follows a `?`, so that nobody can have the bucket read again and again for one file)
    const cache = caches.default, at = new Request(`${url.origin}/${key}`)
    let res = await cache.match(at)
    if (!res) {
      const got = await env.DATA.get(`${env.PREFIX}/${key}`)
      if (!got) return plain(404, 'Not here.\n')
      const headers = new Headers(COMMON)
      got.writeHttpMetadata(headers)
      headers.set('etag', got.httpEtag)
      headers.set('cache-control', 'public, max-age=31536000, immutable')
      res = new Response(got.body, { headers })
      ctx.waitUntil(cache.put(at, res.clone()))
    }
    return req.method === 'HEAD' ? new Response(null, res) : res
  },
}
