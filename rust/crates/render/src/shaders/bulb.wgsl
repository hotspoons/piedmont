#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// The glass of a lamp: a disc that faces the eye and is never smaller than two dots, or it would come and go from one
// picture to the next. What it gains in size it loses in strength. One with its width given as less than nothing has a
// glass of its own, and has a disc only from as far off as that is too small.
struct V { @builtin(position) clip: vec4f, @location(0) on: vec2f, @location(1) @interpolate(flat) at: vec3f, @location(2) @interpolate(flat) colour: vec4f }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) dir: vec4f, @location(2) colour: vec4f) -> V {
  let q = vec2f(f32((0x1au >> i) & 1u), f32((0x34u >> i) & 1u)) * 2.0 - 1.0;
  let to = frame.eye.xyz - at.xyz; let far = length(to); let e = to / max(far, 1e-3);
  let dot_ = far * length(frame.up.xyz) * 2.0 / frame.size.y;
  let wide = abs(at.w); let drawn = max(wide, 2.0 * dot_);
  var much = min(wide * wide / (drawn * drawn), 1.0);
  if (at.w < 0.0) { much *= smoothstep(4.0, 1.5, wide / dot_); }
  // a lamp that shines one way is dark from behind, and least dim straight before it
  if (dir.w > 0.5) { much *= smoothstep(-0.05, 0.35, dot(e, dir.xyz)); }
  if (much <= 1e-4) { return V(vec4f(0, 0, -1, 1), q, at.xyz, vec4f(0)); }
  // (before the thing it is the glass of)
  let p = at.xyz + e * min(abs(at.w) * 0.6 + 0.02, far * 0.5) + (normalize(frame.right.xyz) * q.x + normalize(frame.up.xyz) * q.y) * drawn * 0.5;
  return V(frame.clip * vec4f(p, 1), q, at.xyz, vec4f(colour.rgb, much));
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let r = length(v.on);
  let a = v.colour.a * (1.0 - smoothstep(0.75, 1.0, r));
  if (a <= 0.0) { discard; }
  return vec4f(hazed(v.colour.rgb, v.at), a);
}
