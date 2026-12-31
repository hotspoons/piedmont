#include "car_look.wgsl"
// What the menu shows of a vehicle: it stands in a room with a long light over it and one at each side, and nothing of the game's own
// light, weather or haze reaches it. What it is made of is what the street has (`car_look`). Its cover is in the fourth number.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) tint: vec3f, @location(3) finish: vec4f, @location(4) p: vec3f, @location(5) pn: vec3f, @location(6) see: vec3f, @location(7) @interpolate(flat) car: vec4f }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) tint: vec4f, @location(3) finish: vec4f, @location(4) a: vec4f, @location(5) b: vec4f, @location(6) c: vec4f, @location(7) own: vec4u) -> V {
  let q = vec4f(p, 1); let at = vec3f(dot(a, q), dot(b, q), dot(c, q));
  let long = vec3f(dot(vec3f(a.x, b.x, c.x), vec3f(a.x, b.x, c.x)), dot(vec3f(a.y, b.y, c.y), vec3f(a.y, b.y, c.y)), dot(vec3f(a.z, b.z, c.z), vec3f(a.z, b.z, c.z)));
  let slot = u32(round(n.w * 127.0));
  let c0 = select(tint.rgb, unpack4x8unorm(own[max(slot, 1u) - 1u]).rgb, slot > 0u);
  let e = frame.eye.xyz - at; let f = n.xyz / long;
  // (washed, its lamps off)
  let car = vec4f(car_part(u32(round(finish.w * 255.0))), 0, 0, 0);
  return V(frame.clip * vec4f(at, 1), at, vec3f(dot(a.xyz, f), dot(b.xyz, f), dot(c.xyz, f)), c0 * c0, finish, p, n.xyz, (a.xyz * e.x + b.xyz * e.y + c.xyz * e.z) / long, car);
}
/// how much of a light that lies flat, so far off and so large, one sees that way
fn pane_of(r: vec3f, to: vec3f, right: vec3f, half_: vec2f, soft: f32) -> f32 {
  let d = dot(r, to); let up = cross(to, right); let q = abs(vec2f(dot(r, right), dot(r, up)) / max(d, 1e-3)) - half_;
  return step(1e-3, d) * (1.0 - smoothstep(-soft, soft, max(q.x, q.y)));
}
/// the room, as something smooth shows it: `soft` for what is not quite smooth
fn room_seen(r: vec3f, soft: f32) -> vec3f {
  var c = mix(vec3f(0.10, 0.105, 0.115), vec3f(0.26, 0.275, 0.30), smoothstep(-0.05, 0.85, r.y));
  c = mix(c, vec3f(0.075, 0.072, 0.07), smoothstep(0.02, -0.16, r.y));
  c += vec3f(3.1, 3.05, 2.95) * pane_of(r, vec3f(0, 1, 0), vec3f(1, 0, 0), vec2f(1.7, 0.42), 0.06 + soft);
  c += vec3f(1.5, 1.52, 1.6) * pane_of(r, normalize(vec3f(0.25, 0.30, 0.92)), normalize(vec3f(0.92, 0, -0.25)), vec2f(1.1, 0.13), 0.05 + soft);
  c += vec3f(1.0, 1.05, 1.2) * pane_of(r, normalize(vec3f(0.97, 0.26, -0.1)), normalize(vec3f(0.1, 0, 0.97)), vec2f(0.75, 0.10), 0.05 + soft);
  c += vec3f(1.3, 1.3, 1.35) * pane_of(r, normalize(vec3f(-0.3, 0.4, -0.87)), normalize(vec3f(-0.87, 0, 0.3)), vec2f(0.9, 0.2), 0.06 + soft);
  return c;
}
const KEY = vec3f(0.36, 0.74, 0.57);
fn stands(s: Surface, see: vec3f) -> vec3f {
  let own = s.colour * (1.0 - s.metal); let f0 = mix(vec3f(0.04), s.colour, s.metal); let nv = max(dot(s.n, see), 1e-3);
  let round_ = mix(mix(vec3f(0.17), vec3f(0.07, 0.068, 0.065), saturate(-s.n.y)), vec3f(0.50, 0.51, 0.53), saturate(s.n.y));
  let key = vec3f(0.98, 0.95, 0.90) * saturate(dot(s.n, normalize(KEY))) + vec3f(0.20, 0.23, 0.28) * saturate(dot(s.n, normalize(vec3f(0.8, 0.25, -0.55))));
  let r = reflect(-see, s.n);
  return (own * (round_ + key) + room_seen(r, s.rough * 0.9) * gloss(f0, s.rough, nv) * mix(1.0, 0.45, s.rough)) * s.open;
}
@fragment fn fragment(v: V, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let see = normalize(frame.eye.xyz - v.at); var n = normalize(v.n);
  let qx = abs(dpdx(v.p)); let qy = abs(dpdy(v.p)); let px = max(max(length(qx), length(qy)), 1e-4);
  var c: vec3f;
  if (v.car.x > 0.0) {
    var o = car_look(Car(v.p, normalize(v.pn), normalize(v.see), u32(v.car.x), v.tint, 0.0, 0.0, px, 0u));
    n = as_turned(n, see, normalize(v.pn), normalize(v.see), o.n); o.n = n;
    c = stands(o, see) + shines;
    let part = (0.04 + 0.96 * pow(1.0 - max(dot(n, see), 1e-3), 5.0)) * coat;
    c = c * (1.0 - part) + room_seen(reflect(-see, n), 0.0) * part * mix(0.6, 1.0, o.open);
  } else {
    if (dot(n, see) < -0.2) { n = -n; }
    c = stands(Surface(v.tint, n, v.finish.x, v.finish.y, mix(0.6, 1.0, smoothstep(-0.6, 0.5, n.y))), see) + v.tint * v.finish.z * 0.5;
  }
  // light to picture: what is very bright comes to an end softly, and keeps its colour
  c = max(c, vec3f(0)) * 1.05; let l = max(max(c.r, c.g), c.b); let to = select(l, 0.6 + 0.4 * (1.0 - exp(-(l - 0.6) / 0.4)), l > 0.6);
  return vec4f(mix(c * (to / max(l, 1e-4)), vec3f(to), 0.25 * smoothstep(0.8, 3.0, l)), 1);
}
// The ground under it, which is seen only where it is dark: `Floor` in portrait.rs.
struct Floor { at: vec4f, more: vec4f, cells: array<vec4f, 280> }
@group(0) @binding(6) var<uniform> lies: Floor;
struct G { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) at: vec3f }
@vertex fn ground(@builtin(vertex_index) i: u32) -> G {
  let uv = vec2f(select(0.0, 1.0, i == 1u || i == 2u || i == 4u), select(0.0, 1.0, i == 2u || i == 4u || i == 5u));
  let c = frame.clip * vec4f(lies.at.x + lies.at.z * uv.x, lies.more.x, lies.at.y + lies.at.w * uv.y, 1);
  return G(c, uv, c.xyw);
}
fn dark_at(p: vec2i) -> f32 { let q = clamp(p, vec2i(0), vec2i(39, 27)); let n = u32(q.y * 40 + q.x); return lies.cells[n / 4u][n % 4u]; }
@fragment fn shaded(g: G) -> @location(0) vec4f {
  let p = g.uv * vec2f(40, 28) - 0.5; let i = vec2i(floor(p)); let f = smoothstep(vec2f(0), vec2f(1), fract(p));
  let a = mix(mix(dark_at(i), dark_at(i + vec2i(1, 0)), f.x), mix(dark_at(i + vec2i(0, 1)), dark_at(i + vec2i(1, 1)), f.x), f.y);
  let edge = min(g.uv, 1.0 - g.uv) * 10.0;
  // (it ends softly before the picture does)
  let part = smoothstep(vec2f(1), vec2f(0.86), abs(g.at.xy / g.at.z));
  return vec4f(0, 0, 0, a * 0.92 * saturate(edge.x) * saturate(edge.y) * part.x * part.y);
}
