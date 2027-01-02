#include "dome.wgsl"
@group(0) @binding(11) var cloud_picture: texture_2d<f32>;
// The sky behind everything (visuals/sky.ts): the computed air by day; by night a dark dome with the moon. The stars are
// added to it (stars.wgsl).
struct V { @builtin(position) clip: vec4f, @location(0) d: vec3f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> V {
  let p = cover(i);
  return V(p, frame.ahead.xyz + p.x * frame.right.xyz + p.y * frame.up.xyz);
}

@fragment fn fragment(v: V) -> @location(0) vec4f {
  let d = normalize(v.d);
  let day = frame.sun_dir.w;
  // from high enough the night shows by day (`tone.w`), and less of the air is left (`tone.z`)
  let night = max(1.0 - day, frame.tone.w);
  var c = dome(d);
  if (night > 0.0) {
    let m = frame.moon.xyz;
    let near = dot(d, m);
    let across = dot(normalize(d - m * near), normalize(cross(m, vec3f(0, 1, 0)) + 1e-4));
    let shown = smoothstep(-1.0, 1.0, (across + (frame.moon.w * 2.0 - 1.0) * 1.6) * 1.2);
    let air = select(1.0, frame.tone.z, frame.tone.z > 0.0);
    c += vec3f(0.95, 0.96, 0.9) * (smoothstep(0.99955, 0.99975, near) * 2.2 * mix(0.05, 1.0, shown) + pow(max(near, 0.0), 200.0) * 0.25 * air) * night * step(-0.1, m.y);
  }
  // the disc itself, until it is under
  let toward = dot(d, frame.sun_dir.xyz);
  c += frame.disc.rgb * smoothstep(0.99986, 0.99993, toward) * step(-0.02, frame.sun_dir.y) * 24.0;
  // the clouds in front of all that: light already dimmed by their own cover (trace.wgsl)
  let cloud = textureSampleLevel(cloud_picture, held, v.clip.xy * frame.size.zw, 0.0);
  return vec4f(c * (1.0 - cloud.a) + cloud.rgb, 1);
}
