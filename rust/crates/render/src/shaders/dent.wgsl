// What was pressed in on a car, for whoever draws it and for its shadow: sixteen places of it (engine/src/dents.rs), four
// bits each in the last two of its colours, and half its length and its height in the second.
/// how far a place on it was moved, m
fn dent_at(p: vec3f, own: vec4u) -> vec3f {
  let half = f32((own.y >> 16u) & 255u) / 50.0; let top = f32(own.y >> 24u) / 50.0; let wide = select(0.92, 1.25, half > 2.9);
  var d = vec3f(0);
  for (var i = 0u; i < 16u; i++) {
    let deep = (select(own.z, own.w, i > 7u) >> ((i % 8u) * 4u)) & 15u;
    if (deep == 0u) { continue; }
    var c: vec3f; var to: vec3f;
    if (i < 6u) { let s = select(1.0, -1.0, i > 2u); c = vec3f(s * half, 0.45 * top, (f32(i % 3u) - 1.0) * 0.6 * wide); to = vec3f(-s, 0, 0); }
    else if (i < 12u) { let s = select(-1.0, 1.0, i > 8u); c = vec3f((1.0 - f32(i % 3u)) * 0.6 * half, 0.45 * top, s * wide); to = vec3f(0, 0, -s); }
    else { let on = array(vec2f(0.1, 1.0), vec2f(-0.4, 1.0), vec2f(0.72, 0.67), vec2f(-0.82, 0.7))[i - 12u]; c = vec3f(on.x * half, on.y * top, 0); to = vec3f(0, -1, 0); }
    let q = (p - c) / 1.1; let k = max(1.0 - dot(q, q), 0.0);
    d += to * f32(deep) * (0.35 / 15.0) * k * k;
  }
  // sheet metal folds, it does not only give
  d *= 1.0 + 0.45 * sin(p.x * 9.0 + p.y * 13.0) * sin(p.z * 11.0 + p.y * 7.0 + 1.0);
  return d * min(1.0, 0.35 / max(length(d), 1e-4));
}
/// is this a corner of a car that gives, by its mark, and has it been hit?
fn gives(mark: f32, own: vec4u) -> bool { let m = u32(round(mark * 255.0)); return ((m >= 11u && m <= 16u) || m >= 100u) && (own.z | own.w) != 0u; }
/// the way a corner faces after that
fn dent_faces(p: vec3f, n: vec3f, own: vec4u) -> vec3f {
  let e = 0.05; let o = dot(dent_at(p, own), n);
  let g = vec3f(dot(dent_at(p + vec3f(e, 0, 0), own), n) - o, dot(dent_at(p + vec3f(0, e, 0), own), n) - o, dot(dent_at(p + vec3f(0, 0, e), own), n) - o) / e;
  return normalize(n - g);
}
