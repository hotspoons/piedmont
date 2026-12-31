// What a ray met: a number and a triangle, turned into a place in the scene and what it is made of. The scene's numbers lie
// in a few large buffers (arena.rs); a `Row` says what those of one part mean (world.rs).
struct Row { a: vec4u, b: vec4u, c: vec4f }
/// what stands still, and what moves or is near by only for now
@group(2) @binding(0) var still_: acceleration_structure;
@group(2) @binding(5) var near_: acceleration_structure;
@group(2) @binding(1) var<storage, read> rows: array<Row>;
/// two to a piece: its photograph and what grows on it
@group(2) @binding(4) var photos: binding_array<texture_2d<f32>, PHOTOS>;
struct Told {
  /// how many dots are traced, how many pictures are in the sum before this one, and another number for every one
  size: vec2u, before: u32, seed: u32,
  /// from surface to surface; m; how rough a thing may be and still have what it mirrors followed; how wide a dot is, a metre away
  bounces: u32, reach: f32, mirrors: f32, spread: f32,
  /// how far from the middle of a dot its ray goes; how many of the first rows moved; paths to a dot
  jitter: vec2f, moving: u32, rays: u32,
  /// the picture before: `clip` of its frame, and where its eye was; w: 1 if there was one
  was_clip: mat4x4f, was_eye: vec4f,
  /// how many dots the whole picture has, how hard noise is smoothed away
  whole: vec2u, smooth_: f32, lights: u32,
  /// half the picture's width and height a metre ahead; `x + y / m` is the depth of what is so far ahead
  lens: vec4f,
  /// how many lit windows are asked for their light; none: they are met by chance. How many places in the air before a dot are asked what lights them
  /// `first`: the row of dots with which this band of the picture begins
  /// `show`: what is shown in place of the picture (`shown` of lib.rs)
  panes: u32, beams: u32, first: u32, show: u32,
  /// how many stretches of road are lower than the sea and dry; from where to where each goes, and then how far beside it there is none
  dry: vec4u, dry_at: array<vec4f, 48>,
}
@group(3) @binding(16) var<uniform> told: Told;
const GROUND_ = 0u; const WAY_ = 1u; const HOUSE_ = 2u; const WATER_ = 3u; const THING_ = 4u; const LEAF_ = 5u; const WOOD_ = 6u; const FAR_ = 7u; const BLOCK_ = 8u; const GRASS_ = 9u; const WIRE_ = 10u; const SEA_ = 11u; const PUFF_ = 12u; const VEIL_ = 13u;
/// words to a corner, by kind
var<private> strides: array<u32, 14> = array(7u, 14u, 16u, 9u, 6u, 8u, 8u, 7u, 3u, 6u, 3u, 3u, 3u, 11u);

/// a triangle that was met: where its three corners begin, and how much of each there is
struct Tri { row: Row, kind: u32, chunk: u32, i: vec3u, w: vec3f }
fn tri_of(index: u32, prim: u32, bary: vec2f) -> Tri {
  let r = rows[index]; let kind = r.a.x & 0xffu; let chunk = r.a.x >> 8u & 0xffu; let ic = r.a.x >> 16u; let first = r.a.z + prim * 3u; let s = strides[kind];
  return Tri(r, kind, chunk, r.a.y + s * vec3u(word(ic, first), word(ic, first + 1u), word(ic, first + 2u)), vec3f(1.0 - bary.x - bary.y, bary));
}
fn one1(t: Tri, k: u32, o: u32) -> f32 { return bitcast<f32>(word(t.chunk, t.i[k] + o)); }
fn one2(t: Tri, k: u32, o: u32) -> vec2f { return vec2f(one1(t, k, o), one1(t, k, o + 1u)); }
fn one3(t: Tri, k: u32, o: u32) -> vec3f { return vec3f(one2(t, k, o), one1(t, k, o + 2u)); }
fn one4(t: Tri, k: u32, o: u32) -> vec4f { return vec4f(one2(t, k, o), one2(t, k, o + 2u)); }
fn sixteen(t: Tri, k: u32, o: u32) -> vec4f { return vec4f(unpack2x16snorm(word(t.chunk, t.i[k] + o)), unpack2x16snorm(word(t.chunk, t.i[k] + o + 1u))); }
fn all2(t: Tri, o: u32) -> vec2f { return one2(t, 0u, o) * t.w.x + one2(t, 1u, o) * t.w.y + one2(t, 2u, o) * t.w.z; }
fn all4(t: Tri, o: u32) -> vec4f { return one4(t, 0u, o) * t.w.x + one4(t, 1u, o) * t.w.y + one4(t, 2u, o) * t.w.z; }
fn all16(t: Tri, o: u32) -> vec4f { return sixteen(t, 0u, o) * t.w.x + sixteen(t, 1u, o) * t.w.y + sixteen(t, 2u, o) * t.w.z; }
fn all_uv(t: Tri) -> vec2f { return unpack2x16unorm(word(t.chunk, t.i.x + 4u)) * t.w.x + unpack2x16unorm(word(t.chunk, t.i.y + 4u)) * t.w.y + unpack2x16unorm(word(t.chunk, t.i.z + 4u)) * t.w.z; }
fn all8(t: Tri, o: u32) -> vec4f { return unpack4x8unorm(word(t.chunk, t.i.x + o)) * t.w.x + unpack4x8unorm(word(t.chunk, t.i.y + o)) * t.w.y + unpack4x8unorm(word(t.chunk, t.i.z + o)) * t.w.z; }
fn all8s(t: Tri, o: u32) -> vec4f { return unpack4x8snorm(word(t.chunk, t.i.x + o)) * t.w.x + unpack4x8snorm(word(t.chunk, t.i.y + o)) * t.w.y + unpack4x8snorm(word(t.chunk, t.i.z + o)) * t.w.z; }

