#include "wave.wgsl"
#include "stuff.wgsl"
// What water is, for whoever draws it: how its surface leans, how much it leans in what is too small to be seen, what
// colour it is in the deep, and how fast light dies in it. Nothing here knows how it is drawn.
/// `kind` of a corner of water (view/src/water.rs): it runs, it lies there, it falls; and the sea, which has no corners
const RUNS = 0.0; const LIES = 1.0; const FALLS = 2.0;
struct Water { /// how it leans, east and south
  lean: vec2f, /// how much more it does unseen, squared, along both
  more: f32, /// what comes back of white light out of deep water
  body: vec3f, /// how much light is lost, a metre
  dim: vec3f, /// how much of it is white
  foam: f32 }

/// The water's own colour and how clear it is. These are the rivers of a coast with clay in its fields: brown and green, and seen
/// into for an arm's length. A brook is clearer and takes its colour from its bed; the wider the water, the more has sunk in it.
fn water_body(kind: f32, fetch: f32) -> array<vec3f, 2> {
  if (kind < 0.5) { return array(vec3f(0.024, 0.024, 0.014), vec3f(1.0, 0.95, 1.7)); }
  let wide = smoothstep(4.0, 7.0, log(max(fetch, 1.0))); let open = smoothstep(7.8, 9.8, log(max(fetch, 1.0)));
  return array(mix(mix(vec3f(0.019, 0.026, 0.012), vec3f(0.034, 0.037, 0.021), wide), vec3f(0.019, 0.031, 0.027), open), mix(mix(vec3f(1.9, 1.6, 2.8), vec3f(2.4, 2.0, 3.4), wide), vec3f(1.1, 0.8, 1.2), open));
}
/// The breath of the wind over the water: it comes in gusts, long ones along its way, and each roughens the surface where it is.
fn gusts(p: vec2f) -> f32 {
  let w = frame.breeze; let q = p - w.xy * frame.eye.w * w.z * 0.6; let a = vec2f(dot(q, w.xy), dot(q, vec2f(-w.y, w.x)));
  return mix(0.6, 1.35, smoothstep(0.25, 0.75, noise(a / vec2f(210, 90)) * 0.6 + noise(a / vec2f(47, 19)) * 0.4));
}
/// Rings of drops: how the surface leans in them. Each square of a third of a metre has a drop now and then.
fn rain_rings(p: vec2f, hard: f32) -> vec2f {
  var lean = vec2f(0);
  for (var k = 0; k < 3; k++) {
    let q = p * 4.3 + f32(k) * vec2f(0.5, 0.37); let i = floor(q); let seed = hash(i + f32(k) * 17.0);
    let beat = frame.eye.w * 1.1 + seed; let age = fract(beat); let n = floor(beat);
    let o = hash2(i + n * 7.13 + f32(k) * 31.0);
    if (o.x * 0.7 + 0.3 * o.y > hard) { continue; }
    let d = q - i - 0.3 - 0.4 * o; let r = length(d); let front = (r - age * 0.42) * 26.0;
    lean += d / max(r, 0.02) * sin(front * 2.2) * exp(-front * front * 0.35) * (1.0 - age) * (1.0 - smoothstep(0.24, 0.3, r)) * 0.5;
  }
  return lean;
}
/// The mean of what a surface throws back that leans to and fro by `s`, seen at a slant with the cosine `c` (after Bruneton, Neyret and Holzschuch, 2010)
fn throws_back(c: f32, s: f32) -> f32 { return 0.02 + 0.98 * pow(1.0 - c, 5.0 * exp(-2.69 * s)) / (1.0 + 22.7 * pow(s, 1.5)); }
/// How the part of a rough surface leans that is seen at a slant: the backs of the waves are hidden, so more than nothing toward the eye. `see`: the way to the eye
fn turned_to(see: vec3f, s: f32) -> vec2f { let t = length(see.xz) / max(see.y, 0.01); return see.xz / max(length(see.xz), 1e-4) * (s * s * t / (1.0 + 1.2 * s * t)); }
/// How bright the sun or the moon glitters in waves that lean by `more`, squared: the share of them that throw it to the eye (Cox and Munk). `n`: how the surface leans as far as it is seen
fn glitter(n: vec3f, see: vec3f, sun: vec3f, more: f32) -> f32 {
  let h = normalize(see + sun); if (h.y <= 0.0 || sun.y <= 0.0) { return 0.0; }
  let lean = -h.xz / h.y + n.xz / n.y;
  let share = exp(-dot(lean, lean) / more) / (PI * more);
  let f = 0.02 + 0.98 * pow(1.0 - max(dot(see, h), 0.0), 5.0);
  // (waves stand in each other's way)
  return PI * f * share / (4.0 * h.y * h.y * h.y * h.y * max(see.y, 0.0) + 0.35 * sqrt(more) + 0.01);
}
/// `water.surface`: how it is at a place. `band_there`, how one band leans, is the caller's own: water.wgsl reads it, the ray tracer adds it up. `dx`, `dy`: a dot of the picture on it; `far`: of the eye
fn water_surface(p: vec2f, own: vec4f, dx: vec2f, dy: vec2f, far: f32) -> Water {
  let runs = own.w < 0.5; let fetch = select(own.y, 1.0, runs);
  let g = come_up(fetch) * vec4f(1, 1, 1, gusts(p)); let b = water_body(own.w, fetch);
  var sum = vec3f(0);
  if (runs) {
    // It is carried along, faster than any wave of its size runs: two looks that each go with it for a while and then begin anew, one while the other is at its best
    let fast = length(own.yz); let calm = clamp(fast * 0.9, 0.12, 1.3);
    for (var k = 0; k < 2; k++) {
      let age = fract(frame.eye.w / 3.0 + f32(k) * 0.5);
      let q = p - own.yz * (age - 0.5) * 3.0 + f32(k) * 4.3;
      // (drawn out along the stream)
      let w = own.yz / max(fast, 1e-3); let long = q - w * dot(q, w) * 0.45;
      sum += band_there(3u, long, dx, dy, calm) * (1.0 - abs(age * 2.0 - 1.0));
    }
  } else {
    for (var i = 0u; i < 4u; i++) { sum += band_there(i, p, dx, dy, g[i]); }
    // close by there are finer ones still, down to a finger's width: the ripples once more, five times as small
    if (far < 40.0) { let t = mat2x2f(3.1, 3.9, -3.9, 3.1); let v = band_there(3u, t * p, t * dx, t * dy, 0.75 * g.w * (1.0 - smoothstep(15.0, 40.0, far))); sum += vec3f(v.xy * t / 4.98, v.z); }
  }
  let rain = frame.tide.y;
  if (rain > 0.0) { let seen = 1.0 - smoothstep(5.0, 16.0, far); if (seen > 0.0) { sum += vec3f(rain_rings(p, rain) * seen, 0.0); } sum.z += 0.012 * rain * (1.0 - seen); }
  // the finest of all, which no eye tells apart: Cox and Munk's count of the glitter
  let fine = select(0.0008 + 0.0008 * frame.breeze.z * g.w * smoothstep(0.0, 60.0, fetch), 0.0008, runs);
  return Water(sum.xy, sum.z + fine, b[0] * (1.0 + 0.35 * rain), b[1] * (1.0 + 0.5 * rain), 0.0);
}
