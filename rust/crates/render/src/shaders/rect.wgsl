// a rectangle of the picture: left, top, width and height in parts of it, from the top left; and a letter's on the sheet, in dots.
// One without a letter has its own size there, and its shape: how round its corners are, how wide a line along its edge is (0: all of
// it is filled), how soft its edge is, all in dots, and how much less of its colour there is at its right than at its left.
// Where the letter's width is less than nothing it is a sign: -1 an arrow that lies in space, turned (0 straight on, more to the right) and tilted by the
// first two of its shape, -2 a dart that points the way the first says, -3 a ring that is filled from its top to the right as far as
// the first says, 0 to 1, with a line as wide as the second, dots.
// `more`: how far it leans, dots; 0, -1: an ellipse, 1: the picture of a vehicle; nothing; how much less there is at its foot (under
// nothing: at its top). `src`: what of that picture; and of a letter how many times as large as on its sheet it is drawn (0: dot for dot)
@group(1) @binding(0) var letters: texture_2d<f32>;
@group(1) @binding(1) var portrait: texture_2d<f32>;
@group(1) @binding(2) var held: sampler;
struct V { @builtin(position) clip: vec4f, @location(0) ink: vec4f, @location(1) uv: vec2f, @location(2) @interpolate(flat) plain: u32, @location(3) @interpolate(flat) size: vec2f, @location(4) @interpolate(flat) shape: vec4f, @location(5) @interpolate(flat) more: vec4f, @location(6) @interpolate(flat) src: vec4f }
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) ink: vec4f, @location(2) uv: vec4f, @location(3) shape: vec4f, @location(4) more: vec4f, @location(5) src: vec4f) -> V {
  let corner = vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u));
  let plain = uv.z == 0;
  var p = at.xy + at.zw * corner;
  if (plain && more.x != 0) { p.x += more.x * (0.5 - corner.y) * at.z / uv.x; }
  return V(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), ink, select(uv.xy + uv.zw * corner, uv.xy * corner, plain || uv.z < 0), select(0u, 1u + u32(max(-round(uv.z), 0.0)), plain || uv.z < 0), uv.xy, shape, more, src);
}
/// how far outside of a dart that points up one is, about; it reaches from -1 to 1
fn dart(p0: vec2f) -> f32 { let p = vec2f(abs(p0.x), p0.y); return max(dot(p - vec2f(0, 0.95), vec2f(0.923, 0.385)), dot(p - vec2f(0, -0.38), vec2f(-0.44, -0.898))); }
/// the same with a thickness, lying flat: -z is ahead
fn solid(q: vec3f) -> f32 { let d = vec2f(dart(vec2f(q.x, -q.z)), abs(q.y) - 0.13); return length(max(d, vec2f(0))) + min(max(d.x, d.y), 0) - 0.06; }
fn turned(q: vec3f, turn: f32, tilt: f32) -> vec3f {
  let c = cos(turn); let s = sin(turn); let r = vec3f(q.x * c + q.z * s, q.y, q.z * c - q.x * s);
  let e = cos(tilt); let f = sin(tilt); return vec3f(r.x, r.y * e + r.z * f, r.z * e - r.y * f);
}
fn arrow(v: V) -> vec4f {
  let dots = min(v.size.x, v.size.y) / 2.5; let p = (v.uv - v.size / 2) / dots * vec2f(1, -1);
  // seen from behind and over it
  let ahead = normalize(vec3f(0, -0.62, -0.78)); let up = normalize(vec3f(0, 0.78, -0.62));
  let start = vec3f(p.x, 0, 0) + up * p.y - ahead * 3.0;
  var t = 1.4; var least = 9.0; var d = 9.0;
  for (var i = 0; i < 40; i++) { d = solid(turned(start + ahead * t, v.shape.x, v.shape.y)); least = min(least, d); if (d < 0.002 || t > 5.0) { break; } t += d * 0.85; }
  // (a dark edge round it, so that it is seen on snow as well)
  let edge = saturate(1.0 - (least - 0.05) / 0.06) * 0.7;
  if (d > 0.02) { return vec4f(0.01, 0.012, 0.016, v.ink.a * edge); }
  let h = start + ahead * t; let e = vec2f(0.004, 0); let a = v.shape.x; let b = v.shape.y;
  let n = normalize(vec3f(solid(turned(h + e.xyy, a, b)) - solid(turned(h - e.xyy, a, b)), solid(turned(h + e.yxy, a, b)) - solid(turned(h - e.yxy, a, b)), solid(turned(h + e.yyx, a, b)) - solid(turned(h - e.yyx, a, b))));
  let light = 0.2 + 0.85 * saturate(dot(n, normalize(vec3f(-0.4, 0.85, 0.3)))) + 0.35 * pow(1.0 - saturate(-dot(n, ahead)), 3.0);
  return vec4f(v.ink.rgb * light, v.ink.a);
}
fn ring(v: V) -> vec4f {
  let wide = v.shape.y; let p = v.uv - v.size / 2; let r = min(v.size.x, v.size.y) / 2 - wide;
  let off = abs(length(p) - r); let part = saturate(v.shape.x);
  // the filled part has round ends; past them it is as far off as the nearer end
  let turn = fract(atan2(p.x, -p.y) / 6.2831853 + 1.0); let to = part * 6.2831853;
  let ends = min(length(p - vec2f(0, -r)), length(p - r * vec2f(sin(to), -cos(to))));
  let own = select(0.0, saturate(0.5 - (select(ends, off, turn <= part) - wide / 2)), part > 0.0);
  // a darker track under it, a little wider, so that it is seen before anything
  let under = saturate(0.5 - (off - wide * 0.85)) * 0.55;
  let a = own + under * (1 - own);
  return vec4f(mix(vec3f(0.01, 0.012, 0.016), v.ink.rgb, own / max(a, 1e-4)), v.ink.a * a);
}
fn shown(v: V) -> vec4f {
  if (v.plain == 2u) { return arrow(v); }
  if (v.plain == 4u) { return ring(v); }
  let c = cos(v.shape.x); let s = sin(v.shape.x); let reach = min(v.size.x, v.size.y) / 2; let p = (v.uv - v.size / 2) / reach * vec2f(1, -1) * 1.2;
  let d = dart(vec2f(p.x * c - p.y * s, p.x * s + p.y * c)) * reach / 1.2; let rim = max(reach * 0.09, 1.5);
  let own = saturate(0.5 - d); let whole = saturate(0.5 - (d - rim));
  return vec4f(mix(vec3f(0.01, 0.012, 0.016), v.ink.rgb, own), v.ink.a * whole * mix(0.7, 1.0, own));
}
// How much of a dot is covered, as an eye takes it: light is added here, and on a page numbers are, which is what letters are cut for.
// Without this pale letters on a dark ground are too fat, and dark ones on a pale ground too thin.
fn seen(cover: f32, ink: vec3f) -> f32 {
  let pale = sqrt(saturate(dot(ink, vec3f(0.2126, 0.7152, 0.0722))));
  return mix(1 - pow(1 - cover, 1.45), pow(cover, 1.45), pale);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // (a letter is drawn dot for dot, so nothing is between two of them)
  if (v.plain > 1u) { return shown(v); }
  if (v.plain == 0u && v.src.x > 0) {
    let s = textureSampleLevel(letters, held, v.uv / vec2f(textureDimensions(letters)), 0.0).r;
    return vec4f(v.ink.rgb, v.ink.a * seen(saturate((s - 0.5) * max(v.src.x, 1.0) + 0.5), v.ink.rgb));
  }
  if (v.plain == 0u) { return vec4f(v.ink.rgb, v.ink.a * seen(textureLoad(letters, vec2i(v.uv), 0).r, v.ink.rgb)); }
  // how far outside of its edge, dots
  let q = abs(v.uv - v.size / 2) - v.size / 2 + v.shape.x;
  var far = length(max(q, vec2f(0))) + min(max(q.x, q.y), 0) - v.shape.x;
  if (v.more.y < 0) { let e = (v.uv - v.size / 2) / (v.size / 2); let l = length(e); far = (l - 1) * l / max(length(e / (v.size / 2)), 1e-6); }
  if (v.more.x != 0) { far /= sqrt(1 + v.more.x * v.more.x / (v.size.y * v.size.y)); }
  var cover = select(saturate(0.5 - far), 1 - smoothstep(-v.shape.z, 0, far), v.shape.z > 0);
  if (v.shape.y > 0) { cover *= saturate(0.5 + far + v.shape.y); }
  // (a hard edge only: a soft one is a shadow, and is as it was asked for)
  if (v.shape.z == 0) { cover = seen(cover, v.ink.rgb); }
  let down = v.uv.y / max(v.size.y, 1);
  cover *= (1 - v.shape.w * v.uv.x / max(v.size.x, 1)) * (1 - select(-v.more.w * (1 - down), v.more.w * down, v.more.w > 0));
  if (v.more.y < 0.5) { return vec4f(v.ink.rgb, v.ink.a * cover); }
  // (its colour is as much as it covers)
  let c = textureSampleLevel(portrait, held, v.src.xy + v.src.zw * v.uv / v.size, 0.0);
  return vec4f(c.rgb / max(c.a, 1e-3) * v.ink.rgb, c.a * v.ink.a * cover);
}
