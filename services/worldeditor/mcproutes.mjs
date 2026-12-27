// Every route of this service, and the MCP tool that does the same job for an agent.
//
// THIS IS A GATE, NOT A NOTE. The server asks `declared()` before it answers anything under /api or
// /assetsvc, so a route that is not in this table does not work. That is what keeps the tools
// complete: whoever adds a route has to come here, and then has to name the tool that covers it or
// write down why an agent has no use for it. mcproutes.test.mjs runs every tool named here and fails
// when it does not really call its route.
//
// A row is [method, path, cover]:
//   { tool, args }    the tool, and arguments that make it take this route
//   { tool, inside }  the tool does the same work in this process, without the HTTP call
//   { why }           no tool, and the reason
// `reads: true` marks a route that changes nothing although it is not a GET.
// In a path `:x` is one segment and a last `*` is the rest.

const BOX = { south: 39, west: -76.7, north: 39.02, east: -76.68 }
const SQUARE = [[39, -76.7], [39.02, -76.7], [39.02, -76.68]]

const SECRET = 'it stores or forgets a secret. A person does that in the editor; a key typed to an agent is a key in a transcript'
const MAP = 'it draws the editor’s map on the screen. An agent asks osm_roads, osm_coverage or place_search for what the map shows'
const TRANSPORT = 'it is the MCP connection itself'
const DEPLOY = { worlds: ['w'], account: 'a', bucket: 'b' }

