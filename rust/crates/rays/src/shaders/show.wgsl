// What was gathered so far, as the picture's light. Fewer dots than the picture has are spread over it.
struct Told { size: vec2u, before: u32, seed: u32, bounces: u32, reach: f32, mirrors: f32, spread: f32 }
@group(0) @binding(0) var<uniform> told: Told;
@group(0) @binding(1) var<storage, read> sum: array<vec4f>;
struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Out { let p = vec2f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1)); return Out(vec4f(p, 0, 1), p * vec2f(0.5, -0.5) + 0.5); }
fn at(p: vec2i) -> vec3f { let q = vec2u(clamp(p, vec2i(0), vec2i(told.size) - 1)); let s = sum[q.y * told.size.x + q.x]; return s.rgb / max(s.a, 1.0); }
@fragment fn fragment(v: Out) -> @location(0) vec4f {
  let p = v.uv * vec2f(told.size) - 0.5; let i = vec2i(floor(p + 1e-3)); let f = clamp(p - vec2f(i), vec2f(0), vec2f(1));
  return vec4f(mix(mix(at(i), at(i + vec2i(1, 0)), f.x), mix(at(i + vec2i(0, 1)), at(i + 1), f.x), f.y), 1);
}
@group(0) @binding(2) var ready: texture_2d<f32>;
/// the same of a picture that has every dot
@fragment fn whole(v: Out) -> @location(0) vec4f { return vec4f(textureLoad(ready, vec2i(v.clip.xy), 0).rgb, 1); }
