//! Somebody else's way to draw the same pieces: the scene hands on whatever it is given, and lets them fill the picture in
//! light. Clouds, the frame's numbers, the local tone, bloom, film and all that is written on a picture stay as they are.
use super::{clip, Scene, Shot};
use super::{inner::Inner, view::{sized, Pane, View}};
use crate::{data::{Bud, Corner, House, Part, Piece, Plant}, post::{onto, within}, Gpu};
use wgpu::{Buffer, Sampler, Texture, TextureView};

/// What every program of the scene reads, for one that reads it by itself. `made`: sky, stone, wear, litter, sward, the sun's shadow;
/// `clouds`: their shade, their picture, how far off they are, and all round; `flora`: the table of kinds, its sampler and the six sheets, once something grows.
pub struct Seen<'a> { pub frame: &'a Buffer, pub samplers: &'a [Sampler; 3], pub made: &'a [TextureView; 6], pub clouds: [&'a TextureView; 4], pub lamps: &'a Buffer, pub flora: Option<(&'a Buffer, &'a Sampler, &'a [Texture; 6])>, /** the letters of shop signs and the map's logos */ pub names: [&'a TextureView; 2], /** trees that were broken off and lie or are on their way down */ pub fallen: &'a [crate::data::Tree] }
/// The first of these are called as pieces come and go, with the pictures the scene made for itself; the last once a picture.
pub trait Tracer {
    fn bud(&mut self, g: &Gpu, b: &Bud);
    fn plant(&mut self, g: &Gpu, p: &Plant);
    fn put(&mut self, g: &Gpu, key: (u32, u32), p: &Piece, photo: &TextureView, cover: &TextureView);
    /// some of a piece is broken off, and is among the things of the picture from now on
    fn lose(&mut self, _key: (u32, u32), _part: &Part) {}
    fn keep(&mut self, f: &dyn Fn((u32, u32)) -> bool);
    /// A building is hollow from now on: the piece's corners from `of.0` to `of.1` are nothing, and `n` stands there. `leaf`: its doors as they hang now
    fn open(&mut self, _g: &Gpu, _id: [u64; 2], _key: (u32, u32), _of: [u32; 2], _n: &Inner, _leaf: &[House]) {}
    /// its doors moved
    fn swing(&mut self, _g: &Gpu, _id: [u64; 2], _leaf: &[House]) {}
    /// its piece came anew, and has it as it was
    fn again(&mut self, _id: [u64; 2], _of: [u32; 2]) {}
    /// and it is as the piece has it
    fn shut(&mut self, _id: [u64; 2], _whole: &[House]) {}
    /// are buildings shown? Said before every picture
    fn houses(&mut self, _g: &Gpu, _on: bool) {}
    /// Said before pieces are given: which level of the map's tiles they are of, and from where one looks, metres east and south and how high over the ground. The pieces that are to be given once more (`held`: bytes the scene itself has on the card): they were left out for want of room, and now there is some.
    fn from(&mut self, _finest: u32, _at: [f64; 3], _held: u64) -> Vec<(u32, u32)> { vec![] }
    /// the pieces whose own ground is left out: the far ground is to be shown there
    fn coarse(&self) -> Vec<(u32, u32)> { vec![] }
    /// bytes the map's pieces take, and may
    fn room(&self) -> Option<[u64; 2]> { None }
    /// what is left out of the picture for want of room; none: nothing
    fn short(&self) -> Option<String> { None }
    fn put_far(&mut self, g: &Gpu, key: (u32, u32, u32), ground: &[Corner], photo: &TextureView, cover: &TextureView, trees: Option<&[Vec<crate::Tree>; 4]>);
    /// one of its trees, which of a quarter: how high it is from now on
    fn set_far(&mut self, _key: (u32, u32, u32), _q: usize, _i: usize, _tall: f32) {}
    fn keep_far(&mut self, f: &dyn Fn((u32, u32, u32)) -> bool);
    /// which of them are there, which of their quarters, and which finer ones are left out of those
    fn show_far(&mut self, g: &Gpu, s: &[((u32, u32, u32), [bool; 4], Vec<(u32, u32, u32)>)]);
    /// these of the pieces are not there, for coarser ground is; all others are
    fn veil(&mut self, w: &std::collections::BTreeSet<(u32, u32)>);
    /// Fills `to`, which is `HDR` and `DEPTH`, of `SAMPLES` and as large as `size`, with light and how far it came, as the scene's own passes would. Or why it cannot: the scene draws by itself from then on. `kept`: whatever it keeps from one picture to the next for who looks here; it is none at first, and every view has its own.
    fn trace(&mut self, g: &Gpu, s: &Shot, seen: &Seen, kept: &mut Option<Box<dyn std::any::Any + Send>>, to: [&TextureView; 2], size: [u32; 2]) -> Result<(), String>;
    /// its numbers, for a panel
    fn tuned(&mut self, _f: &mut dyn FnMut(&mut dyn piedmont_tune::Tuned)) {}
    /// bytes on the card
    fn weight(&self) -> u64;
    /// ms, if the card tells: tracing, what comes after it, and from one picture to the next
    fn took(&self) -> Option<[f64; 3]> { None }
    /// The next pictures of many are traced `wide` dots across, to be measured; none: as wide as was set. One that takes longer than `longest` ms is given up, and `trace` says so
    fn small(&mut self, _wide: Option<u32>, _longest: f64) {}
    /// ms of each picture the card has done since this was last asked, from when it was begun
    fn real(&mut self) -> Vec<f64> { vec![] }
    /// is nothing on its way that belongs into the picture?
    fn built(&self) -> bool { true }
    /// how often as bright the film is to have the next picture, because eyes got used to where they are
    fn eyes(&self) -> f32 { 1.0 }
    /// what is not in the picture although it was given: a fault, and not a want of room
    fn missing(&self) -> Option<String> { None }
    /// what the card has not finished building yet, where that matters
    fn waits(&self) -> Option<String> { None }
    /// what there is to say of it: names and numbers
    fn say(&self) -> String;
}
impl Scene {
    pub(super) fn draw_traced(&mut self, g: &Gpu, v: &mut View, s: &Shot, view: &TextureView, pane: Pane, fresh: bool) {
        let size = pane.size;
        let Some(mut t) = self.tracer.take() else { return };
        t.houses(g, self.houses);
        self.kit.opened = t.eyes();
        if v.target.as_ref().is_none_or(|t| t.size != size) { v.target = Some(self.post.target(&g.device, size, None)) }
        sized(g, &self.kit, &self.clouds, v, size);
        // (a picture on its own is the sixteenth of a row of them, as in `draw`)
        for i in 0..if s.still && s.clouds.is_some() { 17 } else { 1 } {
            let seen = self.clouds.tick(g, &mut v.clouds, s.clouds, &s.eye, s.seconds);
            self.kit.turf = { let g = &self.meadow.sward; [g.ground, g.relief, g.sway].map(|v| v as f32) };
            let sight = self.kit.tell(&g.queue, &mut v.reads, &s.eye, s.sky, v.shade.now, seen, &s.weather, (s.swell, s.sea), pane, s.seconds);
            if i < 16 { self.clouds.draw(g, &v.reads.plain, &mut v.clouds, &s.eye, sight, None) }
        }
        // (whoever draws the next one without rays has it as ever)
        self.kit.opened = 1.0;
        let sight = clip(&s.eye, size).0;
        let rooms = self.room_lamps();
        self.veils.aim(g, s.veils, s.built);
        self.puffs.aim(g, s.eye.eye, &sight, s.puffs);
        self.lights.aim(g, &self.kit.lamps, s.eye.eye, s.sky.light.lamp[3], self.pieces.values().map(|t| &t.lamps[..]).chain([&rooms[..]]), s.lamps, s.own, self.far.lamps as f32);
        let to = v.target.as_ref().unwrap();
        let well = {
            let (frame, samplers, made) = self.kit.seen(&v.reads);
            let [shaded, picture, far, around] = &v.clouds.seen();
            t.trace(g, s, &Seen { frame, samplers, made, clouds: [shaded, picture, far, around], lamps: &self.kit.lamps, flora: self.grove.as_ref().map(crate::grove::Grove::seen), names: [&self.names.1, &self.names.4], fallen: &self.fallen }, &mut v.kept, [&to.many, &to.deep], size)
        };
        self.write(g, s.letters);
        let n_lines = s.lines.len() as u32;
        if n_lines > 0 { self.lines.fill(g, s.lines); }
        let (rects, to) = (self.rects.fill(g, s.rects), v.target.as_ref().unwrap());
        let mut e = g.device.create_command_encoder(&Default::default());
        {
            // what is no surface, or too thin for one: wires, the glass of lamps, what falls, fire and smoke
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("over"), color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &to.many, depth_slice: None, resolve_target: Some(&to.one), ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Discard } })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &to.deep, depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Discard }), stencil_ops: None }), ..Default::default()
            });
            r.set_bind_group(0, &v.reads.common, &[]);
            // (a wire far off is thinner than a dot, and most rays go past it)
            r.set_pipeline(&self.wire);
            for (b, n) in self.pieces.values().filter(|t| super::in_view(&sight, t.round)).filter_map(|t| t.wires.as_ref()) { r.set_vertex_buffer(0, b.slice(..)); r.draw(0..6, 0..*n) }
            if n_lines > 0 { if let Some(b) = &self.lines.0 { r.set_pipeline(&self.line); r.set_vertex_buffer(0, b.slice(..)); r.draw(0..6, 0..n_lines) } }
            self.air.draw(&mut r);
            self.lights.draw(&mut r);
            self.veils.draw(&mut r);
            self.puffs.draw(&mut r);
            Self::falls(&self.falling, &v.falling, g, &s.weather, &mut r);
        }
        self.post.measure(&mut e, &v.reads.common, to, None);
        self.post.bloom(&mut e, &v.reads.common, to);
        self.chart.draw(&mut e);
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor { label: Some("film"), color_attachments: &[Some(onto(view, fresh))], ..Default::default() });
            within(&mut r, pane);
            self.post.develop(&mut r, &v.reads.common, to);
            self.chart.lay(&mut r);
            if !s.rects.is_empty() { r.set_pipeline(&self.flat); r.set_bind_group(0, &v.reads.common, &[]); r.set_bind_group(1, &self.letters.1.as_ref().unwrap().1, &[]); r.set_vertex_buffer(0, rects.slice(..)); r.draw(0..6, 0..s.rects.len() as u32) }
        }
        g.queue.submit([e.finish()]);
        let _ = g.device.poll(wgpu::PollType::Poll);
        (self.triangles, self.draws) = (0, 0);
        match well { Ok(()) => self.tracer = Some(t), Err(e) => self.refused = Some(e) }
    }
}
