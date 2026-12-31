//! The graphics card, by whichever way it is reached, and a picture taken without a window.
use piedmont_rays::{Knobs, Programs, Rays};
use piedmont_render::{Gpu, Scene};
use std::{cell::RefCell, io::BufWriter, path::Path, rc::Rc};

/// Vulkan on Linux and Windows and Metal on a Mac, unless asked: Vulkan runs on a Mac over MoltenVK, and Windows has D3D12.
pub fn backends(asked: Option<&str>) -> Result<wgpu::Backends, String> {
    let (vulkan, own) = (wgpu::Backends::VULKAN, if cfg!(target_vendor = "apple") { wgpu::Backends::METAL } else { wgpu::Backends::VULKAN });
    match asked {
        None => Ok(own),
        Some("vulkan") => Ok(vulkan),
        Some("metal") if cfg!(target_vendor = "apple") => Ok(wgpu::Backends::METAL),
        Some("dx12") if cfg!(windows) => Ok(wgpu::Backends::DX12),
        Some(b) => Err(format!("this build cannot draw by \"{b}\"; it has {}", if cfg!(target_vendor = "apple") { "metal and vulkan" } else if cfg!(windows) { "vulkan and dx12" } else { "vulkan" })),
    }
}
/// In which order they are tried for a window: Windows has two that are equally good, and a driver may have only one that works.
pub fn ways(asked: Option<&str>) -> Result<Vec<wgpu::Backends>, String> { Ok(if cfg!(windows) && asked.is_none() { vec![wgpu::Backends::VULKAN, wgpu::Backends::DX12] } else { vec![backends(asked)?] }) }
/// as a player may read it
pub fn name(b: wgpu::Backends) -> &'static str { if b == wgpu::Backends::VULKAN { "Vulkan" } else if b == wgpu::Backends::DX12 { "Direct3D 12" } else { "Metal" } }
/// Writes down every card and driver that one way finds, for whoever has to find out from afar why a game does not start.
pub fn list(i: &wgpu::Instance, b: wgpu::Backends) {
    let all = pollster::block_on(i.enumerate_adapters(b));
    if all.is_empty() { println!("by {}: no card and no driver", name(b)) }
    for a in all { let i = a.get_info(); println!("by {}: {} ({:?}), driver {} {}, maker {:#06x}, card {:#06x}", name(b), i.name, i.device_type, i.driver, i.driver_info, i.vendor, i.device) }
}
pub fn instance(backends: wgpu::Backends) -> wgpu::Instance { wgpu::Instance::new(wgpu::InstanceDescriptor { backends, ..wgpu::InstanceDescriptor::new_without_display_handle_from_env() }) }
/// whether the card was opened with what rays need; or why not, although somebody asked
pub type Can = Result<bool, String>;
/// `traced`: with what the ray tracer needs. It has that, or nobody asked, or why it has not; then the card draws as usual.
pub fn open(instance: wgpu::Instance, surface: Option<&wgpu::Surface>, traced: bool) -> Result<(Gpu, Can), String> {
    if !traced { println!("rays: off, nobody asked for them (--rays medium, or \"rays\" in the settings)"); return Ok((pollster::block_on(Gpu::open(instance, surface))?, Ok(false))) }
    let mut can = Ok(());
    let again = instance.clone();
    let gpu = pollster::block_on(Gpu::open_with(instance, surface, |a| piedmont_rays::able(a).map_err(|e| can = Err(e)).ok()));
    match (gpu, can) {
        (Ok(g), Ok(())) => Ok((g, Ok(true))),
        (Ok(g), Err(e)) => { println!("rays: off: {e}"); Ok((g, Err(e))) }
        // (a driver may say it can and then not)
        (Err(e), _) => { let e = format!("the card could not be opened with them: {e}"); println!("rays: off, for {e}; the usual renderer draws"); Ok((pollster::block_on(Gpu::open(again, surface))?, Err(e))) }
    }
}
/// the scene, and who draws it
pub fn scene(g: &Gpu, format: wgpu::TextureFormat, can: &Can, knobs: &Rc<RefCell<Knobs>>) -> Scene {
    let mut s = plain(g, format, can);
    if *can == Ok(true) && knobs.borrow().on { traced(g, &mut s, knobs, None) }
    s
}
/// the scene by the usual renderer, whatever else is asked for
pub fn plain(g: &Gpu, format: wgpu::TextureFormat, can: &Can) -> Scene {
    let mut s = Scene::new(g, format, &piedmont_view::stuff());
    s.refused = can.as_ref().err().cloned();
    s
}
/// A scene that nothing was done with yet, which may go from the thread that made it to the one that draws.
struct Fresh(Scene);
// SAFETY: all that a scene holds may go to another thread but its tracer, which shares its numbers with whoever made it, and `making` sends none that has one
unsafe impl Send for Fresh {}
/// The usual renderer's programs take a card seconds to make the first time: they are made beside the thread that hears the window.
pub struct Making(std::thread::JoinHandle<Fresh>);
pub fn making(g: &Gpu, format: wgpu::TextureFormat, can: &Can) -> Making {
    let (g, can) = (Gpu { instance: g.instance.clone(), adapter: g.adapter.clone(), device: g.device.clone(), queue: g.queue.clone() }, can.clone());
    Making(std::thread::spawn(move || { let s = plain(&g, format, &can); assert!(s.tracer.is_none()); Fresh(s) }))
}
impl Making {
    pub fn done(&self) -> bool { self.0.is_finished() }
    pub fn take(self) -> Result<Scene, String> { self.0.join().map(|s| s.0).map_err(|_| "The graphics card could not prepare the game's pictures.".into()) }
}
/// Bytes the card has for itself, or a machine whose card has none of its own. None: nobody tells
#[cfg(target_vendor = "apple")]
fn has(_: &wgpu::Adapter) -> Option<u64> { let o = std::process::Command::new("/usr/sbin/sysctl").args(["-n", "hw.memsize"]).output().ok()?; String::from_utf8_lossy(&o.stdout).trim().parse().ok() }
#[cfg(not(target_vendor = "apple"))]
fn has(a: &wgpu::Adapter) -> Option<u64> {
    // SAFETY: a question; nothing of the driver's is kept or changed
    unsafe {
        let v = a.as_hal::<wgpu::hal::api::Vulkan>()?;
        let m = v.shared_instance().raw_instance().get_physical_device_memory_properties(v.raw_physical_device());
        // (1: it is the card's own)
        m.memory_heaps[..m.memory_heap_count as usize].iter().filter(|h| h.flags.as_raw() & 1 != 0).map(|h| h.size).max()
    }
}
/// Rays draw it from now on, before it has any piece. `does`: their programs, if they are ready
pub fn traced(g: &Gpu, s: &mut Scene, knobs: &Rc<RefCell<Knobs>>, does: Option<Programs>) {
    let (stuff, memory) = (piedmont_view::stuff(), std::env::var("PIEDMONT_CARD_MB").ok().and_then(|m| m.parse().ok()).map(|m: u64| m * 1_000_000).or_else(|| has(&g.adapter)));
    println!("rays: {}", memory.map_or("nobody tells how much memory the card has".into(), |m| format!("the card has {} MB", m / 1_000_000)));
    match piedmont_rays::careful(g, || Rays::new(g, &stuff.shapes, knobs.clone(), does).with(memory)) {
        Ok(r) => { println!("rays: on, by {}, quality {}", g.adapter.get_info().name, knobs.borrow().named().unwrap_or("of its own")); s.tracer = Some(Box::new(r)) }
        Err(e) => { println!("rays: off, for the card refused what they need: {e}; the usual renderer draws"); s.refused = Some(e) }
    }
}
/// stays until the card has done what it was given
pub fn finish(g: &Gpu) -> Result<(), String> { g.device.poll(wgpu::PollType::wait_indefinitely()).map(|_| ()).map_err(|e| e.to_string()) }
/// a canvas as a PNG
pub fn shot(g: &Gpu, t: &wgpu::Texture, out: &Path) -> Result<(), String> {
    let copy = g.copy(t, |_| ());
    finish(g)?;
    let rgb = copy.rgb()?;
    let mut png = png::Encoder::new(BufWriter::new(std::fs::File::create(out).map_err(|e| format!("{}: {e}", out.display()))?), copy.size[0], copy.size[1]);
    png.set_color(png::ColorType::Rgb);
    png.set_depth(png::BitDepth::Eight);
    png.write_header().and_then(|mut p| p.write_image_data(&rgb)).map_err(|e| e.to_string())
}
