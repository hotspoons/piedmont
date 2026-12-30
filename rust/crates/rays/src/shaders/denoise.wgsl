// From a few paths to a dot to a picture one can play in: what earlier pictures found at the same place is taken along
// (`gather`), what is still uneven is evened out among neighbours on the same surface (`smooth_`), the surface's own colour
// and the air come back on (`bring_`), and pictures that each looked at another part of every dot become a larger one
// (`settle`). After Schied and others 2017 (SVGF) and Karis 2014 (temporal antialiasing).
//
// A surface's colour is never smoothed: only the light on it is, and what it mirrors by itself.
struct Told { size: vec2u, before: u32, seed: u32, bounces: u32, reach: f32, mirrors: f32, spread: f32, jitter: vec2f, moving: u32, rays: u32, was_clip: mat4x4f, was_eye: vec4f, whole: vec2u, smooth_: f32, lights: u32, lens: vec4f, panes: u32, beams: u32 }
@group(1) @binding(0) var<uniform> told: Told;
/// x: how many dots apart those lie that are looked at
@group(1) @binding(1) var<uniform> turn: vec4u;
@group(1) @binding(2) var a: texture_2d<f32>;
@group(1) @binding(3) var b: texture_2d<f32>;
@group(1) @binding(4) var c: texture_2d<f32>;
@group(1) @binding(5) var old_a: texture_2d<f32>;
@group(1) @binding(6) var old_b: texture_2d<f32>;
@group(1) @binding(7) var old_c: texture_2d<f32>;
/// distance, facing, colour with roughness, and where it was in the picture before: of this picture and of the one before
@group(1) @binding(8) var surface: texture_2d<u32>;
@group(1) @binding(9) var before: texture_2d<u32>;
@group(1) @binding(10) var out_a: texture_storage_2d<rgba16float, write>;
@group(1) @binding(11) var out_b: texture_storage_2d<rgba16float, write>;
@group(1) @binding(12) var out_c: texture_storage_2d<rgba16float, write>;

fn lum(v: vec3f) -> f32 { return dot(v, vec3f(0.2126, 0.7152, 0.0722)); }
fn unfolded(v: u32) -> vec3f { let e = unpack2x16snorm(v); var n = vec3f(e.x, 1.0 - abs(e.x) - abs(e.y), e.y); let t = max(-n.y, 0.0); n.x -= sign(e.x) * t; n.z -= sign(e.y) * t; return normalize(n); }
fn way_at(p: vec2f) -> vec3f { let uv = (p + 0.5 + told.jitter) / vec2f(told.size); return normalize(frame.ahead.xyz + (uv.x * 2.0 - 1.0) * frame.right.xyz + (1.0 - uv.y * 2.0) * frame.up.xyz); }
fn far_of(s: vec4u) -> f32 { return bitcast<f32>(s.x); }
const NOTHING = 1e8;
/// a blade or a leaf: what is kept of it is what the eye gets, and not the light on it (path.wgsl)
fn is_ragged(s: vec4u) -> bool { return (s.z & 0xffffffu) == 0xffffffu; }
/// 1: those; 2: a leaf of a crown, whose light is that of the crown round it, whichever way it faces itself; 0: all else. Only what is of one sort is compared
fn sort_of(s: vec4u) -> u32 { return select(select(0u, 2u, (s.z >> 24u) == 255u), 1u, is_ragged(s)); }

