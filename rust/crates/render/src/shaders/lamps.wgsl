#include "frame.wgsl"
// The lamps that can reach a place, out of a grid round the eye (lights.rs, visuals/lightgrid.ts).
struct Lamp { /// w: how far it reaches, m; less than nothing: it hangs in a room
  at: vec4f, /// the way it shines, and the cosines between which its beam goes out (the second is colour.w)
  dir: vec4f, /// what a white wall a metre off sends back
  colour: vec4f }
struct Lamps { /// the corner of the grid, one over how wide a square is, and how many lamps there are
  mid: vec4f, /// how many of the first are the headlamps and tail lamps of whoever looks, and how lit those are
  own: vec4f, cells: array<vec4u, 8192>, all: array<Lamp> }
/// may what is being drawn be in a room? The lamps in there have no walls round them
var<private> indoor: bool = false;
@group(0) @binding(14) var<storage, read> lamps: Lamps;
/// where in the grid a place is; less than nothing: nowhere
fn lamp_cell(at: vec3f) -> i32 {
  if (lamps.mid.w < 0.5) { return -1; }
  let c = vec2i(floor((at.xz - lamps.mid.xy) * lamps.mid.z));
  if (any(c < vec2i(0)) || any(c >= vec2i(64))) { return -1; }
  return c.y * 64 + c.x;
}
/// the number of the `i`th lamp of a square, from 1; 0: there are no more
fn lamp_of(cell: i32, i: i32) -> u32 { return (lamps.cells[cell * 2 + (i >> 3u)][(i >> 1u) & 3] >> (u32(i & 1) * 16u)) & 0xffffu; }
/// The way to a lamp, and how much of its light comes this far. The glass of a headlamp sends little of its light down to its
/// own feet, so that the road is lit evenly: a beam (a narrow lamp) is no brighter near by than some way off, eight metres
/// for one that reaches 70. Else there is a white patch with a hard edge on the road before the bumper.
fn lamp_way(l: Lamp, at: vec3f) -> vec4f {
  let to = l.at.xyz - at; let d2 = dot(to, to); let far = sqrt(max(d2, 1e-6)); let way = to / far;
  let q = d2 / (l.at.w * l.at.w); let w = max(1.0 - q * q, 0.0);
  let near = select(0.25, clamp(l.at.w * l.at.w / 77.0, 0.25, 64.0), l.colour.w > 0.7);
  return vec4f(way, w * w / max(d2, near) * smoothstep(l.colour.w, l.dir.w, -dot(way, l.dir.xyz)));
}
/// what the lamps of rooms send round the corner: off the floor, the walls and the ceiling, from everywhere at once
fn lamps_round(at: vec3f) -> vec3f {
  let c = lamp_cell(at); var out = vec3f(0);
  if (c < 0) { return out; }
  for (var i = 0; i < 16; i++) {
    let k = lamp_of(c, i);
    if (k == 0u) { break; }
    let l = lamps.all[k - 1u];
    if (l.at.w >= 0.0) { continue; }
    let to = l.at.xyz - at; let d2 = dot(to, to); let q = d2 / (l.at.w * l.at.w); let w = max(1.0 - q * q, 0.0);
    out += l.colour.rgb * w * w / max(d2, 5.0) * 0.55;
  }
  return out;
}
const SENT_BACK = 0.6;
/// What paint with glass beads in it and the sheeting of a sign send back to whoever drives (visuals/retro.ts): the light of
/// their own headlamps, out to where the beam is long too weak to show anything else, and wider than the beam. `facing`: 1 for
/// a plate that stands and has to be faced, 0 for paint, whose beads are made for light that comes in flat.
fn shines_back(at: vec3f, n: vec3f, facing: f32) -> vec3f {
  if (lamps.mid.w < 0.5 || lamps.own.y <= 0.0) { return vec3f(0); }
  var sum = vec3f(0); var away = 1e4;
  for (var i = 0u; i < u32(lamps.own.x); i++) {
    let l = lamps.all[i]; let d = at - l.at.xyz; let far = length(d);
    // (a tail lamp is there to be seen)
    if (far > 175.0 || l.colour.g < 0.5 * l.colour.r) { continue; }
    let way = d / max(far, 1e-3);
    let beam = smoothstep(0.7997, 0.9747, dot(way, l.dir.xyz)) * (1.0 - smoothstep(61.0, 175.0, far));
    if (beam <= 0.0) { continue; }
    sum += l.colour.rgb / max(l.colour.r, 1e-6) * beam * mix(1.0, max(-dot(n, way), 0.0), facing);
    away = min(away, far);
  }
  // Far off a sign or a line is a dot or two wide: many times brighter than white there it would flicker as one drives
  return sum * min(1.0, 1.4 / max(sum.r, 1e-4)) * min(4.0, mix(8.0, 1.1, smoothstep(12.0, 70.0, away))) * lamps.own.y;
}
/// what falls on something that is seen as a whole and throws it about: grass, leaves, water
fn lamps_on(at: vec3f, n: vec3f) -> vec3f { return lamps_over(at, n, 1.0); }
/// `round`: how far round it a lamp still reaches, 0 not past its edge, 1 to its very back
fn lamps_over(at: vec3f, n: vec3f, round: f32) -> vec3f {
  let c = lamp_cell(at); var out = vec3f(0);
  if (c < 0) { return out; }
  for (var i = 0; i < 16; i++) {
    let k = lamp_of(c, i);
    if (k == 0u) { break; }
    let l = lamps.all[k - 1u];
    if (l.at.w < 0.0) { continue; }
    let w = lamp_way(l, at);
    out += l.colour.rgb * w.w * max((dot(n, w.xyz) + round) / (1.0 + round), 0.0);
  }
  return out;
}
