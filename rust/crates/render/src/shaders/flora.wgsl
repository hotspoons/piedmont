// What every program that draws a plant knows: the kinds there are, their sheets, and how a crown thins with distance.
struct Flora {
  /// where the picture is taken from; w: seconds
  eye: vec4f,
  /// how many dots a metre covers a metre away; at how many dots a metre a tree becomes a card; how hard the wind blows; how many of the low plants there are, and to how far off
  view: vec4f,
  /// toward the sun
  sun: vec4f,
  /// two to a kind: how high it is, how far its crown reaches, its row of leaves and its bark; the share of its leaves it has, 1 once it is there, how many times nearer than a tree it is let go, and 1 for a piece of a field
  kinds: array<vec4f, 128>,
}
@group(1) @binding(0) var<uniform> flora: Flora;
@group(1) @binding(1) var around: sampler;
/// light and dark, a leaf's own number, leaf or wood, how much it covers
@group(1) @binding(2) var leaf_sheet: texture_2d_array<f32>;
/// which way it faces, how much light it lets through
@group(1) @binding(3) var leaf_side: texture_2d_array<f32>;
/// light and dark, which of its two colours, which way it faces
@group(1) @binding(4) var bark_sheet: texture_2d_array<f32>;
@group(1) @binding(5) var colours: texture_2d<f32>;
/// Pictures of whole trees from 8 sides at 3 heights, times how much they cover: light and dark, where on the ramp, leaf or wood, cover;
@group(1) @binding(6) var card_sheet: texture_2d_array<f32>;
/// and which way it faces, how near it is, how much sky it sees
@group(1) @binding(7) var card_side: texture_2d_array<f32>;

struct Tree { at: vec3f, tall: f32, kind: u32, stand: f32, own: f32, yaw: f32, wide: f32, lean: vec2f }
fn tree(place: vec4f, marks: vec4u, turn: vec2f) -> Tree { return Tree(place.xyz, place.w, marks.x, f32(marks.y) / 255.0, f32(marks.z) / 255.0, turn.x * 6.2831853, turn.y * 4.0, vec2f(0)); }
/// what has fallen is turned about its foot
fn fallen(p: vec3f, lean: vec2f) -> vec3f {
  let far = length(lean);
  if (far < 1e-4) { return p; }
  let to = vec3f(lean.x, 0, lean.y) / far; let c = cos(far * 3.14159265); let s = sin(far * 3.14159265);
  let on = dot(p, to);
  return p + to * (on * (c - 1.0) + p.y * s) + vec3f(0, p.y * (c - 1.0) - on * s, 0);
}

/// how many dots a metre of a tree covers, a low plant as if it were so much further off; no two change at the same distance
fn dots(t: Tree) -> f32 { return flora.view.x / max(distance(t.at, flora.eye.xyz), 0.1) * (0.88 + 0.24 * t.own) / flora.kinds[t.kind * 2u + 1u].z; }
/// Is it drawn, if it is a low plant and somebody wants fewer of them? A field has no holes in it and no end before the last quarter; of all the others some are left out, and the rest are only near by.
fn spared(t: Tree) -> bool {
  let s = flora.view.w; let its = flora.kinds[t.kind * 2u + 1u];
  return s >= 1.0 || its.z <= 1.0 || (distance(t.at, flora.eye.xyz) < 260.0 * mix(s * (0.7 + 0.3 * t.own), min(1.0, 4.0 * s), its.w) && (its.w > 0.5 || t.own <= s));
}
/// How far from where it is its light is asked for, toward the sun. A piece of a field stands among others of its kind, each of which throws a shadow like a board: far off those are left out, and what shades it is a tree or a cloud.
fn clear_of(kind: u32, d: f32) -> vec3f { return flora.sun.xyz * (3.2 / max(flora.sun.y, 0.2) * flora.kinds[kind * 2u + 1u].w * (1.0 - smoothstep(25.0, 70.0, d))); }
/// how far from its kind's colour one is, by its own number: from piece to piece of a field next to nothing
fn apart(kind: u32, own: f32) -> f32 { return (own - 0.62) * mix(0.7, 0.12, flora.kinds[kind * 2u + 1u].w); }
/// how much of the tree is a mesh, 1 near by and 0 where the card has taken over
fn meshed(d: f32) -> f32 { return smoothstep(flora.view.y * 0.88, flora.view.y * 1.12, d); }
fn dither(px: vec2f) -> f32 { return fract(52.9829189 * fract(dot(floor(px), vec2f(0.06711056, 0.00583715)))); }
/// the share of a crown that is drawn: all of it at `full` dots a metre, `least` of it at `thin`
fn keep(d: f32, full: f32, thin: f32, least: f32) -> f32 { return mix(least, 1.0, clamp((d - thin) / (full - thin), 0.0, 1.0)); }
/// how large what has this rank is drawn: nothing where it is not kept, and what is kept grows to cover the same crown
fn grown(rank: f32, k: f32) -> f32 { return select((1.0 - smoothstep(k, k * 1.12 + 0.002, rank)) / sqrt(k), 1.0, k >= 0.999); }

