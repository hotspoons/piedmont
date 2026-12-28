//! What a `World` looks like, as the plain data the renderer takes. Between the two, and the same in a window and in a
//! page: no window, files, threads or clock here either.
mod building;
mod dress;
mod drives;
mod figures;
mod house;
pub mod hud;
pub mod light;
mod street;
mod stuff;
pub mod trees;
pub use dress::{Dress, Made};
pub use stuff::stuff;
pub use figures::{block, blocks, car, figure, yaw_pose};
use piedmont_engine::{camera::Camera, World};
use light::Sun;
use piedmont_render::{wgpu::TextureView, Eye, Gpu, Scene, Shot};
use std::collections::VecDeque;

pub fn eye(c: &Camera) -> Eye { Eye { eye: c.eye, at: c.at, up: c.up, fov: c.fov } }
/// what is written on a picture besides what the world itself says: what somebody was told, oldest first, and a box of lines on the right
#[derive(Clone, Copy, Default)]
pub struct Words<'a> { pub news: &'a [String], pub panel: &'a [String] }
/// One picture of the world, with words on it; none: nothing at all is written. `dt`: seconds since the last; none: this one stands alone.
#[allow(clippy::too_many_arguments)]
pub fn draw(g: &Gpu, s: &mut Scene, sun: &mut Sun, w: &World, words: Option<&Words>, dt: Option<f64>, to: &TextureView, size: [u32; 2]) {
    let c = eye(&w.camera);
    let d = [0, 1, 2].map(|i| c.at[i] - c.eye[i]);
    let l = d.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
    // (a world with no map is in Maryland)
    let sky = sun.sky(w.date, w.site.as_ref().map_or([-76.7, 39.0], |s| s.place), d.map(|v| v / l), w.ground(c.eye[0], c.eye[2]).unwrap_or(0.0), dt);
    s.draw(g, &Shot { eye: c, sky: &sky, blocks: &blocks(w), rects: &words.map_or(vec![], |n| hud::page(w, n, size)), seconds: w.time, ground: &|x, z| w.ground(x, z) }, to, size)
}

/// the last things somebody was told, each for a few seconds
#[derive(Default)]
pub struct News(VecDeque<(f64, String)>);
impl News {
    /// takes them from the world, and gives back the new ones
    pub fn hear(&mut self, w: &mut World) -> Vec<String> {
        let new = std::mem::take(&mut w.said);
        self.0.extend(new.iter().map(|s| (w.time + 6.0, s.clone())));
        while self.0.front().is_some_and(|n| n.0 < w.time) { self.0.pop_front(); }
        new
    }
    pub fn lines(&self) -> Vec<String> { self.0.iter().map(|n| n.1.clone()).collect() }
}
