// Light followed backwards: from the eye through a dot of the picture to what is there, and on from it as light would have
// come, until it meets the sky. Nothing is said about shade, about corners or about what colour a wall gives the one
// beside it: that is what comes of it. Light is counted as everywhere in this engine: what a white wall sends back.
struct Told {
  /// how many dots are traced, how many pictures are in the sum before this one, and another number for every one
  size: vec2u, before: u32, seed: u32,
  /// from surface to surface; m; how rough a thing may be and still have what it mirrors followed; how wide a dot is, a metre away
  bounces: u32, reach: f32, mirrors: f32, spread: f32,
}
@group(3) @binding(8) var<uniform> told: Told;
@group(2) @binding(3) var<storage, read_write> sum: array<vec4f>;

var<private> dice: u32 = 0u;
/// the dot, and how many numbers it has had
var<private> dot_id: u32 = 0u;
var<private> had: u32 = 0u;
/// the parts after the point of the roots of the first primes, as parts of 2^32
var<private> steps: array<u32, 32> = array(1779033703u, 3144134277u, 1013904242u, 2773480762u, 1359893119u, 2600822924u, 528734635u, 1541459225u, 3418070365u, 1654270250u, 2438529370u, 355462360u, 1731405415u, 2394180231u, 3675008525u, 1203062813u, 2925498710u, 3479995859u, 796084093u, 1830299338u, 2336478295u, 3814765974u, 474308610u, 1863934769u, 3645816497u, 214214161u, 639484402u, 1477814206u, 1891102055u, 2706455657u, 1157183029u, 1913507325u);
fn mixed(v: u32) -> u32 { let s = v * 747796405u + 2891336453u; let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
/// A number from 0 to 1. The first of a path go in even steps from one picture to the next, from another beginning in every dot, so that they fill what there is to
/// fill sooner than chance does; the rest nobody could have guessed (PCG, O'Neill 2014).
fn roll() -> f32 {
  let k = had; had++;
  if (k < 32u) { return f32((mixed(dot_id ^ mixed(k)) + told.seed * steps[k]) >> 8u) / 16777216.0; }
  dice = dice * 747796405u + 2891336453u; let w = ((dice >> ((dice >> 28u) + 4u)) ^ dice) * 277803737u; return f32(((w >> 22u) ^ w) >> 8u) / 16777216.0;
}
/// two directions beside `n`, at right angles (Duff and others 2017)
fn beside(n: vec3f) -> mat3x3f { let s = select(-1.0, 1.0, n.z >= 0.0); let a = -1.0 / (s + n.z); let b = n.x * n.y * a; return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n); }
fn round_disc() -> vec2f { let r = sqrt(roll()); let a = 2.0 * PI * roll(); return r * vec2f(cos(a), sin(a)); }
fn over(n: vec3f) -> vec3f { let q = round_disc(); return normalize(beside(n) * vec3f(q, sqrt(max(1.0 - dot(q, q), 0.0)))); }
fn bright_of(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
/// off the surface by more than the numbers there are apart
fn off(at: vec3f, n: vec3f) -> vec3f { return at + n * (0.003 + 2e-6 * max(abs(at.x), max(abs(at.y), abs(at.z)))); }

/// what a ray meets first; leaves are looked at one by one
fn cast_ray(o: vec3f, d: vec3f, reach: f32, wide: f32, spread: f32) -> RayIntersection {
  var q: ray_query; rayQueryInitialize(&q, world_, RayDesc(0u, 0xffu, 0.0, reach, o, d));
  while (rayQueryProceed(&q)) { let c = rayQueryGetCandidateIntersection(&q); if (leaf_there(tri_of(c.instance_custom_data + c.geometry_index, c.primitive_index, c.barycentrics), wide + c.t * spread)) { rayQueryConfirmIntersection(&q); } }
  return rayQueryGetCommittedIntersection(&q);
}
/// does nothing stand between?
fn free_way(o: vec3f, d: vec3f, reach: f32) -> bool {
  var q: ray_query; rayQueryInitialize(&q, world_, RayDesc(RAY_FLAG_TERMINATE_ON_FIRST_HIT, 0xffu, 0.0, reach, o, d));
  while (rayQueryProceed(&q)) { let c = rayQueryGetCandidateIntersection(&q); if (leaf_there(tri_of(c.instance_custom_data + c.geometry_index, c.primitive_index, c.barycentrics), 0.004)) { rayQueryConfirmIntersection(&q); } }
  return rayQueryGetCommittedIntersection(&q).kind == RAY_QUERY_INTERSECTION_NONE;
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
/// the sun, or by night the moon, on a place that is seen from `v`
fn by_sun(m: Met, v: vec3f, mirrors: bool) -> vec3f {
  // (anywhere on its disc: that is what makes a shadow's edge soft)
  let l = normalize(beside(frame.lamp.xyz) * vec3f(round_disc() * 0.00465, 1.0)); let nl = dot(m.n, l); let front_ = dot(m.ng, l) > 0.0;
  if (bright_of(frame.sun.rgb) <= 1e-6 || l.y < -0.02) { return vec3f(0); }
  var back = vec3f(0);
  if (nl > 0.0 && front_) {
    let nv = max(dot(m.n, v), 1e-3); let h = normalize(v + l); let f = m.f0 + (mix(1.0, 0.25, m.rough * m.rough) - m.f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
    back = m.colour * (1.0 - f) * nl;
    if (mirrors) { let a = alpha_of(m.rough); let nh = max(dot(m.n, h), 0.0); let e = nh * nh * (a * a - 1.0) + 1.0; back += f * nl * a * a / (e * e) * 0.5 / max(nl * sqrt(a * a + (1.0 - a * a) * nv * nv) + nv * sqrt(a * a + (1.0 - a * a) * nl * nl), 1e-5); }
    else { back += f * nl; }
  } else if (!front_) { back = m.thin * abs(nl); }
  if (max(back.r, max(back.g, back.b)) <= 0.0) { return vec3f(0); }
  let lit_ = cloud_lit(m.at); if (lit_ <= 0.001 || !free_way(off(m.at, select(-m.ng, m.ng, front_)), l, told.reach)) { return vec3f(0); }
  return back * frame.sun.rgb * lit_;
}
fn follow(eye: vec3f, way: vec3f, uv: vec2f) -> vec3f {
  var o = eye; var d = way; var got = vec3f(0); var left = vec3f(1); var wide = 0.0; var spread = told.spread; var first = vec3f(0); var solid = false; var b = 0u; var passed = 0u;
  loop {
    let r = cast_ray(o, d, told.reach, wide, spread);
    if (r.kind == RAY_QUERY_INTERSECTION_NONE) {
      if (!solid) { return sky_seen(d, uv); }
      got += min(left * mirrored(d), vec3f(12.0)); break;
    }
    if (solid && b > told.bounces) { break; }
    wide += r.t * spread;
    let m = meet(r, o, d, wide);
    if (m.clear && passed < 6u) { passed++; o = off(m.at, -m.ng); continue; }
    let v = -d; let mirrors = m.rough <= max(told.mirrors, 0.05);
    var c = m.glow + by_sun(m, v, mirrors);
    // (one path in thousands would otherwise be a white dot that stays)
    if (solid) { c = min(c, vec3f(12.0) / max(left, vec3f(1e-3))); } else { first = m.at; solid = true; }
    got += left * c;
    b++;
    // on it goes: mirrored, thrown about, or through
    let nv = max(dot(m.n, v), 1e-3); let f = m.f0 + (mix(1.0, 0.25, m.rough * m.rough) - m.f0) * pow(1.0 - nv, 5.0);
    let own = m.colour * (1.0 - f) + select(f, vec3f(0), mirrors);
    let pm = select(0.0, bright_of(f), mirrors); let po = bright_of(own); let pt = bright_of(m.thin); let all = pm + po + pt;
    if (all <= 1e-5) { break; }
    let pick_ = roll() * all; var side = m.ng;
    if (pick_ < pm) {
      let a = alpha_of(m.rough); let base = beside(m.n); let h = base * grain(v * base, a); d = reflect(-v, h); let nl = dot(m.n, d);
      if (nl <= 0.0 || dot(m.ng, d) <= 0.0) { break; }
      left *= (m.f0 + (mix(1.0, 0.25, m.rough * m.rough) - m.f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0)) * hidden(nl, a) * all / pm;
      spread += a * 0.5;
    } else if (pick_ < pm + po) {
      d = over(m.n); if (dot(m.ng, d) <= 0.0) { break; }
      left *= own * all / po; spread = 0.25;
    } else { d = over(-m.n); side = -m.ng; if (dot(side, d) <= 0.0) { break; } left *= m.thin * all / pt; spread = 0.25; }
    o = off(m.at, side);
    // what brings little is mostly given up, and the rest counts for it
    if (b > 2u) { let stay = clamp(max(left.r, max(left.g, left.b)), 0.05, 0.95); if (roll() >= stay) { break; } left /= stay; }
  }
  return hazed(got, first);
}
@compute @workgroup_size(8, 8) fn trace(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= told.size)) { return; }
  let i = id.y * told.size.x + id.x; dot_id = mixed(i); dice = mixed(dot_id ^ mixed(told.seed));
  // anywhere in the dot, and a little into its neighbours: a tent
  let j = vec2f(roll() + roll(), roll() + roll()) - 0.5; let uv = (vec2f(id.xy) + j) / vec2f(told.size); let p = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  var c = follow(frame.eye.xyz, normalize(frame.ahead.xyz + p.x * frame.right.xyz + p.y * frame.up.xyz), uv);
  // (what is no number would never leave the sum again)
  c = select(vec3f(0), clamp(c, vec3f(0), vec3f(1000)), c == c);
  let was = select(sum[i], vec4f(0), told.before == 0u);
  sum[i] = was + vec4f(c, 1);
}
