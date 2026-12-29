#include "light.wgsl"
#include "dome.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "waterlook.wgsl"
// Streams, ponds and the sea. The bed is seen through what water there is, by the depth of the picture drawn so far;
// what the water mirrors is found in that picture too, and in the sky where the picture does not have it.
@group(1) @binding(0) var under: texture_2d<f32>;
@group(1) @binding(1) var deep: texture_depth_multisampled_2d;
/// the sea: how high, half of how wide its sheet is, and 1 where the ground falls away with the earth; and how many stretches of road are lower than it
/// and dry: from where to where each goes, and then how far beside it there is no sea
struct Sea { at: vec4f, dry: array<vec4f, 48> }
@group(1) @binding(2) var<uniform> sea: Sea;
/// each band of waves (wave.wgsl), as swell.wgsl drew it for this picture
@group(1) @binding(3) var bands: texture_2d_array<f32>;
@group(1) @binding(4) var tiled: sampler;
/// `own`: how deep it is taken to be, m; which way and how fast it runs, or how far the wind blows over it; and its kind
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) own: vec4f, @location(2) uv: vec2f }

fn sea_at(p: vec2f) -> f32 { return sea.at.x - sea.at.z * dot(p, p) / 12742000.0; }
#if SEA
const ROUND = 224u; const RINGS = 176u;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> V {
  let q = array(vec2u(0, 0), vec2u(0, 1), vec2u(1, 0), vec2u(1, 0), vec2u(0, 1), vec2u(1, 1))[i % 6u] + vec2u(i / 6u % ROUND, i / 6u / ROUND);
  // rings round the eye, each wider than the last by the same share: a wave is drawn as well as it can be seen
  let near = max(0.4, 0.25 * (frame.eye.y - sea.at.x)); let grow = log(sea.at.y / near) / f32(RINGS - 1u);
  let r = select(near * exp(f32(q.y - 1u) * grow), 0.0, q.y == 0u); let a = f32(q.x) * 2.0 * PI / f32(ROUND);
  let p = frame.eye.xz + r * vec2f(cos(a), sin(a));
  var at = vec3f(p.x, sea_at(p), p.y);
  let g = grown(frame.tide.w); let wide = max(r * grow, r * 2.0 * PI / f32(ROUND));
  for (var b = 0u; b < 3u; b++) { at.y += g[b] * textureSampleLevel(bands, tiled, into_band(b, p), i32(b), log2(max(wide * length(frame.band[b].xy) * 256.0, 1.0)) + 0.5).x; }
  return V(frame.clip * vec4f(at, 1), at, vec4f(60, frame.tide.w, 0, LIES), vec2f(0));
}
#else
@vertex fn vertex(@location(0) at: vec3f, @location(1) own: vec4f, @location(2) uv: vec2f) -> V { return V(frame.clip * vec4f(at, 1), at, own, uv); }
#endif

