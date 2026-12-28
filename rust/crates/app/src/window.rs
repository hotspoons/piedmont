//! The game in a window: a picture for each the screen takes.
use crate::{dress, gpu::{backends, open}, hear, options::{press, Options}, pad::Pads, table};
use piedmont_engine::{clock::Times, Game};
use piedmont_render::{Gpu, Scene};
use piedmont_view::{light::Sun, Dress, News};
use std::{sync::Arc, time::Instant};
use winit::{application::ApplicationHandler, dpi::PhysicalSize, event::{DeviceEvent, DeviceId, ElementState, MouseButton, WindowEvent}, event_loop::{ActiveEventLoop, ControlFlow, EventLoop, OwnedDisplayHandle}, keyboard::PhysicalKey, window::{CursorGrabMode, Window, WindowId}};

struct Screen { window: Arc<Window>, surface: wgpu::Surface<'static>, config: wgpu::SurfaceConfiguration, view: wgpu::TextureFormat, gpu: Gpu, scene: Scene, dress: Dress, card: Times, sun: Sun }
struct Play { game: Game, o: Options, display: OwnedDisplayHandle, screen: Option<Screen>, pads: Pads, last: Instant, news: News, times: Times, dragging: bool, held: bool, failed: Option<String> }

pub fn run(game: Game, o: Options) -> Result<(), String> {
    let l = EventLoop::new().map_err(|e| format!("no window can be opened here ({e}); --shot draws without one"))?;
    l.set_control_flow(ControlFlow::Poll);
    let mut p = Play { game, o, display: l.owned_display_handle(), screen: None, pads: Pads::new(), last: Instant::now(), news: News::default(), times: Times::default(), dragging: false, held: false, failed: None };
    l.run_app(&mut p).map_err(|e| e.to_string())?;
    if let Some(e) = p.failed { return Err(e) }
    let [mid, slow, slower, most] = p.times.say();
    println!("{} pictures, ms from one to the next: {mid:.1} in the middle, {slow:.1} at 95 %, {slower:.1} at 99 %, {most:.1} at most", p.times.len());
    if let Some(s) = p.screen.as_ref().filter(|s| !s.card.is_empty()) { let [mid, slow, _, most] = s.card.say(); println!("the card took, by its own clock: {mid:.2} ms in the middle, {slow:.2} at 95 %, {most:.2} at most") }
    table(&p.game);
    Ok(())
}
impl Screen {
    fn open(l: &ActiveEventLoop, p: &Play) -> Result<Screen, String> {
        let window = Arc::new(l.create_window(Window::default_attributes().with_title("Piedmont").with_inner_size(PhysicalSize::new(p.o.size[0], p.o.size[1]))).map_err(|e| e.to_string())?);
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor { backends: backends(p.o.backend.as_deref())?, ..wgpu::InstanceDescriptor::new_with_display_handle_from_env(Box::new(p.display.clone())) });
        let surface = instance.create_surface(window.clone()).map_err(|e| e.to_string())?;
        let gpu = open(instance, Some(&surface))?;
        println!("{}", gpu.say());
        let (size, most) = (window.inner_size(), gpu.most());
        let mut config = surface.get_default_config(&gpu.adapter, size.width.clamp(1, most), size.height.clamp(1, most)).ok_or("this graphics driver cannot draw in a window")?;
        config.present_mode = wgpu::PresentMode::AutoVsync;
        // the shaders give light, and the screen takes it as sRGB
        let view = config.format.add_srgb_suffix();
        if view != config.format { config.view_formats.push(view) }
        surface.configure(&gpu.device, &config);
        let (scene, dress) = (Scene::new(&gpu, view, &piedmont_view::stuff()), dress(&p.o));
        Ok(Screen { window, surface, config, view, gpu, scene, dress, card: Times::default(), sun: p.o.sun() })
    }
    fn draw(&mut self, g: &mut Game, news: &[String], dt: f64) -> Result<(), String> {
        use wgpu::CurrentSurfaceTexture as C;
        let t = match self.surface.get_current_texture() {
            C::Success(t) => t,
            // the window has another size, or was elsewhere: this picture is let go and the next one is right
            C::Suboptimal(_) | C::Outdated | C::Lost => { self.surface.configure(&self.gpu.device, &self.config); return Ok(()) }
            C::Timeout | C::Occluded => return Ok(()),
            C::Validation => return Err("the graphics driver refused a picture".into()),
        };
        let size = [self.config.width, self.config.height];
        self.dress.sync(&self.gpu, &mut self.scene, g.world.site.as_mut(), false);
        let view = t.texture.create_view(&wgpu::TextureViewDescriptor { format: Some(self.view), ..Default::default() });
        piedmont_view::draw(&self.gpu, &mut self.scene, &mut self.sun, &g.world, Some(news), Some(dt), &view, size);
        for ms in self.scene.took().into_iter().flatten() { self.card.add(ms / 1000.0) }
        self.gpu.queue.present(t);
        Ok(())
    }
}
impl Play {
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
    fn picture(&mut self, l: &ActiveEventLoop) {
        let (now, w) = (Instant::now(), &mut self.game.world);
        let dt = (now - self.last).as_secs_f64();
        self.last = now;
        self.times.add(dt);
        w.input.pad = self.pads.read();
        let t = w.time;
        press(&self.o, w, t);
        self.game.frame(dt);
        let w = &mut self.game.world;
        hear(&mut self.news, w);
        if w.paused || w.board.end.is_some() || !w.rider.as_ref().is_some_and(|r| r.row.on_foot()) { self.hold(false) }
        let w = &mut self.game.world;
        if self.o.end().is_some_and(|e| w.time >= e) { l.exit() }
        let Some(s) = &mut self.screen else { return };
        if let Err(e) = s.draw(&mut self.game, &self.news.lines(), dt) { self.failed = Some(e); l.exit() }
        s.window.request_redraw();
    }
}
impl ApplicationHandler for Play {
    fn resumed(&mut self, l: &ActiveEventLoop) {
        if self.screen.is_some() { return }
        match Screen::open(l, self) {
            Ok(mut s) => { s.dress.sync(&s.gpu, &mut s.scene, self.game.world.site.as_mut(), true); s.window.request_redraw(); self.screen = Some(s); self.last = Instant::now() }
            Err(e) => { self.failed = Some(e); l.exit() }
        }
    }
    fn window_event(&mut self, l: &ActiveEventLoop, _: WindowId, e: WindowEvent) {
        let w = &mut self.game.world;
        match e {
            WindowEvent::CloseRequested => l.exit(),
            WindowEvent::Resized(to) => if let Some(s) = &mut self.screen { if to.width > 0 && to.height > 0 { let most = s.gpu.most(); (s.config.width, s.config.height) = (to.width.min(most), to.height.min(most)); s.surface.configure(&s.gpu.device, &s.config) } },
            WindowEvent::Focused(false) => { w.input.let_go(); self.dragging = false; self.hold(false) }
            // winit's names for the keys are the browser's
            WindowEvent::KeyboardInput { event, .. } => if let PhysicalKey::Code(c) = event.physical_key {
                let c = format!("{c:?}");
                if event.state == ElementState::Released { w.input.release(&c) } else { if c == "Escape" && !event.repeat { w.paused = !w.paused } w.input.press(&c) }
            },
            // on foot the first click takes the mouse, and from then on it looks about and its buttons are blows; Escape
            // gives it back. In everything else it looks about while it is dragged.
            WindowEvent::MouseInput { state, button, .. } => {
                let down = state == ElementState::Pressed;
                let name = match button { MouseButton::Left => "Mouse0", MouseButton::Middle => "Mouse1", MouseButton::Right => "Mouse2", _ => return };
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
        if let (true, DeviceEvent::MouseMotion { delta }) = (self.dragging || self.held, e) { let d = &mut self.game.world.input.drag; d[0] += delta.0; d[1] += delta.1 }
    }
}
