#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// The air traffic (visuals/flightshaders.ts): aircraft by their shape, strokes (contrails, and an aircraft too far off to have
// a shape) and lamps. All of it is drawn after the sky, and stands before or behind the clouds in it.

/// how much of a thing so far off the cloud before it leaves; an eye that is up among them has had them laid over it by `hazed`
fn through(clip: vec4f, far: f32, laid: bool) -> f32 {
  if (laid && frame.cloud_sun.z > 0.5) { return 1.0; }
  let at = clip.xy * frame.size.zw;
  let hides = textureSampleLevel(cloud_picture, held, at, 0.0).a;
  let stands = textureSampleLevel(cloud_far, held, at, 0.0).rg * 1000.0;
  return 1.0 - hides * (1.0 - exp(-max(far - stands.y, 0.0) / max(stands.x - stands.y, 5.0)));
}
/// light that is as bright in the picture whether the camera is open for the day or for the night
fn shown(c: vec3f) -> vec3f { return c / max(frame.film.w, 1e-3); }
/// m: how wide a dot of the picture is so far off
fn dot_at(far: f32) -> f32 { return far * 2.0 * length(frame.up.xyz) / max(frame.size.y, 1.0); }

#if CRAFT
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, @location(2) paint: vec3f, @location(3) win: vec2f,
  /// how rough, how much of a metal, and is it the glass of a cockpit
  @location(4) more: vec3f, @location(5) @interpolate(flat) show: f32 }
