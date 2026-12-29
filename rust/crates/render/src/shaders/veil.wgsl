#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#if SOLID
#include "cast_look.wgsl"
#endif
// Triangles somebody makes anew for a picture (`Veil`): plain colour that is seen through and has no shade,
// as a race's rings and banners. SOLID: a made road, lit like one, and `more` is the way its face looks.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) ink: vec4f, @location(2) more: vec4f }
@vertex fn vertex(@location(0) at: vec3f, @location(1) ink: vec4f, @location(2) more: vec4f) -> V { return V(frame.clip * vec4f(at, 1), at, ink, more); }
@fragment fn fragment(v: V, @builtin(front_facing) front: bool) -> @location(0) vec4f {
#if SOLID
  // `ink`: metres under its upper edge, over what it stands on and right of its middle, and what it is (`What` of stunts.rs):
  // 0 a top with lines, 1 a top between kerbs, 2 a side, 3 seen from below, 4 a kerb; `more.w`: metres along it
  let along = v.more.w; let below = v.ink.x; let across = v.ink.z; let what = u32(v.ink.w + 0.5);
  let px = vec2f(max(abs(dpdx(along)), abs(dpdy(along))), max(max(abs(dpdx(below)), abs(dpdy(below))), max(abs(dpdx(across)), abs(dpdy(across))))) + 1e-4;
  // (a top is seen from below too, where nothing is under it)
  var n = normalize(v.more.xyz); if (dot(n, frame.eye.xyz - v.at) < 0.0) { n = -n; }
  // The top lies in the concrete's own way of seeing it, whichever way it looks here: rain and soot are not asked which way is down.
  let top = what < 2u || what == 4u; let lie = select(n, vec3f(0, 1, 0), top);
  let over = select(v.ink.y, v.ink.y + across, what == 3u);
  var s = cast_look(vec3f(0.4, 0.385, 0.35), lie, Cast(along + 400.0, below, over, 4.0, 0u, px, vec2f(along, across)));
  n = normalize(n + s.n - lie);
  if (top) {
    // it has not lain there for long: the stains are faint, and darker where the wheels go, which is not everywhere the same
    let sway = 0.7 * (noise(vec2f(along * 0.035, 3.0)) - 0.5); let track = abs(abs(across - sway) - 0.85);
    s.colour = mix(s.colour, vec3f(0.2, 0.196, 0.178), 0.62);
    s.colour *= 1.0 - (0.2 + 0.22 * noise(vec2f(along * 0.3, 8.0))) * (1.0 - smoothstep(0.1, 0.65, track));
  }
  let worn = clamp(dot(s.colour, vec3f(0.33)) / 0.27, 0.45, 1.15);
  if (what == 0u) { s.colour = mix(s.colour, vec3f(0.74) * worn, 0.88 * within(abs(abs(across) - 4.6) - 0.075, px.y)); }
  // a kerb is painted, red for 4 m and white for 4
  if (what == 4u) { let red = within((abs(fract(along / 8.0) - 0.5) - 0.25) * 8.0, px.x); s.colour = mix(s.colour, mix(vec3f(0.8, 0.77, 0.71), vec3f(0.5, 0.034, 0.024), red) * worn, 0.9); }
  return vec4f(hazed(lit(Surface(s.colour, n, s.rough, 0.0, s.open), v.at, sunlit(v.at, n)), v.at), 1);
#else
  let about = mix(frame.side.rgb, frame.sky.rgb, 0.85) * 0.5 + frame.sun.rgb * 0.3; return vec4f(hazed(v.ink.rgb * (about + 0.2), v.at), v.ink.a);
#endif
}
