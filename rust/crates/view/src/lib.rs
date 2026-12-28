//! What a `World` looks like, as the plain data the renderer takes. Between the two, and the same in a window and in a
//! page: no window, files, threads or clock here either.
mod dress;
mod figures;
pub mod hud;
pub use dress::{Dress, Made};
pub use figures::{block, blocks, car, figure, yaw_pose};
use piedmont_engine::{camera::Camera, World};
use piedmont_render::{wgpu::TextureView, Eye, Gpu, Scene};
use std::collections::VecDeque;

pub fn eye(c: &Camera) -> Eye { Eye { eye: c.eye, at: c.at, up: c.up, fov: c.fov } }
/// one picture of the world, with `news` written on it
pub fn draw(g: &Gpu, s: &mut Scene, w: &World, news: &[String], to: &TextureView, size: [u32; 2]) { s.draw(g, &eye(&w.camera), &blocks(w), &hud::page(w, news, size), to, size) }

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
