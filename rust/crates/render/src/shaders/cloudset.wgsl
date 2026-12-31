// What the clouds' own programs know: `Told` of clouds.rs, in the same order. Heights are metres above the ground.
struct Told {
  /// each: base, top, cover, light lost a metre
  heap: vec4f, sheet: vec4f, mid: vec4f, high: vec4f,
  /// how far the air there has moved; how broken it is. For the highest, in its streaks' own map, and w: how much a streak may hide
  mid_at: vec4f, high_at: vec4f,
  /// the storms' map: its middle, one over how wide it is, 1 when there are any; lowest base, highest top, 1 when any of them rains; lightning: where, and how bright
  storm_at: vec4f, storm: vec4f, flash: vec4f,
  /// metres the air has moved; metres downwind a heap's top has gone, a metre up
  wind: vec4f,
  /// how broken the sheet is; how far inside a heap's rim is, on the map; metres the lumps have climbed; the ground's height
  own: vec4f,
  /// the way the highest streaks run; the share of the sun that comes through them; km that take 63 % of a cloud's own light
  way: vec4f,
  lamp: vec4f, sun: vec4f, sky: vec4f, bounce: vec4f,
  /// which dot of each two by two this picture brings; the built-up picture's size
  offset: vec4f,
  /// the picture's number; looks along a ray; looks toward the sun; 1 when there is a last picture to build on
  count: vec4f,
  /// world to picture, the last time; metres the air has moved since
  before: mat4x4f, moved: vec4f,
  /// the shade's middle, and the wind it is drawn for
  shade_at: vec4f,
  /// what falls under the storms: metres it slants downwind for each up; mm an hour dry air takes of it down to the ground; how much more light it takes than rain
  fall: vec4f,
}
@group(1) @binding(0) var<uniform> told: Told;
/// metres from the eye to half way out on the shade's square; the horizon is its edge
const SHADE_HALF = 7000.0;
const SHADE_PX = 512.0;
/// a lower sun than this throws no longer shadow
const LOW_SUN = 0.07;
