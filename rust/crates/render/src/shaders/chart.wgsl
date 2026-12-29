// The map: a flat drawing under a tilted camera (chart.rs). Its colours are the screen's own numbers and are laid over
// each other as a page does it, on a picture of its own; `lay` puts that on the screen.
struct View {
  clip: mat4x4f,
  // the picture's width and height, the lens in dots, and how many dots one point of the interface has
  size: vec4f,
  // how far off the drawing sinks into its ground, from where to where: for all of it, and for the way
  haze: vec4f,
  // colour and how much of it is there; the least width in points
  line: array<vec4f, 10>, least: array<vec4f, 10>, fill: array<vec4f, 5>,
  roof: vec4f, casing: vec4f,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var shapes: texture_2d<f32>;
@group(0) @binding(2) var held: sampler;

struct V { @builtin(position) clip: vec4f, @location(0) ink: vec4f, @location(1) far: f32, @location(2) @interpolate(flat) haze: vec2f }

// `at`: metres from what the camera looks at to what the square is told from; `how`: points wider, flat on the ground, how much of it, is it the way
@vertex fn line(@location(0) p: vec2f, @location(1) out: vec2i, @location(2) more: vec2i, @location(3) kind: vec4u, @location(4) at: vec2f, @location(5) how: vec4f) -> V {
  let k = min(kind.x, 9u);
  var q = vec4f(p + at, f32(more.x) * 0.01 * (1 - how.y), 1);
  let dot = max(1e-6, (view.clip * q).w) / view.size.z * view.size.w;
  let grow = max(how.x, f32(kind.y) * 1.1);
  let half = max(f32(more.y) * 0.01, view.least[k].x * 0.5 * dot) + grow * dot;
  q = vec4f(q.xy + vec2f(out) / 8192 * half, q.zw);
  let clip = view.clip * q;
  let c = view.line[k];
  return V(clip, vec4f(select(c.rgb, view.casing.rgb, grow > 0), c.a * how.z), clip.w, select(view.haze.xy, view.haze.zw, how.w > 0));
}
@vertex fn fill(@location(0) p: vec2f, @location(1) kind: u32, @location(4) at: vec2f, @location(5) how: vec4f) -> V {
  let clip = view.clip * vec4f(p + at, 0, 1);
  return V(clip, view.fill[min(kind, 4u)], clip.w, view.haze.xy);
}
// tenths of a metre, and thousandths of its light
@vertex fn block(@location(0) p: vec4i, @location(4) at: vec2f, @location(5) how: vec4f) -> V {
  let clip = view.clip * vec4f(vec2f(p.xy) * 0.1 + at, f32(p.z) * 0.1, 1);
  return V(clip, vec4f(view.roof.rgb * f32(p.w) * 0.001, view.roof.a), clip.w, view.haze.xy);
}
@fragment fn drawn(v: V) -> @location(0) vec4f {
  let a = v.ink.a * (1 - smoothstep(v.haze.x, v.haze.y, v.far));
  return vec4f(v.ink.rgb * a, a);
}

// what is written and marked: in dots of the picture. `uv` under nothing is a plain corner; else it is a shape, told by how far each place is from its edge
struct W { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) ink: vec4f, @location(2) @interpolate(flat) grow: f32 }
@vertex fn ink(@location(0) at: vec2f, @location(1) uv: vec2f, @location(2) c: vec4f, @location(3) grow: f32) -> W { return W(vec4f(at.x / view.size.x * 2 - 1, 1 - at.y / view.size.y * 2, 0, 1), uv, c, grow); }
@fragment fn written(w: W) -> @location(0) vec4f {
  let d = textureSample(shapes, held, w.uv).r - 0.5 + w.grow;
  let soft = max(fwidth(d) * 0.7, 1e-4);
  // (at the edge of a shape in the first column it is a hair under nothing too; a plain corner has -1)
  let a = w.ink.a * select(smoothstep(-soft, soft, d), 1.0, w.uv.x < -0.5);
  return vec4f(w.ink.rgb * a, a);
}
