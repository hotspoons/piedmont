#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// Triangles somebody makes anew for a picture (`Veil`): plain colour that is seen through and has no shade,
// as a race's rings and banners;
// or the white water behind a boat, where `more.w` is over 0: across -1 to 1, seconds old, how hard it was made, and
// metres from its middle to its edge. SOLID: a made road, lit like one, and `more` is the way its face looks.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) ink: vec4f, @location(2) more: vec4f }
@vertex fn vertex(@location(0) at: vec3f, @location(1) ink: vec4f, @location(2) more: vec4f) -> V { return V(frame.clip * vec4f(at, 1), at, ink, more); }
fn chance(p: vec2f) -> f32 { var q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance(i), chance(i + vec2f(1, 0)), u.x), mix(chance(i + vec2f(0, 1)), chance(i + vec2f(1, 1)), u.x), u.y);
}
/// how much of the water is white (`foamMat` in modes/wake.ts)
fn foam(at: vec2f, wash: vec4f) -> f32 {
  let age = wash.y; let edge = max(wash.w, 0.1); let off = abs(wash.x) * edge;
  let n = noise(at * 1.6) * 0.5 + noise(at * 4.7 + 7.0) * 0.32 + noise(at * 12.0) * 0.18;
  // nothing in it runs straight: the edges wander, the more the older they are
  let wander = (noise(at * 0.8 + 3.0) - 0.5) * 0.9 + (noise(at * 2.3) - 0.5) * 0.6;
  let mid = 0.5 + 0.22 * age + 0.25 * wash.z; let within = off + wander * mid * 0.75;
  let churn = (1.0 - smoothstep(mid * 0.35, mid * 1.25, within)) * exp(-age * 0.42);
  let wide = 0.35 + 0.1 * age; let along = off + min(wander, 0.0) * wide * 1.6;
  let arm = smoothstep(edge - wide * 2.4, edge - wide * 0.9, along) * (1.0 - smoothstep(edge - wide * 0.6, edge, along)) * exp(-age * 0.3) * 0.75;
  let between = (1.0 - smoothstep(edge * 0.6, edge, off)) * 0.22 * exp(-age * 0.5);
  let much = clamp(max(max(churn * 1.15, arm), between) * wash.z, 0.0, 1.0);
  // the less there is the more it is lace: holes open as it dies
  return smoothstep(1.0 - much, 1.0 - much + 0.34, n + 0.12) * smoothstep(0.0, 0.12, much) * mix(0.42, 0.95, smoothstep(0.34, 0.66, n));
}
@fragment fn fragment(v: V, @builtin(front_facing) front: bool) -> @location(0) vec4f {
#if SOLID
  // (it is seen from below as well: a loop is over itself)
  var n = normalize(v.more.xyz); if (dot(n, frame.eye.xyz - v.at) < 0.0) { n = -n; }
  let grain = 0.9 + 0.2 * noise(v.at.xz * 9.0 + v.at.y * 5.0);
  return vec4f(hazed(lit(Surface(v.ink.rgb * grain, n, 0.9, 0.0, 1.0), v.at, sunlit(v.at, n)), v.at), 1);
#else
  if (v.more.w <= 0.0) { let about = mix(frame.side.rgb, frame.sky.rgb, 0.85) * 0.5 + frame.sun.rgb * 0.3; return vec4f(hazed(v.ink.rgb * (about + 0.2), v.at), v.ink.a); }
  let a = v.ink.a * foam(v.at.xz, v.more);
  if (a < 0.004) { discard; }
  let day = mix(frame.side.rgb, frame.sky.rgb, 0.85) + frame.sun.rgb * cloud_lit(v.at) * 0.42;
  return vec4f(hazed(v.ink.rgb * day, v.at), a);
#endif
}
