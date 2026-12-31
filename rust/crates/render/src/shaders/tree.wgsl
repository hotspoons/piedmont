#include "crown.wgsl"
// A tree near by: its leaves (LEAF) or its wood, thinned with distance. What stands far off is card.wgsl.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, /// open sky, own number of the card, of the tree, how much of it is a mesh
  @location(3) own: vec4f, /// how deep in a wood, how far up, how far toward the sun its crown reaches
  @location(4) stand: vec3f, @location(5) @interpolate(flat) kind: u32, @location(6) clear: vec3f }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) off: vec4f, @location(4) own: vec4f, @location(5) place: vec4f, @location(6) marks: vec4u, @location(7) turn: vec2f, @location(8) lean: vec2f) -> V {
  var t = tree(place, marks, turn); t.lean = lean;
  let kind = flora.kinds[t.kind * 2u]; let share = flora.kinds[t.kind * 2u + 1u].x;
  let d = dots(t);
#if LEAF
  let at = sprig(t, p, off, own, keep(d, 17.0, 8.5, 0.3), true, 1.0);
#else
  let at = sprig(t, p, off, own, keep(d, 45.0, 10.0, 0.12), false, 1.0);
#endif
  let way = fallen(normalize(turned(n.xyz / vec3f(t.wide, 1, t.wide), t.yaw)), t.lean);
  return V(frame.clip * vec4f(at, 1), at, way, uv, vec4f(sky_of(own.x, share), own.z, t.own, meshed(d)), vec3f(t.stand, p.y / kind.x, kind.y * t.wide * t.tall / kind.x * 0.7), t.kind, clear_of(t.kind, d));
}
/// a normal turned by a picture of one, along the way the picture lies on the surface
fn bent(n: vec3f, t: vec2f, dx: vec3f, dy: vec3f, ux: vec2f, uy: vec2f) -> vec3f {
  let s = sign(ux.x * uy.y - ux.y * uy.x);
  let a = (dx * uy.y - dy * ux.y) * s; let b = (dy * ux.x - dx * uy.x) * s;
  return normalize(n + (a * t.x + b * t.y) * inverseSqrt(max(max(dot(a, a), dot(b, b)), 1e-20)));
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let kind = flora.kinds[v.kind * 2u]; let share = flora.kinds[v.kind * 2u + 1u].x;
  let dx = dpdx(v.at); let dy = dpdy(v.at);
#if LEAF
  let ux = dpdx(v.uv); let uy = dpdy(v.uv);
  let s = textureSample(leaf_sheet, around, v.uv, i32(kind.z));
  let a = textureSample(leaf_side, around, v.uv, i32(kind.z));
  let soft = max(fwidth(s.a), 0.05);
#else
  let uv = v.uv * 64.0;
  let ux = dpdx(uv); let uy = dpdy(uv);
  let s = textureSample(bark_sheet, around, uv, i32(kind.w));
  // the same bark at a tenth of the scale breaks up a long stem's pattern
  let wide = textureSample(bark_sheet, around, uv * 0.13 + 0.37, i32(kind.w)).g;
#endif
  if (v.own.w < 0.999 && dither(v.clip.xy) >= v.own.w) { discard; }
#if LEAF
  let cover = clamp((s.a - 0.5) / soft + 0.5, 0.0, 1.0);
  if (cover <= 0.02) { discard; }
  let c = colour(kind.z, 0.5 * s.g + 0.25 * v.own.y + 0.25 * v.own.x + apart(v.kind, v.own.z), s.b, s.r, 0.0);
  let n = bent(normalize(v.n), (a.rg * 2.0 - 1.0) * 0.75, dx, dy, ux, uy);
  return vec4f(crown(Crown(c, n, v.own.x, a.b * step(0.6, s.b) * (0.2 + 0.8 * smoothstep(0.0, 0.5, share)), v.stand.x, v.stand.y, share), v.at, sunlit_once(v.at + v.clear, v.stand.z)), cover);
#else
  let c = colour(kind.z, 0.0, 0.0, s.r * (0.75 + 0.5 * wide), s.g) * (0.85 + 0.3 * v.own.z);
  let n = bent(normalize(v.n), s.ba * 2.0 - 1.0, dx, dy, ux, uy);
  return vec4f(crown(Crown(c, n, v.own.x * clamp(0.6 + 0.5 * s.r, 0.0, 1.0), 0.0, v.stand.x, v.stand.y, share), v.at, sunlit_once(v.at, v.stand.z)), 1);
#endif
}
