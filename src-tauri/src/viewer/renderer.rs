use super::{
    decode::Image,
    viewport::{Area, Frame},
};
use std::collections::VecDeque;
use wgpu::{util::DeviceExt, TextureFormat};

const FORMAT: TextureFormat = TextureFormat::Bgra8Unorm;
const EDGE: u32 = 1024;
const BORDER: u32 = 8;
const TILE_BUDGET: usize = 336 * 1024 * 1024;
const UPLOAD_BATCH: usize = 4;

#[derive(Debug)]
struct Block {
    origin: [u32; 2],
    size: [u32; 2],
    rect: [f32; 4],
    uv: [f32; 4],
}

fn extent([width, height]: [u32; 2]) -> wgpu::Extent3d {
    wgpu::Extent3d {
        width,
        height,
        depth_or_array_layers: 1,
    }
}

// The same source edge produces the same destination vertex on both tiles.
// Pad the tile to cover the downsampling filter across every interior edge.
fn visible([w, h]: [u32; 2], a: Area, f: Frame) -> Vec<Block> {
    let sx = f.width / w as f64;
    let sy = f.height / h as f64;
    let x = |col: u32| {
        (((f.left + a.x + sx * col as f64) * a.density) / (a.window_width * a.density).round())
            as f32
    };
    let y = |row: u32| {
        (((f.top + a.y + sy * row as f64) * a.density) / (a.window_height * a.density).round())
            as f32
    };
    let mut blocks = Vec::new();
    for top in (0..h).step_by(EDGE as usize) {
        let bottom = (top + EDGE).min(h);
        if f.top + sy * top as f64 >= a.height || f.top + sy * bottom as f64 <= 0. {
            continue;
        }
        for left in (0..w).step_by(EDGE as usize) {
            let right = (left + EDGE).min(w);
            if f.left + sx * left as f64 >= a.width || f.left + sx * right as f64 <= 0. {
                continue;
            }
            let u = left.saturating_sub(BORDER);
            let v = top.saturating_sub(BORDER);
            let width = (right + BORDER).min(w) - u;
            let height = (bottom + BORDER).min(h) - v;
            blocks.push(Block {
                origin: [u, v],
                size: [width, height],
                rect: [x(left), y(top), x(right), y(bottom)],
                uv: [
                    (left - u) as f32 / width as f32,
                    (top - v) as f32 / height as f32,
                    (right - u) as f32 / width as f32,
                    (bottom - v) as f32 / height as f32,
                ],
            });
        }
    }
    blocks
}

struct Tile {
    version: String,
    origin: [u32; 2],
    bytes: usize,
    binding: wgpu::BindGroup,
}

struct Gpu {
    instance: wgpu::Instance,
    adapter: wgpu::Adapter,
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    tiles: VecDeque<Tile>,
    used: usize,
}

