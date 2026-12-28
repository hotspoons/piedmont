//! The graphics card, by whichever way it is reached, and a picture taken without a window.
use piedmont_render::Gpu;
use std::{io::BufWriter, path::Path};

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
pub fn open(instance: wgpu::Instance, surface: Option<&wgpu::Surface>) -> Result<Gpu, String> { pollster::block_on(Gpu::open(instance, surface)) }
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
