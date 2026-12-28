#include "spot.wgsl"
#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// The ground (terrainMaterial of world/scene.ts, FLOOR_PARS of flora/undergrowth.ts). From far off it is its
// photograph; near by the photograph only says what it is, and grass, litter and earth are painted.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f) -> V { return V(frame.clip * vec4f(p, 1), p, n.xyz, uv); }

@fragment fn fragment(v: V) -> @location(0) vec4f {
  let p = v.at; let n = normalize(v.n); let w = p.xz;
  let dx = dpdx(w); let dy = dpdy(w); let px = max(length(dx), length(dy));
  let shot = bright(textureSample(photo, held, v.uv).rgb);
  let low = bright(textureSampleBias(photo, held, v.uv, 2.5).rgb);
  let m = paved(textureSample(cover_map, held, v.uv), low);
  let about = textureSampleBias(cover_map, held, v.uv, 3.0).r;
  let wide = textureSample(litter_map, repeated, TURN * w * 0.115 + 0.31).rgb;
  let far = distance(frame.eye.xyz, p);
  kept = 0.5 + (noise(w * 0.031) - 0.5) * 0.9;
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
  return vec4f(hazed(lit(rained_on(Surface(c, n, 1.0, 0.0, 1.0), p), p, sunlit(p, n)), p), 1);
}
