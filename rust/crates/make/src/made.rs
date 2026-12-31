//! What a maker answers.
use crate::P;

/// A corner of what is painted with the built-in surfaces. `kind`: which one, and its own numbers (shaders/house.wgsl); `n`: the way it looks, 32767 to 1
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Corner { pub at: [f32; 3], pub n: [i16; 4], pub tint: [u8; 4], pub wall: [f32; 4], pub kind: [f32; 4], pub hill: [f32; 2] }
/// a cube by its matrix, and its colour in linear light
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Block { /* tint's fourth: 0 is the inside of what one sits in, which throws no shadow; such come last */ pub m: [f32; 16], pub tint: [f32; 4] }
/// What gives light of its own at night. `range`: how far it reaches, m, less than nothing for one that hangs in a room and lights nothing that is always outside; `inner`, `outer`: the cosines between which its beam goes out, less than -1.5 for one that shines all round;
/// `colour`: what falls on a place a metre off; `glass`: how bright it is to look at, and `wide` across, m: less than nothing where a glass is drawn already, and 0 for none.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lamp { pub at: [f32; 3], pub range: f32, pub dir: [f32; 3], pub inner: f32, pub colour: [f32; 3], pub outer: f32, pub glass: [f32; 3], pub wide: f32 }
/// a door's leaf, or half of one, or one section; `kind`: 0 on hinges, 1 slides, 2 goes up in sections. `part`: which half, -1 or 1, or how high a section's middle is, m. `at`: the middle of the sill, `out`: the way out of the wall, x and z; `size`: of the whole door; `head`: m of room over it
#[derive(Clone, Debug, PartialEq)]
pub struct Leaf { pub v: Vec<Corner>, pub kind: u8, pub part: f32, pub at: [f32; 3], pub out: [f32; 2], pub size: [f32; 2], pub head: f32 }

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Opens { Hinge, /** in two halves */ Slide, /** up under the ceiling, for a car */ Lift }
/// `at`: the middle of its sill on the outside of the wall; `out`: the way out of it, x and z; `room`: which one it opens on
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Door { pub kind: Opens, pub at: [f64; 3], pub out: P, pub wide: f64, pub high: f64, pub garage: bool, pub room: usize }
/// `level`: storeys over the one the doors are on
#[derive(Clone, Debug, PartialEq)]
pub struct Room { pub ring: Vec<P>, pub holes: Vec<Vec<P>>, pub floor: f64, pub ceiling: f64, pub level: usize }
/// where one stands before a lift's doors and which way one comes out of them (yaw 0 is north): in the lobby and on the roof
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lift { pub low: ([f64; 3], f64), pub roof: ([f64; 3], f64) }
/// what stops a car or a foot
#[derive(Clone, Debug, PartialEq)]
pub enum Solid { /** its middle, how far it is turned about the upright, and half its size */ Box { at: [f32; 3], turn: f32, half: [f32; 3] }, /** triangles, three corners each */ Mesh(Vec<[f32; 3]>) }

/// What a building is, for whoever makes rooms in it. `ring`: against the clock as seen from above, x east and y NORTH; `eaves`: the top of its walls; `deck`: its flat roof;
/// `floors`: how high the ground floor is, a storey, the parapet, and how many there are; `street`: the point of a road it looks at
#[derive(Clone, Debug, PartialEq)]
pub struct Mass { pub ring: Vec<P>, pub seed: f64, pub style: i32, pub area: f64, pub height: f64, pub base: f64, pub foot: f64, pub eaves: f64, pub deck: f64, pub floors: [f64; 4], pub street: Option<P> }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum What { Door, Garage, Window, /** a step, a porch */ Solid, /** what stands on the roof: `at` is its middle, `n` the way it is wide */ Plant }
/// something on its walls: the middle of it, the way out, how wide, from where to where up and out; y NORTH here too
#[derive(Clone, Debug, PartialEq)]
pub struct Opening { pub what: What, pub at: P, pub n: P, pub w: f64, pub z: P, pub out: P, pub tint: [f64; 3] }