/// how far the wind moves a corner, in the world
fn blown(p: vec3f, at: vec3f, own: f32, tall: f32, flex: f32, r: f32) -> vec3f {
  let to = vec2f(0.85, 0.53); let t = flora.eye.w;
  // gusts travel downwind across the country, and each tree answers late by its own amount
  let along = dot(at.xz, to);
  let gust = 0.5 + 0.5 * sin(t * 0.55 - along * 0.035 + own * 1.7) * sin(t * 0.23 - along * 0.011 + own * 5.0);
  let up = clamp(p.y / tall, 0.0, 1.0);
  let trunk = up * up * (0.25 + 0.75 * gust) * (0.7 + 0.3 * sin(t * 1.1 + own * 40.0)) * tall * 0.012;
  let limb = flex * flex * (0.35 + gust) * sin(t * (1.7 + own) + p.x * 0.6 + p.z * 0.5 + own * 20.0) * 0.11;
  let leaf = flex * (0.3 + gust) * sin(t * (5.0 + 3.0 * r) + r * 60.0) * 0.022;
  return (vec3f(to.x, 0, to.y) * (trunk + limb) + vec3f(leaf, limb * 0.45 + leaf * 0.7, -leaf)) * flora.view.z * 2.0;
}
fn turned(p: vec3f, yaw: f32) -> vec3f { let c = cos(yaw); let s = sin(yaw); return vec3f(p.x * c + p.z * s, p.y, p.z * c - p.x * s); }

/// where a corner of a plant stands; `k`: how much of the plant is drawn, `more`: how much larger what is left of it is
fn sprig(t: Tree, p: vec3f, off: vec4f, own: vec4f, k: f32, leaf: bool, more: f32) -> vec3f {
  let kind = flora.kinds[t.kind * 2u]; let share = flora.kinds[t.kind * 2u + 1u].x;
  var s = grown(select(off.w, off.w / max(share, 1e-3), leaf), k) * more;
  if (!leaf) { s = min(s, 1.0); } else if (share < 0.999) { s *= min(1.25, inverseSqrt(max(share, 1e-3))); }
  let q = p + off.xyz * 4.0 * (s - 1.0);
  let y = t.tall / kind.x;
  return t.at + fallen(turned(q * vec3f(y * t.wide, y, y * t.wide), t.yaw) + blown(p, t.at, t.own, kind.x, own.y, own.z), t.lean);
}

/// The sides of a card and what is on it, by where it is looked at from: across, up and toward, each a direction.
struct Stand { across: vec3f, up: vec3f, to: vec3f }
fn facing(yaw: f32, pitch: f32) -> Stand { let c = cos(pitch); let s = sin(pitch); let a = sin(yaw); let b = cos(yaw); return Stand(vec3f(b, 0, -a), vec3f(-a * s, c, -b * s), vec3f(a * c, s, b * c)); }
/// half of how wide and high a kind is, seen from `pitch`
fn sides(kind: vec4f, pitch: f32) -> vec2f { return vec2f(kind.y, kind.x * 0.5 * cos(pitch) + kind.y * sin(pitch)) * 1.03; }
const PITCH = 0.6108652;
const YAW = 0.78539816;

/// `t`: where on the ramp; `kind`: 1 leaf, 0 wood; `other`: how much of the wood's other colour
fn colour(row: f32, t: f32, kind: f32, shade: f32, other: f32) -> vec3f {
  let r = i32(row + 0.5);
  if (kind > 0.6) { return textureLoad(colours, vec2i(i32(clamp(t, 0.0, 1.0) * 31.0 + 0.5), r), 0).rgb * (0.55 + 0.85 * shade); }
  // (between two of its eight steps, or a trunk has the edges of steps drawn all over it)
  let at = clamp(shade, 0.0, 1.0) * 7.0; let s = min(i32(at), 6); let f = at - f32(s);
  let one = mix(textureLoad(colours, vec2i(48 + s, r), 0).rgb, textureLoad(colours, vec2i(49 + s, r), 0).rgb, f);
  let two = mix(textureLoad(colours, vec2i(56 + s, r), 0).rgb, textureLoad(colours, vec2i(57 + s, r), 0).rgb, f);
  return mix(one, two, other) * 0.8;
}
