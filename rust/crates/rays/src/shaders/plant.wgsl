// Grass, clumps of rough grass and fallen leaves near the eye, as triangles that rays can meet. What the other renderer's
// blade.wgsl works out for every corner in every picture is worked out here once for a patch, when the eye comes near it.
// Whether anything grows at a place, and how high the ground is, a ray from above says.
struct Job { at: vec2f, /// 0 blades, 1 clumps, 2 leaves; joints in a blade
  kind: u32, joints: u32, /// how many are planted; where the first word of theirs goes
  count: u32, to: u32, /// how far things of this kind stand, m
  reach: f32, spare: u32 }
@group(2) @binding(2) var<storage, read> jobs: array<Job>;
@group(2) @binding(3) var<storage, read_write> sown: array<u32>;

/// height, how much is grass, how tall it is, how much litter: `field_at` of blade.wgsl, asked of the ground itself
fn field_at(p: vec2f) -> vec4f {
  var q: ray_query; let from_ = vec3f(p.x, frame.eye.y + 300.0, p.y);
  rayQueryInitialize(&q, still_, RayDesc(RAY_FLAG_FORCE_OPAQUE, GROUND_MASK, 0.0, 1500.0, from_, vec3f(0, -1, 0))); while (rayQueryProceed(&q)) {}
  let r = rayQueryGetCommittedIntersection(&q); if (r.kind == RAY_QUERY_INTERSECTION_NONE) { return vec4f(0); }
  let t = tri_of(r.instance_custom_data + r.geometry_index, r.primitive_index, r.barycentrics); let at = vec3f(p.x, from_.y - r.t, p.y);
  if (t.kind != GROUND_) { return vec4f(at.y, 0, 0, 0); }
  let raw = all16(t, 3u); let n = normalize(raw.xyz); let on = on_photo(t.row, all2(t, 5u)); let uv = on.xy; let slot = t.row.a.w * 2u;
  let beds = round(max(-vec3f(sixteen(t, 0u, 3u).w, sixteen(t, 1u, 3u).w, sixteen(t, 2u, 3u).w), vec3f(0)) * 32767.0); let bed = dot((beds - floor(beds / 8191.0) * 8191.0) / 8190.0, t.w);
  // as wide as a hand, and then as the other renderer has it
  let step_ = length(one2(t, 1u, 5u) - one2(t, 0u, 5u)) / max(distance(one3(t, 1u, 0u), one3(t, 0u, 0u)), 0.01) * 0.2 * on.z;
  let ux = vec2f(step_, 0); let uy = vec2f(0, step_);
  let low = bright(textureSampleGrad(photos[slot], held, uv, ux * 5.66, uy * 5.66).rgb); let m = cared(textureSampleGrad(photos[slot + 1u], held, uv, ux, uy), p);
  let about = textureSampleGrad(photos[slot + 1u], held, uv, ux * 8.0, uy * 8.0).r; let wide = textureSampleLevel(litter_map, repeated, TURN * p * 0.115 + 0.31, 3.0).g;
  let told = dot(max(vec3f(sixteen(t, 0u, 3u).w, sixteen(t, 1u, 3u).w, sixteen(t, 2u, 3u).w), vec3f(0)), t.w);
  let s = banked(spot_of(at, n, paved(m, low), about, wide, 0.0, 0.02), at, over_water(at, told)).spot; let dry = 1.0 - smoothstep(0.1, 0.4, bed);
  return vec4f(at.y, s.grass * s.known * dry, s.tall, clamp(s.litter, 0.0, 1.0) * s.known * dry);
}
fn quarter(v: vec2f, h: f32) -> vec2f { let k = floor(h * 4.0); if (k < 1.0) { return v; } if (k < 2.0) { return vec2f(1.0 - v.y, v.x); } if (k < 3.0) { return 1.0 - v; } return vec2f(v.y, 1.0 - v.x); }
fn scatter(i: u32) -> vec2f { return fract(vec2f(0.5) + f32(i) * vec2f(0.7548777, 0.5698403)); }
fn sow(to: u32, at: vec3f, n: vec3f, own: vec4f) {
  sown[to] = bitcast<u32>(at.x); sown[to + 1u] = bitcast<u32>(at.y); sown[to + 2u] = bitcast<u32>(at.z);
  sown[to + 3u] = pack2x16snorm(n.xy); sown[to + 4u] = pack2x16snorm(vec2f(n.z, 0)); sown[to + 5u] = pack4x8unorm(own);
}
@compute @workgroup_size(64) fn plant(@builtin(global_invocation_id) id: vec3u) {
  let j = jobs[id.y]; let nth = id.x; if (nth >= j.count) { return; }
  let nv = select(j.joints * 2u + 1u, 6u, j.kind == 2u); let to = j.to + nth * nv * 6u; let eye = frame.eye.xyz;
  var i = nth / 16u; var rnd: f32; var about = 0.0; var root0 = vec2f(0); var root2: vec2f; var from_crown: Rooted;
  if (j.kind == 1u) {
    i = nth / 7u; let mine = nth % 7u; from_crown = rooted(j.at, i, 16.0); root0 = from_crown.at;
    let r1 = hash(root0 * 3.1); rnd = fract(r1 * 7.0 + f32(mine) * 0.381); about = 2.0 * PI * fract(f32(mine) * 0.618 + r1) + (rnd - 0.5) * 1.9;
    root2 = root0 + vec2f(cos(about), sin(about)) * mix(0.05, 0.26, r1 * r1) * sqrt(f32(mine) / 7.0) * (0.5 + fract(rnd * 19.3));
  } else {
    let sub = nth % 16u; let cell = j.at + vec2f(f32(sub % 4u), f32(sub / 4u)); let ch = hash(cell);
    if (j.kind == 0u) { from_crown = rooted(cell, i, 1.0); root2 = from_crown.at; } else { root2 = cell + quarter(scatter(i), ch); }
    rnd = fract(hash(vec2f(f32(i) * 0.37, 7.7)) + ch * 7.31);
  }
  // What does not stand is a point under the ground, each its own: whoever puts triangles in order by where they are has a hard time with thousands at one place.
  var root = vec3f(root2.x, eye.y - 60.0 - 0.01 * f32(i), root2.y); let gone = root;
  for (var k = 0u; k < nv; k++) { sow(to + k * 6u, gone, vec3f(0, 1, 0), vec4f(0)); }
  let rnd2 = fract(rnd * 57.31); let rnd3 = fract(rnd * 313.7); let far = distance(eye.xz, root2); let share_ = 0.5;
  if (far > j.reach) { return; }
  if (j.kind == 2u) {
    let rank = (f32(i) + 0.5) / 170.0; let keep = min(1.0, pow(5.0 / max(far, 0.01), 1.3)) * share_; let first = (1.0 - smoothstep(keep * 0.75, keep, rank)) * (1.0 - smoothstep(j.reach * 0.6, j.reach, far)) * (1.0 - smoothstep(0.1, 0.5, frame.lies.w));
    if (first <= 0.0) { return; }
    let g = field_at(root2); let stay = first * smoothstep(0.0, 0.1, g.w - rnd2); if (stay <= 0.0) { return; }
    let up = normalize(vec3f(field_at(root2 - vec2f(0.5, 0)).x - field_at(root2 + vec2f(0.5, 0)).x, 1, field_at(root2 - vec2f(0, 0.5)).x - field_at(root2 + vec2f(0, 0.5)).x));
    let yaw = rnd3 * 2.0 * PI; let size = (0.055 + 0.065 * rnd) * stay * pow(max(keep, 0.05), -0.3);
    var along = vec3f(cos(yaw), 0, sin(yaw)); along = normalize(along - up * dot(along, up)); let turn = (rnd2 - 0.5) * abs(rnd2 - 0.5) * 3.4;
    let across = normalize(cross(up, along) * cos(turn) + up * sin(turn)); let face = normalize(cross(along, across)); let curl = 0.15 + 0.95 * rnd * rnd;
    var q = array(vec2f(0, -0.5), vec2f(-0.3, -0.12), vec2f(0.3, -0.12), vec2f(-0.24, 0.22), vec2f(0.24, 0.22), vec2f(0, 0.5));
    for (var k = 0u; k < 6u; k++) {
      let c = q[k]; let at = vec3f(root2.x, g.x + 0.008 + size * 0.12 * abs(turn) + 0.012 * rnd3, root2.y) + along * c.y * size + across * c.x * size + face * size * curl * (c.y * c.y + 1.6 * c.x * c.x);
      sow(to + k * 6u, at, normalize(face - along * c.y * 2.0 * curl - across * c.x * 3.0 * curl), vec4f(c.y + 0.5, rnd2, rnd, 1));
    }
    return;
  }
  var stay: f32; var keep: f32; var g: vec4f; var h: f32; var yaw: f32; var lean_: f32; var wild: f32; var wide: f32;
  if (j.kind == 1u) {
    let rank = (f32(i) + 0.5) / 900.0; let own_far = far * (0.75 + 0.5 * rnd2); g = field_at(root0);
    keep = min(1.0, pow(max(far, 1.0) / (j.reach * 0.2083), -1.2)) * share_ * mix(1.0, 0.3 + 1.4 * noise(root0 * 0.33 + 5.0), smoothstep(0.5, 0.8, g.z));
    stay = (1.0 - smoothstep(keep * 0.7, keep, rank)) * smoothstep(14.0, 34.0, own_far) * (1.0 - smoothstep(j.reach * 0.5, j.reach, own_far)); if (stay <= 0.0) { return; }
    stay *= smoothstep(0.14, 0.32, g.z) * smoothstep(0.0, 0.15, g.y - rnd2 * 0.9); if (stay <= 0.0) { return; }
    wild = smoothstep(0.12, 0.4, g.z); h = g.z * 0.85 * stay * (0.6 + 0.6 * rnd) * (0.45 + 0.85 * noise(root0 * 0.16) + 0.35 * (noise(root0 * 0.9) - 0.5)); yaw = about; lean_ = 0.15 + 0.5 * rnd2;
    wide = 0.03 * (0.7 + 0.6 * rnd) * pow(max(keep, 0.05), -0.5) * smoothstep(0.0, 0.25, stay);
  } else {
    let rank = (f32(i) + 0.5) / 1600.0; keep = min(1.0, pow(6.0 / max(far, 0.01), 1.6)) * share_; if (rank >= keep) { return; }
    g = field_at(root2); if (g.y <= 0.0) { return; }
    wild = smoothstep(0.12, 0.4, g.z); let drawn = keep * mix(1.0, 0.28, wild); let ends = j.reach * mix(0.62, 1.0, wild);
    stay = (1.0 - smoothstep(drawn * 0.7, drawn, rank)) * (1.0 - smoothstep(ends * 0.45, ends, far * (0.8 + 0.2 * rnd3)));
    stay *= smoothstep(0.0, 0.18, g.y - 0.92 * mix(smoothstep(0.18, 0.82, noise(root2 * 1.7 + 5.0)) * 0.8 + 0.2 * rnd2, rnd2, smoothstep(0.3, 0.9, g.y))); if (stay <= 0.0) { return; }
    root2 = mix(root2, from_crown.mid, 0.7 * wild);
    let as_ = stalk(from_crown, vec3f(rnd, rnd2, rnd3), g.z, wild); h = as_.high * stay; yaw = as_.yaw; lean_ = as_.lean;
    wide = 0.0081 * as_.wide * mix(mix(0.74, 0.8, wild), 1.0, smoothstep(4.0, 16.0, far)) * pow(max(keep, 0.004), mix(-0.36, -0.55, wild)) * smoothstep(0.0, 0.25, stay);
  }
  root = vec3f(root2.x, g.x - 0.012 - 0.05 * frame.lies.w, root2.y);
  let face = vec3f(cos(yaw), 0, sin(yaw)); let side = vec3f(-face.z, 0, face.x); let tip = face * lean_; let high = inverseSqrt(1.0 + dot(tip, tip));
  let p2 = (vec3f(0, 1, 0) + tip) * high * h; let p1 = vec3f(0, 0.62 * h * mix(1.0, high, 0.5), 0) + tip * h * 0.12;
  for (var k = 0u; k < nv; k++) {
    let x = select(select(-1.0, 1.0, k % 2u == 1u), 0.0, k == nv - 1u); let t = f32(k / 2u) / f32(j.joints); let it = 1.0 - t;
    let curve = 2.0 * it * t * p1 + t * t * p2; let tangent = normalize(2.0 * it * p1 + 2.0 * t * (p2 - p1) + vec3f(0, 1e-5, 0)); let n = normalize(cross(side, tangent));
    // a blade is a gutter and not a ribbon: its two halves face apart
    sow(to + k * 6u, root + curve + side * x * wide * 0.5 * select(1.0, mix(0.42, 1.0, smoothstep(0.0, 0.34, t)), j.joints > 1u) * (1.0 - pow(t, 1.6) * mix(0.85, 0.95, wild)), normalize(n + side * x * 0.45), vec4f(t, mix(rnd, from_crown.crown, 0.55), 1.0 - wild, 0));
  }
}
