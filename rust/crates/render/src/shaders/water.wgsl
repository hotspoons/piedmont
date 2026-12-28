#include "light.wgsl"
#include "dome.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "stuff.wgsl"
// Streams, ponds and the sea (world/water.ts, world/waterShader.ts). The waves' slopes, the way colour goes with depth and
// the foam at the bank are ported from tuxalin/water-shader, https://github.com/tuxalin/water-shader, MIT License,
// Copyright (c) 2017 tuxalin; the whole text of that licence is in NOTICE. What it mirrors is found in the picture drawn so
// far, and in the sky where the picture does not have it.
@group(1) @binding(0) var under: texture_2d<f32>;
@group(1) @binding(1) var deep: texture_depth_multisampled_2d;
/// the sea: how high, half of how wide its sheet is, and 1 where the ground falls away with the earth; and how many stretches of road are lower than it
/// and dry: from where to where each goes, and then how far beside it there is no sea
struct Sea { at: vec4f, dry: array<vec4f, 48> }
@group(1) @binding(2) var<uniform> sea: Sea;
/// `own`: how deep it is taken to be, m; which way it goes, as long as its waves are big; and what it is: a stream, a sheet, or foam
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) own: vec4f, @location(2) uv: vec2f }

#if SEA
const N = 128u;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> V {
  let q = array(vec2u(0, 0), vec2u(0, 1), vec2u(1, 0), vec2u(1, 0), vec2u(0, 1), vec2u(1, 1))[i % 6u] + vec2u(i / 6u % N, i / 6u / N);
  // close together round the eye and wide apart at the edge
  let g = vec2f(q) / f32(N) * 2.0 - 1.0;
  let step = sea.at.y * 0.0005;
  let p = floor(frame.eye.xz / step) * step + g * abs(g) * sea.at.y;
  let at = vec3f(p.x, sea.at.x - sea.at.z * dot(p, p) / 12742000.0, p.y);
  return V(frame.clip * vec4f(at, 1), at, vec4f(60, 0.7986, 0.6018, 1), vec2f(0.5));
}
#else
@vertex fn vertex(@location(0) at: vec3f, @location(1) own: vec4f, @location(2) uv: vec2f) -> V { return V(frame.clip * vec4f(at, 1), at, own, uv); }
#endif

// the web game's `swamp` look, which is what it draws unless a map says otherwise, and `natural` colours
const WAVE = 0.5; const HIGH = 0.55; const LONG = 1.5; const STEEP = 0.7; const FOAM = 0.45; const SKY = 0.245;
const EXTINCT = vec3f(2.5, 5.5, 10);

fn whole(p: vec2f) -> f32 {
  let q = vec2u(vec2i(p));
  var h = q.x * 374761393u + q.y * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32((h ^ (h >> 16u)) & 0xffffu) / 65535.0;
}
fn drift(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(whole(i), whole(i + vec2f(1, 0)), u.x), mix(whole(i + vec2f(0, 1)), whole(i + 1.0), u.x), u.y);
}
/// one row of waves: how the surface leans under it. `d`: the way it goes, `a`: how high, `l`: how long, `q`: how steep, `s`: how fast it wanders
fn row(p: vec2f, size: f32, tilt: f32, d: vec2f, a: f32, l: f32, q: f32, s: f32) -> vec3f {
  let w = 2.0 * PI / (l * LONG * size);
  let v = w * dot(p, d) - sqrt(9.81 * w) * frame.eye.w + drift(p * s / size + l) * 2.0 * PI;
  let wa = w * a * size * tilt;
  return vec3f(d.x * wa * cos(v), q * STEEP * wa * sin(v), d.y * wa * cos(v));
}
fn waves(p: vec2f, flow: vec2f, size: f32) -> vec3f {
  let tilt = HIGH * pow(size, 0.4);
  let a = normalize(vec2f(flow.x * 0.88 - flow.y * 0.47, flow.x * 0.47 + flow.y * 0.88));
  let b = normalize(vec2f(flow.x * 0.88 + flow.y * 0.47, -flow.x * 0.47 + flow.y * 0.88));
  return normalize(vec3f(0, 1, 0) - row(p, size, tilt, flow, 0.3, 19.0, 0.75, 0.05) - row(p, size, tilt, a, 0.17, 10.5, 0.65, 0.09) - row(p, size, tilt, b, 0.1, 5.6, 0.55, 0.16)
    - row(p, size, tilt, normalize(flow + a), 0.055, 3.1, 0.5, 0.3) - row(p, size, tilt, normalize(a - b), 0.03, 1.7, 0.45, 0.55));
}

