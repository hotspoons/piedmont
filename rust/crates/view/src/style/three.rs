//! Three looks the menu can have, for its first page and that of the vehicles: Atlas, the map on paper with the menu as a road with stops;
//! Garage, a room in the paint of what is in hand; Wide shot, the game itself and one line of very large words. What they show the game
//! takes of itself (`still.rs`). Every other page is as `style::menu` has it. Places are in points of a picture 900 high.
use super::{ease, near, Brush, Face, Hit, Item, Kind, Motion, Tone, OPENS};
use crate::letters::{icon, Hand};
use piedmont_render::Rect;
mod atlas;
mod garage;
mod wide;

pub const NAMES: [&str; 4] = ["standard", "atlas", "garage", "wide shot"];
const PLAIN: Hand = Hand(0);
const BOLD: Hand = Hand(1);
/// Fraunces, Archivo, League Gothic, Barlow Condensed (fonts/)
const SERIF: Hand = Hand(2);
const READ: Hand = Hand(3);
const BROAD: Hand = Hand(4);
const FIRM: Hand = Hand(5);
const EVEN: Hand = Hand(6);
const TALL: Hand = Hand(7);
const SLIM: Hand = Hand(8);
const SLIMMER: Hand = Hand(9);
const WHITE: Tone = Tone(0xffffff, 1.0);
const BLACK: Tone = Tone(0, 1.0);

/// Which pictures there are (the world, the vehicle, the map, the world from near), and what there is to know of them.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Prints { pub have: [bool; 4], /** the vehicle it is of, by its id */ pub of: String, /** left, top, right and lower edge of it, in parts of its picture */ pub bounds: [f32; 4], /** the colour it is painted in, as a page has it */ pub paint: [f32; 3], /** where the player is on the map, in parts of the picture */ pub spot: [f32; 2], /** points to a metre there */ pub metre: f32 }
const WORLD: usize = 1;
const VEHICLE: usize = 2;
const MAP: usize = 3;
const CLOSE: usize = 4;

