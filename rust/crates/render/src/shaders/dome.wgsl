#include "frame.wgsl"
// The computed sky, by day, out of its small table (visuals/sky.ts).
fn table(d: vec3f) -> vec3f {
  let round = acos(clamp(dot(normalize(d.xz + vec2f(1e-6, 0)), normalize(frame.sun_dir.xz + vec2f(1e-6, 0))), -1.0, 1.0));
  // from high up the horizon has sunk, and row 0 of the table is that horizon (`haze.w`)
  let el = max(asin(clamp(d.y, -1.0, 1.0)) + frame.haze.w, 0.0);
  let uv = vec2f(round / PI, sqrt(clamp(el / (0.5 * PI + frame.haze.w), 0.0, 1.0)));
  return textureSampleLevel(sky_table, held, (uv * vec2f(47, 31) + 0.5) / vec2f(48, 32), 0.0).rgb;
}
@group(0) @binding(13) var cloud_around: texture_2d<f32>;
/// what a smooth thing sees that way: the sky and the clouds in it, and under the horizon the ground
fn mirrored(d: vec3f) -> vec3f {
  let up = vec3f(d.x, max(d.y, 0.0), d.z);
  let c = textureSampleLevel(cloud_around, repeated, vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, sqrt(asin(min(up.y, 1.0)) / (0.5 * PI)) * 0.98 + 0.01), 0.0);
  return mix(dome(normalize(up)) * (1.0 - c.a) + c.rgb, frame.ground.rgb, smoothstep(0.0, 0.1, -d.y));
}
/// the sky without the sun, the moon and the stars
fn dome(d: vec3f) -> vec3f {
  let day = frame.sun_dir.w;
  var c = table(d) * day + mix(frame.horizon.rgb, frame.zenith.rgb, pow(clamp(d.y, 0.0, 1.0), 0.45)) * (1.0 - day);
  // from high up less air is left overhead (`tone.z`); 0 means the light was not told, and the ground's sky stands
  let air = select(1.0, frame.tone.z, frame.tone.z > 0.0);
  return c * mix(1.0, air, smoothstep(-frame.haze.w, 0.35, d.y));
}
