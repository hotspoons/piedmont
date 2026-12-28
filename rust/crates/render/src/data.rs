//! What the renderer is given: plain numbers, laid out as the shaders read them.
use std::sync::Arc;

/// A corner of the ground. Everything here is what the shader reads, one after the other: WebGPU promises only eight
/// vertex buffers to a draw, and one is enough.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Corner { pub at: [f32; 3], pub n: [i16; 4], pub uv: [f32; 2] }
/// A corner of a building; what the last four mean goes by the first number of `kind` (shaders/house.wgsl). `tint` is the
/// root of the light it sends back: eight bits are too few for the light itself where it is dark.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct House { pub at: [f32; 3], pub n: [i16; 4], pub tint: [u8; 4], pub wall: [f32; 4], pub kind: [f32; 4], pub hill: [f32; 2] }
/// a direction as the corners have it
pub fn way(n: [f32; 3]) -> [i16; 4] { let w = |v: f32| (v.clamp(-1.0, 1.0) * 32767.0).round() as i16; [w(n[0]), w(n[1]), w(n[2]), 0] }
/// one size of a photograph: four bytes a dot, sRGB
pub struct Level { pub size: [u32; 2], pub rgba: Vec<u8> }
/// A corner of a street. The fourth of `n`: which of two streets on the same place is seen, 0 to 1; `road`: metres right of the lanes' zero, along, and to the pavement's left and right edge;
/// `lane` and `kind`: as shaders/road.wgsl has them.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Way { pub at: [f32; 3], pub n: [i16; 4], pub road: [f32; 4], pub lane: [f32; 4], pub kind: [u8; 4] }
/// A piece of the ground and what stands on it. `photo`: the largest first, and none keeps the one it has; `cover`: what
/// grows there (shaders/ground.wgsl), none where nobody knows, which is right for what is never seen near by.
#[derive(Default)]
pub struct Piece { pub ground: Vec<Corner>, pub idx: Vec<u32>, pub houses: Vec<House>, pub house_idx: Vec<u32>, /** how many of those are of plain houses; the rest are the fronts of larger buildings */ pub plain: u32, pub ways: Vec<Way>, pub way_idx: Vec<u32>, pub photo: Option<Vec<Level>>, pub cover: Option<Vec<Level>> }
/// what every ground and street is made of: shaders/stuff.wgsl
#[derive(Default)]
pub struct Stuff { pub stone: Vec<Level>, pub wear: Vec<Level>, pub litter: Vec<Level>, pub sward: Vec<Level> }
/// a block to be drawn: a cube of 1 m each way from its middle, turned and stretched (columns), and its colour
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Block { pub m: [f32; 16], pub tint: [f32; 4] }
/// left, top, width and height in parts of the picture, and a colour with its cover
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct Rect { pub at: [f32; 4], pub ink: [f32; 4] }
pub(crate) type V = [f64; 3];
/// where a picture is taken from, what is in its middle, what is up in it, and how many degrees it is high
#[derive(Clone, Copy, Debug)]
pub struct Eye { pub eye: V, pub at: V, pub up: V, pub fov: f64 }


/// The light of a picture, in the order of `Frame` in shaders/frame.wgsl, where each is explained. Light is what a white
/// wall sends back. Whoever knows the hour works it out (`piedmont-view`).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct Light {
    pub lamp: [f32; 4], pub sun: [f32; 4], pub sky: [f32; 4], pub side: [f32; 4], pub ground: [f32; 4],
    pub zenith: [f32; 4], pub horizon: [f32; 4], pub toward: [f32; 4], pub glow: [f32; 4],
    pub sun_dir: [f32; 4], pub disc: [f32; 4], pub moon: [f32; 4],
    pub haze: [f32; 4], pub film: [f32; 4], pub grade: [f32; 4], pub tone: [f32; 4], pub tint: [f32; 4],
    pub blade: [f32; 4], pub tip: [f32; 4], pub sward: [f32; 4], pub rule: [f32; 4],
}
/// the light, and the sky as `SKY` colours: round from the sun, and up; `stamp` is another when the table is
#[derive(Clone, Debug)]
pub struct Sky { pub light: Light, pub table: Arc<Vec<f32>>, pub stamp: u64 }
pub const SKY: [u32; 2] = [48, 32];
pub(crate) fn bytes<T: Copy>(v: &[T]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) } }
/// half as many bits, for textures
pub(crate) fn half(v: f32) -> u16 {
    let b = v.max(0.0).min(65504.0).to_bits();
    let e = (b >> 23) as i32 - 112;
    if e <= 0 { return if e < -10 { 0 } else { (((b & 0x7f_ffff) | 0x80_0000) >> (14 - e)) as u16 } }
    ((e as u32) << 10 | (b >> 13 & 0x3ff)) as u16
}