impl Gpu {
    fn new() -> Option<Self> {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: wgpu::Backends::METAL | wgpu::Backends::DX12,
            ..Default::default()
        });
        let (adapter, device, queue) = tauri::async_runtime::block_on(async {
            let adapter = instance.request_adapter(&Default::default()).await.ok()?;
            let (device, queue) = adapter
                .request_device(&wgpu::DeviceDescriptor {
                    required_limits: wgpu::Limits::default().using_resolution(adapter.limits()),
                    ..Default::default()
                })
                .await
                .ok()?;
            Some((adapter, device, queue))
        })?;
        let shader = device.create_shader_module(wgpu::include_wgsl!("photo.wgsl"));
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Mpic photo"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vertex"),
                compilation_options: Default::default(),
                buffers: &[wgpu::VertexBufferLayout {
                    array_stride: 32,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![0=>Float32x4,1=>Float32x4],
                }],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            multisample: Default::default(),
            depth_stencil: None,
            multiview: None,
            cache: None,
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fragment"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: FORMAT,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Some(Self {
            instance,
            adapter,
            device,
            queue,
            pipeline,
            sampler,
            tiles: VecDeque::new(),
            used: 0,
        })
    }

    fn upload(&self, image: &Image, b: &Block) -> wgpu::BindGroup {
        let size = extent(b.size);
        let texture = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Mpic tile"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let stride = image.size[0] * 4;
        self.queue.write_texture(
            texture.as_image_copy(),
            &image.rgba,
            wgpu::TexelCopyBufferLayout {
                offset: u64::from(b.origin[1] * stride + b.origin[0] * 4),
                bytes_per_row: Some(stride),
                rows_per_image: None,
            },
            size,
        );
        self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &texture.create_view(&Default::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ],
        })
    }

    fn prepare(&mut self, key: &str, image: &Image, blocks: &[Block]) -> bool {
        let mut added = 0;
        for b in blocks {
            if let Some(pos) = self
                .tiles
                .iter()
                .position(|t| t.version == key && t.origin == b.origin)
            {
                let tile = self.tiles.remove(pos).unwrap();
                self.tiles.push_back(tile);
                continue;
            }
            if added >= UPLOAD_BATCH {
                self.queue.submit([]);
                return false;
            }
            let bytes = (b.size[0] * b.size[1] * 4) as usize;
            while self.used + bytes > TILE_BUDGET {
                self.used -= self.tiles.pop_front().unwrap().bytes;
            }
            let binding = self.upload(image, b);
            self.used += bytes;
            self.tiles.push_back(Tile {
                version: key.into(),
                origin: b.origin,
                bytes,
                binding,
            });
            added += 1;
        }
        true
    }

    fn draw(&self, key: &str, blocks: &[Block], area: Area, target: &wgpu::TextureView) {
        let vertices: Vec<_> = blocks.iter().map(|b| [b.rect, b.uv]).collect();
        let buffer = self
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: None,
                contents: bytemuck::cast_slice(&vertices),
                usage: wgpu::BufferUsages::VERTEX,
            });
        let mut cmd = self.device.create_command_encoder(&Default::default());
        let bg = if area.light { 250. / 255. } else { 24. / 255. };
        let px = |x: f64| (x * area.density).round() as u32;
        let left = px(area.x);
        let top = px(area.y);
        let right = px(area.x + area.width).min(px(area.window_width));
        let bottom = px(area.y + area.height).min(px(area.window_height));
        {
            let mut pass = cmd.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: bg,
                            g: bg,
                            b: bg,
                            a: 1.,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            if right > left && bottom > top {
                pass.set_scissor_rect(left, top, right - left, bottom - top);
                pass.set_pipeline(&self.pipeline);
                pass.set_vertex_buffer(0, buffer.slice(..));
                for (i, b) in blocks.iter().enumerate() {
                    let tile = self
                        .tiles
                        .iter()
                        .find(|t| t.version == key && t.origin == b.origin)
                        .unwrap();
                    pass.set_bind_group(0, &tile.binding, &[]);
                    pass.draw(0..4, i as u32..i as u32 + 1);
                }
            }
        }
        self.queue.submit([cmd.finish()]);
    }
}
use super::platform::Host;
use std::{collections::HashMap, thread::JoinHandle};
use tauri::WebviewWindow;

struct Target {
    surface: wgpu::Surface<'static>,
    host: Host,
    size: [u32; 2],
}

impl Target {
    fn configure(&mut self, gpu: &Gpu, size: [u32; 2]) -> Option<()> {
        let [width, height] = size;
        if width.min(height) == 0
            || width.max(height) > gpu.device.limits().max_texture_dimension_2d
        {
            return None;
        }
        if !self
            .surface
            .get_capabilities(&gpu.adapter)
            .formats
            .contains(&FORMAT)
        {
            return None;
        }
        let mut config = self
            .surface
            .get_default_config(&gpu.adapter, width, height)?;
        config.format = FORMAT;
        config.present_mode = wgpu::PresentMode::Fifo;
        self.surface.configure(&gpu.device, &config);
        if !self.host.commit() {
            return None;
        }
        self.size = size;
        Some(())
    }

    fn acquire(&mut self, gpu: &Gpu, area: Area) -> Option<wgpu::SurfaceTexture> {
        let size =
            [area.window_width, area.window_height].map(|p| (p * area.density).round() as u32);
        if self.size != size {
            self.configure(gpu, size)?
        }
        match self.surface.get_current_texture() {
            Ok(frame) => Some(frame),
            Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                self.configure(gpu, size)?;
                self.surface.get_current_texture().ok()
            }
            Err(_) => None,
        }
    }
}

#[derive(Default)]
pub struct Renderer {
    targets: HashMap<String, Target>,
    gpu: Option<Gpu>,
    warming: Option<JoinHandle<Option<Gpu>>>,
    disabled: bool,
}

impl Renderer {
    pub fn warm(&mut self) {
        if !self.disabled && self.gpu.is_none() && self.warming.is_none() {
            self.warming = Some(std::thread::spawn(Gpu::new));
        }
    }

    fn initializing(&mut self) -> bool {
        if let Some(job) = &self.warming {
            if !job.is_finished() {
                return true;
            }
            self.gpu = self
                .warming
                .take()
                .and_then(|job| job.join().ok().flatten());
            self.disabled = self.gpu.is_none();
        }
        false
    }

    pub fn destroy(&mut self, label: &str) {
        self.targets.remove(label);
        if self.targets.is_empty() {
            if let Some(gpu) = self.gpu.as_mut() {
                gpu.tiles.clear();
                gpu.used = 0;
            }
        }
    }

