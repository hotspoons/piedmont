#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// Triangles somebody makes anew for a picture (`Veil`): plain colour that is seen through and has no shade,
// as a race's rings and banners. SOLID: a made road, lit like one, and `more` is the way its face looks.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) ink: vec4f, @location(2) more: vec4f }
@vertex fn vertex(@location(0) at: vec3f, @location(1) ink: vec4f, @location(2) more: vec4f) -> V { return V(frame.clip * vec4f(at, 1), at, ink, more); }
fn chance(p: vec2f) -> f32 { var q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance(i), chance(i + vec2f(1, 0)), u.x), mix(chance(i + vec2f(0, 1)), chance(i + vec2f(1, 1)), u.x), u.y);
}
@fragment fn fragment(v: V, @builtin(front_facing) front: bool) -> @location(0) vec4f {
#if SOLID
  // (it is seen from below as well: a loop is over itself)
  var n = normalize(v.more.xyz); if (dot(n, frame.eye.xyz - v.at) < 0.0) { n = -n; }
  let grain = 0.9 + 0.2 * noise(v.at.xz * 9.0 + v.at.y * 5.0);
  return vec4f(hazed(lit(Surface(v.ink.rgb * grain, n, 0.9, 0.0, 1.0), v.at, sunlit(v.at, n)), v.at), 1);
#else
  let about = mix(frame.side.rgb, frame.sky.rgb, 0.85) * 0.5 + frame.sun.rgb * 0.3; return vec4f(hazed(v.ink.rgb * (about + 0.2), v.at), v.ink.a);
#endif
}
