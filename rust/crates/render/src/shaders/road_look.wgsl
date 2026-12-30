#include "stuff.wgsl"
#include "sward.wgsl"
#include "light.wgsl"
#include "puddles.wgsl"
#include "lot_look.wgsl"
// What a street is made of: `road_look`, from what is known of a dot to a surface. It is the shader place `road.look` of
// docs/dev/makers.md: it knows neither weather nor lamps nor shadow, and the ray tracer calls the same.
/// a dot of a street as its corners say it: `Way` of data.rs
struct Lay { at: vec3f, n: vec3f, road: vec4f, lane: vec4f, kind: vec4u }
/// How a place is kept, 0 spotless to 1 let go, as its corners say it: for a road and a lot in the fraction of `lane.z` (0.05 and nine tenths of it), for all else in `road.w`. A number of its own where they do not.
fn kept_of(v: Lay) -> f32 {
  let part = fract(v.lane.z);
  if (v.kind.x == 0u || v.kind.x == 8u) { if (part > 0.04 && part < 0.96) { return (part - 0.05) / 0.9; } }
  else if (v.road.w <= 1.0) { return v.road.w; }
  return 0.5 + (noise(v.at.xz * 0.031) - 0.5) * 0.9;
}
const LANE = 3.66;
var<private> tilt: vec2f = vec2f(0);
var<private> rough: f32 = 0.94;
var<private> metal: f32 = 0.0;
/// how far a dot lies in a rut, a gutter or a crack, 0 to 1, where water stays; and how much of it is paint
var<private> low: f32 = 0.0;
var<private> inked: f32 = 0.0;

/// the stone without its tile: two places of the same picture, chosen by a slow field
fn stone(w: vec2f, dx: vec2f, dy: vec2f, field: f32) -> vec4f {
  let l = field * 7.0; let i = floor(l);
  let a = textureSampleGrad(stone_map, repeated, w + sin(vec2f(3, 7) * i), dx, dy);
  let b = textureSampleGrad(stone_map, repeated, w + sin(vec2f(3, 7) * (i + 1.0)), dx, dy);
  return mix(a, b, smoothstep(0.25, 0.75, l - i - 0.12 * (a.g - b.g)));
}
struct Dot { w: vec2f, px: f32, ps: f32, pl: f32, pa: f32, m1: vec4f, m2: vec4f, st: vec4f, near: f32 }

/// The verge that has grown over an edge: earth, what the wind and the ploughs left, and tufts of whatever grows beside it. `d`: m in from the edge; `reach`: how far in it comes at most.
fn overgrown(c: vec3f, v: Lay, d: Dot, edge: f32, reach: f32) -> vec3f {
  let there = 1.0 - smoothstep(0.17, 0.25, seen_as(d.px));
  if (edge > reach || there <= 0.0) { return c; }
  // in tongues, long ones and short ones, frayed by every tuft
  let q = textureSampleGrad(wear_map, repeated, d.w * 0.83, vec2f(d.px * 0.83, 0), vec2f(0, d.px * 0.83));
  let far = reach * clamp(0.05 + 0.75 * smoothstep(0.38, 0.95, d.m2.g * 0.6 + d.m2.r * 0.4) + 0.5 * (q.g - 0.42) + 0.35 * (q.a - 0.5), 0.0, 1.0);
  // (and where it reaches nowhere there is not even a seam of it)
  let in_ = within(edge - far, max(d.px, 0.03)) * there * smoothstep(0.0, 0.08, reach);
  if (in_ <= 0.0) { return c; }
  let earth = mix(vec3f(0.115, 0.094, 0.068), vec3f(0.17, 0.15, 0.12), d.st.g) * (0.55 + 0.9 * d.st.r);
  var turf = painted(v.at, vec2f(d.px, 0), vec2f(0, d.px), 0.07); turf = vec4f(turf.rgb * mix(0.55, 1.0, smoothstep(2.0, 17.0, distance(frame.eye.xyz, v.at))), turf.a);
  let green = within(edge - far * (0.3 + 1.0 * q.r) + 0.01, 0.05) * smoothstep(0.1, 0.6, turf.a);
  rough = mix(rough, 1.0, in_); 
  return mix(c, mix(earth, turf.rgb, green * 0.9), in_ * (0.72 + 0.28 * green));
}

