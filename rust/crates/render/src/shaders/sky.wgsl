#include "frame.wgsl"
// The sky behind everything (visuals/sky.ts): the computed air by day; by night a dark dome with the moon and stars.
struct V { @builtin(position) clip: vec4f, @location(0) d: vec3f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> V {
  let p = cover(i);
  return V(p, frame.ahead.xyz + p.x * frame.right.xyz + p.y * frame.up.xyz);
}

fn table(d: vec3f) -> vec3f {
  let round = acos(clamp(dot(normalize(d.xz + vec2f(1e-6, 0)), normalize(frame.sun_dir.xz + vec2f(1e-6, 0))), -1.0, 1.0));
  let uv = vec2f(round / PI, sqrt(clamp(asin(clamp(d.y, -1.0, 1.0)) / (0.5 * PI), 0.0, 1.0)));
  return textureSampleLevel(sky_table, held, (uv * vec2f(47, 31) + 0.5) / vec2f(48, 32), 0.0).rgb;
}
fn hash(p: vec3f) -> f32 { let q = fract(p * 0.3183099 + vec3f(0.71, 0.113, 0.419)) * 17.0; return fract(q.x * q.y * q.z * (q.x + q.y + q.z)); }
/// points on a grid round the eye, three sizes of it; a stand-in for the real ones, which are a list
fn stars(d: vec3f) -> vec3f {
  var sum = vec3f(0);
  for (var k = 0; k < 3; k++) {
    let q = d * (130.0 + f32(k) * 85.0);
    let cell = floor(q);
    let h = hash(cell);
    if (h < 0.98) { continue; }
    let to = distance(q, cell + 0.5 + 0.7 * (vec3f(hash(cell + 1.7), hash(cell + 3.3), hash(cell + 5.9)) - 0.5));
    let core = pow(1.0 - smoothstep(0.0, 0.19, to), 2.0) + pow(1.0 - smoothstep(0.0, 0.45, to), 6.0) * 0.28;
    let twinkle = 0.72 + 0.28 * sin(frame.eye.w * (1.3 + 2.0 * h) + h * 31.4);
    sum += mix(vec3f(1, 0.92, 0.82), vec3f(0.78, 0.86, 1), hash(cell + 11.0)) * core * twinkle * smoothstep(-0.02, 0.3, d.y) * (0.35 + 0.65 * pow(h, 6.0)) * (1.0 - f32(k) * 0.22);
  }
  return sum;
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let d = normalize(v.d);
  let day = frame.sun_dir.w;
  let night = 1.0 - day;
  var c = table(d) * day;
  if (night > 0.0) {
    c += mix(frame.horizon.rgb, frame.zenith.rgb, pow(clamp(d.y, 0.0, 1.0), 0.45)) * night;
    c += stars(d) * night;
    let m = frame.moon.xyz;
    let near = dot(d, m);
    let across = dot(normalize(d - m * near), normalize(cross(m, vec3f(0, 1, 0)) + 1e-4));
    let shown = smoothstep(-1.0, 1.0, (across + (frame.moon.w * 2.0 - 1.0) * 1.6) * 1.2);
    c += vec3f(0.95, 0.96, 0.9) * (smoothstep(0.99955, 0.99975, near) * 2.2 * mix(0.05, 1.0, shown) + pow(max(near, 0.0), 200.0) * 0.25) * night * step(-0.1, m.y);
  }
  // the disc itself, until it is under
  let toward = dot(d, frame.sun_dir.xyz);
  c += frame.disc.rgb * smoothstep(0.99986, 0.99993, toward) * step(-0.02, frame.sun_dir.y) * 24.0;
  return vec4f(c, 1);
}
