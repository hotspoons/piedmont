struct Eye { clip: mat4x4f, at: vec4f, sun: vec4f }
@group(0) @binding(0) var<uniform> eye: Eye;
@group(0) @binding(1) var smooth_: sampler;
@group(1) @binding(0) var photo: texture_2d<f32>;

const HAZE = vec3f(0.55, 0.68, 0.82);
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) tint: vec3f }

@vertex fn ground(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f) -> V { return V(eye.clip * vec4f(p, 1), p, n.xyz, uv, vec3f(1)); }
@vertex fn solid(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) tint: vec4f) -> V { return V(eye.clip * vec4f(p, 1), p, n.xyz, vec2f(0), tint.rgb); }
/// a cube from -1 to 1, by an instance's matrix
@vertex fn block(@builtin(vertex_index) i: u32, @location(0) a: vec4f, @location(1) b: vec4f, @location(2) c: vec4f, @location(3) d: vec4f, @location(4) tint: vec4f) -> V {
  let face = i / 6u;
  let q = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i % 6u];
  let side = select(-1.0, 1.0, face % 2u == 0u);
  var o = vec3f(side, q.x, q.y); var n = vec3f(side, 0, 0);
  if (face / 2u == 1u) { o = vec3f(q.x, side, q.y); n = vec3f(0, side, 0); }
  if (face / 2u == 2u) { o = vec3f(q.x, q.y, side); n = vec3f(0, 0, side); }
  let m = mat4x4f(a, b, c, d);
  let p = (m * vec4f(o, 1)).xyz;
  return V(eye.clip * vec4f(p, 1), p, (m * vec4f(n, 0)).xyz, vec2f(0), tint.rgb);
}
@vertex fn sky(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1));
  return V(vec4f(p, 0, 1), vec3f(0), vec3f(0), p * 0.5 + 0.5, vec3f(1));
}
fn lit(c: vec3f, v: V) -> vec4f {
  let n = normalize(v.n);
  let day = 0.38 + 0.16 * n.y + 0.72 * max(0.0, dot(n, eye.sun.xyz));
  let far = 1.0 - exp(-distance(v.at, eye.at.xyz) / 6000.0);
  return vec4f(mix(c * day, HAZE, far * far), 1);
}
@fragment fn earth(v: V) -> @location(0) vec4f { return lit(textureSample(photo, smooth_, v.uv).rgb, v); }
@fragment fn paint(v: V) -> @location(0) vec4f { return lit(v.tint, v); }
@fragment fn air(v: V) -> @location(0) vec4f { return vec4f(mix(HAZE, vec3f(0.24, 0.42, 0.72), smoothstep(0.45, 1.1, v.uv.y)), 1); }
/// what was drawn, dot for dot
@fragment fn film(@builtin(position) at: vec4f) -> @location(0) vec4f { return vec4f(textureLoad(photo, vec2i(at.xy), 0).rgb, 1); }
/// a rectangle of the picture: left, top, width and height in parts of it, from the top left
@vertex fn rect(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) ink: vec4f) -> Ink {
  let p = at.xy + at.zw * vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u));
  return Ink(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), ink);
}
struct Ink { @builtin(position) clip: vec4f, @location(0) ink: vec4f }
@fragment fn ink(v: Ink) -> @location(0) vec4f { return v.ink; }
