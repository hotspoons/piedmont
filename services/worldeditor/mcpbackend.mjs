// The rest of the back end, as MCP tools: everything a person can do in the editor's panels that
// mcptools.mjs did not already offer. Git, settings, captures, map data, the builds, the parts of
// the asset library that delete or upload, and the housekeeping of runs.
//
// EVERY ONE IS A CALL TO THE ROUTE THE PANEL CALLS, for the reasons at the top of mcptools.mjs. What
// covers what is written down in mcproutes.mjs and tested there, so a route cannot be added without
// a tool or a stated reason for not having one.
//
// THREE RULES.
//   A secret goes in and never out, and it does not go in through here either: a key typed to an
//   agent is a key in a transcript. The tools say whether one is set and send the person to Settings.
//   What destroys, publishes or overwrites asks first (mcpargs.mjs `asks`).
//   A file comes from a public https url or from this editor's own Blender outputs, since a tool
//   call cannot carry the bytes.
import { asks } from './mcpargs.mjs'

const enc = encodeURIComponent
const query = (o) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== false) q.set(k, v === true ? '1' : String(v))
  const s = q.toString()
  return s ? `?${s}` : ''
}
/** what was given, without the holes */
const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

/** the settings patch, minus what must not be set from a transcript */
function safePatch(values, described) {
  const secret = described.filter((s) => s.kind === 'secret' && s.key in values).map((s) => s.key)
  if (secret.length) throw new Error(`${secret.join(', ')} is a secret. A person sets it in the editor, under Settings; it is not taken from a tool call.`)
  const have = new Set(described.map((s) => s.key))
  const unknown = Object.keys(values).filter((k) => !have.has(k))
  if (unknown.length) throw new Error(`there is no setting ${unknown.join(', ')}. The settings are ${[...have].join(', ')}.`)
  if (!Object.keys(values).length) throw new Error('values is empty: give { "<key>": "<value>" }, or null for a key to put it back')
  return values
}

/**
 * @param {{
 *   T: Function, str: Function, num: Function, bool: Function, obj: Function, POINTS: Function, pointOf: Function,
 *   get: Function, post: Function, put: Function, del: Function, apiFetch: Function,
 *   fetchBytes?: (url: string, cap: number) => Promise<Buffer>,
 * }} k
 */
