#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#if ROOM
#include "indoors.wgsl"
#endif
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) tint: vec4f }
/// a cube from -1 to 1, by an instance's matrix
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) a: vec4f, @location(1) b: vec4f, @location(2) c: vec4f, @location(3) d: vec4f, @location(4) tint: vec4f) -> V {
  let face = i / 6u;
  let q = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i % 6u];
  let side = select(-1.0, 1.0, face % 2u == 0u);
  var o = vec3f(side, q.x, q.y); var n = vec3f(side, 0, 0);
  if (face / 2u == 1u) { o = vec3f(q.x, side, q.y); n = vec3f(0, side, 0); }
  if (face / 2u == 2u) { o = vec3f(q.x, q.y, side); n = vec3f(0, 0, side); }
  let m = mat4x4f(a, b, c, d);
  let p = (m * vec4f(o, 1)).xyz;
  return V(frame.clip * vec4f(p, 1), p, (m * vec4f(n, 0)).xyz, tint);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
#if ROOM
  let n = normalize(v.n);
  return vec4f(hazed(indoors(v.tint.rgb, n, 0.7, v.at, sunlit(v.at, n)), v.at), 1);
#else
  // the inside of a car: the day through its windows, which is less blue than the sky, and no sun on what is dull and dark
  if (v.tint.a < 0.5) { let day = from_sky(normalize(v.n)); return vec4f(v.tint.rgb * (0.9 * mix(vec3f(dot(day, vec3f(0.2126, 0.7152, 0.0722))), day, 0.2) + 0.02), 1); }
  indoor = true;
  return vec4f(hazed(lit(Surface(v.tint.rgb, normalize(v.n), 0.5, 0.0, 1.0), v.at, sunlit(v.at, normalize(v.n))), v.at), 1);
#endif
}
