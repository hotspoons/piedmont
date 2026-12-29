#include "flora.wgsl"
// What a tree throws its shadow with: near by its leaves (LEAF) or its wood, about a third of them grown to cover the same; far off (CARD) one card toward the sun.
@group(0) @binding(0) var<uniform> sight: mat4x4f;
struct V { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) kind: u32 }
#if CARD
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) place: vec4f, @location(1) marks: vec4u, @location(2) turn: vec2f) -> V {
  let t = tree(place, marks, turn);
  let kind = flora.kinds[t.kind * 2u];
  let y = t.tall / kind.x;
  let pitch = clamp(asin(clamp(flora.sun.y, 0.0, 1.0)), 0.0, 2.0 * PITCH);
  let yaw = atan2(flora.sun.x, flora.sun.z);
  let f = facing(yaw, pitch);
  let s = sides(vec4f(t.tall, kind.y * y * t.wide, 0, 0), pitch) * flora.kinds[t.kind * 2u + 1u].y;
  let on = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i % 6u];
  let turns = floor(fract((yaw - t.yaw) / 6.2831853 + 2.0) * 8.0 + 0.5) % 8.0;
  let uv = (vec2f(turns, floor(pitch / PITCH + 0.5)) + clamp(on * vec2f(0.5, -0.5) + 0.5, vec2f(0.004), vec2f(0.996))) / vec2f(8, 3);
  return V(sight * vec4f(t.at + vec3f(0, t.tall * 0.5, 0) + f.across * on.x * s.x + f.up * on.y * s.y, 1), uv, t.kind);
}
@fragment fn fragment(v: V) { if (textureSample(card_sheet, around, v.uv, i32(v.kind)).a * 1.2 < dither(v.clip.xy) * 0.8 + 0.15) { discard; } }
#else
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) off: vec4f, @location(4) own: vec4f, @location(5) place: vec4f, @location(6) marks: vec4u, @location(7) turn: vec2f, @location(8) lean: vec2f) -> V {
  var t = tree(place, marks, turn); t.lean = lean;
#if LEAF
  let k = keep(dots(t.at, t.own), 90.0, 20.0, 0.12);
  return V(sight * vec4f(sprig(t, p, off, own, k, true, sqrt(max(k, 0.4))), 1), uv, t.kind);
#else
  return V(sight * vec4f(sprig(t, p, off, own, keep(dots(t.at, t.own), 110.0, 20.0, 0.12), false, 1.0), 1), uv, t.kind);
#endif
}
#if LEAF
@fragment fn fragment(v: V) { if (textureSample(leaf_sheet, around, v.uv, i32(flora.kinds[v.kind * 2u].z)).a < 0.5) { discard; } }
#else
@fragment fn fragment(v: V) {}
#endif
#endif
