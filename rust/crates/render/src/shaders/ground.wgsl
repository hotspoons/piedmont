#include "light.wgsl"
#include "haze.wgsl"
@group(1) @binding(0) var photo: texture_2d<f32>;
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f) -> V { return V(frame.clip * vec4f(p, 1), p, n.xyz, uv); }
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let c = textureSample(photo, repeated, v.uv).rgb * frame.tint.rgb;
  return vec4f(hazed(lit(Surface(c, normalize(v.n), 1.0, 0.0, 1.0), v.at, 1.0), v.at), 1);
}
