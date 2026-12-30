#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// Fire, smoke and dust, flashes and streaks (`Puff`): a soft dot that faces the eye, with an edge that is torn by a little
// noise of its own, or a ribbon along `axis`. `more`: how much of it is light of its own and not lit, and which one it is.
// With a 1 for the fourth number of `axis` it is the flame of a jet engine instead (`flame`).
/// how many times as wide as its nozzle a flame may be anywhere
const BULGE = 1.6;
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) on: vec2f, @location(2) up: f32, @location(3) @interpolate(flat) colour: vec4f, @location(4) @interpolate(flat) more: vec4f, @location(5) @interpolate(flat) nozzle: vec4f, @location(6) @interpolate(flat) axis: vec3f }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) colour: vec4f, @location(2) axis: vec4f, @location(3) more: vec4f) -> V {
  let q = vec2f(f32((0x1au >> i) & 1u), f32((0x34u >> i) & 1u)) * 2.0 - 1.0;
  let to = frame.eye.xyz - at.xyz; let far = length(to);
  let dot_ = far * 2.0 * length(frame.up.xyz) / max(frame.size.y, 1.0);
  if (axis.w > 0.5) {
    // a card through its middle that faces the eye, as large as the flame is from there
    let long = length(axis.xyz); let mid = at.xyz + axis.xyz * 0.5; let see = frame.eye.xyz - mid; let off = length(see); let f = see / off;
    let across = axis.xyz - f * dot(axis.xyz, f); let flat_ = length(across);
    let u = select(normalize(cross(f, vec3f(0.11, 1, 0.07))), across / max(flat_, 1e-6), flat_ > 0.02 * long); let w = cross(f, u);
    let r = at.w * BULGE; let near = off / max(off - long * 0.5, 0.3 * off);
    let p = mid + (u * q.x * (flat_ * 0.5 + r) + w * q.y * r) * near * 1.1;
    return V(frame.clip * vec4f(p, 1), p, q, 0.0, colour, vec4f(more.xy, 2, 0), at, axis.xyz);
  }
  if (dot(axis.xyz, axis.xyz) > 0.0) {
    // (never thinner than a dot, or it would flicker; what it is widened by it covers less)
    let side = normalize(cross(axis.xyz, to) + vec3f(1e-5, 0, 0)); let wide = max(at.w, dot_ * 1.5);
    let p = at.xyz + axis.xyz * q.x + side * q.y * wide;
    return V(frame.clip * vec4f(p, 1), p, q, 0.0, vec4f(colour.rgb, colour.a * clamp(at.w / wide, 0.35, 1.0)), vec4f(more.x, more.y, 1, 0), at, axis.xyz);
  }
  let a = more.y * 6.2832; let c = cos(a); let s = sin(a);
  let r = vec2f(q.x * c - q.y * s, q.x * s + q.y * c);
  let out_ = normalize(frame.right.xyz) * r.x + normalize(frame.up.xyz) * r.y;
  let p = at.xyz + out_ * at.w;
  // (one that the eye is in would be a wall)
  return V(frame.clip * vec4f(p, 1), p, q, out_.y, vec4f(colour.rgb, colour.a * smoothstep(0.15, 0.9, far / max(at.w, 0.2))), vec4f(more.xy, 0, 0), at, axis.xyz);
}
fn chance(p: vec2f) -> f32 { var q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance(i), chance(i + vec2f(1, 0)), u.x), mix(chance(i + vec2f(0, 1)), chance(i + vec2f(1, 1)), u.x), u.y);
}
/// The flame of a jet engine, gone through from the eye: `nozzle` is the middle of the nozzle and how wide that is, `axis` all of its length, `colour` how strong
/// the knots are, how blue it begins, how bright it is and how much it hides, `more` how restless it is and when it is.
fn flame(v: V) -> vec4f {
  let size = v.nozzle.w; let long = length(v.axis); let a = v.axis / long;
  let o = frame.eye.xyz - v.nozzle.xyz; let d = normalize(v.at - frame.eye.xyz);
  let ox = dot(o, a); let dx = dot(d, a); let op = o - a * ox; let dp = d - a * dx;
  // where the way of the eye is in the drum that is round all of it
  let r = size * BULGE; let qa = max(dot(dp, dp), 1e-7); let qb = dot(op, dp); let root = qb * qb - qa * (dot(op, op) - r * r);
  if (root <= 0.0) { return vec4f(0); }
  let sx = select(dx, 1e-5, abs(dx) < 1e-5); let e0 = -ox / sx; let e1 = (long - ox) / sx;
  let t0 = max(max((-qb - sqrt(root)) / qa, min(e0, e1)), 0.0); let t1 = min((-qb + sqrt(root)) / qa, max(e0, e1));
  if (t1 <= t0) { return vec4f(0); }
  let up = normalize(cross(a, vec3f(0.13, 0.2, 1)));
  let step_ = (t1 - t0) / 28.0; let ds = step_ / size; var tau = 0.0; var sum = vec3f(0);
  for (var i = 0; i < 28; i++) {
    let t = t0 + (f32(i) + 0.5) * step_; let x = (ox + dx * t) / long; let q = op + dp * t; let rr = length(q); let far = x * long / size;
    // it swells a little as it leaves the nozzle, and runs out to a point; its edge is torn, the more the further back
    let torn = noise(vec2f(far * 0.7 - v.more.y * 31.0, dot(q, up) / size * 1.3 + v.more.y * 5.0)) - 0.5;
    let wide = size * (0.92 + 0.9 * x * (1.0 - x)) * pow(max(1.0 - x, 0.0), 0.75) * (1.0 + torn * v.more.x * (0.15 + 0.9 * x)) + 1e-4;
    let k = rr / wide; let thick = exp(-2.2 * k * k) * smoothstep(0.0, 0.03, x) * (1.0 - 0.75 * x);
    // the gas is pressed together again and again behind the nozzle, each time less
    let beat = far / 2.9; let on = (fract(beat) - 0.5) * 4.5; let lens = rr / (size * 0.42 * (1.0 - 0.6 * abs(on) * 0.45));
    let knot = exp(-on * on - 1.6 * lens * lens - 0.3 * floor(beat)) * step(x, 0.86);
    let warm = smoothstep(0.02, 0.5, x + 0.16 * k);
    let hue = mix(mix(vec3f(1, 0.30, 0.05), vec3f(0.22, 0.16, 1.0), v.colour.g), mix(vec3f(1, 0.31, 0.055), vec3f(0.95, 0.17, 0.03), x), warm);
    let go = exp(-tau) * ds;
    sum += (hue * thick * (0.75 + 0.5 * torn * v.more.x) + mix(vec3f(1, 0.66, 0.34), vec3f(0.62, 0.55, 1.0), v.colour.g * (1.0 - warm)) * knot * v.colour.r * 2.4) * go;
    tau += (thick + knot * v.colour.r) * v.colour.a * ds;
  }
  let cover = 1.0 - exp(-tau);
  if (cover < 0.004) { return vec4f(0); }
  // (what it gives is light: it is there however little the flame hides)
  return vec4f(sum * v.colour.b / cover, cover);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  if (v.more.z > 1.5) {
    let f = flame(v);
    if (f.a <= 0.0) { discard; }
    return vec4f(hazed(f.rgb, v.at), f.a);
  }
  if (v.more.z > 0.5) {
    let across = 1.0 - v.on.y * v.on.y; let along = smoothstep(-1.0, -0.6, v.on.x) * smoothstep(1.0, 0.7, v.on.x);
    let a = v.colour.a * across * along;
    if (a < 0.004) { discard; }
    return vec4f(hazed(v.colour.rgb, v.at), a);
  }
  let r = length(v.on);
  if (r > 1.0) { discard; }
  let p = v.on * 1.7 + v.more.y * vec2f(97.0, 61.0);
  let n = noise(p) * 0.55 + noise(p * 2.3 + 7.0) * 0.3 + noise(p * 5.1 + 3.0) * 0.15;
  let thick = smoothstep(1.0, 0.25, r + (n - 0.5) * 1.1) * smoothstep(1.0, 0.8, r);
  let a = v.colour.a * thick;
  if (a < 0.004) { discard; }
  // smoke is lit like a round thing: the sky on top, the sun on the side that is up, and darker where it is thick
  let day = mix(frame.side.rgb, frame.sky.rgb, clamp(v.up * 0.7 + 0.5, 0.0, 1.0)) + frame.sun.rgb * cloud_lit(v.at) * (0.22 + 0.22 * v.up) * (1.25 - 0.6 * thick);
  let own = v.colour.rgb * (0.25 + 1.5 * thick * n);
  return vec4f(hazed(max(mix(v.colour.rgb * day, own, v.more.x), vec3f(0)), v.at), a);
}
