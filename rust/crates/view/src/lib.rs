//! What a `World` looks like, as the plain data the renderer takes. Between the two, and the same in a window and in a
//! page: no window, files, threads or clock here either.
mod aircraft;
mod bare;
mod arms;
mod brook;
mod building;
pub mod clouds;
mod dress;
mod drives;
mod far;
mod figures;
mod flame;
mod heaps;
mod house;
mod makers;
mod rooms;
mod lamps;
mod lots;
mod tunnels;
mod litter;
mod under;
pub mod veil;
pub mod wake;
mod kept;
mod kit;
mod props;
mod shops;
mod signs;
mod pylon;
mod govern;
pub mod hud;
mod letters;
pub use letters::bring;
pub use loading::Loading;
mod loading;
mod menu;
mod night;
mod tuner;
pub mod light;
pub mod markers;
pub mod map;
mod street;
mod stage;
mod style;
mod stuff;
mod walls;
mod water;
mod ways;
pub mod trees;
pub use aircraft::Fleet;
pub use dress::{Dress, Made};
pub use makers::built_in;
pub use stuff::stuff;
pub use figures::{block, blocks, things, yaw_pose};
use piedmont_engine::{camera::Camera, looks::Knob, World};
pub use figures::blinks;
use figures::lights;
use light::Sun;
use piedmont_render::{wgpu::TextureView, Eye, Gpu, Pane, Scene, Shore, Shot, Swell, View};
use piedmont_engine::{reach::{self, OPEN}, site::SEA, weather::overcast};
use std::collections::VecDeque;

