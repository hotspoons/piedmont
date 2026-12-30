#include "frame.wgsl"
#include "lamps.wgsl"
// What falls on a surface and what it sends to the eye: the sun and the whole of the sky (visuals/scenelight.ts), with
// three's own gloss, so that the numbers of the web game's materials mean the same here.
fn from_sky(n: vec3f) -> vec3f { return select(mix(frame.side.rgb, frame.ground.rgb, -n.y), mix(frame.side.rgb, frame.sky.rgb, n.y), n.y > 0.0); }

struct Surface { colour: vec3f, n: vec3f, rough: f32, metal: f32, /// how much of the sky it sees
  open: f32 }

/// how much of what has settled lies here: on what is flat, and not on a cut face; `kept`: how much of it stays
fn lain(n: vec3f, at: vec3f, stays: f32) -> f32 {
  let much = frame.lies.w;
  if (much <= 0.001) { return 0.0; }
  // a little noise in the band, so the line where it runs out is not a contour
  // (no sine: far from a map's middle some cards then have one answer for every place, which is a grid)
  let cell = floor(at.xz * 3.0); let p = cell - 4093.0 * floor(cell / 4093.0);
  var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33);
  let r = (fract((q.x + q.y) * q.z) - 0.5) * 0.14;
  return much * stays * smoothstep(0.42 - 0.12 * much, 0.9 - 0.35 * much, n.y + r);
}
/// what the weather left on a surface: what faces up is wet through and shines, a wall is only darker; and then what settled (visuals/settled.ts)
fn rained_on(s: Surface, at: vec3f) -> Surface {
  var o = s;
  let wet = frame.wet.x;
  if (wet > 0.001) {
    let up = smoothstep(0.1, 0.6, s.n.y);
    o.colour *= 1.0 - wet * 0.45 * mix(0.3, 0.8, up);
    o.rough = mix(s.rough, min(s.rough, 0.18), 0.5 * wet * up);
  }
  return snowed(o, at);
}
/// what settled on it
fn snowed(s: Surface, at: vec3f) -> Surface {
  var o = s; let on = lain(s.n, at, 1.0);
  o.colour = mix(o.colour, frame.lies.rgb, on);
  o.rough = mix(o.rough, 0.95, on);
  o.metal *= 1.0 - on;
  return o;
}

/// how much of the light round it a gloss sends back, by its roughness and the way it is seen
fn gloss(f0: vec3f, rough: f32, seen: f32) -> vec3f {
  let r = rough * vec4f(-1, -0.0275, -0.572, 0.022) + vec4f(1, 0.0425, 1.04, -0.04);
  let a = min(r.x * r.x, exp2(-9.28 * seen)) * r.x + r.y;
  let ab = vec2f(-1.04, 1.04) * a + r.zw;
  return f0 * ab.x + ab.y;
}
/// which way the piece itself faces that is being drawn, however round it is made to look; nothing: nobody said. A lamp behind it lights none of it, or the thin edge of a fin glitters
var<private> facet: vec3f = vec3f(0);
/// the lamps of the night on a surface (GRID_LOOP of visuals/lightgrid.ts)
fn by_lamps(s: Surface, own: vec3f, f0: vec3f, v: vec3f, nv: f32, at: vec3f) -> vec3f {
  let c = lamp_cell(at); var out = vec3f(0);
  if (c < 0) { return out; }
  for (var i = 0; i < 16; i++) {
    let k = lamp_of(c, i);
    if (k == 0u) { break; }
    let l = lamps.all[k - 1u];
    if (l.at.w < 0.0 && !indoor) { continue; }
    let w = lamp_way(l, at); let nl = dot(s.n, w.xyz) * smoothstep(-0.25, 0.0, dot(facet, w.xyz));
    if (w.w <= 0.0 || nl <= 0.0) { continue; }
    // (a lamp is no point: near by its glare is as wide as it is)
    let r2 = min(1.0, s.rough * s.rough + 0.06 / max(distance(l.at.xyz, at), 0.5)); let a = max(r2, 0.0028);
    let h = normalize(v + w.xyz); let nh = max(dot(s.n, h), 0.0); let d = nh * nh * (a * a - 1.0) + 1.0;
    let g = nl * sqrt(a * a + (1.0 - a * a) * nv * nv) + nv * sqrt(a * a + (1.0 - a * a) * nl * nl);
    let shine = (f0 + (mix(1.0, 0.25, s.rough * s.rough * (1.0 - s.metal)) - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0)) * (a * a / (d * d) * 0.5 / max(g, 1e-5));
    out += (own + shine) * l.colour.rgb * w.w * nl;
  }
  return out;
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
  return by_lamps(s, own, f0, v, nv, at) + (own + shine) * frame.sun.rgb * nl * sun + (own * from_sky(s.n) + around * gloss(f0, s.rough, nv)) * s.open;
}
