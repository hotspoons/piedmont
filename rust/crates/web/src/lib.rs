//! The game in a page: the engine and the renderer in one wasm. The page's script (`rust/web/main.ts`) is the host: it
//! has the canvas, the keys and `fetch`, and calls `frame` for every picture. Everything runs on that one thread.
//! On another platform this crate is empty.
#![cfg(target_arch = "wasm32")]
mod fetched;
use fetched::{Fetched, Post};
use js_sys::{Promise, Uint8Array};
use piedmont_engine::{site::Site, Game, Start};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_view::{Dress, News};
use std::{cell::RefCell, rc::Rc, sync::{Arc, Mutex}};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = performance, js_name = now)]
    fn page_now() -> f64;
}
fn now() -> f64 { page_now() / 1000.0 }

#[wasm_bindgen]
pub struct Page { game: Game, gpu: Gpu, surface: wgpu::Surface<'static>, config: wgpu::SurfaceConfiguration, view: wgpu::TextureFormat, scene: Scene, dress: Dress, post: Rc<RefCell<Post>>, news: News, on: bool, fault: Arc<Mutex<Option<String>>> }
#[wasm_bindgen]
impl Page {
    /// `manifest`: the map's, as text; `options`: {vehicle, handling, at: [east, north], traffic, seed}, each of them if wanted
    pub async fn open(canvas: web_sys::HtmlCanvasElement, manifest: String, options: String) -> Result<Page, String> {
        console_error_panic_hook::set_once();
        let o: serde_json::Value = serde_json::from_str(&options).map_err(|e| format!("the options: {e}"))?;
        let mut s = Start::default();
        let n = |v: &serde_json::Value| v.as_f64();
        if let Some(v) = o["vehicle"].as_str() { s.vehicle = v.into() }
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
        let post = Rc::new(RefCell::new(Post::default()));
        let site = Site::read(manifest, Box::new(Fetched::new(post.clone())))?;
        let mut game = Game::new(s, Some(site))?;
        game.registry.now = now;
        Ok(Page { scene: Scene::new(&gpu, view), dress: Dress::new(Box::new(Fetched::new(post.clone()))), game, gpu, surface, config, view, post, news: News::default(), on: false, fault })
    }
    /// the bytes wanted since this was last asked: a number and a file's name to a line, the most wanted first
    pub fn wanted(&mut self) -> String { self.post.borrow_mut().wanted() }
    /// the bytes that were wanted by that number; none, and why not
    pub fn arrived(&mut self, id: u32, bytes: Option<Vec<u8>>, why: String) { self.post.borrow_mut().arrived(id, bytes.ok_or(why)) }
    pub fn resize(&mut self, w: u32, h: u32) {
        (self.config.width, self.config.height) = (w.clamp(1, self.gpu.most()), h.clamp(1, self.gpu.most()));
        self.surface.configure(&self.gpu.device, &self.config);
    }
    /// One picture, `dt` seconds after the last. False: the ground under the player is not here yet, and nothing was drawn.
    pub fn frame(&mut self, dt: f64) -> Result<bool, String> {
        if let Some(e) = self.fault.lock().unwrap().clone() { return Err(e) }
        // One piece of ground or of scenery is made for a picture, because all of it is done here. Nobody is watching before the first.
        self.post.borrow_mut().left = if self.on { 1 } else { 4 };
        if !self.on { self.on = self.game.ready(false)?; if !self.on { return Ok(false) } }
        self.game.frame(dt);
        self.news.hear(&mut self.game.world);
        self.dress.sync(&self.gpu, &mut self.scene, self.game.world.site.as_ref(), false);
        use wgpu::CurrentSurfaceTexture as C;
        let t = match self.surface.get_current_texture() {
            C::Success(t) | C::Suboptimal(t) => t,
            C::Outdated | C::Lost => { self.surface.configure(&self.gpu.device, &self.config); return Ok(true) }
            C::Timeout | C::Occluded => return Ok(true),
            C::Validation => return Err("the browser refused a picture".into()),
        };
        let view = t.texture.create_view(&wgpu::TextureViewDescriptor { format: Some(self.view), ..Default::default() });
        piedmont_view::draw(&self.gpu, &mut self.scene, &self.game.world, &self.news.lines(), &view, [self.config.width, self.config.height]);
        self.gpu.queue.present(t);
        Ok(true)
    }
    /// what the card took for pictures since this was last asked, in milliseconds; none: this browser does not tell
    pub fn took(&mut self) -> Option<Vec<f64>> { self.scene.took() }
    /// a key or a mouse's button by the browser's name for it, or `Mouse0` to `Mouse2`
    pub fn key(&mut self, code: &str, down: bool) { let w = &mut self.game.world; if !down { w.input.release(code) } else { if code == "Escape" { w.paused = !w.paused } w.input.press(code) } }
    pub fn look(&mut self, x: f64, y: f64) { let d = &mut self.game.world.input.drag; d[0] += x; d[1] += y }
    pub fn let_go(&mut self) { self.game.world.input.let_go() }
    /// a pad in the browser's standard layout: seventeen buttons and four axes; none: there is none
    pub fn pad(&mut self, all: Option<Vec<f64>>) {
        let p = &mut self.game.world.input.pad;
        *p = Default::default();
        let Some(v) = all.filter(|v| v.len() == 21) else { return };
        p.connected = true;
        p.buttons.copy_from_slice(&v[..17]);
        p.axes.copy_from_slice(&v[17..]);
    }
    /// is the player on their own feet? Then the mouse is theirs to look about with
    pub fn afoot(&self) -> bool { let w = &self.game.world; !w.paused && w.rider.as_ref().is_some_and(|r| r.row.on_foot()) }
    /// how things stand, as JSON
    pub fn state(&self) -> String {
        let w = &self.game.world;
        let at = w.here();
        let table: serde_json::Map<_, _> = self.game.registry.table().into_iter().map(|r| (r.name, (r.seconds * 1000.0 / r.calls.max(1) as f64).into())).collect();
        serde_json::json!({
            "on": self.on, "time": w.time, "steps": w.steps, "at": [at[0], -at[2], at[1]], "speed": w.heading().1, "name": w.name(), "pieces": w.site.as_ref().map_or(0, |s| s.tiles.len()),
            "waiting": w.site.as_ref().map_or(0, Site::waiting) + self.dress.waiting(), "broken": w.site.as_ref().map_or(vec![], |s| s.broken.values().cloned().collect()),
            "triangles": self.scene.triangles, "draws": self.scene.draws, "size": [self.config.width, self.config.height], "card": self.gpu.say(), "ms": table,
        }).to_string()
    }
    /// The last picture again on a canvas nobody sees, and its dots: red, green and blue from the top left. For tests: a
    /// browser without a screen does not give a WebGPU canvas back.
    pub fn picture(&mut self, w: u32, h: u32) -> Promise {
        let t = self.gpu.canvas([w, h]);
        // (the scene's pipelines are for the screen's format)
        let mut s = self.scene.like(&self.gpu, COLOR);
        piedmont_view::draw(&self.gpu, &mut s, &self.game.world, &self.news.lines(), &t.create_view(&Default::default()), [w, h]);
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
