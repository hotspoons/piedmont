#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// Wires: a thread between two places, never thinner than a dot. Where it would be, it lets the more of the sky through.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) @interpolate(flat) thin: f32 }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) a: vec3f, @location(1) b: vec3f) -> V {
  let c = vec2f(f32((0x1au >> i) & 1u), f32((0x34u >> i) & 1u));
  let world = mix(a, b, c.y); let to_eye = frame.eye.xyz - world; let far = length(to_eye);
  let side = normalize(cross(b - a, to_eye) + vec3f(1e-5, 0, 0));
  let dot_ = far * length(frame.up.xyz) * 2.0 / frame.size.y;
  let wide = max(0.03, dot_);
  let at = world + side * (c.x - 0.5) * wide;
  return V(frame.clip * vec4f(at, 1), at, 0.85 * clamp(90.0 / far, 0.0, 1.0));
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let light = 0.4 * frame.sky.rgb + 0.3 * frame.side.rgb + 0.2 * frame.sun.rgb;
  return vec4f(hazed(vec3f(0.008, 0.009, 0.01) * light, v.at), v.thin);
}
