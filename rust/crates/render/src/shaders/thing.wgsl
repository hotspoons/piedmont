#include "light.wgsl"
#include "dome.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "dirt.wgsl"
#include "car_look.wgsl"
#include "cast_look.wgsl"
#include "dent.wgsl"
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
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) tint: vec3f, @location(3) finish: vec4f,
  /// of a car: where on it, how that faces and the way to the eye, in its own metres; which part (0: it is none), its own number, which is how whoever drives it keeps it, are its lamps lit, and what they say
  @location(4) p: vec3f, @location(5) pn: vec3f, @location(6) see: vec3f, @location(7) @interpolate(flat) car: vec4f,
  /// of what is cast: a number of its own (its `p`: `cast_of`)
  @location(8) @interpolate(flat) first: vec2f }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) tint: vec4f, @location(3) finish: vec4f, @location(4) a: vec4f, @location(5) b: vec4f, @location(6) c: vec4f, @location(7) own: vec4u) -> V {
  // (what is painted on it stays where it was on the panel)
  var q = p; var faces = n.xyz;
  if (gives(finish.w, own)) { q = p + dent_at(p, own); faces = dent_faces(p, n.xyz, own); }
  // (a cloth sways, more where more of it hangs: how much of it is held is the fourth of its colour)
  if (finish.w > 6.5 / 255.0 && finish.w < 7.5 / 255.0) { let t = frame.eye.w; q.z += (1.0 - tint.w) * (0.13 * sin(t * 1.3 + a.w * 0.7 + c.w * 0.4 + p.x * 0.5) + 0.05 * sin(t * 2.9 + p.x * 1.7 + p.y * 1.2)); }
  let at = put(a, b, c, vec4f(q, 1));
  // the way it faces, for one that is stretched as well
  let long = vec3f(dot(vec3f(a.x, b.x, c.x), vec3f(a.x, b.x, c.x)), dot(vec3f(a.y, b.y, c.y), vec3f(a.y, b.y, c.y)), dot(vec3f(a.z, b.z, c.z), vec3f(a.z, b.z, c.z)));
  // (eight bits are the root of the light; a place for somebody's own colour takes that)
  let slot = u32(round(n.w * 127.0));
  let c0 = select(tint.rgb, unpack4x8unorm(own[max(slot, 1u) - 1u]).rgb, slot > 0u);
  let e = frame.eye.xyz - at; let see = (a.xyz * e.x + b.xyz * e.y + c.xyz * e.z) / long;
  let car = vec4f(car_part(u32(round(finish.w * 255.0))), unpack4x8unorm(own.x).w, unpack4x8unorm(own.y).x, f32((own.y >> 8u) & 255u));
  return V(frame.clip * vec4f(at, 1), at, put(a, b, c, vec4f(faces / long, 0)), c0 * c0, finish, select(p, vec3f(p.xy * sqrt(long.xy), sqrt(long.y)), is_cast(u32(round(finish.w * 255.0)))), faces, see, car, vec2f(a.w, c.w));
}
@fragment fn fragment(v: V, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let see = normalize(frame.eye.xyz - v.at);
  var n = normalize(v.n);
  // (how large a dot is: asked before any branch, a browser takes it only there)
  let ax = dpdx(v.at); let ay = dpdy(v.at);
  let qx = abs(dpdx(v.p)); let qy = abs(dpdy(v.p)); let px = max(max(length(qx), length(qy)), 1e-4);
  if (v.car.x > 0.0) {
    let k = Car(v.p, normalize(v.pn), normalize(v.see), u32(v.car.x), v.tint, v.car.y, v.car.z, px, u32(v.car.w));
    var o = car_look(k); n = as_turned(n, see, k.n, k.see, o.n); o.n = n; o = rained_on(o, v.at);
    let sun = sunlit(v.at, n);
    return vec4f(hazed(max(coated(lit(o, v.at, sun) + shines, n, see, v.at, sun, o.open), vec3f(0)), v.at), 1);
  }
  // A cloth's and a wing's other side. (On the thin round edge of a fin a corner may look away from the eye and what is between the corners is
  // seen all the same: it is the other side only if the piece itself says so, or the edge is a row of teeth, one lit and one not.)
  var cut = normalize(cross(ax, ay) + vec3f(0, 1e-12, 0)); if (dot(cut, see) < 0.0) { cut = -cut; }
  if (dot(n, see) < -0.2 && dot(n, cut) < -0.35) { n = -n; }
  if (dot(cut, n) < 0.0) { cut = -cut; }
  facet = cut;
  kept = select(v.car.y, anyhow(v.at.xz), v.car.y > 0.999);
  var s = Surface(v.tint, n, v.finish.x, v.finish.y, mix(0.45, 1.0, smoothstep(-0.6, 0.5, n.y))); let made = u32(round(v.finish.w * 255.0)); let sheeting = made == 6u;
  // (what marks a race is clean, and its lamps are seen by day: 7 its cloth, 8 all else that gives light)
  let marker = made == 7u || made == 8u; let mark = select(made, 0u, marker);
  if (is_cast(mark)) { s = cast_look(v.tint, n, cast_of(mark, v.p, v.first, max(qx.xy + qy.xy, vec2f(1e-4)), v.at.xz)); } else { s = soiled(s, v.at, cut, select(f32(mark), 1.0, sheeting), max(length(ax), length(ay))); }
  // (no snow lies on what gives light: it has to be seen then as well)
  let wet = rained_on(s, v.at); if (made != 8u) { s = wet; }
  let sun = sunlit(v.at, n);
  n = s.n; var c = lit(s, v.at, sun);
  // paint and glass mirror the sky and the clouds, not only their mean
  let shine = 1.0 - smoothstep(0.2, 0.45, s.rough);
  if (shine > 0.0) {
    let r = reflect(-see, n); let nv = max(dot(n, see), 1e-3); let f0 = mix(vec3f(0.04), s.colour, s.metal);
    c += (mirrored(r) - from_sky(r)) * gloss(f0, s.rough, nv) * s.open * shine;
  }
  if (sheeting) { c += s.colour * shines_back(v.at, n, 1.0) * SENT_BACK; }
  c += v.tint * v.finish.z * select(0.35 + 5.0 * frame.lamp.w, 1.3 - 0.75 * frame.lamp.w, marker);
  return vec4f(hazed(max(c, vec3f(0)), v.at), 1);
}
#endif
