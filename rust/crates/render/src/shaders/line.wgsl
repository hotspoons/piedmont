#include "light.wgsl"
// A line over the picture: a handle, an outline, a grid. It is never thinner than a dot, and its colour is its own.
struct V { @builtin(position) clip: vec4f, @location(0) tint: vec4f }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) a: vec3f, @location(1) b: vec3f, @location(2) tint: vec4f) -> V {
  let c = vec2f(f32((0x1au >> i) & 1u), f32((0x34u >> i) & 1u));
  let world = mix(a, b, c.y); let to_eye = frame.eye.xyz - world; let far = length(to_eye);
  let side = normalize(cross(b - a, to_eye) + vec3f(1e-5, 0, 0));
  let dot_ = far * length(frame.up.xyz) * 2.0 / frame.size.y;
  let at = world + side * (c.x - 0.5) * max(0.08, dot_ * 1.6);
  return V(frame.clip * vec4f(at, 1), tint);
}
@fragment fn fragment(v: V) -> @location(0) vec4f { return v.tint; }
