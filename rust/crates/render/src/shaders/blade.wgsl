#include "sward.wgsl"
#include "light.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
// What stands and lies on the ground near the eye, planted here on a picture of the ground from above (field.wgsl): blades of grass (flora/sward.ts of the
// web game), with TUFT clumps of rough grass farther off (flora/tufts.ts), with FALLEN the leaves on a wood's floor (flora/litter.ts). Nothing switches:
// each has a rank, the share that is drawn falls with distance, the last few shrink, and the rest grow to cover for what is gone.
struct Field { /// the picture's west and north edge, dots a metre, dots a side
  box: vec4f, /// the height it counts from; how much is drawn; metres a dot of the screen covers a metre away; how far things stand
  how: vec4f }
@group(1) @binding(0) var<uniform> field: Field;
@group(1) @binding(1) var field_map: texture_2d<f32>;
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec3f, /// how far up the blade, its own number, how mown, how deep in the sward
  @location(2) own: vec4f }

fn texel(c: vec2i) -> vec4f { let n = i32(field.box.w); return textureLoad(field_map, clamp(c, vec2i(0), vec2i(n - 1)), 0); }
/// Height, how much is grass, how tall it is, how much litter. Where nothing grows the height is a road's or a roof's, and no blade's business.
fn field_at(p: vec2f) -> vec4f {
  let q = (p - field.box.xy) * field.box.z - 0.5; let f = fract(q); let i = vec2i(floor(q));
  let a = texel(i); let b = texel(i + vec2i(1, 0)); let c = texel(i + vec2i(0, 1)); let d = texel(i + vec2i(1, 1));
  let w = vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  let on = w * step(vec4f(0.002), vec4f(a.y + a.w, b.y + b.w, c.y + c.w, d.y + d.w)) + 1e-7;
  let s = on.x + on.y + on.z + on.w;
  return vec4f((a.x * on.x + b.x * on.y + c.x * on.z + d.x * on.w) / s + field.how.x, dot(vec4f(a.y, b.y, c.y, d.y), w), (a.z * on.x + b.z * on.y + c.z * on.z + d.z * on.w) / s, dot(vec4f(a.w, b.w, c.w, d.w), w));
}
fn quarter(v: vec2f, h: f32) -> vec2f { let k = floor(h * 4.0); if (k < 1.0) { return v; } if (k < 2.0) { return vec2f(1.0 - v.y, v.x); } if (k < 3.0) { return 1.0 - v; } return vec2f(v.y, 1.0 - v.x); }
/// the i-th of a row of places in a square metre, any first part of which is an even scatter
fn scatter(i: u32) -> vec2f { return fract(vec2f(0.5) + f32(i) * vec2f(0.7548777, 0.5698403)); }
/// of a fallen leaf by its own number: 0 an oak's, with round lobes, 1 a maple's, with five points, 2 a plain one with teeth
fn leaf_kind(own: f32) -> u32 { return select(select(2u, 1u, own < 0.6), 0u, own < 0.34); }
/// How far inside a leaf's edge a place is, less than nothing outside; `p`: across from -0.5 to 0.5 and up from its foot, 0 to 1. `fine`: how much is seen of lobes and teeth
fn leaf_edge(kind: u32, p: vec2f, fine: f32) -> f32 {
  let x = abs(p.x); let y = clamp(p.y, 0.0, 1.0); let stalk = 0.022 - x - 0.03 * step(0.3, y);
  if (kind == 1u) {
    let q = vec2f(x, y - 0.4); let a = atan2(q.x, q.y); let l = length(q);
    let points = pow(abs(cos(a * 2.5 * (1.0 - 0.06 * a))), 0.8);
    return max(stalk, mix(0.4, 0.22 + 0.34 * points * (1.0 - 0.13 * a), fine) + 0.02 * fine * sin(a * 31.0) - l);
  }
  let t = (y - 0.12) / 0.88; if (t < 0.0) { return stalk; }
  let bow = 0.48 * pow(max(sin(3.14159 * pow(t, select(0.72, 1.2, kind == 0u))), 0.0), 0.8);
  let edge = select(1.0 - 0.05 * fine * fract(t * 13.0), 1.0 - fine * (0.24 - 0.24 * cos(t * 26.0 + x * 5.0)), kind == 0u);
  return max(stalk, bow * edge - x);
}
const NOWHERE = V(vec4f(0, 0, -1, 1), vec3f(0), vec3f(0, 1, 0), vec4f(0));
/// from its rank and the ground under it: how much of it stands, and how many of the rest it stands for
@vertex fn vertex(@builtin(vertex_index) index: u32, @location(0) cell_: vec3f) -> V {
#if FALLEN
  let nth = index / 6u; let k = index % 6u;
#else
  let segs = u32(cell_.z); let nv = segs * 2u + 1u; let nth = index / nv; let k = index % nv;
#endif
#if TUFT && !FALLEN
  // seven blades to a clump, 900 clumps to a patch of 16 m
  let clump = nth / 7u; let mine = nth % 7u;
  // (from as near as it can be: what is not drawn in any case is not asked for)
  let eye2 = frame.eye.xz; let least = distance(eye2, clamp(eye2, cell_.xy - 8.0, cell_.xy + 24.0));
  if ((f32(clump) + 0.5) / 900.0 > min(1.0, pow(max(least, 1.0) / (field.how.w * 0.2083), -1.2)) * min(field.how.y, 1.0) * 1.7) { return NOWHERE; }
  let plant = rooted(cell_.xy, clump, 16.0); let root0 = plant.at;
  let r1 = hash(root0 * 3.1);
  let rnd = fract(r1 * 7.0 + f32(mine) * 0.381);
  let about = 6.2831853 * fract(f32(mine) * 0.618 + r1) + (rnd - 0.5) * 1.9;
  let root2 = root0 + vec2f(cos(about), sin(about)) * mix(0.05, 0.26, r1 * r1) * sqrt(f32(mine) / 7.0) * (0.5 + fract(rnd * 19.3));
#else
  // sixteen square metres to a patch, each turned its own way
  let sub = nth % 16u; let i = nth / 16u;
  let cell = cell_.xy + vec2f(f32(sub % 4u), f32(sub / 4u)); let ch = hash(cell);
#if FALLEN
  let root2 = cell + quarter(scatter(i), ch);
#else
  let eye2 = frame.eye.xz; let least = distance(eye2, clamp(eye2, cell - 0.7, cell + 1.7));
  if ((f32(i) + 0.5) / 1600.0 > min(1.0, pow(6.0 / max(least, 0.01), 1.6)) * field.how.y) { return NOWHERE; }
  let plant = rooted(cell, i, 1.0); var root2 = plant.at;
#endif
  let rnd = fract(hash(vec2f(f32(i) * 0.37, 7.7)) + ch * 7.31);
#endif
  let rnd2 = fract(rnd * 57.31); let rnd3 = fract(rnd * 313.7);
#if TUFT && !FALLEN
  let g = field_at(root0);
#else
  let g = field_at(root2);
#endif
  let eye = frame.eye.xyz; let far = distance(eye, vec3f(root2.x, g.x, root2.y)); let reach = field.how.w;
#if FALLEN
  let rank = (f32(i) + 0.5) / 170.0;
  let keep = min(1.0, pow(5.0 / max(far, 0.01), 1.3)) * field.how.y;
  let stay = (1.0 - smoothstep(keep * 0.75, keep, rank)) * smoothstep(0.0, 0.1, g.w - rnd2) * (1.0 - smoothstep(reach * 0.6, reach, far)) * (1.0 - smoothstep(0.1, 0.5, frame.lies.w));
  if (stay <= 0.0) { return NOWHERE; }
  let up = normalize(vec3f(field_at(root2 - vec2f(0.5, 0)).x - field_at(root2 + vec2f(0.5, 0)).x, 1, field_at(root2 - vec2f(0, 0.5)).x - field_at(root2 + vec2f(0, 0.5)).x));
  let yaw = rnd3 * 6.2831853; let kind = leaf_kind(rnd);
  // (five to eleven centimetres, and most of them small; farther off fewer and larger ones stand for all)
  let size = (0.05 + 0.06 * rnd2 * rnd2 + select(0.0, 0.015, kind == 1u)) * stay * min(pow(max(keep / max(field.how.y, 0.01), 0.05), -0.3), 1.8);
  var along = vec3f(cos(yaw), 0, sin(yaw)); along = normalize(along - up * dot(along, up));
  // most lie nearly flat, a few stand on edge against the others; all are curled
  let roll = (rnd2 - 0.5) * abs(rnd2 - 0.5) * 3.4;
  // three pairs of corners from its foot to its tip, each turned a little further than the one before: dry leaves twist (its outline is `leaf_edge`)
  let q = vec2f(f32(k % 2u) - 0.5, f32(k / 2u) * 0.5 - 0.5) * vec2f(array(0.62, 1.0, 0.56)[kind], 1.0);
  let own_roll = roll + q.y * (fract(rnd * 31.7) - 0.5) * 2.6;
  let across = normalize(cross(up, along) * cos(own_roll) + up * sin(own_roll)); let face = normalize(cross(along, across));
  let curl = 0.2 + 1.1 * rnd3 * rnd3;
  let p = along * q.y * size + across * q.x * size + face * size * curl * (q.y * q.y + 1.6 * q.x * q.x);
  let at = vec3f(root2.x, g.x + 0.008 + size * 0.12 * abs(roll) + 0.012 * rnd3, root2.y) + p;
  var n = normalize(face - along * q.y * 2.0 * curl - across * q.x * 3.0 * curl);
  if (n.y < 0.0) { n = -n; }
  return V(frame.clip * vec4f(at, 1), at, n, vec4f(q.y + 0.5, f32(k % 2u) - 0.5, rnd, clamp((at.y - g.x) / 0.05, 0.0, 1.0)));
#else
  // tall grass has fewer and bigger blades than a lawn
  let wild = smoothstep(0.12, 0.4, g.z);
#if TUFT
  let rank = (f32(clump) + 0.5) / 900.0;
  // (reeds stand thick in some places and thin in others)
  let keep = min(1.0, pow(max(far, 1.0) / (reach * 0.2083), -1.2)) * min(field.how.y, 1.0) * mix(1.0, 0.3 + 1.4 * noise(root0 * 0.33 + 5.0), smoothstep(0.5, 0.8, g.z));
  // each comes and goes at its own distance: there is no line where the blades end or the clumps do
  let own_far = far * (0.75 + 0.5 * rnd2);
  var stay = (1.0 - smoothstep(keep * 0.7, keep, rank)) * smoothstep(14.0, 34.0, own_far) * (1.0 - smoothstep(reach * 0.5, reach, own_far)) * smoothstep(0.14, 0.32, g.z) * smoothstep(0.0, 0.15, g.y - rnd2 * 0.9);
  if (stay <= 0.0) { return NOWHERE; }
  let h = g.z * 0.85 * stay * (0.6 + 0.6 * rnd) * (0.45 + 0.85 * noise(root0 * 0.16) + 0.35 * (noise(root0 * 0.9) - 0.5));
  let yaw = about; let lean = 0.15 + 0.5 * rnd2;
#else
  let rank = (f32(i) + 0.5) / 1600.0;
  let keep = min(1.0, pow(6.0 / max(far, 0.01), 1.6)) * field.how.y;
  let drawn = keep * mix(1.0, 0.28, wild);
  // (what is wild comes up out of a crown no wider than a hand)
  root2 = mix(root2, plant.mid, 0.7 * wild);
  var stay = 1.0 - smoothstep(drawn * 0.7, drawn, rank);
  // a lawn is its painted ground sooner than a meadow is
  let ends = reach * mix(0.62, 1.0, wild);
  stay *= 1.0 - smoothstep(ends * 0.45, ends, far * (0.8 + 0.2 * rnd3));
  if (stay <= 0.0) { return NOWHERE; }
  // Where a lawn ends its blades are short and lean out over the edge: nothing stands beside them that would hold them up. (The picture of the ground is coarse: they stand as far as it says a third of a dot is grass.)
  var over = vec3f(0); var low = 1.0; var cover = g.y;
  if (g.y < 0.97 && far < 16.0) {
    let s = vec2f(field_at(root2 + vec2f(0.15, 0)).y - field_at(root2 - vec2f(0.15, 0)).y, field_at(root2 + vec2f(0, 0.15)).y - field_at(root2 - vec2f(0, 0.15)).y);
    let steep = smoothstep(0.25, 0.8, length(s)) * (1.0 - wild) * (1.0 - smoothstep(10.0, 16.0, far));
    if (steep > 0.0) { over = -vec3f(s.x, 0, s.y) / length(s) * steep * (0.5 + 1.3 * rnd3); low = 1.0 - steep * (0.2 + 0.35 * rnd2); cover = mix(cover, smoothstep(0.12, 0.5, cover), steep); }
  }
  // where the cover is thin, the blades that are left stand together
  stay *= smoothstep(0.0, 0.18, cover - 0.92 * mix(smoothstep(0.18, 0.82, noise(root2 * 1.7 + 5.0)) * 0.8 + 0.2 * rnd2, rnd2, smoothstep(0.3, 0.9, cover)));
  if (stay <= 0.0) { return NOWHERE; }
  // neighbours share a height and a way to lean
  // (short where it runs out: shoes, the mower's wheel and salt keep it down along a walk)
  stay *= mix(mix(0.4, 0.85, rnd2), 1.0, smoothstep(0.35, 0.95, cover));
  let as_ = stalk(plant, vec3f(rnd, rnd2, rnd3), g.z, wild); let h = as_.high * stay; let yaw = as_.yaw; let lean = as_.lean;
#endif
#if TUFT
  let over = vec3f(0); let low = 1.0;
#endif
  let face = vec3f(cos(yaw), 0, sin(yaw)); let side = vec3f(-face.z, 0, face.x);
  // gusts run downwind over the field; a mown blade hardly moves
  let wd = vec2f(0.848, 0.53); let time = frame.eye.w;
  let gust = noise(root2 * 0.09 - wd * time * 0.55) * 1.3 + noise(root2 * 0.4 - wd * time * 1.5) * 0.5 - 0.55;
  let push = vec3f(wd.x, 0, wd.y) * (gust * 0.5 + sin(time * (3.0 + 2.0 * rnd) + rnd * 60.0) * 0.07) * 0.45 * mix(0.12, 1.0, wild);
  let last = k == nv - 1u; let x = select(select(-1.0, 1.0, k % 2u == 1u), 0.0, last);
  let t = f32(k / 2u) / f32(segs); let it = 1.0 - t;
  let root = vec3f(root2.x, g.x - 0.012, root2.y);
  // a blade keeps its length: what it leans it loses in height
  let tip = face * lean + push + over; let high = inverseSqrt(1.0 + dot(tip, tip));
  let p2 = (vec3f(0, 1, 0) + tip) * high * h * low; let p1 = (vec3f(0, 0.62 * h * mix(1.0, high, 0.5), 0) + tip * h * 0.12) * low;
  let curve = 2.0 * it * t * p1 + t * t * p2;
  let tangent = normalize(2.0 * it * p1 + 2.0 * t * (p2 - p1) + vec3f(0, 1e-5, 0));
  let n = normalize(cross(side, tangent));
  // as wide as a leaf, wider for the blades left out, and never under a dot it would flicker in
#if TUFT
  var w = max(0.03 * (0.7 + 0.6 * rnd) * pow(max(keep, 0.05), -0.5), field.how.z * far * 1.1) * smoothstep(0.0, 0.25, stay);
#else
  // (on a lawn the painted ground covers for most of those left out: blades as wide as fingers would stand there like pegs)
  var w = max(0.0081 * as_.wide * mix(mix(0.74, 0.8, wild), 1.0, smoothstep(4.0, 16.0, far)) * pow(max(keep, 0.004), mix(-0.36, -0.55, wild)), field.how.z * far * 0.9) * smoothstep(0.0, 0.25, stay);
#endif
  let to = normalize(eye - root - curve);
  // (thin where it comes out of the ground)
  w *= select(1.0, mix(0.42, 1.0, smoothstep(0.0, 0.34, t)), segs > 1u) * (1.0 - pow(t, 1.6) * mix(0.85, 0.95, wild)) * (1.0 + 0.6 * (1.0 - abs(dot(to, n))));
  // (what stands on the ground stands in what has settled: five centimetres leave a mown lawn its tips)
  let at = root + curve + side * x * w * 0.5 - vec3f(0, 0.05 * frame.lies.w, 0);
  // a blade is a gutter and not a ribbon: its two halves face apart
  // (a crown is one plant and of one colour)
  return V(frame.clip * vec4f(at, 1), at, normalize(n + side * x * 0.45), vec4f(t, mix(rnd, plant.crown, 0.55), 1.0 - wild, 1.0 - clamp(curve.y / max(g.z * 0.8, 0.01), 0.0, 1.0)));
#endif
}
@fragment fn fragment(v: V) -> @location(0) vec4f {
  let to = frame.eye.xyz - v.at; let off = length(to); let e = to / off; let sun = frame.lamp.xyz;
  var n = normalize(v.n);
  if (dot(n, e) < 0.0) { n = -n; }
  let seen = sunlit_once(v.at, 0.1);
#if FALLEN
  let fine = 1.0 - smoothstep(4.0, 11.0, off); let kind = leaf_kind(v.own.z); let p = vec2f(v.own.y, v.own.x);
  let edge = leaf_edge(kind, p, fine);
  if (edge < 0.0) { discard; }
  // brown, straw, rust or still yellow, browner toward its edge, with ribs and the spots of what eats it
  let own = fract(v.own.z * 23.7); let old = textureSampleLevel(litter_map, repeated, vec2f(v.own.z * 7.3, 0.37), 5.0).rgb;
  let hue = select(select(select(vec3f(0.27, 0.19, 0.055), vec3f(0.17, 0.072, 0.038), own < 0.9), vec3f(0.25, 0.18, 0.105), own < 0.65), vec3f(0.155, 0.1, 0.056), own < 0.4);
  let spots = noise(p * 9.0 + v.own.z * 91.0); let x = abs(p.x);
  let rib = max(1.0 - smoothstep(0.008, 0.02, x), 0.6 * (1.0 - smoothstep(0.05, 0.16, abs(fract((p.y - x * 0.75) * 7.0) - 0.5)))) * (1.0 - smoothstep(1.5, 4.0, off));
  let c = mix(old * vec3f(1.6, 1.45, 1.3), hue, 0.65) * (0.72 + 0.5 * spots) * mix(0.62, 1.0, smoothstep(0.0, 0.09, edge)) * (1.0 + 0.28 * rib) * (0.55 + 0.6 * v.own.w);
  return vec4f(hazed(c * (frame.sun.rgb * max(dot(n, sun), 0.0) * seen + from_sky(n) * (0.5 + 0.5 * v.own.w) + lamps_over(v.at, n, 0.2)), v.at), 1);
#else
  // from some way off one dot is many blades: what each does by itself goes over into what they do together
  let many = smoothstep(6.0, 26.0, off); let own = mix(v.own.y, 0.45, many * 0.8); let t = mix(v.own.x, 0.5, many * 0.75);
  kept = anyhow(v.at.xz);
  let c = mix(grass(v.at.xz, t, own, 0.01) * (0.8 + 0.4 * own) * mix(shaded(v.own.x, 1.0 - v.own.z), 1.0, many) * (1.0 - 0.4 * frame.wet.x), frame.lies.rgb, 0.6 * frame.lies.w * smoothstep(0.3, 1.0, t));
  // light comes down through the blades above, and a low sun through more of them
  let path = mix(v.own.w, 0.45, many * 0.6) * mix(mix(0.65, 1.5, smoothstep(5.0, 24.0, off)), 0.75, v.own.z);
  let down = exp(-path * 0.9 / max(sun.y, 0.22)); let sky = exp(-path * 1.25);
  let nl = dot(n, sun); let side = 0.32 * length(sun.xz);
  let lamp = frame.sun.rgb * seen;
  var out = c * lamp * down * (0.62 * mix(max(nl, 0.0), side, many) + 0.5 * max(sun.y, 0.0));
  // through it: a blade passes about as much light as it throws back, yellower and purer than it went in
  let through = c * vec3f(1.08, 1.12, 0.46); let ahead = max(dot(e, -sun), 0.0);
  out += through * lamp * mix(down, 1.0, 0.4) * (1.05 * mix(max(-nl, 0.0), side, many) + (1.3 * pow(ahead, 4.0) + 2.2 * pow(ahead, 20.0)) * (0.3 + 0.7 * t));
  let hv = normalize(sun + e);
  out += lamp * down * pow(max(dot(n, hv), 0.0), 36.0) * (0.05 + 0.6 * pow(1.0 - max(dot(e, hv), 0.0), 5.0)) * 1.5 * (1.0 - smoothstep(3.0, 12.0, off));
  let around = from_sky(normalize(mix(vec3f(0, 1, 0), n, 0.35)));
  out += (c + through * 0.18) * around * sky;
  return vec4f(hazed(min(out, (frame.sun.rgb + around) * 0.6) + c * lamps_over(v.at, normalize(mix(vec3f(0, 1, 0), n, 0.3)), 0.06) * sky, v.at), 1);
#endif
}
