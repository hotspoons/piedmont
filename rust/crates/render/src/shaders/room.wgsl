#include "frame.wgsl"
// The room behind a window (visuals/windows.ts): no hole and no mesh, only the way one looks through the pane, followed
// to whichever wall of a box it meets.
const LIT = 0.35;
fn pick(n: f32) -> f32 { return fract(sin(n * 12.9898 + 78.233) * 43758.5453); }
fn pick2(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
/// `uv`: where on the pane; `d`: the way one looks, x along the wall, y up and z in; `soft`: a dot, in parts of the pane. Its colour, and how much of that is a lamp
fn room(uv: vec2f, id: f32, size: vec2f, way: vec3f, soft: f32) -> vec4f {
  let d = vec3f(select(way.xy, vec2f(1e-4), abs(way.xy) < vec2f(1e-4)), max(way.z, 0.05));
  let wide = max(size.x * 1.8, 3.2); let deep = 3.6;
  let low = -(size.y * 0.5 + 0.8); let high = size.y * 0.5 + 0.7;
  let o = vec3f((uv - 0.5) * size, 0);
  let tx = (sign(d.x) * wide * 0.5 - o.x) / d.x; let ty = (select(low, high, d.y > 0.0) - o.y) / d.y; let tz = deep / d.z;
  let hit = o + d * min(min(tx, ty), tz);
  let q = clamp(vec3f(hit.x / wide + 0.5, (hit.y - low) / (high - low), hit.z / deep), vec3f(0), vec3f(1));
  let s1 = pick(id + 1.3); let s2 = pick(id * 1.7 + 19.4); let lit_ = step(1.0 - LIT, pick(id * 0.7 + 63.2));
  let bulb = select(mix(vec3f(0.87, 0.91, 1), vec3f(0.62, 0.71, 1), s2), mix(vec3f(1, 0.72, 0.27), vec3f(1, 0.89, 0.61), s1), s2 >= 0.18);
  let paint = mix(mix(vec3f(0.6, 0.55, 0.45), vec3f(0.43, 0.48, 0.51), s1), vec3f(0.73, 0.68, 0.59), s2 * 0.6);
  let wall = mix(paint, paint * 0.5, 1.0 - smoothstep(0.04, 0.06, q.y));
  let a = smoothstep(vec3f(0), vec3f(0.16), q) * smoothstep(vec3f(0), vec3f(0.16), 1.0 - q);
  var c: vec3f; var corner: f32;
  if (tz <= min(tx, ty)) {
    corner = a.x * a.y; c = wall;
    if (abs(q.x - mix(0.24, 0.76, s1)) < 0.09 && q.y < 0.68) { c = select(vec3f(0.35, 0.27, 0.19), vec3f(0.22, 0.22, 0.24), s2 >= 0.5); }
    let f = abs(q.xy - vec2f(select(0.72, 0.28, s1 >= 0.5), 0.56));
    if (f.x < 0.085 && f.y < 0.095) { c = vec3f(0.08, 0.07, 0.06); }
    if (f.x < 0.065 && f.y < 0.075) { c = mix(vec3f(0.17, 0.23, 0.29), vec3f(0.48, 0.35, 0.23), fract(s1 + s2)); }
  } else if (ty <= tx) {
    corner = a.x * a.z;
    if (d.y > 0.0) { c = mix(mix(paint, vec3f(0.91, 0.89, 0.84), 0.28), bulb * mix(0.85, 3.8, lit_), 1.0 - smoothstep(0.11, 0.18, length(q.xz - 0.5))); }
    else {
      c = mix(vec3f(0.29, 0.2, 0.13), vec3f(0.42, 0.3, 0.19), s1) * (1.0 - step(0.92, fract(q.x * 7.0)) * 0.3);
      if (abs(q.x - 0.5) < 0.28 && abs(q.z - 0.58) < 0.25) { c = mix(c, mix(vec3f(0.48, 0.23, 0.2), vec3f(0.23, 0.34, 0.38), s2), 0.88); }
    }
  } else { corner = a.y * a.z; c = wall; }
  c *= mix(0.66, 1.0, corner) * mix(1.0, 0.42, q.z);
  // curtains just inside the glass, drawn part of the way
  let c1 = pick(id * 2.3 + 41.2);
  var w = smoothstep(vec2f(0.18), vec2f(1), vec2f(c1, pick(id * 3.1 + 17.9))); w = w * w * 0.48;
  let cu = clamp(uv.x + d.x / d.z * 0.06, 0.0, 1.0); let aa = soft + 0.015;
  let drawn = max(select(0.0, 1.0 - smoothstep(w.x - aa, w.x + aa, cu), w.x > 0.03), select(0.0, smoothstep(1.0 - w.y - aa, 1.0 - w.y + aa, cu), w.y > 0.03));
  var cloth = array(vec3f(0.79, 0.75, 0.65), vec3f(0.54, 0.48, 0.39), vec3f(0.37, 0.44, 0.47), vec3f(0.42, 0.46, 0.35), vec3f(0.55, 0.35, 0.27));
  c = mix(c, cloth[min(u32(fract(s1 * 5.7) * 5.0), 4u)] * (sin(cu * 48.0 + c1 * 6.28) * 0.2 + 0.945) * 0.92, drawn);
  return vec4f(c * mix(vec3f(1), bulb, lit_ * 0.85) * mix(0.85, 1.35, lit_), lit_ * mix(1.0, 0.2, drawn));
}
