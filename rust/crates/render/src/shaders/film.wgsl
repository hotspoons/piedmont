#include "frame.wgsl"
#include "stops.wgsl"
// Light to picture: visuals/filmcurve.ts. AgX for the shape, contrast and colour over it, and an evening's grade.
@group(1) @binding(0) var source: texture_2d<f32>;
#if TONE
@group(1) @binding(1) var tone: texture_2d<f32>;
@group(1) @binding(2) var spread: texture_2d<f32>;
/// neighbourhoods are brought nearer to one another, and what is in each is left more contrast
fn local(c: vec3f, uv: vec2f) -> vec3f {
  let s = stops(c * frame.film.w);
  let ab = textureSampleLevel(tone, held, uv, 0.0).rg;
  let around = ab.x * s + ab.y;
  return c * exp2(clamp((-2.47 - around) * frame.tone.x + (s - around) * frame.tone.y, -1.5, 1.5));
}
// What is between the dots that were drawn: a cubic through twelve of them, in numbers that end at one, so that a lamp does not
// spill over its neighbours. It never leaves what the four nearest are: that would be a pale line along every dark edge.
fn pressed(at: vec2i) -> vec3f { let c = max(textureLoad(source, clamp(at, vec2i(0), vec2i(frame.size.xy) - 1), 0).rgb, vec3f(0)); return c / (1.0 + max(c.r, max(c.g, c.b)) * frame.film.w); }
fn cubic(f: f32) -> vec4f { return vec4f(((-0.5 * f + 1.0) * f - 0.5) * f, (1.5 * f - 2.5) * f * f + 1.0, ((-1.5 * f + 2.0) * f + 0.5) * f, (0.5 * f - 0.5) * f * f); }
fn between(uv: vec2f) -> vec3f {
  let q = uv * frame.size.xy - 0.5; let i = floor(q); let x = cubic(q.x - i.x); let y = cubic(q.y - i.y);
  var sum = vec4f(0); var low = vec3f(1e9); var high = vec3f(0);
  for (var b = 0; b < 4; b++) { for (var a = 0; a < 4; a++) {
    let inner = vec2<bool>(a == 1 || a == 2, b == 1 || b == 2);
    if (!any(inner)) { continue; }
    let c = pressed(vec2i(i) + vec2i(a, b) - 1);
    sum += vec4f(c, 1) * x[a] * y[b];
    if (all(inner)) { low = min(low, c); high = max(high, c); }
  } }
  let c = clamp(sum.rgb / sum.w, low, high);
  return c / max(1.0 - max(c.r, max(c.g, c.b)) * frame.film.w, 1e-4);
}
#endif
const WIDE = mat3x3f(vec3f(0.6274, 0.0691, 0.0164), vec3f(0.3293, 0.9195, 0.0880), vec3f(0.0433, 0.0113, 0.8956));
const NARROW = mat3x3f(vec3f(1.6605, -0.1246, -0.0182), vec3f(-0.5876, 1.1329, -0.1006), vec3f(-0.0728, -0.0083, 1.1187));
const INSET = mat3x3f(vec3f(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3f(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3f(0.0482516061458583, 0.101439036467562, 0.811302368396859));
const OUTSET = mat3x3f(vec3f(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3f(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3f(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
fn curve(light: vec3f) -> vec3f {
  var c = INSET * (WIDE * (light * frame.film.rgb * frame.film.w));
  let x = clamp((log2(max(c, vec3f(1e-10))) + 12.47393) / 16.500003, vec3f(0), vec3f(1));
  let x2 = x * x;
  let x4 = x2 * x2;
  c = max(15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232, vec3f(0));
  // contrast about middle grey: down by a power, up along a shoulder that ends at white
  let above = max(c - 0.46, vec3f(0)) / 0.54;
  let lift = 1.45 * frame.grade.y;
  c = pow(min(c, vec3f(0.46)) / 0.46, vec3f(frame.grade.y)) * 0.46 + 0.54 * above * lift / (1.0 + (lift - 1.0) * above);
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  // a clear sky is given more colour than straw, which has plenty
  let blue = smoothstep(0.0, 0.12, c.b - max(c.r, c.g));
  let rich = smoothstep(0.1, 0.35, max(c.r, c.g) - c.b);
  c = l + (mix(frame.grade.z, 1.0 + 0.4 * (frame.grade.z - 1.0), rich) + frame.grade.w * blue) * (c - l);
  let split = c * mix(vec3f(0.93, 0.995, 1.09), vec3f(1.045, 1.0, 0.93), smoothstep(0.2, 0.62, l));
  c = mix(c, max(0.42 + (split - 0.42) * 1.1, split * 0.8), frame.grade.x);
  return clamp(NARROW * pow(max(OUTSET * c, vec3f(0)), vec3f(2.2)), vec3f(0), vec3f(1));
}
fn written(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
fn read(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
@fragment fn fragment(@builtin(position) dot_: vec4f) -> @location(0) vec4f {
  let p = dot_.xy - frame.pane.xy;
#if TONE
  var c: vec3f;
  if (all(frame.size.zw == frame.pane.zw)) { c = textureLoad(source, vec2i(p), 0).rgb; } else { c = between(p * frame.pane.zw); }
  // (it is spread over a few sizes, and all of them together are to be 0.12 of it)
  c += 0.12 * textureSampleLevel(spread, held, p * frame.pane.zw, 0.0).rgb;
  c = local(c, p * frame.pane.zw);
#else
  let c = textureLoad(source, vec2i(p), 0).rgb;
#endif
  // a soft sky is wider than the 256 steps of a screen: a step's worth of noise hides them
  let grain = fract(52.9829189 * fract(vec2f(dot(p, vec2f(0.06711056, 0.00583715)), dot(p.yx + 47.0, vec2f(0.06711056, 0.00583715)))));
  return vec4f(read(max(written(curve(c)) + (grain.x + grain.y - 1.0) / 255.0, vec3f(0))), 1);
}