fn asphalt(v: Lay, d: Dot) -> vec3f {
  let lat = v.road.x; let s = v.road.y; let seed = v.lane.y; let open = v.lane.w;
  let code = u32(floor(v.lane.z + 0.01)); let two = (code & 1u) == 1u; let kerbed = code >= 2u;
  let how = vec3f(v.kind.yzw) / 255.0;
  let age = how.x; let st = d.st; let m1 = d.m1; let m2 = d.m2; let px = d.px;
  let edge = min(v.road.z, v.road.w);
  // where it opens into another street, how far the joint with that one's asphalt is: 64 m are added to it there
  let mouth = min(select(9.0, v.road.z - 64.0, v.road.z > 63.5), select(9.0, v.road.w - 64.0, v.road.w > 63.5));
  // across the lanes from the left, and how wide they are: `road.zw` say how far the edge is, which is not the same where a street comes in
  let across = lat + select(0.3, v.lane.x * 0.5 + 0.3, two); let width = v.lane.x + 0.6;
  // the travelled lanes, and where in one this is
  let side = select(min(lat, v.lane.x - lat), v.lane.x * 0.5 - abs(lat), two);
  let x = lat - floor(lat / LANE) * LANE - LANE * 0.5;
  let in_lane = smoothstep(-0.35, 0.35, side) * open;
  // (nobody drives a rule: the tracks wander)
  let sway = (textureSampleGrad(wear_map, repeated, vec2f(s / 90.0, seed * 3.0), vec2f(d.ps / 90.0, 0), vec2f(0)).r - 0.5) * 0.5;
  let wheel = exp(-pow((abs(x + sway) - 0.86) / 0.3, 2.0)) * in_lane;
  // stretched along the road: how hard this stretch was worn, and the long streaks of what drips and drags
  let drag = textureSampleGrad(wear_map, repeated, vec2f(lat / 9.0 + seed * 7.0, s / 70.0), vec2f(d.pl / 9.0, 0), vec2f(0, d.ps / 70.0)).g;
  let streak = textureSampleGrad(wear_map, repeated, vec2f(lat / 3.1 + seed * 5.0, s / 46.0), vec2f(d.pl / 3.1, 0), vec2f(0, d.ps / 46.0));
  let drip = exp(-pow((x + sway) / 0.36, 2.0)) * in_lane;
  let oil = drip * smoothstep(0.2, 0.75, drag * 0.6 + streak.r * 0.4);
  let grit = amount(GRIT); let worse = neglect();

  // stone standing out of binder: a new mat is all binder, and age strips it off
  let binder = vec3f(mix(0.032, 0.07, age));
  var chip = mix(vec3f(0.07), vec3f(0.178, 0.171, 0.158), age) * (0.62 + 0.8 * st.r);
  chip *= mix(vec3f(0.95, 0.99, 1.05), vec3f(1.08, 1.0, 0.9), st.r);
  var c = mix(binder, chip, clamp(st.g * mix(0.22, 1.15, age), 0.0, 1.0));
  var relief = mix(0.45, 0.95, age);
  // large clouds of older and newer sun, loads of the plant, and rain dried off
  c *= 1.0 + (m1.r - 0.5) * 0.28 + (m2.g - 0.5) * 0.2 + (streak.g - 0.5) * 0.12 * in_lane;
  // tyres polish the stone and pump the fines out: paler and smoother on an old mat, darker on a new
  c *= 1.0 + wheel * mix(-0.10, 0.13, smoothstep(0.2, 0.6, age)) * (0.6 + 0.6 * drag);
  relief *= 1.0 - 0.5 * wheel;
  c *= 1.0 - 0.24 * oil;
  // drops of it, where they stand and wait or shake over a joint
  if (drip > 0.15 && px < 0.12) {
    let q = textureSampleGrad(wear_map, repeated, d.w * 0.29, vec2f(px * 0.29, 0), vec2f(0, px * 0.29));
    c *= 1.0 - 0.3 * smoothstep(0.71, 0.75, q.g * 0.5 + m2.a * 0.15 + 0.3 * drip * (0.3 + 0.7 * drag)) * open * (1.0 - smoothstep(0.03, 0.12, px));
  }
  rough = 0.94 - 0.08 * wheel - 0.10 * oil;
  low = 0.5 * wheel * (1.0 - smoothstep(0.05, 0.3, px));
  // rubber laid by somebody in a hurry: two dark bands for some metres, now and then
  if (open > 0.5 && px < 0.5) {
    let cs = floor(s / 97.0); let h = hash2(vec2f(cs, floor(seed * 997.0) + 19.0));
    if (h.x < 0.45) {
      let start = (cs + h.y * 0.7) * 97.0; let on = smoothstep(0.0, 1.5, s - start) * (1.0 - smoothstep(4.0, 9.0 + 14.0 * h.x, s - start));
      let lane = (floor(h.y * 97.0) % max(1.0, floor(v.lane.x / LANE + 0.5)) + 0.5) * LANE - select(0.0, v.lane.x * 0.5, two);
      let away = lat - lane - (h.x - 0.22) * 0.05 * (s - start);
      let band = max(within(abs(away - 0.74) - 0.095, max(d.pl, 0.03)), within(abs(away + 0.74) - 0.095, max(d.pl, 0.03)));
      c *= 1.0 - 0.5 * on * band * (0.5 + 0.5 * streak.a) * (0.6 + 0.4 * st.g);
    }
  }
  // the unswept edge: grit and dust where nothing drives, sand in tongues and last year's leaves
  let dust = 1.0 - smoothstep(0.05, 1.1 + 1.1 * grit, edge + (m2.g - 0.5) * (1.1 + 0.6 * grit));
  c = mix(c, vec3f(0.135, 0.124, 0.104) * (0.7 + 0.6 * st.r), dust * 0.62 * open);
  let tongue = smoothstep(0.72 - 0.34 * grit, 0.98 - 0.2 * grit, m2.r * 0.6 + m1.a * 0.12 + 0.38 * (1.0 - smoothstep(0.0, 0.5 + 0.9 * grit, edge)));
  let lies = tongue * (1.0 - smoothstep(0.35, 1.5 + grit, edge)) * grit * open;
  c = mix(c, mix(vec3f(0.175, 0.15, 0.112), vec3f(0.085, 0.06, 0.038), smoothstep(0.5, 0.75, m2.g)) * (0.75 + 0.5 * st.r), lies * 0.85);
  rough = mix(rough, 1.0, lies);
  let own = floor(seed * 997.0); let pp = max(d.ps, d.pl);
  var tar = 0.0; var hole = 0.0;
  // (what goes out with the distance goes slowly)
  let fine = 1.0 - smoothstep(0.38, 0.6, seen_as(px));
  if (fine > 0.0) {
    // patches: a cut squared to the lanes and filled, or a skin half a lane wide; their edges are raked, sealed, and open again
    for (var k = 0; k < 2; k++) {
      let small = k == 0;
      let pitch = select(61.0, 23.0, small);
      let so = s + pitch * (0.5 * f32(k) + seed);
      let cs = floor(so / pitch);
      let h = hash2(vec2f(cs, own + f32(k) * 13.0));
      if (h.x < how.y * select(0.4, 0.6, small) && open > 0.5) {
        let g = hash2(vec2f(cs + 7.7, own)); let f = hash2(vec2f(cs + 3.1, own + 5.0));
        let b = select(vec2f(1.0 + 0.7 * f.x, 3.0 + 13.0 * g.y), vec2f(0.4 + 0.7 * g.x, 0.6 + 1.9 * g.y), small);
        let at = select((floor(h.y * max(1.0, width / LANE)) + 0.5) * LANE + (f.y - 0.5) * 0.9, (h.y * 0.8 + 0.1) * width, small);
        var q = vec2f(across - at, so - (cs + 0.5) * pitch); q.x += q.y * (f.x - 0.5) * 0.06;
        let sd = box(q, b) + (m2.r - 0.5) * 0.16 + (m2.a - 0.5) * 0.06;
        let in_ = within(sd, pp) * fine;
        // its own mix: finer or coarser, new and black or as grey as the rest with only its rim to be seen
        let fresh = mix(0.55, 1.12, g.x);
        c = mix(c, mix(c, vec3f(dot(c, vec3f(0.33))) * (0.9 + 0.2 * m1.g), 0.5) * fresh, in_);
        relief *= 1.0 - 0.35 * in_ * step(0.5, f.y);
        // settled: a hand of shade and dirt inside the rim
        c *= 1.0 - 0.18 * in_ * (1.0 - smoothstep(0.0, 0.25, -sd));
        low = max(low, 0.6 * in_ * step(0.6, f.x));
        if (f.y > 0.35) { tar = max(tar, line(sd, 0.018 + 0.03 * m2.a, pp) * smoothstep(0.25, 0.5, m2.g + 0.25)); } else { hole = max(hole, line(sd, 0.006, pp) * smoothstep(0.4, 0.6, m2.a)); }
      }
    }
    // Cracks across it. Frost opens one every ten metres or so; some stop half way, and most roads had theirs poured with tar once
    let poured_ = hash(vec2f(own, 3.0)) > 0.4;
    for (var k = 0; k < 2; k++) {
      let far = select(6.7, 11.0, k == 0); let so = s + f32(k) * 3.3;
      let ct = floor(so / far); let hc = hash2(vec2f(ct, own + 41.0 + f32(k) * 7.0));
      let n = textureSampleGrad(wear_map, repeated, vec2f(lat / 11.0, seed * 5.0 + ct * 0.137), vec2f(d.pl / 11.0, 0), vec2f(0));
      let dt = so - (ct + 0.25 + 0.5 * hc.x) * far - (n.r - 0.5) * 1.1 - (m2.r - 0.5) * 0.22 - (m2.a - 0.5) * 0.05;
      let there = step(hc.y, how.z * (0.45 + 0.6 * age) * select(0.6, 1.0, k == 0) + 0.3 * worse);
      // (from one side, as far as it got)
      let got = select(1.0, smoothstep(0.0, 0.4, (fract(hc.y * 37.0) * 1.4 + 0.2) * width - select(across, width - across, hc.x > 0.5)), hc.x < 0.7);
      if (poured_ && k == 0) { tar = max(tar, there * got * line(dt, 0.009 + 0.017 * m2.a, d.ps) * smoothstep(0.12, 0.3, m2.r + 0.12)); }
      // some way along it splits, and the arm runs out
      let arm = (across - (0.15 + 0.5 * hc.x) * width) * select(-1.0, 1.0, hc.x > 0.35); let long = 1.2 + 3.0 * fract(hc.y * 91.0);
      let split = line(dt - arm * (0.35 + 0.5 * hc.y) - (m2.g - 0.5) * 0.2, 0.002 + 0.004 * m2.a, d.ps) * step(0.0, arm) * (1.0 - smoothstep(long * 0.7, long, arm));
      hole = max(hole, there * split);
      hole = max(hole, there * got * line(dt, 0.002 + 0.007 * n.g * age, d.ps) * select(1.0, 0.75, poured_));
    }
    // the paver's seam at every lane line, opening with age, and the one a wheel's width off the edge
    let w1 = textureSampleGrad(wear_map, repeated, vec2f(s / 23.0, seed), vec2f(d.ps / 23.0, 0), vec2f(0)); 
    let ds = lat - floor(lat / LANE + 0.5) * LANE - 0.27 - (w1.a - 0.5) * 0.09;
    let seam = line(ds, 0.003 + 0.012 * age * m2.a, d.pl) * step(0.4, edge) * smoothstep(0.3, 0.7, age) * open;
    hole = max(hole, seam * smoothstep(0.3, 0.6, w1.g));
    if (poured_) { tar = max(tar, line(ds, 0.008 + 0.014 * m2.a, d.pl) * step(0.4, edge) * smoothstep(0.35, 0.6, age) * open * smoothstep(0.50, 0.56, w1.r)); }
    let da = edge - 0.75 - (w1.r - 0.5) * 1.1 - (m2.a - 0.5) * 0.06;
    let along = line(da, 0.003 + 0.009 * m2.g, d.pl) * open * smoothstep(0.45, 0.62, w1.g + 0.3 * (how.z - 0.5));
    if (poured_) { tar = max(tar, line(da, 0.009 + 0.016 * m2.a, d.pl) * open * smoothstep(0.55, 0.62, w1.g + 0.25 * (how.z - 0.5))); }
    hole = max(hole, along);
    // One street was paved after the other: the joint was cut by eye and sealed, and has opened here and there since; along it the mat is loose and dirt stays.
    if (mouth < 1.0) {
      let dm = mouth - 0.16 - (m2.r - 0.5) * 0.2 - (m2.a - 0.5) * 0.05;
      c *= 1.0 - 0.2 * (1.0 - smoothstep(0.0, 0.3, abs(dm + 0.05))) * (0.4 + 0.9 * m2.g);
      tar = max(tar, line(dm, 0.02 + 0.035 * m2.a, pp) * smoothstep(0.3, 0.45, m2.g + 0.15 * st.r)); hole = max(hole, line(dm - 0.012, 0.003 + 0.006 * m2.g, pp) * smoothstep(0.45, 0.6, m2.r));
    }
    // manholes and valve boxes: a cast cover in its ring, in a collar of newer asphalt
    let cm = floor(s / 57.0); let hm = hash2(vec2f(cm, own + 73.0));
    if (hm.x < 0.62 && open > 0.5) {
      let q = vec2f(across - (hm.y * 0.5 + 0.25) * width, s - (cm + 0.5) * 57.0);
      let small = hm.x > 0.42; let size = select(0.31, 0.105, small);
      let r = length(q); let lid = within(r - size, pp) * fine;
      let collar = within(select(r - size * 1.7, box(q, vec2f(0.56 + 0.1 * m2.a)), hm.x < 0.2) + (m2.a - 0.5) * 0.05, pp) * fine;
      c = mix(c, c * mix(0.58, 0.85, hm.y), collar);
      let lug = abs(fract(q * 14.0) - 0.5);
      let lugs = (1.0 - smoothstep(0.004, 0.02, pp)) * smoothstep(0.22, 0.3, max(lug.x, lug.y));
      // polished on top by wheels, rust and dirt between
      c = mix(c, mix(vec3f(0.105, 0.098, 0.09), vec3f(0.05, 0.036, 0.026), lugs * 0.9) * (0.8 + 0.4 * m2.g), lid);
      rough = mix(rough, mix(0.42, 0.9, lugs), lid); metal = 0.6 * lid * (1.0 - lugs); relief *= 1.0 - lid;
      tar *= 1.0 - lid; hole = max(hole * (1.0 - lid), line(r - size - 0.012, 0.009, pp));
      c = mix(c, vec3f(0.07, 0.062, 0.054), line(r - size - 0.04, 0.02, pp) * 0.7 * fine);
    }
    // the net that spreads through an old mat, first where the wheels go and where the edge gives
    let net = smoothstep(0.62, 0.86, m1.g + 0.2 * wheel + 0.18 * (1.0 - smoothstep(0.3, 1.4, edge)) * open + 0.25 * (how.z * age - 0.5) + 0.2 * worse);
    hole = max(hole, line((m2.b - 0.006) * 0.55, 0.0028, px * 0.8) * net);
    // (dirt washes into a crack, and its lips crumble: it is wider and paler round than it is deep)
    c = mix(c, c * vec3f(0.72, 0.68, 0.62), clamp(net * fine * 0.35 * (1.0 - smoothstep(0.0, 0.06, m2.b)), 0.0, 1.0));
    // A lot is one large mat. It breaks along the seams of fields, but not all round them: a crack sets out, thins and ends; some lots have hardly any, and somebody went over the wide ones with a tar kettle
    if (v.lane.x == 0.0 && open == 0.0) {
      let much = clamp(0.75 * hash(vec2f(own, 29.0)) + 0.5 * (kept - 0.35), 0.0, 1.0);
      let runs = noise(v.road.xy * 0.19 + 3.0) * 0.6 + noise(v.road.xy * 0.63) * 0.4;
      let life = smoothstep(0.0, 0.2, runs - mix(0.74, 0.42, much));
      let far = (m2.b - 0.003) * 0.55;
      if (poured_) { tar = max(tar, line(far, (0.004 + 0.014 * m2.a) * life, px) * smoothstep(0.45, 0.7, life)); }
      hole = max(hole, line(far, (0.001 + 0.005 * m2.g) * life, px) * smoothstep(0.0, 0.15, life) * 0.85);
    }
    c = mix(c, vec3f(0.021, 0.021, 0.022) * (1.0 + 0.8 * m2.a), tar * 0.86);
    rough = mix(rough, 0.6, tar); relief *= 1.0 - 0.75 * tar;
    c = mix(c, vec3f(0.017, 0.015, 0.013), hole * 0.9);
    // and once nobody pours them any more things grow in them, but not where wheels go
    if (worse > 0.0) {
      let sown = line((m2.b - 0.01) * 0.55, 0.004 + 0.03 * worse * m2.a, px * 0.8) * net * smoothstep(0.62 - 0.3 * worse, 0.8 - 0.25 * worse, m2.g * 0.7 + m2.a * 0.3) * (1.0 - 0.9 * wheel) * worse;
      c = mix(c, mix(vec3f(0.034, 0.058, 0.015), vec3f(0.1, 0.112, 0.04), m2.a) * (0.6 + 0.8 * st.r), sown * 0.85); rough = mix(rough, 1.0, sown);
    }
    low = max(low, hole);
  }
  tilt = (st.ba - 0.5) * relief * d.near;

  // the paint: from close by it is worn off the tops of the stones, and from afar it is its share of a dot
  let lanes = floor(v.lane.x / LANE + 0.5); let pl = d.pl;
  // (whoever painted it held the machine by hand)
  let hand = lat + (textureSampleGrad(wear_map, repeated, vec2f(s / 37.0, seed * 9.0), vec2f(d.ps / 37.0, 0), vec2f(0)).g - 0.5) * 0.06 + (m2.a - 0.5) * 0.012;
  var white = 0.0; var yellow = 0.0;
  if (two) {
    let l = v.lane.x * 0.5;
    if (!kerbed) { white += line(abs(hand) - l + 0.075, 0.075, pl); }
    yellow = line(abs(hand) - 0.11, 0.052, pl);
  } else if (!kerbed) { white += line(hand - v.lane.x + 0.075, 0.075, pl); yellow = line(hand - 0.075, 0.075, pl); }
  // the dashes between lanes, three metres in twelve: from afar the mean of them
  let dash = mix(step(s - floor(s / 12.0) * 12.0, 3.0), 0.25, smoothstep(1.0, 4.0, d.ps));
  let each = select(lanes, floor(lanes * 0.5), two);
  let at = select(hand, abs(hand), two);
  if (each > 1.5) { white += dash * line(at - clamp(floor(at / LANE + 0.5), 1.0, each - 1.0) * LANE, 0.075, pl); }
  let ink = min(1.0, white + yellow) * open;
  if (ink > 0.0) {
    c = laid_on(c, d, select(vec3f(0.56, 0.56, 0.535), vec3f(0.56, 0.33, 0.045), yellow > white), ink, max(wheel, oil * 0.5), max(hole, tar * 0.8), worse);
  }
  if (!kerbed && open > 0.0) {
    // the last of it has broken away in bites, and what lies beside it has come in over it
    let bite = 0.02 + 0.30 * smoothstep(0.45, 0.9, m2.g * 0.65 + m2.a * 0.35) * smoothstep(0.2, 0.6, age);
    let gone = within(edge - bite, max(px, 0.012)) * open;
    c = mix(c, mix(vec3f(0.125, 0.108, 0.084), vec3f(0.19, 0.18, 0.165), st.g) * (0.5 + 1.0 * st.r), gone * 0.9);
    c *= 1.0 - 0.35 * line(edge - bite - 0.012, 0.012, max(px, 0.01)) * open;
    inked *= 1.0 - gone;
    c = overgrown(c, v, d, edge, 0.34 * open);
  }
  // a lot, whose corners give no width and no lanes
  if (v.lane.x == 0.0 && v.lane.w == 0.0) { c = lot_worn(c, v, d); }
  return c;
}
/// Paint on a mat: thick in its middle, thin over the stones' tops, gone where tyres cross it, broken where the road broke after it, and dirty.
/// `lost`: how much more of it is gone for want of care; nothing where whoever asks has worn it by that already
fn laid_on(c: vec3f, d: Dot, tone: vec3f, ink: f32, worn_: f32, broken: f32, lost: f32) -> vec3f {
  let gone = 0.14 + 0.3 * lost + 0.52 * smoothstep(0.35, 0.95, d.m1.g * 0.55 + d.m2.r * 0.3 + 0.22 * worn_);
  let bare = smoothstep(1.02 - gone, 1.12 - gone, d.st.g * 0.5 + d.m2.a * 0.32 + d.m2.g * 0.28);
  let much = ink * (1.0 - bare * 0.92) * (1.0 - 0.85 * broken);
  let grime = mix(vec3f(1), vec3f(0.66, 0.63, 0.57), clamp(0.25 + 0.7 * (d.m2.g - 0.3) + 0.35 * worn_, 0.0, 1.0));
  inked = much; rough = mix(rough, 0.72, much); low *= 1.0 - much;
  return mix(c, tone * grime * (0.78 + 0.2 * d.m1.r + 0.14 * (d.st.r - 0.5)), much);
}
/// The earth at the side of a walk, which stands a little over its lawn: bare and crumbled against the slab, and grown over from the lawn's side, here all the way up and there not at all. `t`: 0 at the slab to 1 deep in the ground, of which the upper third is seen
fn shoulder(v: Lay, d: Dot, t: f32, fine: vec4f) -> vec3f {
  let earth = mix(vec3f(0.092, 0.073, 0.05), vec3f(0.14, 0.118, 0.088), d.st.g) * (0.5 + 0.8 * d.st.r) * (0.6 + 0.4 * smoothstep(0.0, 0.2, t));
  var turf = painted(v.at, vec2f(d.px, 0), vec2f(0, d.px), 0.05); turf = vec4f(turf.rgb * mix(0.55, 1.0, smoothstep(2.0, 17.0, distance(frame.eye.xyz, v.at))), turf.a);
  let green = smoothstep(0.34, 0.5, t * 1.8 + 0.6 * d.m2.g + 0.5 * (fine.r - 0.5) - 0.1);
  rough = 0.97; return mix(earth, mix(frame.sward.rgb * (0.45 + 0.5 * fine.g), turf.rgb, smoothstep(0.1, 0.5, turf.a)) * 0.9, green);
}
/// Concrete that was poured: a walk's flags, five feet long, a kerb with its gutter in ten foot lengths, or a drive. Every one of them was floated, broomed and cured on another day, and has sunk or been heaved a little since.
fn poured(v: Lay, d: Dot, what: u32) -> vec3f {
  let uv = v.road.xy; let m1 = d.m1; let m2 = d.m2; let kerb = what == 3u;
  var size = array(vec2f(1e3, 1.524), vec2f(2.7, 3.0), vec2f(1e3, 1.524), vec2f(1e3, 3.05), vec2f(1e3))[what];
  // A walk is one slab wide, and about as long as that. (Its middle is 0: from there half a slab goes each way.) Only what is wider than three metres has a joint along it, and then as many as it takes, all alike.
  var begin = vec2f(0.5, 0.0);
  if (what == 2u && v.lane.x > 0.0) {
    let wide = 2.0 * v.lane.x; size.y = clamp(wide, 1.22, 1.83);
    if (wide > 100.0) { size = vec2f(1.524); begin.x = 0.0; } else if (wide > 3.0) { let n = floor(wide / 1.524 + 0.5); size = vec2f(wide / n, 1.524); begin.x = 0.5 * n; }
  } else if (what == 1u) { begin.x = 0.0; }
  let g = uv / size + begin; let id = floor(g); let h = hash2(id + 17.0 * f32(what) + floor(v.lane.y * 91.0));
  // (a joint is tooled by eye)
  let e = (0.5 - abs(fract(g) - 0.5)) * size;
  let first = fract(g.y) < 0.5;
  // one flag in nine was replaced and is still pale, one in twelve has gone dark
  let tone = select(select(0.84 + 0.26 * h.x, 0.68, h.y < 0.08), 1.2, h.y > 0.89);
  var c = mix(vec3f(0.29, 0.281, 0.262), vec3f(0.31, 0.288, 0.252), hash(id + 3.0)) * tone * (1.0 + (m1.r - 0.5) * 0.3 + (m2.g - 0.5) * 0.26);
  if (kerb) { c *= 0.82; }
  // blotches the size of a hand to a table: what was wet longest, what dripped, what was dropped
  c *= 1.0 - 0.26 * smoothstep(0.6, 0.86, m1.g) - 0.2 * smoothstep(0.56, 0.8, m2.r);
  let speck = 1.0 - smoothstep(0.003, 0.012, d.px);
  let fine = textureSampleGrad(wear_map, repeated, d.w * 1.5, vec2f(d.px * 1.5, 0), vec2f(0, d.px * 1.5));
  let broom = sin(uv.y * 1250.0 + 9.0 * m2.a + 3.0 * fine.r) * (1.0 - smoothstep(0.0012, 0.0025, d.ps)) * select(smoothstep(0.05, 0.065, min(e.x, e.y)), 0.0, kerb);
  c *= 1.0 + d.near * (0.05 * broom + 0.26 * (fine.a - 0.5));
  // the skin is off in places and the pebbles look out
  let bare = smoothstep(0.62, 0.8, m2.r * 0.55 + m1.a * 0.15 + 0.3 * fine.g) * speck;
  c = mix(c, c * mix(0.62, 1.28, d.st.r), bare * 0.7 * d.st.g);
  // it leans its own way: neighbours never take the light alike
  tilt = (vec2f(h.x, fract(h.x * 7.3)) - 0.5) * select(0.055, 0.02, kerb) + vec2f(0, 0.05 * broom * d.near) + (d.st.ba - 0.5) * 0.5 * bare * d.near;
  let up = v.n.y > 0.8;
  // the joint: a groove with a smooth border and rounded lips, one side a finger higher than the other
  let lip = (hash(id + 11.0) - 0.5) * 2.0;
  let border = line(e.y, 0.05, d.ps);
  c *= 1.0 + 0.10 * (border - line(e.y, 0.012, d.ps));
  tilt.y += select(-1.0, 1.0, first) * -0.10 * line(e.y - 0.009, 0.007, d.ps) * d.near;
  c *= 1.0 - 0.22 * max(0.0, lip) * line(e.y - 0.014, 0.022, d.ps) * select(0.0, 1.0, first);
  var gap = max(line(e.y, 0.006, d.ps), line(e.x, 0.006, d.pl));
  // a corner that broke off, and the cracks that run through a flag from there
  let split = step(0.74, hash(id + 5.0));
  gap = max(gap, line((m2.b - 0.005) * 0.4, 0.0016 + 0.002 * m2.a, d.px) * split);
  if (!kerb) {
    let run = (fract(g.y) - 0.5) * size.y + uv.x * (h.x - 0.5) * 1.4 + (fine.r - 0.5) * 0.10 + (m2.r - 0.5) * 0.5;
    gap = max(gap, line(run, 0.0025, max(d.ps, d.pl)) * step(0.8, h.y));
  }
  c = mix(c, vec3f(0.05, 0.046, 0.039), 0.85 * gap); low = gap;
  // what years of not being swept leave: the damp's black bloom, sand in the pan, and what roots in the joints
  let stains = amount(STAINS); let grit = amount(GRIT); let joints = amount(JOINTS);
  c = mix(c, c * vec3f(0.4, 0.39, 0.335), smoothstep(0.56 - 0.3 * stains, 0.88 - 0.26 * stains, m1.g * 0.55 + m2.r * 0.38 + 0.07 * fine.g) * (0.3 + 0.6 * stains) * select(1.0, 0.55 + 0.45 * neglect(), kerb));
  c *= mix(vec3f(1), vec3f(0.76, 0.735, 0.67), stains) * (1.0 + 0.22 * stains * (m2.a - 0.5));
  if (kerb) { c = kerbstone(c, v, d, fine, e, grit); }
  let lies = smoothstep(0.76 - 0.34 * grit, 0.96 - 0.28 * grit, m2.g * 0.6 + m1.r * 0.4) * select(1.0, 0.0, kerb);
  c = mix(c, mix(vec3f(0.17, 0.142, 0.104), vec3f(0.082, 0.056, 0.034), smoothstep(0.45, 0.7, m2.r)), lies * min(1.0, grit * 1.3) * 0.45);
  let sprout = smoothstep(0.68 - 0.34 * joints, 0.8 - 0.28 * joints, m2.g * 0.45 + m1.g * 0.25 + 0.3 * m1.b);
  // (moss keeps to the groove; it comes out in pads and is trodden off between them)
  let pads = smoothstep(0.42, 0.62, 0.5 * m2.a + 0.3 * fine.r + 0.2 * noise(uv * 5.3 + 3.0)); let creep = (fine.g - 0.5) * 0.02 + (m2.a - 0.5) * 0.012;
  let root = max(line(e.y + creep, 0.004 + (0.006 + 0.026 * joints) * pads, d.ps), line(e.x + creep, 0.004 + 0.012 * pads, d.pl)) * sprout * (0.25 + 0.75 * pads) * select(1.0, 0.4, kerb);
  c = mix(c, mix(vec3f(0.034, 0.042, 0.02), vec3f(0.085, 0.088, 0.046), fine.a), root * 0.7);
  if (what == 1u) {
    // where the engine stands, two metres apart up the drive, and the two tracks it comes and goes by
    let b = uv.y / 5.2; let bh = hash2(vec2f(floor(b), v.lane.y * 71.0));
    let r = length(vec2f(uv.x - (bh.x - 0.5) * 1.1, (fract(b) - 0.3 - 0.4 * bh.y) * 5.2)) + (m2.r - 0.5) * 0.4;
    c = mix(c, vec3f(0.026, 0.024, 0.022), (1.0 - smoothstep(0.1, 0.24 + 0.3 * bh.y, r)) * stains * 0.75);
    c *= 1.0 - 0.2 * stains * within(abs(abs(uv.x) - 0.78) - 0.14, 0.16) * (0.5 + m1.r * 0.5);
  }
  if (what == 2u) {
    // trodden gum, black by now, more of it where more feet go
    let q = uv * 3.1; let k = floor(q); let gh = hash2(k + floor(v.lane.y * 31.0)); let gr = length(fract(q) - 0.25 - 0.5 * gh) / 3.1;
    c = mix(c, vec3f(0.06, 0.057, 0.052), 0.55 * within(gr - 0.013 - 0.012 * gh.x, max(d.px, 0.004)) * step(0.93, hash(k + 9.0)) * (1.0 - smoothstep(0.02, 0.06, d.px)));
  }
  rough = mix(0.92, 0.8, border * 0.5);
  // (its side is in the earth; and at a ramp there is no verge: `lane.z`)
  if (!kerb && !up) { c = mix(shoulder(v, d, (abs(uv.x) - v.lane.x) / 0.1, fine), c * 0.55, step(0.5, v.lane.z)); }
  else if (!kerb && v.lane.x > 0.3) { c = overgrown(c, v, d, v.lane.x - abs(uv.x), select(0.15, 0.12, what == 1u) * (1.0 - v.lane.z)); }
  return c;
}
/// What a street does to its kerb. `uv.x` goes over it: 0 to 0.4 the pan, then up the face, over the nose at 0.4 and its height, the top, and down behind.
fn kerbstone(c0: vec3f, v: Lay, d: Dot, fine: vec4f, e: vec2f, grit: f32) -> vec3f {
  var c = c0; let u = v.road.x; let s = v.road.y; let h = max(v.lane.x, 0.02); let m2 = d.m2; let pl = d.pl;
  let up = u - 0.4; let nose = up - h; let face = step(0.0, up) * step(nose, 0.0); let worse = neglect();
  // broken bits along the nose, where a plough or a rim caught it: pale and rough while they are new
  let bite = smoothstep(0.62 - 0.14 * worse, 0.72 - 0.12 * worse, m2.r * 0.5 + fine.g * 0.35 + 0.15 * m2.a) * within(abs(nose) - 0.012 - (0.03 + 0.03 * worse) * fine.r, max(pl, 0.004));
  c = mix(c, mix(vec3f(0.24, 0.225, 0.2), vec3f(0.36, 0.34, 0.31), d.st.r) * (0.55 + 0.6 * d.st.g), bite * step(0.05, h));
  c *= 1.0 - 0.45 * bite * step(nose, -0.01);
  tilt += (d.st.ba - 0.5) * bite * d.near;
  // black along the face where tyres rub it, in lengths, and a grey polish over the nose
  let rub = smoothstep(0.42, 0.72, textureSampleGrad(wear_map, repeated, vec2f(s / 17.0, v.lane.y * 3.0), vec2f(d.ps / 17.0, 0), vec2f(0)).r);
  let drawn = textureSampleGrad(wear_map, repeated, vec2f(up * 1.7 + v.lane.y, s / 2.6), vec2f(pl * 1.7, 0), vec2f(0, d.ps / 2.6)).a;
  c = mix(c, vec3f(0.035, 0.033, 0.031), face * rub * smoothstep(0.35, 0.75, drawn + 0.12) * 0.62);
  c *= 1.0 - 0.14 * rub * within(abs(nose) - 0.03, 0.02);
  // water comes over the nose and down the face, and leaves its line where it stands
  let runs = smoothstep(0.55, 0.85, textureSampleGrad(wear_map, repeated, vec2f(s / 1.9, 0.3 + v.lane.y), vec2f(d.ps / 1.9, 0), vec2f(0)).g);
  c = mix(c, c * vec3f(0.5, 0.47, 0.4), runs * step(0.0, up) * (1.0 - smoothstep(0.0, 0.1, nose)) * 0.8);
  c *= 1.0 - 0.42 * step(0.0, up) * (1.0 - smoothstep(0.0, 0.03 + 0.03 * m2.g, up));
  // the pan: darkest where it runs, silt and leaves against the stone, thickest just before a joint that stands up
  let run = 1.0 - smoothstep(0.02, 0.26 + 0.14 * m2.r, 0.4 - u);
  let pan = step(u, 0.4);
  c = mix(c, c * vec3f(0.56, 0.53, 0.47), pan * (0.30 + 0.5 * run));
  low = max(low, pan * run * 0.9 * (1.0 - smoothstep(0.05, 0.3, d.px)));
  let much = m2.g * 0.45 + 0.2 * d.m1.r + 0.35 * textureSampleGrad(wear_map, repeated, vec2f(s / 11.0, v.lane.y * 7.0), vec2f(d.ps / 11.0, 0), vec2f(0)).r;
  let bank = within((0.4 - u) - 0.34 * smoothstep(0.62 - 0.3 * grit, 0.95 - 0.2 * grit, much) * (0.7 + 0.6 * fine.g), max(pl, 0.02)) * pan;
  if (bank > 0.0) {
    let leaf = textureSampleGrad(litter_map, repeated, d.w * 0.42, vec2f(d.px * 0.42, 0), vec2f(0, d.px * 0.42)).rgb * 1.5;
    let silt = vec3f(0.15, 0.125, 0.092) * (0.65 + 0.7 * d.st.r);
    c = mix(c, mix(silt, leaf, smoothstep(0.42, 0.6, m2.r * 0.6 + 0.4 * d.m1.g)), bank * 0.9);
  }
  // where asphalt meets the pan the two have parted, and the black has crept over the grey
  let part = u - 0.012 - 0.03 * m2.a;
  c = mix(c, vec3f(0.045, 0.043, 0.04), 0.85 * within(part, max(pl, 0.004)));
  // what nobody pulls out: grass along both seams of the pan, in lengths, thickest against the stone
  if (worse > 0.0 && d.px < 0.25) {
    let lengths = smoothstep(0.66 - 0.36 * worse, 0.8 - 0.3 * worse, much + 0.25 * (fine.g - 0.5));
    let tall = (0.02 + 0.13 * worse) * (0.15 + fine.a * fine.g * 1.9);
    let grown = max(within(abs(u - 0.4) - tall, max(pl, 0.006)), within(abs(part) - 0.45 * tall, max(pl, 0.006)) * 0.8) * lengths;
    c = mix(c, mix(vec3f(0.036, 0.062, 0.016), vec3f(0.12, 0.132, 0.048), fine.a) * (0.55 + 0.9 * d.st.r), grown * 0.9); low *= 1.0 - grown;
  }
  return c;
}
/// sealed asphalt, a small job: finer than a street's, blacker the year it was sealed, grey later
fn sealed(v: Lay, d: Dot) -> vec3f {
  let tone = fract(v.lane.y * 7.0); let show = 1.0 - smoothstep(0.004, 0.014, d.px);
  let st = textureSampleGrad(stone_map, repeated, d.w * 2.6, vec2f(d.px * 2.6, 0), vec2f(0, d.px * 2.6));
  rough = mix(0.8, 0.95, tone); tilt = (st.ba - 0.5) * 0.5 * show;
  var c = mix(vec3f(0.03, 0.03, 0.032), vec3f(0.105, 0.102, 0.097), tone) * (1.0 + (st.r - 0.5) * 0.9 * show + (d.m1.r - 0.5) * 0.35 + (d.m2.g - 0.5) * 0.25);
  c *= 1.0 + 0.10 * within(abs(abs(v.road.x) - 0.78) - 0.16, 0.12);
  c *= 1.0 - 0.4 * smoothstep(0.62, 0.8, d.m2.r) * smoothstep(0.55, 0.7, d.m1.g);
  // the squeegee's sweeps, and the grey that comes through where wheels turn
  c *= 1.0 + 0.22 * (textureSampleGrad(wear_map, repeated, vec2f(v.road.x / 1.4, v.road.y / 9.0), vec2f(d.pl / 1.4, 0), vec2f(0, d.ps / 9.0)).r - 0.5);
  let crack = max(line((d.m1.b - 0.004) * 1.6, 0.004, d.px) * step(0.45, tone), line((d.m2.b - 0.005) * 0.55, 0.002, d.px) * smoothstep(0.62, 0.8, d.m1.r) * step(0.3, tone));
  c = mix(c, vec3f(0.018), 0.8 * crack); low = crack;
  if (v.lane.x > 0.3) { c = overgrown(c, v, d, v.lane.x - abs(v.road.x), 0.2); }
  return c;
}
/// earth, stones, bark: `lane.x` half the width of a way that is trodden, and `lane.z` 1 where it is all stones
fn laid(v: Lay, d: Dot) -> vec3f {
  let own = vec3f(v.kind.yzw) / 255.0; let stones = 0.25 + 0.75 * v.lane.z;
  var c = own * own * (1.0 + (d.m1.r - 0.5) * 0.45 + (d.m2.g - 0.5) * 0.5) * mix(1.0, 0.45 + 1.1 * d.st.r, stones * d.near);
  c *= 1.0 - 0.35 * smoothstep(0.55, 0.8, d.m2.r) * (1.0 - v.lane.z);
  // where feet go it is bare and pale, and at the edge last year's leaves lie
  if (v.lane.x > 0.0 && v.lane.z == 0.0) {
    let x = abs(v.road.x) / v.lane.x;
    c = mix(c * 1.12, vec3f(0.085, 0.064, 0.035) * (0.6 + 0.8 * d.st.r), smoothstep(0.35, 1.05, x + (d.m2.a - 0.5) * 0.9) * 0.75);
  }
  rough = 0.97; tilt = (d.st.ba - 0.5) * 1.2 * d.near * stones;
  return c;
}

