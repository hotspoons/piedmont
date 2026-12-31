#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "flora.wgsl"
// What falls on a plant (plantmaterial.ts, visuals/leaves.ts): Lambert's light, less of it deep in a crown and in a wood, and the sun through its leaves.

struct Crown { colour: vec3f, n: vec3f, /// how much sky it sees past its own crown
  open: f32, /// how much light it lets through
  thin: f32, /// how deep in a wood, 0 to 1, and how far up the tree
  stand: f32, up: f32, /// the share of its leaves it has
  share: f32 }
fn crown(c: Crown, at: vec3f, sun: f32) -> vec3f {
  let v = normalize(frame.eye.xyz - at); let l = frame.lamp.xyz;
  let nl = dot(c.n, l);
  // it lies on some of the leaves and falls through the rest
  let colour = mix(c.colour * (1.0 - 0.2 * frame.wet.x), frame.lies.rgb, lain(c.n, at, 0.75));
  // under a closed canopy little sky is left, and it has come through leaves; bare stems shade less, and higher up
  let shade = c.stand * vec2f((1.0 - smoothstep(0.3, 0.78, c.up)) * c.share, (1.0 - 0.45 * smoothstep(0.55, 1.0, c.up)) * (1.0 - c.share));
  let from_above = mix(vec3f(1), vec3f(0.46, 0.43, 0.34), shade.x) * (1.0 - 0.36 * shade.y);
  let from_sun = mix(vec3f(1), vec3f(0.68, 0.64, 0.53), shade.x) * (1.0 - 0.62 * shade.y);
  // (light bounces about inside a crown: even its heart is not black)
  var out = colour * from_sky(c.n) * (0.3 + 0.7 * c.open) * from_above;
  // looking against the light a leaf glows with what it lets through, and some of the sun gets past the leaves before it
  let through = mix(sun, 1.0, 0.3 * smoothstep(0.1, 0.75, c.open));
  let ahead = clamp(dot(v, -normalize(l + c.n * 0.25)), 0.0, 1.0);
  let glow = (1.25 * pow(ahead, 3.0) + 0.9 * pow(ahead, 18.0) + 0.75 * clamp(-nl, 0.0, 1.0)) * 0.8 * c.thin;
  out += frame.sun.rgb * colour * (max(nl, 0.0) * sun + through * glow * vec3f(1.25, 1.08, 0.42)) * mix(1.0, smoothstep(0.02, 0.42, c.open), 0.6) * from_sun;
  out += colour * lamps_on(at, c.n) * (0.4 + 0.6 * c.open);
  return hazed(out, at);
}
/// a crown with some of its leaves down shades itself less
fn sky_of(open: f32, share: f32) -> f32 { return mix(1.0, open, 0.22 + 0.78 * share); }
