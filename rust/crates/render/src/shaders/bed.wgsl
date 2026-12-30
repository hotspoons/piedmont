#include "stuff.wgsl"
// What the ground is in and beside a stream (visuals/streambedlook.ts): mud, sand, gravel, or broken rock. Painted, not
// photographed: from the air it is all water and treetops.
/// stones of one size: 0 in the crack, that stone's number, and how far up its back a place is
fn bed_stones(p: vec2f) -> vec3f {
  let i = floor(p); let f = p - i; var a = 9.0; var b = 9.0; var id = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec2f(f32(x), f32(y)); let o = hash2(i + g); let d = length(g + 0.03 + 0.94 * o - f);
    if (d < a) { b = a; a = d; id = o.x; } else if (d < b) { b = d; }
  } }
  return vec3f(smoothstep(0.02, 0.3, b - a), id, 1.0 - 0.75 * a * a);
}
/// `px`: metres to a dot; `much`: how much of the ground is the stream's own; `row`: of `frame.beds`, 0 mud, 1 sand, 2 gravel and 3 rock of the ground that most of the map has, and four more for each other sort
fn stream_bed(at: vec3f, n: vec3f, px: f32, much: f32, row: f32) -> vec3f {
  let r = min(u32(row + 0.5), 31u); let kind = r % 4u;
  let dark = frame.beds[r * 3u]; let light = frame.beds[r * 3u + 1u]; let stain = frame.beds[r * 3u + 2u];
  // a steep face is looked at from the side: its stones lie along it
  let p = select(vec2f(at.x + at.z, at.y * 1.6), at.xz, n.y > 0.6);
  let coarse = noise(at.xz * 0.37 + 11.0); let fine = noise(p * 9.0);
  let near = 1.0 - smoothstep(0.015, 0.07, px);
  var c = mix(dark.rgb, light.rgb, select(coarse * 0.7 + 0.3 * fine, coarse * 0.6 + 0.4 * fine, kind == 1u));
  if (kind > 1u) {
    let g = (r - kind + 2u) * 3u;
    // cobbles of a hand and of a head, gone to their mean where they are smaller than a dot
    let w = p + 0.05 * vec2f(noise(p * 7.0), noise(p * 7.0 + 31.0));
    let s = bed_stones(w * 13.0); let t = bed_stones(w * 5.0 + 3.7);
    let big = step(0.62, t.y) * step(0.42, coarse);
    let stone = mix(frame.beds[g].rgb, frame.beds[g + 1u].rgb, mix(0.45, 0.25 + 0.5 * mix(s.y, fract(t.y * 7.3), big), near));
    let gravel = stone * mix(0.72, mix(0.35 + 0.65 * s.x * s.z, (0.3 + 0.7 * t.x) * t.z, big), near);
    c = gravel;
    if (kind > 2u) {
      // slabs: big, grey, cracked, with moss where it is flat; their joints wander, and most are filled
      let q = p + 0.9 * vec2f(noise(p * 0.8 + 5.0), noise(p * 0.8 + 23.0)) + 0.16 * vec2f(noise(p * 4.0), noise(p * 4.0 + 9.0));
      let r = bed_stones(vec2f(q.x * 0.42 + q.y * 0.16, q.y * 1.25 - q.x * 0.2));
      let joint = (1.0 - r.x) * smoothstep(0.35, 0.65, noise(p * 0.6 + 70.0));
      var rock = mix(dark.rgb, light.rgb, 0.35 * r.y + 0.35 * coarse + 0.3 * fine) * (1.0 - 0.45 * joint);
      rock = mix(rock, vec3f(0.06, 0.085, 0.03), 0.55 * smoothstep(0.55, 0.8, coarse) * smoothstep(0.7, 0.95, n.y));
      c = mix(rock, gravel, smoothstep(0.35, 0.6, noise(at.xz * 0.9 + 40.0)) * 0.7);
    }
  }
  // The bank that has dried has another colour in patches of some metres, in one stretch of 5 to 20 m more and in the next less; there, and where it is wet, it is grayer.
  let wet = smoothstep(0.55, 1.0, much); let reach = smoothstep(0.36, 0.64, noise(at.xz * 0.065 + 19.0) * 0.6 + noise(at.xz * 0.17 + 83.0) * 0.4);
  let patch_ = smoothstep(0.42, 0.68, noise(at.xz * 0.55 + 53.0) * 0.7 + noise(at.xz * 2.3 + 29.0) * 0.3);
  c = mix(c, stain.rgb * (0.7 + 0.6 * fine), min(stain.a * mix(0.25, 1.4, reach) * mix(0.45, 1.0, patch_) * (1.0 - 0.9 * smoothstep(0.7, 1.0, much)), 1.0));
  c = mix(c, dot(c, vec3f(0.3, 0.55, 0.15)) * vec3f(1.13, 1.0, 0.83), dark.a * max(smoothstep(0.75, 1.0, much), 0.6 * (1.0 - reach)));
  // sand and clods, as fine as a dot lets one see
  if (light.a > 0.0 && kind < 2u) {
    let q = vec2f(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y); let sharp = 1.0 - smoothstep(0.004, 0.02, px);
    c *= 1.0 + light.a * (near * 1.1 * (noise(p * 4.1 + 3.0) * 0.45 + noise(q * 11.0) * 0.55 - 0.5) + sharp * (0.8 * (noise(p * 37.0 + 5.0) * noise(q * 61.0) - 0.25) - 0.5 * smoothstep(0.7, 0.85, noise(q * 23.0 + 9.0))));
  }
  // wet to a little over the water
  return c * mix(1.0, 0.55, wet);
}
