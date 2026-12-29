// How much light the windows of a stretch of wall give off: the wall's own material is asked at many places on it, by
// somebody who looks in level and by one who stands below and sees the ceiling. So which rooms are lit, how brightly and in what colour is said in one place, and the lights of a street are those
// one sees in it.
struct Ask { /// the chunk and the first word of the wall's four corners
  chunk: u32, first: u32, /// from where to where on it, 0 to 1 along and up
  from_: vec2f, to: vec2f, spare: vec2f }
@group(2) @binding(2) var<storage, read> asks: array<Ask>;
@group(2) @binding(3) var<storage, read_write> told_glow: array<vec4f>;
const LOOKS = vec2u(8, 6);
@compute @workgroup_size(16) fn glow(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x + id.y * 4096u; if (k >= arrayLength(&asks)) { return; }
  let a = asks[k]; var row_: Row; var t = Tri(row_, HOUSE_, a.chunk, a.first + 16u * vec3u(0, 1, 2), vec3f(1, 0, 0));
  let p0 = one3(t, 0u, 0u); let along = one3(t, 1u, 0u) - p0; t.i.z = a.first + 48u; let up = one3(t, 2u, 0u) - p0;
  let n = normalize(cross(along, up)); let step_ = (a.to - a.from_) / vec2f(LOOKS); let ax = along * step_.x; let ay = up * step_.y;
  kept = 0.5; var sum = array(vec3f(0), vec3f(0)); let side = normalize(along);
  for (var j = 0u; j < 2u; j++) { for (var i = 0u; i < LOOKS.x * LOOKS.y; i++) {
    let q = a.from_ + (vec2f(vec2u(i % LOOKS.x, i / LOOKS.x)) + 0.5) * step_; let low = q.x >= q.y;
    // (the wall is two triangles, from its first corner to its third)
    t.i = a.first + 16u * select(vec3u(0, 2, 3), vec3u(0, 1, 2), low);
    t.w = select(vec3f(1.0 - q.y, q.x, q.y - q.x), vec3f(1.0 - q.x, q.x - q.y, q.y), low);
    // (what a step along and up is of the second and third corner)
    let bx = select(vec2f(1, -1), vec2f(1, 0), low) * step_.x; let by = select(vec2f(0, 1), vec2f(-1, 1), low) * step_.y;
    let way = normalize(-n + side * (f32((i * 5u) % 8u) - 3.5) * 0.22 + vec3f(0, select(0.05, 1.0, j == 1u), 0));
    sum[j] += house_there(t, p0 + along * q.x + up * q.y, way, bx * 0.25, by * 0.25, ax * 0.25, ay * 0.25, 40.0).glow;
  } }
  // (w: how much brighter it is from below)
  let level = dot(sum[0], vec3f(0.2126, 0.7152, 0.0722)); let below = dot(sum[1], vec3f(0.2126, 0.7152, 0.0722));
  told_glow[k] = vec4f(sum[0] / f32(LOOKS.x * LOOKS.y), clamp(below / max(level, 1e-5), 0.2, 5.0));
}
