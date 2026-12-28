#include "frame.wgsl"
// The sun's shadow in four boxes round the eye, each four times as wide as the last (visuals/csm.ts).
@group(0) @binding(8) var shadow_map: texture_depth_2d_array;
@group(0) @binding(9) var compared: sampler_comparison;
const SIDE = 2048.0;
fn shadow_at(c: i32, p: vec3f) -> vec3f { let q = vec4f(p, 1); return vec3f(dot(frame.shade[c * 3], q), dot(frame.shade[c * 3 + 1], q), dot(frame.shade[c * 3 + 2], q)); }
/// more than nothing inside box `c`, and 1 a tenth of it from its edge
fn shadow_inside(p: vec3f) -> f32 { let l = abs(p.xy - 0.5); return select(-1.0, (0.5 - max(l.x, l.y) - 4.0 / SIDE) * 10.0, p.z >= 0.0 && p.z <= 1.0); }
/// a 5 x 5 tent out of nine taps: smooth, and with no noise in it
fn shadow_tap(c: i32, at: vec3f, n: vec3f) -> f32 {
  // off the surface by a dot or so, and by more as the light grazes it
  let nl = clamp(dot(n, frame.lamp.xyz), 0.0, 1.0);
  let dot_ = frame.shade_dot[c];
  let p = shadow_at(c, at + n * dot_ * (0.6 + 2.0 * sqrt(1.0 - nl * nl)));
  let z = p.z - dot_ * frame.shade_span[c] * 0.75;
  let px = p.xy * SIDE; let whole = floor(px + 0.5); let st = px + 0.5 - whole;
  let base = (whole - 0.5) / SIDE;
  var w = array(4.0 - 3.0 * st, vec2f(7), 1.0 + 3.0 * st);
  var o = array(((3.0 - 2.0 * st) / w[0] - 2.0) / SIDE, (3.0 + st) / 7.0 / SIDE, (st / w[2] + 2.0) / SIDE);
  var s = 0.0;
  for (var j = 0; j < 3; j++) { for (var i = 0; i < 3; i++) { s += w[i].x * w[j].y * textureSampleCompareLevel(shadow_map, compared, base + vec2f(o[i].x, o[j].y), c, z); } }
  return s / 144.0;
}
// What the clouds leave of the sun (cloudshade.wgsl): x how much comes through, y how high in km the cloud stands that stops it.
@group(0) @binding(10) var cloud_shade: texture_2d<f32>;
/// how much of the sun the clouds let through to here; all of it above them
fn cloud_lit(at: vec3f) -> f32 {
  if (frame.cloud_at.w < 0.5) { return 1.0; }
  let up = at.y - frame.cloud_at.z;
  let d = at.xz - frame.cloud_sun.xy * up - frame.cloud_at.xy;
  // smooth from dot to dot, by a cubic out of four looks: a dot is tens of metres wide near by
  let px = (d / (length(d) + 7000.0) * 0.5 + 0.5) * 512.0 - 0.5; let i = floor(px); let f = px - i; let g = 1.0 - f;
  let w0 = g * g * g / 6.0; let w1 = (4.0 + 3.0 * f * f * f - 6.0 * f * f) / 6.0; let w3 = f * f * f / 6.0; let a = w0 + w1; let b = 1.0 - a;
  let q = vec4f(i - 0.5 + w1 / a, i + 1.5 + w3 / b) / 512.0;
  let s = a.y * (a.x * textureSampleLevel(cloud_shade, held, q.xy, 0.0).rg + b.x * textureSampleLevel(cloud_shade, held, q.zy, 0.0).rg) + b.y * (a.x * textureSampleLevel(cloud_shade, held, q.xw, 0.0).rg + b.x * textureSampleLevel(cloud_shade, held, q.zw, 0.0).rg);
  return mix(s.x, 1.0, smoothstep(-0.3, 0.3, up * 0.001 - s.y));
}
/// how much of the sun reaches a place on a surface that faces `n`
fn sunlit(at: vec3f, n: vec3f) -> f32 { return in_shadow(at, n) * cloud_lit(at); }
fn in_shadow(at: vec3f, n: vec3f) -> f32 {
  if (dot(n, frame.lamp.xyz) <= 0.0) { return 0.0; }
  for (var c = 0; c < 4; c++) {
    let inside = shadow_inside(shadow_at(c, at));
    if (inside <= 0.0) { continue; }
    let s = shadow_tap(c, at, n);
    if (inside >= 1.0) { return s; }
    var next = 1.0;
    if (c < 3 && shadow_inside(shadow_at(c + 1, at)) > 0.0) { next = shadow_tap(c + 1, at, n); }
    return mix(next, s, inside);
  }
  return 1.0;
}
/// how much of the sun reaches a place among leaves or blades, by one look at the shadow: they are too many and too small for more. `off`: how far toward the sun it is
/// looked for in the wide boxes, where a tree throws the shadow of a card through its own middle.
fn sunlit_once(at: vec3f, off: f32) -> f32 {
  // (one look at the clouds as well: a cloud's rim is wide)
  var cloud = 1.0;
  if (frame.cloud_at.w > 0.5) { let d = at.xz - frame.cloud_sun.xy * (at.y - frame.cloud_at.z) - frame.cloud_at.xy; let s = textureSampleLevel(cloud_shade, held, d / (length(d) + 7000.0) * 0.5 + 0.5, 0.0).rg; cloud = mix(s.x, 1.0, smoothstep(-0.3, 0.3, (at.y - frame.cloud_at.z) * 0.001 - s.y)); }
  for (var c = 0; c < 4; c++) {
    let q = select(at + frame.lamp.xyz * frame.shade_dot[c] * 2.0, at + frame.lamp.xyz * off, c > 1);
    let p = shadow_at(c, q);
    if (shadow_inside(p) > 0.0) { return cloud * textureSampleCompareLevel(shadow_map, compared, p.xy, c, p.z - frame.shade_dot[c] * frame.shade_span[c] * 0.75); }
  }
  return cloud;
}
