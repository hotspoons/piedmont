#include "light.wgsl"
#include "dome.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "waterlook.wgsl"
#include "round.wgsl"
// Streams, ponds and the sea. The bed is seen through what water there is, by the depth of the picture drawn so far;
// what the water mirrors is found in that picture too, and in the sky where the picture does not have it.
@group(1) @binding(0) var under: texture_2d<f32>;
@group(1) @binding(1) var deep: texture_depth_multisampled_2d;
/// the sea: how high, half of how wide its sheet is, and 1 where the ground falls away with the earth; and how many stretches of road are lower than it
/// and dry: from where to where each goes, and then how far beside it there is no sea
struct Sea { at: vec4f, dry: array<vec4f, 48>, /** what boats do to it (wash.wgsl): where the two maps of that begin, one over how wide each is, and 1 while there is any */ wash: array<vec4f, 2>, /** `Wet` of round.rs: what is mirrored, 2 all of it to 0 the sky alone, how many looks at it, how many steps to it, and where the finest ripples end; how clear it is, and how bright the sun in it */ how: array<vec4f, 2>, /** how many piers there are near by; and of each from where to where it goes, then half of how thick it is */ piers: vec4f, pier: array<vec4f, 32> }
@group(1) @binding(2) var<uniform> sea: Sea;
/// each band of waves (wave.wgsl), as swell.wgsl drew it for this picture
@group(1) @binding(3) var bands: texture_2d_array<f32>;
@group(1) @binding(4) var tiled: sampler;
/// `under` a quarter as wide, and smaller and smaller
@group(1) @binding(6) var dim_: texture_2d<f32>;
/// how far the wind has come over the sea to a place, a sixteenth of the logarithm of the metres, parts of 255 m to the shore, and the current, 128 none (engine/src/reach.rs)
@group(1) @binding(5) var shore_map: texture_2d<f32>;
/// what stands all round, as it was last seen (around.wgsl), how far off it is, and from where it was seen
@group(1) @binding(7) var around_: texture_2d<f32>;
@group(1) @binding(8) var<storage, read> around_far: array<f32>;
struct Mid { now: vec4f, was: vec4f }
@group(1) @binding(9) var<uniform> seen_from: Mid;
/// how far from a place on the water what stands that way is, as far as anybody has seen
fn far_bank(at: vec3f, d: vec3f) -> f32 {
  let o = at - seen_from.now.xyz; let b = dot(o, d);
  // (first as if it stood as far off as can be, then where that says it stands)
  var t = 3000.0;
  for (var i = 0; i < 2; i++) {
    let size = textureDimensions(around_); let q = vec2u(clamp(to_round(o + d * t), vec2f(0), vec2f(0.9999)) * vec2f(size)); let f = around_far[q.y * size.x + q.x];
    // (from high up one looks down through that ray and on to the ground under the water, or to low land: that is no bank. It has to rise over the water by more than such a cell is high)
    let rises = seen_from.now.y + normalize(o + d * t).y * f - at.y;
    // (and around.wgsl writes 3000 for all that is further off: from high up that would be a wall in the open bay)
    if (f > 0.0 && f < 2950.0 && rises > 0.2 + 0.006 * f) { t = max(sqrt(max(b * b - dot(o, o) + f * f, 0.0)) - b, 1.0); } else if (i == 0) { break; }
  }
  return t;
}
/// has nobody ever looked that way? (0: never; less: the sky was there)
fn unseen(d: vec3f) -> bool {
  let size = textureDimensions(around_); let q = vec2i(clamp(to_round(d), vec2f(0), vec2f(0.9999)) * vec2f(size)); let w = i32(size.x);
  return around_far[u32(q.y * w + q.x)] == 0.0 || around_far[u32(q.y * w + (q.x + 5) % w)] == 0.0 || around_far[u32(q.y * w + (q.x + w - 5) % w)] == 0.0;
}
/// the current at a place on the sea, m/s east and south
fn current_there(p: vec2f) -> vec2f {
  if (frame.shore.w < 0.5) { return vec2f(0); }
  let half_ = 0.5 / f32(textureDimensions(shore_map).x); let q = (p - frame.shore.xy) * frame.shore.z;
  if (any(q < vec2f(half_)) || any(q > vec2f(1.0 - half_))) { return vec2f(0); }
  let v = (textureSampleLevel(shore_map, tiled, q, 0.0).ba * 255.0 - 128.0) / 127.0 * 0.8;
  return v * smoothstep(0.01, 0.03, length(v));
}
/// What a current does round the piers of a bridge: it heaps up before each, in rings that stand, and leaves two lines and a road of eddies behind it. How the water leans for that, how smooth it is there, and how much foam there is
fn round_piers(p: vec2f, run: vec2f) -> vec4f {
  let fast = length(run); var out = vec4f(0); if (fast < 0.04) { return out; }
  let w = run / fast; let side = vec2f(-w.y, w.x); let much = smoothstep(0.04, 0.35, fast);
  for (var i = 0; i < i32(sea.piers.x); i++) {
    let e = sea.pier[i * 2]; let r = sea.pier[i * 2 + 1].x; let c = (e.xy + e.zw) * 0.5; let d = p - c;
    let half_ = abs(dot(e.zw - e.xy, side)) * 0.5 + r; let long = abs(dot(e.zw - e.xy, w)) * 0.5 + r;
    let behind = dot(d, w) - long; let off = dot(d, side);
    if (behind > 24.0 * half_ + 12.0 || behind < -2.0 * long - 4.0 || abs(off) > 5.0 * half_ + 8.0) { continue; }
    let k = clamp(dot(p - e.xy, e.zw - e.xy) / max(dot(e.zw - e.xy, e.zw - e.xy), 1e-4), 0.0, 1.0); let near = p - e.xy - (e.zw - e.xy) * k; let gap = max(length(near) - r, 0.0); let away = near / max(length(near), 1e-3);
    // rings that stand before it
    let front = smoothstep(0.3, -0.6, dot(away, w)); out += vec4f(away * 0.3 * cos(gap * 16.0) * exp(-gap * 1.7) * front * much, 0, 0);
    if (behind > -long) {
      let b = max(behind, 0.0); let fades = exp(-b / (9.0 * half_ + 3.0));
      // the two lines that open behind it
      let line = abs(off) - half_ - 0.22 * b; out += vec4f(side * sign(off) * 0.2 * cos(line * 7.0) * exp(-line * line * 1.4) * fades * much, 0, 0);
      // and the eddies between them, carried off
      let wide = half_ * 1.1 + 0.12 * b; let road = exp(-off * off / (wide * wide)) * fades * much * smoothstep(-0.5 * long, 0.4, behind);
      let q = (p - run * frame.eye.w * 0.7) / max(half_ * 0.7, 0.35); let n = vec2f(noise(q + 7.0) - noise(q + vec2f(7.6, 7.0)), noise(q + 7.0) - noise(q + vec2f(7.0, 7.6)));
      out += vec4f(n * 0.45 * road, road, 0.16 * road * smoothstep(0.62, 0.8, noise(q * 1.7 + 3.0)));
    }
  }
  return out;
}
fn shore_there(p: vec2f) -> vec2f {
  if (frame.shore.w < 0.5) { return vec2f(frame.tide.w, 255.0); }
  // (the sampler goes round; the edge does not)
  let half_ = 0.5 / f32(textureDimensions(shore_map).x); let d = textureSampleLevel(shore_map, tiled, clamp((p - frame.shore.xy) * frame.shore.z, vec2f(half_), vec2f(1.0 - half_)), 0.0).rg;
  return vec2f(exp2(d.r * 16.0), d.g * 255.0);
}
/// `own`: how deep it is taken to be, m; which way and how fast it runs, or how far the wind blows over it; and its kind
/// how much higher the water stands there for a boat that went by, how it leans, and how much of it is churned white; `dx`, `dy`: a dot of the picture on it
fn wash_at(p: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  if (sea.wash[0].w < 0.5) { return vec4f(0); }
  let near = (p - sea.wash[0].xy) * sea.wash[0].z; let all = (p - sea.wash[1].xy) * sea.wash[1].z;
  let inner = abs(near - 0.5); let outer = abs(all - 0.5); let one = 1.0 - smoothstep(0.4, 0.48, max(inner.x, inner.y)); let two = 1.0 - smoothstep(0.45, 0.49, max(outer.x, outer.y));
  if (two <= 0.0) { return vec4f(0); }
  // (there are four copies of each, no more)
  let far = two * textureSampleGrad(bands, tiled, all, 5, clamp(dx * sea.wash[1].z, vec2f(-0.03), vec2f(0.03)), clamp(dy * sea.wash[1].z, vec2f(-0.03), vec2f(0.03)));
  if (one <= 0.0) { return far; }
  return mix(far, textureSampleGrad(bands, tiled, near, 4, clamp(dx * sea.wash[0].z, vec2f(-0.03), vec2f(0.03)), clamp(dy * sea.wash[0].z, vec2f(-0.03), vec2f(0.03))), one);
}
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
  let shore = shore_there(p); let g = come_up(shore.x) * smoothstep(0.0, 40.0, shore.y); let wide = max(r * grow, r * 2.0 * PI / f32(ROUND));
  for (var b = 0u; b < 3u; b++) { at.y += g[b] * textureSampleLevel(bands, tiled, into_band(b, p), i32(b), log2(max(wide * length(frame.band[b].xy) * 256.0, 1.0)) + 0.5).x; }
  if (r < 400.0) { at.y += wash_at(p, vec2f(wide, 0), vec2f(0, wide)).x; }
  return V(frame.clip * vec4f(at, 1), at, vec4f(60, shore, LIES), vec2f(0));
}
#else
@vertex fn vertex(@location(0) at: vec3f, @location(1) own: vec4f, @location(2) uv: vec2f) -> V { return V(frame.clip * vec4f(at, 1), at, own, uv); }
#endif

