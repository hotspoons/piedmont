//! One picture of the map and its traffic, off the screen, by whatever Vulkan (or Metal, or D3D12) there is.
use crate::map::{Map, Tile};
use rayon::prelude::*;
use std::{io::BufWriter, path::Path, time::Instant};
use wgpu::util::DeviceExt;

pub struct View { pub eye: [f32; 3], pub look: [f32; 3], pub size: [u32; 2] }

fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn unit(a: [f32; 3]) -> [f32; 3] { let l = dot(a, a).sqrt(); a.map(|v| v / l) }
/// columns; the far plane at infinity and depth 1 at the near one, as the web build's reversed depth
fn camera(v: &View) -> [f32; 16] {
    let (z, near) = (unit(sub(v.eye, v.look)), 0.5);
    let x = unit(cross([0.0, 1.0, 0.0], z));
    let y = cross(z, x);
    let f = 1.0 / (55f32.to_radians() / 2.0).tan();
    let (fx, t) = (f * v.size[1] as f32 / v.size[0] as f32, [-dot(x, v.eye), -dot(y, v.eye), -dot(z, v.eye)]);
    let col = |i: usize| [fx * x[i], f * y[i], 0.0, -z[i]];
    let mut m = [0.0; 16];
    for i in 0..3 { m[i * 4..i * 4 + 4].copy_from_slice(&col(i)) }
    m[12..].copy_from_slice(&[fx * t[0], f * t[1], near, -t[2]]);
    m
}
fn bytes<T: Copy>(v: &[T]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), core::mem::size_of_val(v)) } }

