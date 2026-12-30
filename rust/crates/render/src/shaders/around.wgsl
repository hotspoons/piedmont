#include "frame.wgsl"
#include "round.wgsl"
// What stands round the water, all the way round, as it was last seen: looking down at a river, or along it, the far bank
// is not in the picture, and the water would mirror nothing but sky. Each picture puts in what it has; what it does not
// have stays as it was, and is moved along as the eye goes. Colour, times how much of it is land and not sky; and how far off that is.
@group(1) @binding(0) var dim_: texture_2d<f32>;
@group(1) @binding(1) var deep: texture_depth_multisampled_2d;
@group(1) @binding(2) var was: texture_2d<f32>;
@group(1) @binding(3) var<storage, read> was_far: array<f32>;
@group(1) @binding(4) var into: texture_storage_2d<rgba16float, write>;
@group(1) @binding(5) var<storage, read_write> into_far: array<f32>;
/// from where it is seen; w: how much of what was is kept. From where it was seen; w: how much more light there is than then
struct Mid { now: vec4f, was: vec4f }
@group(1) @binding(6) var<uniform> mid: Mid;

fn stands(uv: vec2f) -> f32 { let d = textureLoad(deep, vec2i(clamp(uv, vec2f(0), vec2f(0.9999)) * frame.size.xy), 0); return select(1e9, 0.2 / d, d > 0.0); }
@compute @workgroup_size(8, 8, 1) fn around(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(into));
  if (any(vec2f(id.xy) >= size)) { return; }
  let d = from_round((vec2f(id.xy) + 0.5) / size);
  // where that was
  let row = u32(size.x); let me = id.y * row + id.x; var off = was_far[me];
  let q = to_round(mid.now.xyz + d * select(off, 3000.0, off <= 0.0) - mid.was.xyz);
  var c = textureSampleLevel(was, held, q, 0.0) * mid.now.w; c = vec4f(c.rgb * mid.was.w, c.a);
  let o = vec2u(clamp(q, vec2f(0), vec2f(0.9999)) * size); off = was_far[o.y * row + o.x];
  // (0: nobody has looked there; less than nothing: the sky)
  if (mid.now.w <= 0.0) { off = 0.0; }
  // is it in this picture? How far off it stands says where to look for it, and that says how far off it stands
  let a = frame.clip * vec4f(mid.now.xyz, 1); let b = frame.clip * vec4f(d, 0);
  var t = select(off, 3000.0, off <= 0.0); var uv = vec2f(-1); var edge = 0.0;
  for (var i = 0; i < 3; i++) {
    let e = a + b * t; edge = 0.0;
    if (e.w < 0.25 || b.w < 0.05) { break; }
    uv = e.xy / e.w * vec2f(0.5, -0.5) + 0.5;
    edge = clamp(min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)) * 40.0, 0.0, 1.0);
    if (edge <= 0.0) { break; }
    t = clamp((stands(uv) - a.w) / b.w, 0.0, 3000.0);
  }
  // (nothing that is close by: whoever stands or sits there goes along with the eye)
  if (edge > 0.0 && t > 8.0) {
    var land = 0.0;
    for (var i = 0; i < 4; i++) { let o = vec2f(f32(i & 1) - 0.5, f32(i >> 1u) - 0.5) * 6.0 * frame.size.zw; land += 0.25 * select(0.0, 1.0, stands(uv + o) < 6000.0); }
    c = mix(c, vec4f(min(textureSampleLevel(dim_, held, uv, 0.5).rgb, vec3f(8)) * land, land), edge);
    if (edge > 0.5) { off = select(-1.0, t, land > 0.4); }
  }
  textureStore(into, id.xy, c); into_far[me] = off;
}