export const ROUTES = [
  /* ---- the service ---------------------------------------------------------------------------- */
  ['GET', '/api/health', { tool: 'editor_version', args: {} }],
  ['GET', '/api/ready', { tool: 'editor_ready', args: {} }],
  ['GET', '/api/config', { tool: 'editor_config', args: {} }],
  ['GET', '/api/models', { tool: 'model_list', args: { live: true } }],
  ['GET', '/api/settings', { tool: 'settings_get', args: {} }],
  ['PUT', '/api/settings', { tool: 'settings_set', args: { values: { plain: 'x' } } }],
  ['ANY', '/api/rooms/*', { why: 'it carries the positions of people playing together, many times a second' }],
  ['GET', '/api/rooms', { why: 'it carries the positions of people playing together, many times a second' }],

  /* ---- map data -------------------------------------------------------------------------------- */
  ['GET', '/api/osm/roads', { tool: 'osm_roads', args: BOX }],
  ['GET', '/api/osm/layers', { why: MAP }],
  ['GET', '/api/osm/plan', { why: MAP }],
  ['GET', '/api/osm/tile/*', { why: MAP }],
  ['GET', '/api/osm/tile', { why: MAP }],
  ['GET', '/api/osm/borders', { why: MAP }],
  ['GET', '/api/osm/cities', { why: MAP }],
  ['POST', '/api/osm/cache/purge-empty', { tool: 'osm_cache_clean', args: {} }],
  ['GET', '/api/osm/status', { tool: 'osm_status', args: {} }],
  ['GET', '/api/osm/coverage', { tool: 'osm_coverage', args: {} }],
  ['GET', '/api/osm/upstreams', { tool: 'osm_servers', args: {} }],
  ['GET', '/api/osm/geofabrik', { tool: 'osm_regions', args: {} }],
  ['GET', '/api/osm/geofabrik/region', { tool: 'osm_region', args: { region: 'us/virginia' } }],
  ['POST', '/api/osm/imports', { tool: 'osm_import', args: { upstream: 'u', region: 'us/virginia' } }],
  ['POST', '/api/osm/builds', { tool: 'osm_build', args: { upstream: 'u', polygon: SQUARE } }],
  ['GET', '/api/osm/search', { tool: 'place_search', args: { q: 'x' } }],

  /* ---- places and worlds ------------------------------------------------------------------------ */
  ['GET', '/api/places', { tool: 'place_list', args: {} }],
  ['POST', '/api/places', { tool: 'place_add', args: { place: { name: 'x' } } }],
  ['GET', '/api/places/:id', { tool: 'place_get', args: { id: 'x' } }],
  ['PUT', '/api/places/:id', { tool: 'place_update', args: { id: 'x', patch: { name: 'y' } } }],
  ['DELETE', '/api/places/:id', { tool: 'place_delete', args: { id: 'x' } }],
  ['GET', '/api/worlds', { tool: 'world_list', args: {} }],
  ['POST', '/api/worlds', { tool: 'world_create', args: { name: 'x', boundary: SQUARE } }],
  ['POST', '/api/worlds/preview', { tool: 'world_preview', args: { boundary: SQUARE }, reads: true }],
  ['GET', '/api/worlds/export', { tool: 'world_export', args: {} }],
  ['POST', '/api/worlds/import', { tool: 'world_import', args: { bundle: {} } }],
  ['GET', '/api/worlds/:slug', { tool: 'world_get', args: { slug: 'x' } }],
  ['PUT', '/api/worlds/:slug', { tool: 'world_save', args: { slug: 'x', world: {} } }],
  ['DELETE', '/api/worlds/:slug', { tool: 'world_delete', args: { slug: 'x' } }],
  ['GET', '/api/sites/:slug/archive', { tool: 'site_export', args: { slug: 'x' } }],
  ['POST', '/api/sites/import', { tool: 'site_import', args: { url: 'https://example.com/a.tgz' } }],

  /* ---- levels, programs, the placement catalog -------------------------------------------------- */
  ['GET', '/api/levels', { tool: 'level_list', args: {} }],
  ['POST', '/api/levels', { tool: 'level_save', args: { id: 'new', level: {} } }],
  ['POST', '/api/levels/validate', { tool: 'level_validate', args: { level: {} }, reads: true }],
  ['GET', '/api/levels/:id', { tool: 'level_get', args: { id: 'x' } }],
  ['PUT', '/api/levels/:id', { tool: 'level_save', args: { id: 'x', level: {} } }],
  ['DELETE', '/api/levels/:id', { tool: 'level_delete', args: { id: 'x' } }],
  ['GET', '/api/programs', { tool: 'program_list', args: {} }],
  ['GET', '/api/programs/*', { tool: 'program_read', args: { path: 'a/b.ts' } }],
  ['PUT', '/api/programs/*', { tool: 'program_write', args: { path: 'a/b.ts', source: '1' } }],
  ['POST', '/api/programs/*', { tool: 'program_mkdir', args: { path: 'a' } }],
  ['DELETE', '/api/programs/*', { tool: 'program_delete', args: { path: 'a/b.ts' } }],
  ['GET', '/api/catalog', { tool: 'catalog_list', args: {} }],
  ['POST', '/api/catalog', { tool: 'catalog_add', args: { entry: { id: 'x' } } }],
  ['DELETE', '/api/catalog/:id', { tool: 'catalog_delete', args: { id: 'x' } }],

  /* ---- runs -------------------------------------------------------------------------------------- */
  ['GET', '/api/runs', { tool: 'run_list', args: {} }],
  ['DELETE', '/api/runs', { tool: 'run_clear', args: {} }],
  ['POST', '/api/runs/bake', { tool: 'run_bake', args: { slug: 'x' } }],
  ['POST', '/api/runs/refresh', { tool: 'run_refresh', args: { slug: 'x' } }],
  ['POST', '/api/runs/logos', { tool: 'run_logos', args: { slug: 'x' } }],
  ['GET', '/api/logos/:slug', { tool: 'logo_list', args: { world: 'x' } }],
  ['PUT', '/api/logos/:id', { tool: 'logo_set', args: { brand: 'example.com', off: true } }],
  ['POST', '/api/runs/publish', { tool: 'run_publish', args: { slug: 'x' } }],
  ['GET', '/api/runs/:id', { tool: 'run_get', args: { id: 'x' } }],
  ['DELETE', '/api/runs/:id', { tool: 'run_delete', args: { id: 'x' } }],
  ['GET', '/api/runs/:id/log', { tool: 'run_log', args: { id: 'x' } }],
  ['POST', '/api/runs/:id/cancel', { tool: 'run_cancel', args: { id: 'x' } }],

  /* ---- captures and splats ----------------------------------------------------------------------- */
  ['GET', '/api/captures', { tool: 'capture_list', args: {} }],
  ['POST', '/api/captures', { tool: 'capture_create', args: { id: 'x' } }],
  ['GET', '/api/captures/:id', { tool: 'capture_get', args: { id: 'x' } }],
  ['PATCH', '/api/captures/:id', { tool: 'capture_update', args: { id: 'x', patch: { note: 'n' } } }],
  ['DELETE', '/api/captures/:id', { tool: 'capture_delete', args: { id: 'x' } }],
  ['POST', '/api/captures/:id/chapters', { tool: 'capture_upload', args: { capture: 'x', camera: 'front', name: 'a.mp4', bytes: 5 } }],
  ['DELETE', '/api/captures/:id/chapters', { tool: 'capture_chapter_delete', args: { capture: 'x', camera: 'front', name: 'a.mp4' } }],
  ['GET', '/api/uploads/limits', { tool: 'capture_upload', args: { capture: 'x', camera: 'front', name: 'a.mp4', bytes: 5 } }],
  ['GET', '/api/uploads/:id', { tool: 'capture_upload_state', args: { upload: 'x' } }],
  ['PUT', '/api/uploads/:id', { why: 'it carries the bytes of a video, which do not fit in a tool call. capture_upload says how to send them' }],
  ['POST', '/api/uploads/:id/done', { tool: 'capture_upload_done', args: { capture: 'x', upload: 'u' } }],
  ['GET', '/api/training/plan', { tool: 'splat_plan', args: {} }],
  ['GET', '/api/training/gpus', { tool: 'splat_gpus', args: {} }],
  ['POST', '/api/training/preview', { tool: 'splat_manifest', args: { capture: 'x' }, reads: true }],
  ['GET', '/api/training/runs', { tool: 'splat_runs', args: {} }],
  ['POST', '/api/training/runs', { tool: 'splat_start', args: { capture: 'x' } }],
  ['GET', '/api/training/runs/:id', { tool: 'splat_run', args: { id: 'x' } }],
  ['DELETE', '/api/training/runs/:id', { tool: 'splat_delete', args: { id: 'x' } }],

  /* ---- Blender ------------------------------------------------------------------------------------ */
  ['GET', '/api/blender/status', { tool: 'blender_status', args: {} }],
  ['POST', '/api/blender/bridge/start', { tool: 'blender_bridge', args: { action: 'start' } }],
  ['POST', '/api/blender/bridge/stop', { tool: 'blender_bridge', args: { action: 'stop' } }],
  ['GET', '/api/blender/outputs', { tool: 'blender_outputs', args: {} }],
  ['GET', '/api/blender/outputs/:name', { tool: 'blender_view', args: { name: 'a.png' } }],
  ['POST', '/api/blender/load', { tool: 'blender_load', args: { file: '/a.glb' } }],
  ['POST', '/api/blender/render', { tool: 'blender_render', args: {} }],
  ['POST', '/api/blender/export', { tool: 'blender_export', args: {} }],
  ['POST', '/api/blender/exec', { tool: 'blender_exec', args: { code: 'result = {}' } }],
  ['POST', '/api/blender/rig/vehicle', { tool: 'blender_rig_vehicle', args: { src: '/a.glb' } }],
  ['POST', '/api/blender/rig/character', { tool: 'blender_rig_character', args: { src: '/a.glb' } }],

  /* ---- the volume in git --------------------------------------------------------------------------- */
  ['GET', '/api/git', { tool: 'git_status', args: {} }],
  ['GET', '/api/git/scan', { tool: 'git_scan', args: {} }],
  ['POST', '/api/git/init', { tool: 'git_init', args: {} }],
  ['POST', '/api/git/commit', { tool: 'git_commit', args: { message: 'm' } }],
  ['POST', '/api/git/push', { tool: 'git_push', args: {} }],
  ['POST', '/api/git/pull', { tool: 'git_pull', args: {} }],
  ['PUT', '/api/git/credential', { why: SECRET }],
  ['DELETE', '/api/git/credential', { why: SECRET }],

  /* ---- agents and this connection -------------------------------------------------------------------- */
  ['GET', '/api/agent', { tool: 'agent_platform', args: {} }],
  ['GET', '/api/agent/agents', { tool: 'agent_list', args: {} }],
  ['PUT', '/api/agent/credential', { why: SECRET }],
  ['DELETE', '/api/agent/credential', { why: SECRET }],
  ['GET', '/api/agent/mcp/config', { tool: 'editor_windows', args: {} }],
  ['POST', '/api/agent/mcp/config', { why: SECRET }],
  ['POST', '/api/agent/mcp/session', { why: 'it signs a browser in; an agent has no browser to sign in' }],
  ['DELETE', '/api/agent/mcp/session', { why: 'it signs a browser out; an agent has no browser to sign out' }],
  ['POST', '/api/agent/mcp/claim', { tool: 'editor_claim', args: { page: 'x' } }],
  ['GET', '/api/agent/mcp', { why: TRANSPORT }],
  ['POST', '/api/agent/mcp', { why: TRANSPORT }],

  /* ---- Cloudflare ------------------------------------------------------------------------------------- */
  ['GET', '/api/deploy/status', { tool: 'deploy_status', args: {} }],
  ['POST', '/api/deploy/token', { why: SECRET }],
  ['DELETE', '/api/deploy/token', { why: SECRET }],
  ['GET', '/api/deploy/cloudflare', { tool: 'deploy_cloudflare', args: {} }],
  ['POST', '/api/deploy/bucket', { tool: 'deploy_bucket_create', args: { account: 'a', name: 'abc' } }],
  ['POST', '/api/deploy/plan', { tool: 'deploy_plan', args: { worlds: ['w'] }, reads: true }],
  ['GET', '/api/deploy/history', { tool: 'deploy_history', args: {} }],
  ['DELETE', '/api/deploy/history/:id', { tool: 'deploy_delete', args: { id: 'x' } }],
  ['GET', '/api/deploy/revisions', { tool: 'deploy_revisions', args: { account: 'a', bucket: 'b' } }],
  ['POST', '/api/deploy/start', { tool: 'deploy_start', args: DEPLOY }],

  /* ---- the asset service, through the proxy -------------------------------------------------------------- */
  ['GET', '/assetsvc/health', { tool: 'asset_health', args: {} }],
  ['GET', '/assetsvc/ready', { why: 'asset_health and asset_services say the same, and more' }],
  ['GET', '/assetsvc/settings', { tool: 'asset_settings_get', args: {} }],
  ['PUT', '/assetsvc/settings', { tool: 'asset_settings_set', args: { values: { plain: 'x' } } }],
  ['GET', '/assetsvc/models', { tool: 'asset_services', args: {} }],
  ['GET', '/assetsvc/specs', { tool: 'spec_list', args: {} }],
  ['GET', '/assetsvc/specs/:id', { tool: 'spec_get', args: { id: 'x' } }],
  ['POST', '/assetsvc/specs/:id/candidates', { tool: 'spec_draw', args: { id: 'x' } }],
  ['GET', '/assetsvc/jobs', { tool: 'asset_jobs', args: {} }],
  ['GET', '/assetsvc/jobs/:id', { tool: 'asset_job', args: { job: 'x' } }],
  ['GET', '/assetsvc/catalog', { tool: 'asset_list', args: {} }],
  ['POST', '/assetsvc/catalog', { tool: 'asset_describe', args: { id: 'x' } }],
  ['GET', '/assetsvc/catalog/:id', { tool: 'asset_get', args: { id: 'x' } }],
  ['PUT', '/assetsvc/catalog/:id', { why: 'asset_describe does the same through POST /assetsvc/catalog' }],
  ['POST', '/assetsvc/catalog/:id', { why: 'asset_describe does the same through POST /assetsvc/catalog' }],
  ['DELETE', '/assetsvc/catalog/:id', { tool: 'asset_delete', args: { id: 'x' } }],
  ['POST', '/assetsvc/catalog/:id/fork', { tool: 'asset_fork', args: { id: 'x', to: 'y' } }],
  ['POST', '/assetsvc/catalog/:id/image', { tool: 'asset_draw', args: { id: 'x' } }],
  ['POST', '/assetsvc/catalog/:id/mesh', { tool: 'asset_mesh', args: { id: 'x' } }],
  ['POST', '/assetsvc/catalog/:id/choose', { tool: 'asset_choose', args: { id: 'x', view: 'a.png' } }],
  ['DELETE', '/assetsvc/catalog/:id/views/:view', { tool: 'asset_view_delete', args: { id: 'x', view: 'a.png' } }],
  ['PUT', '/assetsvc/catalog/:id/model/*', { tool: 'asset_import', args: { id: 'x', url: 'https://example.com/a.glb' } }],
  ['PUT', '/assetsvc/catalog/:id/sound/*', { tool: 'asset_sound_import', args: { id: 'x', url: 'https://example.com/a.ogg', name: 'a.ogg' } }],
  ['GET', '/assetsvc/catalog/:id/file/*', { tool: 'asset_view', args: { id: 'x', view: 'a.png' } }],
  ...[['vehicles', 'vehicle'], ['actors', 'actor'], ['weapons', 'weapon'], ['presets', 'preset'], ['traffic', 'traffic_set', { doc: { mix: [{ vehicle: 'v', weight: 1 }] } }]].flatMap(([kind, tool, more]) => [
    ['GET', `/assetsvc/${kind}`, { tool: `${tool}_list`, args: {} }],
    ['PUT', `/assetsvc/${kind}/:id`, { tool: `${tool}_save`, args: { id: 'x', ...more } }],
    ['DELETE', `/assetsvc/${kind}/:id`, { tool: `${tool}_delete`, args: { id: 'x' } }],
  ]),
  ['GET', '/assetsvc/facades', { tool: 'building_class_list', args: {} }],
  ['PUT', '/assetsvc/facades/:id', { tool: 'building_class_set', args: { id: 'house', metalness: 0.1 } }],
  ['DELETE', '/assetsvc/facades/:id', { tool: 'building_class_set', args: { id: 'house', reset: true } }],
  ['GET', '/assetsvc/materials', { tool: 'material_list', args: {} }],
  ['PUT', '/assetsvc/materials/:id', { tool: 'material_update', args: { id: 'x', name: 'n' } }],
  ['DELETE', '/assetsvc/materials/:id', { tool: 'material_delete', args: { id: 'x' } }],
  ['GET', '/assetsvc/materials/:id/files', { tool: 'material_files', args: { id: 'x' } }],
  ['GET', '/assetsvc/materials/:id/file/*', { tool: 'material_view', args: { id: 'x', file: 'draft/albedo.png' } }],
  ['PUT', '/assetsvc/materials/:id/file/*', { tool: 'material_import', args: { id: 'x', url: 'https://example.com/a.jpg', file: 'albedo.jpg' } }],
  ['POST', '/assetsvc/materials/:id/generate', { tool: 'material_generate', args: { id: 'x', prompt: 'p' } }],
  ['GET', '/assetsvc/materials/:id/draft', { tool: 'material_draft', args: { id: 'x' } }],
  ['DELETE', '/assetsvc/materials/:id/draft', { tool: 'material_discard', args: { id: 'x' } }],
  ['POST', '/assetsvc/materials/:id/save', { tool: 'material_save', args: { id: 'x' } }],
  ['POST', '/assetsvc/sync/push', { tool: 'asset_sync', args: { direction: 'push' } }],
  ['POST', '/assetsvc/sync/pull', { tool: 'asset_sync', args: { direction: 'pull' } }],
]

