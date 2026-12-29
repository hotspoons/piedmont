// What a boat does to the water, from above, laid into a map of it that the water reads (water.wgsl): the two arms of its waves and those
// that run across behind it, and the foam. Everything goes by where in the wake a place is, so it moves as the boat does and runs on when the boat stops.
struct Look { /** where its middle is, and one over half of how wide it is; how wide a dot of it is, m */ at: vec4f }
@group(0) @binding(0) var<uniform> look: Look;
struct V { @builtin(position) clip: vec4f, @location(0) at: vec2f, @location(1) right: vec2f, @location(2) on: vec4f, @location(3) boat: vec4f }
@vertex fn vertex(@location(0) at: vec4f, @location(1) on: vec4f, @location(2) boat: vec4f) -> V {
  let p = (at.xy - look.at.xy) * look.at.z;
  return V(vec4f(p.x, -p.y, 0.5, 1), at.xy, at.zw, on, boat);
}
fn chance(p: vec2f) -> f32 { let w = p - 4093.0 * floor(p / 4093.0); var q = fract(w.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance(i), chance(i + vec2f(1, 0)), u.x), mix(chance(i + vec2f(0, 1)), chance(i + vec2f(1, 1)), u.x), u.y);
}
const TAU = 6.2831853;
/// how high the water stands there, how it leans east and south, and how much of it is churned white
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let off = abs(v.on.x); let age = v.on.y; let back = v.on.z; let fast = max(v.on.w, 0.3); let half_ = v.boat.x; let long = v.boat.y; let hard = v.boat.z; let open = v.boat.w;
  let r = normalize(v.right + vec2f(1e-5, 0)); let ahead = vec2f(r.y, -r.x); let side = select(-1.0, 1.0, v.on.x >= 0.0);
  let edge = half_ + min(back * open, 45.0);
  // the arms: crests that stand slantwise in them, as long as the boat's speed makes them, but no longer than its hull can
  let own = TAU * fast * fast / 9.81; let l = min(0.67 * own, 1.5 * long); let k = TAU / l; let turn = normalize(vec2f(0.816, 0.577 * open / 0.354));
  let wide = 0.3 * l + 0.07 * back; let there = (off - edge * 0.94) / wide;
  let seen = smoothstep(2.2, 4.5, l / look.at.w);
  let a = seen * hard * 0.19 * half_ * exp(-there * there - age * 0.11) / sqrt(1.0 + back / (4.0 * long)) * smoothstep(0.0, 0.5 * long, back);
  let w = k * (off * turn.x - back * turn.y);
  // and those across, between them
  let k2 = TAU / own; let b = smoothstep(2.2, 4.5, own / look.at.w) * hard * 0.06 * half_ * (1.0 - smoothstep(0.5 * edge, edge, off)) * exp(-age * 0.25) * smoothstep(long, 1.6 * long, back) * (1.0 - smoothstep(30.0, 60.0, own));
  let high = a * cos(w) + b * cos(k2 * back);
  let out_ = -a * k * turn.x * sin(w); let astern = a * k * turn.y * sin(w) - b * k2 * sin(k2 * back);
  let lean = r * side * out_ - ahead * astern;
  // the foam: churned water down the middle that goes in seconds, lines along the edges that last, and round the hull. Nothing in it runs straight, the less the older it is
  let wander = (noise(v.at * 0.8 + 3.0) - 0.5) * 0.9 + (noise(v.at * 2.3) - 0.5) * 0.6; let astern_ = max(back - long, 0.0) / fast;
  let mid = 0.3 + half_ * 0.55 + 0.2 * astern_; let churn = (1.0 - smoothstep(mid * 0.35, mid * 1.3, off + wander * mid * 0.75)) * exp(-astern_ * 0.36) * smoothstep(0.85 * long, long, back);
  let line = half_ + min(back * open * 0.55, 9.0); let thin = 0.3 + 0.09 * age;
  let arm = exp(-pow((off + wander * thin * 1.5 - line) / thin, 2.0)) * exp(-age * 0.3) * 0.8 * smoothstep(0.1 * long, 0.5 * long, back);
  let between = (1.0 - smoothstep(line * 0.6, line, off)) * 0.24 * exp(-age * 0.4) * smoothstep(0.85 * long, long, back);
  return vec4f(high, lean, clamp(max(max(churn * 1.1, arm), between) * smoothstep(0.0, 0.6, hard), 0.0, 1.0));
}
