#include "frame.wgsl"
// The waves on open water, as the engine lists them (engine/src/waves.rs): what floats rides on the same. Four bands of
// lengths, 9 waves in each of the first three and 36 ripples in the last; swell.wgsl draws each band's square once a
// picture, and all else reads that. Whoever cannot read it (the ray tracer) adds them up here.
const RIPPLES = 27u;
/// into the square of band `b`, in parts of its side
fn into_band(b: u32, p: vec2f) -> vec2f { let t = frame.band[b].xy; return vec2f(t.x * p.x + t.y * p.y, t.x * p.y - t.y * p.x); }
/// a slope there as it is on the map
fn out_of_band(b: u32, s: vec2f) -> vec2f { let t = normalize(frame.band[b].xy); return vec2f(t.x * s.x - t.y * s.y, t.y * s.x + t.x * s.y); }
/// how much of each band there is where the wind has blown over `fetch` m of water
fn come_up(fetch: f32) -> vec4f {
  let k = frame.breeze.w * pow(max(fetch, 1.0), -1.3333);
  return exp(-k * vec4f(frame.band[0].z, frame.band[1].z, frame.band[2].z, frame.band[3].z));
}
/// Band `b` at a place in its square, seen `wide` parts of its side at a time: how high, how it leans, and how much more
/// it leans to and fro in what is too small to be seen, squared.
fn band_at(b: u32, uv: vec2f, wide: f32) -> vec4f {
  let side = 1.0 / length(frame.band[b].xy);
  var sum = vec4f(0);
  let first = b * 9u; let end = select(first + 9u, 63u, b == 3u);
  for (var i = first; i < end; i++) {
    let r = frame.row[i]; let k = 2.0 * PI * r.xy;
    let a = dot(k, uv) + r.w;
    let steep = r.z * k / side; let q = length(k) * wide; let left = exp(-0.12 * q * q);
    sum += vec4f(left * r.z * cos(a), -left * steep * sin(a), 0.5 * dot(steep, steep) * (1.0 - left * left));
  }
  return sum;
}