/// how far off what is drawn at a dot is, along the way the camera looks; nothing there is as good as endless
fn stands(uv: vec2f) -> f32 { let d = textureLoad(deep, vec2i(clamp(uv, vec2f(0), vec2f(0.9999)) * frame.size.xy), 0); return select(1e9, 0.2 / d, d > 0.0); }
/// how far the lowest of what the water sees that way stands: along the ray through the picture, in longer and longer steps, until it goes behind something. Less than nothing: it does not
fn meets(at: vec3f, d: vec3f, start: f32) -> f32 {
  let a = frame.clip * vec4f(at, 1); let b = frame.clip * vec4f(d, 0);
  var was = 0.0; var t = 0.6 * start; let steps = i32(sea.how[0].z); let grow = pow(1.32, 24.0 / sea.how[0].z);
  for (var i = 0; i < steps; i++) {
    let q = a + b * t;
    if (q.w < 0.25) { break; }
    let uv = q.xy / q.w * vec2f(0.5, -0.5) + 0.5;
    // (beside the picture it goes on against what stands at its edge: the bank does not end there)
    if (uv.y <= 0.0 || uv.y >= 1.0) { break; }
    if (q.w > stands(uv)) {
      // it went behind something in this step: where?
      var lo = was; var hi = t;
      for (var k = 0; k < 5; k++) { let m = (lo + hi) * 0.5; let e = a + b * m; if (e.w > stands(e.xy / e.w * vec2f(0.5, -0.5) + 0.5)) { hi = m; } else { lo = m; } }
      let e = a + b * hi;
      // (or behind something that stands far in front of the ray, and hides what the water would see)
      if (e.w - stands(e.xy / e.w * vec2f(0.5, -0.5) + 0.5) < 0.5 + 0.1 * (hi + 1.0)) { return hi; }
    }
    was = t; t = t * grow + 0.05;
  }
  return -1.0;
}
/// What the water mirrors. Its waves lean to and fro by `s` more than is seen, and that draws the picture in it out upward and downward: so it is looked at in five places one over the other,
/// all as far off as the lowest thing there. `d`: the way the middle of them goes
fn met(at: vec3f, d: vec3f, start: f32, s: f32) -> vec3f {
  let level = normalize(vec3f(d.x, 0, d.z)); let mid = d.y / max(length(d.xz), 0.05); let wide = 1.5 * s + 0.004;
  let low = max(mid - 1.4 * wide, min(mid, 0.012));
  var there = -1.0; let picture = clamp(sea.how[0].x - 1.0, 0.0, 1.0); let looks = i32(sea.how[0].y);
  if (picture > 0.0) { there = meets(at, normalize(level + vec3f(0, low, 0)), start) * inverseSqrt(1.0 + low * low); }
  var bank = -1.0;
  // (that one may slip through between the trunks of a wood, under its crowns: then they are as far off as whatever was seen to stand that way)
  if (there < 0.0) { bank = far_bank(at, normalize(level + vec3f(0, 0.02, 0))); there = bank; }
  // (each of the five is as blurred as they are far apart, or they would be five pictures)
  let blur = log2(max(0.7 * wide * frame.size.y * 0.5 / length(frame.up.xyz) * 0.14, 1e-3));
  var sum = vec3f(0); var all = 0.0; let kept_ = clamp(sea.how[0].x, 0.0, 1.0);
  for (var k = 0; k < looks; k++) {
    let o = 2.8 * f32(k) / f32(looks - 1) - 1.4; let much = exp(-o * o * 0.9); let up = mid + o * wide;
    // (a wave cannot throw back what comes from under the water: that part of it sees another wave's back)
    let ray = level + vec3f(0, max(up, 0.012), 0);
    var c = vec3f(0); var in_ = 0.0;
    var q = frame.clip * vec4f(at + ray * there, 1);
    // (nothing stands there: then it is the sky, endlessly far off, and the picture has that too)
    if (there >= 3000.0 || (q.w > 0.1 && stands(q.xy / q.w * vec2f(0.5, -0.5) + 0.5) > 1e8)) { q = frame.clip * vec4f(ray, 0); }
    var beside = vec4f(0);
    if (q.w > 0.1) {
      let uv = q.xy / q.w * vec2f(0.5, -0.5) + 0.5;
      let edge = min(min(uv.x, 1.0 - uv.x) * 8.0, min(uv.y * 14.0, (1.0 - uv.y) * 14.0));
      in_ = clamp(edge, 0.0, 1.0) * picture;
      // what lies beside the picture and was never seen is taken to be as its edge is
      if (in_ < 1.0 && uv.y > 0.0 && uv.y < 1.0 && unseen(select(at + ray * there - seen_from.now.xyz, ray, there >= 3000.0))) { beside = vec4f(textureSampleLevel(dim_, held, vec2f(clamp(uv.x, 0.02, 0.98), uv.y), max(blur, 1.0)).rgb, picture * clamp(min(uv.y, 1.0 - uv.y) * 14.0, 0.0, 1.0)); }
      // (the sun itself is counted elsewhere)
      if (in_ > 0.0) { c = textureSampleLevel(dim_, held, uv, max(blur, 0.0)).rgb; if (blur < 0.0) { c = mix(min(textureSampleLevel(under, held, uv, 0.0).rgb, vec3f(4)), c, max(blur + 1.0, 0.0)); } }
    }
    if (in_ < 1.0) {
      // it is not in the picture: then it was in an earlier one, or it is taken for sky
      if (bank < 0.0) { bank = far_bank(at, normalize(level + vec3f(0, 0.02, 0))); }
      let g = textureSampleLevel(around_, tiled, to_round(select(at + ray * bank - seen_from.now.xyz, ray, bank >= 3000.0)), max(log2(0.7 * wide / 0.0082), 0.0)) * kept_;
      c = mix(mix(mirrored(normalize(ray)) * (1.0 - g.a) + g.rgb, beside.rgb, beside.a), c, in_);
    }
    sum += c * much; all += much;
  }
  return sum / all;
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
#if SEA
  // Past the map the ground has a post every so many metres, and the line where it goes under is all teeth: there its photograph says where the land ends (ground.wgsl)
  if (far > 150.0 && textureLoad(under, vec2i(v.clip.xy), 0).a < 0.75) { discard; }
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
  var own = v.own;
#if SEA
  own = vec4f(own.x, max(shore_there(p), vec2f(1)), own.w); current = current_there(p);
#endif
  fine_to = sea.how[0].w; clearer = sea.how[1].x;
  var w = water_surface(p, own, dx, dy, far);
#if SEA
  if (sea.piers.x > 0.5) { let r = round_piers(p, current); let calm = 1.0 - 0.6 * clamp(r.z, 0.0, 1.0); w.lean = w.lean * calm + r.xy * (1.0 - smoothstep(0.1, 0.5, max(length(dx), length(dy)))); w.more = w.more * calm + 0.03 * clamp(r.z, 0.0, 1.0) * smoothstep(0.1, 0.5, max(length(dx), length(dy))); w.foam = max(w.foam, r.w); }
#endif
  let wash = wash_at(p, dx, dy); var froth_ = vec3f(0.62, 0.63, 0.6);
  if (wash.w > 0.002 || any(wash.yz != vec2f(0))) {
    // where a boat has churned it the ripples are gone, and its foam is the more like lace the less there is of it
    let calm = 1.0 - 0.65 * smoothstep(0.02, 0.14, wash.w); let px = max(length(dx), length(dy));
    w.lean = w.lean * calm + wash.yz; w.more *= calm * calm;
    let n = mix(noise(p * 1.6) * 0.45 + noise(p * 4.7 + 7.0) * 0.33 + noise(p * 12.0) * 0.22, 0.5, smoothstep(0.1, 0.8, px));
    // (bubbles as wide as a hand, in threads round holes where the water shows)
    let web = 1.0 - abs(noise(p * 3.3 + 11.0) * 2.0 - 1.0); let fine = 1.0 - abs(noise(p * 9.0 - 5.0) * 2.0 - 1.0); let thread = mix(web * 0.6 + fine * 0.4, 0.62, smoothstep(0.1, 0.6, px));
    let foam = smoothstep(1.0 - wash.w, 1.0 - wash.w + 0.4, n * 0.55 + thread * 0.5 + 0.04) * smoothstep(0.0, 0.12, wash.w) * mix(0.35, 0.92, smoothstep(0.35, 0.8, thread));
    w.foam = max(w.foam, foam); froth_ *= mix(0.7, 1.0, smoothstep(0.3, 0.75, n * 0.5 + thread * 0.5));
  }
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
  var bed = textureSampleLevel(under, held, there, 0.0).rgb;
  // (what lies under a pond is no lawn: silt has settled on it)
  if (v.own.w > 0.5) { bed = mix(bed, dot(bed, vec3f(0.3, 0.55, 0.15)) * vec3f(1.08, 0.98, 0.72), 0.85 * smoothstep(0.0, 0.12, depth)); }
  let body = w.body * day;
  var out = mix(body, bed, lost);
  // the white line where it laps at the bank, coming and going
  let froth = noise(p * 2.7) * 0.6 + noise(p * 7.3 + frame.eye.w * 0.3) * 0.4; let lap = 0.05 + 0.03 * sin(frame.eye.w * 1.3 + noise(p * 0.4) * 9.0);
  let white = max((1.0 - smoothstep(lap * 0.5, lap * 1.6, depth)) * smoothstep(0.004, 0.02, depth) * smoothstep(0.5, 0.75, froth) * 0.5 * smoothstep(150.0, 2500.0, own.y) * (1.0 - smoothstep(60.0, 200.0, far)), w.foam);
  out = mix(out, froth_ * day, white);

  let s = sqrt(w.more * 0.5);
  let faces = normalize(vec3f(-w.lean.x, 1.0, -w.lean.y) + vec3f(turned_to(see, s), 0.0).xzy);
  let c = max(dot(faces, see), 0.02);
  // (a skin of water over the ground is no mirror yet)
  let share = throws_back(max(dot(n, see), 0.02), s) * smoothstep(0.0, 0.025, depth) * (1.0 - white);
  // what comes at the eye from under the surface was not thrown back
  var r = reflect(-see, faces); r.y = max(r.y, 0.004);
  let glare = sea.how[1].y * frame.sun.rgb * sun * glitter(n, see, frame.lamp.xyz, w.more) * sparks(p, leaning_so(n, see, frame.lamp.xyz, w.more), vec2f(min(length(dx), length(dy)), max(length(dx), length(dy))));
  let lamps_ = by_lamps(Surface(vec3f(0), n, clamp(pow(w.more, 0.25), 0.14, 0.6), 0.0, 1.0), vec3f(0), vec3f(0.02), see, max(dot(n, see), 1e-3), v.at);
  out = out * (1.0 - share) + (glare + lamps_) * smoothstep(0.0, 0.03, depth) + share * met(v.at, normalize(r), max(1.0, far * 0.02), s);
  // a stream nobody measured lies on the ground as a ribbon, and thins out at its cut edge; a pond's skirt lies under the bank, and where there is none it ends
  let wander = noise(p * 0.9) * 0.6 + noise(p * 3.1) * 0.4;
  var a = select(1.0 - smoothstep(0.55, 1.0, v.uv.x + 0.25 * (wander - 0.5)), smoothstep(0.02, 0.09, v.own.x - 0.1 * wander), v.own.w < 0.5);
#if SEA
  a = 1.0;
  // (and on to what is only painted: no edge between them)
  let last = smoothstep(0.5, 0.92, far / sea.at.y);
  if (last > 0.0) { out = mix(out, far_water(see, sun), last); }
#endif
  if (a < 0.01) { discard; }
  return vec4f(hazed(out, v.at), a);
}
