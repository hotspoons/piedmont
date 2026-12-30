// Light followed backwards: from the eye through a dot of the picture to what is there, and on from it as light would have
// come, until it meets the sky. Nothing is said about shade, about corners or about what colour a wall gives the one
// beside it: that is what comes of it. Light is counted as everywhere in this engine: what a white wall sends back.
//
// `trace` adds to a sum for as long as nothing moves. `play` does the same for one picture of many, and keeps apart what
// denoise.wgsl has to know: what a surface throws about, what it mirrors, and what the surface is.
@group(2) @binding(3) var<storage, read_write> sum: array<vec4f>;
/// three rows for each of the first `told.moving` places: where it stood in the picture before
@group(2) @binding(2) var<storage, read> was: array<vec4f>;
@group(2) @binding(6) var to_plain: texture_storage_2d<rgba16float, write>;
@group(2) @binding(7) var to_soft: texture_storage_2d<rgba16float, write>;
@group(2) @binding(8) var to_shiny: texture_storage_2d<rgba16float, write>;
@group(2) @binding(9) var to_surface: texture_storage_2d<rgba32uint, write>;

fn bright_of(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
/// off the surface by more than the numbers there are apart
fn off(at: vec3f, n: vec3f) -> vec3f { return at + n * (0.003 + 2e-6 * max(abs(at.x), max(abs(at.y), abs(at.z)))); }

/// what a ray meets first; leaves are looked at one by one
fn cast_ray(o: vec3f, d: vec3f, reach: f32, wide: f32, spread: f32, mask: u32) -> RayIntersection {
  var a: ray_query; rayQueryInitialize(&a, near_, RayDesc(0u, mask, 0.0, reach, o, d));
  while (rayQueryProceed(&a)) { let c = rayQueryGetCandidateIntersection(&a); if (is_there(tri_of(c.instance_custom_data + c.geometry_index, c.primitive_index, c.barycentrics), o + d * c.t, d, wide + c.t * spread)) { rayQueryConfirmIntersection(&a); } }
  let first = rayQueryGetCommittedIntersection(&a); let to = select(reach, first.t, first.kind != RAY_QUERY_INTERSECTION_NONE);
  var q: ray_query; rayQueryInitialize(&q, still_, RayDesc(0u, 0xffu, 0.0, to, o, d));
  while (rayQueryProceed(&q)) { let c = rayQueryGetCandidateIntersection(&q); if (is_there(tri_of(c.instance_custom_data + c.geometry_index, c.primitive_index, c.barycentrics), o + d * c.t, d, wide + c.t * spread)) { rayQueryConfirmIntersection(&q); } }
  let r = rayQueryGetCommittedIntersection(&q);
  if (r.kind == RAY_QUERY_INTERSECTION_NONE) { return first; }
  return r;
}
/// does nothing stand between?
fn free_way(o: vec3f, d: vec3f, reach: f32) -> bool {
  to_light = true; let r = free_way_(o, d, reach); to_light = false; return r;
}
fn free_way_(o: vec3f, d: vec3f, reach: f32) -> bool {
  var a: ray_query; rayQueryInitialize(&a, near_, RayDesc(RAY_FLAG_TERMINATE_ON_FIRST_HIT, 0xf7u, 0.0, reach, o, d));
  while (rayQueryProceed(&a)) { let c = rayQueryGetCandidateIntersection(&a); if (is_there(tri_of(c.instance_custom_data + c.geometry_index, c.primitive_index, c.barycentrics), o + d * c.t, d, 0.004)) { rayQueryConfirmIntersection(&a); } }
  if (rayQueryGetCommittedIntersection(&a).kind != RAY_QUERY_INTERSECTION_NONE) { return false; }
  var q: ray_query; rayQueryInitialize(&q, still_, RayDesc(RAY_FLAG_TERMINATE_ON_FIRST_HIT, 0xf7u, 0.0, reach, o, d));
  while (rayQueryProceed(&q)) { let c = rayQueryGetCandidateIntersection(&q); if (is_there(tri_of(c.instance_custom_data + c.geometry_index, c.primitive_index, c.barycentrics), o + d * c.t, d, 0.004)) { rayQueryConfirmIntersection(&q); } }
  return rayQueryGetCommittedIntersection(&q).kind == RAY_QUERY_INTERSECTION_NONE;
}
fn star_hash(p: vec3f) -> f32 { let q = fract(p * 0.3183099 + vec3f(0.71, 0.113, 0.419)) * 17.0; return fract(q.x * q.y * q.z * (q.x + q.y + q.z)); }
/// points on a grid round the eye, three sizes of it; a stand-in for the real ones (stars.wgsl), which are a list that no ray meets
fn stars(d: vec3f) -> vec3f {
  var sum = vec3f(0);
  for (var k = 0; k < 3; k++) {
    let q = d * (130.0 + f32(k) * 85.0);
    let cell = floor(q);
    let h = star_hash(cell);
    if (h < 0.98) { continue; }
    let to = distance(q, cell + 0.5 + 0.7 * (vec3f(star_hash(cell + 1.7), star_hash(cell + 3.3), star_hash(cell + 5.9)) - 0.5));
    let core = pow(1.0 - smoothstep(0.0, 0.19, to), 2.0) + pow(1.0 - smoothstep(0.0, 0.45, to), 6.0) * 0.28;
    let twinkle = 0.72 + 0.28 * sin(frame.eye.w * (1.3 + 2.0 * h) + h * 31.4);
    sum += mix(vec3f(1, 0.92, 0.82), vec3f(0.78, 0.86, 1), star_hash(cell + 11.0)) * core * twinkle * smoothstep(-0.02, 0.3, d.y) * (0.35 + 0.65 * pow(h, 6.0)) * (1.0 - f32(k) * 0.22);
  }
  return sum;
}
/// the sky as the eye has it: with the sun, the moon, the stars and the clouds (sky.wgsl)
fn sky_seen(d: vec3f, uv: vec2f) -> vec3f {
  let night = 1.0 - frame.sun_dir.w; var c = dome(d);
  if (night > 0.0) {
    let m = frame.moon.xyz; let near = dot(d, m); let across = dot(normalize(d - m * near), normalize(cross(m, vec3f(0, 1, 0)) + 1e-4));
    let shown = smoothstep(-1.0, 1.0, (across + (frame.moon.w * 2.0 - 1.0) * 1.6) * 1.2);
    c += stars(d) * night + vec3f(0.95, 0.96, 0.9) * (smoothstep(0.99955, 0.99975, near) * 2.2 * mix(0.05, 1.0, shown) + pow(max(near, 0.0), 200.0) * 0.25) * night * step(-0.1, m.y);
  }
  c += frame.disc.rgb * smoothstep(0.99986, 0.99993, dot(d, frame.sun_dir.xyz)) * step(-0.02, frame.sun_dir.y) * 24.0;
  let cloud = textureSampleLevel(cloud_picture, held, uv, 0.0);
  return c * (1.0 - cloud.a) + cloud.rgb;
}
/// how a grain of this roughness hides others from a direction (Smith)
fn hidden(c: f32, a: f32) -> f32 { return 2.0 * c / max(c + sqrt(a * a + (1.0 - a * a) * c * c), 1e-6); }
/// a grain's way, out of those that are seen from `v`, which is over the surface z (Heitz 2018)
fn grain(v: vec3f, a: f32) -> vec3f {
  let h = normalize(vec3f(a * v.xy, v.z)); let l2 = dot(h.xy, h.xy); let t1 = select(vec3f(1, 0, 0), vec3f(-h.y, h.x, 0) * inverseSqrt(max(l2, 1e-12)), l2 > 1e-8); let t2 = cross(h, t1);
  let q = round_disc(); let s = 0.5 * (1.0 + h.z); let y = (1.0 - s) * sqrt(max(1.0 - q.x * q.x, 0.0)) + s * q.y;
  let n = q.x * t1 + y * t2 + sqrt(max(1.0 - q.x * q.x - y * y, 0.0)) * h;
  return normalize(vec3f(a * n.xy, max(n.z, 1e-6)));
}
fn alpha_of(rough: f32) -> f32 { return max(rough, 0.0525) * max(rough, 0.0525); }
/// how much is mirrored, by how one looks at it
fn sheen(m: Met, c: f32) -> vec3f { return m.f0 + (mix(1.0, 0.25, m.rough * m.rough) - m.f0) * pow(1.0 - c, 5.0); }
fn mirrors_(m: Met) -> bool { return m.rough <= max(told.mirrors, 0.05); }
/// what a surface makes of light it does not mirror, whichever side it goes on to
fn own_of(m: Met, v: vec3f) -> vec3f {
  let c = max(dot(m.n, v), 1e-3); if (mirrors_(m)) { return m.colour * (1.0 - sheen(m, c)); }
  // (what is mirrored and not followed is taken with the rest, and is as much as gets out from between the grains: at a flat angle that is far less than of a smooth thing)
  let g = gloss(m.f0, m.rough, c); return m.colour * (1.0 - g) + g;
}

struct Lit { soft: vec3f, shiny: vec3f }
/// the sun, or by night the moon, on a place that is seen from `v`
fn by_sun(m: Met, v: vec3f, mirrors: bool) -> Lit {
  // (anywhere on its disc: that is what makes a shadow's edge soft)
  let l = normalize(beside(frame.lamp.xyz) * vec3f(round_disc() * 0.00465, 1.0)); let flat_ = dot(m.ng, l); let front_ = flat_ > 0.0;
  // (a leaf's light is half its card's and half its crown's, but on which side of it the sun stands only the card knows)
  let nl = select(dot(m.n, l), max(dot(m.n, l) * sign(flat_), 0.5 * abs(flat_)) * sign(flat_), m.thin.g > 0.0);
  let none = Lit(vec3f(0), vec3f(0)); var r = none;
  if (bright_of(frame.sun.rgb) <= 1e-6 || l.y < -0.02) { return none; }
  if (nl > 0.0 && front_) {
    let nv = max(dot(m.n, v), 1e-3); let h = normalize(v + l); let f = sheen(m, max(dot(v, h), 0.0));
    r.soft = m.colour * (1.0 - f) * nl;
    if (mirrors) { let a = alpha_of(m.rough); let nh = max(dot(m.n, h), 0.0); let e = nh * nh * (a * a - 1.0) + 1.0; r.shiny = f * nl * a * a / (e * e) * 0.5 / max(nl * sqrt(a * a + (1.0 - a * a) * nv * nv) + nv * sqrt(a * a + (1.0 - a * a) * nl * nl), 1e-5); }
    else { r.soft += gloss(m.f0, m.rough, nv) * nl; }
  } else if (!front_) { r.soft = m.thin * abs(nl); }
  let most = r.soft + r.shiny; if (max(most.r, max(most.g, most.b)) <= 0.0) { return none; }
  let lit_ = cloud_lit(m.at); if (lit_ <= 0.001 || !free_way(off(m.at, select(-m.ng, m.ng, front_)), l, told.reach)) { return none; }
  return Lit(r.soft * frame.sun.rgb * lit_, r.shiny * frame.sun.rgb * lit_);
}
/// One of the lamps that reach a place, each as likely as it is bright there, and whether anything stands before it. Whatever reaches a place is so weighed, and only
/// what is in the way is left to chance.
fn by_lamp(m: Met, v: vec3f, mirrors: bool) -> Lit {
  let none = Lit(vec3f(0), vec3f(0)); let c = lamp_cell(m.at); if (c < 0) { return none; }
  let nv = max(dot(m.n, v), 1e-3); let dull = gloss(m.f0, m.rough, nv); var u = roll(); var all = 0.0; var its = 0.0; var best = none; var to = vec3f(0);
  for (var i = 0; i < 16; i++) {
    let k = lamp_of(c, i); if (k == 0u) { break; }
    let l = lamps.all[k - 1u]; let w = lamp_way(l, m.at); if (w.w <= 0.0) { continue; }
    let flat_ = dot(m.ng, w.xyz); let nl = select(dot(m.n, w.xyz), max(dot(m.n, w.xyz) * sign(flat_), 0.5 * abs(flat_)) * sign(flat_), m.thin.g > 0.0); var r = none;
    if (flat_ > 0.0 && nl > 0.0) {
      if (mirrors) {
        // (a lamp is no point: near by its glare is as wide as it is)
        let a = max(min(1.0, m.rough * m.rough + 0.06 / max(distance(l.at.xyz, m.at), 0.5)), 0.0028); let h = normalize(v + w.xyz); let nh = max(dot(m.n, h), 0.0); let e = nh * nh * (a * a - 1.0) + 1.0; let f = sheen(m, max(dot(v, h), 0.0));
        r.soft = m.colour * (1.0 - f) * nl; r.shiny = f * nl * a * a / (e * e) * 0.5 / max(nl * sqrt(a * a + (1.0 - a * a) * nv * nv) + nv * sqrt(a * a + (1.0 - a * a) * nl * nl), 1e-5);
      } else { r.soft = (m.colour * (1.0 - dull) + dull) * nl; }
    } else if (flat_ <= 0.0) { r.soft = m.thin * abs(nl); }
    r.soft *= l.colour.rgb * w.w; r.shiny *= l.colour.rgb * w.w; let b = bright_of(r.soft + r.shiny); if (b <= 0.0) { continue; }
    all += b; let p = b / all; if (u < p) { u /= p; best = r; its = b; to = l.at.xyz; } else { u = (u - p) / (1.0 - p); }
  }
  if (its <= 1e-7) { return none; }
  // (somewhere on its glass, and not into what holds it)
  let at = to + (vec3f(roll(), roll(), roll()) - 0.5) * 0.16; let o = off(m.at, select(-m.ng, m.ng, dot(m.ng, at - m.at) > 0.0)); let far = distance(at, o);
  if (!free_way(o, (at - o) / max(far, 1e-3), max(far - 0.3, far * 0.5))) { return none; }
  return Lit(best.soft * all / its, best.shiny * all / its);
}
/// The lit windows that can reach a place, in a grid like that of the lamps (panes.rs). `at`.w: how large it is, square metres; `along`, `up`: half of it each way
struct Pane { at: vec4f, along: vec4f, up: vec4f, glow: vec4f }
struct Panes { mid: vec4f, cells: array<vec4u, 8192>, all: array<Pane> }
@group(0) @binding(15) var<storage, read> panes: Panes;
const PANE_FAR = 22.0; const PANE_EYE = 90.0;
/// how much of a window's light is asked for by `by_pane`, so far from it; the rest a ray finds that happens to meet it
fn pane_share(far: f32, at: vec3f) -> f32 { let q = far / PANE_FAR; let w = max(1.0 - q * q * q * q, 0.0); return w * w * (1.0 - smoothstep(PANE_EYE - 25.0, PANE_EYE - 5.0, distance(at, frame.eye.xyz))); }
/// how much of its `glow` is seen that way: from below one sees the ceiling and its lamps. `up`: of the way to it
fn pane_from(p: Pane, up: f32) -> f32 { return mix(1.0, p.glow.w, clamp(up * 1.45, 0.0, 1.0)); }
/// One of those windows, each as likely as it is bright here, and one place on it. What a smooth thing mirrors of them its own ray finds.
fn by_pane(m: Met, v: vec3f) -> vec3f {
  let q = vec2i(floor((m.at.xz - panes.mid.xy) * panes.mid.z)); if (any(q < vec2i(0)) || any(q >= vec2i(64))) { return vec3f(0); }
  let cell = q.y * 64 + q.x; var u = roll(); var all = 0.0; var its = 0.0; var which = 0u;
  for (var i = 0; i < 16; i++) {
    let k = (panes.cells[cell * 2 + (i >> 3u)][(i >> 1u) & 3] >> (u32(i & 1) * 16u)) & 0xffffu; if (k == 0u) { break; }
    let p = panes.all[k - 1u]; let to = p.at.xyz - m.at; let d2 = dot(to, to); let l = to / sqrt(max(d2, 1e-4)); let n = normalize(cross(p.along.xyz, p.up.xyz));
    // (its middle may be behind an edge and the rest of it not)
    let out_ = dot(n, m.at - p.at.xyz); if (out_ <= 0.0) { continue; }
    let nl = max(dot(m.ng, l), select(0.0, 0.7 * abs(dot(m.ng, l)), m.thin.g > 0.0)) + 0.35 * sqrt(p.at.w / (d2 + p.at.w));
    let w = bright_of(p.glow.rgb) * pane_from(p, l.y) * p.at.w * nl * (max(-dot(n, l), 0.0) + 0.05) / (d2 + 0.25 * p.at.w) * pane_share(sqrt(d2), p.at.xyz); if (w <= 0.0) { continue; }
    all += w; let s = w / all; if (u < s) { u /= s; its = w; which = k; } else { u = (u - s) / (1.0 - s); }
  }
  if (which == 0u) { return vec3f(0); }
  let p = panes.all[which - 1u]; let at = p.at.xyz + p.along.xyz * (roll() * 2.0 - 1.0) + p.up.xyz * (roll() * 2.0 - 1.0); let to = at - m.at; let d2 = dot(to, to); let far = sqrt(max(d2, 1e-4)); let l = to / far;
  let flat_ = dot(m.ng, l); let faces = -dot(normalize(cross(p.along.xyz, p.up.xyz)), l); if (faces <= 0.0) { return vec3f(0); }
  let nl = select(dot(m.n, l), max(dot(m.n, l) * sign(flat_), 0.5 * abs(flat_)) * sign(flat_), m.thin.g > 0.0); var c = vec3f(0);
  if (flat_ > 0.0 && nl > 0.0) { c = own_of(m, v) * nl; } else if (flat_ <= 0.0) { c = m.thin * abs(nl); }
  // (no more than a window that fills half of what one sees)
  c *= p.glow.rgb * pane_from(p, l.y) * pane_share(far, at) * min(faces * p.at.w / (PI * max(d2, 0.02)), 2.0) * all / its; if (bright_of(c) <= 1e-6) { return vec3f(0); }
  if (!free_way(off(m.at, select(-m.ng, m.ng, flat_ > 0.0)), l, max(far * 0.98 - 0.12 / max(faces, 0.2), far * 0.4))) { return vec3f(0); }
  return c;
}
/// The sky's light on what mirrors nothing. The picture is exposed for the other renderer's sky, which gives more than it shows, for all the light that goes round
/// corners. In the sun that is not missed here, where such light is followed; by night and under a closed sky there is nothing else, and it gives what it gives there.
fn sky_light(d: vec3f) -> vec3f {
  let night = 1.0 - frame.sun_dir.w; let shut = 1.0 - clamp(frame.zenith.w * 4.0, 0.0, 1.0);
  return mix(mirrored(d), from_sky(d) * mix(1.25, 1.6, night), max(night, shut));
}
/// The air from one place to another: its light where it is thick, and how much comes through (`hazed` of haze.wgsl, whose ways all begin at the eye)
fn air(o: vec3f, at: vec3f) -> vec4f {
  let to = at - o; let far = length(to); if (far * frame.haze.x < 1e-3) { return vec4f(0, 0, 0, 1); } let d = to / far;
  let a = max(at.y - frame.haze.z, 0.0); let b = max(o.y - frame.haze.z, 0.0); let ea = exp(-a / frame.haze.y);
  let mean = select(ea, (ea - exp(-b / frame.haze.y)) * frame.haze.y / (b - a), abs(b - a) > 1.0);
  let side = pow(clamp(dot(normalize(d.xz + vec2f(1e-6, 0)), normalize(frame.sun_dir.xz + vec2f(1e-6, 0))) * 0.5 + 0.5, 0.0, 1.0), 2.5);
  return vec4f(mix(mix(frame.horizon.rgb, frame.toward.rgb, side), frame.zenith.rgb, sqrt(max(d.y, 0.0))), exp(-frame.haze.x * far * mean));
}
/// Beams in the air before a dot, which only are where it is thick. rgb: what lamps light of it on the way; w: how much of the sun that `hazed` has in it does not get there
fn beams(d: vec3f, far: f32) -> vec4f {
  var out = vec4f(0); if (told.beams == 0u || frame.haze.x < 1e-4) { return out; }
  let night = lamps.mid.w >= 0.5; let day = frame.horizon.w * bright_of(frame.glow.rgb) > 1e-3 && frame.sun_dir.y > 0.0; if (!night && !day) { return out; }
  let long = min(far, select(260.0, 90.0, night)); let begins = fract(f32(mixed(dot_id) >> 8u) / 16777216.0 + f32(told.seed & 0xffffu) * 0.61803399);
  for (var i = 0u; i < told.beams; i++) {
    let s = (f32(i) + fract(begins + f32(i) * 0.38)) / f32(told.beams); let t = long * s; let at = frame.eye.xyz + d * t; let thick = frame.haze.x * exp(-max(at.y - frame.haze.z, 0.0) / frame.haze.y);
    if (day) { if (!free_way(at, normalize(frame.sun_dir.xyz), told.reach)) { out.w += 1.0 / f32(told.beams); } }
    if (night) {
      let c = lamp_cell(at); if (c < 0) { continue; } var u = chance_(); var all = 0.0; var its = 0.0; var best = vec3f(0); var to = vec3f(0);
      for (var k = 0; k < 16; k++) {
        let n = lamp_of(c, k); if (n == 0u) { break; } let l = lamps.all[n - 1u]; let w = lamp_way(l, at); if (w.w <= 0.0) { continue; }
        // (drops and dust throw light on ahead more than back)
        let on = dot(d, w.xyz); let e = l.colour.rgb * min(w.w, 1.5) * 0.25 * 0.64 / pow(1.36 - 1.2 * on, 1.5); let b = bright_of(e); all += b; let p = b / max(all, 1e-9);
        if (u < p) { u /= p; best = e; its = b; to = l.at.xyz; } else { u = (u - p) / max(1.0 - p, 1e-6); }
      }
      if (its <= 1e-7) { continue; } let way = to - at; let r = length(way); if (r > 0.5 && !free_way(at, way / r, max(r - 0.3, r * 0.5))) { continue; }
      out += vec4f(best * (all / its * thick * long / f32(told.beams) * exp(-thick * t)), 0);
    }
  }
  return vec4f(min(out.rgb, vec3f(4.0)), out.w);
}
/// the sun in the air as `hazed` has it near by
fn sun_in_air(at: vec3f) -> vec3f {
  let to = at - frame.eye.xyz; let far = length(to); let through = air(frame.eye.xyz, at).w; let toward = dot(to / max(far, 1e-3), frame.sun_dir.xyz);
  let near = frame.horizon.w * pow(0.09 / (1.49 - 1.4 * toward), 1.5) * (1.0 - pow(through, 14.0)) * through * through; return frame.glow.rgb * near * (0.5 + 0.5 * through);
}
/// what paths brought: thrown about by the first surface, and mirrored by it; and how far off that was, m
var<private> soft: vec3f; var<private> shiny: vec3f; var<private> mirror_far: f32;
fn bring(mirrored_: bool, c: vec3f) { if (mirrored_) { shiny += c; } else { soft += c; } }
/// what the eye's own ray met
/// m the eye sees: as far as there is land
const SIGHT = 200000.0;
struct First { met: bool, m: Met, r: RayIntersection }
/// The eye's ray, and `paths` of them on from what it met. (Each thing asked of the scene stands here once: whoever makes a program for a card of this writes out
/// every call, and what a place is made of is long.)
fn follow(way: vec3f, paths: u32) -> First {
  var f: First; f.met = false; var o = frame.eye.xyz; var d = way; var m: Met; var left = vec3f(1); var wide = 0.0; var spread = told.spread; var b = 0u; var passed = 0u; var turned = false; var by_mirror = false; var path = 0u; var thrown = false;
  loop {
    // (Only the eye's own ray is as wide as a dot. A wide look at a twig says whether more than half of it is leaf, so for a ray from below that is taken to be wide a crown is one roof;
    // light that goes round goes through the holes, as the sun's does)
    let r = cast_ray(o, d, select(told.reach, SIGHT, b == 0u), select(wide, 0.004, b > 0u && (told.show & 8u) == 0u), select(spread, 0.0, b > 0u && (told.show & 8u) == 0u), select(11u, 7u, b > 0u)); let none = r.kind == RAY_QUERY_INTERSECTION_NONE; var on = !none;
    if (f.met) {
      if (by_mirror && !turned) { mirror_far += select(r.t, 5000.0, none); }
      turned = turned || b > 0u;
      if (none) { bring(by_mirror, min(left * select(mirrored(d), sky_light(d), thrown), vec3f(12.0))); } else if (b > told.bounces && (told.bounces == 0u || b > 24u || (told.show & 16u) != 0u)) { on = false; }
    } else if (none) { return f; }
    if (on) { wide += r.t * spread; m = meet(r, o, d, wide);
      // the air on a way that is not the eye's own
      if (f.met) { let a = air(o, m.at); if (a.w < 0.998) { bring(by_mirror, min(left * a.rgb * (1.0 - a.w), vec3f(12.0))); left *= a.w; } }
      // What was asked for its light is not to give it twice: a lamp's glass, and a window near the eye. (Those too far off to be asked are left out as well: they are so
      // small from there that one ray in thousands meets one, which is a white dot and no light)
      if (m.asked == 3u && !thrown) { m.glow = vec3f(0); }
      if (thrown && dot(m.glow, vec3f(1)) > 0.0) {
        if (m.asked == 1u && lamps.mid.w >= 0.5) { m.glow = vec3f(0); } else if (m.asked == 2u && told.panes > 0u) { m.glow *= smoothstep(PANE_EYE - 25.0, PANE_EYE - 5.0, distance(m.at, frame.eye.xyz)); }
      }
      if (!f.met) { f.met = true; f.m = m; f.r = r; } }
    // what is met is lit, and where a path ends the next one begins with what the eye saw
    loop {
      if (!on) {
        path++; if (path >= paths) { return f; }
        m = f.m; d = way; left = vec3f(1); wide = f.r.t * told.spread; spread = told.spread; b = 0u; passed = 0u; turned = false; by_mirror = false; thrown = false;
      }
      let v = -d;
      if (m.open < 1.0 && roll() >= m.open && passed < 6u) { passed++; o = off(m.at, -m.ng);
        // (into water steeper than it came, and out of it flatter)
        if (m.bends) { let q = refract(d, m.n, select(1.33, 0.75, d.y < 0.0)); if (dot(q, q) > 0.5) { d = q; } } break; }
      let mirrors = mirrors_(m); var sun = by_sun(m, v, mirrors);
      if (lamps.mid.w >= 0.5) { let n = select(1u, told.lights, b == 0u); for (var i = 0u; i < n; i++) { let l = by_lamp(m, v, mirrors); sun.soft += l.soft / f32(n); sun.shiny += l.shiny / f32(n); } }
      if (told.panes > 0u) { let n = select(1u, told.panes, b == 0u); for (var i = 0u; i < n; i++) { sun.soft += by_pane(m, v) / f32(n); } }
      // (one path in thousands would otherwise be a white dot that stays)
      if (b == 0u) { if ((told.show & 2u) != 0u) { sun = Lit(vec3f(0), vec3f(0)); } soft += left * sun.soft; if (passed == 0u) { shiny += sun.shiny; } else { soft += left * (sun.shiny + m.glow); } }
      else { bring(by_mirror, left * min(m.glow + sun.soft + sun.shiny, vec3f(12.0) / max(left, vec3f(1e-3)))); }
      b++;
      // on it goes: mirrored, thrown about, or through
      let nv = max(dot(m.n, v), 1e-3); let sh = sheen(m, nv); let own = own_of(m, v);
      let pm = select(0.0, bright_of(sh), mirrors); let po = bright_of(own); let pt = bright_of(m.thin); let all = pm + po + pt;
      let pick_ = roll() * all; var side = m.ng; var n = m.n;
      if (pick_ < pm) {
        let a = alpha_of(m.rough); let base = beside(m.n); let h = base * grain(v * base, a); d = reflect(-v, h); let nl = dot(m.n, d);
        left *= sheen(m, max(dot(v, h), 0.0)) * hidden(max(nl, 1e-3), a) * all / pm; spread += a * 0.5;
        thrown = false; if (!turned && passed == 0u) { by_mirror = true; }
      } else {
        if (pick_ < pm + po) { left *= own * all / max(po, 1e-6); } else { left *= m.thin * all / max(pt, 1e-6); n = -n; side = -side; }
        d = over(n); spread = 0.25; thrown = true;
      }
      o = off(m.at, side); on = all > 1e-5 && dot(n, d) > 0.0 && dot(side, d) > 0.0;
      // What brings little is mostly given up, and the rest counts for it. `bounces` are gone in any case (more than two only of what brings much); a path that simply ended
      // after them would lose what is left of the light, which under trees and between walls is a good part of all there is.
      if (on && b > min(told.bounces, 2u)) { let stay = clamp(max(left.r, max(left.g, left.b)), 0.05, 0.95); on = roll() < stay; left /= stay; }
      if (on) { break; }
    }
  }
  return f;
}
fn way_of(uv: vec2f) -> vec3f { let p = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0); return normalize(frame.ahead.xyz + p.x * frame.right.xyz + p.y * frame.up.xyz); }
/// (what is no number would never leave the sum again)
fn sound(c: vec3f, most: f32) -> vec3f { return select(vec3f(0), clamp(c, vec3f(0), vec3f(most)), c == c); }
@compute @workgroup_size(8, 8) fn trace(@builtin(global_invocation_id) at: vec3u) {
  let id = at + vec3u(0u, told.first, 0u);
  if (any(id.xy >= told.size)) { return; }
  let i = id.y * told.size.x + id.x; dot_id = mixed(i); dice = mixed(dot_id ^ mixed(told.seed));
  // anywhere in the dot, and a little into its neighbours: a tent
  let j = vec2f(roll() + roll(), roll() + roll()) - 0.5; let uv = (vec2f(id.xy) + j) / vec2f(told.size); let d = way_of(uv);
  let f = follow(d, 1u); var c: vec3f; textureStore(to_surface, vec2i(id.xy), vec4u(bitcast<u32>(select(1e9, f.r.t, f.met)), 0u, 0u, 0u)); let in_air = beams(d, select(1e4, f.r.t, f.met));
  if (f.met) { c = max(hazed(soft + shiny + f.m.glow * f.m.open, f.m.at) - sun_in_air(f.m.at) * in_air.w, vec3f(0)) + in_air.rgb; } else { c = sky_seen(d, uv) + in_air.rgb; }
  if ((told.show & 7u) != 0u) { sum[i] = select(sum[i], vec4f(0), told.before == 0u) + light_of(f, d); return; }
  sum[i] = select(sum[i], vec4f(0), told.before == 0u) + vec4f(sound(c, 1000.0), 1);
}
/// for whoever measures: the light on what the eye met, as a white wall there would send it back; w: 0 where it is not wanted
fn light_of(f: First, d: vec3f) -> vec4f {
  if (!f.met) { return vec4f(0, 0, 0, select(1.0, 0.0, (told.show & 4u) != 0u)); }
  let kind = rows[f.r.instance_custom_data + f.r.geometry_index].a.x & 0xffu;
  if ((told.show & 4u) != 0u && (f.m.ng.y < 0.8 || kind != GROUND_ && kind != WAY_ && kind != FAR_)) { return vec4f(0); }
  return vec4f(sound(soft / max(own_of(f.m, -d) + f.m.thin, vec3f(0.005)), 1000.0), 1);
}
fn folded(n: vec3f) -> vec2f { let p = n.xz / (abs(n.x) + abs(n.y) + abs(n.z)); return select((1.0 - abs(p.yx)) * select(vec2f(-1), vec2f(1), p >= vec2f(0)), p, n.y >= 0.0); }
/// where in the picture before a place was; w = 0: a direction
fn uv_was(at: vec4f) -> vec2f { let q = told.was_clip * at; return q.xy / max(q.w, 1e-4) * vec2f(0.5, -0.5) + 0.5; }
@compute @workgroup_size(8, 8) fn play(@builtin(global_invocation_id) at: vec3u) {
  let id = at + vec3u(0u, told.first, 0u);
  if (any(id.xy >= told.size)) { return; }
  let i = id.y * told.size.x + id.x; dot_id = mixed(i); dice = mixed(dot_id ^ mixed(told.seed));
  // the same place in every dot of a picture, and another in the next: `settle` puts them together
  let uv = (vec2f(id.xy) + 0.5 + told.jitter) / vec2f(told.size); let d = way_of(uv); let p = vec2i(id.xy);
  let f = follow(d, told.rays); let m = f.m; let r = f.r; let in_air = beams(d, select(1e4, r.t, f.met));
  if (!f.met) {
    textureStore(to_plain, p, vec4f(sound(sky_seen(d, uv) + in_air.rgb, 1000.0), 0)); textureStore(to_soft, p, vec4f(0)); textureStore(to_shiny, p, vec4f(0));
    textureStore(to_surface, p, vec4u(bitcast<u32>(1e9), 0u, 0u, pack2x16float(uv_was(vec4f(d, 0)) - uv))); return;
  }
  // (What is no plane has no neighbours to be compared with by the way it faces. And a blade that is dark at its foot also has little light there: colour and light
  // of many blades in one dot are not to be made a mean of each by itself, so what is kept of them is what the eye gets, and white is what says so)
  // Leaves that lie on the ground are lit as it is, so they are smoothed with it and as if they faced where it does
  let kind = rows[r.instance_custom_data + r.geometry_index].a.x & 0xffu; let ragged = kind == LEAF_ || kind == GRASS_ && !m.lies || kind == WIRE_;
  let n = 1.0 / f32(told.rays); let own = select(clamp(own_of(m, -d) + m.thin, vec3f(0.01), vec3f(0.98)), vec3f(1), ragged);
  var before = m.at; let which = r.instance_custom_data;
  if (which < told.moving) { let q = vec4f(r.world_to_object * vec4f(m.at, 1), 1); before = vec3f(dot(was[which * 3u], q), dot(was[which * 3u + 1u], q), dot(was[which * 3u + 2u], q)); }
  if ((told.show & 7u) != 0u) {
    textureStore(to_plain, p, vec4f(0)); textureStore(to_shiny, p, vec4f(0)); textureStore(to_soft, p, vec4f(light_of(f, d).rgb * n, distance(before, told.was_eye.xyz)));
    textureStore(to_surface, p, vec4u(bitcast<u32>(r.t), pack2x16snorm(folded(m.n)), pack4x8unorm(vec4f(0.99, 0.99, 0.99, 1.0)), pack2x16float(uv_was(vec4f(before, 1)) - uv))); return;
  }
  textureStore(to_plain, p, vec4f(sound(m.glow * m.open, 200.0), in_air.w));
  textureStore(to_soft, p, vec4f(sound(soft * n / own, 200.0), distance(before, told.was_eye.xyz)));
  textureStore(to_shiny, p, vec4f(sound(shiny * n + in_air.rgb, 60.0), mirror_far * n));
  textureStore(to_surface, p, vec4u(bitcast<u32>(r.t), pack2x16snorm(folded(select(m.n, vec3f(0, 1, 0), m.lies))), pack4x8unorm(vec4f(sqrt(own), m.rough)), pack2x16float(uv_was(vec4f(before, 1)) - uv)));
}
