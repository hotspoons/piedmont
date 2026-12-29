#include "stuff.wgsl"
#include "dome.wgsl"
#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// Streets: asphalt and concrete that are described and not photographed (visuals/pavement.ts, visuals/flags.ts), and
// the paint on them drawn by the metre (world/farroadmat.ts, visuals/paintwear.ts). What is smaller than a dot goes
// out by how wide a dot is, so nothing shimmers.
struct V {
  @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f,
  /// metres right of the lanes' own zero, metres along, metres to the pavement's left and right edge
  @location(2) road: vec4f,
  /// how wide the lanes are together (half of it on both sides of a two-way street's zero), the road's own number, 1 two-way and 2 kerbed, and 1 on the open road, 0 in a junction
  @location(3) lane: vec4f,
  /// what it is (0 a road, 1 a drive, 2 a walk, 3 a kerb, 4 a painted bar, 8 a line on a lot), how old, how patched and how cracked; or 5 what lies loose, 6 paint, each with the root of its colour, and 7 a rail
  @location(4) @interpolate(flat) kind: vec4u,
}
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) road: vec4f, @location(3) lane: vec4f, @location(4) kind: vec4u) -> V {
  // The ground far off is coarser than the road was laid on and stands over it here and there. Drawn as if nearer by a
  // share of its distance, the same dots win over the ground without moving.
  var clip = frame.clip * vec4f(p, 1);
  clip.z *= 1.0 + 0.006 * smoothstep(60.0, 700.0, clip.w) + 0.002 * select(1.0, n.w, kind.x == 0u);
  return V(clip, p, n.xyz, road, lane, kind);
}
const LANE = 3.66;
var<private> tilt: vec2f = vec2f(0);
var<private> rough: f32 = 0.94;
var<private> metal: f32 = 0.0;

/// the stone without its tile: two places of the same picture, chosen by a slow field
fn stone(w: vec2f, dx: vec2f, dy: vec2f, field: f32) -> vec4f {
  let l = field * 7.0; let i = floor(l);
  let a = textureSampleGrad(stone_map, repeated, w + sin(vec2f(3, 7) * i), dx, dy);
  let b = textureSampleGrad(stone_map, repeated, w + sin(vec2f(3, 7) * (i + 1.0)), dx, dy);
  return mix(a, b, smoothstep(0.25, 0.75, l - i - 0.12 * (a.g - b.g)));
}
struct Dot { w: vec2f, px: f32, ps: f32, pl: f32, m1: vec4f, m2: vec4f, st: vec4f, near: f32 }

