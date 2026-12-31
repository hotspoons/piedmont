//! The game in a window: a picture for each the screen takes.
use crate::{atlas, dress, gpu::{list, name, open, plain, traced, ways, Can}, hear, options::{keep, keep_rays, packed, press, rays_off, sounds, volumes, Options}, pad::Pads, table};
use piedmont_engine::{clock::Times, feel::Feel, held::held, input::Pad, settings::Setting, site::{Site, MB}, Game};
use piedmont_os::place;
use piedmont_rays::{prepare, work, Knobs, Mark, Preparing, Programs, Safe, Verdict, PRESETS};
use piedmont_render::{Gpu, Scene};
use piedmont_speaker::Speaker;
use piedmont_view::{Job, Posed, light::Sun, map::{aside, Mouse}, Ask, Atlas, Dress, Menu, News, Pick, Words};
use std::{collections::VecDeque, sync::{atomic::{AtomicBool, Ordering::SeqCst}, mpsc, Arc}, time::{Duration, Instant}};
use winit::{application::ApplicationHandler, dpi::LogicalSize, event::{DeviceEvent, DeviceId, ElementState, MouseButton, MouseScrollDelta, WindowEvent}, event_loop::{ActiveEventLoop, ControlFlow, EventLoop, OwnedDisplayHandle}, keyboard::PhysicalKey, window::{CursorGrabMode, Fullscreen, Window, WindowId}};

#[path = "check.rs"]
mod check;

struct Screen { instance: wgpu::Instance, /** has the card what rays need? */ can: Can, window: Arc<Window>, surface: wgpu::Surface<'static>, config: wgpu::SurfaceConfiguration, view: wgpu::TextureFormat, gpu: Gpu, /** the card stopped, or its driver did */ lost: Arc<AtomicBool>, scene: Scene, dress: Dress, atlas: Atlas, card: Times, sun: Sun }
/// Rays on their way: asked for, said so in a picture, and their programs being made while the usual renderer draws.
enum Turn { Asked, Said, Preparing(Preparing), /** they are there, and a picture says that it takes a moment now */ Ready(Programs, f64) }
/// Can a player turn rays on? `false` for a build that goes out without them: the row in the menu says so, and what was chosen before stays in the settings
const OFFERED: bool = true;
/// ms a picture may take on the card, and s that it may take longer, before rays are turned down
const SLOW: f64 = 100.0;
const BEARS: f64 = 4.0;
/// a file that is there while rays are tried: if the game ends with it, they are off the next time
fn mark() -> Mark { Mark(place::cache().join("rays-on-trial")) }
/// tells when the card is gone
fn watch(g: &Gpu) -> Arc<AtomicBool> {
    let lost = Arc::new(AtomicBool::new(false));
    let tell = lost.clone();
    g.device.set_device_lost_callback(move |why, says| if why != wgpu::DeviceLostReason::Destroyed { println!("the card was lost: {says}"); tell.store(true, SeqCst) });
    lost
}
/// makes a game on the map the options name
type Again<'a> = &'a dyn Fn(&mut Options) -> Result<Game, String>;
/// a map one can open: its name, and the folder or address that has it
type Map = (String, Option<String>);
/// the last two seconds, and what is known of the rest, for the box on the right
#[derive(Default)]
struct Meter { on: bool, every: VecDeque<[f64; 2]>, card: VecDeque<f64> }
impl Meter {
    /// seconds from one picture to the next, and what this program did of them
    fn add(&mut self, dt: f64, work: f64) { self.every.push_back([dt * 1000.0, work * 1000.0]); if self.every.len() > 120 { self.every.pop_front(); } }
    fn lines(&self, w: &Site, s: &Screen) -> Vec<String> {
        let mid = |v: &mut Vec<f64>| { v.sort_by(f64::total_cmp); [v.get(v.len() / 2), v.last()].map(|v| v.copied().unwrap_or(0.0)) };
        let [every, work] = [0, 1].map(|i| mid(&mut self.every.iter().map(|e| e[i]).collect()));
        let ([map, rest], card) = (s.scene.weights(), mid(&mut self.card.iter().copied().collect()));
        let took = if self.card.is_empty() { "the card does not tell".into() } else { format!("card {:.1} ms, most {:.1}", card[0], card[1]) };
        vec![
            format!("{:.0} pictures a second, most {:.1} ms", 1000.0 / every[0].max(0.1), every[1]), format!("game {:.1} ms, most {:.1}", work[0], work[1]), took,
            format!("memory {} MB, of it ground {}", held() / MB, w.held() / MB), format!("on the card {} MB, of it map {}", (map + rest) / MB, map / MB),
            format!("{} of {} pieces, {} coming", w.tiles.len(), w.count(), w.waiting() + s.dress.waiting()), format!("{:.1} M triangles, {} draws", s.scene.triangles as f64 / 1e6, s.scene.draws),
        ]
    }
}
/// The game is played without sound where there is none.
fn listen(o: &Options) -> Option<Speaker> {
    if o.silent { return None }
    let mut s = Speaker::open(&sounds()).map_err(|e| eprintln!("piedmont: no sound: {e}")).ok()?;
    s.ears.sfx.volumes(o.volumes);
    Some(s)
}
struct Play<'a> { /** whoever makes the vehicles ready that the menu shows (`stand`) */ stand: (mpsc::Sender<Job>, mpsc::Receiver<Posed>), /** a package that is being looked over */ check: Option<check::Check>, speaker: Option<Speaker>, /** nobody can see the window */ behind: bool, again: Again<'a>, menu: Menu, /** where the mouse is in the picture, 0 to 1 */ mouse: [f64; 2], maps: Vec<Map>, find: mpsc::Receiver<Vec<(Map, Option<String>)>>, /** the map to open, once a picture has said so */ next: Option<(Map, bool)>, /** the ray tracer's settings as games know them */ shown: Option<Knobs>, turn: Option<Turn>, /** since when pictures take too long */ slow: Option<Instant>, /** whether this card can bear rays */ safe: Safe, /** since when that is asked */ tried: Instant, /** ms: the slowest picture while rays were being prepared, and how many there were */ beside: (f64, u32), /** the level that worked before the one that is tried */ before: Option<Knobs>, /** it was chosen in the menu, and is kept when it has passed */ chose: bool, /** what was done about it, for the menu */ went: Option<String>, meter: Meter, game: Game, o: Options, display: OwnedDisplayHandle, screen: Option<Screen>, pads: Pads, feel: Feel, last: Instant, news: News, times: Times, dragging: bool, held: bool, /** the key beside the space bar is down */ alt: bool, failed: Option<String> }

