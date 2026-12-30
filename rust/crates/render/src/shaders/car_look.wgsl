#include "stuff.wgsl"
#include "light.wgsl"
#include "dome.wgsl"
// What a car is made of: `car_look`, from what is known of a dot to a surface, as `road_look` does it for streets. It is the
// shader place `car.look` of docs/dev/makers.md: it knows neither weather nor lamps nor shadow, and the ray tracer calls the same.
/// A dot of a car. `at`, `n`: in its own metres, nose +x, up +y, right +z; `see`: the way to the eye there; `part`: 1 paint, 2 glass, 3 trim, 4 a head lamp, 5 a tail lamp, 6 the plate, 7 rubber, 8 a rim; of a lorry or a bus 9 a pane of its cab, 10 one with a hall behind it, 11 its paint, 12 the sign that says where a bus goes (`PART` of view/figures/models.rs);
/// `tint`: its colour, or on lamps, plates and a lorry's panes the place on them, 0 to 1 across and up, and of a pane how wide it is of 4 m; `own`: a number of this car's, 0 to 1; `on`: are its lamps lit; `px`: m a dot;
/// `says`: 1 it brakes, 2 and 4 its left and its right indicator are bright just now, 8 it goes back
struct Car { at: vec3f, n: vec3f, see: vec3f, part: u32, tint: vec3f, own: f32, on: f32, px: f32, says: u32 }
/// how much of a clear coat lies over it, 0 to 1, and what shines by itself
var<private> coat: f32 = 0.0;
var<private> shines: vec3f = vec3f(0);

