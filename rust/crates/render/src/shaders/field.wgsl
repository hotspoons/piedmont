#include "spot.wgsl"
// The ground from above, for what is planted on it (flora/groundmap.ts): how high it is over `box.w`, how much of it is grass, how tall that stands, how
// much litter lies there. What is no ground (without GROUND: streets, walks, houses) grows nothing.
/// the middle, east and south; half of how wide it is; the height it counts from
@group(2) @binding(0) var<uniform> box_: vec4f;
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, /** what it was told of a pond (`over_water`) */ @location(3) told: f32 }
fn above(p: vec3f) -> vec4f { return vec4f((p.x - box_.x) / box_.z, (box_.y - p.z) / box_.z, (p.y - box_.w) / 256.0 + 0.5, 1); }
#if GROUND
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f) -> V { return V(above(p), p, vec4f(n.xyz, f32(u32(round(max(-n.w, 0.0) * 32767.0)) % 8191u) / 8190.0), uv, max(n.w, 0.0)); }
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let low = bright(textureSampleBias(photo, held, v.uv, 2.5).rgb);
  let m = cared(textureSample(cover_map, held, v.uv), v.at.xz, sown(textureGather(2, cover_map, held, v.uv)));
  let about = textureSampleBias(cover_map, held, v.uv, 3.0).r;
  let wide = textureSample(litter_map, repeated, TURN * v.at.xz * 0.115 + 0.31).g;
  let over = over_water(v.at, v.told); let s = banked(spot_of(v.at, normalize(v.n.xyz), paved(m, low), about, wide, 0.0, 0.02), v.at, over).spot;
  let dry = 1.0 - smoothstep(0.1, 0.4, v.n.w);
  return vec4f(v.at.y - box_.w, s.grass * s.known * dry, s.tall, clamp(s.litter, 0.0, 1.0) * s.known * dry);
}
#else
@vertex fn vertex(@location(0) p: vec3f) -> V { return V(above(p), p, vec4f(0, 1, 0, 0), vec2f(0), 0.0); }
@fragment fn fragment(v: V) -> @location(0) vec4f { return vec4f(v.at.y - box_.w, 0, 0, 0); }
#endif