/// how far off what is drawn at a dot is, along the way the camera looks; nothing there is as good as endless
fn stands(uv: vec2f) -> f32 { let d = textureLoad(deep, vec2i(uv * frame.size.xy), 0); return select(1e9, 0.2 / d, d > 0.0); }
/// What the water sees that way; `near`: how much of it is looked for in the picture, for from far off that would be nothing but specks: along the ray through the picture, in longer and longer steps, until it goes behind something.
fn met(at: vec3f, d: vec3f, start: f32, near: f32) -> vec3f {
  let sky = mirrored(normalize(vec3f(d.x, max(d.y, 0.02), d.z)));
  if (near <= 0.0) { return sky; }
  let a = frame.clip * vec4f(at, 1); let b = frame.clip * vec4f(d, 0);
  var was = 0.0; var t = 0.6 * start;
  for (var i = 0; i < 26; i++) {
    let q = a + b * t;
    if (q.w < 0.25) { break; }
    let uv = q.xy / q.w * vec2f(0.5, -0.5) + 0.5;
    if (any(uv <= vec2f(0)) || any(uv >= vec2f(1))) { break; }
    let far = stands(uv);
    if (q.w > far) {
      // it went behind something in this step: where?
      var lo = was; var hi = t;
      for (var k = 0; k < 5; k++) { let m = (lo + hi) * 0.5; let e = a + b * m; if (e.w > stands(e.xy / e.w * vec2f(0.5, -0.5) + 0.5)) { hi = m; } else { lo = m; } }
      let e = a + b * hi; let at_ = e.xy / e.w * vec2f(0.5, -0.5) + 0.5;
      // (or behind something that stands far in front of the ray, and hides what the water would see)
      if (e.w - stands(at_) > 0.5 + 0.1 * (hi + 1.0)) { was = t; t = t * 1.32 + 0.05; continue; }
      let edge = min(min(at_.x, 1.0 - at_.x) * 8.0, min(at_.y, 1.0 - at_.y) * 14.0);
      return mix(sky, textureSampleLevel(under, held, at_, 0.0).rgb, near * clamp(edge, 0.0, 1.0));
    }
    was = t; t = t * 1.32 + 0.05;
  }
  return sky;
}

