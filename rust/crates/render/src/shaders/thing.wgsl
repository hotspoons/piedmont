#include "light.wgsl"
#include "dome.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "dirt.wgsl"
// Cars, people, animals, boats and aircraft: a shape, and the place, turn and size of each that stands somewhere, as three rows.
fn put(a: vec4f, b: vec4f, c: vec4f, p: vec4f) -> vec3f { return vec3f(dot(a, p), dot(b, p), dot(c, p)); }
#if DARK
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) on: vec2f }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(4) a: vec4f, @location(5) b: vec4f, @location(6) c: vec4f) -> V {
  let q = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i] * vec2f(2.75, 1.4);
  let p = put(a, b, c, vec4f(q.x, 0.03, q.y, 1));
  return V(frame.clip * vec4f(p, 1), p, q);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // how far it is from a box as large as the floor, let go over 60 cm
  let q = abs(v.on) - vec2f(1.85, 0.5);
  let a = 1.0 - smoothstep(0.0, 0.86, length(max(q, vec2f(0))) + min(max(q.x, q.y), 0.0));
  return vec4f(hazed(vec3f(0), v.at), 0.78 * a * a);
}
#else
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) tint: vec3f, @location(3) finish: vec4f, @location(4) @interpolate(flat) keep: f32 }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) tint: vec4f, @location(3) finish: vec4f, @location(4) a: vec4f, @location(5) b: vec4f, @location(6) c: vec4f, @location(7) own: vec4u) -> V {
  let at = put(a, b, c, vec4f(p, 1));
  // the way it faces, for one that is stretched as well
  let long = vec3f(dot(vec3f(a.x, b.x, c.x), vec3f(a.x, b.x, c.x)), dot(vec3f(a.y, b.y, c.y), vec3f(a.y, b.y, c.y)), dot(vec3f(a.z, b.z, c.z), vec3f(a.z, b.z, c.z)));
  // (eight bits are the root of the light; a place for somebody's own colour takes that)
  let slot = u32(round(n.w * 127.0));
  let c0 = select(tint.rgb, unpack4x8unorm(own[max(slot, 1u) - 1u]).rgb, slot > 0u);
  return V(frame.clip * vec4f(at, 1), at, put(a, b, c, vec4f(n.xyz / long, 0)), c0 * c0, finish, unpack4x8unorm(own.x).a);
}
@fragment fn fragment(v: V, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let see = normalize(frame.eye.xyz - v.at);
  var n = normalize(v.n);
  // (a cloth's and a wing's other side)
  if (dot(n, see) < -0.2) { n = -n; }
  let ax = dpdx(v.at); let ay = dpdy(v.at); var cut = normalize(cross(ax, ay) + vec3f(0, 1e-12, 0)); if (dot(cut, n) < 0.0) { cut = -cut; }
  kept = select(v.keep, anyhow(v.at.xz), v.keep > 0.999);
  let s = rained_on(soiled(Surface(v.tint, n, v.finish.x, v.finish.y, mix(0.45, 1.0, smoothstep(-0.6, 0.5, n.y))), v.at, cut, round(v.finish.w * 255.0), max(length(ax), length(ay))), v.at);
  let sun = sunlit(v.at, n);
  var c = lit(s, v.at, sun);
  // paint and glass mirror the sky and the clouds, not only their mean
  let shine = 1.0 - smoothstep(0.2, 0.45, s.rough);
  if (shine > 0.0) {
    let r = reflect(-see, n); let nv = max(dot(n, see), 1e-3); let f0 = mix(vec3f(0.04), s.colour, s.metal);
    c += (mirrored(r) - from_sky(r)) * gloss(f0, s.rough, nv) * s.open * shine;
  }
  c += v.tint * v.finish.z * (0.35 + 5.0 * frame.lamp.w);
  return vec4f(hazed(max(c, vec3f(0)), v.at), 1);
}
#endif