fn turned(v: vec2f, a: f32) -> vec2f { let c = cos(a); let s = sin(a); return vec2f(c * v.x - s * v.y, s * v.x + c * v.y); }
/// `how`: its paint and what it does (`Paint`, `Does` of view/src/aircraft/parts.rs). at.w: how much of it is there; nose.w: gear; back.w: flaps; body.w: how far what spins has turned; tail.w: ailerons, engine.w: elevator, down is more
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) pivot: vec3f, @location(3) how: vec2f, @location(4) win: vec2f, @location(5) at: vec4f, @location(6) nose: vec4f, @location(7) back: vec4f, @location(8) body: vec4f, @location(9) tail: vec4f, @location(10) engine: vec4f) -> V {
  var q = p - pivot; var f = n; let does = how.y;
  if (does > 8.5) { let a = turned(q.xz, tail.w * 0.5); let b = turned(f.xz, tail.w * 0.5); q = vec3f(a.x, q.y, a.y); f = vec3f(b.x, f.y, b.y); }
  else if (does > 5.5) { let a = select(select(tail.w, -tail.w, does > 6.5), engine.w, does > 7.5); q = vec3f(turned(q.xy, a), q.z); f = vec3f(turned(f.xy, a), f.z); }
  else if (does > 4.5) { q = vec3f(turned(q.xy, body.w), q.z); f = vec3f(turned(f.xy, body.w), f.z); }
  else if (does > 3.5) { let a = turned(q.xz, body.w); let b = turned(f.xz, body.w); q = vec3f(a.x, q.y, a.y); f = vec3f(b.x, f.y, b.y); }
  else if (does > 2.5) { q = vec3f(q.x, turned(q.yz, body.w)); f = vec3f(f.x, turned(f.yz, body.w)); }
  // back and down; the plate lies in the wing while it is up
  else if (does > 1.5) { let a = back.w * 0.6; q = vec3f(turned(q.xy, a), q.z) * (1.0 + 0.25 * back.w); f = vec3f(turned(f.xy, a), f.z); }
  else if (does > 0.5) { q *= nose.w; }
  let lie = mat3x3f(nose.xyz, back.xyz, cross(nose.xyz, back.xyz));
  let w = at.xyz + lie * (pivot + q);
  let grey = vec3f(dot(body.rgb, vec3f(0.3, 0.6, 0.1)));
  var paint = body.rgb; var more = vec3f(0.35, 0, 0);
  if (how.x > 7.5) { paint = mix(vec3f(0.42, 0.44, 0.46), grey, 0.35); }
  else if (how.x > 5.5) { paint = vec3f(0.018); more.x = 0.8; }
  else if (how.x > 4.5) { paint = vec3f(0.012, 0.015, 0.02); more = vec3f(0.08, 0, 1); }
  else if (how.x > 3.5) { paint = vec3f(0.5, 0.51, 0.53); more = vec3f(0.35, 0.7, 0); }
  else if (how.x > 2.5) { paint = engine.rgb; }
  else if (how.x > 1.5) { paint = mix(body.rgb, grey * 0.8, 0.45); }
  else if (how.x > 0.5) { paint = tail.rgb; }
  return V(frame.clip * vec4f(w, 1), w, lie * f, paint, win, more, at.w);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  // (asked before any branch: a browser takes it only there)
  let blur = fwidth(v.win.x);
  let far = distance(frame.eye.xyz, v.at); let night = frame.lamp.w;
  var s = Surface(v.paint, normalize(v.n), v.more.x, v.more.y, 1.0); var glow = 0.0;
  // seat windows, a row of them; from far off the row is one grey line
  if (abs(v.win.y) < 1.0 && v.win.x > 0.0) {
    let one = smoothstep(0.27, 0.2, abs(fract(v.win.x) - 0.5));
    let glass = smoothstep(0.55, 0.45, abs(v.win.y)) * mix(one, 0.46, smoothstep(0.35, 0.9, blur));
    s.colour = mix(s.colour, vec3f(0.02, 0.025, 0.03), glass); s.rough = mix(s.rough, 0.1, glass);
    // some seats read
    glow = glass * (0.45 + 0.55 * step(0.4, fract(sin(floor(v.win.x) * 12.9) * 43758.5)));
  }
  let c = lit(s, v.at, sunlit(v.at, s.n)) + shown(vec3f(1.0, 0.78, 0.5) * glow * night * 0.5 + vec3f(0.25, 0.3, 0.32) * v.more.z * night * 0.025);
  let a = v.show * through(v.clip, far, true);
  if (a < 0.004) { discard; }
  return vec4f(hazed(c, v.at), a);
}
#else
#if STROKE
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) across: f32, @location(2) paint: vec4f, @location(3) @interpolate(flat) ice: f32 }
/// `a`, `b`: from where to where, and how wide it is there, m; `soft`: is it ice in the air, and how thick at either end
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) a: vec4f, @location(1) b: vec4f, @location(2) paint: vec4f, @location(3) soft: vec4f) -> V {
  let q = vec2f(f32((0x1au >> i) & 1u) * 2.0 - 1.0, f32((0x34u >> i) & 1u));
  let mid = mix(a.xyz, b.xyz, q.y); let away = mid - frame.eye.xyz; let far = length(away);
  // (never thinner than a dot; what it is widened by it covers less)
  let real = mix(a.w, b.w, q.y); let wide = max(real, dot_at(far) * 1.3);
  let side = cross(b.xyz - a.xyz, away);
  let p = mid + side / max(length(side), 1e-3) * q.x * wide * 0.5;
  return V(frame.clip * vec4f(p, 1), p, q.x, vec4f(paint.rgb, paint.a * mix(soft.y, soft.z, q.y) * real / wide), soft.x);
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let to = frame.eye.xyz - v.at; let far = length(to); let e = to / max(far, 1e-3);
  var c = v.paint.rgb; var a = v.paint.a;
  if (v.ice > 0.5) {
    // ice in the air is lit from every side and throws the sun forward; at night there is hardly any light for it to show by
    c = frame.sky.rgb * 0.55 + frame.side.rgb * 0.3 + frame.sun.rgb * (0.42 + 0.8 * pow(max(dot(-e, frame.lamp.xyz), 0.0), 8.0));
    let r = 1.0 - v.across * v.across; a *= r * r * (1.0 - 0.9 * frame.lamp.w);
  } else {
    // an aircraft shows the side that is toward us
    let n = normalize(e + vec3f(0, 0.25, 0));
    c *= from_sky(n) + frame.sun.rgb * max(dot(n, frame.lamp.xyz), 0.0);
  }
  a *= through(v.clip, far, true);
  if (a < 0.002) { discard; }
  return vec4f(hazed(c, v.at), a);
}
#else
struct V { @builtin(position) clip: vec4f, @location(0) on: vec2f, @location(1) @interpolate(flat) light: vec4f, @location(2) @interpolate(flat) near: f32 }
/// at.w: how many dots it is wide; round that a faint glow, so that it has no edge
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) at: vec4f, @location(1) light: vec4f) -> V {
  let q = vec2f(f32((0x1au >> i) & 1u), f32((0x34u >> i) & 1u)) * 2.0 - 1.0;
  let to = frame.eye.xyz - at.xyz; let far = length(to);
  // what the haze leaves of a light, as in `hazed`
  let high = frame.haze.y; let a = max(at.y - frame.haze.z, 0.0); let b = max(frame.eye.y - frame.haze.z, 0.0); let ea = exp(-a / high);
  let mean = select(ea, (ea - exp(-b / high)) * high / (b - a), abs(b - a) > 1.0);
  // (a hand nearer than the skin it sits on)
  let p = at.xyz + to * min(0.5, 0.6 / max(far, 1.0)) + (normalize(frame.right.xyz) * q.x + normalize(frame.up.xyz) * q.y) * at.w * dot_at(far) * 0.75;
  return V(frame.clip * vec4f(p, 1), q, vec4f(light.rgb * exp(-frame.haze.x * far * mean), far), smoothstep(5.0, 12.0, at.w));
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let r = 1.0 - dot(v.on, v.on);
  if (r <= 0.0) { discard; }
  // far off it is a point; near, a small bright one with its colour round it
  // (the glow of a strong one is no brighter, or it would be a disc)
  let most = max(v.light.r, max(v.light.g, v.light.b));
  let bright = mix(0.9 * pow(r, 5.0), pow(r, 40.0) + 0.1 * r * r * r * min(1.0, 3.0 / max(most, 1e-3)), v.near);
  return vec4f(shown(v.light.rgb * bright * through(v.clip, v.light.w, false)), 0);
}
#endif
#endif
