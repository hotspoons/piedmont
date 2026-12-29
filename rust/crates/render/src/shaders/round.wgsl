// All round on one sheet: east to east from side to side, and up it from ten degrees under the horizon to sixty over it, finest at the horizon.
fn to_round(d: vec3f) -> vec2f {
  let e = atan2(d.y, max(length(d.xz), 1e-5));
  return vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, clamp((sign(e) * sqrt(abs(e) / 1.05) + 0.4) / 1.4, 0.0, 1.0));
}
fn from_round(uv: vec2f) -> vec3f {
  let s = uv.y * 1.4 - 0.4; let e = 1.05 * s * abs(s); let a = (uv.x - 0.5) * 2.0 * PI;
  return vec3f(cos(e) * cos(a), sin(e), cos(e) * sin(a));
}
