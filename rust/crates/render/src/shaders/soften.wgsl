#include "frame.wgsl"
// The clouds' shade with its edges run together a little: the sun is no point, and what passes a rim is scattered.
@group(1) @binding(0) var source: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let one = 1.0 / vec2f(textureDimensions(source));
  var s = vec4f(0);
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { s += textureSampleLevel(source, held, (p.xy + vec2f(f32(i), f32(j)) * 1.2) * one, 0.0) * select(0.25, 0.5, i == 0) * select(0.25, 0.5, j == 0); } }
  return s;
}
