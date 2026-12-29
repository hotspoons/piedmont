#include "frame.wgsl"
// What the ground and the streets are made of (the view crate's stuff.rs), and noise. Everything is read with slopes
// taken beforehand: WGSL lets nobody take them inside a branch.
/// red: a stone's tone; green: how far it stands out; blue and alpha: how the surface leans; half a metre
@group(0) @binding(4) var stone_map: texture_2d<f32>;
/// red and green: clouds; blue: the way to the next crack; alpha: fine noise
@group(0) @binding(5) var wear_map: texture_2d<f32>;
@group(0) @binding(6) var litter_map: texture_2d<f32>;
@group(0) @binding(7) var sward_map: texture_2d<f32>;

/// how well a place is kept, 0 to 1 (visuals/upkeep.ts): what is said of a thing is less of it where it is kept better
var<private> kept: f32 = 0.5;
/// what it is where nobody worked it out: anything, over some thirty metres
fn anyhow(at: vec2f) -> f32 { return 0.5 + (noise(at * 0.031) - 0.5) * 0.9; }
/// the four of world/upkeep.ts by one number, `frame.wet.z`: none of anything, what the constants say, and as much more of everything.
/// Then by the place: what nobody looks after shows more than what is well kept hides. Past the ordinary it goes up faster, and stops before stains over stains are one black
fn amount(lived: f32) -> f32 {
  let a = min(lived * min(1.0, 1.0 + frame.wet.z) + max(0.0, frame.wet.z), 1.0);
  return clamp(a + ((kept - 0.5) * 0.6 + max(0.0, kept - ORDINARY) * (frame.worn.x - 0.6)) * min(1.0, a * 3.0), 0.0, 0.85);
}
/// how most places are kept
const ORDINARY = 0.44;
/// how much worse than that it is kept: nothing for most, 1 where nobody comes any more. For what only neglect brings.
fn neglect() -> f32 { return smoothstep(0.0, 1.0, (clamp(kept + frame.wet.z, 0.0, 1.0) - ORDINARY) / (1.0 - ORDINARY)); }
// world/upkeep.ts, `lived-in`
const LAWN = 0.3; const MOWING = 0.26; const WEEDS = 0.42; const JOINTS = 0.4; const GRIT = 0.4; const STAINS = 0.42;
const WALLS = 0.38; const PAINT = 0.14; const ROOFS = 0.34; const RUST = 0.2; const GLASS = 0.2;

// (a place is wrapped first, so that it is as good a number ten kilometres from the middle of a map)
fn hash(p0: vec2f) -> f32 { let p = p0 - 4093.0 * floor(p0 / 4093.0); var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn hash2(p: vec2f) -> vec2f { return vec2f(hash(p), hash(p + 57.31)); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); var f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1, 0)), f.x), mix(hash(i + vec2f(0, 1)), hash(i + 1.0), f.x), f.y);
}
/// a line `w` metres either side seen at `px` metres a dot: whole near by, and its true share far off
fn line(d: f32, w: f32, px: f32) -> f32 { return clamp((w - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px); }
/// the inside of a distance, one dot soft
fn within(d: f32, px: f32) -> f32 { return clamp(0.5 - d / px, 0.0, 1.0); }
fn box(p: vec2f, b: vec2f) -> f32 { let q = abs(p) - b; return max(q.x, q.y); }
