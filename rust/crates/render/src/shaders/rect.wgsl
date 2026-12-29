// a rectangle of the picture: left, top, width and height in parts of it, from the top left; and a letter's on the sheet, in dots
@group(1) @binding(0) var letters: texture_2d<f32>;
struct V { @builtin(position) clip: vec4f, @location(0) ink: vec4f, @location(1) uv: vec2f, @location(2) @interpolate(flat) plain: u32 }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) ink: vec4f, @location(2) uv: vec4f) -> V {
  let corner = vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u));
  let p = at.xy + at.zw * corner;
  return V(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), ink, uv.xy + uv.zw * corner, select(0u, 1u, uv.z == 0));
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // (a letter is drawn dot for dot, so nothing is between two of them)
  let cover = textureLoad(letters, vec2i(v.uv), 0).r;
  return vec4f(v.ink.rgb, v.ink.a * select(cover, 1.0, v.plain == 1u));
}
