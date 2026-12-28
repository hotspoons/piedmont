// Every route of this service, and the MCP tool that does the same job for an agent.
//
// THIS IS A GATE, NOT A NOTE. The server asks `declared()` before it answers anything under /api or
// /assetsvc, so a route that is not in this table does not work. That is what keeps the tools
// complete: whoever adds a route has to come here, and then has to name the tool that covers it or
// write down why an agent has no use for it. mcproutes.test.mjs runs every tool named here and fails
// when it does not really call its route.
//
// A row is [method, path, cover, who]:
//   { tool, args }    the tool, and arguments that make it take this route
//   { tool, inside }  the tool does the same work in this process, without the HTTP call
//   { why }           no tool, and the reason
// and after it WHO MAY TAKE THE ROUTE, one of the words of access.mjs. A row without one is refused to
// everybody, and the test beside this fails.
// `reads: true` marks a route that changes nothing although it is not a GET.
// In a path `:x` is one segment and a last `*` is the rest.

const BOX = { south: 39, west: -76.7, north: 39.02, east: -76.68 }
const SQUARE = [[39, -76.7], [39.02, -76.7], [39.02, -76.68]]

const SECRET = 'it stores or forgets a secret. A person does that in the editor; a key typed to an agent is a key in a transcript'
const MAP = 'it draws the editor’s map on the screen. An agent asks osm_roads, osm_coverage or place_search for what the map shows'
const TRANSPORT = 'it is the MCP connection itself'
const SIGNING = 'it signs a browser in or out; an agent has its token and no browser'
const PEOPLE = 'it says who may use the editor. An administrator decides that in person, not an agent on somebody’s behalf'
const DEPLOY = { worlds: ['w'], account: 'a', bucket: 'b' }

