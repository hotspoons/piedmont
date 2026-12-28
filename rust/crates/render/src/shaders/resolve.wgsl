#include "frame.wgsl"
#include "cloudset.wgsl"
// The clouds' picture, half as large as the frame and built up over four of them: each brings a quarter of the dots, the
// rest come from the last picture, moved to where the cloud has gone since (visuals/clouds.ts, RESOLVE).
@group(1) @binding(1) var now_: texture_2d<f32>;
@group(1) @binding(2) var far_: texture_2d<f32>;
@group(1) @binding(3) var old_: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let here = vec2i(p.xy); let cell = here / 2;
  let most = vec2i(textureDimensions(now_)) - 1;
  let fresh = all(here - cell * 2 == vec2i(told.offset.xy));
  let uv = p.xy / told.offset.zw;
  // where this dot lies among the trace's, which are off by the offset
  let among = (p.xy - told.offset.xy - 0.5) * 0.5 + 0.5;
  let px = 1.0 / vec2f(most + 1);
  let mid = among * px;
  var now = textureSampleLevel(now_, held, mid, 0.0);
  if (fresh) { now = textureLoad(now_, min(cell, most), 0); }
  // What is about, to hold the last picture to: its mean and how far it strays, the near ones counting most. Looked up
  // round this very point, or four dots would share it and show as a square
  var mean = vec4f(0); var square = vec4f(0);
  var far = 0.0; var much = 0.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let c = mid + vec2f(f32(i), f32(j)) * px;
    let v = textureSampleLevel(now_, held, c, 0.0);
    let w = select(0.25, 0.5, i == 0) * select(0.25, 0.5, j == 0);
    mean += v * w; square += v * v * w;
    far += textureSampleLevel(far_, held, c, 0.0).r * v.a; much += v.a;
  } }
  // nothing to build on, at a cut or where the frame's edge has just uncovered sky: soft before speckled
  if (told.count.w < 0.5) { return mean; }
  let d = normalize(frame.ahead.xyz + (uv.x * 2.0 - 1.0) * frame.right.xyz + (1.0 - uv.y * 2.0) * frame.up.xyz);
  var at = frame.eye.xyz + d * select(20000.0, far / max(much, 1e-3) * 1000.0, much > 1e-3);
  at -= vec3f(told.moved.x, 0, told.moved.y);
  let clip = told.before * vec4f(at, 1);
  let was = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
  if (clip.w <= 0.0 || any(was < vec2f(0)) || any(was > vec2f(1))) { return mean; }
  let room = sqrt(max(square - mean * mean, vec4f(0))) * 1.6 + 0.004;
  return mix(clamp(textureSampleLevel(old_, held, was, 0.0), mean - room, mean + room), now, select(0.02, 0.12, fresh));
}
