#include "sward.wgsl"
// What grows at a place on the ground, out of its photograph and the map of its cover: for whoever paints the ground and whoever plants it.
@group(1) @binding(0) var photo: texture_2d<f32>;
/// red: how closed the crowns are overhead; green: how well the place is kept, as `kept` has it; blue: 0 where a town has paved it from the kerb to the houses (`paves` of plan.rs), three sixteenths where it is tilled, a quarter a lawn, and from there to 1 how tall it stands; alpha: 0 where nobody knows, else how far past a road's edge, a quarter at the edge and 1 at 12 m
@group(1) @binding(1) var cover_map: texture_2d<f32>;
/// how much of a place is paved from the kerb to the houses
fn towned(m: vec4f) -> f32 { return (1.0 - smoothstep(0.08, 0.17, m.b)) * smoothstep(0.05, 0.2, m.a); }
/// Is any of the four dots round a place a field? `b`: their third number. Halfway from a pavement to a lawn there is the same number, and no field.
fn sown(b: vec4f) -> f32 { let is = step(vec4f(0.15), b) * step(b, vec4f(0.22)); return max(max(is.x, is.y), max(is.z, is.w)); }
/// how much of a place is a field between its rows; `field`: `sown` there
fn tilled(m: vec4f, field: f32) -> f32 { return field * (1.0 - smoothstep(0.195, 0.24, m.b)) * smoothstep(0.1, 0.17, m.b) * smoothstep(0.05, 0.2, m.a); }
/// how the slabs lie there, in radians from east: the last bits of red and green have it, as so many parts of a right angle
fn turned_of(m: vec4f) -> f32 { let r = u32(m.r * 255.0 + 0.5); let g = u32(m.g * 255.0 + 0.5); return f32((r & 15u) * 8u + (g & 7u)) / 128.0 * 1.5707963; }
/// Reads that second number, where the tile is fine enough to have one, and puts in its place how much may be grass; and how tall it is, from 0.
fn cared(m: vec4f, at: vec2f, field: f32) -> vec4f { kept = mix(anyhow(at), m.g, smoothstep(0.05, 0.2, m.a)); return vec4f(m.r, (1.0 - towned(m)) * (1.0 - 0.98 * tilled(m, field)), clamp((m.b - 0.25) / 0.75, 0.0, 1.0), m.a); }
/// how high the sea stands there: the ground falls away with the earth, and so does it
fn tide_at(p: vec2f) -> f32 { return frame.tide.x - dot(p, p) / 12742000.0; }
/// How high the ground lies over the still water beside it, m, 1 and more where there is none: over the sea, or over a pond, which its corners were told (view/src/water.rs `shores`). `told`: that number
fn over_water(p: vec3f, told: f32) -> f32 { return min(p.y - tide_at(p.xz), 1.0 - select(0.0, 2.0 * told / 0.15, told < 0.2)); }
/// What the shore makes of that: nobody mows down to the water. The grass is thin and short at its edge and grows tall over a metre of height, so that a bank slopes
/// and is no wall of blades; here and there reeds and rushes stand in the first hand of water; between them it is mud, and stones.
struct Bank { spot: Spot, /** how much of it is the water's own ground: mud under it and a little way up */ mud: f32, /** how dark it is with water */ wet: f32, reeds: f32 }
fn banked(s0: Spot, p: vec3f, over: f32) -> Bank {
  var s = s0; if (over > 1.6) { return Bank(s, 0.0, 0.0, 0.0); }
  let w = p.xz; let ragged = 0.22 * (noise(w * 0.55) - 0.3) + 0.09 * (noise(w * 2.7) - 0.5); let o = over - ragged;
  let where_ = noise(w * 0.075 + 41.0) * 0.6 + noise(w * 0.31 + 5.0) * 0.4;
  let reeds = smoothstep(0.49, 0.57, where_) * smoothstep(-0.32, -0.16, o) * (1.0 - smoothstep(0.22, 0.55, o));
  let grown = smoothstep(0.04, 0.3, o);
  s.tall = mix(min(s.tall, 0.09), max(s.tall, 0.3 * smoothstep(0.35, 0.6, noise(w * 0.8 + 3.0)) * (1.0 - smoothstep(0.35, 0.8, o))), smoothstep(0.1, 0.25 + 1.6 * s.tall, o));
  s.grass *= grown; s.litter *= grown; s.earth *= grown;
  // (and single tufts of rush out on the mud)
  let tuft = smoothstep(0.66, 0.74, noise(w * 0.9 + 21.0) * 0.6 + noise(w * 2.3 + 2.0) * 0.4) * smoothstep(-0.05, 0.05, o) * (1.0 - grown);
  s.grass = max(s.grass, 0.8 * tuft); s.tall = max(s.tall, 0.42 * step(0.02, tuft));
  s.tall = mix(s.tall, 0.85 + 0.55 * noise(w * 0.5 + 9.0), step(0.02, reeds)); s.grass = max(s.grass, 0.85 * reeds);
  return Bank(s, 1.0 - smoothstep(0.0, 0.26, o), 1.0 - smoothstep(0.05, 0.3, o + 0.05), reeds);
}
struct Spot { grass: f32, tall: f32, litter: f32, known: f32, earth: f32 }
fn spot_of(p: vec3f, n: vec3f, m: vec4f, about: f32, wide: f32, far: f32, px: f32) -> Spot {
  // a wood has a ragged edge
  let under = smoothstep(0.25, 0.75, m.r + (wide - 0.3) * 0.9);
  // a crew mows the first metres off a road, under any crown
  let edge = max(m.a - 0.251, 0.0) * 16.02;
  let high = m.b * smoothstep(3.0, 4.5, edge);
  let lawn = max(1.0 - smoothstep(0.1, 0.4, high), 1.0 - smoothstep(4.0, 6.0, edge));
  // a lawn with trees on it stays a lawn; only where the crowns are closed all about is it the wood's floor
  let deep = smoothstep(0.76, 0.96, about + (wide - 0.3) * 0.2) * smoothstep(3.0, 8.0, edge);
  let slope = length(n.xz) / max(n.y, 0.05);
  let holds = 1.0 - clamp((slope - frame.rule.w * 0.7) / (frame.rule.w * 0.7), 0.0, 1.0);
  var s: Spot;
  s.known = smoothstep(0.05, 0.2, m.a);
  s.grass = m.g * mix(1.0, mix(0.24, mix(0.72, 0.24, deep), lawn), under) * holds * frame.rule.z;
  s.tall = mix(frame.rule.x, frame.rule.y, high);
  s.tall = mix(s.tall, min(s.tall, mix(0.17, frame.rule.x, lawn)), min(1.0, under * 1.4));
  s.litter = min(1.0, under * mix(1.15, 0.3 + 0.85 * deep, lawn)) * smoothstep(2.0, 7.0, edge);
  // each lot its own way: thin here, a fortnight past the mower there
  let gone = smoothstep(150.0, 260.0, far); let thin = amount(LAWN);
  s.earth = mix(worn(p.xz), 0.22 * thin * thin, 0.85 * smoothstep(0.12, 0.6, px)) * lawn * (1.0 - 0.7 * under) * (1.0 - gone);
  s.grass *= 1.0 - 0.96 * s.earth;
  let mow = amount(MOWING); let low = 1.0 - smoothstep(0.14, 0.34, s.tall);
  let tuft = noise(p.xz * 0.75 + 60.0) * 0.55 + noise(p.xz * 3.4) * 0.45;
  s.tall += low * mow * (0.02 + 0.2 * mow * mow + 0.24 * smoothstep(0.62 - 0.1 * mow, 0.86, tuft) * mow) * (1.0 - gone);
  s.litter = max(s.litter, 0.3 * mow * smoothstep(0.6, 0.85, tuft) * (1.0 - gone) * smoothstep(0.6, 2.0, edge));
  return s;
}
/// an air photograph is a picture of lit ground, exposed for roofs: as a colour it is a stop low
fn bright(c: vec3f) -> vec3f { return min(c * 1.7, vec3f(0.75)); }
/// Where the photograph shows paving nobody mapped: pale, and no colour in it at all. Not under crowns that were measured: the
/// photograph is of another year than they are, and what stands there now stands in grass.
fn paved(m: vec4f, low: vec3f) -> vec4f {
  let hi = max(low.r, max(low.g, low.b)); let lo = min(low.r, min(low.g, low.b));
  return vec4f(m.r, m.g * (1.0 - smoothstep(0.2, 0.3, hi) * smoothstep(0.16, 0.08, (hi - lo) / max(hi, 0.02)) * smoothstep(0.6, 0.2, m.r)), m.ba);
}