pub fn draw(map: &Map, tiles: &[Tile], cars: &[f32], view: &View, out: &Path) -> Result<(), String> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle_from_env());
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions { power_preference: wgpu::PowerPreference::HighPerformance, ..Default::default() })).map_err(|e| e.to_string())?;
    let i = adapter.get_info();
    println!("{:?}, {}, {} {}: {}", i.backend, i.name, i.driver, i.driver_info, if i.device_type == wgpu::DeviceType::Cpu { "a SOFTWARE driver, so the times below are the processor's" } else { "a graphics card" });
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor { required_limits: adapter.limits(), ..Default::default() })).map_err(|e| e.to_string())?;

    // photos are read and unpacked on every thread, and go up on this one
    let from = Instant::now();
    let photos: Vec<_> = map.list.par_iter().map(|e| image::ImageReader::open(&e.photo).ok().and_then(|r| r.decode().ok()).map(|p| p.to_rgba8())).collect();
    println!("{} photos unpacked in {:.0} ms", photos.iter().flatten().count(), from.elapsed().as_secs_f64() * 1000.0);

    let from = Instant::now();
    let shader = device.create_shader_module(wgpu::include_wgsl!("scene.wgsl"));
    let buffer = |b: &[u8], usage| device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: b, usage });
    let sun = unit([0.5, 0.65, 0.4]);
    let mut eye = camera(view).to_vec();
    eye.extend([view.eye[0], view.eye[1], view.eye[2], 1.0, sun[0], sun[1], sun[2], 0.0]);
    let eye = buffer(bytes(&eye), wgpu::BufferUsages::UNIFORM);
    let sampler = device.create_sampler(&wgpu::SamplerDescriptor { mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, ..Default::default() });
    let (color, depth) = (wgpu::TextureFormat::Rgba8UnormSrgb, wgpu::TextureFormat::Depth32Float);

    let pipeline = |vs: &str, fs: &str, layout: &wgpu::PipelineLayout, buffers: &[Option<wgpu::VertexBufferLayout>]| device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(vs), layout: Some(layout), multiview_mask: None, cache: None,
        vertex: wgpu::VertexState { module: &shader, entry_point: Some(vs), compilation_options: Default::default(), buffers },
        primitive: Default::default(),
        depth_stencil: Some(wgpu::DepthStencilState { format: depth, depth_write_enabled: Some(true), depth_compare: Some(wgpu::CompareFunction::Greater), stencil: Default::default(), bias: Default::default() }),
        multisample: wgpu::MultisampleState { count: 4, ..Default::default() },
        fragment: Some(wgpu::FragmentState { module: &shader, entry_point: Some(fs), compilation_options: Default::default(), targets: &[Some(color.into())] }),
    });
    let entry = |binding, visibility, ty| wgpu::BindGroupLayoutEntry { binding, visibility, ty, count: None };
    let common = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &[
        entry(0, wgpu::ShaderStages::VERTEX_FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }),
        entry(1, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
    ] });
    let own = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &[
        entry(0, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }),
    ] });
    let layout = |groups: &[Option<&wgpu::BindGroupLayout>]| device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: groups, immediate_size: 0 });
    let (p, n, u) = (wgpu::vertex_attr_array![0 => Float32x3], wgpu::vertex_attr_array![1 => Float32x3], wgpu::vertex_attr_array![2 => Float32x2]);
    let vertex = |stride, attributes| Some(wgpu::VertexBufferLayout { array_stride: stride, step_mode: wgpu::VertexStepMode::Vertex, attributes });
    let ground = pipeline("ground", "earth", &layout(&[Some(&common), Some(&own)]), &[vertex(12, &p), vertex(12, &n), vertex(8, &u)]);
    let rows = wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4];
    let car = pipeline("car", "paint", &layout(&[Some(&common)]), &[Some(wgpu::VertexBufferLayout { array_stride: 64, step_mode: wgpu::VertexStepMode::Instance, attributes: &rows })]);

    let texture = |size: [u32; 2], format, usage, samples| device.create_texture(&wgpu::TextureDescriptor { label: None, size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: samples, dimension: wgpu::TextureDimension::D2, format, usage, view_formats: &[], texture_binding_view_dimension: None });
    let seen = |t: &wgpu::Texture| t.create_view(&Default::default());
    let common = device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &common, entries: &[wgpu::BindGroupEntry { binding: 0, resource: eye.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&sampler) }] });
    let grass = image::RgbaImage::from_pixel(1, 1, image::Rgba([96, 112, 72, 255]));
    let up: Vec<_> = tiles.iter().zip(&photos).map(|(t, photo)| {
        let img = photo.as_ref().unwrap_or(&grass);
        let tex = device.create_texture_with_data(&queue, &wgpu::TextureDescriptor { label: None, size: wgpu::Extent3d { width: img.width(), height: img.height(), depth_or_array_layers: 1 }, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: wgpu::TextureFormat::Rgba8UnormSrgb, usage: wgpu::TextureUsages::TEXTURE_BINDING, view_formats: &[], texture_binding_view_dimension: None }, Default::default(), img);
        let g = &t.grid;
        let v = wgpu::BufferUsages::VERTEX;
        (buffer(bytes(&g.pos), v), buffer(bytes(&g.norm), v), buffer(bytes(&g.uv), v), buffer(bytes(&g.idx), wgpu::BufferUsages::INDEX), g.idx.len() as u32,
            device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &own, entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&seen(&tex)) }] }))
    }).collect();
    let cars_at = buffer(bytes(cars), wgpu::BufferUsages::VERTEX);
    println!("pipelines made and everything sent up in {:.0} ms", from.elapsed().as_secs_f64() * 1000.0);

    use wgpu::TextureUsages as U;
    let [w, h] = view.size;
    let (many, one, deep) = (texture(view.size, color, U::RENDER_ATTACHMENT, 4), texture(view.size, color, U::RENDER_ATTACHMENT | U::COPY_SRC, 1), texture(view.size, depth, U::RENDER_ATTACHMENT, 4));
    let line = (w * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
    let back = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: u64::from(line * h), usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false });
    let mut took = vec![];
    for turn in 0..6 {
        let from = Instant::now();
        let mut e = device.create_command_encoder(&Default::default());
        {
            let mut r = e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None, timestamp_writes: None, occlusion_query_set: None, multiview_mask: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &seen(&many), depth_slice: None, resolve_target: Some(&seen(&one)), ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color { r: 0.60, g: 0.72, b: 0.86, a: 1.0 }), store: wgpu::StoreOp::Discard } })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment { view: &seen(&deep), depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(0.0), store: wgpu::StoreOp::Discard }), stencil_ops: None }),
            });
            r.set_bind_group(0, &common, &[]);
            r.set_pipeline(&ground);
            for (p, n, u, i, count, photo) in &up {
                r.set_bind_group(1, photo, &[]);
                for (k, b) in [p, n, u].into_iter().enumerate() { r.set_vertex_buffer(k as u32, b.slice(..)) }
                r.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32);
                r.draw_indexed(0..*count, 0, 0..1);
            }
            r.set_pipeline(&car);
            r.set_vertex_buffer(0, cars_at.slice(..));
            r.draw(0..36, 0..(cars.len() / 16) as u32);
        }
        if turn == 5 { e.copy_texture_to_buffer(one.as_image_copy(), wgpu::TexelCopyBufferInfo { buffer: &back, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(line), rows_per_image: None } }, one.size()) }
        queue.submit([e.finish()]);
        device.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| e.to_string())?;
        if turn < 5 { took.push(from.elapsed().as_secs_f64() * 1000.0) }
    }
    took.sort_by(f64::total_cmp);
    println!("{} tiles, {} triangles and {} cars at {w}×{h}, 4 samples: {:.1} ms a frame ({:.1} to {:.1})", up.len(), up.iter().map(|u| u.4 / 3).sum::<u32>(), cars.len() / 16, took[2], took[0], took[4]);

    back.slice(..).map_async(wgpu::MapMode::Read, |r| r.expect("mapped"));
    device.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| e.to_string())?;
    let data = back.slice(..).get_mapped_range().map_err(|e| format!("{e:?}"))?;
    let flat: Vec<u8> = data.chunks(line as usize).flat_map(|l| l[..(w * 4) as usize].iter().copied()).collect();
    let mut png = png::Encoder::new(BufWriter::new(std::fs::File::create(out).map_err(|e| e.to_string())?), w, h);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    png.write_header().and_then(|mut p| p.write_image_data(&flat)).map_err(|e| e.to_string())
}