fn asphalt(v: V, d: Dot) -> vec3f {
  let lat = v.road.x; let s = v.road.y; let seed = v.lane.y; let open = v.lane.w;
  let code = u32(round(v.lane.z)); let two = (code & 1u) == 1u; let kerbed = code >= 2u;
  let how = vec3f(v.kind.yzw) / 255.0;
  let age = how.x; let st = d.st; let m1 = d.m1; let m2 = d.m2; let px = d.px;
  let edge = min(v.road.z, v.road.w);
  // the travelled lanes, and where in one this is
  let side = select(min(lat, v.lane.x - lat), v.lane.x * 0.5 - abs(lat), two);
  let x = lat - floor(lat / LANE) * LANE - LANE * 0.5;
  let in_lane = smoothstep(-0.35, 0.35, side) * open;
  let wheel = exp(-pow((abs(x) - 0.88) / 0.34, 2.0)) * in_lane;
  // stretched ten to one along the road: how hard this stretch was worn
  let drag = textureSampleGrad(wear_map, repeated, vec2f(lat / 9.0 + seed * 7.0, s / 70.0), vec2f(d.pl / 9.0, 0), vec2f(0, d.ps / 70.0)).g;
  let oil = exp(-pow(x / 0.42, 2.0)) * in_lane * smoothstep(0.25, 0.85, drag);
  let grit = amount(GRIT);

  // stone standing out of binder: a new mat is all binder, and age strips it off
  let binder = vec3f(mix(0.034, 0.082, age));
  var chip = mix(vec3f(0.07), vec3f(0.19, 0.183, 0.17), age) * (0.38 + 1.24 * st.r);
  chip *= mix(vec3f(0.95, 0.99, 1.05), vec3f(1.07, 1.0, 0.92), st.r);
  var c = mix(binder, chip, st.g * mix(0.22, 1.0, age));
  var relief = mix(0.45, 0.9, age);
  c *= 1.0 + (m1.r - 0.5) * 0.4 + (m2.g - 0.5) * 0.32;
  let farther = 1.0 - smoothstep(0.03, 0.09, px);
  c *= 1.0 + (textureSampleGrad(stone_map, repeated, d.w * 0.61, vec2f(px * 0.61, 0), vec2f(0, px * 0.61)).g - 0.42) * 0.42 * age * farther;
  // tyres polish the stone and pump the fines out: paler and smoother on an old mat, darker on a new
  c *= 1.0 + wheel * mix(-0.08, 0.1, smoothstep(0.2, 0.6, age)) * (0.35 + 0.95 * drag);
  relief *= 1.0 - 0.45 * wheel;
  c *= 1.0 - 0.3 * oil;
  rough = 0.94 - 0.04 * wheel - 0.03 * oil;
  // the unswept edge: grit and dust where nothing drives, sand in tongues and last year's leaves
  let dust = 1.0 - smoothstep(0.05, 1.0 + 0.9 * grit, edge + (m2.g - 0.5) * (0.9 + 0.5 * grit));
  c = mix(c, vec3f(0.128, 0.120, 0.105) * (0.8 + 0.4 * st.r), dust * 0.6 * open);
  let tongue = smoothstep(0.72 - 0.34 * grit, 0.98 - 0.2 * grit, m2.r * 0.6 + m1.a * 0.12 + 0.38 * (1.0 - smoothstep(0.0, 0.5 + 0.9 * grit, edge)));
  let lies = tongue * (1.0 - smoothstep(0.35, 1.5 + grit, edge)) * grit * open;
  c = mix(c, mix(vec3f(0.175, 0.15, 0.112), vec3f(0.085, 0.06, 0.038), smoothstep(0.5, 0.75, m2.g)) * (0.75 + 0.5 * st.r), lies * 0.85);
  rough = mix(rough, 1.0, lies);
  if (!kerbed) {
    // the last of it has broken away: the mat ends in a crumbled line and not a ruled one
    let gone = within(edge - 0.2 * m2.a * m2.a - 0.09 * m2.g, max(px, 0.012)) * open * smoothstep(0.2, 0.6, age);
    c = mix(c, vec3f(0.115, 0.098, 0.075) * (0.6 + 0.8 * st.r), gone * 0.85);
  }
  if (px < 0.6) {
    var tar = 0.0;
    let own = floor(seed * 997.0); let pp = max(d.ps, d.pl);
    // patches: a cut, or a skin half a lane wide, squared to the lanes
    for (var k = 0; k < 2; k++) {
      let small = k == 0;
      let pitch = select(61.0, 23.0, small);
      let so = s + pitch * (0.5 * f32(k) + seed);
      let cs = floor(so / pitch);
      let h = hash2(vec2f(cs, own + f32(k) * 13.0));
      if (h.x < how.y * select(0.4, 0.6, small) && open > 0.5) {
        let g = hash2(vec2f(cs + 7.7, own));
        let width = v.road.z + v.road.w;
        let b = select(vec2f(1.55, 5.0 + 13.0 * g.y), vec2f(0.45 + 0.7 * g.x, 0.7 + 1.9 * g.y), small);
        let at = select((floor(h.y * max(1.0, width / LANE)) + 0.5) * LANE, (h.y * 0.8 + 0.1) * width, small);
        let sd = box(vec2f(v.road.z - at, so - (cs + 0.5) * pitch) + (m2.ra - 0.5) * 0.07, b);
        let fresh = select(1.16, 0.62, g.x > 0.45);
        c = mix(c, c * fresh, within(sd, pp));
        tar = max(tar, line(sd, 0.022, pp) * 0.85);
      }
    }
    // cracks across it, every ten metres or so, poured with tar on a road that is kept up
    let ct = floor(s / 11.0);
    let n = textureSampleGrad(wear_map, repeated, vec2f(lat / 11.0, seed * 5.0 + ct * 0.137), vec2f(d.pl / 11.0, 0), vec2f(0)).r;
    let hc = hash2(vec2f(ct, own + 41.0));
    let dt = s - (ct + 0.25 + 0.5 * hc.x) * 11.0 - (n - 0.5) * 1.5;
    tar = max(tar, step(hc.y, how.z * (0.35 + 0.6 * age)) * select(line(dt, 0.004 + 0.004 * n, d.ps), line(dt, 0.028 + 0.016 * m2.a, d.ps), hash(vec2f(own, 3.0)) > 0.45));
    // the paver's seam at every lane line, opening with age
    let ds = lat - floor(lat / LANE + 0.5) * LANE - 0.16 - (textureSampleGrad(wear_map, repeated, vec2f(s / 23.0, seed), vec2f(d.ps / 23.0, 0), vec2f(0)).a - 0.5) * 0.09;
    tar = max(tar, 0.8 * line(ds, 0.004 + 0.01 * age * m2.a, d.pl) * step(0.4, edge) * smoothstep(0.3, 0.7, age) * open);
    // manholes: a cast cover in its ring, in a collar of newer asphalt
    let cm = floor(s / 57.0); let hm = hash2(vec2f(cm, own + 73.0));
    if (hm.x < 0.5 && open > 0.5) {
      let q = vec2f(v.road.z - (hm.y * 0.5 + 0.25) * (v.road.z + v.road.w), s - (cm + 0.5) * 57.0);
      let r = length(q); let lid = within(r - 0.31, pp);
      c = mix(c, c * 0.62, within(box(q, vec2f(0.56)), pp));
      let lug = abs(fract(q * 14.0) - 0.5);
      let lugs = (1.0 - smoothstep(0.004, 0.02, pp)) * smoothstep(0.22, 0.3, max(lug.x, lug.y));
      c = mix(c, vec3f(0.085, 0.078, 0.070) * (1.25 - 0.6 * lugs), lid);
      rough = mix(rough, 0.55, lid); relief *= 1.0 - lid;
      tar = max(tar * (1.0 - lid), line(r - 0.325, 0.012, pp));
    }
    // the net that spreads through an old mat, first where the wheels go
    let net = smoothstep(0.66, 0.9, m1.g + 0.22 * wheel + 0.25 * (how.z * age - 0.5));
    tar = max(tar, line((m2.b - 0.006) * 0.55, 0.0035, px * 0.8) * net);
    c = mix(c, vec3f(0.018), tar * 0.88);
    rough = mix(rough, 0.72, tar); relief *= 1.0 - 0.7 * tar;
  }
  tilt = (st.ba - 0.5) * relief * d.near;

  // the paint: from close by it is worn off the tops of the stones, and from afar it is its share of a dot
  let lanes = floor(v.lane.x / LANE + 0.5); let pl = d.pl;
  var white = 0.0; var yellow = 0.0;
  if (two) {
    let l = v.lane.x * 0.5;
    if (!kerbed) { white += line(abs(lat) - l + 0.075, 0.075, pl); }
    yellow = line(abs(lat) - 0.11, 0.055, pl);
  } else if (!kerbed) { white += line(lat - v.lane.x + 0.075, 0.075, pl); yellow = line(lat - 0.075, 0.075, pl); }
  // the dashes between lanes, three metres in twelve: from afar the mean of them
  let dash = mix(step(s - floor(s / 12.0) * 12.0, 3.0), 0.25, smoothstep(1.0, 4.0, d.ps));
  let each = select(lanes, floor(lanes * 0.5), two);
  let at = select(lat, abs(lat), two);
  if (each > 1.5) { white += dash * line(at - clamp(floor(at / LANE + 0.5), 1.0, each - 1.0) * LANE, 0.075, pl); }
  let ink = min(1.0, white + yellow) * open;
  if (ink > 0.0) {
    let gone = 0.12 + 0.5 * smoothstep(0.35, 0.95, m1.g * 0.65 + m2.r * 0.35);
    let bare = smoothstep(1.02 - gone, 1.12 - gone, st.g * 0.55 + m2.a * 0.3 + m2.g * 0.25);
    let tone = select(vec3f(0.62, 0.62, 0.6), vec3f(0.62, 0.36, 0.035), yellow > white) * (0.78 + 0.2 * m1.r + 0.12 * (st.r - 0.5));
    c = mix(c, tone, ink * (1.0 - bare * 0.9));
    rough = mix(rough, 0.8, ink);
  }
  return c;
}
/// concrete that was poured in flags: a walk's, five feet long, a kerb's or a drive's
fn poured(v: V, d: Dot, what: u32) -> vec3f {
  let uv = v.road.xy; let m1 = d.m1; let m2 = d.m2;
  let size = array(vec2f(1e3, 1.524), vec2f(2.7, 3.0), vec2f(1e3, 1.524), vec2f(1e3, 3.0), vec2f(1e3))[what];
  let g = uv / size; let id = floor(g); let h = hash2(id + 17.0 * f32(what) + floor(v.lane.y * 91.0));
  let e = (0.5 - abs(fract(g) - 0.5)) * size;
  // one flag in nine was replaced and is still pale, one in twelve has gone dark
  let tone = select(select(0.87 + 0.22 * h.x, 0.72, h.y < 0.08), 1.22, h.y > 0.89);
  var c = vec3f(0.315, 0.305, 0.284) * tone * (1.0 + (m1.r - 0.5) * 0.4 + (m2.g - 0.5) * 0.3);
  c *= 1.0 - 0.3 * smoothstep(0.6, 0.86, m1.g) - 0.16 * smoothstep(0.58, 0.8, m2.r);
  let broom = sin(uv.y * 1250.0 + 9.0 * m2.a) * (1.0 - smoothstep(0.0012, 0.0025, d.ps)) * select(smoothstep(0.035, 0.045, min(e.x, e.y)), 0.0, what == 3u);
  c *= 1.0 + d.near * (0.05 * broom + 0.22 * (textureSampleGrad(wear_map, repeated, d.w * 1.5, vec2f(d.px * 1.5, 0), vec2f(0, d.px * 1.5)).a - 0.5));
  tilt = vec2f(0, 0.05 * broom * d.near);
  c *= 1.0 + 0.09 * (line(e.y, 0.045, d.ps) - line(e.y, 0.012, d.ps));
  c = mix(c, vec3f(0.055, 0.052, 0.045), 0.85 * max(line(e.y, 0.006, d.ps), line(e.x, 0.006, d.pl)));
  c = mix(c, vec3f(0.05), 0.8 * line((m2.b - 0.005) * 0.4, 0.0022, d.px) * step(0.83, hash(id + 5.0)));
  // what years of not being swept leave: the damp's black bloom, sand in the pan, and what roots in the joints
  let stains = amount(STAINS); let grit = amount(GRIT); let joints = amount(JOINTS);
  c = mix(c, c * vec3f(0.42, 0.41, 0.355), smoothstep(0.58 - 0.3 * stains, 0.86 - 0.26 * stains, m1.g * 0.62 + m2.r * 0.38) * (0.3 + 0.6 * stains));
  c *= mix(vec3f(1), vec3f(0.74, 0.72, 0.66), stains) * (1.0 + 0.22 * stains * (m2.a - 0.5));
  let pan = select(0.0, 1.0, what == 3u && uv.x < 0.4);
  let lies = smoothstep(0.76 - 0.34 * grit - 0.24 * pan, 0.96 - 0.28 * grit - 0.2 * pan, m2.g * 0.6 + m1.r * 0.4);
  c = mix(c, mix(vec3f(0.17, 0.142, 0.104), vec3f(0.082, 0.056, 0.034), smoothstep(0.45, 0.7, m2.r)), lies * min(1.0, grit * 1.3) * (0.45 + 0.4 * pan));
  let root = max(line(e.y + (m2.a - 0.5) * 0.03, 0.018 + 0.05 * joints * m2.a, d.ps), line(e.x + (m2.a - 0.5) * 0.03, 0.018, d.pl)) * smoothstep(0.68 - 0.34 * joints, 0.8 - 0.28 * joints, m2.g * 0.45 + m1.g * 0.25 + 0.3 * m1.b);
  c = mix(c, mix(vec3f(0.034, 0.06, 0.015), vec3f(0.105, 0.125, 0.04), m2.a), root * 0.8);
  if (what == 1u) {
    // where the engine stands, two metres apart up the drive, and the two tracks it comes and goes by
    let b = uv.y / 5.2; let bh = hash2(vec2f(floor(b), v.lane.y * 71.0));
    let r = length(vec2f(uv.x - (bh.x - 0.5) * 1.1, (fract(b) - 0.3 - 0.4 * bh.y) * 5.2)) + (m2.r - 0.5) * 0.4;
    c = mix(c, vec3f(0.026, 0.024, 0.022), (1.0 - smoothstep(0.1, 0.24 + 0.3 * bh.y, r)) * stains * 0.75);
    c *= 1.0 - 0.2 * stains * within(abs(abs(uv.x) - 0.78) - 0.14, 0.16) * (0.5 + m1.r * 0.5);
  }
  rough = 0.92;
  return c;
}
/// sealed asphalt, a small job: finer than a street's, blacker the year it was sealed, grey later
fn sealed(v: V, d: Dot) -> vec3f {
  let tone = fract(v.lane.y * 7.0); let show = 1.0 - smoothstep(0.004, 0.014, d.px);
  let st = textureSampleGrad(stone_map, repeated, d.w * 2.6, vec2f(d.px * 2.6, 0), vec2f(0, d.px * 2.6));
  rough = mix(0.8, 0.95, tone); tilt = (st.ba - 0.5) * 0.5 * show;
  var c = mix(vec3f(0.03, 0.03, 0.032), vec3f(0.105, 0.102, 0.097), tone) * (1.0 + (st.r - 0.5) * 0.9 * show + (d.m1.r - 0.5) * 0.35 + (d.m2.g - 0.5) * 0.25);
  c *= 1.0 + 0.10 * within(abs(abs(v.road.x) - 0.78) - 0.16, 0.12);
  c *= 1.0 - 0.4 * smoothstep(0.62, 0.8, d.m2.r) * smoothstep(0.55, 0.7, d.m1.g);
  return mix(c, vec3f(0.018), 0.8 * line((d.m1.b - 0.004) * 1.6, 0.004, d.px) * step(0.45, tone));
}
/// earth, stones, bark: `lane.x` half the width of a way that is trodden, and `lane.z` 1 where it is all stones
fn laid(v: V, d: Dot) -> vec3f {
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
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // from a corner near the eye, so that a place is not kilometres of metres
  let w = v.at.xz - floor(frame.eye.xz / 64.0) * 64.0;
  let dx = dpdx(w); let dy = dpdy(w); let r = fwidth(v.road.xy); let across = max(fwidth(v.lane.x), 1e-4);
  var d: Dot;
  d.w = w; d.px = max(1e-4, max(length(dx), length(dy))); d.pl = max(r.x, 1e-4); d.ps = max(r.y, 1e-4);
  let flags = v.kind.x != 0u && v.kind.x != 8u;
  let far = select(64.0, 32.0, flags); let near = select(16.0, 4.0, flags);
  d.m1 = textureSampleGrad(wear_map, repeated, w / far, dx / far, dy / far);
  d.m2 = textureSampleGrad(wear_map, repeated, w / near, dx / near, dy / near);
  d.near = 1.0 - smoothstep(0.012, 0.03, d.px);
  d.st = vec4f(0.5, 0.42, 0.5, 0.5);
  if (d.near > 0.0) { d.st = mix(d.st, stone(w * 2.0, dx * 2.0, dy * 2.0, d.m2.r), d.near); }
  kept = 0.5 + (noise(v.at.xz * 0.031) - 0.5) * 0.9;
  var c: vec3f;
  switch (v.kind.x) {
    case 0u: { c = asphalt(v, d); }
    case 4u: { c = mix(vec3f(0.62, 0.62, 0.6), vec3f(0.1), smoothstep(0.75, 0.95, d.st.g * 0.6 + d.m2.a * 0.45)); }
    case 5u: { c = laid(v, d); }
    case 6u: { let own = vec3f(v.kind.yzw) / 255.0; c = mix(own * own, vec3f(0.1), 0.85 * smoothstep(0.72, 0.95, d.st.g * 0.6 + d.m2.a * 0.45)); rough = 0.8; }
    case 7u: { let top = v.lane.x < 0.01 && v.n.y > 0.5; c = select(vec3f(0.11, 0.062, 0.038) * (0.7 + 0.6 * d.m2.g), vec3f(0.42, 0.42, 0.43), top); rough = select(0.85, 0.3, top); metal = select(0.1, 0.9, top); }
    case 8u: {
      var under = v; under.lane.x = 0.0; c = asphalt(under, d);
      let gone = smoothstep(0.62, 0.95, d.m1.g * 0.55 + d.m2.r * 0.3 + d.st.g * 0.25);
      c = mix(c, vec3f(0.6, 0.6, 0.58) * (0.8 + 0.2 * d.m1.r), line(v.lane.x, 0.06, across) * (1.0 - 0.8 * gone));
    }
    case 1u: { if (v.lane.y < 0.45) { c = sealed(v, d); } else { c = poured(v, d, 1u); } }
    default: { c = poured(v, d, v.kind.x); }
  }
  let n = normalize(normalize(v.n) + vec3f(tilt.x, 0, tilt.y));
  // a street is driven and ploughed, and keeps a film of water; a walk is wet as all else is, and what falls lies on it
  let sun = sunlit(v.at, vec3f(0, 1, 0));
  // a kerb's face, a hand high, stands in the light that the street before it sends back
  let sent = select(0.0, 0.17 * smoothstep(0.95, 0.6, v.n.y) * max(frame.lamp.y, 0.0) * sun, flags);
  if (flags || frame.wet.x <= 0.001) { return vec4f(hazed(lit(rained_on(Surface(c, n, rough, metal, 1.0), v.at), v.at, sun) + c * frame.sun.rgb * sent, v.at), 1); }
  // where it is low the film is a pool, still as a mirror
  let pool = smoothstep(0.55, 0.75, d.m1.g * 0.6 + d.m1.b * 0.4) * frame.wet.x; let film = frame.wet.x * (0.55 + 0.45 * pool);
  let flat_ = normalize(mix(n, vec3f(0, 1, 0), pool));
  let light = lit(Surface(c * (1.0 - 0.45 * film), flat_, mix(rough, 0.18, film), 0.0, 1.0), v.at, sun);
  let e = normalize(frame.eye.xyz - v.at);
  let back = (0.02 + 0.98 * pow(1.0 - max(dot(flat_, e), 0.0), 5.0)) * film * mix(0.45, 0.85, pool);
  return vec4f(hazed(mix(light, mirrored(reflect(-e, flat_)), back), v.at), 1);
}
