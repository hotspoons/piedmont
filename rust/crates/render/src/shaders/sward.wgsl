#include "stuff.wgsl"
// Grass as the ground wears it: a picture of blades from above, and the season's colours on them (flora/turf.ts).
/// where nothing is left of a lawn but earth: a few hands across, in groups
fn worn(at: vec2f) -> f32 {
  let l = amount(LAWN);
  let n = noise(at * 0.42 + 17.0) * 0.5 + noise(at * 1.55) * 0.31 + noise(at * 5.1 + 3.0) * 0.19;
  return smoothstep(0.81 - 0.27 * l, 0.9 - 0.25 * l, n) * min(1.0, l * 3.0);
}
/// how much of a place is clover, 0 to 1
fn clover(at: vec2f) -> f32 {
  let w = amount(WEEDS); let bed = noise(at * 0.62 + 50.0) * 0.6 + noise(at * 2.6 + 9.0) * 0.4;
  return smoothstep(0.73 - 0.3 * w, 0.85 - 0.3 * w, bed) * (1.0 - 0.6 * clamp(frame.tip.w * 1.5, 0.0, 1.0));
}
/// no field is of one grass: -1 where a fine dark one stands, 1 where a coarse pale one does, in patches of a step or two
fn sorts(at: vec2f) -> f32 { return clamp((noise(at * 0.37 + 81.0) * 0.55 + noise(at * 1.3 + 27.0) * 0.45 - 0.5) * 4.5, -1.0, 1.0); }
/// clover in patches, darker than the grass, and crabgrass in flat stars, until the frost takes it
fn weeds(c0: vec3f, at: vec2f, blade: f32) -> vec3f {
  let w = amount(WEEDS);
  let g0 = frame.blade.g;
  let frost = clamp(frame.tip.w * 1.5, 0.0, 1.0);
  let c = mix(c0, vec3f(g0 * 0.34, g0 * 0.78, g0 * 0.3) * (0.75 + 0.5 * blade), clover(at) * 0.8);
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
  c *= 1.0 + sorts(at) * vec3f(0.17, 0.08, -0.04);
  return weeds(c, at, blade) * mix(0.62, 1.0, smoothstep(0.0, 0.55, t));
}
const TURN = mat2x2f(0.8, -0.6, 0.6, 0.8);
/// Where a blade or a clump comes up: the place, the middle of the crown it grows out of, that crown's number, and which way out of it it leans, rad
struct Rooted { at: vec2f, mid: vec2f, crown: f32, out: f32 }
/// The i-th of a square `wide` metres wide. Any first part of them covers the square, so that fewer can be drawn, but nobody planted them: each lies off
/// its even place, most are drawn in to crowns of two sizes, strong ones and weak ones, and the whole is pushed about, so that some places are thick and
/// others thin. It may lie half a square outside its own: no edge is seen. For blades (blade.wgsl) and for what rays meet (plant.wgsl of the ray tracer).
fn rooted(cell: vec2f, i: u32, wide: f32) -> Rooted {
  let own = hash2(cell + 0.5); let n = f32(i); let h = hash2(vec2f(n * 1.37 + own.x * 611.0, own.y * 577.0)); let clumps = wide > 4.0;
  var q = cell + (fract(own + n * vec2f(0.7548777, 0.5698403)) + (h - 0.5) * min(1.1 / sqrt(n + 1.0), 0.3)) * wide;
  q += (vec2f(noise(q * 2.1 / wide), noise(q * 2.1 / wide + 37.0)) - 0.5) * 0.36 * wide;
  let kind = fract(h.x * 37.7); var r = Rooted(q, q, fract(h.y * 91.3), 6.2831853 * fract(h.x * 13.1));
  if (kind < 0.76) {
    // (squares turned against each other, and each crown anywhere in its own)
    let big = kind < 0.52; let size = select(0.1, 0.26, big) * wide * select(1.0, 0.4, clumps); let g = select(q, TURN * q, big) / size; let id = floor(g); let o = hash2(id + size * 71.0);
    let strong = fract(o.x * 7.7 + o.y * 3.1);
    // a strong crown takes all that comes up near it, a weak one hardly any
    if (select((kind - 0.52) / 0.24, kind / 0.52, big) < 0.12 + 1.15 * strong) {
      let mid = (id + 0.1 + 0.8 * o) * size; r.mid = select(mid, mid * TURN, big); let to = q - r.mid;
      r.crown = strong; r.at = r.mid + to * mix(0.12, 0.9, fract(h.y * 17.9)); r.out = atan2(to.y, to.x) + (h.y - 0.5) * 1.6;
    }
  }
  return r;
}
/// How a blade stands: how high, which way it leans and how far, and how wide it is to others
struct Stalk { high: f32, yaw: f32, lean: f32, wide: f32 }
/// `n`: three numbers of its own; `tall`: how high grass stands there; `wild`: 0 on a lawn, 1 where nobody mows
fn stalk(r: Rooted, n: vec3f, tall: f32, wild: f32) -> Stalk {
  let tuft = noise(r.at * mix(9.0, 3.1, wild)); let broad = noise(r.at * 0.45 + 31.0); let lie = noise(r.at * mix(1.7, 2.3, wild) + 9.0);
  // a mower cuts all at one height, but some lie under it, some have grown since, and the ground is not flat; what is wild is as high as its crown is strong
  let cut = (0.5 + 0.62 * sqrt(n.x)) * (0.72 + 0.42 * r.crown) * (0.82 + 0.4 * tuft) * (1.0 + 0.55 * step(0.9, n.z) * n.y);
  let grown = (0.24 + 0.72 * n.x) * (0.45 + 0.6 * tuft + 0.55 * r.crown) * (0.65 + 0.7 * broad);
  // out of its crown, and where the wind and feet have laid them all
  let yaw = r.out + (lie - 0.5) * 5.0 * mix(0.5, 0.35, wild) + (n.z - 0.5) * 1.2;
  // (a third of what is wild has bent over under its own weight)
  let bent = 0.1 + 0.75 * n.y * n.y + 0.3 * tuft + (0.6 + 1.3 * n.y) * step(0.66, n.z);
  var s = Stalk(tall * mix(cut, grown, wild), yaw, mix(0.12 + 1.7 * n.y * n.y + 0.5 * step(0.8, n.z), bent, wild), (0.55 + 0.95 * n.z * n.z) * (0.75 + 0.6 * r.crown));
  let sprawl = wild * step(0.66, n.z); s.wide *= 1.0 + 0.6 * sprawl;
  // fine grass that stands up, or coarse grass that sprawls; and clover, which is all leaf and low
  let other = sorts(r.at); s.wide *= 1.0 + 0.75 * other; s.high *= 1.0 - 0.2 * other; s.lean *= 1.0 + 0.5 * other;
  let leafy = clover(r.at); s.high *= 1.0 - 0.45 * leafy; s.wide *= 1.0 + 1.1 * leafy; s.lean += 0.9 * leafy * n.x;
  return s;
}
/// how dark the foot of a blade is, which hardly sees the sky, so that it goes over into what lies under it: `t`, how far up
fn shaded(t: f32, wild: f32) -> f32 { return mix(mix(0.5, 0.7, wild), 1.0, smoothstep(-0.05, 0.62, t)); }
/// The ground a sward stands on: `turf`, what is painted; `soil`, what shows through it; `tall`, how high the sward is; `lum`, how bright the photograph is.
/// Near the eye, where blades stand on it, it is what lies under them: dark, and in tall grass last year's.
fn sward_floor(turf: vec4f, soil: vec3f, tall: f32, lum: f32, far: f32, at: vec2f) -> vec3f {
  let deep = smoothstep(0.12, 0.4, tall);
  let shade = mix(mix(mix(0.26, 0.5, turf.a), mix(0.16, 0.38, turf.a), deep), 1.0, smoothstep(2.0, mix(17.0, 32.0, deep), far));
  // (the same blades, most of them dead: straw where it is light and green where something comes through)
  let thatch = mix(turf.rgb, dot(turf.rgb, vec3f(0.3, 0.55, 0.15)) * vec3f(1.35, 1.12, 0.62), 0.1 + 0.6 * noise(at * 2.7 + 13.0));
  let lies = mix(turf.rgb * (0.75 + 0.25 * clamp(lum / 0.16, 0.5, 1.6)), thatch, 0.8 * deep * (1.0 - smoothstep(5.0, 26.0, far)));
  return mix(soil, lies, 0.92 * turf.a) * shade;
}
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
