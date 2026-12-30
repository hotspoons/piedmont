// a rectangle of the picture: left, top, width and height in parts of it, from the top left; and a letter's on the sheet, in dots.
// One without a letter has its own size there, and its shape: how round its corners are, how wide a line along its edge is (0: all of
// it is filled), how soft its edge is, all in dots, and how much less of its colour there is at its right than at its left
@group(1) @binding(0) var letters: texture_2d<f32>;
struct V { @builtin(position) clip: vec4f, @location(0) ink: vec4f, @location(1) uv: vec2f, @location(2) @interpolate(flat) plain: u32, @location(3) @interpolate(flat) size: vec2f, @location(4) @interpolate(flat) shape: vec4f }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) ink: vec4f, @location(2) uv: vec4f, @location(3) shape: vec4f) -> V {
  let corner = vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u));
  let p = at.xy + at.zw * corner;
  let plain = uv.z == 0;
  return V(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), ink, select(uv.xy + uv.zw * corner, uv.xy * corner, plain), select(0u, 1u, plain), uv.xy, shape);
}
// How much of a dot is covered, as an eye takes it: light is added here, and on a page numbers are, which is what letters are cut for.
// Without this pale letters on a dark ground are too fat, and dark ones on a pale ground too thin.
fn seen(cover: f32, ink: vec3f) -> f32 {
  let pale = sqrt(saturate(dot(ink, vec3f(0.2126, 0.7152, 0.0722))));
  return mix(1 - pow(1 - cover, 1.45), pow(cover, 1.45), pale);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // (a letter is drawn dot for dot, so nothing is between two of them)
  if (v.plain == 0u) { return vec4f(v.ink.rgb, v.ink.a * seen(textureLoad(letters, vec2i(v.uv), 0).r, v.ink.rgb)); }
  // how far outside of its edge, dots
  let q = abs(v.uv - v.size / 2) - v.size / 2 + v.shape.x;
  let far = length(max(q, vec2f(0))) + min(max(q.x, q.y), 0) - v.shape.x;
  var cover = select(saturate(0.5 - far), 1 - smoothstep(-v.shape.z, 0, far), v.shape.z > 0);
  if (v.shape.y > 0) { cover *= saturate(0.5 + far + v.shape.y); }
  // (a hard edge only: a soft one is a shadow, and is as it was asked for)
  if (v.shape.z == 0) { cover = seen(cover, v.ink.rgb); }
  return vec4f(v.ink.rgb, v.ink.a * cover * (1 - v.shape.w * v.uv.x / max(v.size.x, 1)));
}
