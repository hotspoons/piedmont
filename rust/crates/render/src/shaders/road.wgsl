#include "road_look.wgsl"
#include "dome.wgsl"
#include "light.wgsl"
#include "puddles.wgsl"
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
  // (a drive lies an inch under the walk and the kerb it goes over, from wherever one looks: their edge is seen, and not where two uneven things cut each other)
  clip.z *= 1.0 + 0.006 * smoothstep(60.0, 700.0, clip.w) + select(0.002 * select(1.0, n.w, kind.x == 0u), -0.025 / max(abs(frame.eye.y - p.y), 1.0), kind.x == 1u && clip.w < 60.0);
  return V(clip, p, n.xyz, road, lane, kind);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // from a corner near the eye, so that a place is not kilometres of metres
  let w = v.at.xz - floor(frame.eye.xz / 64.0) * 64.0;
  let d = dot_of(v.kind.x, w, dpdx(w), dpdy(w), fwidth(v.road.xy), fwidth(v.lane.x));
  let flags = v.kind.x != 0u && v.kind.x != 8u;
  let lay = Lay(v.at, v.n, v.road, v.lane, v.kind); kept = kept_of(lay);
  let dry = road_look(lay, d);
  // a street is driven and ploughed, and keeps a film of water; a walk is wet as all else is, and what falls lies on it
  let sun = sunlit(v.at, vec3f(0, 1, 0));
  // a kerb's face, a hand high, stands in the light that the street before it sends back
  let sent = select(0.0, 0.17 * smoothstep(0.95, 0.6, v.n.y) * max(frame.lamp.y, 0.0) * sun, flags);
  let s = way_wet(dry, v.kind.x, v.at, low, d.px);
  var light = lit(s, v.at, sun) + dry.colour * frame.sun.rgb * sent;
  // what is smooth enough shows the clouds and the horizon, and not only how bright the sky is
  let still = 1.0 - smoothstep(0.12, 0.6, s.rough);
  if (still > 0.0 && max(frame.wet.x, frame.wet.y) > 0.001) {
    let e = normalize(frame.eye.xyz - v.at); let r = reflect(-e, s.n);
    light += (mirrored(vec3f(r.x, max(r.y, 0.02), r.z)) - from_sky(r)) * gloss(mix(vec3f(0.04), s.colour, s.metal), s.rough, max(dot(s.n, e), 1e-3)) * still;
  }
  return vec4f(hazed(light, v.at), 1);
}
