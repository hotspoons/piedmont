#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// Rain and snow (Precipitation of visuals/weather.ts): a box of them goes with the eye, but each keeps its place in the
// world and comes round again at the other side, so that one drives through them. Where each is comes out of its number.
struct Fall {
  /// how wide the box is, m; how many; how much one wanders; how much it covers
  box_: vec4f,
  /// metres a second; how long one is
  way: vec4f,
  /// how far they have come at that, within the box; how wide one is
  gone: vec4f, tint: vec4f,
}
@group(1) @binding(0) var<uniform> fall: Fall;
/// The picture of the ground from above that the grass is planted on (field.wgsl): its west and north edge, dots a metre, dots
/// a side; the height it counts from. In it is the highest there is, so what comes to be under that is under a roof
struct Over { box: vec4f, how: vec4f }
@group(1) @binding(1) var<uniform> over: Over;
@group(1) @binding(2) var over_map: texture_2d<f32>;
fn roofed(p: vec3f) -> bool {
  let c = (p.xz - over.box.xy) * over.box.z;
  if (over.box.z <= 0.0 || any(c < vec2f(0)) || any(c >= vec2f(over.box.w))) { return false; }
  return p.y < textureLoad(over_map, vec2i(c), 0).r + over.how.x - 0.1;
}
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) uv: vec2f, @location(2) @interpolate(flat) fade: f32 }
// How clear rain is. A drop is two millimetres across and gone past in a moment: what one sees of it is a faint thread, and
// of many threads the greyness. So a streak has no hard middle and thin ends, it is drawn no thinner than a dot of the
// picture and pays for that in what it covers, and those right before the eye, which would be bars, are left out.
fn chance(n: u32) -> f32 { var x = n ^ 0x5bd1e995u; x = (x ^ (x >> 15u)) * 0x2c1b3c6du; x = (x ^ (x >> 12u)) * 0x297a2d39u; return f32((x ^ (x >> 15u)) >> 8u) / 16777216.0; }
fn round_() -> f32 { return 1.0 - smoothstep(1.5, 4.0, fall.way.w / max(fall.gone.w, 1e-5)); }
@vertex fn vertex(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> V {
  let size = vec3f(fall.box_.x, fall.box_.x * 0.6, fall.box_.x); let eye = frame.eye.xyz; let time = frame.eye.w;
  let own = vec4f(chance(n * 3u + 1u), chance(n * 7u + 2u), chance(n * 11u + 3u), chance(n * 13u + 5u));
  let origin = eye - size * 0.5;
  let wander = vec3f(sin(time * 1.6 + own.w * 31.4), 0, cos(time * 1.3 + own.w * 17.7)) * fall.box_.z * 0.6;
  let q = (own.xyz * size + fall.gone.xyz + wander - origin) / size;
  let world = origin + (q - floor(q)) * size;
  if (roofed(world) || distance(world, eye) < fall.tint.w) { return V(vec4f(0, 0, 2, 1), world, vec2f(0), 0.0); }
  // a streak hangs along its own way, so rain leans with the wind
  let way = normalize(fall.way.xyz + 1e-4); let far = distance(world, eye);
  let side = normalize(cross(way, (eye - world) / max(far, 1e-3)) + vec3f(1e-5, 0, 0));
  let c = vec2f(f32((0x1au >> i) & 1u), f32((0x34u >> i) & 1u));
  // never thinner than a dot, or it would flicker; what it is widened by it covers less
  let dot_ = 2.0 * length(frame.up.xyz) * far / max(frame.size.y, 1.0); let wide = max(fall.gone.w, dot_ * 1.25);
  let thin = fall.gone.w / wide * mix(smoothstep(1.5, 8.0, far), 1.0, round_());
  let at = world + side * (c.x - 0.5) * wide + way * (0.5 - c.y) * fall.way.w;
  return V(frame.clip * vec4f(at, 1), at, c, thin * (1.0 - smoothstep(0.6, 1.0, length(world.xz - eye.xz) / (size.x * 0.5))));
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // a streak is soft across and runs out to nothing at both ends; a flake is round
  let q = (v.uv - 0.5) * 2.0; let r = round_();
  let a = mix((1.0 - smoothstep(0.0, 1.0, abs(q.x))) * (1.0 - smoothstep(0.1, 1.0, abs(q.y))), 1.0 - smoothstep(0.25, 1.0, length(q)), r) * fall.box_.w * v.fade;
  if (a < 0.004) { discard; }
  // it has no light of its own. A drop is a lens and shows the bright side of the sky, a flake is a white thing
  let light = 0.5 * frame.sky.rgb + 0.5 * frame.side.rgb + 0.3 * frame.sun.rgb * cloud_lit(v.at);
  return vec4f(hazed(fall.tint.rgb * light * mix(1.2, 1.15, r), v.at), a);
}
