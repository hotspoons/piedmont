//! Who looks: all that is another for every eye, and what must be kept of its last picture. The map, its meshes, the
//! photographs and the programs are the scene's, and there once however many look.
//! What is written anew for every picture and kept from none is the scene's too, though it is another for every eye: the
//! frame's numbers, the lamps, the lists of what is seen. That is right as long as every view has a submit of its own.
use super::Scene;
use crate::{clouds::Above, eyes::Eyes, kit::{Kit, Reads}, meadow::{Fields, Meadow}, post::Target, round::Round, shade::Boxes, timer::Timer, Gpu};
use std::any::Any;

/// The part of a surface that a view is laid on, in dots from its left and top. The view itself is drawn as large as this and from its own corner; only what is laid on the surface knows where that is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pane { pub origin: [u32; 2], pub size: [u32; 2] }
impl Pane {
    /// all of it
    pub fn whole(size: [u32; 2]) -> Pane { Pane { origin: [0; 2], size } }
}
/// One eye's own. `reads`: what the programs are given of it; `falling`: how rain finds the ground round here; `round`: what still water mirrors, once there was some; `kept`: whatever a `Tracer` keeps from one of its pictures to the next.
pub struct View { pub(super) shade: Boxes, pub(super) reads: Reads, pub(super) clouds: Above, pub(super) fields: Fields, pub(super) falling: wgpu::BindGroup, pub(super) round: Option<Round>, pub(super) target: Option<Target>, pub(super) timer: Option<Timer>, pub(super) kept: Option<Box<dyn Any + Send>>, pub(super) eyes: Eyes }
impl View {
    /// how often as bright the film has the next picture, because eyes got used to where they are
    pub fn eyes(&self) -> f32 { self.eyes.open() }
    /// bytes on the card by what they are for
    pub fn holds(&self) -> [(&'static str, u64); 6] {
        [("picture", self.target.as_ref().map_or(0, Target::weight)), ("shade", crate::shade::WEIGHT), ("clouds", self.clouds.weight()), ("ground", crate::meadow::FIELDS), ("water", self.round.as_ref().map_or(0, |_| crate::round::WEIGHT)), ("sky", crate::kit::TABLE)]
    }
    pub fn weight(&self) -> u64 { self.holds().iter().map(|h| h.1).sum() }
    /// what the card itself took for its pictures, as `Scene::took`, `last` and `parts` say it of the scene's own view
    pub fn took(&mut self) -> Option<Vec<f64>> { self.timer.as_mut().map(Timer::take) }
    pub fn last(&mut self) -> Option<[f32; 5]> { self.timer.as_mut().and_then(Timer::last) }
    pub fn parts(&self) -> Vec<(&'static str, [f32; 2])> { self.timer.as_ref().map_or(vec![], Timer::parts) }
}
/// the clouds of a view are drawn as large as its picture wants them
pub(super) fn sized(g: &Gpu, kit: &Kit, clouds: &crate::clouds::Clouding, v: &mut View, size: [u32; 2]) {
    if clouds.size(g, &mut v.clouds, size) { let [a, b, c, d] = v.clouds.seen(); kit.clouds(&g.device, &mut v.reads, [&a, &b, &c, &d]) }
}
impl Scene {
    /// Room for one more who looks at this scene. It remembers what it saw, so everybody keeps his own.
    pub fn view(&self, g: &Gpu) -> View {
        let d = &g.device;
        let (shade, clouds, fields) = (self.shade.boxes(d), self.clouds.above(d), self.meadow.fields(d));
        let [a, b, c, e] = clouds.seen();
        let reads = self.kit.reads(d, &shade.map, [&a, &b, &c, &e]);
        let (box_, map) = Meadow::over(&fields);
        let falling = d.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("falling"), layout: &self.falling.2, entries: &[wgpu::BindGroupEntry { binding: 0, resource: self.falling.1.as_entire_binding() }, wgpu::BindGroupEntry { binding: 1, resource: box_.as_entire_binding() }, wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(map) }] });
        View { shade, reads, clouds, fields, falling, round: None, target: None, timer: Timer::new(d, &g.queue), kept: None, eyes: Eyes::new(d) }
    }
}
