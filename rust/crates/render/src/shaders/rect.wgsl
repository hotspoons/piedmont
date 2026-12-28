// a rectangle of the picture: left, top, width and height in parts of it, from the top left
struct V { @builtin(position) clip: vec4f, @location(0) ink: vec4f }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) ink: vec4f) -> V {
  let p = at.xy + at.zw * vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u));
  return V(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), ink);
}
@fragment fn fragment(v: V) -> @location(0) vec4f { return v.ink; }
