//! What a window shows until the game is there: that it is loading, what it is at, and how far it has come.
use crate::{letters::Pen, style::{Brush, Tone, ACCENT, INK}};
use piedmont_render::{wgpu::TextureView, Gpu, Letters, Slate};

/// the page's own ground (web/index.html), a line's track, and what fills it (`style`)
const GROUND: Tone = Tone(0x080a0d, 1.0);
const TRACK: Tone = Tone(0x2a303a, 1.0);
const SOFT: Tone = Tone(0xa7afba, 1.0);
const WIDE: f32 = 260.0;
pub struct Loading { slate: Slate, pen: Pen }
impl Loading {
    pub fn new(g: &Gpu, format: piedmont_render::wgpu::TextureFormat) -> Self { Loading { slate: Slate::new(g, format), pen: Pen::default() } }
    /// `says`: what it is at; `part`: how much is done, 0 to 1; `now`: s since it began: something moves even when nothing gets further
    pub fn draw(&mut self, g: &Gpu, to: &TextureView, size: [u32; 2], says: &str, part: f32, now: f32) {
        let mut out = vec![];
        self.pen.begin();
        let mut b = Brush::new(&mut out, size.map(|v| v as f32), &mut self.pen);
        let [w, h] = b.room();
        let (mid, x) = (h / 2.0, (w - WIDE) / 2.0);
        let head = "Loading…";
        let long = b.wide(head, true, 24.0);
        b.text((w - long) / 2.0, mid - 26.0, head, 24.0, true, INK);
        b.fill([x, mid, WIDE, 4.0], 2.0, TRACK);
        let done = WIDE * part.clamp(0.0, 1.0);
        b.fill([x, mid, done.max(4.0), 4.0], 2.0, ACCENT);
        // a paler piece goes along the line
        let (at, half) = ((now * 0.7).fract() * (WIDE + 60.0) - 60.0, 60.0);
        let (from, to_) = (at.max(0.0), (at + half).min(WIDE));
        if to_ > from { b.fill([x + from, mid, to_ - from, 4.0], 2.0, Tone(0xffffff, 0.25)) }
        let long = b.wide(says, false, 14.0);
        b.text((w - long) / 2.0, mid + 24.0, says, 14.0, false, SOFT);
        let p = &self.pen;
        self.slate.draw(g, to, GROUND.ink(), &out, Letters { side: p.side, ink: &p.sheet, stamp: p.stamp, since: p.since, used: p.used() });
    }
}
