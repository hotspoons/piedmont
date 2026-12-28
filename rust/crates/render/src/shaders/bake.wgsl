#if HALF
// a picture half the size of another: the mean of four dots
@group(0) @binding(0) var one: texture_2d<f32>;
@group(0) @binding(1) var two: texture_2d<f32>;
struct Out { @location(0) a: vec4f, @location(1) b: vec4f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0, 1); }
@fragment fn fragment(@builtin(position) p: vec4f) -> Out {
  let at = vec2i(p.xy) * 2; var o = Out(vec4f(0), vec4f(0));
  for (var i = 0; i < 4; i++) { let q = at + vec2i(i & 1, i >> 1u); o.a += textureLoad(one, q, 0) * 0.25; o.b += textureLoad(two, q, 0) * 0.25; }
  return o;
}
#else
#include "flora.wgsl"
// A tree's pictures for card.wgsl: 8 yaws at 3 pitches, each instance one of them; the caller sets where it goes.
struct V { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) n: vec2f, @location(2) own: vec3f, @location(3) @interpolate(flat) kind: u32 }
@vertex fn vertex(@builtin(instance_index) i: u32, @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) off: vec4f, @location(4) own: vec4f) -> V {
  let k = i / 24u; let kind = flora.kinds[k * 2u]; let share = flora.kinds[k * 2u + 1u].x;
  let pitch = f32(i % 24u / 8u) * PITCH;
  let f = facing(f32(i % 8u) * YAW, pitch);
  var at = p - vec3f(0, kind.x * 0.5, 0);
#if LEAF
  if (off.w > share) { at -= off.xyz * 4.0; }
#endif
  let s = sides(kind, pitch); let near = dot(at, f.to) / kind.y;
  return V(vec4f(dot(at, f.across) / s.x, dot(at, f.up) / s.y, 0.5 - near * kind.y / max(kind.x, 2.0 * kind.y) * 0.9, 1), uv, vec2f(dot(n.xyz, f.across), dot(n.xyz, f.up)), vec3f(mix(1.0, own.x, 0.22 + 0.78 * share), own.z, near * 0.5 + 0.5), k);
}
struct Out { @location(0) a: vec4f, @location(1) b: vec4f }
@fragment fn fragment(v: V) -> Out {
  let kind = flora.kinds[v.kind * 2u];
#if LEAF
  let s = textureSample(leaf_sheet, around, v.uv, i32(kind.z));
  if (s.a < 0.5) { discard; }
  return Out(vec4f(s.r, 0.5 * s.g + 0.25 * v.own.y + 0.25 * v.own.x, s.b, 1), vec4f(v.n * 0.5 + 0.5, v.own.z, v.own.x));
#else
  let s = textureSample(bark_sheet, around, v.uv * 64.0, i32(kind.w));
  return Out(vec4f(s.r, 0, 0, 1), vec4f(v.n * 0.5 + 0.5, v.own.z, v.own.x * clamp(0.6 + 0.5 * s.r, 0.0, 1.0)));
#endif
}
#endif
