// The page's copy of what the graphics card already has.
//
// three keeps every vertex and every texel it uploaded, against a day when the context is lost and all of it has to
// go up again. Under WebGPU a lost device reloads the page (main.ts), so that copy is never read: over the Beltway it
// was 190 MB of distant houses alone. Only for what nothing else reads: no ray, no collider, no builder, no box
// measured from its vertices later.
import * as THREE from 'three'

let on = false
/** the renderer cannot ask for anything twice */
export function releaseCopies(yes: boolean): void { on = yes }

/** let go of a geometry's arrays as each reaches the card, but for those still written to */
export function releaseGeometry<G extends THREE.BufferGeometry>(geo: G, keep: readonly string[] = []): G {
  if (!on) return geo
  if (!geo.boundingSphere) geo.computeBoundingSphere()
  const let_ = (a: THREE.BufferAttribute) => a.onUpload(() => { a.array = new (a.array.constructor as Float32ArrayConstructor)(0) })
  for (const [name, a] of Object.entries(geo.attributes)) if (!keep.includes(name) && (a as THREE.BufferAttribute).isBufferAttribute) let_(a as THREE.BufferAttribute)
  if (geo.index && !keep.includes('index')) let_(geo.index)
  return geo
}

/** the same for a texture made from an array; nobody may change its texels or its filters afterwards */
export function releaseTexture<X extends THREE.DataArrayTexture>(t: X): X {
  if (on) t.onUpdate = () => { t.onUpdate = null; (t.image as { data: unknown }).data = null }
  return t
}
