#include "frame.wgsl"
#include "clouds.wgsl"
// How much sun comes through to the ground: x that, y how high (km) what stops it stands. The map lies on the ground
// round the eye, fine near it and coarse away, so one small square reaches the horizon (visuals/clouds.ts, SHADE).
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
  wind = told.shade_at.zw;
  let e = p.xy / SHADE_PX * 2.0 - 1.0;
  let outward = min(length(e), 0.985);
  let at = told.shade_at.xy + normalize(e + 1e-6) * SHADE_HALF * outward / (1.0 - outward);
  let l = vec3f(told.lamp.x, max(told.lamp.y, LOW_SUN), told.lamp.z);
  var lo = 1e9; var hi = -1e9;
  if (told.heap.z > 0.0) { lo = told.heap.x; hi = told.heap.y; }
  if (told.sheet.z > 0.0) { lo = min(lo, told.sheet.x); hi = max(hi, told.sheet.y); }
  var tau = 0.0; var high = 0.0; var dy = (hi - lo) / 12.0;
  let ground = select(told.heap.x, lo, hi > lo);
  // no edge is finer than a dot can carry: thin at its rim, as cloud is, and not cut out with scissors
  blunt = clamp(SHADE_HALF * 5.0 / SHADE_PX / ((1.0 - outward) * (1.0 - outward)), 110.0, 500.0);
  if (told.mid.z > 0.0) {
    let s = mid_deck(at + l.xz / l.y * told.mid.x) * told.mid.w * (told.mid.y - told.mid.x);
    tau += s; high += s * told.mid.x;
  }
  if (hi > lo) { for (var i = 0; i < 12; i++) {
    let y = lo + (f32(i) + 0.5) * dy;
    let q = vec3f(at.x + l.x / l.y * y, y, at.y + l.z / l.y * y);
    let b = body(q);
    if (b.x + b.y <= 0.0) { continue; }
    let s = density(q, b, 0) * dy / l.y;
    tau += s; high += s * y;
  } }
  // the storms, over what they add above the low cloud
  if (told.storm_at.w > 0.5) {
    let foot = max(hi, told.storm.x);
    dy = (told.storm.y - foot) / 8.0;
    for (var i = 0; i < 8; i++) {
      let y = foot + (f32(i) + 0.5) * dy;
      let q = vec3f(at.x + l.x / l.y * y, y, at.y + l.z / l.y * y);
      let b = body(q);
      if (b.x + b.w <= 0.0) { continue; }
      let s = density(q, b, 0) * dy / l.y;
      tau += s; high += s * y;
    }
  }
  // what cloud scatters it throws mostly onward: the light under a thin one is still the sun's
  return vec4f(exp(-0.6 * tau), select(ground, high / tau, tau > 1e-3) * 0.001, 0, 1);
}
