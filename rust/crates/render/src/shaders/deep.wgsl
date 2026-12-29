#include "dome.wgsl"
#include "light.wgsl"
// What all open water has in common, near and far: its colour, and what waves too small to be seen do to the light.
/// The water's own colour and how clear it is. These are the rivers of a coast with clay in its fields: brown and green, and seen
/// into for an arm's length. A brook is clearer and takes its colour from its bed; the wider the water, the more has sunk in it. `own` as in `water_surface`.
fn water_body(own: vec4f) -> array<vec3f, 2> {
  if (own.w < 0.5) { return array(vec3f(0.024, 0.024, 0.014), vec3f(1.0, 0.95, 1.7)); }
  // (of the sea it is known how far the shore is, of a pond how wide it is)
  let wide = select(smoothstep(4.0, 7.0, log(max(own.y, 1.0))), 1.0, own.z > 0.0); let open = smoothstep(90.0, 255.0, own.z);
  return array(mix(mix(vec3f(0.019, 0.026, 0.012), vec3f(0.035, 0.0365, 0.022), wide), vec3f(0.022, 0.031, 0.026), open), mix(mix(vec3f(1.9, 1.6, 2.8), vec3f(2.4, 2.0, 3.4), wide), vec3f(1.1, 0.8, 1.2), open));
}
/// The mean of what a surface throws back that leans to and fro by `s`, seen at a slant with the cosine `c` (after Bruneton, Neyret and Holzschuch, 2010)
fn throws_back(c: f32, s: f32) -> f32 { return 0.02 + 0.98 * pow(1.0 - c, 5.0 * exp(-2.69 * s)) / (1.0 + 22.7 * pow(s, 1.5)); }
/// How the part of a rough surface leans that is seen at a slant: the backs of the waves are hidden, so more than nothing toward the eye. `see`: the way to the eye
fn turned_to(see: vec3f, s: f32) -> vec2f { let t = length(see.xz) / max(see.y, 0.01); return see.xz / max(length(see.xz), 1e-4) * (s * s * t / (1.0 + 1.2 * s * t)); }
/// Of waves that lean by `more`, squared, how many lean so that they throw the sun to the eye, for each step of lean both ways (Cox and Munk). `n`: how the surface leans as far as it is seen
fn leaning_so(n: vec3f, see: vec3f, sun: vec3f, more: f32) -> f32 {
  let h = normalize(see + sun); if (h.y <= 0.0 || sun.y <= 0.0) { return 0.0; }
  let lean = -h.xz / h.y + n.xz / n.y;
  return exp(-dot(lean, lean) / more) / (PI * more);
}
/// How bright the sun or the moon glitters in them
fn glitter(n: vec3f, see: vec3f, sun: vec3f, more: f32) -> f32 {
  let share = leaning_so(n, see, sun, more); if (share <= 0.0) { return 0.0; }
  let h = normalize(see + sun);
  let f = 0.02 + 0.98 * pow(1.0 - max(dot(see, h), 0.0), 5.0);
  // (waves stand in each other's way)
  return PI * f * share / (4.0 * h.y * h.y * h.y * h.y * max(see.y, 0.0) + 0.35 * sqrt(more) + 0.01);
}
/// Open water so far off that no wave on it is seen, and nothing in it but the sky. `sun`: how much of the sun gets there
fn far_water(see: vec3f, sun: f32) -> vec3f {
  let up = vec3f(0, 1, 0); let more = frame.tide.z; let s = sqrt(more * 0.5);
  let faces = normalize(up + vec3f(turned_to(see, s), 0.0).xzy); let share = throws_back(max(see.y, 0.02), s);
  let r = reflect(-see, faces); let level = normalize(vec3f(r.x, 0, r.z)); let mid = max(r.y, 0.004) / max(length(r.xz), 0.05);
  var sky = vec3f(0); var all = 0.0;
  for (var k = 0; k < 5; k++) { let o = f32(k) * 0.7 - 1.4; let much = exp(-o * o * 0.9); sky += much * mirrored(normalize(level + vec3f(0, max(mid + o * 1.5 * s, 0.012), 0))); all += much; }
  let day = frame.sun.rgb * max(frame.lamp.y, 0.0) * sun + from_sky(up);
  let caps = min(3.84e-6 * pow(max(frame.breeze.z, 0.1), 3.41), 0.12);
  return mix(water_body(vec4f(60.0, 20000.0, 255.0, 1.0))[0] * day * (1.0 - share) + share * sky / all, vec3f(0.62, 0.63, 0.6) * day, caps) + frame.sun.rgb * sun * glitter(up, see, frame.lamp.xyz, more);
}
