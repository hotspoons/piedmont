#include "stuff.wgsl"
#include "light.wgsl"
// Water on what is paved: a film while it rains, and pools that stand on for a while after (visuals/puddles.ts and
// `setWet` of world/scene.ts). Pools come where a slow field is high, so with more water they appear, grow and run
// together. Nothing here is worked out while it is dry.

/// Wet through. `soaks`: how much of the water it drinks: that part only darkens it, the rest lies on it as a film
fn soaked(s: Surface, wet: f32, soaks: f32) -> Surface {
  let film = wet * (1.0 - soaks);
  return Surface(s.colour * (1.0 - 0.45 * wet), s.n, mix(s.rough, min(s.rough, 0.18), film), mix(s.metal, max(s.metal, 0.12), film), s.open);
}
/// Stains of damp, standing water, and the film over all. `low`: how far this lies in a rut or a crack, 0 to 1; `px`: how wide a dot is, m
fn pools(at: vec2f, wet: f32, low: f32, px: f32) -> vec3f {
  let field = noise(at * vec2f(0.095, 0.075)) * 0.52 + noise(at * vec2f(0.25, 0.22) + vec2f(19.4, 11.8)) * 0.34 + noise(at * 0.68 + vec2f(-7.3, 29.1)) * 0.14 + 0.1 * low;
  let level = mix(0.86, 0.56, clamp((wet - 0.1) / 0.55, 0.0, 1.0)); let soft = min(0.2 * px, 0.12);
  return vec3f(smoothstep(level - 0.09 - soft, level - 0.015 + soft, field), smoothstep(level - 0.01 - soft, level + 0.045 + soft, field) * smoothstep(0.1, 0.22, wet), smoothstep(0.2, 0.8, wet));
}
/// A way as the weather left it. `kind`: as in road.wgsl. A street is driven and ploughed: no snow lies on it.
fn way_wet(s: Surface, kind: u32, at: vec3f, low: f32, px: f32) -> Surface {
  let street = kind == 0u || kind == 4u || kind == 6u || kind == 8u; let wet = frame.wet.xy; var o = s;
  if (wet.x > 0.001) { o = soaked(s, wet.x, select(select(0.7, 1.0, kind == 5u), 0.0, street || kind == 7u)); }
  if (!street) { return snowed(o, at); }
  if (wet.y > 0.001) {
    let m = pools(at.xz, wet.y, low, px);
    o.colour *= mix(mix(1.0, 0.72, m.x), 0.6, m.y) * mix(1.0, 0.8, m.z);
    // (smooth before it is deep, or a pale line runs round every pool)
    o.rough = mix(mix(mix(o.rough, 0.68, m.z * 0.7), 0.4, m.x * 0.85), 0.08, smoothstep(0.0, 0.3, m.y));
    o.metal *= 1.0 - m.y; o.n = normalize(mix(o.n, vec3f(0, 1, 0), m.y));
  }
  return o;
}