    // Some(false) means more tiles are being uploaded. The preview stays on
    // screen until a complete frame for the latest viewport has been submitted.
    pub fn paint(
        &mut self,
        window: &WebviewWindow,
        key: &str,
        image: &Image,
        area: Area,
        frame: Frame,
        authorized: impl FnOnce() -> bool,
    ) -> Option<bool> {
        if self.initializing() {
            return Some(false);
        }
        let gpu = self.gpu.as_mut()?;
        let blocks = visible(image.size, area, frame);
        if blocks.is_empty() {
            return None;
        }
        if !gpu.prepare(key, image, &blocks) {
            return Some(false);
        }
        let target = match self.targets.entry(window.label().to_string()) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => {
                let (host, surface) = Host::attach(window, &gpu.instance)?;
                entry.insert(Target {
                    surface,
                    host,
                    size: [0, 0],
                })
            }
        };
        let texture = target.acquire(gpu, area)?;
        gpu.draw(
            key,
            &blocks,
            area,
            &texture.texture.create_view(&Default::default()),
        );
        if !authorized() {
            return None;
        }
        texture.present();
        Some(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area() -> Area {
        Area {
            x: 1.,
            y: 1.,
            width: 4.,
            height: 2.,
            window_width: 6.,
            window_height: 4.,
            density: 1.,
            light: false,
        }
    }
    #[test]
    fn unavailable_device_exits_the_upload_loop() {
        let mut renderer = Renderer {
            warming: Some(std::thread::spawn(|| None)),
            ..Default::default()
        };
        while renderer
            .warming
            .as_ref()
            .is_some_and(|job| !job.is_finished())
        {
            std::thread::yield_now()
        }
        assert!(!renderer.initializing());
        assert!(renderer.gpu.is_none());
        renderer.warm();
        assert!(renderer.warming.is_none());
    }

    #[test]
    fn visible_blocks_have_gutters_and_skip_offscreen_pixels() {
        let frame = Frame {
            left: 2. - EDGE as f64,
            top: 0.,
            width: 6144.,
            height: 3000.,
        };
        let blocks = visible([6144, 3000], area(), frame);
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].origin, [0, 0]);
        assert_eq!(blocks[1].origin, [EDGE - BORDER, 0]);
        assert_eq!(blocks[0].size, [EDGE + BORDER, EDGE + BORDER]);
        assert_eq!(blocks[0].rect[2], blocks[1].rect[0]);
    }

    #[test]
    #[ignore = "requires a real Metal or DX12 adapter, creates no window"]
    fn offscreen_pixels() {
        let mut gpu = Gpu::new().expect("adapter");
        let target = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: extent([6, 4]),
            dimension: wgpu::TextureDimension::D2,
            format: FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            mip_level_count: 1,
            sample_count: 1,
            view_formats: &[],
        });
        let data = Image {
            size: [EDGE + 2, 2],
            rgba: (0..2 * (EDGE + 2))
                .flat_map(|i| {
                    if i % (EDGE + 2) < EDGE {
                        [255, 0, 0, 255]
                    } else {
                        [0, 0, 255, 255]
                    }
                })
                .collect(),
        };
        let frame = Frame {
            left: 2. - EDGE as f64,
            top: 0.,
            width: (EDGE + 2) as f64,
            height: 2.,
        };
        let blocks = visible(data.size, area(), frame);
        assert!(gpu.prepare("v1", &data, &blocks));
        gpu.draw(
            "v1",
            &blocks,
            area(),
            &target.create_view(&Default::default()),
        );
        let bytes = pixels(&gpu, &target);
        assert_eq!(
            &bytes[..16],
            &[24, 24, 24, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255]
        );

        // A 6:1 reduction of a repeating black-black-white-white-black-black pattern.
        let stripes = Image {
            size: [24, 12],
            rgba: (0..24 * 12)
                .flat_map(|i| {
                    let value = if matches!(i % 6, 2 | 3) { 255 } else { 0 };
                    [value, value, value, 255]
                })
                .collect(),
        };
        let blocks = visible(
            stripes.size,
            area(),
            Frame {
                width: 4.,
                height: 2.,
                left: 0.,
                top: 0.,
            },
        );
        assert!(gpu.prepare("v2", &stripes, &blocks));
        gpu.draw(
            "v2",
            &blocks,
            area(),
            &target.create_view(&Default::default()),
        );
        let bytes = pixels(&gpu, &target);
        for px in bytes[4..20].chunks_exact(4) {
            assert!(px[0].abs_diff(85) <= 1, "{px:?}");
        }
    }
    fn pixels(gpu: &Gpu, target: &wgpu::Texture) -> Vec<u8> {
        let row = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: u64::from(row * 4),
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut cmd = gpu.device.create_command_encoder(&Default::default());
        cmd.copy_texture_to_buffer(
            target.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(row),
                    rows_per_image: None,
                },
            },
            extent([6, 4]),
        );
        gpu.queue.submit([cmd.finish()]);
        buffer
            .slice(..)
            .map_async(wgpu::MapMode::Read, |r| r.unwrap());
        gpu.device
            .poll(wgpu::PollType::wait_indefinitely())
            .unwrap();
        let data = buffer.slice(..).get_mapped_range();
        data[row as usize..row as usize + 24].to_vec()
    }
}
