#include "frame.wgsl"
// The lamps that can reach a place, out of a grid round the eye (lights.rs, visuals/lightgrid.ts).
struct Lamp { /// w: how far it reaches, m; less than nothing: it hangs in a room
  at: vec4f, /// the way it shines, and the cosines between which its beam goes out (the second is colour.w)
  dir: vec4f, /// what a white wall a metre off sends back
  colour: vec4f }
struct Lamps { /// the corner of the grid, one over how wide a square is, and how many lamps there are
  mid: vec4f, cells: array<vec4u, 8192>, all: array<Lamp> }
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
/// the way to a lamp, and how much of its light comes this far
fn lamp_way(l: Lamp, at: vec3f) -> vec4f {
  let to = l.at.xyz - at; let d2 = dot(to, to); let far = sqrt(max(d2, 1e-6)); let way = to / far;
  let q = d2 / (l.at.w * l.at.w); let w = max(1.0 - q * q, 0.0);
  return vec4f(way, w * w / max(d2, 0.25) * smoothstep(l.colour.w, l.dir.w, -dot(way, l.dir.xyz)));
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