/// how far off what is drawn at a dot is, along the way the camera looks; nothing there is as good as endless
fn stands(uv: vec2f) -> f32 { let d = textureLoad(deep, vec2i(clamp(uv, vec2f(0), vec2f(0.9999)) * frame.size.xy), 0); return select(1e9, 0.2 / d, d > 0.0); }
/// The sky a rough surface sees that way: from a little under to a good deal over it.
fn sky_there(d: vec3f, s: f32) -> vec3f {
  let up = vec3f(0, 1, 0) * s;
  return (mirrored(normalize(vec3f(d.x, max(d.y, 0.02), d.z))) * 2.0 + mirrored(normalize(vec3f(d.x, max(d.y, 0.02), d.z) + up * 1.1)) + mirrored(normalize(vec3f(d.x, max(d.y - 1.1 * s, 0.02), d.z)))) * 0.25;
}
/// What the water sees that way: along the ray through the picture, in longer and longer steps, until it goes behind something. `s`: how rough it is: what is far behind it is drawn out upward.
fn met(at: vec3f, d: vec3f, start: f32, s: f32) -> vec3f {
  let sky = sky_there(d, s);
  let a = frame.clip * vec4f(at, 1); let b = frame.clip * vec4f(d, 0);
  var was = 0.0; var t = 0.6 * start;
  for (var i = 0; i < 26; i++) {
    let q = a + b * t;
    if (q.w < 0.25) { break; }
    let uv = q.xy / q.w * vec2f(0.5, -0.5) + 0.5;
    if (any(uv <= vec2f(0)) || any(uv >= vec2f(1))) { break; }
    if (q.w > stands(uv)) {
      // it went behind something in this step: where?
      var lo = was; var hi = t;
      for (var k = 0; k < 5; k++) { let m = (lo + hi) * 0.5; let e = a + b * m; if (e.w > stands(e.xy / e.w * vec2f(0.5, -0.5) + 0.5)) { hi = m; } else { lo = m; } }
      let e = a + b * hi; let there = e.xy / e.w * vec2f(0.5, -0.5) + 0.5;
      // (or behind something that stands far in front of the ray, and hides what the water would see)
      if (e.w - stands(there) > 0.5 + 0.1 * (hi + 1.0)) { was = t; t = t * 1.32 + 0.05; continue; }
      let edge = min(min(there.x, 1.0 - there.x) * 8.0, min(there.y, 1.0 - there.y) * 14.0);
      // what the unseen waves draw out: upward, for downward there is the bank's foot
      let tall = s * hi / length(frame.up.xyz) / e.w * 0.5;
      var c = textureSampleLevel(under, held, there, 0.0).rgb * 0.34;
      for (var k = 1; k < 5; k++) { c += textureSampleLevel(under, held, vec2f(there.x, max(there.y - tall * f32(k) * 0.5, 0.0)), 0.0).rgb * array(0.0, 0.26, 0.2, 0.13, 0.07)[k]; }
      return mix(sky, c, clamp(edge, 0.0, 1.0));
    }
    was = t; t = t * 1.32 + 0.05;
  }
  return sky;
}

