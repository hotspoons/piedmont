// the map's picture on the screen, dot for dot, with round corners and a dark edge
struct Lay {
  // left, top, width and height in dots; the screen's width and height, how round its corners are, and how wide its edge
  at: vec4f, size: vec4f,
  // how much of it is there; 1: with a veil at its top; where the pane it is laid on begins, dots
  how: vec4f,
}
@group(0) @binding(0) var<uniform> lay: Lay;
@group(0) @binding(1) var made: texture_2d<f32>;

@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let u = vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u));
  let p = (lay.at.xy - lay.size.w + u * (lay.at.zw + 2 * lay.size.w)) / lay.size.xy;
  return vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1);
}
fn light(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
@fragment fn fragment(@builtin(position) dot: vec4f) -> @location(0) vec4f {
  let p = dot.xy - lay.how.zw - lay.at.xy;
  let half = lay.at.zw * 0.5;
  let r = lay.size.z;
  let q = abs(p - half) - half + r;
  let d = length(max(q, vec2f(0))) + min(max(q.x, q.y), 0) - r;
  let inside = clamp(0.5 - d, 0, 1);
  let edge = clamp(lay.size.w + 0.5 - d, 0, 1) * 0.42;
  var c = textureLoad(made, vec2i(clamp(p, vec2f(0), lay.at.zw - 1)), 0).rgb;
  // (the drawing goes under at its top, where what is far off is)
  c = mix(c, vec3f(0.106, 0.122, 0.133), lay.how.y * 0.78 * clamp(1 - p.y / (lay.at.w * 0.26), 0, 1));
  let a = max(inside, edge) * lay.how.x;
  return vec4f(light(c) * (inside / max(max(inside, edge), 1e-4)), a);
}
