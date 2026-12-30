//! Everything is a prop (docs/dev/makers.md): what a maker is asked, what it answers, and the table it is looked up in.
//! Plain data in, plain data out: nothing here knows the world, the map's files, the clock or the card.
//! The frame of what is made once, such as a building, is the map's own: x east, y up, z south, metres.
pub mod boxes;
mod made;
mod table;
pub use made::*;
pub use table::{Claim, Inner, Layer, Said, Table};
use std::{collections::HashMap, future::Future, pin::Pin};

/// a place on the ground: x east, z south
pub type P = [f64; 2];

/// How much of a thing is wanted. A maker that knows only one answers with it for all.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Detail { /** from half a kilometre on */ Far, Near, /** near, and with what whoever makes its rooms must know: `Made::shell` and `Made::openings` */ Inside }

/// What the map says of a building. `area`: m2; `rect`: the box that fits it best: long, wide, and the way the long side runs, degrees from east; none: it fills none.
#[derive(Clone, Debug, Default)]
pub struct Building { pub ring: Vec<P>, pub height: f64, pub mid: P, pub area: f64, pub rect: Option<[f64; 3]>, pub tags: HashMap<String, String>, /** as it was measured from the air: 0 nobody did, 1 flat, 2 pitched, 3 pitched along its front */ pub roof: u8 }
impl Building { pub fn tag(&self, k: &str) -> &str { self.tags.get(k).map_or("", |s| s) } }

/// How high the ground is. In Rust it is the map's own, asked where one likes; whoever is not in this program gets a `Patch` of it.
pub trait Ground: Sync {
    fn at(&self, x: f64, z: f64) -> Option<f64>;
    /// the same as a grid of numbers; NaN where there is none
    fn patch(&self, lo: P, hi: P, step: f64) -> Patch {
        let n = [0, 1].map(|i| ((hi[i] - lo[i]) / step).ceil().max(1.0) as usize + 1);
        Patch { from: lo, step, wide: n[0], up: (0..n[0] * n[1]).map(|i| self.at(lo[0] + (i % n[0]) as f64 * step, lo[1] + (i / n[0]) as f64 * step).map_or(f32::NAN, |h| h as f32)).collect() }
    }
}
impl<F: Fn(f64, f64) -> Option<f64> + Sync> Ground for F { fn at(&self, x: f64, z: f64) -> Option<f64> { self(x, z) } }
/// `wide`: posts from west to east; row by row from the north
#[derive(Clone, Debug, PartialEq)]
pub struct Patch { pub from: P, pub step: f64, pub wide: usize, pub up: Vec<f32> }
impl Ground for Patch {
    fn at(&self, x: f64, z: f64) -> Option<f64> {
        let (u, v, high) = ((x - self.from[0]) / self.step, (z - self.from[1]) / self.step, self.up.len() / self.wide.max(1));
        if self.wide < 2 || high < 2 || !(u >= 0.0 && v >= 0.0 && u <= (self.wide - 1) as f64 && v <= (high - 1) as f64) { return None }
        let (i, k) = ((u as usize).min(self.wide - 2), (v as usize).min(high - 2));
        let (fu, fv, h) = (u - i as f64, v - k as f64, |i: usize, k: usize| f64::from(self.up[k * self.wide + i]));
        Some((h(i, k) * (1.0 - fu) + h(i + 1, k) * fu) * (1.0 - fv) + (h(i, k + 1) * (1.0 - fu) + h(i + 1, k + 1) * fu) * fv).filter(|h| h.is_finite())
    }
}

/// a garage where its drive comes to the house: in which wall, how far along it (0 to 1), how wide, and how high its floor is
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Garage { pub wall: usize, pub t: f64, pub w: f64, pub z: f64 }
/// What a thing may know of what is round it, looked up before it is asked.
#[derive(Clone, Copy)]
pub struct Near<'a> {
    pub ground: &'a dyn Ground,
    /// the point of a road it looks at; only near by
    pub street: Option<P>,
    /// the nearest point of any road or path, for what is as wide and low as a row of shops (`wide`)
    pub lane: Option<P>,
    /// has it a wall in common with another one; for the same
    pub attached: bool,
    /// how dense the town is there, m2 of floor to one of ground; for the same, else 0
    pub density: f64,
    pub garage: Option<Garage>,
    /// how well the place is kept: 0 badly, 1 well
    pub kept: f64,
    /// the outlines of the buildings beside it, where its rooms are asked for
    pub others: &'a [Vec<P>],
}
/// Is it wide and low, as a row of shops is? For these alone `Near::lane`, `Near::attached` and `Near::density` are looked up: that takes a while, and nothing else has a use for it.
pub fn wide(b: &Building) -> bool { b.area >= 380.0 && b.height < 9.5 }
/// the first number of a corner's `kind` that is nothing but its colour; the other built-in materials are in shaders/house.wgsl
pub const PLAIN: f32 = 12.0;

/// `kind`: the name it is asked under; `id`: holds from one time to the next, here the bits of a building's middle; `shell`: for rooms, the building they are in, as its maker made it
#[derive(Clone, Copy)]
pub struct Ask<'a> { pub kind: &'a str, pub id: [u64; 2], pub detail: Detail, pub facts: &'a Building, pub near: Near<'a>, pub shell: Option<&'a Made> }

/// Steps: an answer may be waited for, and between two steps others have their turn.
pub type Making<'a> = Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>>;
/// Whoever makes a thing. The same question gets the same answer.
pub trait Maker: Send + Sync {
    /// another number empties what was kept of it
    fn version(&self) -> u32 { 1 }
    /// `inner`: who would have made it otherwise: to be asked, and its answer changed, or to be left alone. `out` comes empty.
    fn make<'a>(&'a self, ask: &'a Ask<'a>, inner: Inner<'a>, out: &'a mut Made) -> Making<'a>;
}
