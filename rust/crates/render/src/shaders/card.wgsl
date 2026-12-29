#include "crown.wgsl"
// A tree far off: one card that faces the eye, with a picture of the same tree from about there. The picture holds no light, only facts, so that an
// evening or a season reaches it as it reaches the mesh.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, /// -1 to 1 over the card
  @location(1) on: vec2f, /// which picture round and up, with the way to the next in the fraction
  @location(2) @interpolate(flat) view: vec2f, /// how deep in a wood, own number, how much of it is a card, how far its crown reaches
  @location(3) @interpolate(flat) own: vec4f, @location(4) @interpolate(flat) kind: u32, @location(5) @interpolate(flat) yaw: f32 }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) place: vec4f, @location(1) marks: vec4u, @location(2) turn: vec2f) -> V {
  let t = tree(place, marks, turn);
  let kind = flora.kinds[t.kind * 2u];
  // (a low plant is gone before it is a dot high)
  let d = dots(t); let part = select(0.0, 1.0 - meshed(d), spared(t)) * select(1.0, smoothstep(1.5, 4.0, d * flora.kinds[t.kind * 2u + 1u].z * t.tall), flora.kinds[t.kind * 2u + 1u].z > 1.0);
  let y = t.tall / kind.x; let wide = y * t.wide;
  let mid = t.at + vec3f(0, t.tall * 0.5, 0);
  let to = frame.eye.xyz - mid;
  let pitch = clamp(atan2(to.y, length(to.xz)), 0.0, 2.0 * PITCH);
  let yaw = atan2(to.x, to.z);
  let f = facing(yaw, pitch);
  let s = sides(vec4f(kind.x * y, kind.y * wide, 0, 0), pitch);
  let on = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i % 6u];
  let at = mid + (f.across * on.x * s.x + f.up * on.y * s.y) * select(0.0, 1.0, part > 0.0 && flora.kinds[t.kind * 2u + 1u].y > 0.0);
  return V(frame.clip * vec4f(at, 1), at, on, vec2f(fract((yaw - t.yaw) / 6.2831853 + 2.0) * 8.0, pitch / PITCH), vec4f(t.stand, t.own, part, kind.y * wide), t.kind, t.yaw);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let kind = flora.kinds[v.kind * 2u]; let share = flora.kinds[v.kind * 2u + 1u].x;
  let d = dither(v.clip.xy); let e = dither(v.clip.yx + 47.0);
  // the nearest picture, and halfway to the next some dots of both
  let turn = (floor(v.view.x) + step(e, smoothstep(0.3, 0.7, fract(v.view.x)))) % 8.0;
  let high = min(floor(v.view.y) + step(e, smoothstep(0.3, 0.7, fract(v.view.y))), 2.0);
  let uv = clamp(v.on * 0.5 + 0.5, vec2f(0.004), vec2f(0.996));
  let size = vec2f(1.0 / 8.0, 1.0 / 3.0);
  let at = (vec2f(turn, high) + vec2f(uv.x, 1.0 - uv.y)) * size;
  let layer = i32(v.kind);
  let gx = dpdx(v.on) * vec2f(0.5, -0.5) * size; let gy = dpdy(v.on) * vec2f(0.5, -0.5) * size;
  let s = textureSampleGrad(card_sheet, around, at, layer, gx, gy);
  let a = textureSampleGrad(card_side, around, at, layer, gx, gy);
  if (d < 1.0 - v.own.z || s.a < 0.06) { discard; }
  let m = s.rgb / s.a; let f = a / s.a;
  let way = facing(turn * YAW + v.yaw, high * PITCH);
  let xy = f.rg * 2.0 - 1.0;
  let n = normalize(way.across * xy.x + way.up * xy.y + way.to * sqrt(max(1.0 - dot(xy, xy), 0.0)));
  let leaf = m.b;
  let c = mix(colour(kind.z, 0.0, 0.0, m.r, 0.3), colour(kind.z, m.g + apart(v.kind, v.own.y), 1.0, m.r, 0.0), smoothstep(0.3, 0.7, leaf));
  // the crown is round: what is nearer than the card's middle is out in the sun
  let place = v.at + way.to * (f.b - 0.5) * 2.0 * v.own.w;
  return vec4f(crown(Crown(c, n, f.a, 0.55 * leaf * (0.2 + 0.8 * smoothstep(0.0, 0.5, share)), v.own.x, uv.y, share), place, sunlit_once(place + clear_of(v.kind, 0.0), v.own.w * 0.8) * mix(0.45, 1.0, smoothstep(0.1, 0.6, f.a))), clamp((s.a - 0.2) * 1.45, 0.0, 1.0));
}