export const ROUTES = [
  /* ---- the service ---------------------------------------------------------------------------- */
  ['GET', '/api/health', { tool: 'editor_version', args: {} }, 'anyone'],
  ['GET', '/api/ready', { tool: 'editor_ready', args: {} }, 'user'],
  ['GET', '/api/config', { tool: 'editor_config', args: {} }, 'user'],
  ['GET', '/api/models', { tool: 'model_list', args: { live: true } }, 'user'],
  ['GET', '/api/settings', { tool: 'settings_get', args: {} }, 'user'],
  ['PUT', '/api/settings', { tool: 'settings_set', args: { values: { plain: 'x' } } }, 'admin'],
  ['ANY', '/api/rooms/*', { why: 'it carries the positions of people playing together, many times a second' }, 'user'],
  ['GET', '/api/rooms', { why: 'it carries the positions of people playing together, many times a second' }, 'user'],

  /* ---- signing in, and who may ------------------------------------------------------------------- */
  ['GET', '/api/auth', { why: SIGNING }, 'anyone'],
  ['POST', '/api/auth/login', { why: SIGNING }, 'anyone'],
  ['POST', '/api/auth/logout', { why: SIGNING }, 'anyone'],
  ['POST', '/api/auth/setup', { why: SIGNING }, 'anyone'],
  ['GET', '/api/auth/:provider/start', { why: SIGNING }, 'anyone'],
  ['GET', '/api/auth/:provider/callback', { why: SIGNING }, 'anyone'],
  ['POST', '/api/auth/password', { why: SECRET }, 'self'],
  ['GET', '/api/users', { why: PEOPLE }, 'person'],
  ['POST', '/api/users', { why: PEOPLE }, 'person'],
  ['PUT', '/api/users/:id', { why: PEOPLE }, 'person'],
  ['DELETE', '/api/users/:id', { why: PEOPLE }, 'person'],

  /* ---- map data -------------------------------------------------------------------------------- */
  ['GET', '/api/osm/roads', { tool: 'osm_roads', args: BOX }, 'user'],
  ['GET', '/api/osm/layers', { why: MAP }, 'user'],
  ['GET', '/api/osm/plan', { why: MAP }, 'user'],
  ['GET', '/api/osm/tile/*', { why: MAP }, 'user'],
  ['GET', '/api/osm/tile', { why: MAP }, 'user'],
  ['GET', '/api/osm/borders', { why: MAP }, 'user'],
  ['GET', '/api/osm/cities', { why: MAP }, 'user'],
  ['POST', '/api/osm/cache/purge-empty', { tool: 'osm_cache_clean', args: {} }, 'admin'],
  ['GET', '/api/osm/status', { tool: 'osm_status', args: {} }, 'user'],
  ['GET', '/api/osm/coverage', { tool: 'osm_coverage', args: {} }, 'user'],
  ['GET', '/api/osm/upstreams', { tool: 'osm_servers', args: {} }, 'user'],
  ['GET', '/api/osm/geofabrik', { tool: 'osm_regions', args: {} }, 'user'],
  ['GET', '/api/osm/geofabrik/region', { tool: 'osm_region', args: { region: 'us/virginia' } }, 'user'],
  ['POST', '/api/osm/imports', { tool: 'osm_import', args: { upstream: 'u', region: 'us/virginia' } }, 'admin'],
  ['POST', '/api/osm/builds', { tool: 'osm_build', args: { upstream: 'u', polygon: SQUARE } }, 'admin'],
  ['GET', '/api/flights', { why: 'it is the traffic in the sky of the game, asked for every half minute, and an agent has no use for it' }, 'user'],
  ['GET', '/api/osm/search', { tool: 'place_search', args: { q: 'x' } }, 'user'],

  /* ---- places and worlds ------------------------------------------------------------------------ */
  ['GET', '/api/places', { tool: 'place_list', args: {} }, 'user'],
  ['POST', '/api/places', { tool: 'place_add', args: { place: { name: 'x' } } }, 'user'],
  ['GET', '/api/places/:id', { tool: 'place_get', args: { id: 'x' } }, 'user'],
  ['PUT', '/api/places/:id', { tool: 'place_update', args: { id: 'x', patch: { name: 'y' } } }, 'user'],
  ['DELETE', '/api/places/:id', { tool: 'place_delete', args: { id: 'x' } }, 'user'],
  ['GET', '/api/worlds', { tool: 'world_list', args: {} }, 'user'],
  ['POST', '/api/worlds', { tool: 'world_create', args: { name: 'x', boundary: SQUARE } }, 'user'],
  ['POST', '/api/worlds/preview', { tool: 'world_preview', args: { boundary: SQUARE }, reads: true }, 'user'],
  ['GET', '/api/worlds/export', { tool: 'world_export', args: {} }, 'user'],
  ['POST', '/api/worlds/import', { tool: 'world_import', args: { bundle: {} } }, 'user'],
  ['GET', '/api/worlds/:slug', { tool: 'world_get', args: { slug: 'x' } }, 'user'],
  ['PUT', '/api/worlds/:slug', { tool: 'world_save', args: { slug: 'x', world: {} } }, 'user'],
  ['DELETE', '/api/worlds/:slug', { tool: 'world_delete', args: { slug: 'x' } }, 'user'],
  ['GET', '/api/sites/:slug/archive', { tool: 'site_export', args: { slug: 'x' } }, 'user'],
  ['POST', '/api/sites/import', { tool: 'site_import', args: { url: 'https://example.com/a.tgz' } }, 'admin'],

  /* ---- levels, programs, the placement catalog -------------------------------------------------- */
  ['GET', '/api/levels', { tool: 'level_list', args: {} }, 'player'],
  ['POST', '/api/levels', { tool: 'level_save', args: { id: 'new', level: {} } }, 'user'],
  ['POST', '/api/levels/validate', { tool: 'level_validate', args: { level: {} }, reads: true }, 'user'],
  ['GET', '/api/levels/:id', { tool: 'level_get', args: { id: 'x' } }, 'player'],
  ['PUT', '/api/levels/:id', { tool: 'level_save', args: { id: 'x', level: {} } }, 'user'],
  ['DELETE', '/api/levels/:id', { tool: 'level_delete', args: { id: 'x' } }, 'user'],
  ['GET', '/api/programs', { tool: 'program_list', args: {} }, 'user'],
  ['GET', '/api/programs/*', { tool: 'program_read', args: { path: 'a/b.ts' } }, 'player'],
  ['PUT', '/api/programs/*', { tool: 'program_write', args: { path: 'a/b.ts', source: '1' } }, 'user'],
  ['POST', '/api/programs/*', { tool: 'program_mkdir', args: { path: 'a' } }, 'user'],
  ['DELETE', '/api/programs/*', { tool: 'program_delete', args: { path: 'a/b.ts' } }, 'user'],
  ['GET', '/api/catalog', { tool: 'catalog_list', args: {} }, 'user'],
  ['POST', '/api/catalog', { tool: 'catalog_add', args: { entry: { id: 'x' } } }, 'admin'],
  ['DELETE', '/api/catalog/:id', { tool: 'catalog_delete', args: { id: 'x' } }, 'admin'],

  /* ---- runs -------------------------------------------------------------------------------------- */
  ['GET', '/api/runs', { tool: 'run_list', args: {} }, 'user'],
  ['DELETE', '/api/runs', { tool: 'run_clear', args: {} }, 'user'],
  ['POST', '/api/runs/bake', { tool: 'run_bake', args: { slug: 'x' } }, 'user'],
  ['POST', '/api/runs/refresh', { tool: 'run_refresh', args: { slug: 'x' } }, 'user'],
  ['POST', '/api/runs/logos', { tool: 'run_logos', args: { slug: 'x' } }, 'user'],
  ['GET', '/api/logos/:slug', { tool: 'logo_list', args: { world: 'x' } }, 'user'],
  ['PUT', '/api/logos/:id', { tool: 'logo_set', args: { brand: 'example.com', off: true } }, 'user'],
  ['POST', '/api/runs/publish', { tool: 'run_publish', args: { slug: 'x' } }, 'admin'],
  ['GET', '/api/runs/:id', { tool: 'run_get', args: { id: 'x' } }, 'user'],
  ['DELETE', '/api/runs/:id', { tool: 'run_delete', args: { id: 'x' } }, 'user'],
  ['GET', '/api/runs/:id/log', { tool: 'run_log', args: { id: 'x' } }, 'user'],
  ['POST', '/api/runs/:id/cancel', { tool: 'run_cancel', args: { id: 'x' } }, 'user'],

  /* ---- captures and splats ----------------------------------------------------------------------- */
  ['GET', '/api/captures', { tool: 'capture_list', args: {} }, 'user'],
  ['POST', '/api/captures', { tool: 'capture_create', args: { id: 'x' } }, 'user'],
  ['GET', '/api/captures/:id', { tool: 'capture_get', args: { id: 'x' } }, 'user'],
  ['PATCH', '/api/captures/:id', { tool: 'capture_update', args: { id: 'x', patch: { note: 'n' } } }, 'user'],
  ['DELETE', '/api/captures/:id', { tool: 'capture_delete', args: { id: 'x' } }, 'user'],
  ['POST', '/api/captures/:id/chapters', { tool: 'capture_upload', args: { capture: 'x', camera: 'front', name: 'a.mp4', bytes: 5 } }, 'user'],
  ['DELETE', '/api/captures/:id/chapters', { tool: 'capture_chapter_delete', args: { capture: 'x', camera: 'front', name: 'a.mp4' } }, 'user'],
  ['GET', '/api/uploads/limits', { tool: 'capture_upload', args: { capture: 'x', camera: 'front', name: 'a.mp4', bytes: 5 } }, 'user'],
  ['GET', '/api/uploads/:id', { tool: 'capture_upload_state', args: { upload: 'x' } }, 'user'],
  ['PUT', '/api/uploads/:id', { why: 'it carries the bytes of a video, which do not fit in a tool call. capture_upload says how to send them' }, 'user'],
  ['POST', '/api/uploads/:id/done', { tool: 'capture_upload_done', args: { capture: 'x', upload: 'u' } }, 'user'],
  ['GET', '/api/training/plan', { tool: 'splat_plan', args: {} }, 'user'],
  ['GET', '/api/training/gpus', { tool: 'splat_gpus', args: {} }, 'user'],
  ['POST', '/api/training/preview', { tool: 'splat_manifest', args: { capture: 'x' }, reads: true }, 'user'],
  ['GET', '/api/training/runs', { tool: 'splat_runs', args: {} }, 'user'],
  ['POST', '/api/training/runs', { tool: 'splat_start', args: { capture: 'x' } }, 'admin'],
  ['GET', '/api/training/runs/:id', { tool: 'splat_run', args: { id: 'x' } }, 'user'],
  ['DELETE', '/api/training/runs/:id', { tool: 'splat_delete', args: { id: 'x' } }, 'admin'],

  /* ---- Blender ------------------------------------------------------------------------------------ */
  ['GET', '/api/blender/status', { tool: 'blender_status', args: {} }, 'user'],
  ['POST', '/api/blender/bridge/start', { tool: 'blender_bridge', args: { action: 'start' } }, 'admin'],
  ['POST', '/api/blender/bridge/stop', { tool: 'blender_bridge', args: { action: 'stop' } }, 'admin'],
  ['GET', '/api/blender/outputs', { tool: 'blender_outputs', args: {} }, 'user'],
  ['GET', '/api/blender/outputs/:name', { tool: 'blender_view', args: { name: 'a.png' } }, 'user'],
  ['POST', '/api/blender/load', { tool: 'blender_load', args: { file: '/a.glb' } }, 'admin'],
  ['POST', '/api/blender/render', { tool: 'blender_render', args: {} }, 'admin'],
  ['POST', '/api/blender/export', { tool: 'blender_export', args: {} }, 'admin'],
  ['POST', '/api/blender/exec', { tool: 'blender_exec', args: { code: 'result = {}' } }, 'admin'],
  ['POST', '/api/blender/rig/vehicle', { tool: 'blender_rig_vehicle', args: { src: '/a.glb' } }, 'admin'],
  ['POST', '/api/blender/rig/character', { tool: 'blender_rig_character', args: { src: '/a.glb' } }, 'admin'],

  /* ---- the volume in git --------------------------------------------------------------------------- */
  ['GET', '/api/git', { tool: 'git_status', args: {} }, 'admin'],
  ['GET', '/api/git/scan', { tool: 'git_scan', args: {} }, 'admin'],
  ['POST', '/api/git/init', { tool: 'git_init', args: {} }, 'admin'],
  ['POST', '/api/git/commit', { tool: 'git_commit', args: { message: 'm' } }, 'admin'],
  ['POST', '/api/git/push', { tool: 'git_push', args: {} }, 'admin'],
  ['POST', '/api/git/pull', { tool: 'git_pull', args: {} }, 'admin'],
  ['PUT', '/api/git/credential', { why: SECRET }, 'person'],
  ['DELETE', '/api/git/credential', { why: SECRET }, 'person'],

  /* ---- agents and this connection -------------------------------------------------------------------- */
  ['GET', '/api/agent', { tool: 'agent_platform', args: {} }, 'user'],
  ['GET', '/api/agent/agents', { tool: 'agent_list', args: {} }, 'admin'],
  ['PUT', '/api/agent/credential', { why: SECRET }, 'person'],
  ['DELETE', '/api/agent/credential', { why: SECRET }, 'person'],
  ['GET', '/api/agent/mcp/config', { tool: 'editor_windows', args: {} }, 'user'],
  ['POST', '/api/agent/mcp/config', { why: SECRET }, 'person'],
  ['POST', '/api/agent/mcp/session', { why: 'it signs a browser in; an agent has no browser to sign in' }, 'user'],
  ['DELETE', '/api/agent/mcp/session', { why: 'it signs a browser out; an agent has no browser to sign out' }, 'user'],
  ['POST', '/api/agent/mcp/claim', { tool: 'editor_claim', args: { page: 'x' } }, 'window'],
  ['GET', '/api/agent/mcp', { why: TRANSPORT }, 'user'],
  ['POST', '/api/agent/mcp', { why: TRANSPORT }, 'agent'],

  /* ---- Cloudflare ------------------------------------------------------------------------------------- */
  ['GET', '/api/deploy/status', { tool: 'deploy_status', args: {} }, 'admin'],
  ['POST', '/api/deploy/token', { why: SECRET }, 'person'],
  ['DELETE', '/api/deploy/token', { why: SECRET }, 'person'],
  ['GET', '/api/deploy/cloudflare', { tool: 'deploy_cloudflare', args: {} }, 'admin'],
  ['POST', '/api/deploy/bucket', { tool: 'deploy_bucket_create', args: { account: 'a', name: 'abc' } }, 'admin'],
  ['POST', '/api/deploy/plan', { tool: 'deploy_plan', args: { worlds: ['w'] }, reads: true }, 'admin'],
  ['GET', '/api/deploy/history', { tool: 'deploy_history', args: {} }, 'admin'],
  ['DELETE', '/api/deploy/history/:id', { tool: 'deploy_delete', args: { id: 'x' } }, 'admin'],
  ['GET', '/api/deploy/revisions', { tool: 'deploy_revisions', args: { account: 'a', bucket: 'b' } }, 'admin'],
  ['POST', '/api/deploy/start', { tool: 'deploy_start', args: DEPLOY }, 'admin'],

  /* ---- the asset service, through the proxy -------------------------------------------------------------- */
  ['GET', '/assetsvc/health', { tool: 'asset_health', args: {} }, 'user'],
  ['GET', '/assetsvc/ready', { why: 'asset_health and asset_services say the same, and more' }, 'user'],
  ['GET', '/assetsvc/settings', { tool: 'asset_settings_get', args: {} }, 'user'],
  ['PUT', '/assetsvc/settings', { tool: 'asset_settings_set', args: { values: { plain: 'x' } } }, 'admin'],
  ['GET', '/assetsvc/models', { tool: 'asset_services', args: {} }, 'user'],
  ['GET', '/assetsvc/specs', { tool: 'spec_list', args: {} }, 'user'],
  ['GET', '/assetsvc/specs/:id', { tool: 'spec_get', args: { id: 'x' } }, 'user'],
  ['POST', '/assetsvc/specs/:id/candidates', { tool: 'spec_draw', args: { id: 'x' } }, 'user'],
  ['GET', '/assetsvc/jobs', { tool: 'asset_jobs', args: {} }, 'user'],
  ['GET', '/assetsvc/jobs/:id', { tool: 'asset_job', args: { job: 'x' } }, 'user'],
  ['GET', '/assetsvc/catalog', { tool: 'asset_list', args: {} }, 'player'],
  ['POST', '/assetsvc/catalog', { tool: 'asset_describe', args: { id: 'x' } }, 'user'],
  ['GET', '/assetsvc/catalog/:id', { tool: 'asset_get', args: { id: 'x' } }, 'player'],
  ['PUT', '/assetsvc/catalog/:id', { why: 'asset_describe does the same through POST /assetsvc/catalog' }, 'user'],
  ['POST', '/assetsvc/catalog/:id', { why: 'asset_describe does the same through POST /assetsvc/catalog' }, 'user'],
  ['DELETE', '/assetsvc/catalog/:id', { tool: 'asset_delete', args: { id: 'x' } }, 'user'],
  ['POST', '/assetsvc/catalog/:id/fork', { tool: 'asset_fork', args: { id: 'x', to: 'y' } }, 'user'],
  ['POST', '/assetsvc/catalog/:id/image', { tool: 'asset_draw', args: { id: 'x' } }, 'user'],
  ['POST', '/assetsvc/catalog/:id/mesh', { tool: 'asset_mesh', args: { id: 'x' } }, 'user'],
  ['POST', '/assetsvc/catalog/:id/choose', { tool: 'asset_choose', args: { id: 'x', view: 'a.png' } }, 'user'],
  ['DELETE', '/assetsvc/catalog/:id/views/:view', { tool: 'asset_view_delete', args: { id: 'x', view: 'a.png' } }, 'user'],
  ['PUT', '/assetsvc/catalog/:id/model/*', { tool: 'asset_import', args: { id: 'x', url: 'https://example.com/a.glb' } }, 'user'],
  ['PUT', '/assetsvc/catalog/:id/sound/*', { tool: 'asset_sound_import', args: { id: 'x', url: 'https://example.com/a.ogg', name: 'a.ogg' } }, 'user'],
  ['GET', '/assetsvc/catalog/:id/file/*', { tool: 'asset_view', args: { id: 'x', view: 'a.png' } }, 'player'],
  ...[['vehicles', 'vehicle'], ['vehicletypes', 'vehicle_type', { def: { vehicle: 1, id: 'x', name: 'X', extends: 'atv' } }], ['actors', 'actor'], ['weapons', 'weapon'], ['presets', 'preset'], ['traffic', 'traffic_set', { doc: { mix: [{ vehicle: 'v', weight: 1 }] } }]].flatMap(([kind, tool, more]) => [
    ['GET', `/assetsvc/${kind}`, { tool: `${tool}_list`, args: {} }, 'player'],
    ['PUT', `/assetsvc/${kind}/:id`, { tool: `${tool}_save`, args: more?.def ? more : { id: 'x', ...more } }, 'user'],
    ['DELETE', `/assetsvc/${kind}/:id`, { tool: `${tool}_delete`, args: { id: 'x' } }, 'user'],
  ]),
  ['GET', '/assetsvc/facades', { tool: 'building_class_list', args: {} }, 'player'],
  ['PUT', '/assetsvc/facades/:id', { tool: 'building_class_set', args: { id: 'house', metalness: 0.1 } }, 'user'],
  ['DELETE', '/assetsvc/facades/:id', { tool: 'building_class_set', args: { id: 'house', reset: true } }, 'user'],
  ['GET', '/assetsvc/materials', { tool: 'material_list', args: {} }, 'player'],
  ['PUT', '/assetsvc/materials/:id', { tool: 'material_update', args: { id: 'x', name: 'n' } }, 'user'],
  ['DELETE', '/assetsvc/materials/:id', { tool: 'material_delete', args: { id: 'x' } }, 'user'],
  ['GET', '/assetsvc/materials/:id/files', { tool: 'material_files', args: { id: 'x' } }, 'player'],
  ['GET', '/assetsvc/materials/:id/file/*', { tool: 'material_view', args: { id: 'x', file: 'draft/albedo.png' } }, 'player'],
  ['PUT', '/assetsvc/materials/:id/file/*', { tool: 'material_import', args: { id: 'x', url: 'https://example.com/a.jpg', file: 'albedo.jpg' } }, 'user'],
  ['POST', '/assetsvc/materials/:id/generate', { tool: 'material_generate', args: { id: 'x', prompt: 'p' } }, 'user'],
  ['GET', '/assetsvc/materials/:id/draft', { tool: 'material_draft', args: { id: 'x' } }, 'user'],
  ['DELETE', '/assetsvc/materials/:id/draft', { tool: 'material_discard', args: { id: 'x' } }, 'user'],
  ['POST', '/assetsvc/materials/:id/save', { tool: 'material_save', args: { id: 'x' } }, 'user'],
  ['POST', '/assetsvc/sync/push', { tool: 'asset_sync', args: { direction: 'push' } }, 'admin'],
  ['POST', '/assetsvc/sync/pull', { tool: 'asset_sync', args: { direction: 'pull' } }, 'admin'],
]

