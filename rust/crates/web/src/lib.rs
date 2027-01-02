//! The game in a page: the engine and the renderer in one wasm. The page's script (`rust/web/main.ts`) is the host: it
//! has the canvas, the keys and `fetch`, and calls `frame` for every picture. Everything runs on that one thread.
//! On another platform this crate is empty.
#![cfg(target_arch = "wasm32")]
mod played;
use piedmont_engine::hand::{Fetched, Post};
use js_sys::{Float64Array, Function, Promise, Uint8Array};
use piedmont_engine::{feel::{Feel, Shake}, input::Pad, held::{held, most, Counted}, site::{Beside, Budget, Site, MB}, weather::Choice, Game, Start};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_script::{hang, Program};
use piedmont_sound::{bank::Bank, sfx::Volumes, Ears, Sky, Source};
use piedmont_view::{light::{Season, Sun, SEASONS}, map::{aside, Mouse}, Ask, Atlas, Dress, Job, Menu, News, Settings, Words};
use std::{cell::RefCell, rc::Rc, sync::{Arc, Mutex}};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = performance, js_name = now)]
    fn page_now() -> f64;
}
fn now() -> f64 { page_now() / 1000.0 }

#[global_allocator]
static ALL: Counted = Counted;

/// m: what is nearer and ahead has to be there before a game begins
const AROUND: f64 = 300.0;
/// s that every picture has for making scenery
const LEAST: f64 = 0.002;
/// How much of a picture's time for making things is the map's while some of it is missing. Ground and scenery would take
/// all of it for minutes, and there would be no small map, no way to anywhere and no races until then.
/// Until any of it can be drawn it has the larger part, for about a second. (Before the first picture it would keep
/// everybody waiting: the page opened 0.4 s later.)
const MAP: [f64; 2] = [0.8, 0.3];
thread_local! { static STUFF: RefCell<Option<piedmont_render::Stuff>> = const { RefCell::new(None) }; }
/// What needs no map can be made while the map's first files are on their way.
#[wasm_bindgen]
pub fn prepare() { STUFF.set(Some(piedmont_view::stuff())) }
fn volumes(s: &Settings) -> Volumes { Volumes { range: s.range + 1, all: s.volume, engine: s.engine, effects: s.effects, families: s.families, menus: s.menus, mute: s.mute } }
#[wasm_bindgen]
pub struct Page { /** the vehicle that is made ready for the menu to show, a little in every picture */ stand: Option<Job>, ears: Ears, menu: Menu, atlas: Atlas, raw: Pad, feel: Feel, /** what a pad is to be told */ shakes: Option<Shake>, /** the map that was chosen */ goes: Option<String>, /** and the game; empty: none */ plays: Option<String>, game: Game, gpu: Gpu, surface: wgpu::Surface<'static>, config: wgpu::SurfaceConfiguration, view: wgpu::TextureFormat, scene: Scene, dress: Dress, post: Rc<RefCell<Post>>, news: News, on: bool, auto: Option<f64>, driven: f64, /** ms each part of a picture has taken at most */ worst: std::collections::BTreeMap<&'static str, f64>, /** ms: what making all this ready took, and when the ground was ready to be begun with and when there was enough */ opened: Vec<(&'static str, f64)>, /** pictures drawn before anybody sees one */ warm: u32, sun: Sun, most: Budget, /** ms of a picture that go to making things, when it is not the usual */ slice: Option<f64>, rest: u64, program: Option<Rc<RefCell<Program>>>, fault: Arc<Mutex<Option<String>>>, /** bytes: the most that were ever in use at once, and what was being made then */ peak: (u64, &'static str), /** the editor: the world stands still, and nothing of the game is written on the picture */ editor: bool }
#[wasm_bindgen]
impl Page {
    /// `manifest`: the map's, as text, and its bridges.json and outer/index.json if it has them; `options`: {vehicle, handling, at: [east, north], traffic, seed, day and hour (by the sun) or date (ms, UTC), season, memory and card (MB, both of everything)}, each of them if wanted
    pub async fn open(canvas: web_sys::HtmlCanvasElement, manifest: String, bridges: Option<String>, outer: Option<String>, options: String) -> Result<Page, String> {
        console_error_panic_hook::set_once();
        let (mut opened, mut from) = (vec![], now());
        let mut peak = (0, "");
        let mut lap = |what: &'static str| { opened.push((what, ((now() - from) * 1000.0).round())); from = now(); peak = peak.max((most(), what)) };
        let o: serde_json::Value = serde_json::from_str(&options).map_err(|e| format!("the options: {e}"))?;
        let mut s = Start::default();
        let n = |v: &serde_json::Value| v.as_f64();
        // what was chosen in the menu, and with what the page's address says instead
        let mut kept = Settings::read(&o["kept"]);
        kept.map = o["map"].as_str().map(String::from);
        if let Some(v) = o["vehicle"].as_str() { kept.vehicle = v.into() }
        if let Some(c) = o["weather"].as_str().and_then(Choice::named) { kept.weather = c }
        if let Some(i) = SEASONS.iter().position(|x| Some(x.0) == o["season"].as_str()) { kept.season = i }
        if let Some(h) = n(&o["hour"]) { kept.hour = Some(h) }
        if ["hour", "day", "date"].iter().any(|k| !o[*k].is_null()) { (kept.clock, kept.day) = (false, None) }
        (s.vehicle, s.weather) = (kept.vehicle.clone(), kept.weather);
        s.handling = o["handling"].as_str().map(String::from);
        if let (Some(x), Some(y)) = (n(&o["at"][0]), n(&o["at"][1])) { s.at = Some([x, -y]) }
        if let Some(v) = n(&o["traffic"]) { s.traffic = v as usize }
        if let Some(v) = n(&o["seed"]) { s.seed = v as u32 }
        let size = [canvas.width(), canvas.height()];
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor { backends: wgpu::Backends::BROWSER_WEBGPU, ..wgpu::InstanceDescriptor::new_without_display_handle() });
        let surface = instance.create_surface(wgpu::SurfaceTarget::Canvas(canvas)).map_err(|e| e.to_string())?;
        let gpu = Gpu::open(instance, Some(&surface)).await?;
        // The first thing that goes wrong on the card is told by the next `frame`: what follows it follows from it.
        let fault = Arc::new(Mutex::new(None));
        let (f, l) = (fault.clone(), fault.clone());
        gpu.device.on_uncaptured_error(Arc::new(move |e: wgpu::Error| { f.lock().unwrap().get_or_insert(format!("the card refused something: {e}")); }));
        gpu.device.set_device_lost_callback(move |why, s| { l.lock().unwrap().get_or_insert(format!("the graphics card is gone ({why:?}): {s}")); });
        let mut config = surface.get_default_config(&gpu.adapter, size[0].clamp(1, gpu.most()), size[1].clamp(1, gpu.most())).ok_or("this browser cannot draw on a canvas with WebGPU")?;
        // the shaders give light, and the screen takes it as sRGB
        let view = config.format.add_srgb_suffix();
        if view != config.format { config.view_formats.push(view) }
        surface.configure(&gpu.device, &config);
        lap("card");
        let post = Rc::new(RefCell::new(Post::default()));
        let mut site = Site::read(manifest, Beside { bridges: bridges.as_deref(), outer: outer.as_deref() }, Box::new(Fetched::new(post.clone(), now, true)))?;
        site.papers = o["papers"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect();
        s.date = n(&o["date"]).or(Some(piedmont_engine::by_the_sun(n(&o["day"]).unwrap_or(20_741.0) as i64, kept.hour.unwrap_or(14.0), site.place[0])));
        let sun = Sun::of(Season::on(kept.season, s.date.unwrap_or_default(), site.place));
        let mb = |k: &str, or: u64| n(&o[k]).map_or(or, |v| v.max(0.0) as u64) * MB;
        let most = Budget { here: mb("memory", 384), card: mb("card", 768) };
        let mut game = Game::new(s, Some(site))?;
        game.registry.now = now;
        lap("map");
        let stuff = STUFF.take().unwrap_or_else(piedmont_view::stuff);
        lap("stuff");
        let scene = Scene::new(&gpu, view, &stuff);
        lap("scene");
        let mut ears = Ears::default();
        ears.sfx.volumes(volumes(&kept));
        let mut menu = Menu::new(kept, false);
        menu.calm = o["calm"] == true;
        menu.clock = Some(js_sys::Date::now);
        Ok(Page { stand: None, ears, menu, atlas: Atlas::new(Box::new(Fetched::new(post.clone(), now, false).within(250.0))), raw: Pad::default(), feel: Feel::default(), shakes: None, goes: None, plays: None, scene, opened, dress: Dress::new(Box::new(Fetched::new(post.clone(), now, false)), sun.season.day, if n(&o["making"]).is_some() { 12 } else { 1 }).with(&game.world.makers), game, gpu, surface, config, view, post, news: News::default(), on: false, auto: None, driven: 0.0, worst: Default::default(), warm: 0, sun, most, slice: n(&o["making"]), rest: 0, program: None, fault, peak, editor: false })
    }
    /// the bytes wanted since this was last asked: a number and a file's name to a line, the most wanted first
    pub fn wanted(&mut self) -> String { self.post.borrow_mut().wanted() }
    /// the numbers of those that need not come any more
    pub fn unwanted(&mut self) -> Vec<u32> { self.post.borrow_mut().cut() }
    /// the bytes that were wanted by that number; none, and why not
    pub fn arrived(&mut self, id: u32, bytes: Option<Vec<u8>>, why: String) { self.post.borrow_mut().arrived(id, bytes.ok_or(why)) }
    /// `dense`: how many of these dots a point of the page has
    pub fn resize(&mut self, w: u32, h: u32, dense: f32) {
        self.menu.dense = dense;
        (self.config.width, self.config.height) = (w.clamp(1, self.gpu.most()), h.clamp(1, self.gpu.most()));
        self.surface.configure(&self.gpu.device, &self.config);
    }
    /// One picture, `dt` seconds after the last. False: the ground under the player is not here yet, and nothing was drawn.
    pub fn frame(&mut self, dt: f64) -> Result<bool, String> {
        if let Some(e) = self.fault.lock().unwrap().clone() { return Err(e) }
        self.peak = self.peak.max((most(), piedmont_engine::files::did()));
        // Ground and scenery are made a little in every picture, because all of it is done here. Nobody is watching before the first.
        // (and a little more while much is missing)
        self.post.borrow_mut().until = now() + if !self.on { 0.09 } else if self.atlas.traveling() { 0.01 } else if self.dress.waiting() >= 12 { 0.005 } else { 0.003 };
        if let Some(ms) = self.slice { self.post.borrow_mut().until = now() + ms / 1000.0 }
        // (nobody plays while they are on their way to a far place: there is more time for making it, and its ground comes before everything)
        self.post.borrow_mut().ground = self.atlas.wants_ground();
        let making = self.post.borrow().until - now();
        let part = if self.on && self.atlas.busy() && !self.atlas.flying() { MAP[usize::from(self.atlas.begun())] * making } else { 0.0 };
        self.post.borrow_mut().until -= part;
        self.share();
        if !self.on {
            if !self.load()? { return Ok(false) }
        }
        if let Some(v) = self.auto { self.game.world.cruise(v, dt) }
        let raw = if self.menu.turns() { self.raw } else { self.atlas.pad(&mut self.game.world, self.raw) };
        self.game.world.input.pad = self.menu.pad(&mut self.game.world, raw, dt);
        if self.menu.open || self.atlas.open { self.game.world.input.drag = [0.0; 2] }
        self.asked();
        let was = self.game.world.here();
        let (mut from, was_at) = (now(), self.game.world.time);
        self.menu.feels(&mut self.game.world);
        self.game.frame(dt);
        // (the first seconds have what every start has, and are not counted among the longest)
        if was_at < 5.0 && self.game.world.time >= 5.0 { self.worst.clear(); self.game.registry.forget(); }
        self.lap("game", &mut from);
        let at = self.game.world.here();
        self.driven += (at[0] - was[0]).hypot(at[2] - was[2]);
        if let Some(s) = self.feel.tick(&self.game.world, dt, self.menu.now.rumble) { self.shakes = Some(s) }
        if let Some(b) = self.menu.blip.take() { self.ears.sfx.blip(b, 0.0) }
        if self.ears.sfx.bank.is_some() {
            let w = &mut self.game.world;
            let place = w.site.as_ref().map_or([-76.7, 39.0], |s| s.place);
            self.ears.tick(w, dt, &Sky::at(w.date, place, piedmont_view::light::sun::sun(w.date, place[1], place[0]).0, self.sun.season.day), false);
        } else { self.game.world.physics.unheard.clear() }
        self.lap("ears", &mut from);
        self.news.hear(&mut self.game.world);
        // (however long the game took: with nothing left for it the scenery would never be done, and coarse ground would lie over the roads)
        if self.on && self.slice.is_none() { let mut p = self.post.borrow_mut(); p.until = p.until.max(now() + LEAST) }
        self.dress.up = self.game.world.height();
        self.dress.sync(&self.gpu, &mut self.scene, self.game.world.site.as_mut(), false);
        self.lap("dress", &mut from);
        let size = [self.config.width, self.config.height];
        if part > 0.0 { let mut p = self.post.borrow_mut(); p.until = p.until.max(now() + part) }
        if self.on && !self.editor { self.menu.under(&mut self.atlas, size); self.atlas.draw(&self.gpu, &mut self.scene, &mut self.game.world, size, dt, self.menu.open) }
        self.lap("map", &mut from);
        self.turn(Some(dt));
        let words = Words { news: &self.news.lines(), panel: &[], menu: Some(&self.menu), aside: if self.menu.open || !self.atlas.shown { 0.0 } else { aside(size) }, gear: self.ears.gear() };
        let words = (!self.editor).then_some(&words);
        use wgpu::CurrentSurfaceTexture as C;
        let t = match self.surface.get_current_texture() {
            C::Success(t) | C::Suboptimal(t) => t,
            C::Outdated | C::Lost => { self.surface.configure(&self.gpu.device, &self.config); return Ok(true) }
            C::Timeout | C::Occluded => return Ok(true),
            C::Validation => return Err("the browser refused a picture".into()),
        };
        let view = t.texture.create_view(&wgpu::TextureViewDescriptor { format: Some(self.view), ..Default::default() });
        piedmont_view::draw(&self.gpu, &mut self.scene, &mut self.sun, &self.game.world, words.filter(|_| !self.atlas.open), Some(dt), &view, size);
        self.lap("draw", &mut from);
        self.gpu.queue.present(t);
        self.lap("present", &mut from);
        if self.on { self.stand = self.stand.take().or_else(|| self.menu.wants()) }
        if let Some(p) = self.stand.as_mut().and_then(Job::step) { self.stand = None; self.menu.posed(p) }
        self.lap("stand", &mut from);
        Ok(self.on)
    }
    /// what was moved in the tuning panel is so, for the next picture
    fn turn(&mut self, dt: Option<f64>) {
        let (sun, scene, w, ears) = (&mut self.sun, &mut self.scene, &mut self.game.world, &mut self.ears);
        if let Some(dt) = dt { self.menu.took(piedmont_view::Took { every: dt * 1000.0, card: scene.last(), night: w.night() > 0.1, traced: false }) }
        if self.menu.turned != *w.turned() { self.menu.turned = w.turned().clone() }
        self.menu.turn(&mut |f| { piedmont_view::owners(sun, scene, w, f); ears.tuned(f) })
    }
    /// what the menu asks for
    fn asked(&mut self) {
        for a in std::mem::take(&mut self.menu.asks) { match a {
            Ask::Map(m) => self.goes = Some(m),
            Ask::Game(id) => { self.leave(); self.plays = Some(id) }
            Ask::Volumes => self.ears.sfx.volumes(volumes(&self.menu.now)),
            Ask::Season => {
                self.sun = Sun::of(Season::on(self.menu.now.season, self.game.world.date, self.game.world.whereabouts()));
                self.scene.keep(|_| false); self.scene.keep_far(|_| false);
                self.dress = Dress::new(Box::new(Fetched::new(self.post.clone(), now, false)), self.sun.season.day, 1).with(&self.game.world.makers);
            }
            // (a page has no rows of its own in the menu: rays want a native card)
            Ask::Pick(_) | Ask::Full(_) | Ask::Quit => {}
        } }
    }
    /// Before the first picture that anybody sees: the ground round the player, what grows, and a few pictures behind the
    /// curtain, so that the card has made ready whatever it draws with. True: all of it is there.
    fn load(&mut self) -> Result<bool, String> {
        let up = self.game.ready(false)?;
        // (while the first ground is on its way, what grows on it can be made)
        if !up { self.dress.sync(&self.gpu, &mut self.scene, self.game.world.site.as_mut(), false); return Ok(false) }
        let (at, way) = (self.game.world.here(), self.game.world.heading().0);
        let Some(site) = self.game.world.site.as_mut() else { self.on = true; return Ok(true) };
        // Once the ground is here that will be seen first, no more of it is made until it is dressed: one thread does it all.
        let need: Vec<_> = site.ahead(at[0], at[2], way, AROUND).collect();
        let until = self.post.borrow().until;
        if need.iter().all(|k| site.tiles.contains_key(k) && (!site.pieces() || site.laid(*k).is_some())) { self.post.borrow_mut().until = 0.0 }
        site.stream(at[0], at[2]);
        self.post.borrow_mut().until = until;
        self.dress.need = need;
        let at_ = |v: &mut Vec<(&'static str, f64)>, what| if v.iter().all(|o| o.0 != what) { v.push((what, (now() * 1000.0).round())) };
        at_(&mut self.opened, "at: ground");
        let usual = std::mem::replace(&mut self.dress.at_once, 4);
        self.dress.sync(&self.gpu, &mut self.scene, Some(site), false);
        self.dress.at_once = usual;
        if !self.dress.ready(site, at[0], at[2], way, AROUND) { return Ok(false) }
        at_(&mut self.opened, "at: dressed");
        self.warm += 1;
        self.on = self.warm > 3;
        if self.on { self.dress.need.clear() }
        Ok(true)
    }
    /// how long a part of a picture took, if it never took longer
    fn lap(&mut self, what: &'static str, from: &mut f64) {
        let (at, w) = (now(), self.worst.entry(what).or_default());
        *w = w.max((at - *from) * 1000.0);
        *from = at;
    }
    /// The ground has what everything else leaves of the budget. (What is only held for a moment counts for a while, so
    /// that the ground's part does not jump about.)
    fn share(&mut self) {
        let Some(s) = self.game.world.site.as_mut() else { return };
        let rest = held().saturating_sub(s.held());
        self.rest = rest.max(self.rest - self.rest / 256);
        s.allow(Budget { here: self.most.here.saturating_sub(self.rest), card: self.most.card.saturating_sub(self.scene.weights()[1]) });
    }
    /// what the card took for pictures since this was last asked, in milliseconds; none: this browser does not tell
    pub fn took(&mut self) -> Option<Vec<f64>> { self.scene.took() }
    /// ms for each piece of ground or scenery that was made since this was last asked
    pub fn made(&mut self) -> Vec<f64> { std::mem::take(&mut self.post.borrow_mut().made) }
    /// a key or a mouse's button by the browser's name for it, or `Mouse0` to `Mouse2`
    /// `again`: it goes down only because it is held
    pub fn key(&mut self, code: &str, down: bool, again: bool) { let w = &mut self.game.world; if !down { if code == "Mouse0" { self.menu.let_go() } w.input.release(code); self.atlas.key_up(code) } else if !self.atlas.key(w, code, again) && !self.menu.key(w, code, again) { w.input.press(code) } }
    /// Where the mouse is in the picture, 0 to 1 across and down, and whether it was pressed just now. True: the menu or the tuning panel has it.
    pub fn point(&mut self, x: f64, y: f64, pressed: bool) -> bool { self.menu.point(&mut self.game.world, [x, y], [self.config.width, self.config.height], pressed) }
    /// The mouse on the map: where it is, 0 to 1; `what`: 0 it moved, 1 a button went down, 2 it came up, 3 its wheel turned by `n`; `n`: which button, as a browser counts them. True: the map has it.
    pub fn map_mouse(&mut self, x: f64, y: f64, what: u8, n: f64, shift: bool) -> bool {
        if self.menu.open && what == 3 { self.menu.wheel(n); return true }
        if self.menu.open || !self.on { return false }
        if what == 2 { self.menu.let_go() }
        if self.menu.turns() && what == 3 { self.menu.wheel(n); return true }
        self.atlas.pointer(&mut self.game.world, [x, y], [self.config.width, self.config.height], match what { 0 => Mouse::Move, 1 => Mouse::Down(n as u8, shift), 2 => Mouse::Up(n as u8), _ => Mouse::Wheel(n) })
    }
    /// opens the whole map, or shuts it; and a mark on it, metres east and north
    pub fn map_show(&mut self, on: bool) { self.atlas.show(&mut self.game.world, on) }
    pub fn map_goal(&mut self, at: Option<Vec<f64>>) { self.atlas.goal = at.and_then(|v| v.try_into().ok()) }
    /// takes the player there, as a long press on the map does: metres east and north
    pub fn map_go(&mut self, x: f64, y: f64) { self.atlas.go(&mut self.game.world, [x, y]) }
    /// the maps there are, as sites/index.json lists them
    pub fn maps(&mut self, list: &str) {
        let v: serde_json::Value = serde_json::from_str(list).unwrap_or_default();
        let one = |s: &serde_json::Value| s["layers"].as_array().is_none_or(|l| l.iter().any(|l| l == "pyramid")).then(|| Some((s["slug"].as_str()?.to_string(), s["name"].as_str().map(String::from)))).flatten();
        let mut all: Vec<_> = v["sites"].as_array().into_iter().flatten().filter_map(one).collect();
        all.sort();
        // (the map is headed by the name its list has)
        if let Some(s) = &mut self.game.world.site { if let Some(n) = all.iter().find(|a| a.0 == s.name).and_then(|a| a.1.clone()) { s.name = n } }
        self.menu.know(all);
    }
    /// what was chosen in the menu since this was last asked, for the page to keep: JSON
    pub fn chosen(&mut self) -> Option<String> { std::mem::take(&mut self.menu.changed).then(|| { let mut v = serde_json::Value::Null; self.menu.now.write(&mut v); v.to_string() }) }
    /// the fonts a menu asks for that are not in the page, by their names: each once
    pub fn fonts(&mut self) -> Option<String> { let v = self.menu.fonts(); (!v.is_empty()).then(|| v.join(" ")) }
    pub fn font(&mut self, name: &str, bytes: Vec<u8>) -> bool { piedmont_view::bring(name, bytes) }
    /// the map somebody wants to go to
    pub fn goes(&mut self) -> Option<String> { self.goes.take() }
    /// the game the menu has chosen since this was last asked, by the name of its file; empty: none, and the one there was has been left
    pub fn plays(&mut self) -> Option<String> { self.plays.take() }
    /// a line of news
    pub fn tell(&mut self, s: String) { self.game.world.said.push(s) }
    /// which game is played, for the menu to say
    pub fn playing(&mut self, id: String) { self.menu.playing = id }
    /// whether that is a level of the engine, and no game that is to be fetched
    pub fn has_level(&self, id: &str) -> bool { piedmont_engine::level::OURS.iter().any(|o| o.0 == id) }
    /// Plays a level of the engine, or says why it cannot be; false: there is none of that name, so it is a game's.
    pub fn level(&mut self, id: String) -> bool { use piedmont_engine::level::Begun; let is = self.game.world.play_level(&id); if matches!(is, Begun::Yes | Begun::Soon) { self.menu.playing = id } is != Begun::Unknown }
    pub fn look(&mut self, x: f64, y: f64) { let d = &mut self.game.world.input.drag; d[0] += x; d[1] += y }
    /// Somebody else places the camera: metres east, up and south, and the lens in degrees. The game leaves it there.
    pub fn pose(&mut self, eye: Vec<f64>, at: Vec<f64>, fov: f64) { if let (Ok(e), Ok(a)) = (eye.try_into(), at.try_into()) { self.game.world.pose(e, a, fov) } }
    /// the camera follows whoever is in the world again
    pub fn free(&mut self) { self.game.world.free() }
    /// the world stands still, or goes on
    pub fn pause(&mut self, on: bool) { self.game.world.paused = on }
    /// the editor: the world stands still, and nothing of the game is written on the picture
    pub fn edit(&mut self) { self.editor = true; self.game.world.paused = true; self.menu.open = false; self.atlas.shown = false }
    /// what is under a place in the picture, 0 to 1 across and down: JSON with `at`, `n`, `far` and `kind`; `null` if nothing
    pub fn pick(&self, x: f64, y: f64) -> String {
        match self.game.world.under(x, y, [self.config.width, self.config.height], 20_000.0) {
            Some(h) => serde_json::json!({ "at": h.at, "n": h.n, "far": h.far, "kind": h.kind }).to_string(),
            None => "null".into(),
        }
    }
    /// lines over the picture: JSON of `{a, b, tint}` each, metres east, up and south
    pub fn lines(&mut self, json: &str) {
        let Ok(v) = serde_json::from_str::<Vec<serde_json::Value>>(json) else { self.game.world.lines.clear(); return };
        self.game.world.lines = v.into_iter().filter_map(|l| {
            let n = |k: &str, i: usize| l[k][i].as_f64();
            let t = |i: usize| l["tint"][i].as_f64().unwrap_or(1.0) as f32;
            Some(piedmont_engine::Line { a: [n("a", 0)?, n("a", 1)?, n("a", 2)?], b: [n("b", 0)?, n("b", 1)?, n("b", 2)?], tint: [t(0), t(1), t(2), t(3)] })
        }).collect();
    }
    /// m up: the ground at a place, east and south; none: nobody knows
    pub fn height(&self, x: f64, z: f64) -> f64 { self.game.world.ground(x, z).unwrap_or(f64::NAN) }
    pub fn let_go(&mut self) { self.menu.let_go(); self.game.world.input.let_go() }
    /// Begins a TypeScript game, once there is a world to play in (`frame` said true). `call` and `now`: `Played::open`.
    pub fn play(&mut self, call: Function, now: Float64Array) -> Result<(), String> { self.program = Some(hang(&mut self.game, |l, door| played::Played::open(call, now, l, door).map(|p| Box::new(p) as _))?); Ok(()) }
    /// `__ask` and `__num` for a game that goes on after it has waited: no call of ours is being made then, so these are the page's own
    pub fn late_ask(&mut self, what: &str, json: &str) -> String { self.program.as_ref().and_then(|p| p.borrow().late(&mut self.game.world, |l| l.ask(what, json))).unwrap_or_else(|| "null".into()) }
    #[allow(clippy::too_many_arguments)]
    pub fn late_num(&mut self, now: &Float64Array, q: f64, a: f64, b: f64, c: f64, d: f64, e: f64) -> f64 { self.program.as_ref().and_then(|p| p.borrow().late(&mut self.game.world, |l| played::through(l, now, &[q, a, b, c, d, e]))).unwrap_or(f64::NAN) }
    /// ends it, and gives back what it changed
    pub fn leave(&mut self) { self.menu.playing.clear(); self.game.world.close_level(); if self.program.take().is_some() { piedmont_script::leave(&mut self.game.world) } }
    /// how that game stands, as JSON
    pub fn program(&mut self) -> String { self.program.as_ref().map_or_else(|| "null".into(), |p| p.borrow_mut().state(&mut self.game.world).to_string()) }
    /// nobody at the keys: the car keeps to its lane, that many metres a second; none: the player has it again
    pub fn drive(&mut self, fast: Option<f64>) { self.auto = fast; self.game.world.hands = None }
    /// a pad in the browser's standard layout: seventeen buttons and four axes; none: there is none
    pub fn pad(&mut self, all: Option<Vec<f64>>) {
        let p = &mut self.raw;
        *p = Default::default();
        let Some(v) = all.filter(|v| v.len() == 21) else { return };
        p.connected = true;
        p.buttons.copy_from_slice(&v[..17]);
        p.axes.copy_from_slice(&v[17..]);
    }
    /// how a pad is to be shaken from now on, if it is another way than before: the heavy motor and the light one, 0 to 1, and ms
    pub fn shake(&mut self) -> Option<Vec<f64>> { self.shakes.take().map(|s| vec![s.strong, s.weak, (s.s * 1000.0).round()]) }
    /// is the player on their own feet? Then the mouse is theirs to look about with
    pub fn afoot(&self) -> bool { let w = &self.game.world; !w.paused && w.rider.as_ref().is_some_and(|r| r.row.on_foot()) }
    /// The sound bank (sounds/bank.json): somebody listens from now on.
    pub fn bank(&mut self, text: &str) -> Result<(), String> { self.ears.sfx.bank = Some(Bank::read(text)?); Ok(()) }
    /// orders for the mixer (crates/mixer) since this was last asked
    pub fn sounds(&mut self) -> Vec<f32> { if self.ears.sfx.bank.is_none() { return vec![] } std::mem::take(&mut self.ears.sfx.out) }
    /// the clips that are wanted: a number, whether it is to be louder, and its file under sounds/, to a line
    pub fn clips(&mut self) -> String { self.ears.sfx.asks.drain(..).map(|(id, c)| format!("{id} {} {}\n", u8::from(c.measured), c.file)).collect() }
    /// the clip of that number is with the mixer: its bytes and seconds; none: it cannot be had
    pub fn clip_came(&mut self, id: u32, bytes: Option<u32>, seconds: Option<f64>) { self.ears.sfx.came(id, bytes.zip(seconds).map(|(b, s)| (b as usize, s))) }
    /// the engine the player is in, for the simulator, as JSON: {named} or {script}, or null
    pub fn motor(&self) -> String { match &self.ears.motor.source { Some(Source::Named(n)) => serde_json::json!({ "named": n }), Some(Source::Script(s)) => serde_json::json!({ "script": s }), None => serde_json::Value::Null }.to_string() }
    pub fn rpm(&self) -> f64 { self.ears.motor.rpm }
    pub fn pedal(&self) -> f64 { self.ears.motor.pedal }
    /// what is heard, as JSON
    pub fn heard(&self) -> String { self.ears.state().to_string() }
    /// how things stand, as JSON
    pub fn state(&self) -> String {
        let ([map, rest], mb) = (self.scene.weights(), |b: u64| (b as f64 / MB as f64 * 10.0).round() / 10.0);
        let w = &self.game.world;
        let at = w.here();
        let rows = self.game.registry.table();
        let table = |of: &dyn Fn(&piedmont_engine::registry::Row) -> f64| rows.iter().map(|r| (r.name.clone(), of(r).into())).collect::<serde_json::Map<_, _>>();
        let mut worst = table(&|r| r.longest * 1000.0);
        worst.extend(self.worst.iter().map(|(k, v)| (k.to_string(), (*v).into())));
        serde_json::json!({
            "on": self.on, "time": w.time, "steps": w.steps, "at": [at[0], -at[2], at[1]], "speed": w.heading().1, "name": w.name(), "driven": self.driven, "came": w.site.as_ref().map_or(0, |s| s.changes), "pieces": w.site.as_ref().map_or(0, |s| s.tiles.len()),
            "dressed": self.dress.done(), "far": self.dress.horizon(), "making": self.post.borrow().all, "opened": self.opened.iter().map(|(k, v)| (k.to_string(), (*v).into())).collect::<serde_json::Map<_, _>>(), "breaths": piedmont_engine::files::breaths(), "long": piedmont_engine::files::long(), "wasm": mb(core::arch::wasm32::memory_size(0) as u64 * 65_536), "waiting": w.site.as_ref().map_or(0, Site::waiting) + self.dress.waiting(), "broken": w.site.as_ref().map_or(vec![], |s| s.lacks().cloned().collect()),
            "triangles": self.scene.triangles, "draws": self.scene.draws, "size": [self.config.width, self.config.height], "card": self.gpu.say(), "cards": self.scene.parts().iter().map(|(k, v)| (k.to_string(), v.map(|v| (v * 100.0).round() / 100.0).to_vec().into())).collect::<serde_json::Map<_, _>>(),
            /* what was broken off, and parked cars that were struck */ "down": w.solid.gone.len(), "struck": w.standing.loose.len(), "races": self.atlas.races(w), "stunts": self.atlas.stunts(w), "going": self.atlas.traveling(),
            "reach": w.site.as_ref().map(|s| s.reach),
            "mb": {"held": mb(held()), "peak": [mb(self.peak.0), self.peak.1], "ground": mb(w.site.as_ref().map_or(0, Site::held)), "card": mb(map + rest), "map": mb(map), "for": self.scene.holds().iter().map(|(k, b)| (k.to_string(), mb(*b).into())).collect::<serde_json::Map<_, _>>(), "most": [mb(self.most.here), mb(self.most.card)]}, "ms": table(&|r| r.seconds * 1000.0 / r.calls.max(1) as f64), "worst": worst,
        }).to_string()
    }
    /// The last picture again on a canvas nobody sees, and its dots: red, green and blue from the top left. For tests: a
    /// browser without a screen does not give a WebGPU canvas back.
    pub fn picture(&mut self, w: u32, h: u32) -> Promise {
        self.turn(None);
        let t = self.gpu.canvas([w, h]);
        // (the scene's pipelines are for the screen's format)
        let mut s = self.scene.like(&self.gpu, COLOR, &piedmont_view::stuff());
        piedmont_view::draw(&self.gpu, &mut s, &mut self.sun, &self.game.world, (!self.editor && !self.atlas.open).then_some(&Words { news: &self.news.lines(), panel: &[], menu: Some(&self.menu), aside: aside([self.config.width, self.config.height]), gear: self.ears.gear() }), None, &t.create_view(&Default::default()), [w, h]);
        let mut go = None;
        let done = Promise::new(&mut |yes, _| go = Some(yes));
        let go = go.unwrap();
        let copy = self.gpu.copy(&t, move |_| { let _ = go.call0(&JsValue::NULL); });
        wasm_bindgen_futures::future_to_promise(async move {
            wasm_bindgen_futures::JsFuture::from(done).await?;
            Ok(Uint8Array::from(&copy.rgb().map_err(|e| JsValue::from_str(&e))?[..]).into())
        })
    }
}
