#include "frame.wgsl"
// The air between: what is far fades into the sky behind it and not into one colour (visuals/aerialfog.ts).
@group(0) @binding(11) var cloud_picture: texture_2d<f32>;
@group(0) @binding(12) var cloud_far: texture_2d<f32>;
/// Cloud between an eye that is up among them and the ground. The picture of the clouds never asked what is solid: how much
/// of it is nearer than this place comes out of how far off it starts and where it stands (visuals/clouds.ts, VEIL).
fn veiled(c: vec3f, at: vec3f, far: f32) -> vec3f {
  let q = frame.clip * vec4f(at, 1);
  let uv = q.xy / q.w * vec2f(0.5, -0.5) + 0.5;
  let cloud = textureSampleLevel(cloud_picture, held, uv, 0.0);
  if (cloud.a < 1e-3) { return c; }
  // (a ray that met no cloud wrote no distance: only those that met some count)
  let most = vec2i(textureDimensions(cloud_far)); let p = uv * vec2f(most) - 0.5; let corner = vec2i(floor(p)); let f = fract(p);
  var met = vec3f(0);
  for (var j = 0; j < 2; j++) { for (var i = 0; i < 2; i++) {
    let d = textureLoad(cloud_far, clamp(corner + vec2i(i, j), vec2i(0), most - 1), 0).rg;
    if (d.x > 0.0) { met += vec3f(d, 1) * (select(f.x, 1.0 - f.x, i == 0) * select(f.y, 1.0 - f.y, j == 0) + 1e-3); }
  } }
  let stands = select(vec2f(1500, 300), met.xy / max(met.z, 1e-6) * 1000.0, met.z > 0.0);
  let part = 1.0 - exp(-max(far - stands.y, 0.0) / max(stands.x - stands.y, 5.0));
  return c * (1.0 - cloud.a * part) + cloud.rgb * part;
}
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
  let seen = mix(sky, c, through) + frame.glow.rgb * near * (0.5 + 0.5 * through);
  if (frame.cloud_sun.z > 0.5) { return veiled(seen, at, far); }
  return seen;
}