/// one band at a place, as it leans on the map; and what of it is too small to be seen
fn band_there(b: u32, p: vec2f, dx: vec2f, dy: vec2f, much: f32) -> vec3f {
  let v = textureSampleGrad(bands, tiled, into_band(b, p), i32(b), into_band(b, dx), into_band(b, dy));
  return vec3f(out_of_band(b, v.yz) * much, v.w * much * much);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let p = v.at.xz; let dx = dpdx(p); let dy = dpdy(p);
  let to = frame.eye.xyz - v.at; let far = length(to); let see = to / max(far, 1e-3);
#if SEA
  for (var i = 0u; i < u32(sea.at.w); i++) {
    let r = sea.dry[i * 2u]; let d = r.zw - r.xy; let q = p - r.xy;
    if (length(q - d * clamp(dot(q, d) / max(dot(d, d), 0.01), 0.0, 1.0)) < sea.dry[i * 2u + 1u].x) { discard; }
  }
#else
  // (where the sea stands over it there is one water and not two)
  if (v.own.w > 0.5 && v.own.w < 1.5 && v.at.y < sea_at(p) + 0.02 && distance(p, frame.eye.xz) < sea.at.y * 0.99) { discard; }
#endif
  let up = vec3f(0, 1, 0);
  let sun = sunlit(v.at, up);
  let day = frame.sun.rgb * max(frame.lamp.y, 0.0) * sun + from_sky(up) + lamps_on(v.at, up);
#if !SEA
  if (v.own.w > 1.5) {
    // foam racing down a fall, thinner at its edges
    let along = v.uv.y * 6.0 - frame.eye.w * 2.2;
    let n = noise(vec2f(v.uv.x * 9.0, along)) * 0.7 + noise(vec2f(v.uv.x * 23.0, along * 2.0)) * 0.3;
    let edge = smoothstep(0.0, 0.25, v.uv.x) * (1.0 - smoothstep(0.75, 1.0, v.uv.x));
    return vec4f(hazed(vec3f(0.8, 0.83, 0.84) * day, v.at), 0.85 * clamp(n * 1.6 - 0.35, 0.0, 1.0) * edge);
  }
#endif
  let w = water_surface(p, v.own, dx, dy, far);
  let n = normalize(vec3f(-w.lean.x, 1.0, -w.lean.y));
  // the bed: how much water there is over it, and where it is seen, for light bends on its way out
  let uv = v.clip.xy * frame.size.zw; let mine = max(dot(frame.ahead.xyz, v.at - frame.eye.xyz), 0.05);
  var there = uv; var thick = max(stands(uv) / mine - 1.0, 0.0) * far;
  let bent = frame.clip * vec4f(v.at - see * thick + vec3f(w.lean.x, 0, w.lean.y) * min(thick, 1.5) * 0.35, 1);
  let uv2 = bent.xy / max(bent.w, 0.05) * vec2f(0.5, -0.5) + 0.5; let past = stands(uv2);
  if (past > mine && past < 1e8) { there = uv2; thick = mix(thick, (past / mine - 1.0) * far, 0.5); }
  let depth = thick * max(see.y, 0.0);
  // down with the sun and up to the eye, both bent toward the upright
  let lost = exp(-w.dim * depth * (1.15 + 1.0 / sqrt(1.0 - (1.0 - see.y * see.y) * 0.565)));
  let bed = textureSampleLevel(under, held, there, 0.0).rgb;
  let body = w.body * day * 1.0;
  var out = mix(body, bed, lost);
  // the white line where it laps at the bank, coming and going
  let froth = noise(p * 2.7) * 0.6 + noise(p * 7.3 + frame.eye.w * 0.3) * 0.4; let lap = 0.05 + 0.03 * sin(frame.eye.w * 1.3 + noise(p * 0.4) * 9.0);
  let white = (1.0 - smoothstep(lap * 0.5, lap * 1.6, depth)) * smoothstep(0.004, 0.02, depth) * smoothstep(0.5, 0.75, froth) * 0.5 * (1.0 - smoothstep(60.0, 200.0, far));
  out = mix(out, vec3f(0.62, 0.63, 0.6) * day, white);

  let s = sqrt(w.more * 0.5);
  let faces = normalize(vec3f(-w.lean.x, 1.0, -w.lean.y) + vec3f(turned_to(see, s), 0.0).xzy);
  let c = max(dot(faces, see), 0.02);
  // (a skin of water over the ground is no mirror yet)
  let share = throws_back(max(dot(n, see), 0.02), s) * smoothstep(0.0, 0.025, depth) * (1.0 - white);
  // what comes at the eye from under the surface was not thrown back
  var r = reflect(-see, faces); r.y = max(r.y, 0.004);
  let glare = frame.sun.rgb * sun * glitter(n, see, frame.lamp.xyz, w.more);
  let lamps_ = by_lamps(Surface(vec3f(0), n, clamp(pow(w.more, 0.25), 0.14, 0.6), 0.0, 1.0), vec3f(0), vec3f(0.02), see, max(dot(n, see), 1e-3), v.at);
  out = out * (1.0 - share) + (glare + lamps_) * smoothstep(0.0, 0.03, depth) + share * met(v.at, normalize(r), max(1.0, far * 0.02), s);
  // a stream nobody measured lies on the ground as a ribbon, and thins out at its cut edge; a pond's skirt lies under the bank, and where there is none it ends
  let wander = noise(p * 0.9) * 0.6 + noise(p * 3.1) * 0.4;
  var a = select(1.0 - smoothstep(0.55, 1.0, v.uv.x + 0.25 * (wander - 0.5)), smoothstep(0.02, 0.09, v.own.x - 0.1 * wander), v.own.w < 0.5);
#if SEA
  a = 1.0;
#endif
  if (a < 0.01) { discard; }
  return vec4f(hazed(out, v.at), a);
}