/// how something is drawn: how round, how wide a line round it, how soft its edge, how much less of it on its right, how far it leans, how much less at its foot (under nothing: at its top), a picture (0 none) or an ellipse, which size of that, and what of it
#[derive(Clone, Copy, Default)]
struct How { round: f32, line: f32, soft: f32, right: f32, lean: f32, down: f32, ellipse: bool, print: usize, small: f32, src: Option<[f32; 4]> }
type At = [f32; 4];
struct Page<'a, 'b> { b: &'a mut Brush<'b>, /** points across; there are 900 down */ w: f32, /** a point of this page in those the mouse is told in */ k: f32, prints: &'a Prints }
impl Page<'_, '_> {
    fn draw(&mut self, [x, y, w, h]: At, tone: Tone, how: How) {
        let ([sx, sy], u, mut ink) = (self.b.size, self.b.u, tone.ink());
        let [x, y, r, b] = [x, y, x + w, y + h].map(|v| (v * u).round());
        ink[3] *= self.b.fade;
        if ink[3] <= 0.002 || r <= x || b <= y { return }
        let size = [r - x, b - y];
        self.b.out.push(Rect {
            at: [x / sx, y / sy, size[0] / sx, size[1] / sy], ink, uv: [size[0], size[1], 0.0, 0.0],
            shape: [(how.round * u).min(size[0].min(size[1]) / 2.0), how.line * u, how.soft * u, how.right],
            more: [how.lean * u, if how.ellipse { -1.0 } else { how.print as f32 }, how.small, how.down], src: how.src.unwrap_or([sx, sy, 0.0, 0.0]),
        })
    }
    fn fill(&mut self, at: At, tone: Tone) { self.draw(at, tone, How::default()) }
    /// `foot`: where the letters stand; gives back where it ends
    fn say(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone) -> f32 {
        let (u, mut ink, [sx, sy]) = (self.b.u, tone.ink(), self.b.size);
        ink[3] *= self.b.fade;
        let (out, foot) = (&mut *self.b.out, (foot * u).round());
        self.b.pen.put(s, hand, em * u, x * u, |c, [x, y]| { let [w, h] = c.size.map(f32::from); out.push(Rect { at: [x / sx, (foot + y) / sy, w / sx, h / sy], ink, uv: [f32::from(c.from[0]), f32::from(c.from[1]), w, h], ..Rect::default() }) }) / u
    }
    fn wide(&self, s: &str, em: f32, hand: Hand) -> f32 { self.b.pen.wide(s, hand, em * self.b.u) / self.b.u }
    fn mid(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone) { let w = self.wide(s, em, hand); self.say(x - w / 2.0, foot, s, em, hand, tone); }
    fn end(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone) { let w = self.wide(s, em, hand); self.say(x - w, foot, s, em, hand, tone); }
    /// capitals with room between them
    fn caps(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone, room: f32) -> f32 { let mut x = x; for c in s.to_uppercase().chars() { x = self.say(x, foot, c.encode_utf8(&mut [0; 4]), em, hand, tone) + room } x }
    fn caps_wide(&self, s: &str, em: f32, hand: Hand, room: f32) -> f32 { s.to_uppercase().chars().map(|c| self.wide(c.encode_utf8(&mut [0; 4]), em, hand) + room).sum() }
    /// as large as `em`, or as large as there is room for
    fn fitting(&self, s: &str, em: f32, hand: Hand, most: f32) -> f32 { em.min(em * most / self.wide(s, em, hand).max(1.0)) }
    /// a picture among the letters, its middle at a place
    fn sign(&mut self, x: f32, y: f32, c: char, side: f32, tone: Tone) { self.say(x - side / 2.0, y + side / 2.0, c.encode_utf8(&mut [0; 4]), side, PLAIN, tone); }
    /// the picture of a line of the list: that of what is ridden, or its own
    fn of(&self, i: &Item) -> Option<char> { i.pic.or_else(|| icon(i.icon)) }
    fn disc(&mut self, x: f32, y: f32, r: f32, tone: Tone) { self.draw([x - r, y - r, 2.0 * r, 2.0 * r], tone, How { round: r, ..How::default() }) }
    /// The vehicle as it was cut out, as large as fits: where its picture lies so that it stands in the middle of `at`, on its lower edge. And where it is in that.
    fn stand(&self, at: At) -> (At, At) {
        let [l, t, r, b] = self.prints.bounds;
        let (pw, ph) = (self.w, 900.0);
        let k = (at[2] / ((r - l) * pw).max(1.0)).min(at[3] / ((b - t) * ph).max(1.0));
        let (w, h) = ((r - l) * pw * k, (b - t) * ph * k);
        let (x, y) = (at[0] + (at[2] - w) / 2.0, at[1] + at[3] - h);
        ([x - l * pw * k, y - t * ph * k, pw * k, ph * k], [x, y, w, h])
    }
    fn zone(&self, m: &mut Motion, at: At, h: Hit) { if self.b.fade > 0.3 { m.zones.push((at.map(|v| v * self.k), h)) } }
    /// what the hands can do, as keys or as buttons; `skin`: a cap, what is on it, and the words
    fn hints(&mut self, x: f32, y: f32, f: &Face, inside: bool, hand: Hand, [cap, on, words]: [Tone; 3]) {
        let mut x = x;
        let all: &[(&str, &str)] = &if f.pad { [("A", "Select"), ("B", if inside { "Back" } else { "Resume" })] } else { [("Enter", "Select"), ("Esc", if inside { "Back" } else { "Resume" })] };
        for (k, what) in all {
            let w = self.wide(k, 14.0, BOLD).max(9.0) + 17.0;
            self.draw([x, y - 12.0, w, 26.0], BLACK.of(0.25), How { round: if f.pad { 13.0 } else { 6.0 }, ..How::default() });
            self.draw([x, y - 14.0, w, 26.0], cap, How { round: if f.pad { 13.0 } else { 6.0 }, ..How::default() });
            self.mid(x + w / 2.0, y + 4.0, k, 14.0, BOLD, on);
            x = self.say(x + w + 9.0, y + 5.0, what, 17.0, hand, words) + 28.0
        }
    }
    /// all of the picture is one of the prints, or a colour where there is none
    fn ground(&mut self, which: usize, small: f32, tone: Tone, or: Tone) { let w = self.w; self.fill([0.0, 0.0, w, 900.0], or); if self.prints.have[which - 1] { self.draw([0.0, 0.0, w, 900.0], tone, How { print: which, small, ..How::default() }) } }
}
/// the rows of a page in their groups: a title, and which rows
fn groups(rows: &[Item]) -> Vec<(String, Vec<usize>)> {
    let mut out: Vec<(String, Vec<usize>)> = vec![];
    for (n, i) in rows.iter().enumerate() { if i.kind == Kind::Head { out.push((i.name.clone(), vec![])) } else if i.pic.is_some() { if out.is_empty() { out.push(Default::default()) } out.last_mut().unwrap().1.push(n) } }
    out
}
/// Draws it if this is one of the two pages that have these looks; false: nothing was drawn.
pub(crate) fn page(b: &mut Brush, f: &Face, m: &mut Motion, look: usize, prints: &Prints) -> bool {
    let vehicles = f.pane.as_ref().is_some_and(|p| p.rows.iter().any(|i| i.pic.is_some()));
    let wide = b.size[0] / b.size[1];
    if look == 0 || f.card.is_some() || (f.row.is_some() && !vehicles) || wide < 1.5 { return false }
    let dt = (m.now - m.drew).clamp(0.0, 0.1) as f32;
    m.drew = m.now;
    m.zones.clear();
    let (was, fade) = (b.u, b.fade);
    b.u = b.size[1] / 900.0;
    b.fade = ease((m.now - m.since) / OPENS);
    let mut p = Page { w: 900.0 * wide, k: b.u / was, b, prints };
    // (the hand glides to where it is)
    let at = f.row.unwrap_or(f.at) as f32;
    if m.page != NAMES[look] || (m.far[0] - at).abs() > 6.0 { (m.page, m.far[0]) = (NAMES[look].into(), at) }
    m.far[0] = near(m.far[0], at, dt);
    let hand = m.far[0];
    match look { 1 => atlas::page(&mut p, f, m, hand), 2 => garage::page(&mut p, f, m, hand), _ => wide::page(&mut p, f, m, hand) }
    (p.b.u, p.b.fade) = (was, fade);
    true
}