/// which part a corner's mark means (`mark` of dirt.wgsl): 11 to 22 are those of a car, a lorry and a bus, and all else is none
fn car_part(mark: u32) -> f32 { return select(0.0, f32(mark) - 10.0, mark > 10u && mark < 23u); }
/// The letters a bus has for its sign, 0123456789ACDEILNOPRSTWX, each five dots across and six down, the upper row first; and its words, eight letters each at five bits (31: none).
const LETTERS = array<u32, 24>(488162862u, 146935950u, 487657759u, 1008141374u, 623475778u, 1057949230u, 487540270u, 1041305732u, 488064558u, 488160302u, 488177201u, 520634895u, 1025033790u, 1057964575u, 474091662u, 554189343u, 597350001u, 488162862u, 1025047056u, 1025047121u, 520553534u, 1044516996u, 588961649u, 581046609u);
const WORDS = array<vec2u, 4>(vec2u(547372u, 547381u), vec2u(641773u, 1036941u), vec2u(704939u, 1031507u), vec2u(699060u, 1032750u));
/// is a dot of the sign lit: a number, a space, and where it goes. `d`: which dot from the left and from above
fn sign_dot(d: vec2f, own: f32) -> f32 {
  if (d.x < 0.0 || d.y < 0.0 || d.y > 5.5) { return 0.0; }
  let i = u32(d.x / 6.0); let x = u32(d.x) - i * 6u; if (x > 4u || i > 10u) { return 0.0; }
  let line_ = 1u + u32(own * 88.0); var which = 31u;
  if (i == 0u) { which = select(line_ / 10u, 31u, line_ < 10u); } else if (i == 1u) { which = line_ % 10u; }
  else if (i > 2u) { var words = WORDS; let w = words[u32(own * 397.0) % 4u]; let n = i - 3u; which = (select(w.x, w.y, n > 3u) >> (5u * (n % 4u))) & 31u; }
  if (which >= 24u) { return 0.0; }
  var letters = LETTERS; return f32((letters[which] >> (29u - u32(d.y) * 5u - x)) & 1u);
}
fn car_look(k: Car) -> Surface {
  coat = 0.0; shines = vec3f(0);
  let p = k.at; let night = frame.lamp.w;
  // dirt has its causes: the road throws it at the sills, wheels behind themselves, and dust falls on what is flat
  let flank = abs(k.n.z) > max(abs(k.n.x), abs(k.n.y)); let top = abs(k.n.y) > max(abs(k.n.x), abs(k.n.z));
  let uv = select(select(p.zy, p.xz, top), p.xy, flank) + k.own * 7.3;
  let w = textureSampleGrad(wear_map, repeated, uv * 0.45, vec2f(k.px * 0.45, 0), vec2f(0, k.px * 0.45));
  let f = textureSampleGrad(wear_map, repeated, uv * 1.9, vec2f(k.px * 1.9, 0), vec2f(0, k.px * 1.9));
  // (most are washed now and then; some never)
  let big = k.part > 8u; let care = select(0.25 + 0.75 * k.own * k.own, 0.62 + 0.38 * k.own, big);
  let thrown = exp(-pow((p.x - 0.86) / 0.26, 2.0)) + exp(-pow((p.x + 1.92) / 0.24, 2.0));
  // (a lorry's wheels are larger, and nobody washes it)
  let low_ = select(1.0 - smoothstep(0.12, 0.66, p.y + (w.r - 0.5) * 0.3 - 0.16 * thrown), 1.0 - smoothstep(0.35, 1.95, p.y + (w.r - 0.5) * 1.1), big);
  let runs = textureSampleGrad(wear_map, repeated, vec2f(uv.x * 2.7, uv.y * 0.22), vec2f(k.px * 2.7, 0), vec2f(0, k.px * 0.22)).g;
  let dust = clamp(care * (0.8 * low_ * (0.55 + 0.7 * f.g) + 0.2 * smoothstep(0.55, 0.95, k.n.y) * (0.4 + w.g) + 0.10 * smoothstep(0.5, 0.8, runs) * (1.0 - abs(k.n.y))), 0.0, 0.85);
  let earth = vec3f(0.155, 0.132, 0.102) * (0.75 + 0.5 * f.r);
  // down there the car and the road keep the sky from each other
  let open = mix(0.35, 1.0, smoothstep(0.08, 0.62, p.y + 0.12 * k.n.y)) * mix(0.55, 1.0, smoothstep(-0.7, 0.35, k.n.y));
  switch (k.part) {
    case 1u: {
      coat = 1.0 - min(1.0, 1.35 * dust);
      return Surface(mix(k.tint * 0.94, earth, dust), k.n, mix(0.42, 0.9, dust), 0.25 * (1.0 - dust), open);
    }
    case 2u: {
      coat = 1.0 - 0.6 * dust;
      // through it: whoever looks in sees the seats, or out again on the other side
      let d = -k.see; let room = vec3f(1.0, 0.34, 0.72); let mid = vec3f(-0.35, 1.28, 0.0);
      let t3 = (sign(d) * room - (p - mid)) / select(d, vec3f(1e-4), abs(d) < vec3f(1e-4)); let t = max(0.0, min(t3.x, min(t3.y, t3.z)));
      let q = p + d * t;
      var in_ = vec3f(0.012, 0.0125, 0.014) * (0.6 + 0.8 * f.r) * (frame.sky.r + frame.side.r) * 0.5;
      let out_ = smoothstep(0.98, 1.16, q.y) * (1.0 - smoothstep(1.2, 1.56, q.y));
      var clear = out_ * (1.0 - smoothstep(0.62, 0.72, abs(q.z) * step(abs(t - t3.x), 1e-3)));
      for (var i = 0; i < 2; i++) {
        let s = (select(-0.28, -1.12, i == 1) - p.x) / select(d.x, 1e-4, abs(d.x) < 1e-4); let h = p + d * s;
        if (s > 0.0 && s < t) {
          let z = abs(abs(h.z) - 0.37); let seat = max(within(max(z - 0.21, h.y - 1.0), 0.03), within(length(max(vec2f(z - 0.07, abs(h.y - 1.12) - 0.05), vec2f(0))) - 0.05, 0.02));
          clear *= 1.0 - seat; in_ = mix(in_, in_ * 1.9, seat);
        }
      }
      shines = in_ + clear * from_sky(vec3f(0, 0.25, 0)) * 0.11;
      return Surface(mix(vec3f(0.006), earth, 0.5 * dust), k.n, mix(0.12, 0.8, dust), 0.0, open);
    }
    case 9u, 10u: {
      // A flat pane in its rubber. Behind it a cab, or a hall with seats, a light under its ceiling, and the windows of the other side.
      coat = 1.0 - 0.6 * dust; let hall = k.part == 10u; let front = k.n.x > 0.7; let wide = max(k.tint.z * 4.0, 0.2); let tall = select(0.75, 1.1, hall);
      let e = min(min(k.tint.x, 1.0 - k.tint.x) * wide, min(k.tint.y, 1.0 - k.tint.y) * tall);
      let bar = select(0.0, within(abs(k.tint.y - 0.73) * tall - 0.012, k.px), hall && flank && wide < 2.0);
      let rubber = max(within(e - 0.035, k.px), bar);
      let d = -k.see; let deep = select(vec2f(3.0, 2.2), vec2f(1.5, 2.1), !hall); let g = max(abs(select(d.x, d.z, flank)), 1e-3);
      let t = min(select(deep.x, deep.y, flank) / g, 4.0); let q = vec3f(0, k.tint.y * tall, 0) + d * t;
      // light comes in at the other side, where that has a window: between its posts, over its sill and under its ceiling
      let u = fract(k.tint.x + q.x / (wide * 1.1)); let across_ = select(0.35, 1.0, flank);
      var clear = across_ * smoothstep(0.0, 0.12, q.y) * (1.0 - smoothstep(tall - 0.16, tall, q.y)) * smoothstep(0.02, 0.07, u) * (1.0 - smoothstep(0.93, 0.98, u)) * select(step(abs(q.x), 1.3), 1.0, hall);
      var in_ = vec3f(0.013, 0.0135, 0.015) * (0.6 + 0.8 * f.r) * (frame.sky.r + frame.side.r) * 0.6;
      // backs of seats, a row on this side of the aisle and one beyond it
      for (var i = 0; i < 2; i++) {
        let s = select(0.45, 1.55, i == 1) / g; let h = vec2f(k.tint.x * wide, k.tint.y * tall) + vec2f(select(d.z, d.x, flank), d.y) * s;
        let c = vec2f((fract(h.x / 0.78) - 0.5) * 0.78, h.y - select(0.0, 0.05, hall)); let seat = within(length(max(abs(c) - vec2f(0.13, 0.32), vec2f(0))) - 0.07, 0.02 + k.px) * select(select(step(abs(h.x - 0.5 * wide), 0.6), 1.0, hall), step(0.95, f32(i)) * 0.3, front);
        clear *= 1.0 - seat; in_ = mix(in_, in_ * vec3f(1.7, 1.9, 2.5), seat);
      }
      // a windscreen has the dashboard behind its lower edge, pale with dust and the light from above
      if (front) { in_ = mix(in_, in_ * 2.2, 1.0 - smoothstep(0.10, 0.16, k.tint.y * tall + d.y * 0.3 / g)); clear *= 0.4; }
      // (whoever rides a bus at night is seen from the street)
      if (hall) { in_ += select(1.0, 0.3, front) * k.on * night * (vec3f(0.17, 0.18, 0.17) * (0.35 + 0.65 * smoothstep(-0.3, 1.0, q.y)) * (1.0 - 0.8 * clear) + vec3f(1.5, 1.55, 1.45) * within(abs(q.y - tall - 0.05) - 0.05, 0.05)); }
      shines = (in_ + clear * from_sky(vec3f(0, 0.25, 0)) * 0.13) * (1.0 - rubber);
      coat *= 1.0 - rubber;
      // no pane is quite flat
      let wave = vec3f(noise(uv * 2.1 + 3.0) - 0.5, noise(uv * 1.7 + 19.0) - 0.5, noise(uv * 1.9 + 41.0) - 0.5) * 0.018;
      return Surface(mix(mix(vec3f(0.006), earth, 0.5 * dust), vec3f(0.014), rubber), normalize(k.n + wave), mix(mix(0.12, 0.8, dust), 0.85, rubber), 0.0, open);
    }
    case 11u: {
      // Sheets a metre and a quarter wide on a frame, riveted along their edges: each lies a little otherwise and bulges, which is seen in what it mirrors, and rain runs down from its upper edge.
      let fade = 1.0 - smoothstep(0.004, 0.014, k.px); let side_ = 1.0 - smoothstep(0.35, 0.6, abs(k.n.y));
      let s = select(p.z, p.x, flank) / 1.25 + 0.5; let sheet = floor(s); let j = (0.5 - abs(fract(s) - 0.5)) * 1.25;
      let seam = line(j, 0.003, k.px) * side_; let rivet = within(length(vec2f(j - 0.03, (fract(p.y / 0.1) - 0.5) * 0.1)) - 0.006, k.px) * fade * side_;
      let bulge = vec2f(noise(vec2f(s * 2.3, p.y * 1.4 + sheet * 7.0)), noise(vec2f(s * 1.9 + 31.0, p.y * 1.9 + sheet * 3.0))) - 0.5;
      let tilt = (vec2f(hash(vec2f(sheet, 3.0)), hash(vec2f(sheet, 9.0))) - 0.5) * 0.012 + bulge * 0.03;
      let grime = care * side_ * (0.17 + 0.5 * smoothstep(0.4, 0.78, runs) * smoothstep(0.32, 0.62, noise(vec2f(uv.x * 0.9, uv.y * 0.35 + 5.0)))) * smoothstep(0.25, 0.8, w.g + 0.25);
      // (what it stirs up closes in behind it: its back is the dirtiest of all, up to where one can reach and over it)
      let back = smoothstep(0.6, 0.9, -k.n.x) * (1.0 - smoothstep(0.8, 3.3, p.y + (w.r - 0.5) * 1.6));
      let soot = clamp(dust + care * (0.35 * rivet + 0.55 * back * (0.5 + 0.7 * f.g)), 0.0, 0.88);
      coat = 0.75 * (1.0 - min(1.0, 1.25 * soot + grime));
      var c = mix(k.tint * 0.9, vec3f(0.075, 0.072, 0.064), grime); c = mix(c, earth * 0.8, soot); c *= 1.0 - 0.65 * seam;
      let way = select(vec3f(0, tilt.y, tilt.x), vec3f(tilt.x, tilt.y, 0), flank) * side_;
      return Surface(c, normalize(k.n + way), mix(0.45, 0.9, max(soot, grime)), 0.1 * (1.0 - soot), open);
    }
    case 12u: {
      // rows of small lamps behind a dark pane, some of which are lit: its number and where it goes
      coat = 1.0 - 0.6 * dust; let wide = max(k.tint.z * 4.0, 0.2);
      let size = wide / 72.0; let g = vec2f((1.0 - k.tint.x) * wide, (1.0 - k.tint.y) * 0.3) / size; let soft = max(k.px / size, 0.15);
      let ink = sign_dot(floor(g) - vec2f(3.0, floor((0.3 / size - 6.0) * 0.5)), k.own);
      let lit_ = ink * mix(within(length(fract(g) - 0.5) - 0.36, soft), 0.4, smoothstep(0.4, 1.0, soft));
      shines = k.on * lit_ * vec3f(1.0, 0.42, 0.04) * (1.6 + 1.6 * night) * (1.0 - dust);
      return Surface(mix(vec3f(0.008), earth, 0.4 * dust), k.n, 0.3, 0.0, open);
    }
    case 4u, 5u: {
      // behind a clear cover, a hand deep: what is there moves against its frame as one goes by
      coat = 1.0 - dust; let head = k.part == 4u;
      let lean = clamp(vec2f(k.see.z * sign(p.z), k.see.y) / max(abs(k.see.x), 0.35), vec2f(-1.2), vec2f(1.2));
      let q = clamp(k.tint.xy - lean * vec2f(0.10, 0.16), vec2f(0), vec2f(1)); let soft = max(k.px * 4.0, 0.02);
      // the outer end of each is the indicator, amber when it is bright
      let turns = select(0.0, 1.0, (k.says & select(2u, 4u, p.z > 0.0)) != 0u) * within(abs(q.x - 0.88) - 0.09, soft) * (1.0 - 0.7 * dust);
      let amber = turns * (2.2 + 5.0 * night) * vec3f(1.0, 0.27, 0.008);
      let rim = 1.0 - smoothstep(0.0, 0.10, min(min(q.x, 1.0 - q.x), min(q.y, 1.0 - q.y)));
      if (head) {
        // two bowls beside each other, a lens in each, and a strip under them that burns by day too
        let b = vec2f(fract(q.x * 2.0) - 0.5, (q.y - 0.56) * 1.15); let r = length(b);
        let bowl = within(r - 0.40, soft); let lens = within(r - 0.19, soft); let strip = within(abs(q.y - 0.11) - 0.055, soft);
        let facet = 0.75 + 0.25 * sin(atan2(b.y, b.x) * 14.0) * (1.0 - smoothstep(0.003, 0.012, k.px));
        var c = mix(vec3f(0.022), vec3f(0.55, 0.57, 0.6) * facet * (0.35 + 1.6 * r), bowl);
        c = mix(c, vec3f(0.10, 0.11, 0.125) + 0.4 * smoothstep(0.16, 0.0, length(b - vec2f(-0.06, 0.07))), lens);
        c = mix(c, vec3f(0.5), strip); c *= 1.0 - 0.75 * rim;
        shines = k.on * (1.0 - 0.8 * dust) * vec3f(1.0, 0.95, 0.86) * (night * (26.0 * within(r - 0.15, 0.12) + 2.2 * bowl) + (0.55 + 3.0 * night) * strip) + amber;
        return Surface(mix(c, earth, dust), k.n, 0.25, 0.45 * bowl, open);
      }
      // a red cover with ribs in it: a guide of light that runs round near its frame, a darker chamber within, and near the middle of the car the white one for going back
      let ribs = 1.0 - 0.3 * (1.0 - smoothstep(0.002, 0.008, k.px)) * step(0.5, fract(q.x * 26.0));
      let white = within(abs(q.x - 0.12) - 0.09, soft) * within(abs(q.y - 0.5) - 0.3, soft);
      let b = q - vec2f(0.61, 0.5); let r = length(b * vec2f(1.6, 2.6)); let round_ = length(max(abs(b) - vec2f(0.24, 0.2), vec2f(0))) + min(max(abs(b.x) - 0.24, abs(b.y) - 0.2), 0.0); let ring = within(abs(round_ - 0.07) - 0.035, soft);
      var c = mix(vec3f(0.13, 0.004, 0.005) * (0.6 + 0.8 * q.y), vec3f(0.36, 0.014, 0.013), ring) * ribs; c = mix(c, vec3f(0.34, 0.33, 0.33) * ribs, white); c *= 1.0 - 0.8 * rim;
      shines = k.on * night * (1.0 - white) * (1.0 - 0.7 * rim) * ribs * vec3f(1.0, 0.035, 0.022) * (0.4 + 3.4 * ring + 1.4 * exp(-r * r * 5.0)) * (1.0 - 0.7 * dust) + amber;
      // braking shows by day too, and so does the white one
      if ((k.says & 1u) != 0u) { shines += (1.0 - white) * (1.0 - 0.6 * rim) * (1.0 - turns) * ribs * vec3f(1.0, 0.03, 0.018) * (1.1 + 4.0 * night) * (0.8 + 1.8 * ring + 1.2 * exp(-r * r * 5.0)) * (1.0 - 0.6 * dust); }
      if ((k.says & 8u) != 0u) { shines += white * ribs * vec3f(1.0, 0.95, 0.88) * (1.3 + 5.0 * night) * (1.0 - 0.6 * dust); }
      return Surface(mix(c, earth, dust), k.n, 0.3, 0.0, open);
    }
    case 6u: {
      // a plate in its recess: a white field, a coloured band over it, and letters nobody can read
      let q = (k.tint.xy - vec2f(0.5, 0.48)) * vec2f(1.0, 0.72); let soft = max(k.px * 2.5, 0.006);
      let on_it = within(box(q, vec2f(0.31, 0.28)), soft); let field = within(box(q, vec2f(0.298, 0.262)), soft);
      let i = floor((q.x + 0.24) / 0.0686); let g = vec2f(fract((q.x + 0.24) / 0.0686), (q.y + 0.13) / 0.27);
      let bit = floor(g * vec2f(4.0, 5.0)); let ink = step(0.42, hash(vec2f(i * 5.0 + bit.x, bit.y + floor(k.own * 991.0)))) * step(g.x, 0.76) * step(0.0, g.y) * step(g.y, 1.0) * step(0.0, i) * step(i, 6.0);
      var c = mix(vec3f(0.015), vec3f(0.3), on_it); c = mix(c, vec3f(0.58, 0.59, 0.57), field);
      c = mix(c, vec3f(0.06, 0.11, 0.3), field * within(abs(q.y - 0.215) - 0.035, soft));
      c = mix(c, vec3f(0.035, 0.05, 0.13), field * mix(ink, 0.5 * step(0.0, g.y) * step(g.y, 1.0) * step(abs(q.x), 0.24), smoothstep(0.004, 0.011, k.px)) * 0.9);
      shines = c * k.on * night * vec3f(0.5, 0.47, 0.4) * on_it;
      return Surface(mix(c, earth, 0.6 * dust), k.n, 0.55, 0.0, open);
    }
    case 7u: {
      // (a wheel's metres are its own radius) rubber: grey where it has dried, brown where it rolled
      let r = length(p.xy); let sand = 0.16 + 0.34 * care * smoothstep(0.3, 0.75, w.g + 0.2 * f.r);
      let tread = step(0.985, r) * (1.0 - smoothstep(0.004, 0.012, k.px)) * step(0.55, fract(atan2(p.y, p.x) * 11.0 + abs(p.z) * 5.0));
      return Surface(mix(vec3f(0.017, 0.017, 0.018), vec3f(0.085, 0.074, 0.06), sand) * (1.0 - 0.6 * tread), k.n, 0.93, 0.0, 0.62);
    }
    case 8u: {
      // the dust of its brake on the rim, most of it deep in
      let black = clamp(care * (0.35 + 0.6 * f.g) * (1.25 - length(p.xy)), 0.0, 0.8);
      return Surface(mix(k.tint, vec3f(0.045, 0.038, 0.032), black), k.n, mix(0.28, 0.85, black), 0.75 * (1.0 - black), 0.6);
    }
    default: { return Surface(mix(k.tint, earth, dust * 0.8), k.n, 0.82, 0.0, open); }
  }
}
/// How something faces in the world whose own way is `n1` and was `n0`: `n` and `see` are that and the way to the eye there, `see0` the latter in its own metres
fn as_turned(n: vec3f, see: vec3f, n0: vec3f, see0: vec3f, n1: vec3f) -> vec3f {
  let d = n1 - n0; let t0 = cross(n0, see0); let t = cross(n, see); let l = length(t0) * length(t);
  if (dot(d, d) < 1e-9 || l < 1e-4) { return n; }
  let a0 = normalize(t0); let a = normalize(t);
  return normalize(n + a * dot(a0, d) + cross(n, a) * dot(cross(n0, a0), d));
}
/// What a coat or a pane mirrors in a street: the sky, but low down what stands about, a dark band with a ragged top, and the road.
fn street_round(r: vec3f, at: vec3f) -> vec3f {
  let a = atan2(r.z, r.x) * 5.0 + dot(floor(at.xz / 9.0), vec2f(1.7, 2.3));
  let high = 0.05 + 0.16 * noise(vec2f(a, 3.0)) + 0.05 * noise(vec2f(a * 4.0, 7.0));
  let stands = (1.0 - smoothstep(high - 0.05, high + 0.08, r.y)) * smoothstep(-0.12, 0.02, r.y);
  return mix(mirrored(r), frame.side.rgb * 0.16 + frame.ground.rgb * 0.12, stands * 0.85);
}
/// what the clear coat adds to the light `c` that comes from under it
fn coated(c: vec3f, n: vec3f, see: vec3f, at: vec3f, sun: f32, open: f32) -> vec3f {
  if (coat <= 0.0) { return c; }
  let nv = max(dot(n, see), 1e-3); let part = (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * coat; let r = reflect(-see, n);
  // the sun in it, as small as it is
  let h = normalize(see + frame.lamp.xyz); let nh = max(dot(n, h), 0.0); let nl = max(dot(n, frame.lamp.xyz), 0.0); let d = nh * nh * (0.0036 * 0.0036 - 1.0) + 1.0;
  let spot = min(0.0036 * 0.0036 / (PI * d * d) * 0.25 / max(nl * nv, 0.05), 60.0) * nl * (0.04 + 0.96 * pow(1.0 - max(dot(see, h), 0.0), 5.0));
  return c * (1.0 - part) + street_round(r, at) * part * mix(0.5, 1.0, open) + frame.sun.rgb * spot * sun * coat;
}
