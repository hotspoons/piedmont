#include "frame.wgsl"
@group(0) @binding(11) var cloud_picture: texture_2d<f32>;
@group(0) @binding(12) var cloud_far: texture_2d<f32>;
// A bolt of lightning (visuals/lightning.ts): each piece of it a strip that faces the eye, its light added to what is there.
// The cloud it lights from inside is trace.wgsl's.
struct V { @builtin(position) clip: vec4f, @location(0) across: f32, @location(1) part: f32, @location(2) far: f32 }
/// `a`, `b`: from where to where; a.w: how strong it is there; b.w: how bright all of it is at this moment
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> V {
  let q = vec2f(f32((i & 1u) ^ ((i / 3u) & 1u)) * 2.0 - 1.0, f32(((i + 1u) / 3u) & 1u));
  let away = mix(a.xyz, b.xyz, q.y) - frame.eye.xyz; let far = length(away);
  // Metres of glow round the channel. From far off it is never less than a dot and a half, and dimmer for it
  let real = 2.2 * a.w; let wide = max(real, far * 3.0 * length(frame.up.xyz) * frame.size.w);
  let p = frame.eye.xyz + away + normalize(cross(b.xyz - a.xyz, away)) * q.x * wide + (b.xyz - a.xyz) * (q.y - 0.5) * 0.06;
  return V(frame.clip * vec4f(p, 1), q.x, a.w * min(1.0, 0.35 + real / wide) * b.w, far);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let r = abs(v.across); let light = 1.0 - smoothstep(0.12, 0.4, r) + (1.0 - r) * (1.0 - r) * 0.22;
  // clouds and rain hide it where they begin nearer than it is; what stands behind it does not
  let at = v.clip.xy * frame.size.zw;
  let before = 1.0 - smoothstep(0.85, 1.1, textureSampleLevel(cloud_far, held, at, 0.0).y * 1000.0 / v.far);
  let through = 1.0 - textureSampleLevel(cloud_picture, held, at, 0.0).a * before;
  return vec4f(vec3f(0.78, 0.84, 1.0) * light * v.part * through, 0);
}
