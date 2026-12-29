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
  // (a tip is paler than its foot before it is yellower)
  let tip = mix(frame.tip.rgb, frame.blade.rgb * 1.25, 0.72);
  c = mix(c, tip, smoothstep(0.45, 0.95, k));
  // the odd dead or red stem
  c = mix(c, frame.tip.rgb * vec3f(0.78, 0.58, 0.42), step(0.93, blade) * 0.6);
  // winter is two grasses: what stops growing in the cold and what does not, in patches
  let lie = noise(at * 0.8 + 3.0) * 0.34 + noise(at * 2.9 + 11.0) * 0.4 + noise(at * 0.09 + 23.0) * 0.26;
  let gone = mix(smoothstep(-0.3, 0.3, fade - (0.5 + (lie - 0.5) * 1.6) + (blade - 0.5) * 0.75), fade, smoothstep(0.12, 0.7, px) * 0.8);
  c = mix(c, straw * (0.6 + 0.55 * fract(blade * 5.7)) * mix(0.75, 1.0, t), gone * 0.94 * step(0.001, fade));
  // starved and scorched where it is thin, before it is gone altogether
  c = mix(c, straw * (0.5 + 0.4 * blade), 0.75 * amount(LAWN) * smoothstep(0.42, 0.78, noise(at * 0.42 + 17.0) * 0.6 + noise(at * 1.55) * 0.4));
  c = mix(vec3f(dot(c, vec3f(0.3, 0.55, 0.15))), c, 0.86);
  return weeds(c, at, blade) * mix(0.62, 1.0, smoothstep(0.0, 0.55, t));
}
const TURN = mat2x2f(0.8, -0.6, 0.6, 0.8);
/// The painted blades at a place: their colour, and how much of the ground they hide. Two layers, turned against each
/// other, the higher blade in front; looked at aslant the tips move over the roots, as they do in a real lawn.
fn painted(p: vec3f, dx: vec2f, dy: vec2f, tall: f32) -> vec4f {
  let v = normalize(frame.eye.xyz - p);
  let slip = v.xz / max(v.y, 0.22) * min(tall, 0.16) * 0.7;
  let wild = smoothstep(0.12, 0.4, tall);
  let s = mix(1.0, 0.62, wild) / 2.4;
  let q = p.xz + slip * 0.6;
  let tx = TURN * dx * 0.79 * s; let ty = TURN * dy * 0.79 * s;
  var a = textureSampleGrad(sward_map, repeated, q * s, dx * s, dy * s);
  var b = textureSampleGrad(sward_map, repeated, TURN * q * s * 0.79 + 0.37, tx, ty);
  a = textureSampleGrad(sward_map, repeated, (p.xz + slip * a.b) * s, dx * s, dy * s);
  b = textureSampleGrad(sward_map, repeated, TURN * (p.xz + slip * b.b) * s * 0.79 + 0.37, tx, ty);
  let c = select(b, a, a.b > b.b);
  let colour = grass(p.xz, c.r, c.g, max(length(dx), length(dy))) * (0.8 + 0.4 * c.g) * exp(-(1.0 - c.b) * mix(1.5, 2.0, wild)) * frame.sward.w * vec3f(1, 1, 0.74);
  return vec4f(colour, smoothstep(0.02, 0.3, c.b));
}
