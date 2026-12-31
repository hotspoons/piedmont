//! A game on its way, at the start or when another map was chosen. The window is there at once and says so; the ground and what
//! stands on it are made by other threads and taken in a little with every picture, and the renderer's programs are made beside
//! it, so that the window is never without an answer for long (a Mac shows a beach ball after two seconds).
use super::{Half, Map, Play};
use crate::{atlas, dress, filled, gpu::Making, opened, options::keep};
use piedmont_engine::Game;
use piedmont_os::Place;
use piedmont_view::{Loading, News};
use std::time::{Duration, Instant};
use winit::event_loop::ActiveEventLoop;

/// s of each picture that go into what is on its way
const MOST: f64 = 0.012;
enum Stage { Read, Ground, Scenery }
/// what the options were, for when the other map cannot be had
type Was = (Option<String>, Option<String>, Option<[f64; 2]>, Option<Place>);
pub(super) struct Coming { /** the window before it has a scene, and who makes that; none: it has one */ pub half: Option<(Half, Making)>, was: Option<Was>, game: Option<Game>, stage: Stage, says: &'static str, /** pictures that said so */ shown: u32, /** of this stage: how much was left at most */ most: usize, part: f32, since: Instant, /** the longest that the window was kept waiting, s, and at what */ slow: (f64, &'static str), show: Loading }
impl Coming {
    pub fn new(half: Option<(Half, Making)>, was: Option<Was>, show: Loading) -> Self { Coming { half, was, game: None, stage: Stage::Read, says: "Reading the map", shown: 0, most: 1, part: 0.0, since: Instant::now(), slow: (0.0, ""), show } }
    fn at(&mut self, says: &'static str, from: f32, to: f32, left: usize) {
        if self.says != says { (self.says, self.most) = (says, 1) }
        self.most = self.most.max(left);
        // (more may turn up on the way: the line never goes back)
        self.part = self.part.max(from + (to - from) * (1.0 - left as f32 / self.most as f32))
    }
}
impl Play<'_> {
    /// Another map in the place of this one; if it cannot be had, this one goes on and says why.
    pub(super) fn open(&mut self, m: Map) {
        let Some(s) = &self.screen else { return };
        let show = Loading::new(&s.gpu, s.view);
        let was = (self.o.map.replace(m.0), std::mem::replace(&mut self.o.data, m.1), self.o.start.at.take(), self.o.files.clone());
        self.hold(false);
        self.speaker = None;
        self.coming = Some(Coming::new(None, Some(was), show))
    }
    /// one picture of it
    pub(super) fn comes(&mut self, l: &ActiveEventLoop) {
        let Some(mut c) = self.coming.take() else { return };
        let drawn = {
            let (surface, config, gpu, view) = match (&c.half, &self.screen) { (Some((h, _)), _) => (&h.surface, &h.config, &h.gpu, h.view), (None, Some(s)) => (&s.surface, &s.config, &s.gpu, s.view), _ => return };
            use wgpu::CurrentSurfaceTexture as C;
            match surface.get_current_texture() {
                C::Success(t) => {
                    let to = t.texture.create_view(&wgpu::TextureViewDescriptor { format: Some(view), ..Default::default() });
                    c.show.draw(gpu, &to, [config.width, config.height], c.says, c.part, c.since.elapsed().as_secs_f32());
                    gpu.queue.present(t);
                    c.shown += 1;
                    true
                }
                C::Suboptimal(_) | C::Outdated | C::Lost => { surface.configure(&gpu.device, config); false }
                _ => false,
            }
        };
        // (nobody sees the window: nothing else would hold the loop back)
        if !drawn { std::thread::sleep(Duration::from_millis(4)); c.shown += 1 }
        // (the wait for the screen is none of ours)
        let work = Instant::now();
        let does = c.says;
        let r = self.further(&mut c);
        let took = work.elapsed().as_secs_f64();
        if took > c.slow.0 { c.slow = (took, does) }
        self.last = Instant::now();
        match r {
            Ok(false) => self.coming = Some(c),
            Ok(true) => println!("started in {:.1} s; the window was kept waiting {:.0} ms at most, at \"{}\"", c.since.elapsed().as_secs_f64(), c.slow.0 * 1000.0, c.slow.1),
            Err(e) => match c.was.take() {
                Some(was) => {
                    eprintln!("piedmont: {e}");
                    self.game.world.said.push(e);
                    self.menu.now.map = was.0.clone();
                    keep(&self.menu.now);
                    (self.o.map, self.o.data, self.o.start.at, self.o.files) = was;
                    self.speaker = super::listen(&self.o)
                }
                None => { self.failed = Some(e); l.exit(); return }
            },
        }
        let half = self.coming.as_ref().and_then(|c| c.half.as_ref()).map(|h| &h.0.window);
        let w = half.or(self.screen.as_ref().map(|s| &s.window));
        if let Some(w) = w { w.request_redraw() }
    }
    /// a little more of it; true: the game is there
    fn further(&mut self, c: &mut Coming) -> Result<bool, String> {
        let from = Instant::now();
        if c.half.as_ref().is_some_and(|h| h.1.done()) {
            let (h, scene) = c.half.take().unwrap();
            println!("the renderer's programs were ready after {:.1} s", c.since.elapsed().as_secs_f64());
            self.screen = Some(h.whole(scene.take()?, &self.o, &self.game));
        }
        match c.stage {
            // (first a picture has to have said so)
            Stage::Read => if c.shown >= 2 { c.game = Some(opened(&mut self.o)?); c.stage = Stage::Ground; c.at("Laying the ground", 0.05, 0.4, 1) },
            Stage::Ground => {
                let g = c.game.as_mut().ok_or("there is no game")?;
                let left = g.coming();
                c.at("Laying the ground", 0.05, 0.4, left);
                if left > 0 { std::thread::sleep(Duration::from_millis(1)); return Ok(false) }
                filled(c.game.as_mut().unwrap(), &self.o, self.extend)?;
                c.stage = Stage::Scenery;
                c.at("Preparing the graphics", 0.4, 0.45, 1)
            }
            Stage::Scenery => {
                let Some(s) = &mut self.screen else { std::thread::sleep(Duration::from_millis(1)); return Ok(false) };
                if let Some(g) = c.game.take() {
                    self.game = g;
                    self.game.world.said.append(&mut self.hello);
                    self.news = News::default();
                    self.safe.fresh();
                    s.scene.keep(|_| false);
                    s.scene.keep_far(|_| false);
                    (s.dress, s.atlas, s.sun) = (dress(&self.o, &self.game), atlas(&self.o), self.o.sun(&self.game.world));
                    c.at("Building the scenery", 0.45, 1.0, 1)
                }
                if let Some(site) = self.game.world.site.as_mut() {
                    loop {
                        s.dress.sync(&s.gpu, &mut s.scene, Some(site), false);
                        if s.dress.rests() || from.elapsed().as_secs_f64() > MOST { break }
                        std::thread::sleep(Duration::from_micros(300))
                    }
                    c.at("Building the scenery", 0.45, 1.0, s.dress.left(site));
                    if !s.dress.rests() { return Ok(false) }
                }
                s.dress.sync(&s.gpu, &mut s.scene, self.game.world.site.as_mut(), true);
                self.speaker = super::listen(&self.o);
                // (a level goes on with the map, as a program does)
                if c.was.is_some() { let n = self.menu.playing.clone(); self.game.world.play_level(&n); } else { self.menu.picks.clear(); self.menu.picks.push(self.light()); self.switch() }
                return Ok(true)
            }
        }
        Ok(false)
    }
}
