// A leaf that has fallen (flora/litter.ts): its outline, how large it is and what colour, the same for blades of the usual renderer and for rays.
/// of a fallen leaf by its own number: 0 an oak's, with round lobes, 1 a maple's, with five points, 2 a plain one with teeth
fn leaf_kind(own: f32) -> u32 { return select(select(2u, 1u, own < 0.6), 0u, own < 0.34); }
/// How far inside a leaf's edge a place is, less than nothing outside; `p`: across from -0.5 to 0.5 and up from its foot, 0 to 1. `fine`: how much is seen of lobes and teeth
fn leaf_edge(kind: u32, p: vec2f, fine: f32) -> f32 {
  let x = abs(p.x); let y = clamp(p.y, 0.0, 1.0); let stalk = 0.022 - x - 0.03 * step(0.3, y);
  if (kind == 1u) {
    let q = vec2f(x, y - 0.4); let a = atan2(q.x, q.y); let l = length(q);
    let points = pow(abs(cos(a * 2.5 * (1.0 - 0.06 * a))), 0.8);
    return max(stalk, mix(0.4, 0.22 + 0.34 * points * (1.0 - 0.13 * a), fine) + 0.02 * fine * sin(a * 31.0) - l);
  }
  let t = (y - 0.12) / 0.88; if (t < 0.0) { return stalk; }
  let bow = 0.48 * pow(max(sin(3.14159 * pow(t, select(0.72, 1.2, kind == 0u))), 0.0), 0.8);
  let edge = select(1.0 - 0.05 * fine * fract(t * 13.0), 1.0 - fine * (0.24 - 0.24 * cos(t * 26.0 + x * 5.0)), kind == 0u);
  return max(stalk, bow * edge - x);
}
/// m from its foot to its tip: five to eleven centimetres, and most of them small; farther off fewer and larger ones stand for all. `kept`: the share of all that is there
fn leaf_size(rnd2: f32, kind: u32, kept: f32) -> f32 { return (0.05 + 0.06 * rnd2 * rnd2 + select(0.0, 0.015, kind == 1u)) * min(pow(max(kept, 0.05), -0.3), 1.8); }
/// Brown, straw, rust or still yellow, browner toward its edge, with ribs and the spots of what eats it. `own`: its number; `edge`: how far inside of it; `off`: from the eye; `high`: over the ground, 0 to 1
fn leaf_look(number: f32, p: vec2f, edge: f32, off: f32, high: f32) -> vec3f {
  let own = fract(number * 23.7); let old = textureSampleLevel(litter_map, repeated, vec2f(number * 7.3, 0.37), 5.0).rgb;
  let hue = select(select(select(vec3f(0.27, 0.19, 0.055), vec3f(0.17, 0.072, 0.038), own < 0.9), vec3f(0.25, 0.18, 0.105), own < 0.65), vec3f(0.155, 0.1, 0.056), own < 0.4);
  let spots = noise(p * 9.0 + number * 91.0); let x = abs(p.x);
  let rib = max(1.0 - smoothstep(0.008, 0.02, x), 0.6 * (1.0 - smoothstep(0.05, 0.16, abs(fract((p.y - x * 0.75) * 7.0) - 0.5)))) * (1.0 - smoothstep(1.5, 4.0, off));
  return mix(old * vec3f(1.6, 1.45, 1.3), hue, 0.65) * (0.72 + 0.5 * spots) * mix(0.62, 1.0, smoothstep(0.0, 0.09, edge)) * (1.0 + 0.28 * rib) * (0.55 + 0.6 * high);
}