/// What a place is. `ng`: how the triangle itself faces, to whoever looks; `thin`: what of the light comes through from behind; `open`: how much of it covers what is behind it;
/// `asked`: 1 a lamp and 2 a lit window, whose light is asked for by itself, 3 something in a room, whose glow is what goes round in there; `bends`: light goes on another way in it
struct Met { at: vec3f, ng: vec3f, n: vec3f, colour: vec3f, f0: vec3f, rough: f32, thin: vec3f, glow: vec3f, open: f32, asked: u32, bends: bool, lies: bool, /* m from here up to the ground a wall under it hangs from */ hangs: f32 }
/// a ray on its way to a light goes through water, and past what is all light itself
var<private> to_light: bool = false;

/// does a ray meet a leaf there, or go past it? `wide`: of the ray, m
fn leaf_there(t: Tri, wide: f32) -> bool {
  let kind = flora.kinds[(t.row.b.x & 0xffu) * 2u];
  // (some two hundred dots of a sheet to a metre of twig)
  return textureSampleLevel(leaf_sheet, around, all_uv(t), i32(kind.z), clamp(log2(max(wide * 200.0, 1.0)), 0.0, 4.0)).a > 0.5;
}

/// Smoke and fire: a ball of it in a cube, met by as many rays as it covers (puff.wgsl). `c` of its row: where, and half its size; `b`: its colour, and how much it covers with how much is its own light
fn puff_there(t: Tri, at: vec3f, d: vec3f) -> bool {
  // (a flash or a streak is the box itself)
  if (t.row.c.w < 0.0) { return !to_light && chance_() < unpack2x16float(t.row.b.w).x * 0.6; }
  let to = at - t.row.c.xyz; if (dot(to, d) > 0.0) { return false; }
  let past = to - d * dot(to, d); let r = length(past) / t.row.c.w; if (r > 1.0) { return false; }
  let q = past / t.row.c.w * 1.7 + t.row.c.xyz * 0.37; let n = noise(q.xy + q.z) * 0.65 + noise(q.zy * 2.3 + q.x) * 0.35;
  return chance_() < unpack2x16float(t.row.b.w).x * smoothstep(1.0, 0.25, r + (n - 0.5) * 1.1) * smoothstep(1.0, 0.8, r);
}
/// is a triangle there that has to be asked? `at`: where the ray goes through it
fn is_there(t: Tri, at: vec3f, d: vec3f, wide: f32) -> bool {
  if (t.kind == PUFF_) { return puff_there(t, at, d); }
  if (t.kind == LEAF_) { return leaf_there(t, wide); }
  if (to_light && (t.kind == WATER_ || t.kind == SEA_)) { return false; }
  if (t.kind == SEA_) { for (var i = 0u; i < told.dry.x; i++) {
    let r = told.dry_at[i * 2u]; let d = r.zw - r.xy; let q = at.xz - r.xy;
    if (length(q - d * clamp(dot(q, d) / max(dot(d, d), 0.01), 0.0, 1.0)) < told.dry_at[i * 2u + 1u].x) { return false; }
  } }
  return true;
}
/// The panes of a room are pictures and let no day in. What would have come in, and gone from wall to wall, is what `indoors` of indoors.wgsl says; here a thing in
/// the room gives it to what it stands by, so that corners are dark and a red sofa makes the wall beside it red.
fn in_room(colour: vec3f) -> vec3f { return colour * (0.95 * dot(from_sky(vec3f(0, 1, 0)), vec3f(0.2126, 0.7152, 0.0722)) + 0.02) * vec3f(1.3, 1.27, 1.22); }
/// how deep the ground lies under a place on the sea, m
fn deep_at(at: vec3f) -> f32 {
  var q: ray_query; rayQueryInitialize(&q, still_, RayDesc(RAY_FLAG_FORCE_OPAQUE, GROUND_MASK, 0.0, 60.0, at, vec3f(0, -1, 0))); while (rayQueryProceed(&q)) {}
  let r = rayQueryGetCommittedIntersection(&q); return select(r.t, 60.0, r.kind == RAY_QUERY_INTERSECTION_NONE);
}
/// `mask` of world.rs: the map's own pieces
const GROUND_MASK = 1u;
/// `d`: the way the ray came; `wide`: of it where it met this, m; `far`: of the eye from here
fn meet(r: RayIntersection, o: vec3f, d: vec3f, wide: f32) -> Met {
  let t = tri_of(r.instance_custom_data + r.geometry_index, r.primitive_index, r.barycentrics);
  let p0 = r.object_to_world * vec4f(one3(t, 0u, 0u), 1); let e1 = r.object_to_world * vec4f(one3(t, 1u, 0u), 1) - p0; let e2 = r.object_to_world * vec4f(one3(t, 2u, 0u), 1) - p0;
  let turn = mat3x3f(r.world_to_object[0], r.world_to_object[1], r.world_to_object[2]);
  let at = p0 + e1 * t.w.y + e2 * t.w.z;
  var ng = normalize(cross(e1, e2) + vec3f(0, 1e-12, 0)); if (dot(ng, d) > 0.0) { ng = -ng; }
  // a dot of the picture as it lies on this surface: across, and along the way one looks, where it is longer
  let slant = max(-dot(ng, d), 0.06);
  let ax = normalize(cross(ng, d) + vec3f(1e-6, 0, 0)) * wide; let ay = normalize(cross(ax, ng) + vec3f(0, 1e-9, 0)) * wide / slant;
  // how much of the second and third corner a step that way is
  let d11 = dot(e1, e1); let d12 = dot(e1, e2); let d22 = dot(e2, e2); let det = max(d11 * d22 - d12 * d12, 1e-12);
  let bx = vec2f(d22 * dot(ax, e1) - d12 * dot(ax, e2), d11 * dot(ax, e2) - d12 * dot(ax, e1)) / det;
  let by = vec2f(d22 * dot(ay, e1) - d12 * dot(ay, e2), d11 * dot(ay, e2) - d12 * dot(ay, e1)) / det;
  let far = distance(frame.eye.xyz, at);
  kept = anyhow(at.xz);
  var s = Surface(vec3f(0.5), ng, 0.9, 0.0, 1.0); var plain = vec3f(0.04); var glow = vec3f(0); var thin = vec3f(0); var open = 1.0; var asked = 0u; var bends = false; var lies = false;
  switch (t.kind) {
    case GROUND_, FAR_: { s = ground_there(t, at, bx, by, ax, ay, far); }
    case WAY_: { s = way_there(t, at, bx, by, ax, ay); }
    case HOUSE_: { let f = house_there(t, at, d, bx, by, ax, ay, far); let code = one2(t, 0u, 10u).x; let lit_ = one1(t, 0u, 12u); s = Surface(f.colour, normalize(f.n), f.rough, f.metal, 1.0);
      // (in a room it does not rain; its lamps are asked, and the day in its windows is met)
      if (code < 29.5) { s = rained_on(s, at); asked = 2u; } else if (lit_ > 1.5) { asked = 1u; } else if (lit_ < 0.5) { asked = 3u; }
      plain = mix(vec3f(0.04), vec3f(0.12), f.glass); glow = f.glow; if (asked == 3u) { glow = in_room(s.colour); } }
    case WATER_: { let c = all4(t, 3u); s = water_there(at, d, c, all2(t, 7u), wide / slant, far, false); plain = vec3f(0.02); open = s.open; bends = c.w < 1.5; }
    case SEA_: { s = water_there(at, d, vec4f(deep_at(at), frame.tide.w, 200, LIES), vec2f(0), wide / slant, far, true); plain = vec3f(0.02); open = s.open; bends = true; }
    case THING_: {
      let slot = u32(round(unpack4x8snorm(word(t.chunk, t.i.x + 3u)).w * 127.0)); let fin = all8(t, 5u);
      let c0 = select(all8(t, 4u).rgb, unpack4x8unorm(t.row.b[max(slot, 1u) - 1u]).rgb, slot > 0u);
      let keep = unpack4x8unorm(t.row.b.x).a; if (keep < 0.999) { kept = keep; }
      s = Surface(c0 * c0, normalize(all8s(t, 3u).xyz * turn), fin.x, fin.y, 1.0); let mark = u32(round(fin.w * 255.0));
      if (is_cast(mark)) {
        let p = one3(t, 0u, 0u) * t.w.x + one3(t, 1u, 0u) * t.w.y + one3(t, 2u, 0u) * t.w.z; let high = length(r.object_to_world[1]);
        s = cast_look(s.colour, s.n, cast_of(mark, vec3f(p.x * length(r.object_to_world[0]), p.y * high, high), r.object_to_world[3].xz, vec2f(wide / slant, wide), at.xz));
      } else { s = soiled(s, at, ng, f32(mark), wide); }
      s = rained_on(s, at);
      glow = c0 * c0 * fin.z * (0.35 + 5.0 * frame.lamp.w); asked = 1u;
      let part = u32(car_part(mark));
      if (part > 0u) {
        let p = one3(t, 0u, 0u) * t.w.x + one3(t, 1u, 0u) * t.w.y + one3(t, 2u, 0u) * t.w.z;
        let n0 = normalize(all8s(t, 3u).xyz);
        var o = car_look(Car(p, n0, normalize(turn * -d), part, c0 * c0, unpack4x8unorm(t.row.b.x).w, unpack4x8unorm(t.row.b.y).x, max(wide, 1e-4), (t.row.b.y >> 8u) & 255u));
        // (one surface has one gloss here: a coat's is what is seen of it)
        o.n = as_turned(s.n, -d, n0, normalize(turn * -d), o.n); o.rough = mix(o.rough, 0.05, coat); s = rained_on(o, at); glow = shines;
      }
    }
    case LEAF_, WOOD_: {
      let marks = unpack4x8unorm(t.row.b.x); let k = (t.row.b.x & 0xffu) * 2u; let kind = flora.kinds[k]; let share_ = flora.kinds[k + 1u].x;
      let own = all8(t, 7u); let uv = all_uv(t); let uv0 = unpack2x16unorm(word(t.chunk, t.i.x + 4u)); let u1 = unpack2x16unorm(word(t.chunk, t.i.y + 4u)) - uv0; let u2 = unpack2x16unorm(word(t.chunk, t.i.z + 4u)) - uv0;
      let ux = u1 * bx.x + u2 * bx.y; let uy = u1 * by.x + u2 * by.y;
      s.n = normalize(all8s(t, 3u).xyz * turn); s.rough = 0.95;
      if (t.kind == LEAF_) {
        let q = textureSampleGrad(leaf_sheet, around, uv, i32(kind.z), ux, uy); let l = textureSampleGrad(leaf_side, around, uv, i32(kind.z), ux, uy);
        // (no light or dark for how deep in the crown it hangs: the rays find that out)
        s.colour = colour(kind.z, 0.5 * q.g + 0.25 * own.z + 0.15 + (marks.z - 0.62) * 0.7, q.b, q.r, 0.0);
        // half the way the card lies, half the way the crown does there
        s.n = normalize(s.n + ng * select(-0.6, 0.6, dot(s.n, ng) >= 0.0)); s.rough = 0.6;
        thin = s.colour * vec3f(1.25, 1.08, 0.42) * 0.85 * l.b * step(0.6, q.b) * (0.2 + 0.8 * smoothstep(0.0, 0.5, share_));
      } else {
        let q = textureSampleGrad(bark_sheet, around, uv * 64.0, i32(kind.w), ux * 64.0, uy * 64.0);
        let w = textureSampleGrad(bark_sheet, around, uv * 8.32 + 0.37, i32(kind.w), ux * 8.32, uy * 8.32).g;
        // (a photograph of bark is of all it sends back. With a gloss on top, which is white, dark bark would be gray: half of what it had would be that)
        s.colour = colour(kind.z, 0.0, 0.0, q.r * (0.75 + 0.5 * w), q.g) * (0.85 + 0.3 * marks.z); plain = vec3f(0);
      }
      s.colour = mix(s.colour * (1.0 - 0.2 * frame.wet.x), frame.lies.rgb, lain(s.n, at, 0.75));
    }
    case GRASS_: {
      let own = all8(t, 5u); s.n = normalize(all16(t, 3u).xyz); s.rough = 0.55;
      if (own.w > 0.5) {
        // (its outline is six corners here, and only its colour knows of lobes; its number is of one byte, and the same on all of it)
        let p = vec2f(own.y - 0.5, own.x); let number = round(own.z * 255.0) / 255.0;
        s.colour = leaf_look(number, p, max(leaf_edge(leaf_kind(number), p, 0.0), 0.0), far, 1.0); plain = vec3f(0); thin = s.colour * vec3f(0.5, 0.35, 0.15); lies = true;
      } else {
        // (as blade.wgsl has it, without what it says of the light between the blades)
        s.colour = mix(grass(at.xz, own.x, own.y, 0.01) * (0.8 + 0.4 * own.y) * (1.0 - 0.4 * frame.wet.x), frame.lies.rgb, 0.6 * frame.lies.w * smoothstep(0.3, 1.0, own.x)); thin = s.colour * vec3f(1.3, 1.22, 0.42) * 0.7;
      }
    }
    case PUFF_: { let c = vec3f(bitcast<f32>(t.row.b.x), bitcast<f32>(t.row.b.y), bitcast<f32>(t.row.b.z)); let own = unpack2x16float(t.row.b.w).y; s = Surface(min(c, vec3f(0.95)) * 0.5 * (1.0 - own), -d, 1.0, 0.0, 1.0); thin = s.colour; glow = c * own; ng = -d; }
    case VEIL_: { let ink = one3(t, 0u, 3u); s = Surface(ink * (0.9 + 0.2 * noise(at.xz * 9.0 + at.y * 5.0)), normalize(one3(t, 0u, 7u) * t.w.x + one3(t, 1u, 7u) * t.w.y + one3(t, 2u, 7u) * t.w.z), 0.9, 0.0, 1.0); }
    case WIRE_: { s = Surface(vec3f(0.012), ng, 0.6, 0.0, 1.0); }
    default: { s = Surface(t.row.c.rgb, ng, 0.5, 0.0, 1.0); if (t.row.b.x == 1u) { asked = 3u; glow = in_room(s.colour); }
      // (the inside of a car, as block.wgsl has it)
      else if (t.row.c.w < 0.5) { glow = s.colour * (0.9 * from_sky(ng) + 0.02); s.colour = vec3f(0); plain = vec3f(0); } }
  }
  // A wall under the coarse ground only hides a step in it. It is no cliff: it has the light of the ground it hangs from, as in the other renderer.
  var hangs = 0.0;
  if ((t.row.a.x & 0xffu) == FAR_ && s.n.y > 0.5 + abs(ng.y)) { hangs = max(max(p0.y, p0.y + e1.y), p0.y + e2.y) - at.y + 0.02; ng = vec3f(0, 1, 0); }
  // whichever side is looked at is the front of it
  if (dot(s.n, ng) < 0.0) { s.n = -s.n; }
  let away = dot(s.n, d); if (away > -0.01) { s.n = normalize(s.n - d * (away + 0.01)); }
  return Met(at, ng, s.n, s.colour * (1.0 - s.metal), mix(plain, s.colour, s.metal), s.rough, thin, glow, open, asked, bends, lies, hangs);
}

