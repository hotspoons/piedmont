#include "frame.wgsl"
@group(0) @binding(11) var cloud_picture: texture_2d<f32>;
// The night's sky behind the clouds, as light that is added to it (visuals/stars.ts, visuals/milkyway.ts). Each star of the
// catalogue is a square of a few dots; BAND is the Milky Way over the whole picture. Both turn as the earth does.
struct Space {
  /// from where a star stands among the others to where it stands over this place: east, up, south.
  /// w: the faintest that is seen, how bright they burn, how bright the Milky Way is
  east: vec4f, up: vec4f, south: vec4f,
  /// how far the horizon has sunk, how much air is over the eye, how large a star is, in half dots, and what a grey sky leaves
  more: vec4f,
}
@group(1) @binding(0) var<uniform> space: Space;
/// what comes through the clouds there; from high up the night shows by day and no cloud is over it
fn through(at: vec2f) -> f32 { return 1.0 - textureSampleLevel(cloud_picture, held, at * frame.size.zw, 0.0).a * (1.0 - frame.tone.w); }
fn dark() -> f32 { return max(1.0 - frame.sun_dir.w, frame.tone.w); }

#if BAND
@group(1) @binding(1) var plate: texture_2d<f32>;
@group(1) @binding(2) var plate_hue: texture_2d<f32>;
struct V { @builtin(position) clip: vec4f, @location(0) d: vec3f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> V {
  let p = cover(i);
  return V(p, frame.ahead.xyz + p.x * frame.right.xyz + p.y * frame.up.xyz);
}
/// (it is kept as the root of its light, so that its dark parts have steps enough)
fn plate_at(uv: vec2f) -> f32 { let v = textureSampleLevel(plate, repeated, uv, 0.0).r; return select(pow((v + 0.055) / 1.055, 2.4), v / 12.92, v < 0.04045); }
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let d = normalize(v.d);
  let rim = smoothstep(-0.02, 0.07, d.y + space.more.x);
  if (rim <= 0.0) { return vec4f(0); }
  // back among the stars: x to where the sun stands in spring, z to the pole
  let s = space.east.xyz * d.x + space.up.xyz * d.y + space.south.xyz * d.z;
  let uv = vec2f(fract(atan2(s.y, s.x) / (2.0 * PI) + 0.5), clamp(0.5 - asin(clamp(s.z, -1.0, 1.0)) / PI, 0.0005, 0.9995));
  let l = plate_at(uv);
  let key = smoothstep(0.003, 0.02, l);
  if (key <= 0.0) { return vec4f(0); }
  // its middle tones a little deeper, and its dust with an edge
  let deep = pow(l, 1.0 / 0.9);
  let dot_ = 1.0 / vec2f(textureDimensions(plate)); let x = vec2f(dot_.x, 0); let y = vec2f(0, dot_.y);
  let round = (plate_at(uv + x) + plate_at(uv - x) + plate_at(uv + y) + plate_at(uv - y)) * 0.25;
  let sharp = max(deep + (deep - round) * 1.2, 0.0);
  let hue = textureSampleLevel(plate_hue, repeated, uv, 0.0).rgb * 2.0;
  let low = mix(0.3, 1.0, smoothstep(-0.01, 0.35, d.y));
  return vec4f(hue * sharp * key * low * rim * space.south.w * dark() * through(v.clip.xy), 0);
}
#else
struct V { @builtin(position) clip: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) core: vec3f, @location(2) @interpolate(flat) halo: vec3f }
/// `star`: where it stands among the others, and its magnitude; `own`: its colour, and a number of its own
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) star: vec4f, @location(1) own: vec4f) -> V {
  let q = vec2f(f32((i & 1u) ^ ((i / 3u) & 1u)), f32(((i + 1u) / 3u) & 1u)) * 2.0 - 1.0;
  let d = vec3f(dot(space.east.xyz, star.xyz), dot(space.up.xyz, star.xyz), dot(space.south.xyz, star.xyz));
  let high = d.y + space.more.x; let air = space.more.y;
  // five magnitudes are a hundred times the light, and the faintest that is seen is nothing
  let bright = clamp(pow(10.0, -0.4 * (star.w - 1.0)) - pow(10.0, -0.4 * (space.east.w - 1.0)), 0.0, 6.0);
  // Each twinkles in its own time, the more the lower it stands; low down the air takes most of it. None stands before the moon.
  let restless = mix(1.0, 0.45, smoothstep(0.35, 0.02, high)) * air;
  let twinkle = 1.0 - restless * 0.3 * (0.5 + 0.5 * sin(frame.eye.w * (1.2 + 2.2 * own.w) + own.w * 31.4));
  let left = twinkle * mix(1.0 - 0.65 * air, 1.0, smoothstep(-0.01, 0.35, high)) * smoothstep(-0.015, 0.06, high) * dark() * (1.0 - smoothstep(0.9995, 0.9997, dot(d, frame.moon.xyz)));
  var out: V;
  // (one that is not to be seen is no square at all)
  if (left * bright <= 0.0) { out.clip = vec4f(0, 0, 2, 1); return out; }
  // as far off as can be, and so many dots wide
  let p = frame.clip * vec4f(d, 0);
  let wide = select(3.0, 9.0, bright > 0.7);
  out.clip = vec4f(p.xy + q * wide * space.more.z * frame.size.zw * p.w, 0, p.w);
  out.q = q * wide;
  // (0.39: the same light as a star of the web game sends, there a needle that is bright or not by where in a dot it falls)
  out.core = own.rgb * left * bright * space.up.w * 0.39;
  out.halo = own.rgb * left * max(bright - 0.7, 0.0) * 0.03 * space.more.w;
  return out;
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // A point, and round a bright one a faint shine; no ball. It is as wide as the dots need it to be, so that it burns
  // alike wherever among them it stands, and does not flicker when the view turns
  let r = dot(v.q, v.q);
  let c = (v.core * max(exp(-0.5 * r) - 0.011, 0.0) + v.halo * max(exp(-0.06 * r) - 0.008, 0.0)) * through(v.clip.xy);
  // (more than 1 in the fourth says that it is a star, to what mirrors the picture)
  return vec4f(c, min(20.0 * max(c.r, max(c.g, c.b)), 1.0));
}
#endif
