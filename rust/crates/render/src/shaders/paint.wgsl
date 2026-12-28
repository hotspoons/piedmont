#include "light.wgsl"
#include "haze.wgsl"
// what is only painted
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) tint: vec3f }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) tint: vec4f) -> V { return V(frame.clip * vec4f(p, 1), p, n.xyz, tint.rgb); }
@fragment fn fragment(v: V) -> @location(0) vec4f { return vec4f(hazed(lit(Surface(v.tint, normalize(v.n), 0.9, 0.0, 1.0), v.at, 1.0), v.at), 1); }