@fragment fn fragment(v: V) -> @location(0) vec4f {
  let to = frame.eye.xyz - v.at; let far = length(to); let see = to / max(far, 1e-3);
#if SEA
  for (var i = 0u; i < u32(sea.at.w); i++) {
    let r = sea.dry[i * 2u]; let d = r.zw - r.xy; let q = v.at.xz - r.xy;
    if (length(q - d * clamp(dot(q, d) / max(dot(d, d), 0.01), 0.0, 1.0)) < sea.dry[i * 2u + 1u].x) { discard; }
  }
#endif
  let sun = sunlit(v.at, vec3f(0, 1, 0));
#if !SEA
  if (v.own.w > 1.5) {
    // foam racing down a fall, thinner at its edges
    let along = v.uv.y * 6.0 - frame.eye.w * 2.2;
    let n = noise(vec2f(v.uv.x * 9.0, along)) * 0.7 + noise(vec2f(v.uv.x * 23.0, along * 2.0)) * 0.3;
    let edge = smoothstep(0.0, 0.25, v.uv.x) * (1.0 - smoothstep(0.75, 1.0, v.uv.x));
    let a = 0.85 * clamp(n * 1.6 - 0.35, 0.0, 1.0) * edge;
    let c = vec3f(0.9, 0.94, 0.96) * (frame.sun.rgb * max(frame.lamp.y, 0.0) * sun + from_sky(vec3f(0, 1, 0)) + lamps_on(v.at, vec3f(0, 1, 0)));
    return vec4f(hazed(c, v.at), a);
  }
#endif
  let line = v.own.w < 0.5;
  let long = length(v.own.yz); let size = select(clamp(long, 0.12, 1.0), 1.0, long < 1e-3 || line); let flow = v.own.yz / max(long, 1e-3);
  // an analytic slope has no smaller copies of itself: it is taken back with distance, the short waves' sooner
  let calm = mix(0.35, 1.0, 1.0 - smoothstep(300.0 * size, 2600.0 * size, far));
  let n = normalize(mix(vec3f(0, 1, 0), waves(v.at.xz, flow, size), WAVE * select(1.0, 0.35, line) * calm));
  let depth = max(v.own.x, 0.0);
#if SEA
  var c = vec3f(0.0284, 0.1095, 0.147); var cover = 0.9;
#else
  var c = select(vec3f(0.0612, 0.162, 0.1946), vec3f(0.045, 0.062, 0.045), line); var cover = select(0.87, 0.7, line);
#endif
  let shore = mix(c, vec3f(0.738, 0.8148, 0.738), select(0.5, 0.2, line));
  let band = select(1.5, 0.3, line);
  // deeper is darker, red first; only the last of it at the bank is pale
  var body = mix(c, c * vec3f(0.3, 0.52, 0.74), 1.0 - exp(-depth / EXTINCT.g));
  body = mix(shore, body, smoothstep(0.0, 0.55 * band, depth));
  let fn_ = noise(v.at.xz * 2.7 + flow * frame.eye.w * 0.6) * 0.6 + noise(v.at.xz * 7.3 - flow * frame.eye.w * 0.9) * 0.4;
  let foam = (1.0 - smoothstep(0.06, max(0.5 * band, 0.07), depth)) * smoothstep(0.42, 0.8, fn_) * FOAM * (1.0 - smoothstep(140.0, 420.0, far));
  body = mix(body, vec3f(0.847, 0.913, 0.913), foam);
  // a ribbon's cut edge does not show: it thins out, and wanders as a bank does
  let wander = noise(v.at.xz * 0.9) * 0.6 + noise(v.at.xz * 3.1) * 0.4;
  cover *= smoothstep(0.02, 0.09, depth - 0.1 * wander);
  if (cover < 0.01) { discard; }
  let slant = pow(1.0 - clamp(dot(n, see), 0.0, 1.0), 3.0);
  body *= mix(vec3f(1), vec3f(1.55, 1.7, 1.75), slant * 0.65);
  // its own light: what it is made of, and the sun's glint
  let s = Surface(body, n, select(0.26, 0.14, line), 0.05, 1.0);
  var out = body * (frame.sun.rgb * max(dot(n, frame.lamp.xyz), 0.0) * sun + from_sky(vec3f(0, 1, 0))) + by_lamps(s, body, vec3f(0.02), see, max(dot(n, see), 1e-3), v.at);
  let h = normalize(see + frame.lamp.xyz); let nh = max(dot(n, h), 0.0); let a2 = pow(s.rough, 4.0); let dd = nh * nh * (a2 - 1.0) + 1.0;
  out += frame.sun.rgb * sun * max(dot(n, frame.lamp.xyz), 0.0) * (0.02 + 0.98 * pow(1.0 - max(dot(see, h), 0.0), 5.0)) * a2 / (dd * dd) * 0.25 / max(0.1, dot(n, see));
  // and what it mirrors. Ripples throw the picture about less than they would, or it would be torn to dots
  let r = reflect(-see, normalize(mix(vec3f(0, 1, 0), n, 0.45)));
  let share = 1.0 - (1.0 - SKY * (0.08 + 0.92 * slant) * smoothstep(0.0, 0.8, depth)) * (1.0 - 0.9 * slant * smoothstep(0.3, 1.0, depth));
  if (share > 0.004) { out = mix(out, met(v.at, r, 1.0 + 0.3 * drift(v.at.xz * 7.0), 1.0 - smoothstep(300.0, 700.0, far)), share); }
  return vec4f(hazed(out, v.at), max(cover, share * smoothstep(0.02, 0.09, depth)));
}
