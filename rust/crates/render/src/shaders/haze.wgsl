#include "frame.wgsl"
// The air between: what is far fades into the sky behind it and not into one colour (visuals/aerialfog.ts).
fn hazed(c: vec3f, at: vec3f) -> vec3f {
  let to = at - frame.eye.xyz;
  let far = length(to);
  let d = to / max(far, 0.001);
  let side = pow(clamp(dot(normalize(d.xz + vec2f(1e-6, 0)), normalize(frame.sun_dir.xz + vec2f(1e-6, 0))) * 0.5 + 0.5, 0.0, 1.0), 2.5);
  var sky = mix(mix(frame.horizon.rgb, frame.toward.rgb, side), frame.zenith.rgb, sqrt(max(d.y, 0.0)));
  let toward = dot(d, frame.sun_dir.xyz);
  sky += frame.glow.rgb * pow(max(toward, 0.0), 24.0) * frame.zenith.w;
  // the haze lies on the ground and thins upward: its mean along the way
  let high = frame.haze.y;
  let a = max(at.y - frame.haze.z, 0.0);
  let b = max(frame.eye.y - frame.haze.z, 0.0);
  let ea = exp(-a / high);
  let mean = select(ea, (ea - exp(-b / high)) * high / (b - a), abs(b - a) > 1.0);
  let thick = frame.haze.x * far * mean;
  let through = exp(-thick);
  // dust hangs low and throws the sun forward: toward a low one the end of the street swims in light
  let near = frame.horizon.w * pow(0.09 / (1.49 - 1.4 * toward), 1.5) * (1.0 - exp(-14.0 * thick)) * through * through;
  return mix(sky, c, through) + frame.glow.rgb * near * (0.5 + 0.5 * through);
}