/// how wide a dot is, as far as it decides what is left out
fn seen_as(px: f32) -> f32 { return px / select(1.0, max(frame.wet.w, 0.25), frame.wet.w > 0.0); }
/// how many times over the half metre of stone goes into a metre: most are as wide as a pencil then
const STONES = 3.1;
/// what the wear and the stones say of a dot. `w`: metres from a corner near the eye; `r`: how much of `Lay::road` a dot is wide; `across`: the same of `lane.x`
fn dot_of(kind: u32, w: vec2f, dx: vec2f, dy: vec2f, r: vec2f, across: f32) -> Dot {
  var d: Dot;
  d.w = w; d.px = max(1e-4, max(length(dx), length(dy))); d.pl = max(r.x, 1e-4); d.ps = max(r.y, 1e-4); d.pa = max(across, 1e-4);
  let flags = kind != 0u && kind != 8u;
  let far = select(64.0, 32.0, flags); let near = select(16.0, 4.0, flags);
  d.m1 = textureSampleGrad(wear_map, repeated, w / far, dx / far, dy / far);
  d.m2 = textureSampleGrad(wear_map, repeated, w / near, dx / near, dy / near);
  // (seen aslant a dot is long and still narrow: across, the stones can be told for longer)
  let mean = sqrt(max(length(dx) * length(dy), 1e-8));
  d.near = 1.0 - smoothstep(0.012, 0.034, seen_as(mean));
  // from where no stone can be told any more there is still the grain of many
  let grain = select(0.5, textureSampleGrad(wear_map, repeated, w * 0.9, dx * 0.9, dy * 0.9).a, d.near < 1.0) - 0.5;
  d.st = vec4f(0.5 + grain, 0.42 + 0.8 * grain, 0.5, 0.5);
  if (d.near > 0.0) { d.st = mix(d.st, stone(w * STONES, dx * STONES, dy * STONES, d.m2.r), d.near); }
  return d;
}
/// The plate at the foot of a ramp: rows of flat bumps, brick red in one town and yellow in the next street, worn pale on top and dirty between them. `road`: metres from its corner
fn bumps(v: Lay, d: Dot) -> vec3f {
  let each = 0.06; let q = v.road.xy / each; let e = (fract(q) - 0.5) * each; let r = length(e); let seen = 1.0 - smoothstep(0.2, 0.6, max(d.pl, d.ps) / each);
  let top = smoothstep(0.013, 0.009, r); let flank = smoothstep(0.016, 0.0125, r) * (1.0 - smoothstep(0.0115, 0.0085, r)); let ring = smoothstep(0.024, 0.015, r) * (1.0 - smoothstep(0.016, 0.012, r));
  let hue = select(vec3f(0.23, 0.075, 0.045), vec3f(0.46, 0.29, 0.045), fract(v.lane.y * 7.0) > 0.5);
  let worn_ = smoothstep(0.35, 0.75, 0.6 * noise(v.at.xz * 2.3) + 0.4 * noise(v.at.xz * 11.0)); let dirt = 0.35 + 0.65 * noise(v.at.xz * 5.0 + 7.0);
  var c = hue * (0.75 + 0.5 * d.st.g) * (0.85 + 0.3 * noise(v.at.xz * 1.7));
  c = mix(c, vec3f(0.24, 0.225, 0.2) * (0.7 + 0.6 * d.st.r), 0.35 * worn_);
  c = mix(c, vec3f(0.075, 0.066, 0.054), 0.5 * dirt * (1.0 - 0.6 * top * seen) + 0.25 * ring * seen);
  // (a joint round it, where it was let into the concrete)
  let rim = min(min(v.road.x, 2.0 * v.lane.x - v.road.x), min(v.road.y, 0.6 - v.road.y)); c *= 1.0 - 0.6 * (1.0 - smoothstep(0.004, 0.012 + d.px, rim));
  tilt = (e / max(r, 1e-4)) * flank * 0.8 * seen; rough = 0.8;
  return c;
}
fn road_look(v: Lay, d: Dot) -> Surface {
  tilt = vec2f(0); rough = 0.94; metal = 0.0; low = 0.0; inked = 0.0;
  var c: vec3f;
  switch (v.kind.x) {
    case 0u: { c = asphalt(v, d); }
    case 4u: {
      // the bars of a crossing: `road.y` goes across the street, so some lie where wheels go and wear, and the others keep their paint; one was done over since. (0: a line, which has no such place.)
      let bar = floor(v.road.y / 1.2 + 0.5); let track = exp(-pow((abs(fract(v.road.y / LANE) - 0.5) * LANE - 0.86) / 0.34, 2.0));
      let worn_ = select(1.1 + 0.7 * noise(v.at.xz * 0.7), -0.3 + 1.7 * track + 0.9 * hash(vec2f(bar, 3.0)) + 0.7 * noise(v.at.xz * 0.7), v.road.y > 0.0) - select(0.0, 1.4, v.road.y > 0.0 && hash(vec2f(bar, 17.0)) > 0.86);
      c = laid_on(vec3f(0.085) * (0.5 + 0.9 * d.st.r), d, vec3f(0.42, 0.415, 0.39), 1.0, worn_, line((d.m2.b - 0.006) * 0.55, 0.004, d.px) * 0.9, 0.0);
    }
    case 5u: { c = laid(v, d); }
    case 6u: { let own = vec3f(v.kind.yzw) / 255.0; c = laid_on(vec3f(0.085) * (0.5 + 0.9 * d.st.r), d, own * own, 1.0, 0.3, line((d.m2.b - 0.006) * 0.55, 0.004, d.px) * 0.9, neglect()); }
    case 7u: { let top = v.lane.x < 0.01 && v.n.y > 0.5; c = select(vec3f(0.11, 0.062, 0.038) * (0.7 + 0.6 * d.m2.g), vec3f(0.42, 0.42, 0.43), top); rough = select(0.85, 0.3, top); metal = select(0.1, 0.9, top); }
    case 8u: {
      var under = v; under.lane.x = 0.0; c = asphalt(under, d);
      // (four inches wide when it was new; it goes in patches, sooner on one lot than on another)
      let years = 0.45 * hash(vec2f(floor(v.lane.y * 997.0), 53.0)) + 0.4 * kept;
      let patchy = smoothstep(0.62, 0.36, noise(v.road.xy * 0.8 + 11.0) * 0.5 + noise(v.road.xy * 3.7) * 0.3 + d.st.g * 0.2 + 0.17 - 0.4 * years);
      c = laid_on(c, d, vec3f(0.47, 0.465, 0.44), line(v.lane.x, 0.046, d.pa) * (1.0 - 0.85 * patchy), 0.5 + 0.5 * years, low, 0.0);
    }
    case 9u: { c = bumps(v, d); }
    case 1u: { if (v.lane.y < 0.45) { c = sealed(v, d); } else { c = poured(v, d, 1u); } }
    default: { c = poured(v, d, v.kind.x); }
  }
  return Surface(c, normalize(normalize(v.n) + vec3f(tilt.x, 0, tilt.y)), rough, metal, 1.0);
}
/// The pavement of a town between its kerbs and its houses, which is the ground itself: a walk without edges. `turned`: how its slabs lie, in radians from east.
fn town_floor(p: vec3f, n: vec3f, dx: vec2f, dy: vec2f, turned: f32) -> Surface {
  let c = cos(turned); let s = sin(turned); let m = mat2x2f(c, -s, s, c);
  let d = dot_of(2u, p.xz - floor(frame.eye.xz / 64.0) * 64.0, dx, dy, abs(m * dx) + abs(m * dy), 1e-4);
  var o = road_look(Lay(p, vec3f(0, 1, 0), vec4f(m * p.xz, 9.0, kept), vec4f(1e4, 0.37, 1.0, 1.0), vec4u(2, 0, 0, 0)), d);
  o.n = normalize(n + o.n - vec3f(0, 1, 0));
  return way_wet(o, 2u, p, low, d.px);
}
