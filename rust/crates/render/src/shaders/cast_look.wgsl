#include "stuff.wgsl"
#include "light.wgsl"
// Concrete that stands, and walls of blocks: parapets, piers, barriers, what holds a bank up. `cast_look` is the shader place
// `cast.look` of docs/dev/makers.md, as `road_look` is that of streets: from what is known of a dot to a surface, without weather,
// lamps and shadow, and the ray tracer calls the same.
/// A dot of it. `along`: metres along it; `below`: under its upper edge, where rain runs down from; `over`: above what it stands on;
/// `each`: metres from one joint to the next, 0 none; `what`: 0 poured, 1 poured and beside a lane, 2 laid of blocks; `px`: metres to a dot along it and up it; `on`: metres east and south, for what lies flat
struct Cast { along: f32, below: f32, over: f32, each: f32, what: u32, px: vec2f, on: vec2f }

/// The marks of things that are cast (`mark` of dirt.wgsl): 3 poured, 4 laid of blocks, 5 poured and beside a lane
fn is_cast(mark: u32) -> bool { return mark > 2u && mark < 6u; }
/// one that stands somewhere, of a shape a metre high that is drawn out: `p`: metres along it and up it, and how high it is; `first`: a number of its own
fn cast_of(mark: u32, p: vec3f, first: vec2f, px: vec2f, on: vec2f) -> Cast {
  let each = array(6.1, 0.0, 3.05)[mark - 3u];
  return Cast(p.x + floor(hash(first) * 64.0) * max(each, 1.2), max(p.z - p.y, 0.0), p.y, each, array(0u, 2u, 1u)[mark - 3u], px, on);
}
fn cast_look(base: vec3f, n0: vec3f, k: Cast) -> Surface {
  let up = smoothstep(0.55, 0.9, n0.y); let side = 1.0 - up; let px = max(k.px.x, k.px.y); let near = 1.0 - smoothstep(0.012, 0.05, px);
  let flat_ = up > 0.5;
  let uv = select(vec2f(k.along, k.over), k.on, flat_); let gx = vec2f(select(k.px.x, px, flat_), 0); let gy = vec2f(0, select(k.px.y, px, flat_));
  let wide = textureSampleGrad(wear_map, repeated, uv * 0.21, gx * 0.21, gy * 0.21); let fine = textureSampleGrad(wear_map, repeated, uv.yx * 0.77 + 0.31, gx.yx * 0.77, gy.yx * 0.77);
  // Rain takes the soot of the upper edge down with it, where the edge is low and there is most of it: some metres have none. (Noise and no picture, which would come again every metre along a wall.)
  let run = noise(vec2f(k.along * 0.8, 5.0)) * 0.55 + mix(0.5, noise(vec2f(k.along * 3.3, 9.0 + k.below * 0.5)), 1.0 - smoothstep(0.08, 0.3, k.px.x)) * 0.45;
  let thin = mix(0.5, noise(vec2f(k.along * 11.0, 2.0 + k.below * 0.8)), 1.0 - smoothstep(0.03, 0.09, k.px.x)) * 0.6 + mix(0.5, noise(vec2f(k.along * 29.0, k.below * 1.4)), 1.0 - smoothstep(0.01, 0.035, k.px.x)) * 0.4;
  let old = amount(STAINS); var n = n0; var rough = 0.92; var c = base * vec3f(0.74, 0.735, 0.72);
  // every pour, and every piece that came on a lorry, has a grey of its own
  let pour = select(0.0, floor(k.along / max(k.each, 0.1)), k.each > 0.0);
  c *= (0.9 + 0.2 * hash(vec2f(pour, 3.7))) * (0.84 + 0.32 * wide.r) * mix(1.0, 0.88 + 0.24 * fine.a, near);
  if (k.what == 2u) {
    // blocks of 40 by 20 cm, or stones as large: one paler than the next, and the mortar set back
    let row = floor(k.over / 0.2); let q = vec2f(k.along + 0.2 * (row - 2.0 * floor(row * 0.5)), k.over); let b = floor(q / vec2f(0.4, 0.2)); let e = (0.5 - abs(fract(q / vec2f(0.4, 0.2)) - 0.5)) * vec2f(0.4, 0.2);
    let gap = max(line(e.x, 0.005, k.px.x), line(e.y, 0.005, k.px.y)) * side;
    c *= mix(1.0, 0.78 + 0.44 * hash(b), side * (1.0 - smoothstep(0.08, 0.3, px))); c = mix(c, vec3f(0.21, 0.2, 0.18) * (0.7 + 0.5 * fine.r), gap * 0.75);
    n.y += side * near * 0.22 * (within(abs(fract(q.y / 0.2) - 0.03) * 0.2 - 0.006, k.px.y) - within(abs(fract(q.y / 0.2) - 0.97) * 0.2 - 0.006, k.px.y));
  } else {
    // where the boards of its form met, fresh concrete ran out between them; and the holes of the ties, some of which weep rust
    let boards = side * smoothstep(1.15, 1.4, k.below + k.over);
    let seam = max(line(abs(fract(k.over / 1.2 + 0.5) - 0.5) * 1.2, 0.004, k.px.y), line(abs(fract(k.along / 2.4 + 0.5) - 0.5) * 2.4, 0.004, k.px.x)) * boards;
    c *= 1.0 - 0.22 * seam;
    let cell = vec2f(floor(k.along / 1.2), floor(k.over / 0.6)); let h = uv - (cell + 0.5) * vec2f(1.2, 0.6); let hole = within(length(h) - 0.013, px) * boards * (1.0 - smoothstep(0.02, 0.06, px));
    c = mix(c, vec3f(0.05, 0.045, 0.04), hole);
    // air that stayed against the form
    let pq = uv / 0.034; let pi_ = floor(pq); let ph = hash2(pi_ + 7.0);
    let pits = step(hash(pi_), 0.12 + 0.2 * wide.g) * within(length(fract(pq) - 0.5 - (ph - 0.5) * 0.5) - 0.04 - 0.16 * ph.x * ph.y, px / 0.034) * (1.0 - smoothstep(0.004, 0.012, px)) * side;
    c *= 1.0 - 0.4 * pits;
  }
  // a joint: a dark gap, wet and black beside it for a while after every rain
  if (k.each > 0.0) {
    let j = (0.5 - abs(fract(k.along / k.each) - 0.5)) * k.each; let far_ = smoothstep(0.0, 0.5, k.below);
    c *= 1.0 - 0.75 * line(j, 0.007, k.px.x); n = normalize(n);
    c *= 1.0 - 0.45 * old * (1.0 - smoothstep(0.02, 0.10 + 0.22 * thin, j)) * side * (0.4 + 0.6 * far_);
  }
  // black below the edge, thinner further down; what lies flat is grey with it all over, and green where it stays damp
  let reach = 0.10 + 1.3 * smoothstep(0.48, 0.85, run);
  let streak = (1.0 - smoothstep(0.05 * reach, reach, k.below)) * (0.3 + 0.9 * smoothstep(0.3, 0.75, thin)) * smoothstep(0.42, 0.78, run);
  c = mix(c, vec3f(0.066, 0.063, 0.055), clamp(old * streak * side, 0.0, 0.6));
  c = mix(c, vec3f(0.075, 0.074, 0.06), clamp(old * up * (0.35 + 0.8 * smoothstep(0.35, 0.7, wide.g + 0.3 * (fine.g - 0.5))), 0.0, 0.75));
  // lime that came out through a crack and dried white
  let lime = smoothstep(0.88, 0.97, noise(vec2f(k.along * 0.9, 31.0)) + 0.12 * thin) * smoothstep(0.15, 0.5, k.below) * side;
  c = mix(c, vec3f(0.42, 0.41, 0.38), 0.45 * lime * old);
  // steel that lies too near the surface: a brown spot and what ran down from it
  let r = floor(k.along / 2.7); let at = vec2f((r + 0.15 + 0.7 * hash(vec2f(r, 5.1))) * 2.7, 0.12 + 0.5 * hash(vec2f(r, 8.3)));
  if (hash(vec2f(r, 1.9)) < 0.35 * amount(RUST) + 0.05) {
    let q = vec2f(k.along - at.x, k.below - at.y); let w = 0.018 + 0.05 * fine.r;
    let spot = within(length(q * vec2f(1.0, 0.7)) - w * 0.8, max(px, 0.02)); let tail = step(0.0, q.y) * (1.0 - smoothstep(0.3 * w, w, abs(q.x + 0.015 * (thin - 0.5)))) * (1.0 - smoothstep(0.1, 0.75, q.y));
    c = mix(c, vec3f(0.17, 0.082, 0.036) * (0.7 + 0.6 * fine.g), clamp(0.75 * spot + 0.5 * tail, 0.0, 0.8) * side);
  }
  // what the road throws at its foot, and earth that dried there
  let foot = 1.0 - smoothstep(0.05, 0.22 + 0.45 * wide.g + select(0.0, 0.2, k.what == 1u), k.over);
  c = mix(c, vec3f(0.092, 0.082, 0.066) * (0.75 + 0.5 * fine.r), clamp(foot * (0.35 + 0.75 * amount(GRIT)) * side, 0.0, 0.82));
  if (k.what == 1u) {
    // Wheels went up it and wings along it: rubber in long flat arcs, and lines scraped pale, more in some places than in others
    let often = smoothstep(0.45, 0.75, textureSampleGrad(wear_map, repeated, vec2f(k.along * 0.035, 0.3), gx * 0.035, vec2f(0)).r);
    for (var i = 0; i < 3; i++) {
      let long = 5.0 + 4.0 * f32(i); let g = floor(k.along / long + 0.37 * f32(i)); let u = fract(k.along / long + 0.37 * f32(i)); let own = hash2(vec2f(g, 11.0 + f32(i)));
      let high = 0.16 + 0.34 * own.x + 0.16 * (own.y - 0.5) * (u - 0.5) * 4.0 - 0.22 * (u - 0.5) * (u - 0.5); let ends = smoothstep(0.02, 0.25, u) * (1.0 - smoothstep(0.55, 0.95, u)) * step(own.y, 0.35 + 0.55 * often);
      let tyre = within(abs(k.over - high) - 0.035 - 0.03 * own.x, max(0.02, k.px.y)) * (0.25 + 0.75 * smoothstep(0.3, 0.65, noise(vec2f(k.along * 1.7, 3.0 + f32(i))) * 0.7 + 0.3 * thin));
      c = mix(c, vec3f(0.028, 0.027, 0.027), 0.55 * tyre * ends * side);
      let scrape = line(k.over - high - 0.12 - 0.1 * own.y + 0.02 * u, 0.006, k.px.y) * step(0.4, fine.r) * smoothstep(0.3, 0.4, u) * (1.0 - smoothstep(0.6, 0.8, u)) * step(own.x, 0.5);
      c = mix(c, vec3f(0.44, 0.43, 0.4), 0.7 * scrape * side);
    }
  }
  // the edge itself is knocked round, and catches the light there
  let edge = (1.0 - smoothstep(0.006, 0.02 + 0.03 * smoothstep(0.6, 0.8, fine.g), k.below)) * side * near;
  n = normalize(n + vec3f(0, 0.9, 0) * edge + vec3f(fine.g - 0.5, 0.0, fine.r - 0.5) * 0.10 * near);
  c = mix(c, base * 0.85, 0.35 * edge);
  return Surface(c, n, rough, 0.0, mix(0.55, 1.0, smoothstep(0.0, 0.28, k.over + 0.3 * up)));
}
