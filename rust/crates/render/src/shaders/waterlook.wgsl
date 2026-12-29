#include "wave.wgsl"
#include "stuff.wgsl"
#include "deep.wgsl"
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
