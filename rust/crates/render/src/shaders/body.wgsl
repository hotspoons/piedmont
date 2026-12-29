#include "light.wgsl"
#include "dome.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "dirt.wgsl"
#include "car_look.wgsl"
#include "dent.wgsl"
// A vehicle from somebody's own file (crates/model): its materials and pictures as glTF has them. What it is on, a corner
// says in the fourth of its way (`Mark` of model/src/words.rs), and the rows are those of any thing (thing.wgsl).
/// `how`: metal, rough, how strong the bumps are, how much of a clear coat; `glow`: and below how much of its picture there is a hole; `lies`: of each picture how
/// it is turned and stretched, and then how far it is moved, by which of a corner's two places it lies, and of the last how much it counts
struct Look { colour: vec4f, how: vec4f, glow: vec4f, lies: array<vec4f, 10> }
@group(1) @binding(0) var<uniform> look: Look;
@group(1) @binding(1) var base_map: texture_2d<f32>;
@group(1) @binding(2) var how_map: texture_2d<f32>;
@group(1) @binding(3) var bump_map: texture_2d<f32>;
@group(1) @binding(4) var glow_map: texture_2d<f32>;
@group(1) @binding(5) var shade_map: texture_2d<f32>;
fn laid(i: u32, uv: vec4f) -> vec2f { let m = look.lies[i * 2u]; let o = look.lies[i * 2u + 1u]; let p = select(uv.xy, uv.zw, o.z > 0.5); return vec2f(dot(m.xy, p), dot(m.zw, p)) + o.xy; }
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) uv: vec4f, @location(3) tint: vec4f, @location(4) @interpolate(flat) what: vec4u, /** how far up it, 0 to 1 */ @location(5) up: f32 }
fn put(a: vec4f, b: vec4f, c: vec4f, p: vec4f) -> vec3f { return vec3f(dot(a, p), dot(b, p), dot(c, p)); }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec4f, @location(3) tint: vec4f, @location(4) a: vec4f, @location(5) b: vec4f, @location(6) c: vec4f, @location(7) own: vec4u) -> V {
  var q = p; var faces = n.xyz;
  if ((own.z | own.w) != 0u) { q = p + dent_at(p, own); faces = dent_faces(p, n.xyz, own); }
  let at = put(a, b, c, vec4f(q, 1)); let top = max(f32(own.y >> 24u) / 50.0, 0.3);
  return V(frame.clip * vec4f(at, 1), at, put(a, b, c, vec4f(faces, 0)), uv, vec4f(tint.rgb * tint.rgb, tint.a), vec4u(u32(round(n.w * 127.0)), own.y & 255u, (own.y >> 8u) & 255u, own.x >> 24u), clamp((at.y - b.w) / top, 0.0, 1.0));
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let ax = dpdx(v.at); let ay = dpdy(v.at); let lies = laid(2u, v.uv); let ux = dpdx(lies); let uy = dpdy(lies);
  let base = textureSample(base_map, repeated, laid(0u, v.uv)); let how = textureSample(how_map, repeated, laid(1u, v.uv)); let bump = textureSample(bump_map, repeated, lies).xy; let lit_map = textureSample(glow_map, repeated, laid(3u, v.uv)).rgb;
  let reached = mix(1.0, textureSample(shade_map, repeated, laid(4u, v.uv)).r, look.lies[9].w);
  let whole = look.colour * base * v.tint;
  if (whole.a < look.glow.w) { discard; }
  let see = normalize(frame.eye.xyz - v.at);
  var n = normalize(v.n); if (dot(n, see) < -0.05) { n = -n; }
  // the picture of its bumps lies along the two ways its places run; a picture's down is the other way round
  let face = cross(ax, ay); let s = sign(dot(face, n)); let px = cross(ay, n) * s; let py = cross(n, ax) * s;
  let t = px * ux.x + py * uy.x; let b = px * ux.y + py * uy.y; let long = max(dot(t, t), dot(b, b));
  if (long > 1e-20) { let m = (bump * 2.0 - 1.0) * look.how.z; let k = inverseSqrt(long); n = normalize(t * k * m.x - b * k * m.y + n * sqrt(max(1.0 - dot(m, m), 0.04))); }
  let open = mix(0.45, 1.0, smoothstep(-0.6, 0.5, n.y)) * mix(0.6, 1.0, smoothstep(0.0, 0.35, v.up)) * reached;
  let mark = v.what.x; let says = v.what.z; let on = f32(v.what.y) / 255.0; let glass = mark == 2u;
  kept = f32(v.what.w) / 255.0;
  var o = Surface(whole.rgb, n, clamp(look.how.y * how.g, 0.05, 1.0), clamp(look.how.x * how.b, 0.0, 1.0), open);
  o = soiled(o, v.at, normalize(face + vec3f(0, 1e-12, 0)) * select(-1.0, 1.0, s > 0.0), 100.0 + 155.0 * v.up, max(length(ax), length(ay)));
  o = rained_on(o, v.at);
  let sun = sunlit(v.at, n);
  var c = lit(o, v.at, sun);
  let nv = max(dot(o.n, see), 1e-3); var sent = vec3f(0);
  let shine = 1.0 - smoothstep(0.2, 0.45, o.rough);
  if (shine > 0.0) { let r = reflect(-see, o.n); let f0 = mix(vec3f(0.04), o.colour, o.metal); sent = (mirrored(r) - from_sky(r)) * gloss(f0, o.rough, nv) * o.open * shine; }
  c += sent; coat = look.how.w; shines = vec3f(0);
  c = coated(c, o.n, see, v.at, sun, o.open);
  // lamps shine when they are lit, whatever the file says; all else that glows does so all the time
  let night = frame.lamp.w; var glow = look.glow.rgb * lit_map; let own = max(whole.rgb, vec3f(0.02));
  switch (mark) {
    case 3u: { glow = on * vec3f(1.0, 0.95, 0.86) * (0.6 + 12.0 * night) * mix(vec3f(0.5), own, 0.7); }
    case 4u: { glow = vec3f(1.0, 0.03, 0.015) * (0.25 + 3.0 * night) * (0.5 * on + 2.4 * f32(says & 1u)) * max(own.r, 0.25); }
    case 5u, 6u: { glow = select(0.0, 1.0, (says & select(2u, 4u, mark == 6u)) != 0u) * (2.2 + 5.0 * night) * vec3f(1.0, 0.27, 0.008); }
    case 9u: { glow = select(0.0, 1.0, (says & 8u) != 0u) * (0.8 + 4.0 * night) * vec3f(1.0, 0.98, 0.94); }
    default: { glow *= 0.35 + 3.0 * night; }
  }
  c += glow;
#if CLEAR
  // glass hides more the flatter one looks along it, and what it mirrors is all there
  let hides = 1.0 - (1.0 - clamp(whole.a, 0.0, 1.0)) * (1.0 - 0.96 * pow(1.0 - nv, 5.0)) * select(1.0, 0.96, glass);
  c = mix(max(sent, vec3f(0)) + glow, c, clamp(whole.a / max(hides, 1e-3), 0.0, 1.0));
  return vec4f(hazed(max(c, vec3f(0)), v.at), hides);
#else
  return vec4f(hazed(max(c, vec3f(0)), v.at), 1);
#endif
}