/**
 * What is not under /api or /assetsvc, and the two sockets. These are files and pages, most particular
 * first; `who` counts here as it does above. `/*` is the built app: the engine's own code, models and
 * sounds, the same for every installation, with nothing of this one in it.
 */
export const FILES = [
  ['PUT', '/sites/*', { tool: 'write_document', inside: 'writes the same authored document through the same store' }, 'user'],
  ['GET', '/sites/*', { tool: 'read_document', inside: 'reads the authored documents; site_roads, address_search and site_project read the baked ones. Rasters and tiles are for a renderer' }, 'player'],
  ['GET', '/levels/*', { why: 'where a published copy of the game keeps its levels; an agent asks level_get' }, 'player'],
  ['GET', '/assets/catalog.json', { tool: 'catalog_list', inside: 'the same document, from /api/catalog' }, 'player'],
  ['GET', '/', { why: 'the editor’s page' }, 'user'],
  ['GET', '/world.html', { why: 'the editor’s page' }, 'user'],
  ['GET', '/editor.html', { why: 'the place editor’s page' }, 'user'],
  ['GET', '/*', { why: 'the built app, and the models and textures it draws' }, 'anyone'],
]
export const SOCKETS = [
  ['GET', '/api/agent/bridge', { why: `${TRANSPORT}: the socket an editor window offers its tools on` }, 'window'],
  ['GET', '/api/agent/tunnel', { why: 'it relays the raw connection of the editor’s own Agent panel' }, 'admin'],
]

