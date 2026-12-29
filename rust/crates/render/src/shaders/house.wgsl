#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "walls.wgsl"
#if FRONT
#include "front.wgsl"
#else
#include "joinery.wgsl"
#include "cast_look.wgsl"
#include "indoors.wgsl"
#endif
// Buildings (world/massing.ts, world/dressing.ts). What a corner's numbers mean goes by the first of `kind`:
//   0 to 7   a front with windows drawn in it, by its style (front.wgsl)       wall: metres along, wide, high, and where its foot is
//   8, 11    siding or brick, and the foundation under it                      kind: which, its own number, the ground floor's height, a storey's
//   10       shingles: metres along the ridge; kind.z: how much longer the slope is than high
//   9        a flat roof: metres east and north in wall.x and wall.z
//   12       plain painted wood or stone
//   13       concrete or cut stone of a bridge (cast_look.wgsl)                 wall: `along`, `below`, `over` and `each` of `Cast`; kind.y: its `what`
//   28, 29   a letter and a logo, on what they lie on: wall is that of the siding behind it, or nothing; kind: its ink, how it gives light, the siding's own number or less than 0; hill: where on its sheet
//   21 to 27 a pane, a window, a door, a garage door, a shutter, a lamp and one that is out (joinery.wgsl): wall is where on it, 0 to 1, and its size
//   30       in a room; kind.y: what the floor is (indoors.wgsl) or 0, and wall.xy metres on it; kind.z: 1 the day outside a window, 2 a lamp
struct V {
  @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) wall: vec4f, @location(3) @interpolate(flat) kind: vec4f,
  /// how high the ground is outside, less than -5000 where nobody asked, and how it rises along the wall
  @location(4) hill: vec2f, @location(5) @interpolate(flat) tint: vec3f,
  /// how well it is kept; 1: nobody said
  @location(6) @interpolate(flat) keep: f32,
}
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) tint: vec4f, @location(3) wall: vec4f, @location(4) kind: vec4f, @location(5) hill: vec2f) -> V {
  return V(frame.clip * vec4f(p, 1), p, n.xyz, wall, kind, hill, tint.rgb * tint.rgb, tint.a);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let dw = fwidth(v.wall) + 1e-4; let dy = fwidth(v.at.y) + 1e-4;
  let to = v.at - frame.eye.xyz; let far = length(to); let ray = to / max(far, 1e-3);
  var n = normalize(v.n); if (dot(n, ray) > 0.0) { n = -n; }
  kept = select(v.keep, anyhow(v.at.xz), v.keep > 0.999);
  // the wall's own axes: along it, up it, and what one looks along, in them
  let t = normalize(cross(vec3f(0, 1, 0), n) + vec3f(1e-6, 0, 0)); let b = cross(n, t);
  let d = vec3f(dot(ray, t), dot(ray, b), max(-dot(ray, n), 0.04));
  let m = vec2f(v.wall.x, v.at.y - v.wall.w); let w = vec2f(dw.x, dy);
  let lift = select(m.y, v.at.y - v.hill.x, v.hill.x > -5000.0);
#if FRONT
#else
  let gx = dpdx(v.hill); let gy = dpdy(v.hill);
#endif
  var f = Face(v.tint, n, 0.92, 0.0, 0.0, vec3f(0));
#if FRONT
  f = front(v.tint, v.wall, v.kind, v.hill, v.at.y, m, w, d, far, n, t, b);
#else
  switch (u32(v.kind.x + 0.5)) {
    case 8u: { f = siding(f, m, w, v.wall, v.kind.y, lift, b); }
    case 9u: { f.colour = flat_roof(v.tint, v.wall.xz, max(dw.x, dw.z)); }
    case 10u: { f.colour = shingles(v.tint, vec2f(v.wall.x, v.at.y * v.kind.z), vec2f(dw.x, dy * v.kind.z), v.kind.y, n); }
    case 11u: { f.colour = footing(v.tint, m, w, v.wall.z, lift, v.kind.y); }
    case 13u: { let s = cast_look(v.tint, n, Cast(v.wall.x, v.wall.y, v.wall.z, v.wall.w, u32(v.kind.y + 0.5), vec2f(dw.x, dy), v.at.xz)); f.colour = s.colour * mix(0.6, 1.0, s.open); f.n = s.n; f.rough = s.rough; }
    case 28u, 29u: { f = lettered(f, v.kind, v.hill, gx, gy, m, w, v.wall, b); }
    default: { f = joinery(f, u32(v.kind.x + 0.5), v.wall, dw.xy * max(v.wall.zw, vec2f(1e-3)), v.kind.y, v.at, max(length(dw.xy * v.wall.zw), dy), d, far, t, b); }
  }
#endif
  let sun = sunlit(v.at, n);
#if FRONT
#else
  if (v.kind.x > 29.5) {
    if (v.kind.z > 1.5) { return vec4f(hazed(vec3f(1, 0.93, 0.8) * mix(0.6, 1.2, frame.lamp.w), v.at), 1); }
    if (v.kind.z > 0.5) { return vec4f(hazed(vec3f(0.9, 1, 1.1) * dot(from_sky(vec3f(0, 1, 0)), vec3f(0.3, 0.5, 0.2)) * 0.8, v.at), 1); }
    var c = v.tint;
    if (v.kind.y > 0.5) { c *= room_floor(u32(v.kind.y + 0.5), v.wall.xy, dw.xy); }
    return vec4f(hazed(indoors(c, n, 0.8, v.at, sun), v.at), 1);
  }
#endif
  let s = Surface(f.colour, normalize(f.n), f.rough, f.metal, 1.0);
  return vec4f(hazed(lit_as(rained_on(s, v.at), mix(vec3f(0.04), vec3f(0.12), f.glass), v.at, sun) + f.glow, v.at), 1);
}
