//! The graphics card, by whichever way it is reached, and a picture taken without a window.
use std::{io::BufWriter, path::Path};

pub const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Bgra8UnormSrgb;
pub const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
pub const SAMPLES: u32 = 4;

pub struct Gpu { pub instance: wgpu::Instance, pub adapter: wgpu::Adapter, pub device: wgpu::Device, pub queue: wgpu::Queue }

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
pub fn instance(backends: wgpu::Backends) -> wgpu::Instance { wgpu::Instance::new(wgpu::InstanceDescriptor { backends, ..wgpu::InstanceDescriptor::new_without_display_handle_from_env() }) }
impl Gpu {
    pub fn new(instance: wgpu::Instance, surface: Option<&wgpu::Surface>) -> Result<Self, String> {
        let options = wgpu::RequestAdapterOptions { power_preference: wgpu::PowerPreference::HighPerformance, compatible_surface: surface, ..Default::default() };
        let adapter = pollster::block_on(instance.request_adapter(&options)).map_err(|e| format!("no graphics driver this can use: {e}"))?;
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor { label: Some("piedmont"), required_limits: adapter.limits(), ..Default::default() })).map_err(|e| e.to_string())?;
        Ok(Gpu { instance, adapter, device, queue })
    }
    pub fn say(&self) -> String {
        let i = self.adapter.get_info();
        format!("{:?}, {}, {} {}: {}", i.backend, i.name, i.driver, i.driver_info, if i.device_type == wgpu::DeviceType::Cpu { "a SOFTWARE driver, so its frame times say nothing about a graphics card" } else { "a graphics card" })
    }
    /// something to draw on that can be read back
    pub fn canvas(&self, size: [u32; 2]) -> wgpu::Texture {
        self.device.create_texture(&wgpu::TextureDescriptor { label: Some("canvas"), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: COLOR, usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC, view_formats: &[], texture_binding_view_dimension: None })
    }
    pub fn finish(&self) -> Result<(), String> { self.device.poll(wgpu::PollType::wait_indefinitely()).map(|_| ()).map_err(|e| e.to_string()) }
    /// a canvas as a PNG
    pub fn shot(&self, t: &wgpu::Texture, out: &Path) -> Result<(), String> {
        let (w, h) = (t.width(), t.height());
        let line = (w * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let back = self.device.create_buffer(&wgpu::BufferDescriptor { label: None, size: u64::from(line * h), usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false });
        let mut e = self.device.create_command_encoder(&Default::default());
        e.copy_texture_to_buffer(t.as_image_copy(), wgpu::TexelCopyBufferInfo { buffer: &back, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(line), rows_per_image: None } }, t.size());
        self.queue.submit([e.finish()]);
        back.slice(..).map_async(wgpu::MapMode::Read, |r| r.expect("mapped"));
        self.finish()?;
        let data = back.slice(..).get_mapped_range().map_err(|e| format!("{e:?}"))?;
        // the picture is blue first, a PNG red first
        let flat: Vec<u8> = data.chunks(line as usize).flat_map(|l| l[..(w * 4) as usize].chunks(4).flat_map(|p| [p[2], p[1], p[0]])).collect();
        let mut png = png::Encoder::new(BufWriter::new(std::fs::File::create(out).map_err(|e| format!("{}: {e}", out.display()))?), w, h);
        png.set_color(png::ColorType::Rgb);
        png.set_depth(png::BitDepth::Eight);
        png.write_header().and_then(|mut p| p.write_image_data(&flat)).map_err(|e| e.to_string())
    }
}
