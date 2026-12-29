#include "wave.wgsl"
// The square of each band of waves (wave.wgsl) as it is now, and each smaller copy of it worked out by itself: what a
// copy is too coarse for is not lost, it is said how much leaning to and fro that was.
@group(1) @binding(0) var into: texture_storage_2d_array<rgba16float, write>;
@compute @workgroup_size(8, 8, 1) fn swell(@builtin(global_invocation_id) id: vec3u) {
  let side = f32(textureDimensions(into).x);
  if (any(vec2f(id.xy) >= vec2f(side))) { return; }
  textureStore(into, id.xy, id.z, band_at(id.z, (vec2f(id.xy) + 0.5) / side, 1.0 / side));
}