/// Where a place of the ground is on its photograph, and how much of that is its own: a piece far off may have no picture to itself and look at its part of the one of the coarse ground there.
fn on_photo(r: Row, uv: vec2f) -> vec3f { if (r.c.x > 0.0) { return vec3f((uv + r.c.yz) * r.c.x, r.c.x); } return vec3f(uv, 1.0); }
/// `fragment` of ground.wgsl for a ray, whose slopes come with it and not from its neighbours
fn ground_there(t: Tri, p: vec3f, bx: vec2f, by: vec2f, ax: vec3f, ay: vec3f, far: f32) -> Surface {
  let raw = all16(t, 3u); let n = normalize(raw.xyz); let w = p.xz; let on = on_photo(t.row, all2(t, 5u)); let uv = on.xy;
  let marks = vec3f(sixteen(t, 0u, 3u).w, sixteen(t, 1u, 3u).w, sixteen(t, 2u, 3u).w); let nw = dot(max(marks, vec3f(0)), t.w);
  let beds = round(max(-marks, vec3f(0)) * 32767.0); let kind = floor(beds.x / 1023.0); let bed = dot((beds - floor(beds / 1023.0) * 1023.0) / 1022.0, t.w);
  let u1 = one2(t, 1u, 5u) - one2(t, 0u, 5u); let u2 = one2(t, 2u, 5u) - one2(t, 0u, 5u); let ux = (u1 * bx.x + u2 * bx.y) * on.z; let uy = (u1 * by.x + u2 * by.y) * on.z;
  let dx = ax.xz; let dy = ay.xz; let px = max(length(dx), length(dy)); let slot = t.row.a.w * 2u;
  let shot = bright(textureSampleGrad(photos[slot], held, uv, ux, uy).rgb); let low = bright(textureSampleGrad(photos[slot], held, uv, ux * 5.66, uy * 5.66).rgb);
  let cover_ = textureSampleGrad(photos[slot + 1u], held, uv, ux, uy); let m = paved(cared(cover_, w), low); let about = textureSampleGrad(photos[slot + 1u], held, uv, ux * 8.0, uy * 8.0).r;
  let wide = textureSampleGrad(litter_map, repeated, TURN * w * 0.115 + 0.31, TURN * dx * 0.115, TURN * dy * 0.115).rgb;
  let bank = banked(spot_of(p, n, m, about, wide.g, far, px), p, select(9.0, over_water(p, nw), nw < 0.2)); let s = bank.spot;
  var c = mix(shot, low * (0.82 + 0.36 * wide.g), (1.0 - smoothstep(70.0, 240.0, far)) * s.known) * frame.tint.rgb;
  let most = max(c.r, max(c.g, c.b)); c *= select(1.0, (0.3 + (most - 0.3) * 0.25) / most, most > 0.3);
  let lum = dot(c, vec3f(0.3, 0.55, 0.15)); let green = smoothstep(0.0, 0.16, (c.g - 0.5 * c.r - 0.5 * min(c.b, c.g)) / max(lum, 0.02));
  let near = s.known * (1.0 - smoothstep(180.0, 340.0, far));
  let across = mat2x2f(0.6, 0.6, 0.8, -0.8);
  let patch_ = textureSampleGrad(litter_map, repeated, w * 0.023, dx * 0.023, dy * 0.023).g + 1.5 * textureSampleGrad(litter_map, repeated, vec2f(0.6 * w.x + 0.8 * w.y, 0.6 * w.y - 0.8 * w.x) * 0.09, across * dx * 0.09, across * dy * 0.09).g;
  let open = smoothstep(0.02, 0.5, s.grass);
  c = mix(c, frame.sward.rgb * (0.35 + 0.65 * clamp(lum / 0.16, 0.4, 1.8)) * (0.6 + 1.25 * patch_), select(0.85, 0.5, nw > 0.2) * mix(green, max(green * 0.6, open), near));
  let litter = textureSampleGrad(litter_map, repeated, w * 0.42, dx * 0.42, dy * 0.42).rgb; let leaves = vec3f(1.55, 1.5, 1.45);
  var lean = vec3f(0);
  if (near > 0.0 && open > 0.0) {
    let turf = painted(p, dx, dy, s.tall); let soil = mix(c, leaves * vec3f(0.05, 0.042, 0.03), 0.35) * mix(0.55, 1.0, smoothstep(8.0, 60.0, far));
    c = mix(c, mix(soil, turf.rgb * (0.75 + 0.25 * clamp(lum / 0.16, 0.5, 1.6)), 0.92 * turf.a), near * open);
    lean = turf_lean * near * open * turf.a;
  }
  if (s.earth > 0.0) {
    let fine = mix(0.5, noise(w * 31.0), 1.0 - smoothstep(0.01, 0.04, px));
    c = mix(c, mix(vec3f(0.088, 0.064, 0.042), vec3f(0.17, 0.13, 0.088), noise(w * 2.3 + 8.0) * 0.6 + 0.4 * fine) * (0.8 + 0.4 * fine), s.earth * near * 0.92);
  }
  // (a field between its rows, as in ground.wgsl)
  let till = tilled(cover_) * near;
  if (till > 0.0) {
    let sharp = 1.0 - smoothstep(0.015, 0.06, px); let clod = mix(0.5, noise(w * 9.0) * 0.55 + noise(w * 23.0) * 0.45, sharp);
    let soil = mix(vec3f(0.082, 0.057, 0.037), vec3f(0.185, 0.137, 0.092), clamp(0.55 * clod + 0.75 * (noise(w * 0.35) - 0.2), 0.0, 1.0)) * (0.7 + 0.6 * clod);
    c = mix(c, mix(soil, litter * vec3f(1.9, 1.75, 1.3), 0.45 * smoothstep(0.52, 0.72, noise(w * 1.9 + 4.0) * 0.6 + noise(w * 7.0) * 0.4) * sharp), till);
  }
  var floor_ = vec3f(0.05, 0.04, 0.03); if (s.litter * s.known > 0.004 || bank.mud > 0.0) { floor_ = wood_floor(w, dx, dy, wide, patch_, px); }
  c = mix(c, floor_, min(1.0, s.litter) * s.known);
  if (bed > 0.004) { c = mix(c, stream_bed(p, n, px, bed, kind), smoothstep(0.15, 0.6, bed + 0.25 * (noise(w * 1.7) - 0.5))); }
  if (bank.mud > 0.0) { c = mix(c, shore(p, n, px, nw, floor_), bank.mud); }
  c *= 1.0 - 0.42 * bank.wet;
  // (what lies over the blades has no blades)
  let blades = select(normalize(n + lean * (1.0 - till) * (1.0 - s.earth) * (1.0 - min(1.0, s.litter)) * (1.0 - bank.mud)), n, all(lean == vec3f(0)));
  var o = snowed(soaked(Surface(c, blades, mix(1.0, 0.5, bank.wet * bank.mud), 0.0, 1.0), frame.wet.x, 1.0), p); let sea_ = step(0.75, nw) * painted_sea(shot);
  let town = towned(cover_) * (1.0 - smoothstep(180.0, 340.0, far));
  if (town > 0.0) {
    let f = town_floor(p, n, dx, dy, turned_of(textureLoad(photos[slot + 1u], vec2i(uv * vec2f(textureDimensions(photos[slot + 1u]))), 0)));
    o = Surface(mix(o.colour, f.colour, town), normalize(mix(o.n, f.n, town)), mix(o.rough, f.rough, town), 0.0, 1.0);
  }
  o.colour = mix(o.colour, vec3f(0.010, 0.027, 0.042), sea_); o.rough = mix(o.rough, 0.35, sea_);
  return o;
}
/// `fragment` of road.wgsl
fn way_there(t: Tri, at: vec3f, bx: vec2f, by: vec2f, ax: vec3f, ay: vec3f) -> Surface {
  let v = Lay(at, all16(t, 3u).xyz, all4(t, 5u), all4(t, 9u), unpack4xU8(word(t.chunk, t.i.x + 13u)));
  let r1 = one2(t, 1u, 5u) - one2(t, 0u, 5u); let r2 = one2(t, 2u, 5u) - one2(t, 0u, 5u); let r = abs(r1 * bx.x + r2 * bx.y) + abs(r1 * by.x + r2 * by.y);
  let l1 = one1(t, 1u, 9u) - one1(t, 0u, 9u); let l2 = one1(t, 2u, 9u) - one1(t, 0u, 9u);
  let w = at.xz - floor(frame.eye.xz / 64.0) * 64.0;
  let d = dot_of(v.kind.x, w, ax.xz, ay.xz, r, abs(l1 * bx.x + l2 * bx.y) + abs(l1 * by.x + l2 * by.y));
  kept = kept_of(v);
  let s = road_look(v, d);
  return way_wet(s, v.kind.x, at, low, d.px);
}
/// `fragment` of house.wgsl, fronts and plain houses in one
fn house_there(t: Tri, at: vec3f, ray: vec3f, bx: vec2f, by: vec2f, ax: vec3f, ay: vec3f, far: f32) -> Face {
  let wall = all4(t, 6u); let kind = one4(t, 0u, 10u); let hill = all2(t, 14u); let own = unpack4x8unorm(word(t.chunk, t.i.x + 5u)); let c0 = own.rgb; let tint = c0 * c0;
  if (own.a < 0.999) { kept = own.a; }
  let w1 = one4(t, 1u, 6u) - one4(t, 0u, 6u); let w2 = one4(t, 2u, 6u) - one4(t, 0u, 6u);
  let dw = abs(w1 * bx.x + w2 * bx.y) + abs(w1 * by.x + w2 * by.y) + 1e-4; let dy = abs(ax.y) + abs(ay.y) + 1e-4;
  var n = normalize(all16(t, 3u).xyz); if (dot(n, ray) > 0.0) { n = -n; }
  let along = normalize(cross(vec3f(0, 1, 0), n) + vec3f(1e-6, 0, 0)); let b = cross(n, along); lean = vec2f(0);
  let d = vec3f(dot(ray, along), dot(ray, b), max(-dot(ray, n), 0.04)); let m = vec2f(wall.x, at.y - wall.w); let w = vec2f(dw.x, dy);
  let lift = select(m.y, at.y - hill.x, hill.x > -5000.0);
  var f = Face(tint, n, 0.92, 0.0, 0.0, vec3f(0)); let code = u32(kind.x + 0.5);
  if (code < 8u) { return front(tint, wall, kind, hill, at.y, m, w, d, far, n, along, b); }
  switch (code) {
    case 8u: { f = siding(f, m, w, wall, kind.y, lift, b); }
    case 9u: { f.colour = flat_roof(tint, wall.xz, max(dw.x, dw.z)); }
    case 10u: { f.colour = shingles(tint, vec2f(wall.x, at.y * kind.z), vec2f(dw.x, dy * kind.z), kind.y, n); }
    case 11u: { f.colour = footing(tint, m, w, wall.z, lift, kind.y); }
    case 13u: { let s = cast_look(tint, n, Cast(wall.x, wall.y, wall.z, wall.w, u32(kind.y + 0.5), vec2f(max(dw.x, 1e-4), max(dy, 1e-4)), at.xz)); f.colour = s.colour * mix(0.6, 1.0, s.open); f.n = s.n; f.rough = s.rough; }
    case 28u, 29u: { let h1 = one2(t, 1u, 14u) - one2(t, 0u, 14u); let h2 = one2(t, 2u, 14u) - one2(t, 0u, 14u); f = lettered(f, kind, hill, h1 * bx.x + h2 * bx.y, h1 * by.x + h2 * by.y, m, w, wall, b); }
    // a room: a lamp on its ceiling, the day outside its window, or its walls and what its floor is
    case 30u: {
      f.rough = 0.8;
      if (kind.z > 1.5) { f.colour = vec3f(0); f.glow = vec3f(1, 0.93, 0.8) * mix(0.6, 1.2, frame.lamp.w); }
      else if (kind.z > 0.5) { f.colour = vec3f(0); f.glow = vec3f(0.9, 1, 1.1) * dot(from_sky(vec3f(0, 1, 0)), vec3f(0.3, 0.5, 0.2)) * 0.8; }
      else if (kind.y > 0.5) { f.colour *= room_floor(u32(kind.y + 0.5), wall.xy, dw.xy); }
    }
    default: { f = joinery(f, code, wall, dw.xy * max(wall.zw, vec2f(1e-3)), kind.y, at, max(length(dw.xy * wall.zw), dy), d, far, along, b); }
  }
  return f;
}
/// one band of waves at a place, added up here where water.wgsl reads what was drawn before
fn band_there(b: u32, p: vec2f, dx: vec2f, dy: vec2f, much: f32) -> vec3f { let v = band_at(b, into_band(b, p), max(length(dx), length(dy)) * length(frame.band[b].xy)); return vec3f(out_of_band(b, v.yz) * much, v.w * much * much); }
/// `fragment` of water.wgsl without what it mirrors; `open`: how much of it covers what is under it
fn water_there(at: vec3f, d: vec3f, own: vec4f, uv: vec2f, wide: f32, far: f32, sea_: bool) -> Surface {
  let up = vec3f(0, 1, 0);
  if (own.w > 1.5) {
    let along = uv.y * 6.0 - frame.eye.w * 2.2; let n = noise(vec2f(uv.x * 9.0, along)) * 0.7 + noise(vec2f(uv.x * 23.0, along * 2.0)) * 0.3;
    return Surface(vec3f(0.8, 0.83, 0.84), up, 0.9, 0.0, 0.85 * clamp(n * 1.6 - 0.35, 0.0, 1.0) * smoothstep(0.0, 0.25, uv.x) * (1.0 - smoothstep(0.75, 1.0, uv.x)));
  }
  if (!sea_ && own.w > 0.5 && at.y < tide_at(at.xz) + 0.02) { return Surface(vec3f(0), up, 0.06, 0.0, 0.0); }
  let w = water_surface(at.xz, own, vec2f(wide, 0), vec2f(0, wide), far);
  let wander = noise(at.xz * 0.9) * 0.6 + noise(at.xz * 3.1) * 0.4; let edge = select(1.0 - smoothstep(0.55, 1.0, uv.x + 0.25 * (wander - 0.5)), smoothstep(0.02, 0.09, own.x - 0.1 * wander), own.w < 0.5);
  // (white where a wave breaks: that is seen, and not what is under it)
  return Surface(mix(w.body, vec3f(0.62, 0.63, 0.6), w.foam), normalize(vec3f(-w.lean.x, 1.0, -w.lean.y)), mix(clamp(pow(w.more, 0.25), 0.06, 0.6), 0.9, w.foam), 0.0, max(1.0 - exp(-w.dim.g * max(own.x, 0.0) * 2.2), w.foam) * select(edge, 1.0, sea_));
}