/// The rooms of a building. The first three are triangles, corner by corner. `show`: the building again with its doorways open, the first `plain` corners of it as a house is painted and the rest as a front;
/// `faces`: walls, floors and ceilings inside; `leaves`: of each door; `lamps`: with the storey each is on; `floors`: what one stands on, apart from `solids`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Inside { pub show: Vec<Corner>, pub plain: usize, pub faces: Vec<Corner>, pub leaves: Vec<Vec<Leaf>>, pub things: Vec<Block>, pub lamps: Vec<(usize, Lamp)>, pub doors: Vec<Door>, pub rooms: Vec<Room>, pub lift: Option<Lift>, pub solids: Vec<Solid>, pub floors: Vec<Solid> }

/// Everything a maker can answer; what it has nothing to say to stays empty. `plain`, `fronts`: three numbers of `corners` to a face, as a house is painted and as the front of a larger building is.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Made { pub corners: Vec<Corner>, pub plain: Vec<u32>, pub fronts: Vec<u32>, pub shell: Option<Mass>, pub openings: Vec<Opening>, pub inside: Option<Box<Inside>> }
/// corners a single thing may have
const MOST: usize = 2_000_000;
impl Made {
    /// empty, and the room it had is kept for the next one
    pub fn clear(&mut self) { self.corners.clear(); self.plain.clear(); self.fronts.clear(); self.shell = None; self.openings.clear(); self.inside = None }
    /// Can it be used as it is? None: yes; else what is wrong with it.
    pub fn wrong(&self) -> Option<String> {
        let n = self.corners.len();
        if n > MOST { return Some(format!("{n} corners, and {MOST} are the most")) }
        for (name, l) in [("plain", &self.plain), ("fronts", &self.fronts)] {
            if l.len() % 3 != 0 { return Some(format!("{} numbers in {name} are no triangles", l.len())) }
            if let Some(i) = l.iter().find(|i| **i as usize >= n) { return Some(format!("{name} has corner {i} of {n}")) }
        }
        let odd = |c: &[Corner]| c.iter().position(|c| !c.at.iter().chain(&c.wall).chain(&c.kind).chain(&c.hill).all(|v| v.is_finite()));
        if let Some(i) = odd(&self.corners) { return Some(format!("corner {i} is nowhere")) }
        let r = self.inside.as_ref()?;
        for (name, l) in [("show", &r.show), ("faces", &r.faces)] {
            if l.len() % 3 != 0 || l.len() > MOST { return Some(format!("{} corners in {name}", l.len())) }
            if let Some(i) = odd(l) { return Some(format!("corner {i} of {name} is nowhere")) }
        }
        if r.plain > r.show.len() || r.plain % 3 != 0 { return Some(format!("{} of {} corners are plain", r.plain, r.show.len())) }
        if r.leaves.len() != r.doors.len() { return Some(format!("{} doors, and leaves for {}", r.doors.len(), r.leaves.len())) }
        if let Some(i) = r.doors.iter().position(|d| d.room >= r.rooms.len() || !d.at.iter().chain(&d.out).chain([&d.wide, &d.high]).all(|v| v.is_finite())) { return Some(format!("door {i} leads nowhere")) }
        if let Some(i) = r.rooms.iter().position(|r| r.ring.len() < 3 || !(r.ceiling > r.floor)) { return Some(format!("room {i} is none")) }
        let bad = |s: &Solid| match s { Solid::Box { at, turn, half } => !at.iter().chain([turn]).all(|v| v.is_finite()) || !half.iter().all(|h| *h > 0.0 && h.is_finite()), Solid::Mesh(v) => v.len() % 3 != 0 || !v.iter().flatten().all(|v| v.is_finite()) };
        if let Some(i) = r.solids.iter().chain(&r.floors).position(bad) { return Some(format!("solid {i} has no shape")) }
        None
    }
}