/// m: how far the sea is drawn: as far as the ground is; past that it is painted on the ground, where there is any (far.rs)
const SEEN: f32 = 5200.0;
pub fn eye(c: &Camera) -> Eye { let (at, up, fov) = c.seen(); Eye { eye: c.eye, at, up, fov } }
/// what is written on a picture besides what the world itself says: what somebody was told, oldest first, and a box of lines on the right
#[derive(Clone, Copy, Default)]
pub struct Words<'a> { pub news: &'a [String], pub panel: &'a [String], pub menu: Option<&'a Menu>, /** dots at the left of the last lines that are somebody else's: the small map's */ pub aside: f32, /** the gear a car is in, and how near its engine is to the most it may turn */ pub gear: Option<(usize, f64)> }
pub use govern::{levers, Took};
pub use tuner::Tuning;
pub use menu::{MOTION, ours, Ask, Menu, Settings, Pick};
pub use map::Atlas;
pub use stage::{Job, Posed};
pub use style::three::NAMES as STYLES;
/// One picture of the world, with words on it; none: nothing at all is written. `dt`: seconds since the last; none: this one stands alone.
#[allow(clippy::too_many_arguments)]
pub fn draw(g: &Gpu, s: &mut Scene, sun: &mut Sun, w: &World, words: Option<&Words>, dt: Option<f64>, to: &TextureView, size: [u32; 2]) { paint(g, s, None, sun, w, words, dt, to, Pane::whole(size), true) }
/// What one of several sees, who looks by `w.camera`, on his part of the surface; `fresh`: the first on this surface, which wipes it. `v` and `sun` are his own: what he saw last, how his eyes have got used to the light, and the storms over him.
#[allow(clippy::too_many_arguments)]
pub fn draw_in(g: &Gpu, s: &mut Scene, v: &mut View, sun: &mut Sun, w: &World, words: Option<&Words>, dt: Option<f64>, to: &TextureView, pane: Pane, fresh: bool) { paint(g, s, Some(v), sun, w, words, dt, to, pane, fresh) }
#[allow(clippy::too_many_arguments)]
fn paint(g: &Gpu, s: &mut Scene, v: Option<&mut View>, sun: &mut Sun, w: &World, words: Option<&Words>, dt: Option<f64>, to: &TextureView, pane: Pane, fresh: bool) {
    let c = eye(&w.camera);
    let d = [0, 1, 2].map(|i| c.at[i] - c.eye[i]);
    let l = d.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
    // (a world with no map is in Maryland)
    let (floor, base, at) = (w.ground(c.eye[0], c.eye[2]).unwrap_or(0.0), w.ground(0.0, 0.0).unwrap_or(0.0), [c.eye[0], c.eye[2]]);
    // an aircraft climbs out of a grey day into the blue: only what is over it shuts the sky
    let (k, up) = (&w.weather, c.eye[1] - base);
    let grey = if up < 150.0 || k.grey < 0.02 { k.grey } else { k.grey * (overcast(&k.air, &k.cells, at[0], at[1], up) / overcast(&k.air, &k.cells, at[0], at[1], 0.0).max(1e-3)).min(1.0) };
    sun.told(w.numbers());
    (s.houses, s.trees, s.grass) = (!w.hides("buildings"), !w.hides("trees"), !w.hides("grass"));
    sun.weather = light::Weather { grey, tint: k.look.tint, fog: k.look.fog };
    sun.town = w.site.as_ref().and_then(|s| s.night).map_or(0.0, |t| t.glow) * piedmont_engine::night::air_above(up);
    sun.moved = w.site.as_ref().and_then(|s| s.green).map_or(0.0, |g| g.grass(sun.season.day));
    sun.flash = clouds::lit_by(k, at, sun.look[Knob::Lightning]);
    let mut sky = sun.sky(w.date, w.site.as_ref().map_or([-76.7, 39.0], |s| s.place), d.map(|v| v / l), floor, up, dt);
    if let Some(s) = &w.site { sky.light.beds = s.regions.table() }
    sky.night = night::over(w, up, grey, sky.light.sun_dir[3]);
    let mut weather = sun.over.falling(k, at, up, dt.unwrap_or(0.0));
    let holes = tunnels::holes(w);
    // (under a roof the renderer lets none fall, and what falls before the window is still seen)
    if holes.is_some() { weather.count = 0 }
    (weather.count, weather.cover) = (((f64::from(weather.count) * sun.look[Knob::Fall]) as u32).min(60_000), weather.cover * sun.look[Knob::FallOpacity] as f32);
    weather.kept = w.wishes.upkeep as f32;
    if let Some(m) = words.and_then(|w| w.menu) { s.sees.every = m.every(); (s.sitter, s.covered) = (m.sitter(pane.size), m.covers()) }
    let clouds = sun.over.clouds(k, at, base, &sun.lit, sun.look[Knob::Lightning]);
    let (mut all, (mut lamps, own), signals) = (things(w), lights(w), if w.hides("signals") { Default::default() } else { props::signals(w) });
    all.extend(signals.0);
    all.extend(props::fallen(g, s, w));
    if !w.hides("trees") { all.extend(props::scars(w)) }
    lamps.extend(signals.1);
    // (a blast lights what is round it before any car does)
    all.extend(arms::things(w));
    all.extend(heaps::things(w));
    lamps.splice(own..own, arms::lamps(w).into_iter().chain(flame::lamps(w, &sun.burner)));
    // (each who looks has markers of their own: these are of the one there is)
    thread_local! { static MARKS: std::cell::RefCell<markers::Markers> = std::cell::RefCell::default() }
    let marked = MARKS.with_borrow_mut(|m| m.see(w));
    thread_local! { static FLEET: std::cell::RefCell<aircraft::Fleet> = std::cell::RefCell::default() }
    s.fly(g, FLEET.with_borrow_mut(|f| f.see(w, pane.size, dt.is_none())).as_ref());
    all.extend(marked.things);
    lamps.splice(own..own, marked.lamps);
    let swell = w.site.as_ref().map(|s| { let (breeze, band, row) = s.waves.told(w.time); Swell { piers: water::piers(w), wash: wake::washes(w), breeze, band, row, fetch: OPEN as f32, shore: s.sea.then(|| Shore { corner: s.lee.corner.map(|v| v as f32), step: reach::STEP as f32, side: reach::SIDE as u32, dots: s.lee.dots.clone(), stamp: s.lee.stamp }) } }).unwrap_or_default();
    veil::with_built(w, |built| hud::with(w, words, pane.size, |rects, letters| {
        let lines: Vec<piedmont_render::Line> = w.lines.iter().map(|l| piedmont_render::Line { a: l.a.map(|v| v as f32), b: l.b.map(|v| v as f32), tint: l.tint }).collect();
        let shot = Shot { eye: c, sky: &sky, clouds: Some(&clouds), weather, still: dt.is_none(), blocks: &blocks(w), things: &all, puffs: &arms::puffs(w).into_iter().chain(flame::puffs(w, &sun.burner)).chain(wake::spray(w)).chain(marked.puffs).collect::<Vec<_>>(), veils: &[], built, lamps: &lamps, own: (own, w.lit() as f32), rects, letters, seconds: w.time, sea: w.site.as_ref().filter(|s| s.sea).map(|s| [(SEA + s.tide.rise()) as f32, SEEN]), swell: &swell, dry: &tunnels::dry(w), holes: holes.as_deref(), lines: &lines, ground: &|x, z| w.ground(x, z) };
        match v { Some(v) => s.draw_in(g, v, &shot, to, pane, fresh), None => s.draw(g, &shot, to, pane.size) }
    }))
}

/// Everybody who has numbers to be turned (`piedmont_tune`): a host hands this to `Menu::turn`, and the test of the rows goes through it.
pub fn owners(sun: &mut Sun, s: &mut Scene, w: &mut World, f: &mut dyn FnMut(&mut dyn piedmont_tune::Tuned)) { sun.tuned(&w.numbers(), f); s.tuned(f); w.tuned(f) }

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