export function backendTools({ T, str, num, bool, obj, POINTS, pointOf, get, post, put, del, apiFetch, fetchBytes }) {
  /** an https url, or a file Blender made here */
  const bytesFrom = async (a, cap) => {
    if (!!a.url === !!a.blender_output) throw new Error('give one of url or blender_output')
    if (a.blender_output) return (await apiFetch('GET', `/api/blender/outputs/${enc(a.blender_output)}`, undefined, { raw: true })).buffer
    if (!fetchBytes) throw new Error('this service cannot fetch a url for a tool')
    return fetchBytes(a.url, cap)
  }
  const FROM = { url: str('a public https url of the file'), blender_output: str('instead of url: a file name from blender_outputs') }
  const picture = async (path, what) => {
    const r = await apiFetch('GET', path, undefined, { raw: true })
    const type = r.contentType?.split(';')[0] || 'application/octet-stream'
    if (!type.startsWith('image/')) return { what, contentType: type, bytes: r.buffer.length, note: 'this is not a picture, so there is nothing to look at' }
    return { __mcp: 'content', content: [{ type: 'image', data: r.buffer.toString('base64'), mimeType: type }, { type: 'text', text: `${what} · ${r.buffer.length} bytes` }] }
  }
  /** one record out of a list route */
  const one = (kind, single, list) => async (a) => {
    const r = await get(`/assetsvc/${kind}`)
    const b = (r[kind] ?? []).find((x) => x.id === a.id)
    if (!b) throw new Error(`no ${single} "${a.id}": ${list} has them`)
    return b
  }

  const builds = [
    ['actors', 'actor', 'A character: a catalog model with how it moves, fights and sounds. A level or a program names it by id.'],
    ['weapons', 'weapon', 'A weapon: a catalog model with its damage, rate, spread and sounds. An actor or a car carries it by id.'],
    ['presets', 'preset', 'A build preset: a saved set of numbers a vehicle, actor or weapon can start from.'],
  ].flatMap(([kind, single, what]) => [
    T(`${single}_list`, `Every ${single} build. ${what}`, {}, [], () => get(`/assetsvc/${kind}`)),
    T(`${single}_get`, `One ${single} build in full.`, { id: str(`from ${single}_list`) }, ['id'], one(kind, single, `${single}_list`)),
    T(
      `${single}_save`,
      `Create or update a ${single} build. MERGED: a field you leave out keeps its value. ${what} Read one with ${single}_get to see the shape of doc.`,
      { id: str('lowercase, digits, dashes'), name: str('what people see'), ...(kind === 'presets' ? { for: str('what it is a preset of: vehicle, actor or weapon') } : { asset: str('catalog id of the model, from asset_list'), preset: str('the preset it started from') }), notes: str('free text'), doc: obj('the numbers') },
      ['id'],
      ({ id, ...patch }) => put(`/assetsvc/${kind}/${enc(id)}`, patch),
    ),
    asks(
      T(`${single}_delete`, `Delete a ${single} build. The catalog model stays.`, { id: str(`from ${single}_list`) }, ['id'], (a) => del(`/assetsvc/${kind}/${enc(a.id)}`)),
      (a) => `delete the ${single} "${a.id}"; whatever names it falls back to a default`,
      { look: one(kind, single, `${single}_list`) },
    ),
  ])

  return [
    ...builds,

    /* ---- map data --------------------------------------------------------------------------- */
    T(
      'osm_roads',
      'The drivable roads in a box, from the map servers: names, numbers and classes. For choosing the main road of a world before baking. The box is at most about 28 x 30 km.',
      { south: num('latitude'), west: num('longitude'), north: num('latitude'), east: num('longitude'), refresh: bool('ask the map servers again instead of the cache') },
      ['south', 'west', 'north', 'east'],
      async (a) => {
        const r = await get(`/api/osm/roads${query(a)}`)
        const by = new Map()
        for (const w of r.ways ?? []) {
          const t = w.tags ?? w
          const key = t.name ?? t.ref
          if (!key) continue
          const e = by.get(key) ?? { name: t.name ?? null, ref: t.ref ?? null, highway: t.highway ?? null, ways: 0 }
          e.ways++
          by.set(key, e)
        }
        return { cache: r.cache ?? null, ways: (r.ways ?? []).length, roads: [...by.values()].sort((x, y) => y.ways - x.ways).slice(0, 200) }
      },
    ),
    T('osm_status', 'Every map server in the order they are asked, with what each answered just now. Call it when a map or a bake is missing its roads.', {}, [], () => get('/api/osm/status')),
    T('osm_servers', 'Each configured map server: whether it answers, and how old its data is.', {}, [], () => get('/api/osm/upstreams')),
    T('osm_region', 'One Geofabrik region: how big its download is, and which map servers already hold it. Look here before osm_import.', { region: str('an id from osm_regions, e.g. "us/virginia"') }, ['region'], (a) => get(`/api/osm/geofabrik/region?id=${enc(a.region)}`)),
    T(
      'osm_build',
      'Add the map data of a drawn area to a map server, as a run. The service picks the Geofabrik extracts that cover it. Downloads gigabytes and can take hours, so call it with dryRun first: that names the extracts and their sizes and starts nothing.',
      { upstream: str('the server, by its name in osm_coverage'), polygon: POINTS('the area, at least three points'), name: str('what to call it'), dryRun: bool('only say what would be downloaded') },
      ['upstream', 'polygon'],
      (a) => post('/api/osm/builds', given({ ...a, polygon: a.polygon.map((p, i) => pointOf(p, `polygon point ${i + 1}`)).map((p) => [p.lon, p.lat]) })),
    ),
    T('osm_cache_clean', 'Forget the cached map answers that were empty, so those areas are asked for again. The cure for a part of the map that stays blank after a server was down. Answers with data in them are kept.', {}, [], () => post('/api/osm/cache/purge-empty', {})),

    /* ---- saved places ----------------------------------------------------------------------- */
    T('place_get', 'One saved place.', { id: str('from place_list') }, ['id'], (a) => get(`/api/places/${enc(a.id)}`)),
    T('place_update', 'Change a saved place. Fields you leave out keep their value.', { id: str('from place_list'), patch: obj('the fields to change, e.g. { name, note, lat, lon }') }, ['id', 'patch'], (a) => put(`/api/places/${enc(a.id)}`, a.patch)),

    /* ---- runs: housekeeping ------------------------------------------------------------------ */
    asks(
      T('run_delete', 'Delete the record and the log of one finished run. What the run made stays.', { id: str('from run_list') }, ['id'], (a) => del(`/api/runs/${enc(a.id)}`)),
      (a) => `delete the record and the log of run ${a.id}`,
      { look: (a) => get(`/api/runs/${enc(a.id)}`) },
    ),
    asks(
      T('run_clear', 'Delete the records and logs of every finished run. What the runs made stays, and runs still going are kept.', {}, [], () => del('/api/runs')),
      () => 'delete the record and the log of every finished run',
      { look: async () => ({ finished: ((await get('/api/runs?limit=500')).runs ?? []).filter((r) => !['running', 'queued', 'pending'].includes(r.state)).length }) },
    ),

    /* ---- captures: footage for a splat -------------------------------------------------------- */
    T('capture_list', 'Every capture: its id, its world, its chapters of footage and how far along it is.', {}, [], () => get('/api/captures')),
    T('capture_create', 'Start a capture: the footage of one drive or walk, to train a splat from. Then upload its chapters.', { id: str('lowercase, digits, dashes'), world: str('the world it was shot in'), note: str('free text'), rig: obj('the cameras it was shot on') }, ['id'], (a) => post('/api/captures', a)),
    T(
      'capture_upload',
      'Begin (or resume) the upload of one chapter of footage. The video itself does not fit in a tool call: this answers with the upload id, the offset to start from, the largest piece one request may carry, and the requests to make. Finish with capture_upload_done.',
      { capture: str('from capture_list'), camera: str('which camera, e.g. front'), name: str('the file name'), bytes: num('its size') },
      ['capture', 'camera', 'name', 'bytes'],
      async ({ capture, ...a }) => {
        const [begun, limits] = [await post(`/api/captures/${enc(capture)}/chapters`, a), await get('/api/uploads/limits')]
        const id = begun.upload
        return { ...begun, chunkBytes: limits.chunkBytes, how: `PUT each piece, in order, to /api/uploads/${id}?offset=<bytes sent so far>, at most ${limits.chunkBytes} bytes at a time, then call capture_upload_done. capture_upload_state says how far it got.` }
      },
    ),
    T('capture_upload_state', 'How many bytes of an upload have arrived: where to go on from after a dropped connection.', { upload: str('the upload id from capture_upload') }, ['upload'], (a) => get(`/api/uploads/${enc(a.upload)}`)),
    T('capture_upload_done', 'Close an upload that has every byte: the chapter joins its capture.', { capture: str('from capture_list'), upload: str('the upload id from capture_upload') }, ['capture', 'upload'], (a) => post(`/api/uploads/${enc(a.upload)}/done`, { capture: a.capture })),
    asks(
      T('capture_delete', 'Delete a capture and every video in it.', { id: str('from capture_list') }, ['id'], (a) => del(`/api/captures/${enc(a.id)}`)),
      (a) => `delete the capture "${a.id}" and all its footage. It cannot be brought back`,
      { look: async (a) => (await get(`/api/captures/${enc(a.id)}`)).manifest },
    ),
    asks(
      T('capture_chapter_delete', 'Delete one chapter of footage.', { capture: str('from capture_list'), camera: str('as capture_get names it'), name: str('as capture_get names it') }, ['capture', 'camera', 'name'], (a) => del(`/api/captures/${enc(a.capture)}/chapters${query({ camera: a.camera, name: a.name })}`)),
      (a) => `delete the footage ${a.camera}/${a.name} from "${a.capture}". It cannot be brought back`,
      { look: async (a) => (await get(`/api/captures/${enc(a.capture)}`)).capture?.chapters?.filter((c) => c.camera === a.camera && c.name === a.name) ?? [] },
    ),

    /* ---- looking at what was made -------------------------------------------------------------- */
    T('blender_view', 'LOOK at a render from blender_outputs, as a picture.', { name: str('a file name from blender_outputs') }, ['name'], (a) => picture(`/api/blender/outputs/${enc(a.name)}`, a.name)),
    T('material_files', 'The files of a material: its colour, normal, roughness and mask maps.', { id: str('from material_list') }, ['id'], (a) => get(`/assetsvc/materials/${enc(a.id)}/files`)),
    T(
      'material_view',
      'LOOK at one map of a material, as a picture. For a draft, before material_save makes it live: `draft/` and the file name, as material_draft gives it.',
      { id: str('from material_list'), file: str('a file name from material_files, or draft/<name>') },
      ['id', 'file'],
      (a) => picture(`/assetsvc/materials/${enc(a.id)}/file/${a.file.split('/').map(enc).join('/')}`, `${a.id}: ${a.file}`),
    ),

    /* ---- the library: files in, things out ----------------------------------------------------- */
    T(
      'asset_import',
      'Give an asset its model: a .glb from a public https url, or one Blender exported here. Replaces the model it has. A .fbx, .obj or .stl is kept as the source and needs converting before a level can place it. Describe the asset first (asset_describe).',
      { id: str('the asset'), ...FROM, name: str('the file name with its extension; taken from the source otherwise') },
      ['id'],
      async (a) => {
        const bytes = await bytesFrom(a, 64 * 2 ** 20)
        const name = a.name ?? a.blender_output ?? decodeURIComponent(new URL(a.url).pathname.split('/').pop() || 'model.glb')
        return apiFetch('PUT', `/assetsvc/catalog/${enc(a.id)}/model/${enc(name)}`, undefined, { bytes })
      },
    ),
    T(
      'asset_sound_import',
      'Store a sound with an asset, from a public https url. The answer’s `entry` is what a build names in a sound slot.',
      { id: str('the asset'), url: str('a public https url'), name: str('the file name with its extension, e.g. horn.ogg') },
      ['id', 'url', 'name'],
      async (a) => apiFetch('PUT', `/assetsvc/catalog/${enc(a.id)}/sound/${enc(a.name)}`, undefined, { bytes: await bytesFrom({ url: a.url }, 24 * 2 ** 20) }),
    ),
    asks(
      T('asset_delete', 'Delete an asset: its description, drawings, model and sounds.', { id: str('from asset_list') }, ['id'], (a) => del(`/assetsvc/catalog/${enc(a.id)}`)),
      (a) => `delete the asset "${a.id}" with its drawings, model and sounds. Levels and builds that use it lose their model`,
      { look: (a) => get(`/assetsvc/catalog/${enc(a.id)}`) },
    ),
    asks(
      T('asset_view_delete', 'Delete one drawing of an asset.', { id: str('from asset_list'), view: str('a file name from asset_get') }, ['id', 'view'], (a) => del(`/assetsvc/catalog/${enc(a.id)}/views/${enc(a.view)}`)),
      (a) => `delete the drawing ${a.view} of "${a.id}"`,
    ),
    T('asset_jobs', 'Every generation job this service remembers, newest first. For finding one whose id was lost.', {}, [], () => get('/assetsvc/jobs')),
    T('asset_health', 'Whether the asset service answers.', {}, [], () => get('/assetsvc/health')),
    T('spec_list', 'The recipes prepared for the asset library, by class: things already described and ready to be drawn.', { refresh: bool('read the recipe files again') }, [], (a) => get(`/assetsvc/specs${query(a)}`)),
    T('spec_get', 'One recipe: the prompt it would draw from.', { id: str('from spec_list'), view: str('which view') }, ['id'], (a) => get(`/assetsvc/specs/${enc(a.id)}${query({ view: a.view })}`)),
    T(
      'spec_draw',
      'Draw several candidates of a recipe, to choose one from (asset_view, then asset_choose). Returns jobs; poll asset_job. Costs GPU time.',
      { id: str('from spec_list'), count: num('how many, 1 to 8. default 4'), seed: num('the first seed') },
      ['id'],
      ({ id, ...a }) => post(`/assetsvc/specs/${enc(id)}/candidates`, given(a)),
    ),
    T('material_update', 'Change what a material is called, its category, or how many metres one tile covers. LIVE in every world that uses it.', { id: str('from material_list'), name: str('what people see'), category: str('e.g. brick, siding, roof, ground'), metres_per_tile: num('the size of one tile on a wall or the ground') }, ['id'], ({ id, ...patch }) => put(`/assetsvc/materials/${enc(id)}`, patch)),
    T(
      'material_import',
      'Put one map of a material in place from a public https url (jpg, png, webp or ktx2). LIVE at once, over the map of that name.',
      { id: str('the material'), url: str('a public https url'), file: str('the file name it takes: albedo.jpg, normal.jpg, roughness.jpg; see material_files') },
      ['id', 'url', 'file'],
      async (a) => apiFetch('PUT', `/assetsvc/materials/${enc(a.id)}/file/${enc(a.file)}`, undefined, { bytes: await bytesFrom({ url: a.url }, 64 * 2 ** 20) }),
    ),
    asks(
      T('material_delete', 'Take a material out of the library. Its files stay on the volume.', { id: str('from material_list') }, ['id'], (a) => del(`/assetsvc/materials/${enc(a.id)}`)),
      (a) => `take the material "${a.id}" out of the library; buildings and ground that use it fall back to another`,
    ),

    /* ---- settings ----------------------------------------------------------------------------- */
    ...[
      ['settings', '/api/settings', 'the editor: its map servers, bakes, captures, Blender and Docker'],
      ['asset_settings', '/assetsvc/settings', 'the asset service: which models draw and build, and where they are'],
    ].flatMap(([name, route, what]) => [
      T(`${name}_get`, `Every setting of ${what}. Each has its value, where the value came from and what it is for. A secret only says whether it is set.`, {}, [], () => get(route)),
      asks(
        T(`${name}_set`, `Change settings of ${what}. All or nothing: one bad value refuses the whole change. null puts a key back to its default. Secrets are not taken.`, { values: obj('{ "<key>": "<value>" | null }, with keys from the matching get tool') }, ['values'], async (a) => put(route, safePatch(a.values, (await get(route)).settings ?? []))),
        (a) => `change ${Object.keys(a.values ?? {}).join(', ') || 'nothing'}, for everybody who uses this editor`,
        {
          look: async (a) => {
            const have = (await get(route)).settings ?? []
            safePatch(a.values ?? {}, have)
            return Object.fromEntries(have.filter((s) => s.key in (a.values ?? {})).map((s) => [s.key, { is: s.value, from: s.source, becomes: a.values[s.key] }]))
          },
        },
      ),
    ]),

    /* ---- the volume in git --------------------------------------------------------------------- */
    T('git_status', 'The volume as a git repository: branch, remote, what has changed, and whether a credential is set (never the credential).', {}, [], () => get('/api/git')),
    T('git_scan', 'What a commit would hold, by type and size, before there is a repository.', {}, [], () => get('/api/git/scan')),
    T(
      'git_init',
      'Make the volume a git repository, or change its remote. Writes the ignore rules, which keep keys and caches out. bakes puts baked worlds in too: gigabytes, through git LFS.',
      { remote: str('https or ssh url, with no credential in it'), branch: str('default main'), bakes: bool('include baked worlds. default false'), name: str('the committer’s name'), email: str('the committer’s email') },
      [],
      (a) => post('/api/git/init', a),
    ),
    T('git_commit', 'Commit everything that changed. Stays on this machine until git_push.', { message: str('what changed') }, ['message'], (a) => post('/api/git/commit', a)),
    asks(
      T('git_push', 'Push the commits to the remote.', { branch: str('default: the current one') }, [], (a) => post('/api/git/push', a)),
      (a) => `publish the commits${a.branch ? ` of ${a.branch}` : ''} to the remote, for everybody who can read it`,
      { look: () => get('/api/git') },
    ),
    asks(
      T('git_pull', 'Bring the remote’s commits into the volume. LIVE: worlds, levels and programs change under everybody who has the editor open. Refused when the two have gone different ways.', {}, [], () => post('/api/git/pull', {})),
      () => 'change the live worlds, levels and programs to what the remote has',
      { look: () => get('/api/git') },
    ),

    /* ---- the platform, and Cloudflare --------------------------------------------------------- */
    T('agent_platform', 'Which agent platform this editor is connected to, and whether a token for it is set (never the token).', {}, [], () => get('/api/agent')),
    T('agent_list', 'The agents running on the connected platform.', { workspace: str('only this workspace') }, [], (a) => get(`/api/agent/agents${query(a)}`)),
    T('deploy_revisions', 'Every deployment recorded in a bucket, whichever editor made it.', { account: str('from deploy_cloudflare'), bucket: str('from deploy_cloudflare') }, ['account', 'bucket'], (a) => get(`/api/deploy/revisions${query(a)}`)),
    T('deploy_bucket_create', 'Create an R2 bucket. deploy_start does this by itself when the bucket is missing.', { account: str('from deploy_cloudflare'), name: str('3 to 63 lower-case letters, digits and dashes') }, ['account', 'name'], (a) => post('/api/deploy/bucket', a)),
  ]
}