/**
 * What is not under /api or /assetsvc, for the record: the server does not ask `declared()` for
 * these, because everything here is a file.
 */
export const FILES = [
  ['PUT', '/sites/:slug/:doc', { tool: 'write_document', inside: 'writes the same authored document through the same store' }],
  ['GET', '/sites/*', { tool: 'read_document', inside: 'reads the authored documents; site_roads, address_search and site_project read the baked ones. Rasters and tiles are for a renderer' }],
  ['GET', '/assets/catalog.json', { tool: 'catalog_list', inside: 'the same document, from /api/catalog' }],
  ['GET', '/*', { why: 'the built app, and the models and textures it draws' }],
  ['GET', '/api/agent/bridge', { why: `${TRANSPORT}: the socket an editor window offers its tools on` }],
  ['GET', '/api/agent/tunnel', { why: 'it relays the raw connection of the editor’s own Agent panel' }],
]

const shapes = ROUTES.map(([method, path]) => ({ method, path, seg: path.split('/').filter(Boolean) }))

/** The row's path for a request, or null when there is none. HEAD is asked as GET. */
export function declared(method, pathname) {
  const m = method === 'HEAD' ? 'GET' : method
  const seg = pathname.split('/').filter(Boolean)
  const hit = (s) => {
    if (s.method !== 'ANY' && s.method !== m) return false
    const rest = s.seg.at(-1) === '*'
    if (rest ? seg.length < s.seg.length : seg.length !== s.seg.length) return false
    return s.seg.every((p, i) => p === '*' || p[0] === ':' || p === seg[i])
  }
  // a path spelled out wins over one with a hole in it: /api/levels/validate is not a level
  const found = shapes.filter(hit).sort((a, b) => a.path.split(/[:*]/).length - b.path.split(/[:*]/).length)
  return found[0]?.path ?? null
}
