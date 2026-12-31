#include "stuff.wgsl"
// Grass as the ground wears it: a picture of blades from above, and the season's colours on them (flora/turf.ts).
/// where nothing is left of a lawn but earth: a few hands across, in groups
fn worn(at: vec2f) -> f32 {
  let l = amount(LAWN);
  let n = noise(at * 0.42 + 17.0) * 0.5 + noise(at * 1.55) * 0.31 + noise(at * 5.1 + 3.0) * 0.19;
  return smoothstep(0.81 - 0.27 * l, 0.9 - 0.25 * l, n) * min(1.0, l * 3.0);
}
/// clover in patches, darker than the grass, and crabgrass in flat stars, until the frost takes it
fn weeds(c0: vec3f, at: vec2f, blade: f32) -> vec3f {
  let w = amount(WEEDS);
  let g0 = frame.blade.g;
  let frost = clamp(frame.tip.w * 1.5, 0.0, 1.0);
  let bed = noise(at * 0.62 + 50.0) * 0.6 + noise(at * 2.6 + 9.0) * 0.4;
  let clover = smoothstep(0.76 - 0.3 * w, 0.82 - 0.3 * w, bed) * (1.0 - 0.6 * frost);
  let c = mix(c0, vec3f(g0 * 0.34, g0 * 0.78, g0 * 0.3) * (0.75 + 0.5 * blade), clover * 0.8);
  let g = at / 1.15; let id = floor(g);
  let to = fract(g) - 0.5 - 0.42 * (vec2f(hash(id + 2.0), hash(id + 5.0)) - 0.5);
  let wide = 0.13 + 0.24 * hash(id + 8.0);
  let arm = 0.72 + 0.28 * sin(atan2(to.y, to.x) * 9.0 + 20.0 * hash(id));
  let crab = step(hash(id + 13.0), 0.62 * w) * smoothstep(wide * arm, wide * arm * 0.55, length(to));
  return mix(c, mix(vec3f(g0 * 0.78, g0 * 1.02, g0 * 0.34), vec3f(0.21, 0.135, 0.085), frost) * (0.8 + 0.4 * blade), crab * 0.78);
}
/// `t`: how far up a blade; `blade`: its own number; `px`: metres a dot
fn grass(at: vec2f, t: f32, blade: f32, px: f32) -> vec3f {
  let dry = frame.blade.w; let fade = frame.tip.w; let straw = vec3f(0.366, 0.305, 0.185);
  let spot = noise(at * 0.055) * 0.5 + noise(at * 0.23 + 7.0) * 0.32 + 0.09;
  let k = dry * 0.42 + (spot - 0.5) * 0.95 + (blade - 0.5) * 0.55 + t * 0.22;
  var c = mix(frame.blade.rgb * vec3f(0.66, 0.92, 0.6), frame.blade.rgb, smoothstep(0.05, 0.42, k));
  // (pale tips are what makes a lawn soft: greener ones left dark gaps between short tufts)
  c = mix(c, frame.tip.rgb, smoothstep(0.45, 0.95, k));
  // the odd dead or red stem
  c = mix(c, frame.tip.rgb * vec3f(0.78, 0.58, 0.42), step(0.93, blade) * 0.6);
  // winter is two grasses: what stops growing in the cold and what does not, in patches
  let lie = noise(at * 0.8 + 3.0) * 0.34 + noise(at * 2.9 + 11.0) * 0.4 + noise(at * 0.09 + 23.0) * 0.26;
  let gone = mix(smoothstep(-0.3, 0.3, fade - (0.5 + (lie - 0.5) * 1.6) + (blade - 0.5) * 0.75), fade, smoothstep(0.12, 0.7, px) * 0.8);
  c = mix(c, straw * (0.6 + 0.55 * fract(blade * 5.7)) * mix(0.75, 1.0, t), gone * 0.94 * step(0.001, fade));
  // starved and scorched where it is thin, before it is gone altogether
  c = mix(c, straw * (0.5 + 0.4 * blade), 0.75 * amount(LAWN) * smoothstep(0.42, 0.78, noise(at * 0.42 + 17.0) * 0.6 + noise(at * 1.55) * 0.4));
  return weeds(c, at, blade) * mix(0.78, 1.0, smoothstep(0.0, 0.55, t));
}
const TURN = mat2x2f(0.8, -0.6, 0.6, 0.8);
/// The painted blades at a place: their colour, and how much of the ground they hide. Two layers, turned against each
/// other, the higher blade in front; looked at aslant the tips move over the roots, as they do in a real lawn.
fn painted(p: vec3f, dx: vec2f, dy: vec2f, tall: f32) -> vec4f {
  turf_lean = vec3f(0);
  if (frame.worn.y < 0.5) { return pictured(p, dx, dy, tall, vec2f(0)); }
  let push = swept(p.xz, tall);
  if (frame.worn.y < 1.5) { return pictured(p, dx, dy, tall, push); }
  let there = 1.0 - smoothstep(60.0, 100.0, distance(frame.eye.xyz, p));
  if (there <= 0.0) { return pictured(p, dx, dy, tall, push); }
  let near = strokes(p, max(length(dx), length(dy)), min(length(dx), length(dy)), tall, push); let lean = turf_lean;
  if (there >= 1.0) { return near; }
  let far = pictured(p, dx, dy, tall, push);
  turf_lean = mix(turf_lean, lean, there); return mix(far, near, there);
}
/// Which way the blade at a place leans, for the light that falls on it: added to the way up of the ground. `painted` says it, and with the first style it is nothing.
var<private> turf_lean: vec3f;
/// how far the wind has the tips over there, against how tall they are: the gusts of blade.wgsl
fn swept(at: vec2f, tall: f32) -> vec2f {
  if (frame.worn.w <= 0.0) { return vec2f(0); }
  let wd = vec2f(0.848, 0.53); let time = frame.eye.w;
  let gust = noise(at * 0.09 - wd * time * 0.55) * 1.3 + noise(at * 0.4 - wd * time * 1.5) * 0.5 - 0.55;
  return wd * (gust * 0.5 + sin(time * 3.7 + noise(at * 3.0) * 25.0) * 0.12) * mix(0.35, 1.0, smoothstep(0.12, 0.4, tall)) * frame.worn.w;
}
/// The blades one by one, as the first web game drew them on the ground (its `grassrelief.ts`): each has its root at a place of the
/// ground and lies away from the eye, as long as something so tall hides of the ground behind it, so that it is seen as a stroke that stands up.
fn strokes(p: vec3f, px: f32, thin: f32, tall: f32, push: vec2f) -> vec4f {
  let rough_ = smoothstep(0.12, 0.4, tall); let s = 10.75 * (0.85 + 0.4 * rough_);
  // in tufts, some meter and a half across
  let bed = noise(p.xz * 0.7 + 11.3); let clump = 0.3 + 1.5 * bed;
  let rel = p.xz - frame.eye.xz; let away = length(rel); let rad = select(vec2f(0, 1), rel / max(away, 1e-3), away > 1e-3);
  let up = max(0.4, frame.eye.y - p.y); let high = clamp(tall * 1.6, 0.1, 0.28);
  let long = clamp(away * high / max(0.15, up - high) * s, 0.6, 12.0);
  let taper = mix(0.85, 0.95, rough_); // (`thin`: how wide a dot is across the view; a blade is never less, or it would flicker)
  let wide = max(0.0036, thin * 0.7) * s;
  // (what is thinner than a dot is one of many: fewer are looked at)
  let dots = 0.0036 / max(thin, 1e-5); let most = select(select(3.0, 4.0, dots > 0.2), 5.0, dots > 0.5);
  let c0 = p.xz * s; let cell = floor(c0); let f = c0 - cell;
  let spread = 0.45 / (1.0 + long * 0.6); let time = frame.eye.w * 0.2069;
  var best = 0.0; var tip = 0.0; var seed = 0.5;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec2f(f32(x), f32(y)); let cc = cell + o;
    let n = min(12.4 * (0.45 + 1.1 * hash(cc + vec2f(127.3, 71.9))) * clump, most);
    for (var i = 0.0; i < n; i += 1.0) {
      let r1 = hash2(cc + vec2f(i * 17.3, i * 23.1)); let r2 = hash2(cc + vec2f(i * 31.7, i * 11.9) + 5.0);
      let th = (r2.y - 0.5) * spread; let ct = 1.0 - 0.5 * th * th;
      let lean = vec2f(rad.x * ct - rad.y * th, rad.x * th + rad.y * ct); let side = vec2f(lean.y, -lean.x);
      let sway = (abs(fract(time + r1.x) * 2.0 - 1.0) * 2.0 - 1.0) * 0.06 * frame.worn.w;
      let d = f - (o + 0.5 + (r1 - 0.5) * 2.125 + side * sway);
      let len = long * mix(0.15, 2.2, r2.x * r2.x); let along = dot(d, lean); let t = clamp(along / len, 0.0, 1.0);
      // (the wind bends it: more, the further up)
      let across = dot(d, side) - dot(push, side) * high * s * t * t;
      let w = wide * (0.6 + 0.8 * fract(r2.x * 7.31 + 0.37)); let tw = max(w * mix(1.0, 1.0 - t, taper), w * 0.08);
      let here = (1.0 - smoothstep(tw, tw + w * 1.3, abs(across))) * smoothstep(-0.03, 0.08, along) * (1.0 - smoothstep(mix(0.85, 0.45, taper), 1.0, t));
      if (here > best) { best = here; tip = t; seed = fract(r1.x + fract(r2.y * 3.17 + 0.61) * 0.37); }
    }
  } }
  // toward the eye, and each a little to a side of its own
  let sharp = smoothstep(0.2, 0.9, dots); let a = seed * 2.0 * PI;
  turf_lean = vec3f(-rad.x * 0.45 + cos(a) * 0.4 * sharp + push.x, 0, -rad.y * 0.45 + sin(a) * 0.4 * sharp + push.y) * frame.worn.z;
  let own = grass(p.xz, 0.3 + 0.7 * tip, seed, px) * mix(0.6, 1.0, tip) * (0.92 + 0.16 * seed) * mix(0.84, 1.12, bed);
  // between them are the feet of the others, in their shade; and far off one sees no single blade
  let under = grass(p.xz, 0.2, 0.4, px) * mix(0.5, 0.68, bed);
  let c = mix(mix(under, own, clamp(best * 1.35, 0.0, 1.0)), grass(p.xz, 0.5, 0.5, px) * 0.75, (1.0 - smoothstep(0.05, 0.3, dots)) * 0.7);
  return vec4f(c * frame.sward.w * vec3f(1, 1, 0.74), 1.0);
}
/// the same from two layers of a picture of blades; `push`: how far the wind has them over
fn pictured(p: vec3f, dx: vec2f, dy: vec2f, tall: f32, push: vec2f) -> vec4f {
  let v = normalize(frame.eye.xyz - p);
  let slip = v.xz / max(v.y, 0.22) * min(tall, 0.16) * 0.7 - push * min(tall, 0.16);
  let wild = smoothstep(0.12, 0.4, tall);
  let s = mix(1.0, 0.62, wild) / 2.4;
  let q = p.xz + slip * 0.6;
  let tx = TURN * dx * 0.79 * s; let ty = TURN * dy * 0.79 * s;
  var a = textureSampleGrad(sward_map, repeated, q * s, dx * s, dy * s);
  var b = textureSampleGrad(sward_map, repeated, TURN * q * s * 0.79 + 0.37, tx, ty);
  a = textureSampleGrad(sward_map, repeated, (p.xz + slip * a.b) * s, dx * s, dy * s);
  b = textureSampleGrad(sward_map, repeated, TURN * (p.xz + slip * b.b) * s * 0.79 + 0.37, tx, ty);
  let c = select(b, a, a.b > b.b);
  if (frame.worn.y > 0.5) {
    // each blade has a side of its own to the light, as long as it is more than a dot; all of them lean to the eye a little, and with the wind
    let a = c.g * 6.0 * PI; let own = 0.45 * (1.0 - smoothstep(0.008, 0.04, max(length(dx), length(dy))));
    turf_lean = vec3f(cos(a) * own + v.x * 0.25 + push.x, 0, sin(a) * own + v.z * 0.25 + push.y) * frame.worn.z;
  }
  let colour = grass(p.xz, c.r, c.g, max(length(dx), length(dy))) * (0.8 + 0.4 * c.g) * exp(-(1.0 - c.b) * mix(1.5, 2.0, wild)) * frame.sward.w * vec3f(1, 1, 0.74);
  return vec4f(colour, smoothstep(0.02, 0.3, c.b));
}
