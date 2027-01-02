//! The renderer, the same in a window and in a page: a device, something to draw on and plain scene data come in. It
//! knows no window, file, thread or clock, and nothing of the game.
mod air;
mod bolt;
mod chart;
mod clouds;
mod data;
mod eyes;
mod grove;
mod kit;
mod lights;
mod meadow;
mod portrait;
mod post;
mod puffs;
mod veils;
mod scene;
mod shade;
mod slate;
mod stars;
mod swell;
mod round;
mod things;
mod timer;
pub mod wgsl;
pub use air::{Airframe, Flown, Rivet, Traffic};
pub use chart::{Chart, Ink, Look, Mesh, Patch, Sheet, Stroke, RUNS};
pub use clouds::STORM;
pub use data::{Band, Night, Star};
pub use data::{Foot, Wash, Washes, Part, far_cut, far_idx, far_rim, way, Block, Bud, Clouds, Corner, Eye, Form, Grown, House, Lamp, Level, Light, Line, Noise, Photo, Piece, Plant, Point, Puff, Veil, Letters, Rect, Shapes, Sky, Sprig, Storm, Stuff, Thing, Tree, Wave, Way, Weather, Shore, Swell, DARK, OFF, QUADS, ROUND};
pub use portrait::{Floor, Sitter, CELLS};
pub use round::{Sees, Wet};
/// how many piers the water goes round
pub const PIERS: usize = 16;
pub use scene::{clip, inner::{Inner, Leaf}, traced::{Seen, Tracer}, view::{Pane, View}, Scene, Shot, DRY, LOW, SPREAD};
pub use slate::Slate;
pub use timer::Timer;
pub use wgpu;

pub const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Bgra8UnormSrgb;
/// what light is counted in until it is developed
pub const HDR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
pub const SAMPLES: u32 = 4;

pub struct Gpu { pub instance: wgpu::Instance, pub adapter: wgpu::Adapter, pub device: wgpu::Device, pub queue: wgpu::Queue }
impl Gpu {
    /// The device has WebGPU's default limits everywhere, so that what draws here draws in every browser; a card that
    /// can do more is not told so. It counts its own time where it can, and
    /// takes photographs in blocks where it can: they are an eighth as large.
    pub async fn open(instance: wgpu::Instance, surface: Option<&wgpu::Surface<'_>>) -> Result<Self, String> { Self::open_with(instance, surface, |_| None).await }
    /// The same, with what `more` asks for of the card that was found: features beyond the usual ones, and limits in the place of WebGPU's. Nobody but the ray tracer asks.
    pub async fn open_with(instance: wgpu::Instance, surface: Option<&wgpu::Surface<'_>>, more: impl FnOnce(&wgpu::Adapter) -> Option<(wgpu::Features, wgpu::Limits)>) -> Result<Self, String> {
        let options = wgpu::RequestAdapterOptions { power_preference: wgpu::PowerPreference::HighPerformance, compatible_surface: surface, ..Default::default() };
        let adapter = instance.request_adapter(&options).await.map_err(|e| format!("no graphics driver this can use: {e}"))?;
        let mut what = wgpu::DeviceDescriptor { label: Some("piedmont"), required_limits: wgpu::Limits::default(), required_features: adapter.features() & (wgpu::Features::TIMESTAMP_QUERY | wgpu::Features::TEXTURE_COMPRESSION_ETC2 | wgpu::Features::TEXTURE_COMPRESSION_BC), ..Default::default() };
        if let Some((features, limits)) = more(&adapter) {
            what.required_features |= features;
            what.required_limits = limits;
            // SAFETY: wgpu asks whoever turns on what it calls experimental to know that there may be mistakes in it. It is only turned on for a player who asked for ray tracing.
            what.experimental_features = unsafe { wgpu::ExperimentalFeatures::enabled() };
        }
        let (device, queue) = adapter.request_device(&what).await.map_err(|e| e.to_string())?;
        Ok(Gpu { instance, adapter, device, queue })
    }
    pub fn form(&self) -> Form { let f = self.device.features(); if f.contains(wgpu::Features::TEXTURE_COMPRESSION_ETC2) { Form::Etc } else if f.contains(wgpu::Features::TEXTURE_COMPRESSION_BC) { Form::Bc } else { Form::Dots } }
    pub fn say(&self) -> String {
        let i = self.adapter.get_info();
        format!("{:?}, {}, {} {}: {}", i.backend, i.name, i.driver, i.driver_info, if i.device_type == wgpu::DeviceType::Cpu { "a SOFTWARE driver, so its frame times say nothing about a graphics card" } else { "a graphics card" })
    }
    /// how wide and high a picture can be
    pub fn most(&self) -> u32 { self.device.limits().max_texture_dimension_2d }
    /// something to draw on that can be read back
    pub fn canvas(&self, size: [u32; 2]) -> wgpu::Texture {
        self.device.create_texture(&wgpu::TextureDescriptor { label: Some("canvas"), size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: COLOR, usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC, view_formats: &[], texture_binding_view_dimension: None })
    }
    /// a copy of a canvas on its way back; `Copy::rgb` once `done` was called
    pub fn copy(&self, t: &wgpu::Texture, done: impl FnOnce(bool) + wgpu::WasmNotSend + 'static) -> Copy {
        let size = [t.width(), t.height()];
        let line = (size[0] * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let back = self.device.create_buffer(&wgpu::BufferDescriptor { label: Some("copy"), size: u64::from(line * size[1]), usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false });
        let mut e = self.device.create_command_encoder(&Default::default());
        e.copy_texture_to_buffer(t.as_image_copy(), wgpu::TexelCopyBufferInfo { buffer: &back, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(line), rows_per_image: None } }, t.size());
        self.queue.submit([e.finish()]);
        back.slice(..).map_async(wgpu::MapMode::Read, move |r| done(r.is_ok()));
        Copy { back, line, size, red: if matches!(t.format(), wgpu::TextureFormat::Rgba8Unorm | wgpu::TextureFormat::Rgba8UnormSrgb) { 0 } else { 2 } }
    }
}
pub struct Copy { back: wgpu::Buffer, line: u32, pub size: [u32; 2], /** which of a dot's bytes is red: a window may have them the other way round */ red: usize }
impl Copy {
    /// red, green and blue of each dot, from the top left
    pub fn rgb(&self) -> Result<Vec<u8>, String> {
        let data = self.back.slice(..).get_mapped_range().map_err(|e| format!("{e:?}"))?;
        Ok(data.chunks(self.line as usize).flat_map(|l| l[..(self.size[0] * 4) as usize].chunks(4).flat_map(|p| [p[self.red], p[1], p[2 - self.red]])).collect())
    }
}
