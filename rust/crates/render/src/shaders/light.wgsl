#include "frame.wgsl"
// What falls on a surface and what it sends to the eye: the sun and the whole of the sky (visuals/scenelight.ts), with
// three's own gloss, so that the numbers of the web game's materials mean the same here.
fn from_sky(n: vec3f) -> vec3f { return select(mix(frame.side.rgb, frame.ground.rgb, -n.y), mix(frame.side.rgb, frame.sky.rgb, n.y), n.y > 0.0); }

struct Surface { colour: vec3f, n: vec3f, rough: f32, metal: f32, /// how much of the sky it sees
  open: f32 }

/// how much of the light round it a gloss sends back, by its roughness and the way it is seen
fn gloss(f0: vec3f, rough: f32, seen: f32) -> vec3f {
  let r = rough * vec4f(-1, -0.0275, -0.572, 0.022) + vec4f(1, 0.0425, 1.04, -0.04);
  let a = min(r.x * r.x, exp2(-9.28 * seen)) * r.x + r.y;
  let ab = vec2f(-1.04, 1.04) * a + r.zw;
  return f0 * ab.x + ab.y;
}
/// `sun`: how much of the sun reaches it
fn lit(s: Surface, at: vec3f, sun: f32) -> vec3f { return lit_as(s, vec3f(0.04), at, sun); }
/// `plain`: what it mirrors when it is no metal, seen straight on
fn lit_as(s: Surface, plain: vec3f, at: vec3f, sun: f32) -> vec3f {
  let v = normalize(frame.eye.xyz - at);
  let l = frame.lamp.xyz;
  let nl = max(dot(s.n, l), 0.0);
  let nv = max(dot(s.n, v), 1e-3);
  let f0 = mix(plain, s.colour, s.metal);
  let own = s.colour * (1.0 - s.metal);
  let a = max(s.rough, 0.0525) * max(s.rough, 0.0525);
  let h = normalize(v + l);
  let nh = max(dot(s.n, h), 0.0);
  let d = nh * nh * (a * a - 1.0) + 1.0;
  let gv = nl * sqrt(a * a + (1.0 - a * a) * nv * nv);
  let gl = nv * sqrt(a * a + (1.0 - a * a) * nl * nl);
  // what is rough hides its own grazing glare: the grains stand in each other's way
  let shine = (f0 + (mix(1.0, 0.25, s.rough * s.rough * (1.0 - s.metal)) - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0)) * (a * a / (d * d) * 0.5 / max(gv + gl, 1e-5));
  let around = from_sky(reflect(-v, s.n));
  return (own + shine) * frame.sun.rgb * nl * sun + (own * from_sky(s.n) + around * gloss(f0, s.rough, nv)) * s.open;
}
