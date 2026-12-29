// A picture half as wide and half as high.
@group(0) @binding(0) var from_: texture_2d<f32>;
@group(0) @binding(1) var into: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8, 1) fn less(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(into))) { return; }
  let p = id.xy * 2u;
  textureStore(into, id.xy, 0.25 * (textureLoad(from_, p, 0) + textureLoad(from_, p + vec2u(1, 0), 0) + textureLoad(from_, p + vec2u(0, 1), 0) + textureLoad(from_, p + vec2u(1, 1), 0)));
}
