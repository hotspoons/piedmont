#include "dome.wgsl"
#include "clouds.wgsl"
// A ray through the layers, a quarter of the frame's size each way, lit by the sun through the cloud above it and by the
// sky (visuals/clouds.ts, TRACE): colour already dimmed by the air in front, how much it hides, and how far off it stands.
// AROUND: all round the eye instead, for whatever mirrors the sky.
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
struct Out { @location(0) light: vec4f,
#if !AROUND
  /// km: where it stands on average, and where it starts
  @location(1) far: vec2f,
#endif
}
/// what one deck gives: its light, already dimmed, what it hides, and how far off it is
struct Deck { c: vec4f, at: f32 }
const NONE = 1e9;

fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
// scattering toward the eye against that of a cloud that scatters evenly (1)
fn lobe(c: f32, g: f32) -> f32 { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
fn along(p: vec2f) -> vec2f { return vec2f(dot(p, told.way.xy), dot(p, vec2f(-told.way.y, told.way.x))); }

// streaks of falling ice, combed by the wind; or an even milk over the sky
fn high_deck(at: vec2f) -> f32 {
  let a = along(at); let high = told.high;
  // where there is any: patches some tens of kilometres long, that come and go softly
  let patches = field(a / vec2f(160000, 90000) + 0.7).g;
  var q = a / vec2f(76000, 17000) - told.high_at.xy;
  // falling ice trails off to one side where the wind is less: the fibres bend
  q.y += 0.1 * field(q * vec2f(0.6, 0.25)).g;
  // smeared, not combed: the finest is drawn out along the wind and only just there
  let thin = q * vec2f(3, 13) + 0.1;
  let hair = (field(thin).g + field(thin + vec2f(0.021, 0.004)).g + field(thin + vec2f(0.043, 0.01)).g) / 3.0;
  let f = field(q).g * 0.58 + field(q * vec2f(1.2, 3.4) + 0.4).g * 0.27 + hair * 0.15;
  let open = 1.0 - high.z;
  let streak = smoothstep(open * 0.8, open * 0.8 + 0.5, patches) * 0.8 * smoothstep(0.24, 1.35, f + 0.25 * patches);
  return mix(high.z * (0.45 + 0.4 * f), streak * smoothstep(0.0, 0.1, high.z), told.high_at.z);
}
// The same ice from among it: how much hangs at a point, z its height in the layer. Inside, a streak is a curtain of
// falling crystals, its head somewhere in the layer and its foot trailing downwind
fn ice_at(p: vec3f, z: f32, dt: f32) -> f32 {
  let deep = told.high.y - told.high.x;
  let at = p.xz - told.way.xy * (z - 0.5) * deep * 1.8;
  let much = high_deck(at);
  if (much < 0.003) { return 0.0; }
  let up = z + (field(at / 21000.0 + 0.37).g - 0.5) * 0.9;
  let whole = smoothstep(0.0, 0.45, up) * (1.0 - smoothstep(0.72, 1.0, up)) * smoothstep(0.0, 0.2, z) * (1.0 - smoothstep(0.8, 1.0, z));
  let a = along(at);
  let q = vec3f(a.x, p.y, a.y);
  // threads some hundreds of metres apart, and finer ones in them; they lean over as they fall
  let thread = lump(q / vec3f(16000, 7000, 2300)).g * 0.55 + lump(q.zyx / vec3f(900, 3400, 7000) + 0.3).g * 0.45;
  // (a step longer than a thread is wide sees many of them: their mean, or it is grain)
  return much * whole * mix(1.5, mix(5.0 * smoothstep(0.46, 0.74, thread), 1.6, smoothstep(350.0, 1300.0, dt)), told.high_at.z);
}
// altocumulus from among it: heaps on one floor, the higher the more of it there is, or an even grey layer
fn mid_at(p: vec3f, z: f32, dt: f32) -> f32 {
  // (its outline is pushed about, differently at each height, or its sides stand like a wall's)
  let m = told.mid_at;
  let at = p.xz + (fine(vec3f(p.x - m.x, p.y, p.z - m.y) / 2600.0).gb - 0.5) * 900.0 * m.z;
  let much = mid_deck(at);
  if (much < 0.003) { return 0.0; }
  // an even one is no slab either: its floor and its top wander
  let wave = field((at - m.xy) / 34000.0 + 0.53).ga - 0.5;
  let h = (z - 0.12 * (wave.x + 0.5)) / (0.88 - 0.3 * (wave.y + 0.5));
  let n = lump(vec3f(at.x - m.x, p.y * 1.6, at.y - m.y) / 1500.0).r;
  let top = mix(1.0, 0.3 + 0.7 * smoothstep(0.0, 0.7, much), m.z) - 0.3 * n * m.z;
  let whole = smoothstep(0.0, 0.14, h + 0.06 * n) * (1.0 - smoothstep(top * 0.6, top, h));
  // (a long step sees the mean of the lumps, or it is grain)
  return whole * 1.5 * mix(much, smoothstep(0.1, 0.5, much + 0.5 * (0.5 - n) - 0.35 * h) * (0.4 + 0.6 * much), m.z * (1.0 - smoothstep(500.0, 1500.0, dt)));
}
// how far along the ray it is at this height, or -1
fn crossing(y0: f32, up: f32, h2: f32, h: f32) -> f32 {
  let c = y0 - h; let q = up * up - 4.0 * h2 * c;
  if (q < 0.0) { return -1.0; }
  if (c < 0.0) { return -2.0 * c / max(up + sqrt(q), 1e-7); }
  if (up < 0.0) { return 2.0 * c / (-up + sqrt(q)); }
  return -1.0;
}
// One thin deck, where the ray goes through it. The stretch inside is measured from the eye, so an eye that climbs
// through it goes in and out softly
fn deck(k: vec4f, ice: bool, d: vec3f, y0: f32, h2: f32, turns: vec4f, dither: f32) -> Deck {
  let none = Deck(vec4f(0), NONE);
  var ta = crossing(y0, d.y, h2, k.x); var tb = crossing(y0, d.y, h2, k.y);
  if (y0 > k.x && y0 < k.y) { ta = 0.0; }
  if (ta < 0.0 && tb < 0.0) { return none; }
  if (ta < 0.0) { ta = tb + 3000.0; }
  if (tb < 0.0) { tb = ta + 3000.0; }
  let start = min(ta, tb); let len = min(abs(tb - ta), (k.y - k.x) * 7.0);
  if (start > REACH * 1.6) { return none; }
  var at = start + len * 0.5;
  let p = frame.eye.xz + d.xz * at;
  // near by it is no sheet: it is looked through in steps, further apart the further off
  let close = 1.0 - select(smoothstep(700.0, 2200.0, start), smoothstep(2500.0, 7000.0, start), ice);
  var sun = told.sun.rgb * select(told.way.z, 1.0, ice);
  let round = told.sky.rgb * 0.85 + told.bounce.rgb * 0.1;
  const LOSS = vec4f(1.0, 0.45, 0.2, 0.08);
  var among = vec4f(0);
  var stands = 0.0;
  if (close > 0.0) {
    let span = min(max(ta, tb) - start, 16000.0);
    var thru = 1.0;
    for (var i = 0; i < 20; i++) {
      let a = f32(i) / 20.0; let b = f32(i + 1) / 20.0; let t1 = span * b * b; let dt = t1 - span * a * a;
      let t = start + t1 - dt * (1.0 - dither);
      let q = vec3f(frame.eye.x + d.x * t, y0 + d.y * t + h2 * t * t, frame.eye.z + d.z * t);
      let z = (q.y - k.x) / (k.y - k.x);
      var s = 0.0;
      if (ice) { s = ice_at(q, z, dt) * k.w; } else { s = mid_at(q, z, dt) * k.w; }
      if (s <= 0.0) { continue; }
      // the sun comes through what hangs above
      let e = exp(-(0.35 * s * dt + 0.8 * s * (1.0 - z) * (k.y - k.x) / max(told.lamp.y, 0.15)) * LOSS);
      let w = thru * (1.0 - exp(-s * dt));
      among += vec4f((sun * dot(turns, e) + round) * w, w);
      stands += t * w;
      thru *= exp(-s * dt);
    }
    if (among.a > 0.0) { stands /= among.a; }
    if (close >= 1.0) { return Deck(among, select(NONE, stands, among.a > 0.0)); }
  }
  var m = 0.0;
  if (ice) { m = high_deck(p); } else { m = mid_deck(p); }
  if (m <= 0.002) { return Deck(among * close, select(at, stands, among.a > 0.0)); }
  var sunward = m;
  if (!ice) { sunward = mid_deck(p + told.lamp.xz * 260.0); }
  let tau = k.w * len * m;
  let e = exp(-(0.35 * tau + 0.8 * (k.y - k.x) * k.w * sunward / max(told.lamp.y, 0.15)) * LOSS);
  var hide = 1.0 - exp(-tau);
  // ice is thin: the blue is seen through the thickest streak of it; and crystals that thin pass the light on from one to the next: they are never grey
  if (ice) { hide *= mix(1.0, told.high_at.w, told.high_at.z); sun *= mix(1.0, 1.35, told.high_at.z); }
  // the last of it before it would end goes out
  hide *= 1.0 - smoothstep(REACH, REACH * 1.6, start);
  if (among.a > 0.0) { at = mix(at, stands, close); }
  return Deck(mix(vec4f((sun * dot(turns, e) + round) * hide, hide), among, close), at);
}
const FLASH = vec3f(0.72, 0.8, 1.0);
/// Rain under a storm at a place and a height over the ground: how much light it takes, 1 of the heaviest there is. It
/// slants, for it sinks through air that moves slower than the cloud; and dry air drinks it on the way, the thin first.
fn rain_at(p: vec2f, y: f32) -> f32 {
  let a = storm_map(p - told.fall.xy * y).a;
  if (a < 0.004 || told.fall.z <= 0.0) { return a; }
  let lost = told.fall.z * pow(clamp(1.0 - y / told.storm.x, 0.0, 1.0), 1.5);
  return pow(max(pow(a, 1.587) - lost / 120.0, 0.0), 0.63);
}
/// how much of the sun comes to a place in the rain: under the cloud from the side, past its tower, and through what else falls
fn sun_in_rain(p: vec2f, y: f32) -> f32 {
  let l = told.lamp.xyz; let up = max(l.y, 0.03);
  var shut = 0.0;
  for (var i = 0; i < 3; i++) { shut = max(shut, storm_map(p + l.xz / up * (told.storm.x + 300.0 + 2200.0 * f32(i) - y)).r); }
  if (shut > 0.3) { return 0.0; }
  var tau = 0.0; var u = 500.0;
  for (var i = 0; i < 4; i++) { let h = y + l.y * u; if (h > told.storm.x) { break; } tau += rain_at(p + l.xz * u, h) * u * 0.9; u *= 2.4; }
  return (1.0 - smoothstep(0.02, 0.3, shut)) * exp(-0.0052 * told.fall.w * 0.45 * tau);
}
// The rain under the storms, seen from outside: grey columns that stand where it rains, thick and thin side by side, and
// hang in the air where it does not come down. What falls about the eye itself is the drops' and the haze's to show.
fn shafts(d: vec3f, y0: f32, h2: f32, dither: f32) -> Deck {
  let none = Deck(vec4f(0), NONE);
  if (told.storm_at.w < 0.5 || told.storm.z < 0.5) { return none; }
  var r0 = 400.0; var r1 = REACH;
  let base = crossing(y0, d.y, h2, told.storm.x); let ground = crossing(y0, d.y, h2, 0.0);
  if (y0 < told.storm.x) { if (base > 0.0) { r1 = min(r1, base); } }
  else if (base > 0.0) { r0 = max(r0, base); }
  else { return none; }
  if (y0 > 0.0 && ground > 0.0) { r1 = min(r1, ground); }
  if (r1 <= r0) { return none; }
  // (from among it the near is haze; from the dry it stands there however near)
  let among = select(0.0, smoothstep(0.02, 0.12, rain_at(frame.eye.xz, max(y0, 0.0))), y0 < told.storm.x);
  let near = mix(vec2f(300, 900), vec2f(1500, 4500), among);
  let grow = pow(r1 / r0, 1.0 / 18.0) - 1.0; let toward = dot(d, told.lamp.xyz);
  // the drops throw most of the light on, and a wide glow stands round a low sun
  let sun = told.sun.rgb * told.way.z * (1.0 - 0.95 * told.sheet.z) * 0.16 * mix(1.0, min(lobe(toward, 0.72), 4.0), 0.7);
  var t = r0; var tau = 0.0; var far = 0.0; var thick = 0.0; var glow = vec3f(0); var creep = 0;
  for (var i = 0; i < 60; i++) {
    if (t >= r1) { break; }
    // long strides through dry air, short ones in the rain: a shaft is some hundreds of metres across
    let dt = min(select(t * grow, max(160.0, t * 0.03), creep > 0), r1 - t); let m = t + dt * dither;
    let p = frame.eye.xz + d.xz * m; let y = max(y0 + d.y * m + h2 * m * m, 0.0);
    let a = rain_at(p, y);
    if (a <= 0.004) { creep = max(creep - 1, 0); t += dt; continue; }
    // (the long one that found it goes back to where it set out)
    if (creep == 0) { creep = 10; continue; }
    creep = max(creep, 3);
    // It falls in bundles a kilometre or so across, and in finer strands; both slant as it does. Nearly all of it comes
    // down in a few of them: light falls between, and each stands before the others
    let q = p - told.fall.xy * y - wind;
    let bundle = smoothstep(0.36, 0.7, field(q / 11000.0).g) * (0.35 + 1.3 * smoothstep(0.3, 0.7, field(q.yx / 3100.0 + 0.4).g));
    let much = a * (0.08 + 1.3 * bundle);
    let s = 0.0024 * told.fall.w * much * smoothstep(near.x, near.y, m) * dt;
    let w = exp(-tau) * (1.0 - exp(-s));
    tau += s; far += m * w; thick += much * w;
    if (w > 0.004 && told.lamp.y > 0.0) { glow += w * sun * sun_in_rain(p, y); }
    if (told.flash.w > 0.0) { let f = (vec3f(p.x, y, p.y) - told.flash.xyz) * 0.001; glow += w * FLASH * told.flash.w * 2.0 / (1.0 + 1.3 * dot(f, f)); }
    if (tau > 4.0) { break; }
    t += dt;
  }
  let hide = 1.0 - exp(-tau);
  if (hide < 0.004) { return none; }
  let at = far / hide;
  // day comes to it from the side only: the more falls, the more cloud stands over it
  let c = told.sky.rgb * mix(0.55, 0.12, smoothstep(0.0, 0.55, thick / hide)) + told.bounce.rgb * 0.1;
  let keep = 1.0 - smoothstep(REACH * 0.7, REACH, at);
  return Deck(vec4f((c * hide + glow) * keep, hide * keep), at);
}

// what has been gathered along the ray: light, what still comes through, and how far it was
struct Sum { light: vec3f, through: f32, far: f32, much: f32, start: f32 }
// one deck in front of whatever comes after it
fn lay(s: ptr<function, Sum>, k: ptr<function, Deck>, now: f32) {
  if ((*k).at >= now) { return; }
  let c = (*k).c; let w = c.a * (*s).through;
  (*s).light += c.rgb * (*s).through; (*s).far += (*k).at * w; (*s).much += w;
  if ((*s).start < 0.0 && c.a > 0.02) { (*s).start = (*k).at; }
  (*s).through *= 1.0 - c.a;
  (*k).at = NONE;
}

@fragment fn fragment(@builtin(position) frag: vec4f) -> Out {
  var out: Out;
  wind = told.wind.xy;
#if AROUND
  // all round, and up from the horizon to straight overhead, the horizon with the more of the dots
  let uv = frag.xy / vec2f(256, 96);
  let over = uv.y * uv.y * 0.5 * PI; let turn = (uv.x * 2.0 - 1.0) * PI;
  let d = vec3f(cos(over) * cos(turn), sin(over), cos(over) * sin(turn));
  let steps = 28; let light_steps = 3;
#else
  let at = (floor(frag.xy) * 2.0 + told.offset.xy + 0.5) / told.offset.zw;
  let d = normalize(frame.ahead.xyz + (at.x * 2.0 - 1.0) * frame.right.xyz + (1.0 - at.y * 2.0) * frame.up.xyz);
  let steps = i32(told.count.y); let light_steps = i32(told.count.z);
#endif
  let heap = told.heap; let sheet = told.sheet; let storm = told.storm; let stormy = told.storm_at.w > 0.5; let broken = told.own.x;
  let sun = told.sun.rgb * told.way.z; let sky = told.sky.rgb;
  var lo = 1e9; var hi = -1e9;
  if (heap.z > 0.0) { lo = heap.x; hi = heap.y; }
  if (sheet.z > 0.0) { lo = min(lo, sheet.x); hi = max(hi, sheet.y); }
  let low_top = hi;   // above it only storms stand
  if (stormy) { lo = min(lo, storm.x); hi = max(hi, storm.y); }
  var marched = hi > lo;
  // the earth falls away: height along the ray is y + d.y t + h2 t^2
  let y0 = frame.eye.y - told.own.w; let h2 = dot(d.xz, d.xz) / EARTH2;
  var t0 = 0.0; var t1 = REACH;
  if (marched) {
    var c = y0 - hi; var q = d.y * d.y - 4.0 * h2 * c;
    if (c < 0.0) { t1 = min(t1, -2.0 * c / max(d.y + sqrt(q), 1e-7)); }
    else if (q <= 0.0 || d.y >= 0.0) { marched = false; }
    else { t0 = 2.0 * c / (-d.y + sqrt(q)); }
    c = y0 - lo; q = d.y * d.y - 4.0 * h2 * c;
    if (c < 0.0) { t0 = -2.0 * c / max(d.y + sqrt(q), 1e-7); }
    else if (d.y < 0.0 && q > 0.0) { t1 = min(t1, 2.0 * c / (-d.y + sqrt(q))); }
  }
  if (t0 >= t1 || t0 > REACH) { marched = false; }
  if (!marched) { t0 = 0.0; t1 = 0.0; }
  // Each step a fixed share longer than the last, so that `steps` of them would end at t1: metres by the eye, hundreds of
  // metres at the horizon. Longer through clear air, shorter in cloud (measured to where the low cloud ends: a storm above
  // it is all big shapes, and has its own stride)
  var t2 = t1;
  if (stormy && low_top > 0.0 && y0 < low_top) { let c = crossing(y0, d.y, h2, low_top); t2 = clamp(select(c, t1, c < 0.0), min(t0 + 3000.0, t1), t1); }
  let grow = pow((t2 + 400.0) / (t0 + 400.0), 1.0 / f32(steps)) - 1.0;
  let dither = fract(ign(frag.xy) + told.count.x * 0.61803399);
  // (over the whole of a stride through clear air, 1.8 below: over less, some depths are never looked at)
  var t = t0 + (t0 + 400.0) * grow * 1.8 * dither;

  let toward = dot(d, told.lamp.xyz);
  // Light turned once, and again and again inside the cloud: each time it goes deeper for the same loss and forgets more
  // of where it came from. Two lobes: water throws light on, and a little of it back
  let turns = 0.5 * vec4f(mix(min(lobe(toward, 0.8), 12.0), lobe(toward, -0.3), 0.3), mix(lobe(toward, 0.5), lobe(toward, -0.18), 0.3) * 0.55, mix(lobe(toward, 0.3), 1.0, 0.3) * 0.32, 0.2);
  // the thin decks are worked out once, and laid in when the march has come that far
  var rain = shafts(d, y0, h2, dither);
  var mid = Deck(vec4f(0), NONE); var high = Deck(vec4f(0), NONE);
  if (told.mid.z > 0.0) { mid = deck(told.mid, false, d, y0, h2, turns, dither); }
  if (told.high.z > 0.0) { high = deck(told.high, true, d, y0, h2, turns, dither); }
  var s = Sum(vec3f(0), 1.0, 0.0, 0.0, -1.0);
  var tau = 0.0; var found = 0; var leapt = 0.0; var creep = 0;
  let most = min(select(steps + steps / 2, steps * 2, stormy), 220);
  for (var i = 0; i < most; i++) {
    if (t >= t1) { break; }
    lay(&s, &rain, t); lay(&s, &mid, t); lay(&s, &high, t);
    var dt = (t + 400.0) * grow;
    let p = vec3f(frame.eye.x + d.x * t, y0 + d.y * t + h2 * t * t, frame.eye.z + d.z * t);
    let aloft = p.y > low_top;
    // (from up there too: what `steps` gives over the whole way would cut a tower ten kilometres off into bands)
    if (aloft) { let own = 160.0 + t * 0.011; dt = select(max(dt, own), own, y0 >= low_top); }
    else if (stormy && y0 >= low_top) { dt = min(dt, 250.0 + t * 0.018); }
    let b = body(p);
    if (b.x + b.y + b.w <= 0.0) {
      if (creep > 0) { creep--; t += dt * 0.5; continue; }
      leapt = select(0.0, dt * 1.9, aloft || (stormy && y0 >= low_top));
      t += dt * 1.8;
      continue;
    }
    // a long stride that ends in a storm may have gone past its edge
    if (leapt > 0.0) { t -= leapt * 0.7; leapt = 0.0; creep = 4; continue; }
    let tall = body_tall; let above = body_over;
    dt *= 0.6;
    blunt = dt * 0.8;
    let thick = density(p, b, select(select(0, 1, t < 20000.0), 2, t < 3500.0)); let hung = hangs;
    if (thick > 1e-5) {
      // How much cloud between here and the sun: near looks close together, the last far off. Each dot looks at its own
      // depths, or the few of them would show as steps. Every other one: that between is a few tens of metres on
      let looks = (found & 1) == 0;
      found++;
      if (looks) {
        tau = 0.0;
        var u = 0.0; var du = 30.0;
        for (var k = 0; k < light_steps; k++) {
          if (tau > 14.0) { break; }
          let l = p + told.lamp.xyz * (u + du * dither);
          let lb = body(l);
          if (lb.x + lb.y + lb.w > 0.0) { tau += density(l, lb, 0) * du; }
          u += du; du *= 2.0;
        }
        // a low sun comes the long way through a sheet, farther than those steps reach
        if (b.y > 0.0) { tau += 0.5 * sheet.w * sheet.z * smoothstep(0.0, 500.0, b.y) * max(0.0, sheet.y - p.y - told.lamp.y * u) / max(told.lamp.y, 0.05); }
      }
      // and through what a tower has above that: in its middle only, its flanks are lit from the side
      let core = smoothstep(720.0, 1000.0, b.x);
      let over_ = select(0.0, 0.12 * core * heap.w * max(0.0, tall * (1.0 - b.z) - 900.0), b.x > b.y && tall > 2500.0);
      let e = exp(-(tau + over_) * vec4f(1.0, 0.45, 0.2, 0.08));
      // light has not yet come round from the sides at a thin edge facing it (Schneider's "powder")
      let powder = 1.0 - 0.22 * exp(-tau * 2.0 - thick * 90.0) * clamp(0.5 - toward, 0.0, 1.0);
      let heaped = b.x + b.w >= b.y;
      let up = max(b.z, min(1.0, b.w * 2.0));
      // The sky's light comes from above and the sides and dies away inward; the ground's from below. What comes down
      // through a cloud goes as one over its depth: so thick ones are grey underneath, thin ones and rims bright
      let solid = smoothstep(0.0, 0.35, thick / max(select(sheet.w, heap.w, heaped), 1e-5));
      let down = 1.0 / (1.0 + select(mix(0.2, 0.42, broken), 0.2, heaped) * above * solid);
      // kilometres of storm overhead leave its base nearly black
      let gloom = select(1.0, mix(1.0, 0.14 + 0.86 * up, smoothstep(2000.0, 7000.0, tall) * core), heaped);
      // its floor is no lid: shelves and rags of it hang lower than the rest
      let shelf = select(1.0, mix(1.0, mix(0.4, 1.25, hung), 1.0 - smoothstep(0.05, 0.2, b.z)), tall > 2500.0);
      var c = sun * dot(turns, e) * powder + (sky * (0.2 + 0.85 * down) + sun * max(told.lamp.y, 0.0) * 0.2 * down) * gloom * shelf + told.bounce.rgb * (1.0 - up) * 0.5 * shelf;
      // lightning, spread out by the cloud it is in: bright within a kilometre, a glimmer at five
      if (told.flash.w > 0.0) { let q = (p - told.flash.xyz) * 0.001; c += FLASH * told.flash.w * 7.0 / (1.0 + 1.3 * dot(q, q)) * exp(-0.12 * length(q)); }
      let keep = exp(-thick * dt);
      let w = s.through * (1.0 - keep);
      s.light += c * w;
      s.far += t * w; s.much += w;
      if (s.start < 0.0) { s.start = t; }
      s.through *= keep;
      if (s.through < 0.025) { s.through = 0.0; break; }
    }
    t += dt;
  }
  lay(&s, &rain, 1e8); lay(&s, &mid, 1e8); lay(&s, &high, 1e8);
  if (s.much < 1e-4) { return out; }
  let mean = s.far / s.much;
  let hide = 1.0 - s.through;
  // The last of it before the edge of what is drawn goes into the horizon (the haze lies low: a ray that climbs is soon
  // out of it)
  let climb = max(abs(d.y) * mean / 3000.0, 0.01);
  let air = max(1.0 - exp(-mean * (1.0 - exp(-climb)) / climb / (told.way.w * 1000.0)), smoothstep(REACH * 0.6, REACH * 0.95, mean));
  out.light = vec4f(mix(s.light * hide / s.much, dome(d) * hide, air), hide);
#if !AROUND
  out.far = vec2f(mean, s.start) * 0.001;
#endif
  return out;
}
