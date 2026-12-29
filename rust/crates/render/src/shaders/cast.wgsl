// what throws a shadow, seen from the sun: only how far it is counts
@group(0) @binding(0) var<uniform> sight: mat4x4f;
#if BLOCK
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) a: vec4f, @location(1) b: vec4f, @location(2) c: vec4f, @location(3) d: vec4f) -> @builtin(position) vec4f {
  let face = i / 6u;
  let q = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i % 6u];
  let side = select(-1.0, 1.0, face % 2u == 0u);
  var o = vec3f(side, q.x, q.y);
  if (face / 2u == 1u) { o = vec3f(q.x, side, q.y); }
  if (face / 2u == 2u) { o = vec3f(q.x, q.y, side); }
  return sight * (mat4x4f(a, b, c, d) * vec4f(o, 1));
}
#else
#if THING
#include "dent.wgsl"
@vertex fn vertex(@location(0) p: vec3f, @location(3) finish: vec4f, @location(4) a: vec4f, @location(5) b: vec4f, @location(6) c: vec4f, @location(7) own: vec4u) -> @builtin(position) vec4f {
  var q = vec4f(p, 1); if (gives(finish.w, own)) { q = vec4f(p + dent_at(p, own), 1); }
  return sight * vec4f(dot(a, q), dot(b, q), dot(c, q), 1); }
#else
#if PLACED
@vertex fn vertex(@location(0) p: vec3f, @location(4) a: vec4f, @location(5) b: vec4f, @location(6) c: vec4f) -> @builtin(position) vec4f { let q = vec4f(p, 1); return sight * vec4f(dot(a, q), dot(b, q), dot(c, q), 1); }
#else
@vertex fn vertex(@location(0) p: vec3f) -> @builtin(position) vec4f { return sight * vec4f(p, 1); }
#endif
#endif
#endif
