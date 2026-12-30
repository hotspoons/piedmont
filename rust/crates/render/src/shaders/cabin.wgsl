#include "light.wgsl"
#include "dome.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// What is round whoever sits in a vehicle (cabin.rs). All of it is in the vehicle's own metres and is drawn from the eye as the
// middle of everything: thirty kilometres from the middle of a map a place in the world is only known to a few millimetres,
// and a dash before one's nose would shake. The sun comes in by the windows alone, and so does the light of the sky.
struct Cabin {
  /// from the vehicle's axes, counted from the eye, to the picture
  clip: mat4x4f,
  /// the same to the world's axes, by rows
  turn: array<vec4f, 3>,
  /// where the eye is in the vehicle; w: how many panes there are
  eye: vec4f,
  /// the way to the sun or the moon in the vehicle; w: how many boxes stand in its way
  sun: vec4f,
  /// how bright the lamps behind the dials are; how hard it rains; seconds; 1: the wipers go
  told: vec4f,
  /// the wipers: where each turns, and how long it is
  wipe: array<vec4f, 2>,
  /// how the windscreen leans: across it, and up it
  across: vec4f, up: vec4f,
  panes: array<array<vec4f, 4>, 10>,
  boxes: array<array<vec4f, 2>, 8>,
  /// what moves in it: three rows each. The first of them stands still
  parts: array<array<vec4f, 3>, 40>,
}
@group(1) @binding(0) var<uniform> cabin: Cabin;
struct V { @builtin(position) clip: vec4f, /// from the eye, in the vehicle's metres
  @location(0) rel: vec3f, @location(1) n: vec3f, @location(2) tint: vec4f, @location(3) finish: vec4f, /// where on its own part, for its grain
  @location(4) own: vec3f, @location(5) @interpolate(flat) kind: u32 }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) tint: vec4f, @location(3) finish: vec4f) -> V {
  let m = cabin.parts[u32(round(n.w * 127.0))];
  let q = vec4f(p, 1); let f = vec4f(n.xyz, 0);
  let rel = vec3f(dot(m[0], q), dot(m[1], q), dot(m[2], q)) - cabin.eye.xyz;
  return V(cabin.clip * vec4f(rel, 1), rel, vec3f(dot(m[0], f), dot(m[1], f), dot(m[2], f)), vec4f(tint.rgb * tint.rgb, tint.a), finish, p, u32(round(finish.w * 255.0)));
}
fn turned(v: vec3f) -> vec3f { return vec3f(dot(cabin.turn[0].xyz, v), dot(cabin.turn[1].xyz, v), dot(cabin.turn[2].xyz, v)); }
fn hash(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn hash3(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn noise(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  let a = mix(mix(hash3(i), hash3(i + vec3f(1, 0, 0)), u.x), mix(hash3(i + vec3f(0, 1, 0)), hash3(i + vec3f(1, 1, 0)), u.x), u.y);
  let b = mix(mix(hash3(i + vec3f(0, 0, 1)), hash3(i + vec3f(1, 0, 1)), u.x), mix(hash3(i + vec3f(0, 1, 1)), hash3(i + vec3f(1, 1, 1)), u.x), u.y);
  return mix(a, b, u.z);
}
/// How much of the sun comes through the windows to a place in the vehicle: its ray has to go through a pane, and by what stands in the room.
fn let_in(p: vec3f) -> f32 {
  let d = cabin.sun.xyz; var most = 0.0;
  for (var i = 0u; i < u32(cabin.eye.w); i++) {
    let q = cabin.panes[i];
    let n = cross(q[1].xyz - q[0].xyz, q[3].xyz - q[0].xyz); let along = dot(n, d);
    if (abs(along) < 1e-5) { continue; }
    let t = dot(n, q[0].xyz - p) / along;
    if (t <= 0.0) { continue; }
    // how far within its edges, m: the sun is half a degree wide, and an edge is as soft as it is far
    let at = p + d * t; var in_ = 1e3; let l = normalize(n);
    for (var k = 0; k < 4; k++) { let a = q[k].xyz; let e = normalize(q[(k + 1) % 4].xyz - a); in_ = min(in_, dot(cross(l, e), at - a)); }
    let soft = 0.004 + 0.009 * t;
    most = max(most, smoothstep(-soft, soft, in_) * q[0].w);
  }
  if (most <= 0.0) { return 0.0; }
  for (var i = 0u; i < u32(cabin.sun.w); i++) {
    let lo = cabin.boxes[i][0].xyz; let hi = cabin.boxes[i][1].xyz;
    if (all(p > lo - 0.02) && all(p < hi + 0.02)) { continue; }
    let a = (lo - p) / d; let b = (hi - p) / d; let near = min(a, b); let far = max(a, b);
    let enters = max(max(near.x, near.y), near.z); let to = min(min(far.x, far.y), far.z);
    if (to > max(enters, 0.0)) { return 0.0; }
  }
  return most;
}
/// what is on the glass: how much of a drop is here, and the way its surface leans
fn drops(p: vec2f, wide: f32, many: f32, since: f32) -> vec3f {
  let c = floor(p / wide); var out = vec3f(0);
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let q = c + vec2f(f32(i), f32(j)); let h = hash(q + 7.0);
    // (each falls when its turn comes: just after the wiper there are few)
    if (hash(q * 1.7 + 3.0) > many * (1.0 - exp(-since * 0.22))) { continue; }
    let mid = (q + 0.5 + 0.7 * (vec2f(h, hash(q + 19.0)) - 0.5)) * wide; let r = wide * (0.16 + 0.26 * hash(q + 41.0));
    let d = (p - mid) * vec2f(1.0, 0.85); let l = length(d) / r;
    if (l < 1.0) { out = vec3f(d / r, smoothstep(1.0, 0.72, l)); }
  } }
  return out;
}
/// s since the wiper went over a place of the windscreen; a great many where none comes
fn wiped(p: vec3f) -> f32 {
  if (cabin.told.w < 0.5) { return 1e3; }
  var least = 1e3; let round_ = 1.5; let phase = fract(cabin.told.z / round_);
  for (var i = 0; i < 2; i++) {
    let w = cabin.wipe[i];
    if (w.w <= 0.0) { continue; }
    let d = p - w.xyz; let at = vec2f(dot(d, cabin.across.xyz), dot(d, cabin.up.xyz)); let l = length(at);
    if (l > w.w || l < w.w * 0.18) { continue; }
    // it goes from lying to the left to nearly upright and back: `SWEEP` of cabin/car.rs
    let a = atan2(at.y, -at.x) / 1.85;
    if (a < 0.0 || a > 1.0) { continue; }
    let when = acos(1.0 - 2.0 * a) / (2.0 * PI);
    least = min(least, min(fract(phase - when), fract(phase + when)) * round_);
  }
  return least;
}
@fragment fn glass(v: V) -> @location(0) vec4f {
  let p = v.rel + cabin.eye.xyz; let see = -normalize(v.rel); var n = normalize(v.n); if (dot(n, see) < 0.0) { n = -n; }
  // what the glass itself keeps, and the band of a darker blue along the upper edge of a windscreen
  var out = vec4f(v.tint.rgb * (frame.sky.rgb + frame.side.rgb) * 0.3, v.tint.a);
  let rain = cabin.told.y;
  if (rain > 0.01 && v.kind != 1u) {
    // (across a pane, and up it)
    let side = normalize(cross(vec3f(0, 1, 0), n) + vec3f(1e-5, 0, 0)); let up = cross(n, side);
    let q = vec2f(dot(p, side), dot(p, up)); let since = select(1e3, wiped(p), v.kind == 0u);
    let far = max(length(v.rel), 0.3);
    var d = drops(q, 0.011, 0.3 + 0.5 * rain, since); let small = drops(q + 3.7, 0.0045, 0.35 + 0.4 * rain, since);
    if (d.z <= 0.0) { d = small; }
    if (d.z > 0.0) {
      // a drop turns the picture over: the bright sky is in its lower half
      let way = turned(normalize(-see * 0.6 + up * -d.y * 1.5 + side * -d.x * 1.5));
      let seen = mix(from_sky(way) * 0.5, mirrored(vec3f(way.x, abs(way.y) + 0.02, way.z)), step(0.0, way.y)) + lamps_on(frame.eye.xyz + turned(v.rel), way) * 0.15;
      out = mix(out, vec4f(seen, 0.62), d.z * clamp(1.3 - 0.25 * far, 0.35, 1.0));
    }
  }
  return out;
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let p = v.rel + cabin.eye.xyz; let see = -normalize(v.rel); var n = normalize(v.n);
  if (dot(n, see) < -0.25) { n = -n; }
  let world = frame.eye.xyz + turned(v.rel); let px = max(max(length(dpdx(v.own)), length(dpdy(v.own))), 1e-5);
  var c = v.tint.rgb; var rough = v.finish.x; var bump = vec3f(0);
  // the grain of each stuff, let go where it is finer than a dot
  switch v.kind {
    case 1u: { // what is soft to the hand: small cells with creases between them
      let k = 1.0 - smoothstep(0.0012, 0.004, px); let a = noise(v.own * 420.0); let b = noise(v.own * 190.0 + 7.0);
      c *= 1.0 + k * (0.34 * smoothstep(0.25, 0.65, a) - 0.24) + 0.10 * (noise(v.own * 9.0) - 0.5); rough += k * 0.12 * (a - 0.5);
      bump = (vec3f(noise(v.own * 420.0 + vec3f(0.5, 0, 0)), noise(v.own * 420.0 + vec3f(0, 0.5, 0)), noise(v.own * 420.0 + vec3f(0, 0, 0.5))) - a) * 0.35 * k + (b - 0.5) * 0.05 * k;
    }
    case 2u: { // cloth: threads over and under
      let k = 1.0 - smoothstep(0.0008, 0.003, px); let q = v.own * 700.0; let w = sin(q.x + q.y) * sin(q.z + q.y * 0.5);
      c *= 1.0 + 0.3 * k * w + 0.25 * (noise(v.own * 60.0) - 0.5) * (1.0 - smoothstep(0.006, 0.02, px));
    }
    case 4u: { // walnut: rings that run along it, under varnish
      let q = v.own * vec3f(26.0, 26.0, 3.2); let w = noise(q) + 0.5 * noise(q * 2.3 + 5.0); let ring = 0.5 + 0.5 * sin(w * 22.0 + v.own.y * 90.0);
      c *= mix(0.45, 1.25, ring) * (0.85 + 0.3 * noise(v.own * vec3f(400.0, 400.0, 30.0))); rough = 0.16;
    }
    case 8u: { c *= 0.7 + 0.6 * noise(v.own * 260.0) * (1.0 - smoothstep(0.003, 0.01, px)) + 0.3 * smoothstep(0.003, 0.01, px); }
    case 9u: { c *= 0.94 + 0.12 * noise(v.own * 330.0); }
    case 12u: { // enamel that was brushed on, and has been touched for years
      let k = noise(v.own * 14.0); c *= 0.9 + 0.2 * k; rough += 0.14 * (noise(v.own * 90.0) - 0.5);
    }
    default: { let k = 1.0 - smoothstep(0.001, 0.003, px); c *= 1.0 + 0.16 * k * (noise(v.own * 520.0) - 0.5); }
  }
  n = normalize(n + bump); let out = turned(n);
  // the body as one sees it from its own seat: it stands in the open
  if (v.kind == 10u || v.kind == 11u) {
    var s = Surface(c, out, v.finish.x, v.finish.y, 1.0); s = rained_on(s, world);
    let sun = sunlit(world, out); var o = lit(s, world, sun);
    if (v.kind == 10u) {
      // (the colour is metal under a coat of its own, which mirrors)
      let w = turned(see); let r = reflect(-w, out); let nv = max(dot(out, w), 1e-3); let f = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
      let h = normalize(w + frame.lamp.xyz); let d = pow(max(dot(out, h), 0.0), 900.0);
      o = o * (1.0 - f) + mirrored(r) * f * 0.9 + frame.sun.rgb * sun * d * 5.0 * step(0.0, dot(out, frame.lamp.xyz));
    }
    return vec4f(max(o, vec3f(0)), 1);
  }
  let open = v.tint.a;
  if (v.kind == 5u) { // a mirror
    let r = reflect(-turned(see), out);
    let road = (frame.sky.rgb + frame.side.rgb + frame.sun.rgb * 0.25) * 0.5 * mix(vec3f(0.035, 0.050, 0.026), vec3f(0.075, 0.076, 0.078), smoothstep(-0.02, -0.12, r.y));
    let far = mix(road, mirrored(vec3f(r.x, abs(r.y) + 0.01, r.z)), smoothstep(0.035, 0.05, r.y + 0.012 * noise(vec3f(r.x, 0.0, r.z) * 40.0)));
    return vec4f(far * 0.85 + vec3f(0.002), 1);
  }
  let l = cabin.sun.xyz; let nl = max(dot(n, l), 0.0);
  var sun = 0.0; if (nl > 0.0 && frame.sun.r + frame.sun.g > 1e-5) { sun = let_in(p + n * 0.004); if (sun > 0.0) { sun *= sunlit(world, frame.lamp.xyz); } }
  // the sky by what of it is seen from here, and what the room throws back of all that comes in
  let all_round = (frame.sky.rgb + frame.side.rgb * 2.0 + frame.ground.rgb) * 0.25;
  let soft = mix(frame.side.rgb, from_sky(normalize(out + vec3f(0, 0.35, 0))), 0.6) * open + all_round * (0.030 + 0.10 * open);
  let own = c * (1.0 - v.finish.y); let f0 = mix(vec3f(0.04), c, v.finish.y); let nv = max(dot(n, see), 1e-3);
  let a = max(rough * rough, 0.01); let h = normalize(see + l); let nh = max(dot(n, h), 0.0); let d = nh * nh * (a * a - 1.0) + 1.0;
  let g = nl * sqrt(a * a + (1.0 - a * a) * nv * nv) + nv * sqrt(a * a + (1.0 - a * a) * nl * nl);
  let shine = f0 * a * a / (d * d) * 0.5 / max(g, 1e-4);
  let r = reflect(-see, n);
  // (a gloss mirrors the windows where it sees them: a pane is bright, a wall is not)
  let sees = clamp(open * 0.9 + 0.25 * max(r.y, 0.0) + 0.1 * max(r.x, 0.0), 0.0, 1.0) * mix(1.0, 0.5, rough);
  var o = own * soft + (own + shine) * frame.sun.rgb * nl * sun + (frame.side.rgb * sees * 0.8 + all_round * 0.05) * gloss(f0, rough, nv);
  // a street lamp that goes by, a car behind: through the windows as well
  o += own * lamps_over(world, out, 0.6) * (0.10 + 0.9 * open);
  // what has a light behind it, and what is a light
  let warm = vec3f(1.0, 0.62, 0.30);
  if (v.kind == 6u) { o += c * warm * v.finish.z * cabin.told.x; }
  if (v.kind == 7u) { o += c * v.finish.z * (0.12 + 0.5 * dot(frame.side.rgb, vec3f(0.33))); }
  // (a little of it falls on what is round the dials)
  if (cabin.told.x > 0.0 && v.kind != 6u) { o += own * warm * cabin.told.x * 0.05 * v.finish.z; }
  return vec4f(max(o, vec3f(0)), 1);
}