const shape = ([method, path, , who]) => ({ method, path, who, seg: path.split('/').filter(Boolean) })
const shapes = ROUTES.map(shape)
const files = FILES.map(shape)
const sockets = SOCKETS.map(shape)

/** The row for a request, or null when there is none. HEAD is asked as GET. */
function find(rows, method, pathname) {
  const m = method === 'HEAD' ? 'GET' : method
  const seg = pathname.split('/').filter(Boolean)
  const hit = (s) => {
    if (s.method !== 'ANY' && s.method !== m) return false
    const rest = s.seg.at(-1) === '*'
    if (rest ? seg.length < s.seg.length - (s.seg.length === 1 ? 1 : 0) : seg.length !== s.seg.length) return false
    return s.seg.every((p, i) => p === '*' || p[0] === ':' || p === seg[i])
  }
  // a path spelled out wins over one with a hole in it: /api/levels/validate is not a level
  const found = rows.filter(hit).sort((a, b) => a.path.split(/[:*]/).length - b.path.split(/[:*]/).length || b.seg.length - a.seg.length)
  return found[0] ?? null
}

/** The row's path for a request, or null when there is none. */
export const declared = (method, pathname) => find(shapes, method, pathname)?.path ?? null

/** The row, with its `who`: a route of either service, a socket, or a file. Null is no such thing. */
export function ruleFor(method, pathname, { upgrade = false } = {}) {
  if (upgrade) return find(sockets, method, pathname)
  return /^\/+(api|assetsvc)(\/|$)/.test(pathname) ? find(shapes, method, pathname) : find(files, method, pathname)
}