struct Old { a: vec4f, b: vec4f, c: vec4f, share: f32 }
/// What the picture before had at `uv`, out of the four dots round it that show the same surface: `want` m from its eye, facing `n`.
fn old_at(uv: vec2f, want: f32, n: vec3f, sort: u32, loose: bool, slant: f32) -> Old {
  let size = vec2f(told.size); let p = uv * size - 0.5; let i = vec2i(floor(p)); let f = p - floor(p); var r = Old(vec4f(0), vec4f(0), vec4f(0), 0.0);
  if (told.was_eye.w < 0.5 || any(uv < vec2f(0)) || any(uv > vec2f(1))) { return r; }
  let most = select(0.015 * want / max(slant, 0.08) + 0.02, 0.08 * want + 0.4, loose);
  for (var k = 0; k < 4; k++) {
    let q = i + vec2i(k & 1, k >> 1u); if (any(q < vec2i(0)) || any(q >= vec2i(told.size))) { continue; }
    let s = textureLoad(before, q, 0); if (sort_of(s) != sort || abs(far_of(s) - want) > most || !loose && dot(unfolded(s.y), n) < 0.8) { continue; }
    let w = select(f.x, 1.0 - f.x, (k & 1) == 0) * select(f.y, 1.0 - f.y, k < 2) + 1e-4;
    r.a += textureLoad(old_a, q, 0) * w; r.b += textureLoad(old_b, q, 0) * w; r.c += textureLoad(old_c, q, 0) * w; r.share += w;
  }
  if (r.share > 0.01) { r.a /= r.share; r.b /= r.share; r.c /= r.share; } else { r.share = 0.0; }
  return r;
}
/// What the next picture takes along is this and not what the looks about make of it: smoothed again with every picture, light would creep into every shade.
/// a: light, b: what is mirrored. `old_c`: the mean and the mean square of the light, the mean square of the mirrored, and how many pictures are in it
@compute @workgroup_size(8, 8) fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= told.size)) { return; }
  let p = vec2i(id.xy); let s = textureLoad(surface, p, 0); let far = far_of(s);
  if (far > NOTHING) { textureStore(out_a, p, vec4f(0)); textureStore(out_b, p, vec4f(0)); textureStore(out_c, p, vec4f(0)); return; }
  let soft = textureLoad(a, p, 0); let shiny = textureLoad(b, p, 0); let n = unfolded(s.y); let sort = sort_of(s); let d = way_at(vec2f(p)); let slant = abs(dot(n, d)); let rough = unpack4x8unorm(s.z).w;
  let uv = (vec2f(p) + 0.5) / vec2f(told.size); let here = old_at(uv + unpack2x16float(s.w), soft.a, n, sort, sort > 0u, slant);
  // what is mirrored moves as what stands behind the mirror does, the more so the smoother that is
  var there = here;
  if (rough < 0.45 && sort == 0u) {
    let q = told.was_clip * vec4f(frame.eye.xyz + d * (far + shiny.a * (1.0 - rough * 2.2)), 1);
    let o = old_at(q.xy / max(q.w, 1e-4) * vec2f(0.5, -0.5) + 0.5, soft.a, n, 0u, true, slant); if (o.share > 0.0) { there = o; }
  }
  // Light that is another now than it was is not to hang about: what is old is brought to within what the neighbours have now.
  var m1 = vec3f(0); var m2 = vec3f(0); var k1 = vec3f(0); var k2 = vec3f(0); var sum = 0.0; var then = vec2f(0); let back = vec2i(round(unpack2x16float(s.w) * vec2f(told.size)));
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = clamp(p + vec2i(x, y), vec2i(0), vec2i(told.size) - 1); let t = textureLoad(surface, q, 0); if (far_of(t) > NOTHING || sort_of(t) != sort) { continue; }
    let u = textureLoad(a, q, 0).rgb; let v = textureLoad(b, q, 0).rgb; m1 += u; m2 += u * u; k1 += v; k2 += v * v; sum += 1.0;
    let o = clamp(q + back, vec2i(0), vec2i(told.size) - 1); let w = textureLoad(before, o, 0); if (far_of(w) < NOTHING && sort_of(w) == sort) { then += vec2f(lum(textureLoad(old_a, o, 0).rgb), 1); }
  } }
  m1 /= sum; k1 /= sum; let spread = sqrt(max(m2 / sum - m1 * m1, vec3f(0))); let spread_k = sqrt(max(k2 / sum - k1 * k1, vec3f(0)));
  // Under a crown one ray in ten or twenty finds a hole with the sky in it, and in most pictures none of twenty-five neighbours does: they all say black and are at one about it. So how far
  // their mean may be off is also asked of what this place saw over time; or the little light there is would be taken for old and thrown away, picture after picture.
  let rare = sqrt(max(here.c.y - here.c.x * here.c.x, 0.0) / sum);
  let old_soft = clamp(here.a.rgb, m1 - spread * 1.5 - 0.02 - 3.0 * rare, m1 + spread * 1.5 + 0.02 + 3.0 * rare); let old_shiny = clamp(there.b.rgb, k1 - spread_k * 1.25, k1 + spread_k * 1.25);
  // Is all of it lighter or darker than it was, by more than chance would have it? Then a shadow came or went, and what is old says little.
  let chance = lum(spread) / sqrt(sum) + rare + 0.01 * lum(m1) + 1e-3; let other = select(0.0, smoothstep(2.0, 5.0, abs(then.x / max(then.y, 1.0) - lum(m1)) / chance), then.y > 4.0);
  let count = select(1.0, min(here.c.w, mix(select(31.0, 11.0, sort == 1u), 2.0, other)) + 1.0, here.share > 0.0); let count_k = select(1.0, min(there.c.w + 1.0, mix(8.0, 32.0, smoothstep(0.05, 0.4, rough))), there.share > 0.0);
  let light = mix(old_soft, soft.rgb, 1.0 / count); let mirror = mix(old_shiny, shiny.rgb, 1.0 / count_k); let l = lum(soft.rgb); let k = lum(shiny.rgb);
  // (and how uneven it was is held to how uneven it is here now: a shadow that came is no noise, and is not to be smoothed for it)
  let even_ = lum(spread) * 1.5 + 0.02 + 3.0 * rare; let mean = clamp(here.c.x, lum(m1) - even_, lum(m1) + even_); let square = mean * mean + min(max(here.c.y - here.c.x * here.c.x, 0.0), even_ * even_);
  let m = vec3f(mix(mean, l, 1.0 / count), mix(square, l * l, 1.0 / count), mix(there.c.z, k * k, 1.0 / count_k));
  // how far off the mean may still be; of a place seen only just now nobody knows, and it is taken to be far
  let young = 1.0 - smoothstep(1.0, 5.0, count); let lit = lum(light); let lit_k = lum(mirror);
  let v = max(m.y - m.x * m.x, 0.0) / min(count, 12.0) + young * (lit * lit * 0.5 + 0.01); let v_k = max(m.z - lit_k * lit_k, 0.0) / min(count_k, 12.0) + young * lit_k * lit_k * 0.5;
  textureStore(out_a, p, vec4f(light, v)); textureStore(out_b, p, vec4f(mirror, v_k)); textureStore(out_c, p, vec4f(m, count));
}
/// One of a row of wider and wider looks about (à trous). A neighbour counts for as much as it lies on the same plane, faces the same way, and is no brighter than chance would have it.
@compute @workgroup_size(8, 8) fn smooth_(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= told.size)) { return; }
  let p = vec2i(id.xy); let s = textureLoad(surface, p, 0); let far = far_of(s); let a0 = textureLoad(a, p, 0); let b0 = textureLoad(b, p, 0);
  // (among blades only the nearest are alike)
  let sort = sort_of(s); let wide = i32(turn.x);
  if (far > NOTHING || sort == 1u && wide > 1) { textureStore(out_a, p, a0); textureStore(out_b, p, b0); return; }
  let n = unfolded(s.y); let d = way_at(vec2f(p)); let at = d * far; let rough = unpack4x8unorm(s.z).w;
  // (what may differ is itself uneven: a mean of the nearest)
  var va = 0.0; var vb = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let q = clamp(p + vec2i(x, y), vec2i(0), vec2i(told.size) - 1); let w = 1.0 / f32((1 + abs(x)) * (1 + abs(y)) * 4); va += textureLoad(a, q, 0).a * w; vb += textureLoad(b, q, 0).a * w; } }
  let la = lum(a0.rgb); let lb = lum(b0.rgb); let ea = 1.0 / (told.smooth_ * array(4.0, 1.5, 2.5)[sort] * sqrt(va) + 1e-3); let eb = 1.0 / (told.smooth_ * 5.0 * sqrt(vb) + 1e-3); let plane = 1.0 / (0.004 * far + 0.01);
  // what is mirrored sharply is only evened out close by
  let blur = smoothstep(0.02, 0.5, rough) * 24.0 + 0.3;
  var sum_a = a0 * vec4f(1, 1, 1, 1); var sum_b = b0; var wa = 1.0; var wb = 1.0;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let o = vec2i(x, y) * wide; let q = p + o; if (x == 0 && y == 0 || any(q < vec2i(0)) || any(q >= vec2i(told.size))) { continue; }
    let t = textureLoad(surface, q, 0); let far_q = far_of(t); if (far_q > NOTHING || sort_of(t) != sort) { continue; }
    let g = array(1.0, 0.6667, 0.1667)[abs(x)] * array(1.0, 0.6667, 0.1667)[abs(y)]; var w = g;
    if (sort > 0u) { w *= exp(-abs(far_q - far) / (0.03 * far + 0.2)); }
    else { w *= exp(-abs(dot(n, way_at(vec2f(q)) * far_q - at)) * plane) * pow(max(dot(n, unfolded(t.y)), 0.0), 48.0); }
    if (w < 1e-3) { continue; }
    let u = textureLoad(a, q, 0); let v = textureLoad(b, q, 0); let r = w * exp(-abs(lum(u.rgb) - la) * ea);
    let k = w * exp(-abs(lum(v.rgb) - lb) * eb - dot(vec2f(o), vec2f(o)) / (blur * blur) - abs(unpack4x8unorm(t.z).w - rough) * 12.0);
    sum_a += vec4f(u.rgb * r, u.a * r * r); wa += r; sum_b += vec4f(v.rgb * k, v.a * k * k); wb += k;
  } }
  textureStore(out_a, p, sum_a / vec4f(wa, wa, wa, wa * wa)); textureStore(out_b, p, sum_b / vec4f(wb, wb, wb, wb * wb));
}
/// the sun in the air as `hazed` has it near by
fn sun_in_air_(at: vec3f) -> vec3f {
  let to = at - frame.eye.xyz; let far = length(to); let high = frame.haze.y; let a = max(at.y - frame.haze.z, 0.0); let b = max(frame.eye.y - frame.haze.z, 0.0); let ea = exp(-a / high);
  let thick = frame.haze.x * far * select(ea, (ea - exp(-b / high)) * high / (b - a), abs(b - a) > 1.0); let through = exp(-thick); let toward = dot(to / max(far, 1e-3), frame.sun_dir.xyz);
  return frame.glow.rgb * frame.horizon.w * pow(0.09 / (1.49 - 1.4 * toward), 1.5) * (1.0 - exp(-14.0 * thick)) * through * through * (0.5 + 0.5 * through);
}
/// c: light that nobody has to smooth: the sky, and what glows
@compute @workgroup_size(8, 8) fn bring_(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= told.size)) { return; }
  let p = vec2i(id.xy); let s = textureLoad(surface, p, 0); let far = far_of(s); var v = textureLoad(c, p, 0).rgb;
  if (far < NOTHING) { let own = unpack4x8unorm(s.z).rgb; v = hazed(v + textureLoad(a, p, 0).rgb * own * own + textureLoad(b, p, 0).rgb, frame.eye.xyz + way_at(vec2f(p)) * far);
    if (told.beams > 0u) {
      // where the sun does not get into the air: a mean of what the dots round about found
      var shut = 0.0; for (var y = -3; y <= 3; y++) { for (var x = -3; x <= 3; x++) { shut += textureLoad(c, clamp(p + vec2i(x, y) * 2, vec2i(0), vec2i(told.size) - 1), 0).a / 49.0; } }
      if (shut > 0.0) { v = max(v - sun_in_air_(frame.eye.xyz + way_at(vec2f(p)) * far) * shut, vec3f(0)); }
    }
  }
  textureStore(out_a, p, vec4f(v, 1));
}
/// (what is very bright would else be all there is to see of a dot it is only a part of)
fn less(v: vec3f) -> vec3f { return v / (1.0 + lum(v)); }
fn more(v: vec3f) -> vec3f { return v / max(1.0 - lum(v), 1e-3); }
/// brightness, and how orange and how green: among blades that are light and dark, red is still not one of them
fn split(v: vec3f) -> vec3f { return vec3f(0.25 * v.r + 0.5 * v.g + 0.25 * v.b, 0.5 * v.r - 0.5 * v.b, -0.25 * v.r + 0.5 * v.g - 0.25 * v.b); }
fn joined(v: vec3f) -> vec3f { let t = v.x - v.z; return max(vec3f(t + v.y, v.x + v.z, t - v.y), vec3f(0)); }
/// the large picture so far, between its dots (Catmull and Rom, in five looks)
fn old_whole(uv: vec2f) -> vec3f {
  let size = vec2f(told.whole); let p = uv * size; let m = floor(p - 0.5) + 0.5; let f = p - m;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f); let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f); let w = w1 + w2;
  let u0 = (m - 1.0) / size; let u3 = (m + 2.0) / size; let u = (m + w2 / w) / size;
  let r = vec4f(textureSampleLevel(old_a, held, vec2f(u.x, u0.y), 0.0).rgb, 1) * w.x * w0.y + vec4f(textureSampleLevel(old_a, held, vec2f(u0.x, u.y), 0.0).rgb, 1) * w0.x * w.y + vec4f(textureSampleLevel(old_a, held, u, 0.0).rgb, 1) * w.x * w.y
    + vec4f(textureSampleLevel(old_a, held, vec2f(u3.x, u.y), 0.0).rgb, 1) * w3.x * w.y + vec4f(textureSampleLevel(old_a, held, vec2f(u.x, u3.y), 0.0).rgb, 1) * w.x * w3.y;
  return max(r.rgb / r.a, vec3f(0));
}
/// a: this picture; b: how many pictures know each dot's surface (`gather`). What it says of a dot of the large one goes by how near its nearest ray came to it.
@compute @workgroup_size(8, 8) fn settle(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= told.whole)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(told.whole); let at = uv * vec2f(told.size) - 0.5 - told.jitter; let mid = vec2i(round(at)); let most = vec2i(told.size) - 1;
  var sum = vec4f(0); var m1 = vec3f(0); var m2 = vec3f(0); var near = 0.0; var far = 1e30; var from_ = vec2f(0); var known = 0.0; var deep = 0.0; var fine = false; var leafy = false;
  var nine: array<vec3f, 9>; var most3 = vec3f(0); var least3 = vec3f(1e9); var ahead = 0; var fars: array<f32, 9>;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(mid + vec2i(x, y), vec2i(0), most); let v = less(textureLoad(a, q, 0).rgb); nine[(y + 1) * 3 + x + 1] = v; let l = lum(v);
    if (l > most3.x) { most3 = vec3f(l, most3.xy); } else if (l > most3.y) { most3 = vec3f(most3.x, l, most3.y); } else { most3.z = max(most3.z, l); }
    if (l < least3.x) { least3 = vec3f(l, least3.xy); } else if (l < least3.y) { least3 = vec3f(least3.x, l, least3.y); } else { least3.z = min(least3.z, l); }
    // (an edge goes with what is in front)
    let s = textureLoad(surface, q, 0); let f = far_of(s); fars[(y + 1) * 3 + x + 1] = f; if (f < far) { far = f; from_ = unpack2x16float(s.w); }
    deep = max(deep, f); let sort = sort_of(s); fine = fine || sort == 2u; leafy = leafy || sort > 0u; if (f < NOTHING) { known = max(known, textureLoad(b, q, 0).w); }
  } }
  let moved = length(from_ * vec2f(told.whole)); let edge = deep > 1.3 * far;
  // While one moves, what is seen between leaves is there for one picture only: a lone bright dot among them is no better than chance, and is held to what more than two of nine have.
  // (Who stands sees each hole again and again, and it is as bright as it is.) And a lone dark dot against the sky is a twig that is far thinner than it: that is held as well.
  for (var i = 0; i < 9; i++) { if (fars[i] < 1.3 * far) { ahead++; } }
  let thin = edge && ahead <= 4; let going = clamp(moved, 0.0, 1.0); let floor_ = select(0.0, mix(least3.x, least3.z, going), leafy || edge); var mean = vec3f(0); for (var i = 0; i < 9; i++) { mean += nine[i] / 9.0; }
  let cap = select(1e9, mix(most3.x, most3.z, going), leafy || edge) + 1e-4;
  for (var i = 0; i < 9; i++) {
    let l = lum(nine[i]); let held_ = select(nine[i] * min(1.0, cap / max(l, 1e-4)), mean * floor_ / max(lum(mean), 1e-4), l < floor_); let v = split(held_); let o = vec2f(mid + vec2i(i % 3 - 1, i / 3 - 1)) - at; let w = exp(-2.2 * dot(o, o));
    sum += vec4f(v, 1) * w; near = max(near, w); m1 += v; m2 += v * v;
  }
  var v = sum.rgb / sum.a; m1 /= 9.0; let spread = sqrt(max(m2 / 9.0 - m1 * m1, vec3f(0))); let was = uv + from_;
  if (told.was_eye.w > 0.5 && all(was > vec2f(0)) && all(was < vec2f(1))) {
    let old = clamp(split(less(old_whole(was))), m1 - spread * 1.25, m1 + spread * 1.25);
    // What has only just come into view has no old picture: what was there was of something else. But where the sky is seen through twigs and between leaves, each picture's rays meet
    // another of them, and none is ever known for long: taken for new every time, one picture's hole stands there as a white dot. There only how many pictures there have been counts.
    // (While one moves the old one is of other leaves, and soon has to go; and what a trunk uncovers is new, or the old would stand round it in blocks.)
    var least = 0.0;
    if (fine || edge) { if (known < 4.0) { least = select(1.0, select(0.5, 0.35, thin), fine || thin) * going; } known = f32(told.before) + 1.0; }
    v = mix(old, v, max(max(least, mix(0.08, select(0.16, 0.4, leafy), clamp(moved * 0.1, 0.0, 1.0)) * mix(near, 1.0, select(0.0, clamp(moved * 0.05, 0.0, 0.7), leafy))), select(1.0 / max(known - 1.0, 1.0), 0.0, known < 0.5 || known > 8.0)));
  }
  textureStore(out_a, vec2i(id.xy), vec4f(more(joined(v)), 1));
}
