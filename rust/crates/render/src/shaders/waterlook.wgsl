#include "wave.wgsl"
#include "stuff.wgsl"
#include "deep.wgsl"
// What water is, for whoever draws it: how its surface leans, how much it leans in what is too small to be seen, what
// colour it is in the deep, and how fast light dies in it. Nothing here knows how it is drawn.
/// `kind` of a corner of water (view/src/water.rs): it runs, it lies there, it falls; and the sea, which has no corners
const RUNS = 0.0; const LIES = 1.0; const FALLS = 2.0;
/// what whoever draws it may ask for: how far off the finest ripples end, m, and how much farther one sees into it
var<private> fine_to: f32 = 40.0;
var<private> clearer: f32 = 1.0;
/// how the tide or the river carries open water along, m/s
var<private> current: vec2f = vec2f(0);
struct Water { /// how it leans, east and south
  lean: vec2f, /// how much more it does unseen, squared, along both
  more: f32, /// what comes back of white light out of deep water
  body: vec3f, /// how much light is lost, a metre
  dim: vec3f, /// how much of it is white
  foam: f32 }

/// The breath of the wind over the water: it comes in gusts, long ones along its way, and each roughens the surface where it is.
fn gusts(p: vec2f) -> f32 {
  let w = frame.breeze; let q = p - w.xy * frame.eye.w * w.z * 0.6; let a = vec2f(dot(q, w.xy), dot(q, vec2f(-w.y, w.x)));
  return mix(0.6, 1.35, smoothstep(0.25, 0.75, noise(a / vec2f(210, 90)) * 0.6 + noise(a / vec2f(47, 19)) * 0.4));
}
/// Rings of drops: how the surface leans in them. Each square as wide as a hand has a drop now and then.
fn rain_rings(p: vec2f, hard: f32) -> vec2f {
  var lean = vec2f(0);
  for (var k = 0; k < 3; k++) {
    let q = p * 6.5 + f32(k) * vec2f(0.5, 0.37); let i = floor(q); let seed = hash(i + f32(k) * 17.0);
    let beat = frame.eye.w * 1.1 + seed; let age = fract(beat); let n = floor(beat);
    let o = hash2(i + n * 7.13 + f32(k) * 31.0);
    if (o.x * 0.7 + 0.3 * o.y > hard) { continue; }
    let d = q - i - 0.3 - 0.4 * o; let r = length(d); let front = (r - age * 0.42) * 26.0;
    lean += d / max(r, 0.02) * sin(front * 2.2) * exp(-front * front * 0.35) * (1.0 - age) * (1.0 - smoothstep(0.24, 0.3, r)) * 0.4;
  }
  return lean;
}
/// The sun on water close by is no sheen but sparks: each is one small face of a ripple that leans just so for a moment. How much brighter than
/// their mean a dot of the picture is: mostly nothing, and here and there very much; from farther off a dot has many of them in it, and is as bright as their mean.
/// `share`: `leaning_so`; `px`: how much water a dot of the picture has on it, across and along, m
fn sparks(p: vec2f, share: f32, px: vec2f) -> f32 {
  let size = log2(max(px.x * 2.2, 0.007)); let whole = floor(size); let on = size - whole;
  var sum = 0.0;
  for (var k = 0; k < 2; k++) {
    let c = exp2(whole + f32(k)); let q = p / c; let i = floor(q) + (whole + f32(k)) * 37.0; let who = hash2(i);
    // it lights up and goes out, and then it is another one
    let beat = frame.eye.w * (2.0 + 2.5 * who.x) + who.y * 9.0; let n = floor(beat); let o = hash2(i + 7.7 * (n - 64.0 * floor(n / 64.0)) + 3.3); let luck = hash2(i - 5.1 * (n - 61.0 * floor(n / 61.0)));
    let mean = share * 7.0 * c * max(px.y, c) + 1e-5;
    let much = max(mean + sqrt(mean) * 2.4 * (luck.x - 0.5) * smoothstep(0.4, 3.0, mean) * 1.4, 0.0); let count = floor(much + luck.y);
    let d = (q - floor(q) - 0.3 - 0.4 * o) / 0.24; let s = sin(PI * fract(beat));
    // (few of them are dots, as round as they are; many are not)
    let dot_ = mix(5.5 * exp(-dot(d, d)) * 2.0 * s * s, 1.0, max(smoothstep(0.7, 5.0, mean), smoothstep(2.0, 6.0, px.y / c)));
    sum += select(1.0 - on, on, k == 1) * min(count / mean, 60.0) * dot_;
  }
  return sum;
}
/// White caps: how much of the water is white where waves break in the wind (as much as Monahan and O'Muircheartaigh counted from ships, 1980), in patches as long
/// as a crest that come up and are left behind. `lean`: how the water leans there; `px`: how wide a dot of the picture is on it, m
fn white_caps(p: vec2f, fetch: f32, lean: vec2f, px: f32) -> f32 {
  let w = frame.breeze; let much = min(3.84e-6 * pow(max(w.z, 0.1), 3.41), 0.12) * smoothstep(150.0, 1500.0, fetch);
  if (much < 1e-4) { return 0.0; }
  let q = p - w.xy * frame.eye.w * w.z * 0.35; let a = vec2f(dot(q, w.xy), dot(q, vec2f(-w.y, w.x)));
  // where one breaks, and the holes in it
  let n = noise(a / vec2f(1.1, 2.9) + 1.5 * noise(a * 0.31)) * 0.65 + noise(p / 7.0 - frame.eye.w * 0.35) * 0.35 - 0.35 * dot(lean, w.xy);
  let over = 0.5 + 0.13 * (sqrt(-2.0 * log(much)) - 0.8);
  let holes = 0.15 + 0.75 * smoothstep(0.3, 0.6, noise(p * 3.1) * 0.6 + noise(p * 8.3) * 0.4);
  return mix(smoothstep(over, over + 0.09, n) * holes, much, smoothstep(0.8, 3.0, px));
}
/// `water.surface`: how it is at a place. `own`: how deep it is, m; which way and how fast it runs, m/s, or how far the wind blows over it and, of the sea, how far the shore is, m (255 at most); and its kind. `band_there`, how one band leans, is the caller's own: water.wgsl reads it, the ray tracer adds it up. `dx`, `dy`: a dot of the picture on it; `far`: of the eye
fn water_surface(p: vec2f, own: vec4f, dx: vec2f, dy: vec2f, far: f32) -> Water {
  let runs = own.w < 0.5; let fetch = select(own.y, 1.0, runs);
  let g = come_up(fetch) * vec4f(1, 1, 1, gusts(p)); let b = water_body(own);
  var sum = vec3f(0);
  if (runs) {
    // It is carried along, faster than any wave of its size runs: two looks that each go with it for a while and then begin anew, one while the other is at its best
    let fast = length(own.yz); let calm = clamp(fast * 0.45, 0.1, 0.55);
    // They are drawn out along the stream, but only ever along one of eight ways, the two nearest to its own at once: turned with the stream itself, ripples
    // some kilometres from the middle of a map would be dragged along by metres wherever it bends a little, and close up to stripes
    let way = atan2(own.z, own.y) / PI * 8.0; let one = floor(way); let on = way - one; let both = inverseSqrt(on * on + (1.0 - on) * (1.0 - on));
    for (var j = 0; j < 2; j++) {
      let a = (one + f32(j)) * PI / 8.0; let w = vec2f(cos(a), sin(a)); let much = select(1.0 - on, on, j == 1) * both;
      let dx1 = 2.0 * (dx - w * dot(dx, w) * 0.45); let dy1 = 2.0 * (dy - w * dot(dy, w) * 0.45);
      for (var k = 0; k < 2; k++) {
        let age = fract(frame.eye.w / 3.0 + f32(k) * 0.5);
        let q = p - own.yz * (age - 0.5) * 3.0 + f32(k) * 4.3;
        sum += band_there(3u, 2.0 * (q - w * dot(q, w) * 0.45), dx1, dy1, calm * much) * (1.0 - abs(age * 2.0 - 1.0));
      }
    }
  } else {
    for (var i = 0u; i < 3u; i++) { sum += band_there(i, p, dx, dy, g[i]); }
    let fast = length(current);
    if (fast < 0.02) { sum += band_there(3u, p, dx, dy, g.w); } else {
      // a current takes the ripples along; and it runs in threads, where the water boils up smooth and between them does not
      let w = current / fast; let much = smoothstep(0.03, 0.25, fast) * (1.0 - smoothstep(150.0, 500.0, far));
      for (var k = 0; k < 2; k++) {
        let age = fract(frame.eye.w / 7.0 + f32(k) * 0.5); let q = p - current * (age - 0.5) * 7.0;
        var thread = 0.0;
        if (much > 0.0) { for (var i = 0; i < 4; i++) { let o = q + w * (f32(i) * 7.0 - 10.5); thread += 0.25 * (0.65 * noise(o * 0.33) + 0.35 * noise(o * 0.9 + 31.0)); } }
        sum += band_there(3u, q + f32(k) * 4.3, dx, dy, g.w * mix(1.0, mix(0.3, 1.5, smoothstep(0.4, 0.6, thread)), much)) * (1.0 - abs(age * 2.0 - 1.0));
      }
    }
    // close by there are finer ones still, down to a finger's width: the ripples once more, five times as small
    if (far < fine_to) { let t = mat2x2f(3.1, 3.9, -3.9, 3.1); let v = band_there(3u, t * p, t * dx, t * dy, 0.75 * g.w * (1.0 - smoothstep(0.375 * fine_to, fine_to, far))); sum += vec3f(v.xy * t / 4.98, v.z); }
  }
  let rain = frame.tide.y;
  if (rain > 0.0) { let seen = 1.0 - smoothstep(0.007, 0.022, max(length(dx), length(dy))); if (seen > 0.0) { sum += vec3f(rain_rings(p, rain) * seen, 0.0); } sum.z += 0.012 * rain * (1.0 - seen); }
  // the finest of all, which no eye tells apart: Cox and Munk's count of the glitter
  let fine = select(0.0008 + 0.0008 * frame.breeze.z * g.w * smoothstep(0.0, 60.0, fetch), 0.0008, runs);
  return Water(sum.xy, sum.z + fine, mix(b[0], vec3f(dot(b[0], vec3f(0.3, 0.55, 0.15))), 0.35 * rain) * (1.0 - 0.5 * rain), b[1] * (1.0 + 0.5 * rain) / clearer, select(white_caps(p, fetch, sum.xy, max(length(dx), length(dy))), 0.0, runs));
}
