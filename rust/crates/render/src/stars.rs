//! What stands in the night's sky behind the clouds: the real stars and the Milky Way (shaders/stars.wgsl). Light is only
//! added, where nothing solid was drawn, in the pass that draws the sky; by day nothing is, unless the eye is high enough that they show.
use crate::{data::{bytes, Band, Level, Night, Star}, kit::{entry, levels, picture, How, Kit}, Gpu};
use wgpu::{util::DeviceExt, ShaderStages};

piedmont_tune::knobs! {
    /// what stands in the sky at night
    pub struct Shine "stars", "Stars" in "night" {
        stars: "Stars and Milky Way", "x", [0.0, 5.0, 0.1], 1.0, "Brightness, after what haze and city lights leave of them.";
    }
}
pub struct Stars { pub shine: Shine, points: wgpu::RenderPipeline, band: wgpu::RenderPipeline, layout: wgpu::BindGroupLayout, told: wgpu::Buffer, group: wgpu::BindGroup, rows: wgpu::Buffer, /** how bright each is, the brightest first */ mags: Vec<f32>, /** the Milky Way's light and its colour */ plate: Option<[wgpu::TextureView; 2]>, weight: u64, /** how many are drawn, and whether the Milky Way is */ now: (u32, bool), wants: bool }
impl Stars {
    pub fn new(g: &Gpu, k: &Kit, all: &[Star]) -> Self {
        let d = &g.device;
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some("stars"), entries: &[entry(0, ShaderStages::VERTEX_FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }), entry(1, ShaderStages::FRAGMENT, picture()), entry(2, ShaderStages::FRAGMENT, picture())] });
        let told = d.create_buffer(&wgpu::BufferDescriptor { label: Some("stars"), size: 64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let none = [0; 2].map(|_| levels(d, &g.queue, "no milky way", &[], wgpu::TextureFormat::Rgba8Unorm, [0; 4]));
        let row = wgpu::vertex_attr_array![0 => Float32x4, 1 => Unorm8x4];
        let how = How { own: Some(&layout), behind: true, adds: true, ..Default::default() };
        // (a buffer of nothing is no buffer)
        let one = [Star { at: [0.0; 3], mag: 99.0, own: [0; 4] }];
        let rows = d.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("stars"), contents: bytes(if all.is_empty() { &one } else { all }), usage: wgpu::BufferUsages::VERTEX });
        Stars {
            shine: Shine::default(),
            points: k.pipeline(d, "stars.wgsl", How { buffers: &[Some(wgpu::VertexBufferLayout { array_stride: 20, step_mode: wgpu::VertexStepMode::Instance, attributes: &row })], ..how }),
            band: k.pipeline(d, "stars.wgsl", How { flags: &["BAND"], ..how }),
            group: group(d, &layout, &told, &none), layout, told, weight: rows.size(), rows, mags: all.iter().map(|s| s.mag).collect(), plate: None, now: (0, false), wants: false,
        }
    }
    /// with the Milky Way another has
    pub fn like(mut self, g: &Gpu, o: &Self) -> Self { self.shine = o.shine; if let Some(p) = &o.plate { self.group = group(&g.device, &self.layout, &self.told, p); (self.plate, self.weight) = (Some(p.clone()), o.weight) } self }
    pub fn weight(&self) -> u64 { self.weight }
    /// is the Milky Way to be seen, and not here yet?
    pub fn wants(&self) -> bool { self.wants && self.plate.is_none() }
    pub fn unroll(&mut self, g: &Gpu, b: &Band) {
        let size = wgpu::Extent3d { width: b.size[0], height: b.size[1], depth_or_array_layers: 1 };
        let t = crate::kit::texture(&g.device, "milky way", b.size, wgpu::TextureFormat::R8Unorm, wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, 1);
        g.queue.write_texture(t.as_image_copy(), &b.light, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(b.size[0]), rows_per_image: None }, size);
        let hue = levels(&g.device, &g.queue, "milky way's colour", &[Level { size: b.hue_size, rgba: b.hue.clone() }], wgpu::TextureFormat::Rgba8Unorm, [0; 4]);
        let p = [t.create_view(&Default::default()), hue];
        self.group = group(&g.device, &self.layout, &self.told, &p);
        self.weight += (b.light.len() + b.hue.len()) as u64;
        self.plate = Some(p);
    }
    /// `high`: how many dots the picture is
    pub fn aim(&mut self, g: &Gpu, n: Option<&Night>, high: u32) {
        (self.now, self.wants) = ((0, false), false);
        let Some(n) = n else { return };
        self.wants = n.band > 0.001;
        self.now = (self.mags.partition_point(|m| *m < n.faintest) as u32, self.wants && self.plate.is_some());
        let [a, b, c] = n.turn;
        // (a star is about as many dots wide whatever the picture's size)
        let wide = (high as f32 / 900.0).max(1.0);
        g.queue.write_buffer(&self.told, 0, bytes(&[[a[0], a[1], a[2], n.faintest], [b[0], b[1], b[2], n.stars * self.shine.stars as f32], [c[0], c[1], c[2], n.band * self.shine.stars as f32], [n.dip, n.air, wide, n.halo]]));
    }
    /// how many triangles, and draws
    pub fn draw(&self, r: &mut wgpu::RenderPass) -> [u32; 2] {
        let (n, band) = self.now;
        if n > 0 || band { r.set_bind_group(1, &self.group, &[]) }
        if band { r.set_pipeline(&self.band); r.draw(0..3, 0..1) }
        if n > 0 { r.set_pipeline(&self.points); r.set_vertex_buffer(0, self.rows.slice(..)); r.draw(0..6, 0..n) }
        [n * 2 + u32::from(band), u32::from(n > 0) + u32::from(band)]
    }
}
fn group(d: &wgpu::Device, layout: &wgpu::BindGroupLayout, told: &wgpu::Buffer, p: &[wgpu::TextureView; 2]) -> wgpu::BindGroup {
    let view = |binding, v| wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(v) };
    d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("stars"), layout, entries: &[wgpu::BindGroupEntry { binding: 0, resource: told.as_entire_binding() }, view(1, &p[0]), view(2, &p[1])] })
}
