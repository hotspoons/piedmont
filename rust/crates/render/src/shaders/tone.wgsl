#include "frame.wgsl"
#include "stops.wgsl"
// How bright each neighbourhood of the picture is, small and in stops (visuals/localtone.ts): a guided filter, which
// stops at an edge. First the picture made small, then four of these, one way and the other; the second fits a line.
@group(1) @binding(0) var source: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
@fragment fn small(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let cell = vec2f(textureDimensions(source)) / vec2f(MAP_W, max(16.0, round(MAP_W * frame.size.y / frame.size.x)));
  var m = 0.0; var mm = 0.0;
  for (var y = 0; y < 4; y++) { for (var x = 0; x < 4; x++) {
    let s = stops(textureSampleLevel(source, held, (p.xy + (vec2f(f32(x), f32(y)) - 1.5) * 0.25) * cell / vec2f(textureDimensions(source)), 0.0).rgb * frame.film.w);
    m += s; mm += s * s;
  } }
  return vec4f(m / 16.0, mm / 16.0, 0, 1);
}
const REACH = 6;
fn blur(p: vec2f, along: vec2f) -> vec2f {
  let one = 1.0 / vec2f(textureDimensions(source));
  var sum = vec2f(0);
  for (var i = -REACH; i <= REACH; i++) { sum += (1.0 - abs(f32(i)) / f32(REACH + 1)) * textureSampleLevel(source, held, (p + along * f32(i)) * one, 0.0).rg; }
  return sum / f32(REACH + 1);
}
@fragment fn across(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(blur(p.xy, vec2f(1, 0)), 0, 1); }
@fragment fn down(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let s = blur(p.xy, vec2f(0, 1));
#if FIT
  // brightness that varies less than this in a window, stops squared, is texture; more is an edge
  let v = max(s.y - s.x * s.x, 0.0);
  let a = v / (v + 0.55);
  return vec4f(a, s.x * (1.0 - a), 0, 1);
#else
  return vec4f(s, 0, 1);
#endif
}
