#include "sward.wgsl"
// What grows at a place on the ground, out of its photograph and the map of its cover: for whoever paints the ground and whoever plants it.
@group(1) @binding(0) var photo: texture_2d<f32>;
/// red: how closed the crowns are overhead; green: how well the place is kept, as `kept` has it; blue: 0 where a town has paved it from the kerb to the houses (`paves` of plan.rs), three sixteenths where it is tilled, a quarter a lawn, and from there to 1 how tall it stands; alpha: 0 where nobody knows, else how far past a road's edge, a quarter at the edge and 1 at 12 m
@group(1) @binding(1) var cover_map: texture_2d<f32>;
/// how much of a place is paved from the kerb to the houses
fn towned(m: vec4f) -> f32 { return (1.0 - smoothstep(0.08, 0.17, m.b)) * smoothstep(0.05, 0.2, m.a); }
/// how much of a place is a field between its rows
fn tilled(m: vec4f) -> f32 { return (1.0 - smoothstep(0.195, 0.24, m.b)) * smoothstep(0.1, 0.17, m.b) * smoothstep(0.05, 0.2, m.a); }
/// how the slabs lie there, in radians from east: the last bits of red and green have it, as so many parts of a right angle
fn turned_of(m: vec4f) -> f32 { let r = u32(m.r * 255.0 + 0.5); let g = u32(m.g * 255.0 + 0.5); return f32((r & 15u) * 8u + (g & 7u)) / 128.0 * 1.5707963; }
/// Reads that second number, where the tile is fine enough to have one, and puts in its place how much may be grass; and how tall it is, from 0.
fn cared(m: vec4f, at: vec2f) -> vec4f { kept = mix(anyhow(at), m.g, smoothstep(0.05, 0.2, m.a)); return vec4f(m.r, (1.0 - towned(m)) * (1.0 - 0.98 * tilled(m)), clamp((m.b - 0.25) / 0.75, 0.0, 1.0), m.a); }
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
/// How much a place is a bank too steep for a mower and for soil to lie still: none under some 28 degrees, all of it from 48
fn steep_of(n: vec3f) -> f32 { return smoothstep(0.53, 1.1, length(n.xz) / max(n.y, 0.05)); }
/// What a steep bank wears, `cover` of it rough grass and the rest earth that rain has run down. It is painted on the bank itself and not from above, or it would be drawn out as long as the bank is high. `dx`, `dy`: how much of `p` a dot is
fn bank_look(p: vec3f, n: vec3f, dx: vec3f, dy: vec3f, cover: f32) -> vec3f {
  let side = smoothstep(0.38, 0.62, abs(n.x) / max(abs(n.x) + abs(n.z), 1e-4)); let px = max(length(dx), length(dy));
  var c = vec3f(0);
  for (var i = 0; i < 2; i++) {
    let share = select(1.0 - side, side, i == 1); if (share <= 0.0) { continue; }
    let q = select(p.xy, p.zy, i == 1) * vec2f(1, -1); let u = select(dx.xy, dx.zy, i == 1) * vec2f(1, -1); let v = select(dy.xy, dy.zy, i == 1) * vec2f(1, -1);
    // rills that go straight down, clods and stones between them, darker where a sod came off
    let rill = noise(vec2f(q.x * 2.1 + 0.5 * noise(q * 1.3), q.y * 0.35)) * 0.6 + noise(vec2f(q.x * 6.3, q.y * 1.1 + 4.0)) * 0.4;
    let clod = textureSampleGrad(litter_map, repeated, q * 0.55, u * 0.55, v * 0.55).g; let fine = mix(0.5, noise(q * 29.0), 1.0 - smoothstep(0.01, 0.04, px));
    let earth = mix(vec3f(0.05, 0.036, 0.021), vec3f(0.155, 0.11, 0.062), clamp(0.45 * rill + 0.4 * fine + 0.35 * (noise(q * 9.0) - 0.4) + 1.6 * clod, 0.0, 1.0)) * (0.6 + 0.6 * smoothstep(0.25, 0.6, rill));
    // grass nobody cuts: two layers of blades at two sizes, that hang down, and dead stalks among them
    let a = textureSampleGrad(sward_map, repeated, q * vec2f(0.42, 0.3), u * vec2f(0.42, 0.3), v * vec2f(0.42, 0.3)); let b = textureSampleGrad(sward_map, repeated, TURN * q * 0.21 + 0.37, TURN * u * 0.21, TURN * v * 0.21);
    let t = select(b, a, a.b > b.b);
    let turf = mix(grass(q, t.r, t.g, px), vec3f(0.2, 0.165, 0.09), 0.45 * step(0.72, t.g)) * (0.75 + 0.5 * t.g) * exp(-(1.0 - t.b) * 1.8) * frame.sward.w * vec3f(1, 1, 0.74);
    c += share * mix(earth, turf, smoothstep(0.3, 0.6, cover + 0.9 * (t.b - 0.5)));
  }
  return c;
}
/// The same as `paved`, with the edge that a photograph with dots half a metre wide has lost: broken off here and there, and no more than a hand of it soft
fn paved_at(m: vec4f, low: vec3f, w: vec2f) -> vec4f {
  let part = 1.0 - paved(vec4f(m.r, 1.0, m.ba), low).g;
  let edge = part + 0.16 * (noise(w * 0.9 + 3.0) - 0.5) + 0.07 * (noise(w * 4.3) - 0.5) ;
  return vec4f(m.r, m.g * (1.0 - smoothstep(0.47, 0.53, edge)), m.ba);
}
/// Where the sod of a steep bank held and where it slid: `q` is along the bank and up, and what slid went down
fn worn_off(q: vec2f) -> f32 { return noise(q * vec2f(0.5, 0.3) + 8.0) * 0.4 + noise(q * vec2f(1.9, 1.1)) * 0.3 + noise(q * 5.3) * 0.18 + noise(q * 14.0) * 0.12; }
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
  // a steep bank is let go: rough grass in tufts and tongues, the less of it the steeper, and earth between them
  let steep = steep_of(n);
  if (steep > 0.0) {
    let q = p.xz + p.y * vec2f(0.83, 0.61); let side = smoothstep(0.38, 0.62, abs(n.x) / max(abs(n.x) + abs(n.z), 1e-4));
    let lies = mix(worn_off(p.xy), worn_off(p.zy), side);
    let bare = smoothstep(1.0, 2.6, length(n.xz) / max(n.y, 0.05)); let grown = smoothstep(0.18 + 0.26 * bare, 0.46 + 0.26 * bare, lies) * frame.rule.z;
    s.grass = mix(s.grass, 0.9 * grown, steep); s.earth = mix(s.earth, 1.0 - grown, steep); s.tall = mix(s.tall, 0.24 + 0.3 * noise(q * 0.8 + 31.0), steep); s.litter *= 1.0 - 0.7 * steep;
  }
  let mow = amount(MOWING) * (1.0 - steep); let low = 1.0 - smoothstep(0.14, 0.34, s.tall);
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
