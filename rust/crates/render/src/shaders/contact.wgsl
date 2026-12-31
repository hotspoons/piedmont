#include "light.wgsl"
#include "shadow.wgsl"
// Shade where things meet: a wall and its lawn, a kerb and its gutter, a tyre and the road. Out of the depth of the
// picture and nothing else. It takes from the light of the sky alone: where the sun or a lamp shines there is little of it.
// First at half the size (`found`), then without its grain (`smoothed`), and then over the picture (`laid`).
@group(1) @binding(0) var deep: texture_depth_multisampled_2d;
/// red: how much of the light is left; green: m to the eye
@group(1) @binding(1) var half_: texture_2d<f32>;
/// m: how far off a thing still takes light from a place; and from where to where, from the eye, it goes out
const REACH = 1.6;
const GOES = vec2f(55.0, 110.0);
const LOOKS = 12;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
/// m straight ahead; a great many where there is nothing, but no more than half a float holds, or the sky's edge is black
fn ahead_of(p: vec2i) -> f32 { return 0.2 / max(textureLoad(deep, clamp(p, vec2i(0), vec2i(textureDimensions(deep)) - 1), 0), 4e-6); }
/// a place from the eye
fn place(p: vec2f, far: f32) -> vec3f { let q = p * frame.size.zw * vec2f(2, -2) + vec2f(-1, 1); return (frame.ahead.xyz + frame.right.xyz * q.x + frame.up.xyz * q.y) * far; }
@fragment fn found(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2i(at.xy) * 2; let far = ahead_of(p);
  if (far > GOES.y) { return vec4f(1, far, 0, 1); }
  let here = place(vec2f(p) + 0.5, far);
  // the way it faces, by the nearer of the neighbours either way
  let l = ahead_of(p - vec2i(1, 0)); let r = ahead_of(p + vec2i(1, 0)); let u = ahead_of(p - vec2i(0, 1)); let b = ahead_of(p + vec2i(0, 1));
  let ax = select(place(vec2f(p) + vec2f(1.5, 0.5), r) - here, here - place(vec2f(p) + vec2f(-0.5, 0.5), l), abs(l - far) < abs(r - far));
  let ay = select(place(vec2f(p) + vec2f(0.5, 1.5), b) - here, here - place(vec2f(p) + vec2f(0.5, -0.5), u), abs(u - far) < abs(b - far));
  var n = normalize(cross(ay, ax)); if (dot(n, here) > 0.0) { n = -n; }
  // looks round it in a spiral, thicker near by, turned otherwise in each of sixteen neighbours
  let wide = min(REACH / (far * length(frame.up.xyz)) * 0.5 * frame.size.y, 0.22 * frame.size.y);
  let cell = vec2u(at.xy) & vec2u(3u); let turn = f32((cell.x * 5u + cell.y * 11u + (cell.x ^ cell.y) * 3u) & 15u) / 16.0;
  var sum = 0.0;
  if (wide > 1.5) { for (var i = 0; i < LOOKS; i++) {
    let t = (f32(i) + 0.3 + 0.7 * fract(turn * 7.0 + 0.5)) / f32(LOOKS); let a = (turn + f32(i) * 0.381966) * 2.0 * PI;
    let q = p + vec2i(vec2f(cos(a), sin(a)) * max(wide * t * t, 1.5 + t));
    let v = place(vec2f(q) + 0.5, ahead_of(q)) - here; let d2 = dot(v, v);
    let near = max(1.0 - d2 / (REACH * REACH), 0.0);
    sum += near * near * max(dot(v, n) - 0.006 - 0.0012 * far, 0.0) / sqrt(d2 + 1e-4);
  } }
  let shut = min(1.0, 1.9 * sum / f32(LOOKS)) * (1.0 - smoothstep(GOES.x, GOES.y, far));
  // what of the light comes from somewhere is not stopped by what stands about
  let world = here + frame.eye.xyz;
  let straight = frame.sun.rgb * max(dot(n, frame.lamp.xyz), 0.0) * sunlit_once(world + n * 0.04, 0.0) + lamps_on(world, n) * 0.8; let all_round = from_sky(n);
  let s = dot(straight, vec3f(0.3, 0.6, 0.1)); let k = dot(all_round, vec3f(0.3, 0.6, 0.1));
  // (a wet street is what it mirrors, more than what falls on it)
  let left = 1.0 - shut * k / max(s + k, 1e-6) * (1.0 - 0.6 * frame.wet.x * smoothstep(0.8, 0.95, n.y));
  return vec4f(left, far, 0, 1);
}
@fragment fn smoothed(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let p = vec2i(at.xy); let most = vec2i(textureDimensions(half_)) - 1; let own = textureLoad(half_, p, 0).rg;
  var sum = 0.0; var all = 0.0;
  for (var j = -2; j < 2; j++) { for (var i = -2; i < 2; i++) {
    let q = textureLoad(half_, clamp(p + vec2i(i, j), vec2i(0), most), 0).rg; let w = 1.0 / (1.0 + pow(abs(q.y - own.y) / (0.02 * own.y + 0.02), 2.0));
    sum += q.x * w; all += w;
  } }
  return vec4f(sum / all, own.y, 0, 1);
}
@fragment fn laid(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let far = ahead_of(vec2i(at.xy));
  if (far > GOES.y) { discard; }
  // the four nearest of the small ones, those as far off as this counting
  let q = at.xy * 0.5 - 0.5; let c = vec2i(floor(q)); let f = q - floor(q); let most = vec2i(textureDimensions(half_)) - 1;
  var sum = 0.0; var all = 0.0;
  for (var j = 0; j < 2; j++) { for (var i = 0; i < 2; i++) {
    let v = textureLoad(half_, clamp(c + vec2i(i, j), vec2i(0), most), 0).rg;
    let w = (select(f.x, 1.0 - f.x, i == 0) * select(f.y, 1.0 - f.y, j == 0) + 0.01) / (1.0 + pow((v.y - far) / (0.02 * far + 0.01), 2.0));
    sum += v.x * w; all += w;
  } }
  // (where none is anywhere near as far off, as round a leaf before the sky, there is no shade)
  return vec4f(0, 0, 0, 1.0 - (sum + 1e-4) / (all + 1e-4));
}