/// a thread that makes ready what the menu shows of a vehicle
fn stand() -> (mpsc::Sender<Job>, mpsc::Receiver<Posed>) {
    let ((to, jobs), (done, from)) = (mpsc::channel::<Job>(), mpsc::channel());
    std::thread::spawn(move || for j in jobs { if done.send(j.run()).is_err() { break } });
    (to, from)
}
/// every map there is: those where the player says maps are, and those that came with the program
fn maps(data: Option<String>) -> mpsc::Receiver<Vec<(Map, Option<String>)>> {
    let (tell, hear) = mpsc::channel();
    // (an address may take its time)
    std::thread::spawn(move || {
        let mut v: Vec<(Map, Option<String>)> = vec![];
        for d in [data, packed()].into_iter().flatten() { for (n, called) in place::maps(&d) { if v.iter().all(|m| m.0.0 != n) { v.push(((n, Some(d.clone())), called)) } } }
        let _ = tell.send(v);
    });
    hear
}
pub fn run(mut game: Game, o: Options, again: Again) -> Result<(), String> {
    let check = check::Check::new(&o)?;
    game.world.said.push("Escape or Start: the menu".into());
    let l = EventLoop::new().map_err(|e| format!("no window can be opened here ({e}); --shot draws without one"))?;
    l.set_control_flow(ControlFlow::Poll);
    let mut p = Play { stand: stand(), check, speaker: None, behind: false, again, menu: Menu::new(o.kept.clone(), true), mouse: [0.0; 2], maps: vec![], find: maps(o.data.clone()), next: None, shown: None, turn: None, slow: None, safe: Safe::new(), tried: Instant::now(), beside: (0.0, 0), before: None, chose: false, went: None, meter: Meter::default(), game, o, display: l.owned_display_handle(), screen: None, pads: Pads::new(), feel: Feel::default(), last: Instant::now(), news: News::default(), times: Times::default(), dragging: false, held: false, alt: false, failed: None };
    if !OFFERED { p.o.rays.borrow_mut().on = false }
    if let Some(says) = mark().left() {
        p.o.rays.borrow_mut().on = false;
        rays_off();
        println!("rays: off. {says}");
        p.game.world.said.push(says.clone());
        p.went = Some(says);
    }
    p.menu.picks.push(p.light());
    p.menu.playing = p.o.program.as_ref().and_then(|f| f.file_stem()).map_or(String::new(), |n| n.to_string_lossy().into());
    p.menu.full = Some(p.o.full);
    p.menu.still = p.pads.still();
    p.menu.clock = Some(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0));
    l.run_app(&mut p).map_err(|e| e.to_string())?;
    mark().clear();
    if let Some(e) = p.failed { return Err(e) }
    let [mid, slow, slower, most] = p.times.say();
    println!("{} pictures, ms from one to the next: {mid:.1} in the middle, {slow:.1} at 95 %, {slower:.1} at 99 %, {most:.1} at most", p.times.len());
    if let Some(s) = p.screen.as_ref().filter(|s| !s.card.is_empty()) { let [mid, slow, _, most] = s.card.say(); println!("the card took, by its own clock: {mid:.2} ms in the middle, {slow:.2} at 95 %, {most:.2} at most") }
    table(&p.game);
    Ok(())
}
impl Screen {
    fn open(l: &ActiveEventLoop, p: &Play) -> Result<Screen, String> {
        let look = Window::default_attributes().with_title("Piedmont").with_inner_size(LogicalSize::new(p.o.size[0], p.o.size[1])).with_fullscreen(p.o.full.then_some(Fullscreen::Borderless(None)));
        #[cfg(windows)] // (the picture that tools/windows/app.py puts into the program under this number)
        let look = { use winit::platform::windows::IconExtWindows; look.with_window_icon(winit::window::Icon::from_resource(1, None).ok()) };
        let window = Arc::new(l.create_window(look).map_err(|e| e.to_string())?);
        let one = |backends| -> Result<(wgpu::Surface<'static>, wgpu::Instance, (Gpu, Can)), String> {
            let instance = wgpu::Instance::new(wgpu::InstanceDescriptor { backends, ..wgpu::InstanceDescriptor::new_with_display_handle_from_env(Box::new(p.display.clone())) });
            if cfg!(windows) { list(&instance, backends) }
            let surface = instance.create_surface(window.clone()).map_err(|e| e.to_string())?;
            let gpu = open(instance.clone(), Some(&surface), p.o.rays.borrow().on)?;
            Ok((surface, instance, gpu))
        };
        // the first way to a graphics card; a driver that only computes the picture is taken when there is none
        let (mut has, mut why) = (None, String::new());
        for b in ways(p.o.backend.as_deref())? {
            match one(b) {
                Ok(g) => { let card = g.2.0.adapter.get_info().device_type != wgpu::DeviceType::Cpu; if card || has.is_none() { has = Some(g) } if card { break } }
                Err(e) => { println!("not by {}: {e}", name(b)); why += &format!("\n{}: {e}", name(b)) }
            }
        }
        let (surface, instance, (gpu, can)) = has.ok_or_else(|| format!("No graphics card could be used. A newer driver for it may help.{why}"))?;
        println!("{}", gpu.say());
        let (size, most) = (window.inner_size(), gpu.most());
        let mut config = surface.get_default_config(&gpu.adapter, size.width.clamp(1, most), size.height.clamp(1, most)).ok_or("this graphics driver cannot draw in a window")?;
        config.present_mode = wgpu::PresentMode::AutoVsync;
        // the shaders give light, and the screen takes it as sRGB
        let view = config.format.add_srgb_suffix();
        if view != config.format { config.view_formats.push(view) }
        surface.configure(&gpu.device, &config);
        let (scene, dress, lost) = (plain(&gpu, view, &can), dress(&p.o, &p.game), watch(&gpu));
        Ok(Screen { instance, can, window, surface, config, view, gpu, lost, scene, dress, atlas: atlas(&p.o), card: Times::default(), sun: p.o.sun(&p.game.world) })
    }
    /// The card opened again, `traced` with what rays need of it, which nobody asked it for before. The usual renderer draws on it.
    fn again(&mut self, o: &Options, g: &Game, traced: bool) -> Result<(), String> {
        (self.gpu, self.can) = open(self.instance.clone(), Some(&self.surface), traced)?;
        self.lost = watch(&self.gpu);
        self.surface.configure(&self.gpu.device, &self.config);
        self.anew(o, g);
        Ok(())
    }
    /// a scene that has nothing yet
    fn anew(&mut self, o: &Options, g: &Game) { (self.scene, self.dress, self.atlas, self.sun, self.card) = (plain(&self.gpu, self.view, &self.can).after(&self.scene), dress(o, g), atlas(o), o.sun(&g.world), Times::default()) }
    /// The same window with rays in it: they need every piece told to them.
    fn trace(&mut self, o: &Options, g: &Game, does: Programs) { self.anew(o, g); traced(&self.gpu, &mut self.scene, &o.rays, Some(does)) }
    /// Rays draw a tiny picture that nobody sees: a driver that makes its programs when they are first used does so now. It is not waited for here
    fn first(&mut self, g: &mut Game, wide: Option<u32>, longest: f64) {
        let size = [self.config.width, self.config.height];
        let t = self.gpu.device.create_texture(&wgpu::TextureDescriptor { label: Some("unseen"), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: self.view, usage: wgpu::TextureUsages::RENDER_ATTACHMENT, view_formats: &[], texture_binding_view_dimension: None });
        if let Some(t) = &mut self.scene.tracer { t.small(wide, longest) }
        piedmont_view::draw(&self.gpu, &mut self.scene, &mut self.sun, &g.world, None, Some(0.0), &t.create_view(&Default::default()), size);
    }
    /// How long it worked, without the wait for the screen. `small`: rays draw a picture so wide first, to be measured, and the usual renderer this one
    fn draw(&mut self, g: &mut Game, words: &Words, dt: f64, card: &mut VecDeque<f64>, small: Option<u32>, longest: f64) -> Result<f64, String> {
        use wgpu::CurrentSurfaceTexture as C;
        let t = match self.surface.get_current_texture() {
            C::Success(t) => t,
            // the window has another size, or was elsewhere: this picture is let go and the next one is right
            C::Suboptimal(_) | C::Outdated | C::Lost => { self.surface.configure(&self.gpu.device, &self.config); return Ok(0.0) }
            C::Timeout | C::Occluded => return Ok(0.0),
            C::Validation => return Err("the graphics driver refused a picture".into()),
        };
        let (size, from) = ([self.config.width, self.config.height], Instant::now());
        self.dress.up = g.world.height();
        self.dress.sync(&self.gpu, &mut self.scene, g.world.site.as_mut(), false);
        let view = t.texture.create_view(&wgpu::TextureViewDescriptor { format: Some(self.view), ..Default::default() });
        let hidden = words.menu.is_some_and(|m| m.open);
        if let Some(m) = words.menu { m.under(&mut self.atlas, size) }
        self.atlas.draw(&self.gpu, &mut self.scene, &mut g.world, size, dt, hidden);
        let words = Words { aside: if hidden || !self.atlas.shown { 0.0 } else { aside(size) }, ..*words };
        if let Some(t) = &mut self.scene.tracer { t.small(small, longest) }
        let mut aside = None;
        if small.is_some() && self.scene.tracer.is_some() {
            // (with nothing before it and nothing behind it at the card)
            let alone = |g: &Gpu, ms: f64| g.device.poll(wgpu::PollType::Wait { submission_index: None, timeout: Some(Duration::from_secs_f64((ms / 1000.0).clamp(0.05, 10.0))) }).is_ok();
            // (while the card still builds what they need, that is not to be measured)
            if alone(&self.gpu, 50.0) { piedmont_view::draw(&self.gpu, &mut self.scene, &mut self.sun, &g.world, None, Some(0.0), &view, size); alone(&self.gpu, longest); }
            aside = self.scene.tracer.take();
        }
        piedmont_view::draw(&self.gpu, &mut self.scene, &mut self.sun, &g.world, (!self.atlas.open).then_some(&words), Some(dt), &view, size);
        if aside.is_some() { self.scene.tracer = aside }
        for ms in self.scene.took().into_iter().flatten() { self.card.add(ms / 1000.0); card.push_back(ms); if card.len() > 120 { card.pop_front(); } }
        self.gpu.queue.present(t);
        Ok(from.elapsed().as_secs_f64())
    }
}
impl Play<'_> {
    /// the box on the right: what the game takes
    fn panel(&self) -> Vec<String> {
        let mut v = vec![];
        if !self.meter.on { return v }
        if let (Some(s), Some(m)) = (&self.screen, &self.game.world.site) { v = self.meter.lines(m, s) }
        if let Some(s) = &self.speaker { v.push(s.say()) }
        v
    }
    /// the ray tracer as the menu has it: which quality, whether it runs, and what it takes or what is in the way
    fn light(&self) -> Pick {
        if !OFFERED { return Pick { name: "Ray tracing".into(), of: vec!["off".into()], now: 0, says: vec!["Not in this build. Ray tracing is coming back in the next one".into()] } }
        let k = self.o.rays.borrow();
        let mut of: Vec<String> = std::iter::once("off").chain(PRESETS.iter().map(|p| p.0)).map(String::from).collect();
        let now = if !k.on { 0 } else { k.named().and_then(|n| of.iter().position(|o| o == n)).unwrap_or(of.len()) };
        if now == of.len() { of.push("custom".into()) }
        let s = self.screen.as_ref();
        let says = if !k.on { vec![] } else if let Some(t) = &self.turn { vec![format!("Preparing, {:.0} s. The first time can take minutes; the game uses normal graphics until then", if let Turn::Preparing(p) = t { p.secs() } else { 0.0 })] } else if self.safe.small().is_some() { vec!["Testing this graphics card with small frames. The game uses normal graphics until then".into()] } else if let Some((t, s)) = s.and_then(|s| Some((s.scene.tracer.as_ref()?, s))) {
            let took = t.took().map_or("Measuring frame time".into(), |[a, b, c]| format!("Tracing {a:.1} ms, denoising {b:.1} ms, {c:.1} ms per frame"));
            let (by, dots) = (s.gpu.adapter.get_info().name, (k.get("scale") * s.config.width as f32).round());
            vec![format!("Running{} on {by} at {dots} of {} pixels wide. F9 turns it off", if self.safe.passed() { "" } else { " as a trial" }, s.config.width), format!("{took}. About {} MB of graphics memory{}", t.weight() / 1_000_000, t.room().map_or(String::new(), |[has, may]| format!(", {} of {} allowed for the world", has / 1_000_000, may / 1_000_000)))].into_iter().chain(t.short()).chain(t.waits().map(|w| format!("Loading: {w}"))).collect()
        } else { vec![format!("Not running. {}", s.and_then(|s| s.scene.refused.clone()).unwrap_or_default())] };
        let says = says.into_iter().chain(self.went.clone()).collect();
        Pick { name: "Ray tracing".into(), of, now, says }
    }
    /// The ray tracer's settings are open to games as well (`engine.settings()` of script/native.ts). What a game sets is not kept.
    fn settings(&mut self) {
        let asked = self.game.world.settings_asked("rays");
        let mut on = None;
        { let mut k = self.o.rays.borrow_mut(); for (key, v) in asked { if key == "on" { on = Some(v >= 0.5) } else { let _ = k.set(&key, v as f32); } } }
        if let Some(on) = on { self.o.rays.borrow_mut().on = on; self.switch() }
        let k = *self.o.rays.borrow();
        if self.shown != Some(k) || !self.game.world.settings().iter().any(|s| s.key.starts_with("rays.")) {
            self.shown = Some(k);
            let v = |v: f32| (f64::from(v) * 1000.0).round() / 1000.0;
            self.game.world.offer_settings("rays", k.all().into_iter().map(|(k, now)| Setting { key: format!("rays.{}", k.key), name: k.name.into(), help: k.help.into(), least: v(k.least), most: v(k.most), step: v(k.step), now: v(now) }).collect());
        }
    }
    /// brings the renderer to what the settings say: on or off
    fn switch(&mut self) {
        if !OFFERED { self.o.rays.borrow_mut().on = false }
        let on = self.o.rays.borrow().on;
        let Some(s) = &mut self.screen else { return };
        if !on { if s.scene.tracer.take().is_some() { println!("rays: off, as was asked") } s.scene.refused = None; (self.turn, self.before, self.chose) = (None, None, false); self.safe.end(); mark().clear() }
        else if s.scene.tracer.is_none() && self.turn.is_none() { self.turn = Some(Turn::Asked) }
    }
    /// Rays are to show whether this card can do them, or more of them, before they draw.
    fn tries(&mut self) {
        mark().set(self.o.rays.borrow().named().unwrap_or("your custom level"));
        // (what came before says nothing of it)
        if let Some(t) = self.screen.as_mut().and_then(|s| s.scene.tracer.as_mut()) { t.real(); }
        (self.slow, self.tried) = (None, Instant::now());
        self.safe.begin()
    }
    /// Rays are off from now on, and the usual renderer draws the next picture. `says`: why
    fn stop(&mut self, says: String) {
        println!("rays: off. {says}");
        if let Some(s) = &mut self.screen { (s.scene.tracer, s.scene.refused) = (None, None) }
        (self.turn, self.slow, self.before, self.chose) = (None, None, None, false);
        self.safe.end();
        self.o.rays.borrow_mut().on = false;
        rays_off();
        mark().clear();
        self.game.world.said.push(says.clone());
        self.went = Some(says)
    }
    /// Is the first traced picture, with all that the driver does for it, still on its way? The game stands still until then, but its window hears keys: F9 and the way out.
    fn waits(&mut self) -> bool {
        if !self.safe.first() { return false }
        let (wide, longest) = (self.safe.small(), self.safe.longest());
        let Some(s) = &mut self.screen else { return false };
        if self.safe.sends() { self.tried = Instant::now(); s.first(&mut self.game, wide, longest) }
        let _ = s.gpu.device.poll(wgpu::PollType::Poll);
        let size = [s.config.width, s.config.height];
        self.watch();
        if let Some(Verdict::No(says) | Verdict::Off(says)) = { let k = *self.o.rays.borrow(); self.safe.late(self.tried.elapsed().as_secs_f64() * 1000.0, &k, size) } { self.stop(says) }
        self.last = Instant::now();
        if !self.safe.first() { return false }
        std::thread::sleep(Duration::from_millis(5));
        if let Some(s) = &self.screen { s.window.request_redraw() }
        true
    }
    /// what the last pictures say of the card
    fn watch(&mut self) {
        let Some(s) = self.screen.as_mut().filter(|_| self.safe.on()) else { return };
        let (k, size) = (*self.o.rays.borrow(), [s.config.width, s.config.height]);
        let Some(t) = &mut s.scene.tracer else { let why = s.scene.refused.clone().unwrap_or_default(); let says = self.safe.gone(why, &k, size); return self.stop(says) };
        let (took, built) = (t.real(), t.built() && s.dress.waiting() == 0);
        for ms in took {
            if let Some(w) = self.safe.small() { println!("rays: a picture {w} dots wide took {ms:.1} ms, {:.1} s after rays were ready{}", self.tried.elapsed().as_secs_f64(), if built { "" } else { ", and something is still being built" }) }
            match self.safe.saw(ms, built, &k, size) {
            None => {}
            Some(Verdict::Draw) => println!("rays: small pictures were quick enough; they draw from now on"),
            Some(Verdict::Works) => {
                println!("rays: {} passed its trial", k.named().unwrap_or("what was set"));
                mark().clear();
                self.before = None;
                if std::mem::take(&mut self.chose) { keep_rays(&k) }
            }
            Some(Verdict::Off(says)) => return self.stop(says),
            Some(Verdict::No(says)) => {
                let Some(was) = self.before.take() else { return self.stop(says) };
                println!("rays: as before. {says}");
                *self.o.rays.borrow_mut() = was;
                self.chose = false;
                self.safe.back();
                mark().clear();
                self.game.world.said.push(says.clone());
                self.went = Some(says);
                return
            }
            }
        }
    }
    /// one step on the way to rays
    fn turn(&mut self) -> Result<(), String> {
        let (Some(t), Some(s)) = (self.turn.take(), &mut self.screen) else { return Ok(()) };
        let site = |g: &mut Game, s: &mut Screen| s.dress.sync(&s.gpu, &mut s.scene, g.world.site.as_mut(), true);
        self.turn = match t {
            Turn::Asked => { self.game.world.said.push("Preparing ray tracing. You can keep playing. F9 turns it off".into()); Some(Turn::Said) }
            Turn::Said => {
                mark().set(self.o.rays.borrow().named().unwrap_or("your custom level"));
                if s.can != Ok(true) {
                    if let Err(e) = piedmont_rays::able(&s.gpu.adapter) { println!("rays: off: {e}"); s.scene.refused = Some(e); mark().clear(); return Ok(()) }
                    s.again(&self.o, &self.game, true)?;
                    site(&mut self.game, s);
                }
                // (it may have been opened without them after all, and says why)
                if s.can != Ok(true) { mark().clear() }
                (s.can == Ok(true)).then(|| Turn::Preparing(prepare(&s.gpu, Some(place::cache().join("programs")), self.o.rays.borrow().get("gather") >= 0.5)))
            }
            Turn::Preparing(p) => match p.done() {
                None => Some(Turn::Preparing(p)),
                Some(Err(e)) => { println!("rays: off, for the card refused what they need: {e}; the usual renderer draws"); s.scene.refused = Some(e); mark().clear(); None }
                Some(Ok(does)) => { self.game.world.said.push("Starting ray tracing. The game may stand still for a moment. F9 turns it off".into()); Some(Turn::Ready(does, p.secs())) }
            },
            Turn::Ready(does, made) => {
                let from = Instant::now();
                s.trace(&self.o, &self.game, does);
                site(&mut self.game, s);
                println!("rays: ready after {made:.1} s, and started in {:.1} s", from.elapsed().as_secs_f64());
                if s.scene.tracer.is_some() { self.tries() } else { mark().clear() }
                None
            }
        };
        if !matches!(self.turn, Some(Turn::Preparing(_))) { self.last = Instant::now() }
        Ok(())
    }
    /// The card is gone: the game goes on with it opened anew, and without rays.
    fn found(&mut self) -> Result<(), String> {
        if self.turn.is_some() || self.screen.as_ref().is_some_and(|s| s.scene.tracer.is_some()) { self.stop("Ray tracing was turned off: the graphics card stopped responding while it was on".into()) }
        let Some(s) = &mut self.screen else { return Ok(()) };
        s.again(&self.o, &self.game, false)?;
        s.dress.sync(&s.gpu, &mut s.scene, self.game.world.site.as_mut(), true);
        self.last = Instant::now();
        Ok(())
    }
    /// Rays that take too long for some seconds are turned down a step. What was chosen stays in the settings. `dt`: s since the last picture, for a card that does not tell
    fn bear(&mut self, dt: f64) {
        let Some(t) = self.screen.as_ref().and_then(|s| s.scene.tracer.as_ref()) else { self.slow = None; return };
        if self.safe.small().is_some() { return }
        let took = t.took().map(|t| t[0] + t[1]);
        let mut k = self.o.rays.borrow_mut();
        if took.map_or(dt * 1000.0 < SLOW * 1.5, |t| t < SLOW) || k.get("gather") >= 0.5 { self.slow = None; return }
        if self.slow.get_or_insert_with(Instant::now).elapsed().as_secs_f64() < BEARS { return }
        self.slow = None;
        let was = k.named().unwrap_or("as set");
        let Some(to) = k.less() else { return };
        let says = format!("Turned down from {was} to {to} by itself: a picture took {:.0} ms", took.unwrap_or(dt * 1000.0));
        println!("rays: {}", says.to_lowercase());
        self.went = Some(says);
    }
    /// what the menu asks for
    fn asked(&mut self, l: &ActiveEventLoop) {
        for a in std::mem::take(&mut self.menu.asks) { match a {
            Ask::Quit => l.exit(),
            Ask::Full(on) => if let Some(s) = &self.screen { s.window.set_fullscreen(on.then_some(Fullscreen::Borderless(None))) },
            Ask::Game(id) => {
                // (the map that is opened after this has the same game on it)
                self.o.program = (!id.is_empty()).then(|| self.o.dist.join("games").join(format!("{id}.ts")));
                piedmont_host::live::leave(&mut self.game.world);
                self.menu.playing = String::new();
                let is = self.game.world.play_level(&id);
                if is != piedmont_engine::level::Begun::Unknown { self.o.program = None; if is != piedmont_engine::level::Begun::No { self.menu.playing = id } }
                else if let Some(f) = &self.o.program { match piedmont_host::live::attach(&mut self.game, f, &self.o.dist, &self.o.engine) { Ok(_) => self.menu.playing = id, Err(e) => { eprintln!("piedmont: {e}"); self.game.world.said.push(e); self.o.program = None } } }
                self.last = Instant::now()
            }
            Ask::Pick(_) if !OFFERED => {}
            Ask::Pick(i) => {
                let n = self.menu.picks[i].now;
                let was = *self.o.rays.borrow();
                let mut k = was;
                k.on = n > 0;
                if let Some(p) = n.checked_sub(1).and_then(|n| PRESETS.get(n)) { let _ = k.preset(p.0); }
                *self.o.rays.borrow_mut() = k;
                self.went = None;
                let runs = self.screen.as_ref().is_some_and(|s| s.scene.tracer.is_some());
                // (what is turned on or up is kept when it has shown that it works, and nothing else has to show it)
                if !k.on { self.switch(); keep_rays(&k) }
                else if runs && self.safe.passed() && work(&k, [1000; 2]) <= work(&was, [1000; 2]) { keep_rays(&k) }
                else { self.chose = true; if runs { if self.safe.passed() { self.before = Some(was) } self.tries() } else { self.switch() } }
            }
            Ask::Volumes => { self.o.volumes = volumes(&self.menu.now); if let Some(s) = &mut self.speaker { s.ears.sfx.volumes(self.o.volumes) } }
            Ask::Season => {
                self.safe.fresh();
                self.o.season = self.menu.now.season;
                if let Some(s) = &mut self.screen { s.sun = self.o.sun(&self.game.world); s.scene.keep(|_| false); s.scene.keep_far(|_| false); s.dress = dress(&self.o, &self.game) }
            }
            Ask::Map(n) => {
                let k = &self.menu.now;
                (self.o.start.vehicle, self.o.start.weather, self.o.time) = (k.vehicle.clone(), k.weather, k.hour.map_or(self.o.time, Ok));
                self.next = self.maps.iter().find(|m| m.0 == n).cloned().map(|m| (m, false));
            }
        } }
        if std::mem::take(&mut self.menu.changed) { keep(&self.menu.now) }
    }
    /// Another map in the place of this one; if it cannot be had, this one goes on and says why.
    fn open(&mut self, m: Map) {
        let old = (self.o.map.replace(m.0), std::mem::replace(&mut self.o.data, m.1), self.o.start.at.take(), self.o.files.clone());
        match (self.again)(&mut self.o) {
            Ok(g) => {
                self.game = g;
                self.speaker = None;
                self.speaker = listen(&self.o);
                self.news = News::default();
                self.safe.fresh();
                if let Some(s) = &mut self.screen { s.scene.keep(|_| false); s.scene.keep_far(|_| false); (s.dress, s.atlas) = (dress(&self.o, &self.game), atlas(&self.o)); s.dress.sync(&s.gpu, &mut s.scene, self.game.world.site.as_mut(), true) }
                // (a level goes on with the map, as a program does)
                self.game.world.play_level(&self.menu.playing);
            }
            Err(e) => { eprintln!("piedmont: {e}"); self.game.world.said.push(e); self.menu.now.map = old.0.clone(); keep(&self.menu.now); (self.o.map, self.o.data, self.o.start.at, self.o.files) = old }
        }
        self.last = Instant::now();
    }
    /// The mouse is the game's, unseen and without an edge to stop at, or it is the desktop's again.
    fn hold(&mut self, on: bool) {
        let Some(s) = &self.screen else { return };
        if self.held == on { return }
        let done = if on { s.window.set_cursor_grab(CursorGrabMode::Locked).or_else(|_| s.window.set_cursor_grab(CursorGrabMode::Confined)) } else { s.window.set_cursor_grab(CursorGrabMode::None) };
        // where it cannot be held it is dragged, as in a car
        self.held = on && done.is_ok();
        s.window.set_cursor_visible(!self.held);
        if !on { for b in ["Mouse0", "Mouse1", "Mouse2"] { self.game.world.input.release(b) } }
    }
    /// Is the window the one in front, and can it be seen? Only then are the mouse and the pad ours: the system tells of both without
    /// asking, of a pointer that passes over a window behind others too, and of a pad whoever is being played.
    fn ours(&self) -> bool { !self.behind && self.screen.as_ref().is_some_and(|s| s.window.has_focus()) }
    /// a key goes down or up, by the browser's name for it
    fn key(&mut self, c: &str, down: bool, repeat: bool) {
        // (before the menu and all else that could be in the way: this is the way out)
        if c == "F9" && down { if self.o.rays.borrow().on || self.turn.is_some() { self.stop("Ray tracing is off (F9)".into()) } return }
        let w = &mut self.game.world;
        if !down { w.input.release(c); if let Some(s) = &mut self.screen { s.atlas.key_up(c) } return }
        if c == "F11" || c == "Enter" && self.alt {
            if let (Some(s), false) = (&self.screen, repeat) { s.window.set_fullscreen(s.window.fullscreen().is_none().then_some(Fullscreen::Borderless(None))) }
            return
        }
        if self.screen.as_mut().is_some_and(|s| s.atlas.key(w, c, repeat)) { return }
        if self.menu.key(w, c, repeat) { return }
        w.input.press(c);
        if c == "Backquote" && !repeat { self.meter.on = !self.meter.on }
    }
    fn picture(&mut self, l: &ActiveEventLoop) {
        if self.looks() { l.exit(); return }
        if let Ok(v) = self.find.try_recv() { self.menu.know(v.iter().map(|m| (m.0.0.clone(), m.1.clone())).collect()); self.maps = v.into_iter().map(|m| m.0).collect() }
        if self.next.as_ref().is_some_and(|n| n.1) { let m = self.next.take().unwrap().0; self.open(m) }
        let lost = self.screen.as_ref().is_some_and(|s| s.lost.load(SeqCst));
        if let Err(e) = if lost { self.found() } else { self.turn() } { self.failed = Some(e); l.exit(); return }
        if self.waits() { return }
        let panel = self.next.as_mut().map(|n| { n.1 = true; vec![format!("opening {} ...", n.0 .0)] }).unwrap_or_else(|| self.panel());
        let now = Instant::now();
        let dt = (now - self.last).as_secs_f64();
        self.last = now;
        self.times.add(dt);
        // (whether the game goes on meanwhile is to be seen in the log)
        if matches!(self.turn, Some(Turn::Preparing(_))) { self.beside = (self.beside.0.max(dt * 1000.0), self.beside.1 + 1) }
        else if self.beside.1 > 0 { println!("rays: {} pictures were drawn while they were prepared, the slowest in {:.0} ms", self.beside.1, self.beside.0); self.beside = (0.0, 0) }
        self.bear(dt);
        let ours = self.ours();
        let w = &mut self.game.world;
        // (it is read all the same, or what was pressed meanwhile would be told later)
        let pad = mine(self.pads.read(), ours);
        let pad = self.screen.as_mut().filter(|_| !self.menu.turns()).map_or(pad, |s| s.atlas.pad(w, pad));
        w.input.pad = self.menu.pad(w, pad, dt);
        if self.menu.open || self.screen.as_ref().is_some_and(|s| s.atlas.open) { w.input.drag = [0.0; 2] }
        let t = w.time;
        press(&self.o, w, t);
        self.menu.feels(w);
        self.game.frame(dt);
        let w = &mut self.game.world;
        if let Some(s) = self.feel.tick(w, dt, self.menu.now.rumble) { if ours { self.pads.shake(s) } }
        if let (Some(b), Some(s)) = (self.menu.blip.take(), &mut self.speaker) { s.ears.sfx.blip(b, 0.0) }
        if let Some(s) = &mut self.speaker { s.tick(w, dt, &self.o.sky(w), self.behind) }
        hear(&mut self.news, w);
        self.asked(l);
        self.settings();
        // (after what was asked: a choice that nobody has seen yet would be lost)
        // (the system has ways of its own to change it: a key, a button of the window, a menu)
        if let Some(on) = self.screen.as_ref().map(|s| s.window.fullscreen().is_some()) { if self.menu.full != Some(on) { self.menu.full = Some(on); self.menu.now.full = Some(on); keep(&self.menu.now) } }
        if self.menu.open && !self.menu.picks.is_empty() { self.menu.picks[0] = self.light() }
        let w = &mut self.game.world;
        if w.paused || w.board.end.is_some() || !w.rider.as_ref().is_some_and(|r| r.row.on_foot()) { self.hold(false) }
        let w = &mut self.game.world;
        if self.o.end().is_some_and(|e| w.time >= e) { l.exit() }
        let Some(s) = &mut self.screen else { return };
        self.menu.took(piedmont_view::Took { every: dt * 1000.0, card: s.scene.last(), night: w.night() > 0.1, traced: s.scene.tracer.is_some() });
        self.menu.dense = s.window.scale_factor() as f32;
        while let Ok(p) = self.stand.1.try_recv() { self.menu.posed(p) }
        if let Some(j) = self.menu.wants() { let _ = self.stand.0.send(j); }
        let (ears, guard) = (&mut self.speaker, &mut self.safe.guard);
        if self.menu.turned != *w.turned() { self.menu.turned = w.turned().clone() }
        self.menu.turn(&mut |f| { piedmont_view::owners(&mut s.sun, &mut s.scene, w, f); f(&mut *guard); if let Some(s) = ears { s.ears.tuned(f) } });
        let work = now.elapsed().as_secs_f64();
        match s.draw(&mut self.game, &Words { news: &self.news.lines(), panel: &panel, menu: Some(&self.menu), aside: 0.0, gear: self.speaker.as_ref().and_then(|s| s.ears.gear()) }, dt, &mut self.meter.card, self.safe.small(), self.safe.longest()) { Ok(more) => self.meter.add(dt, work + more), /* (a card that is lost gives no picture; the next one begins with another) */ Err(_) if s.lost.load(SeqCst) => {} Err(e) => { self.failed = Some(e); l.exit() } }
        s.window.request_redraw();
        self.watch()
    }
}
/// what a pad says to a window that is not in front: that it is there, and nothing else
fn mine(p: Pad, ours: bool) -> Pad { if ours { p } else { Pad { connected: p.connected, ..Pad::default() } } }
impl ApplicationHandler for Play<'_> {
    fn resumed(&mut self, l: &ActiveEventLoop) {
        if self.screen.is_some() { return }
        match Screen::open(l, self) {
            Ok(mut s) => { #[cfg(target_os = "macos")] crate::mac::menus(); s.dress.sync(&s.gpu, &mut s.scene, self.game.world.site.as_mut(), true); s.window.request_redraw(); self.screen = Some(s); self.speaker = listen(&self.o); self.last = Instant::now(); self.switch() }
            Err(e) => { self.failed = Some(e); l.exit() }
        }
    }
    fn window_event(&mut self, l: &ActiveEventLoop, _: WindowId, e: WindowEvent) {
        let ours = self.ours();
        let w = &mut self.game.world;
        match e {
            WindowEvent::CloseRequested => l.exit(),
            WindowEvent::Resized(to) => if let Some(s) = &mut self.screen { if to.width > 0 && to.height > 0 { let most = s.gpu.most(); (s.config.width, s.config.height) = (to.width.min(most), to.height.min(most)); s.surface.configure(&s.gpu.device, &s.config) } },
            // (on another desktop, or wholly under other windows; it may keep the keys there)
            WindowEvent::Occluded(is) => { self.behind = is; if is { w.input.let_go(); self.dragging = false; self.hold(false) } }
            WindowEvent::Focused(false) => { w.input.let_go(); self.dragging = false; self.hold(false) }
            WindowEvent::ModifiersChanged(m) => self.alt = m.state().alt_key(),
            // winit's names for the keys are the browser's
            WindowEvent::KeyboardInput { event, .. } => if let PhysicalKey::Code(c) = event.physical_key { self.key(&format!("{c:?}"), event.state == ElementState::Pressed, event.repeat) },
            WindowEvent::CursorMoved { .. } | WindowEvent::MouseWheel { .. } if !ours => {}
            // (a button that is let go is always heard, or it would stay down)
            WindowEvent::MouseInput { state: ElementState::Pressed, .. } if !ours => {}
            WindowEvent::CursorMoved { position, .. } => if let Some(s) = &mut self.screen {
                let size = [s.config.width, s.config.height];
                self.mouse = [position.x / f64::from(size[0]), position.y / f64::from(size[1])];
                if !self.held && !self.menu.point(w, self.mouse, size, false) { s.atlas.pointer(w, self.mouse, size, Mouse::Move); }
            },
            WindowEvent::MouseWheel { delta, .. } if self.menu.rolls() => self.menu.wheel(match delta { MouseScrollDelta::LineDelta(_, y) => -f64::from(y), MouseScrollDelta::PixelDelta(p) => -p.y }),
            WindowEvent::MouseWheel { delta, .. } => if let Some(s) = self.screen.as_mut().filter(|_| !self.held) { s.atlas.pointer(w, self.mouse, [s.config.width, s.config.height], Mouse::Wheel(match delta { MouseScrollDelta::LineDelta(_, y) => -100.0 * f64::from(y), MouseScrollDelta::PixelDelta(p) => -p.y })); },
            // on foot the first click takes the mouse, and from then on it looks about and its buttons are blows; Escape
            // gives it back. In everything else it looks about while it is dragged.
            WindowEvent::MouseInput { state, button, .. } => {
                let down = state == ElementState::Pressed;
                if !down { self.menu.let_go() }
                if let (false, Some(s)) = (self.held, &self.screen) { if self.menu.point(w, self.mouse, [s.config.width, s.config.height], down && button == MouseButton::Left) { return } }
                let name = match button { MouseButton::Left => "Mouse0", MouseButton::Middle => "Mouse1", MouseButton::Right => "Mouse2", _ => return };
                if let Some(s) = self.screen.as_mut().filter(|_| !self.held) {
                    let b = match button { MouseButton::Left => 0, MouseButton::Middle => 1, _ => 2 };
                    if s.atlas.pointer(w, self.mouse, [s.config.width, s.config.height], if down { Mouse::Down(b, false) } else { Mouse::Up(b) }) { self.dragging = false; return }
                }
                if self.held { if down { w.input.press(name) } else { w.input.release(name) } }
                else if name == "Mouse0" {
                    self.dragging = down;
                    if down && !w.paused && w.rider.as_ref().is_some_and(|r| r.row.on_foot()) { self.hold(true) }
                }
            }
            WindowEvent::RedrawRequested => self.picture(l),
            _ => {}
        }
    }
    fn device_event(&mut self, _: &ActiveEventLoop, _: DeviceId, e: DeviceEvent) {
        if let (true, DeviceEvent::MouseMotion { delta }) = ((self.dragging || self.held) && self.ours(), e) { let d = &mut self.game.world.input.drag; d[0] += delta.0; d[1] += delta.1 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_pad_says_nothing_to_a_window_that_is_not_in_front() {
        let mut p = Pad { connected: true, ..Pad::default() };
        (p.buttons[7], p.axes[0]) = (1.0, -1.0);
        let (away, here) = (mine(p, false), mine(p, true));
        assert!(away.connected && away.buttons.iter().chain(&away.axes).all(|v| *v == 0.0));
        assert!(here.buttons[7] == 1.0 && here.axes[0] == -1.0);
    }
}
