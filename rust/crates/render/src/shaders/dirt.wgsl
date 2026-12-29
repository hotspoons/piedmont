#include "stuff.wgsl"
#include "light.wgsl"
// What weather and the road leave on things and on cars (upThing and upCar of visuals/upkeep.ts). How well one is kept is in the
// fourth number of its own first colour, 1 where nobody said; what it is, in the fourth of a corner's finish.
const THINGS = 0.36; const CARS = 0.3;
fn hash_in(q: vec3f) -> f32 { var p = fract((q - 4093.0 * floor(q / 4093.0)) * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
/// noise in space, so that it needs no flat to lie on
fn noise_in(p: vec3f) -> f32 {
  let i = floor(p); var f = fract(p); f = f * f * (3.0 - 2.0 * f); let o = vec2f(1, 0);
  return mix(mix(mix(hash_in(i), hash_in(i + o.xyy), f.x), mix(hash_in(i + o.yxy), hash_in(i + o.xxy), f.x), f.y), mix(mix(hash_in(i + o.yyx), hash_in(i + o.xyx), f.x), mix(hash_in(i + o.yxx), hash_in(i + 1.0), f.x), f.y), f.z);
}
/// `mark`: 0 always clean, 1 a thing of metal or board, 2 concrete, stone and wood, 3 to 5 what cast_look.wgsl looks after, 6 in a corner a sign, which is a 1 whose sheeting sends a headlamp back, 100 to 255 a vehicle made of blocks, from the road to its roof; 11 to 18 the parts of a car, which car_look.wgsl looks after;
/// `cut`: how the face itself lies, whatever its corners say; `px`: metres to a dot
fn soiled(s0: Surface, at: vec3f, cut: vec3f, mark: f32, px: f32) -> Surface {
  var s = s0;
  if (mark < 0.5) { return s; }
  if (mark > 50.0) {
    // thrown up from the road: thick along the sills and behind the wheels, thin at the waist
    let low = 1.0 - smoothstep(0.05, 0.62, (mark - 100.0) / 155.0);
    // (a windscreen is wiped, and a lamp)
    let dust = amount(CARS) * (0.07 + 0.62 * low * low + 0.17 * smoothstep(0.55, 0.95, s.n.y)) * select(1.0, 0.42, s.rough < 0.11);
    let film = clamp(dust * 1.25, 0.0, 1.0);
    s.colour = mix(s.colour, mix(vec3f(0.165, 0.145, 0.118), vec3f(0.10, 0.085, 0.068), low), clamp(dust, 0.0, 0.85));
    s.rough = mix(s.rough, 0.85, film * 0.85); s.metal *= 1.0 - film;
    return s;
  }
  let stony = mark > 1.5; let a = amount(select(THINGS, STAINS, stony));
  // (what is no metal at all is an aluminium face, a board or a plastic lid: it gets dirty and hardly rusts)
  let r = select(amount(RUST) * select(0.12, 1.0, s.metal > 0.05), 0.0, stony);
  let seen = 1.0 - smoothstep(0.04, 0.22, px); let up = smoothstep(0.3, 0.9, cut.y); let cloud = noise_in(at * 1.7 + 11.0);
  let run = mix(0.45, noise_in(at * vec3f(11, 1.1, 11)), seen);
  let dirt = a * (0.12 + 0.34 * smoothstep(0.45, 0.9, run) * (1.0 - up) + 0.2 * cloud + 0.3 * up + 0.2 * smoothstep(0.2, 0.9, -cut.y));
  // years of sun take the colour out before the dirt takes the light
  let lum = dot(s.colour, vec3f(0.3, 0.55, 0.15)); let metal = s.metal;
  var c = mix(s.colour, vec3f(lum) * 1.08 + 0.012, 0.3 * a);
  c = mix(c, mix(vec3f(0.075, 0.066, 0.052), vec3f(0.062, 0.07, 0.045), up * cloud), clamp(dirt, 0.0, 0.8));
  s.rough = mix(s.rough, 0.92, clamp(dirt * 1.3, 0.0, 1.0)); s.metal *= 1.0 - clamp(dirt, 0.0, 1.0);
  if (r > 0.0) {
    // rust starts at spots and edges and runs down from them
    let spot = noise_in(at * 6.3 + 3.0) * 0.58 + noise_in(at * 19.0) * 0.42 * seen + 0.21 * (1.0 - seen);
    let drip = noise_in(at * vec3f(23, 0.8, 23) + 5.0) * seen; let patch_ = noise(at.xz * 0.37 + 40.0) * 0.22;
    let on = smoothstep(1.02 - 0.42 * r, 1.12 - 0.42 * r, spot + patch_ + 0.12 * cloud + 0.06 * drip); let bare = 0.45 + 0.55 * smoothstep(0.05, 0.3, metal + lum);
    c = mix(c, c * vec3f(0.62, 0.36, 0.2), smoothstep(0.9 - 0.42 * r, 1.12 - 0.42 * r, spot * 0.7 + patch_ + 0.3 * drip) * (1.0 - up) * 0.55 * bare);
    c = mix(c, mix(vec3f(0.065, 0.026, 0.013), vec3f(0.17, 0.066, 0.022), noise_in(at * 31.0)), on * 0.9 * bare);
    s.rough = mix(s.rough, 0.95, on); s.metal *= 1.0 - on;
  }
  s.colour = c;
  return s;
}
