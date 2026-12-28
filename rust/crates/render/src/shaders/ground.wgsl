#include "sward.wgsl"
#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// The ground (terrainMaterial of world/scene.ts, FLOOR_PARS of flora/undergrowth.ts). From far off it is its
// photograph; near by the photograph only says what it is, and grass, litter and earth are painted.
@group(1) @binding(0) var photo: texture_2d<f32>;
/// red: how closed the crowns are overhead; green: how much of it may be grass; blue: how tall, 0 a lawn; alpha: 0 where nobody knows, else how far past a road's edge, a quarter at the edge and 1 at 12 m
@group(1) @binding(1) var cover_map: texture_2d<f32>;
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f) -> V { return V(frame.clip * vec4f(p, 1), p, n.xyz, uv); }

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
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let p = v.at; let n = normalize(v.n); let w = p.xz;
  let dx = dpdx(w); let dy = dpdy(w); let px = max(length(dx), length(dy));
  let shot = bright(textureSample(photo, held, v.uv).rgb);
  let low = bright(textureSampleBias(photo, held, v.uv, 2.5).rgb);
  var m = textureSample(cover_map, held, v.uv);
  let about = textureSampleBias(cover_map, held, v.uv, 3.0).r;
  let wide = textureSample(litter_map, repeated, TURN * w * 0.115 + 0.31).rgb;
  let far = distance(frame.eye.xyz, p);
  kept = 0.5 + (noise(w * 0.031) - 0.5) * 0.9;
  // where the photograph shows paving nobody mapped: pale, and no colour in it at all
  let hi = max(low.r, max(low.g, low.b)); let lo = min(low.r, min(low.g, low.b));
  m.g *= 1.0 - smoothstep(0.2, 0.3, hi) * smoothstep(0.16, 0.08, (hi - lo) / max(hi, 0.02));
  let s = spot_of(p, n, m, about, wide.g, far, px);

  // near by the shadows of whatever stood there are taken out of the photograph
  var c = mix(shot, low * (0.82 + 0.36 * wide.g), (1.0 - smoothstep(70.0, 240.0, far)) * s.known) * frame.tint.rgb;
  // where it is green it keeps its light and dark and takes the colour of the grass that stands on it
  let lum = dot(c, vec3f(0.3, 0.55, 0.15));
  let green = smoothstep(0.0, 0.16, (c.g - 0.5 * c.r - 0.5 * min(c.b, c.g)) / max(lum, 0.02));
  let near = s.known * (1.0 - smoothstep(180.0, 340.0, far));
  let patch_ = textureSample(litter_map, repeated, w * 0.023).g + 1.5 * textureSample(litter_map, repeated, vec2f(0.6 * w.x + 0.8 * w.y, 0.6 * w.y - 0.8 * w.x) * 0.09).g;
  let open = smoothstep(0.02, 0.5, s.grass);
  c = mix(c, frame.sward.rgb * (0.35 + 0.65 * clamp(lum / 0.16, 0.4, 1.8)) * (0.6 + 1.25 * patch_), 0.85 * mix(green, max(green * 0.6, open), near));
  let litter = textureSample(litter_map, repeated, w * 0.42).rgb;
  let leaves = vec3f(1.55, 1.5, 1.45);
  if (near > 0.0 && open > 0.0) {
    // the blades; the ground shows between them, in their shade
    let turf = painted(p, dx, dy, s.tall);
    let soil = mix(c, leaves * vec3f(0.05, 0.042, 0.03), 0.35) * mix(0.55, 1.0, smoothstep(8.0, 60.0, far));
    c = mix(c, mix(soil, turf.rgb * (0.75 + 0.25 * clamp(lum / 0.16, 0.5, 1.6)), 0.92 * turf.a), near * open);
  }
  if (s.earth > 0.0) {
    let fine = mix(0.5, noise(w * 31.0), 1.0 - smoothstep(0.01, 0.04, px));
    c = mix(c, mix(vec3f(0.088, 0.064, 0.042), vec3f(0.17, 0.13, 0.088), noise(w * 2.3 + 8.0) * 0.6 + 0.4 * fine) * (0.8 + 0.4 * fine), s.earth * near * 0.92);
  }
  // the same litter at two scales and two angles, so that it never shows its repeat
  var floor_ = litter * (0.55 + 1.5 * wide) * leaves * (0.5 + 1.55 * patch_);
  floor_ = mix(floor_, vec3f(dot(floor_, vec3f(0.3, 0.55, 0.15))) * vec3f(1.02, 0.96, 0.82), clamp(1.5 - 3.6 * patch_, 0.0, 0.6));
  c = mix(c, floor_, min(1.0, s.litter) * s.known);
  return vec4f(hazed(lit(Surface(c, n, 1.0, 0.0, 1.0), p, sunlit(p, n)), p), 1);
}
