struct Eye { clip: mat4x4f, at: vec4f, sun: vec4f }
@group(0) @binding(0) var<uniform> eye: Eye;
@group(0) @binding(1) var smooth_: sampler;
@group(1) @binding(0) var photo: texture_2d<f32>;

const HAZE = vec3f(0.60, 0.72, 0.86);
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) tint: vec3f }

@vertex fn ground(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f) -> V {
  return V(eye.clip * vec4f(p, 1), p, n, uv, vec3f(1));
}
/// a box a car, from the matrix the browser's InstancedMesh gets
@vertex fn car(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32, @location(0) a: vec4f, @location(1) b: vec4f, @location(2) c: vec4f, @location(3) d: vec4f) -> V {
  let face = i / 6u;
  let q = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i % 6u];
  let side = select(-1.0, 1.0, face % 2u == 0u);
  var o = vec3f(side, q.x, q.y); var n = vec3f(side, 0, 0);
  if (face / 2u == 1u) { o = vec3f(q.x, side, q.y); n = vec3f(0, side, 0); }
  if (face / 2u == 2u) { o = vec3f(q.x, q.y, side); n = vec3f(0, 0, side); }
  let m = mat4x4f(a, b, c, d);
  let p = (m * vec4f(o * vec3f(2.3, 0.75, 0.95) + vec3f(0, 0.95, 0), 1)).xyz;
  let t = fract(f32(k) * vec3f(0.618, 0.382, 0.236));
  return V(eye.clip * vec4f(p, 1), p, (m * vec4f(n, 0)).xyz, vec2f(0), mix(vec3f(0.85), t, 0.7));
}
fn lit(c: vec3f, v: V) -> vec4f {
  let day = 0.45 + 0.75 * max(0.0, dot(normalize(v.n), eye.sun.xyz));
  let far = 1.0 - exp(-distance(v.at, eye.at.xyz) / 9000.0);
  return vec4f(mix(c * day, HAZE, far * far), 1);
}
@fragment fn earth(v: V) -> @location(0) vec4f { return lit(textureSample(photo, smooth_, v.uv).rgb, v); }
@fragment fn paint(v: V) -> @location(0) vec4f { return lit(v.tint, v); }
