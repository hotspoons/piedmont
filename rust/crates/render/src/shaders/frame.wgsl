// What every program knows of the picture: `Frame` of scene.rs, in the same order.
struct Frame {
  clip: mat4x4f,
  /// the picture's right and up, as long as half of it is wide and high a metre ahead, and ahead
  right: vec4f, up: vec4f, ahead: vec4f,
  /// where it is taken from; w: seconds, for what twinkles
  eye: vec4f,
  /// wide, high, and one over each
  size: vec4f,
  // the light, as the view crate's light/mod.rs works it out; light is what a white wall sends back
  /// the sun, or the moon at night; w: how much night it is
  lamp: vec4f,
  sun: vec4f, sky: vec4f, side: vec4f, ground: vec4f,
  /// the sky overhead, and just over the horizon away from the sun and toward it. zenith.w: how the haze glows round the sun; horizon.w: how much a low sun lights the air near by
  zenith: vec4f, horizon: vec4f, toward: vec4f, glow: vec4f,
  /// where the sun really is; w: how much day it is
  sun_dir: vec4f, disc: vec4f,
  /// where the moon is; w: how much of it is lit
  moon: vec4f,
  /// how thick the haze is to a metre, how high it lies, over which ground, and how far the horizon has sunk from up there
  haze: vec4f,
  /// the colour the camera takes out of the light; w: how far it is open
  film: vec4f,
  /// how much of an evening's grade; contrast; colour; more of it for blue
  grade: vec4f,
  /// local light and detail; then the share of the air still over the eye, and how much of the night shows by day
  tone: vec4f,
  /// what the season does to the ground; w: how full of fallen leaves the floor of a wood is, from high summer's 0 to winter's 1 (`lying` of view/src/trees/mod.rs)
  tint: vec4f,
  /// the grass: a blade's foot, w: how dry; its tip, w: the share gone dead; from far off, w: how paint is lit against standing blades
  blade: vec4f, tip: vec4f, sward: vec4f,
  /// how tall a lawn is and how tall rough grass, m; how much of open ground it covers; the steepest slope it holds on to
  rule: vec4f,
  /// corn, and soy, as a field of it looks from further off than its rows can be told apart; w: how much of the ground it hides, 0 where it is cut
  crops: array<vec4f, 2>,
  /// the beds of streams, four rows to a sort of ground (mud, sand, gravel, rock) and three to a row: dark, light, and a stain, w: how much of it there is
  beds: array<vec4f, 96>,
  /// the sun's shadow: where the world is in each of four boxes, three rows to a box; how wide a dot of each is, m; and one over how deep it is
  shade: array<vec4f, 12>, shade_dot: vec4f, shade_span: vec4f,
  /// the clouds' shade: the middle of its square, the height it is measured from, and 1 when there is any; metres east and south its sun goes for each up, and 1 when the eye is up among them
  cloud_at: vec4f, cloud_sun: vec4f,
  /// what has settled: its colour, and how much of it; how wet it is, how much water stands, how well all is kept: -1 spotless, 0 lived in, more is let go; and from how near by streets show what is fine, 1 as made and less nearer (`Far::close` of scene.rs)
  lies: vec4f, wet: vec4f,
  /// how much neglect shows (stuff.wgsl); and of the grass on the ground (sward.wgsl): which style it is, how much the light tells its blades apart, and how much it sways
  worn: vec4f,
  /// the water: the way the wind blows, how fast, m/s, and how young that leaves the waves (wave.wgsl); how high the sea stands, less than -1e8: there is none, how hard it rains, 0 to 1, how much a full sea leans to and fro, squared, and how far the wind blows over the sea, m
  breeze: vec4f, tide: vec4f,
  /// where the map of the shore (water.wgsl) begins, and one over how wide it is; w: 1 if there is one
  shore: vec4f,
  /// of each band of waves: the turn into its square over how wide that is, and how late it comes up; and every wave: how often it fits in, both ways, how high it is and where it is by now
  band: array<vec4f, 4>, row: array<vec4f, 64>,
  /// Where on the surface the developed picture is laid, dots from its left and top, and one over how wide and high it is there. Only what draws on the surface itself (film.wgsl) needs it: everywhere else a dot's place is its place in the view, and `size` goes with it
  pane: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var repeated: sampler;
@group(0) @binding(2) var held: sampler;
@group(0) @binding(3) var sky_table: texture_2d<f32>;

const PI = 3.14159265359;
/// a triangle over the whole picture
fn cover(i: u32) -> vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0, 1); }
