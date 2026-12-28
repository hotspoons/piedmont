// THE GROUND PAST THE MAP'S EDGE, out to the haze (bake/piedmont_bake/outer.py; docs/dev/terrain.md).
//
// More tiles of the same quadtree, coarser with distance: elevation and a picture, nothing else. A map
// that streams a pyramid gets them joined to it, and one stream holds both; a map that is one raster gets
// a stream of these alone, with the map's own rectangle left out of them. No three.js here.
import type { OuterLayer, PyrEntry, PyrIndex } from './site'

/** The outer index beside a manifest, or null: a map without one is as it always was. */
export async function loadOuter(url: string, layer: OuterLayer | undefined): Promise<PyrIndex | null> {
  if (!layer) return null
  try {
    const r = await fetch(url + layer.file, { cache: 'no-cache' })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const ix = (await r.json()) as PyrIndex
    return ix.scheme === 'geo-quadtree' && ix.format === 'pack-1' && ix.list?.length ? ix : null
  } catch (err) {
    console.warn('the ground past the map did not load', err)
    return null
  }
}

/**
 * One index of both. Where both have a tile the outer one is taken: it is the map's own, completed past the
 * edge of the map's data. Each entry says where its files are (`from`), and `far` is a tile not the map's.
 */
export function joinIndex(own: PyrIndex | undefined, outer: PyrIndex): PyrIndex {
  const from = { dir: outer.dir, texture: outer.texture, texture_ktx2: outer.texture_ktx2 }
  const by = new Map<string, PyrEntry>()
  for (const e of own?.list ?? []) by.set(`${e.z}/${e.x}/${e.y}`, e)
  for (const e of outer.list) by.set(`${e.z}/${e.x}/${e.y}`, { ...e, from, far: !e.edge })
  const base = own ?? outer
  return { ...base, zmin: Math.min(base.zmin, outer.zmin), zmax: Math.max(base.zmax, outer.zmax), list: [...by.values()] }
}

/** Where a tile's files are, without their extension. */
export const tileStem = (ix: PyrIndex, e: PyrEntry): string => `${(e.from ?? ix).dir}/${e.z}/${e.x}_${e.y}`

/** The picture of a tile: the compressed one, the jpg, or nothing where there is no file this page could draw. */
export function tilePhoto(ix: PyrIndex, e: PyrEntry, canCompressed: boolean): { file: string; ktx2?: string } | null {
  if (!e.naip) return null
  const f = e.from ?? ix, stem = `${tileStem(ix, e)}.`
  const jpg = f.texture ?? (e.from ? undefined : 'jpg')
  const ktx2 = f.texture_ktx2 && canCompressed ? stem + f.texture_ktx2 : undefined
  return jpg ? { file: stem + jpg, ktx2 } : ktx2 ? { file: ktx2, ktx2 } : null
}

/**
 * Open water in an outer tile is painted one blue, bluer than any ground (outer.py SEA). `terrainSea` is how
 * much of a fragment is that. It is drawn in one colour whatever the texture's blocks made of it, in every season; no snow lies on it, and it shines a little.
 */
export const SEA_PARS = /* glsl */ `
uniform float uSeaOn;
const vec3 SEA_RGB = vec3(0.010, 0.027, 0.042);
float seaTone(vec3 c) { return uSeaOn * smoothstep(1.9, 3.2, c.b / max(c.r, 0.002)) * smoothstep(1.02, 1.22, c.b / max(c.g, 0.002)) * (1.0 - smoothstep(0.12, 0.2, c.b)); }
`
/** The map's own rectangle: `uNearMap` takes scene x, z to 0..1 across its raster, whose size in metres is in `w`. */
export const NEAR_CUT_PARS = /* glsl */ `
uniform vec4 uNearMap[2];
uniform float uNearCut;
vec2 nearAt(vec3 w) { return vec2(dot(uNearMap[0].xyz, vec3(w.xz, 1.0)), dot(uNearMap[1].xyz, vec3(w.xz, 1.0))); }
void nearCut(vec3 w) {
  if (uNearCut < 0.5) return;
  vec2 q = nearAt(w);
  if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) discard;
}
// 1 on the map, 0 from 150 m past it: turf and a wood's floor are drawn on the ground only where what grows on it is
float onMap(vec3 w) {
  if (uNearMap[0].w < 0.5) return 1.0;
  vec2 q = nearAt(w), d = max(max(-q, q - 1.0), 0.0) * vec2(uNearMap[0].w, uNearMap[1].w);
  return 1.0 - smoothstep(0.0, 150.0, length(d));
}
`

/** The rows of `uNearMap` from three corners of the raster in scene x, z: its north-west, north-east and south-west. */
export function nearRows(nw: [number, number], ne: [number, number], sw: [number, number]): [number[], number[]] {
  const ax = ne[0] - nw[0], az = ne[1] - nw[1], bx = sw[0] - nw[0], bz = sw[1] - nw[1], det = ax * bz - az * bx
  const w = Math.hypot(ax, az), h = Math.hypot(bx, bz)
  const u = [bz / det, -bx / det], v = [-az / det, ax / det]
  return [[u[0], u[1], -(u[0] * nw[0] + u[1] * nw[1]), w], [v[0], v[1], -(v[0] * nw[0] + v[1] * nw[1]), h]]
}
