#include "stuff.wgsl"
#include "room.wgsl"
// What walls are laid in, by the metre, and what weather has done to them (visuals/facadeproc.ts).
/// what a wall turns into: its colour, the way it faces, and what of it is glass or metal or gives light
struct Face { colour: vec3f, n: vec3f, rough: f32, glass: f32, metal: f32, glow: vec3f }
fn share(x: f32, h: f32, w: f32) -> f32 { return clamp((h - abs(x)) / w + 0.5, 0.0, 1.0); }
/// a joint `j` wide every `p` metres, which fades to its share when it is too thin to see
fn joint(x: f32, p: f32, j: f32, w: f32) -> f32 { return mix(clamp((j * 0.5 - abs(fract(x / p + 0.5) - 0.5) * p) / w + 0.5, 0.0, 1.0), j / p, smoothstep(0.2, 0.6, w / p)); }
/// odd rows of anything laid in bond
fn odd(row: f32) -> f32 { return row - 2.0 * floor(row * 0.5); }
fn brick(c: vec3f, m: vec2f, w: vec2f) -> vec3f {
  let row = floor(m.y / 0.075); let u = m.x + odd(row) * 0.1075;
  let j = max(joint(m.y, 0.075, 0.011, w.y), joint(u, 0.215, 0.011, w.x));
  let own = c * (1.0 + (pick2(vec2f(floor(u / 0.215), row)) - 0.5) * 0.5 * (1.0 - smoothstep(0.02, 0.09, max(w.x, w.y))));
  return mix(own, vec3f(0.27, 0.25, 0.21), j * 0.75);
}
fn ashlar(c: vec3f, m: vec2f, w: vec2f, size: vec2f, gap: f32) -> vec3f {
  let row = floor(m.y / size.y); let u = m.x + odd(row) * size.x * 0.5;
  let j = max(joint(m.y, size.y, gap, w.y), joint(u, size.x, gap, w.x));
  return c * (1.0 + (pick2(vec2f(floor(u / size.x), row) + 7.0) - 0.5) * 0.13 * (1.0 - smoothstep(0.1, 0.5, max(w.x, w.y)))) * (1.0 - 0.45 * j);
}
/// `m`: metres along it and up from its foot; `top`: how high it goes, 0 where nobody knows; `lift`: metres over the ground outside; `paint`: how much of it is paint, which chalks and comes off
fn weathered(c0: vec3f, m: vec2f, top: f32, lift: f32, id: f32, w: vec2f, n: vec3f, paint: f32) -> vec3f {
  let wet = amount(WALLS); let p = amount(PAINT) * paint; var c = c0;
  let px = max(w.x, w.y); let near = 1.0 - smoothstep(0.03, 0.2, px);
  let cloud = noise(m * vec2f(0.55, 0.8) + id * 37.0); let fine = mix(0.5, noise(m * vec2f(5, 9) + id * 11.0), near);
  if (p > 0.0) {
    // the side to the sun goes chalky first, and it lets go in scales, at the foot and wherever the wet gets in
    c = mix(c, vec3f(dot(c, vec3f(0.3, 0.6, 0.1))) * 1.06 + 0.015, p * (0.28 + 0.3 * smoothstep(-0.2, 0.9, n.z)));
    let scale = cloud * 0.42 + noise(m * vec2f(2.1, 6) + id * 5.0) * 0.34 + mix(0.5, noise(m * vec2f(16, 34)), near) * 0.24 + 0.13 * (1.0 - smoothstep(0.0, 1.3, m.y));
    let far = 0.12 * (1.0 - near);
    c = mix(c, mix(c * 0.62, vec3f(0.2, 0.178, 0.148) * (0.65 + 0.7 * fine), near), smoothstep(0.92 - 0.32 * p - far, 0.95 - 0.29 * p + far, scale) * mix(0.7, 0.88, near));
  }
  // rain carries the roof's dirt down in streaks; green on the side that never dries; and earth splashed up by every shower
  let run = noise(vec2f(m.x * 2.6, m.y * 0.17) + id * 13.0) * 0.62 + mix(0.5, noise(vec2f(m.x * 9.0, m.y * 0.45) + id * 3.0), near) * 0.38;
  let high = select(0.35, 1.0 - smoothstep(0.0, 2.4 + 2.0 * cloud, top - m.y), top > 0.5);
  c *= 1.0 - wet * (0.1 * cloud + 0.46 * smoothstep(0.44, 0.84, run) * (0.3 + 0.7 * high));
  let green = smoothstep(0.66 - 0.42 * wet, 1.12 - 0.34 * wet, cloud * 0.42 + run * 0.2 + fine * 0.2 + 0.3 * (1.0 - smoothstep(0.3, 3.2, lift))) * (1.0 - smoothstep(-0.75, 0.2, n.z)) * wet;
  c = mix(c, c * vec3f(0.52, 0.62, 0.4) + vec3f(0.002, 0.006, 0), green * 0.85);
  let splash = 1.0 - smoothstep(0.04, 0.16 + 0.5 * wet * (0.4 + 0.6 * fine) * (0.5 + cloud), lift);
  return mix(c, vec3f(0.108, 0.084, 0.058) * (0.7 + 0.6 * fine), splash * wet * 0.62);
}
