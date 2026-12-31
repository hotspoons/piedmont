//! Three looks the menu can have besides the usual one, for all of its pages and any size of picture: Atlas, the map on paper with the menu as a road with
//! stops; Garage, a room in the paint of what is in hand; Wide shot, the game itself and one line of very large words. They draw what `Face` says and know no
//! page by its name; the rows of a page are `style::pane`'s, in their own colours (`Skin`). Places are in points: `spread`.
use super::{does, ease, near, Brush, Face, Hit, Item, Kind, Motion, Paint, Skin, Tone, NONE, OPENS, TURNS};
use crate::{letters::{icon, Hand}, stage::{Pose, GREY, SLANT, WIDE}};
use piedmont_render::Rect;
use std::sync::Arc;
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

/// What there is to show besides words: the vehicle that is in hand and by which name, and where on the map the player is, in parts of the picture, with how many dots a metre has there.
#[derive(Clone, Debug, Default)]
pub(crate) struct Shown { pub id: String, pub pose: Option<Arc<Pose>>, pub chart: Option<([f32; 2], f32)>, /** dots of the picture to a point of the window */ pub dense: f32 }
/// Dots to a point, and how many points a picture is wide and high: 900 high where it is large enough for that, never less than 430 wide, and never so small that nobody can read it.
pub(crate) fn spread([w, h]: [f32; 2], dense: f32) -> [f32; 3] { let u = (h / 900.0).min(w / 560.0).max(0.8 * dense.max(1.0)).min(w / 430.0); [u, w / u, h / u] }
/// it is so much higher than wide that things stand under each other
fn tall(w: f32, h: f32) -> bool { h > w * 1.05 }
/// where Atlas has the player on its map, in parts of a picture of so many dots
pub(crate) fn whereabouts(size: [f32; 2], dense: f32, inside: bool, vehicles: bool) -> [f32; 2] { let [_, w, h] = spread(size, dense); let [x, y, r, b] = atlas::free(w, h, inside, vehicles); [(x + r) / 2.0 / w, ((y + b) / 2.0 + 30.0) / h] }
/// does this look show the vehicle by itself there
pub(crate) fn stands(look: usize, vehicles: bool) -> bool { look == 2 || look == 3 && vehicles }

/// how something is drawn: how round, how wide a line round it, how soft its edge, how much less of it on its right, how far it leans, how much less at its foot (under nothing: at its top), an ellipse, or the vehicle's picture
#[derive(Clone, Copy, Default)]
struct How { round: f32, line: f32, soft: f32, right: f32, lean: f32, down: f32, ellipse: bool, vehicle: bool }
type At = [f32; 4];
struct Page<'a, 'b> { b: &'a mut Brush<'b>, /** points across and down */ w: f32, h: f32, /** a point of this page in those the mouse is told in */ k: f32, shown: &'a Shown, /** how much of the vehicle is there by now, and the colour of its room */ here: f32, room: [f32; 3], dt: f32 }
impl Page<'_, '_> {
    fn draw(&mut self, [x, y, w, h]: At, tone: Tone, how: How) {
        // (the picture of the vehicle has its own colours)
        let ([sx, sy], u, mut ink) = (self.b.size, self.b.u, if how.vehicle { tone.ink() } else { self.b.ink(tone) });
        let [x, y, r, b] = [x, y, x + w, y + h].map(|v| (v * u).round());
        ink[3] *= self.b.fade;
        if ink[3] <= 0.002 || r <= x || b <= y { return }
        let size = [r - x, b - y];
        self.b.out.push(Rect {
            at: [x / sx, y / sy, size[0] / sx, size[1] / sy], ink, uv: [size[0], size[1], 0.0, 0.0],
            shape: [(how.round * u).min(size[0].min(size[1]) / 2.0), how.line * u, how.soft * u, how.right],
            more: [how.lean * u, if how.ellipse { -1.0 } else if how.vehicle { 1.0 } else { 0.0 }, 0.0, how.down], src: if how.vehicle { [0.0, 0.0, 1.0, 1.0] } else { [0.0; 4] },
        })
    }
    fn fill(&mut self, at: At, tone: Tone) { self.draw(at, tone, How::default()) }
    /// `foot`: where the letters stand; gives back where it ends
    fn say(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone) -> f32 { self.b.write(x, foot, s, em, hand, tone) }
    /// the same of letters that are on their way to another size: they are cut only once
    fn grown(&mut self, x: f32, foot: f32, s: &str, em: f32, most: f32, hand: Hand, tone: Tone) -> f32 {
        let (u, mut ink, size, hand) = (self.b.u, self.b.ink(tone), self.b.size, self.b.dress.hand(hand));
        ink[3] *= self.b.fade;
        let (out, foot) = (&mut *self.b.out, foot * u);
        self.b.pen.put_as(s, hand, em * u, most * u, x * u, |c, at| out.push(c.laid(at, foot, size, ink))) / u
    }
    fn wide(&self, s: &str, em: f32, hand: Hand) -> f32 { self.b.pen.wide(s, self.b.dress.hand(hand), em * self.b.u) / self.b.u }
    fn mid(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone) { let w = self.wide(s, em, hand); self.say(x - w / 2.0, foot, s, em, hand, tone); }
    fn end(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone) { let w = self.wide(s, em, hand); self.say(x - w, foot, s, em, hand, tone); }
    /// capitals with room between them
    fn caps(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone, room: f32) -> f32 { let mut x = x; for c in s.to_uppercase().chars() { x = self.say(x, foot, c.encode_utf8(&mut [0; 4]), em, hand, tone) + room } x }
    fn caps_wide(&self, s: &str, em: f32, hand: Hand, room: f32) -> f32 { s.to_uppercase().chars().map(|c| self.wide(c.encode_utf8(&mut [0; 4]), em, hand) + room).sum() }
    /// as large as `em`, or as large as there is room for
    fn fitting(&self, s: &str, em: f32, hand: Hand, most: f32) -> f32 { em.min(em * most / self.wide(s, em, hand).max(1.0)) }
    /// as much of it as there is room for
    fn cut(&self, s: &str, em: f32, hand: Hand, most: f32) -> String {
        if self.wide(s, em, hand) <= most { return s.into() }
        let (mut out, mut room) = (String::new(), most - self.wide("…", em, hand));
        for c in s.chars() { room -= self.wide(c.encode_utf8(&mut [0; 4]), em, hand); if room < 0.0 { break } out.push(c) }
        out.trim_end().to_string() + "…"
    }
    /// in lines, two at most
    fn lines(&self, s: &str, em: f32, hand: Hand, most: f32) -> Vec<String> {
        let mut out = vec![String::new()];
        for w in s.split(' ') { let late = out.len() > 1; let l = out.last_mut().unwrap(); let to = if l.is_empty() { w.to_string() } else { format!("{l} {w}") }; if late || self.wide(&to, em, hand) <= most || l.is_empty() { *l = to } else { out.push(w.into()) } }
        out.iter().map(|l| self.cut(l, em, hand, most)).collect()
    }
    /// a picture among the letters, its middle at a place
    fn sign(&mut self, x: f32, y: f32, c: char, side: f32, tone: Tone) { self.say(x - side / 2.0, y + side / 2.0, c.encode_utf8(&mut [0; 4]), side, PLAIN, tone); }
    /// the picture of a line of the list: that of what is ridden, or its own
    fn of(&self, i: &Item) -> Option<char> { i.pic.or_else(|| icon(i.icon)) }
    fn disc(&mut self, x: f32, y: f32, r: f32, tone: Tone) { self.draw([x - r, y - r, 2.0 * r, 2.0 * r], tone, How { round: r, ..How::default() }) }
    /// How large a round floor is and the vehicle on it, if the floor is to be `rx` at most each way and the vehicle to end `high` over the middle of the floor. How far it reaches to a side and up, how high the vehicle's picture is, and where in that the floor has its middle.
    fn stand(&self, rx: f32, high: f32) -> [f32; 4] {
        let Some(p) = &self.shown.pose else { return [rx, rx * SLANT, high, 0.5] };
        let ([l, t, r, b], wide) = (p.stands(), WIDE as f32);
        let mid = (t + b) / 2.0;
        let all = (2.0 * rx / ((r - l) * wide)).min(high / (mid - p.bounds[1]).max(0.05));
        [(r - l) / 2.0 * wide * all, (b - t) / 2.0 * all, all, mid]
    }
    /// The vehicle by itself on a floor with its middle there (`stand`). Until it is there its sign has its place.
    fn vehicle(&mut self, x: f32, floor: f32, [rx, ry, all, mid]: [f32; 4], sign: Option<char>, tone: Tone) {
        let shown = self.shown;
        if let Some(c) = sign.filter(|_| self.here < 1.0) { let side = (rx * 0.9).min(260.0); self.sign(x, floor + ry * 0.4 - side * 0.42, c, side, tone.of(if shown.pose.is_some() { 1.0 - self.here } else { 1.0 })) }
        if shown.pose.is_none() { return }
        let wide = WIDE as f32 * all;
        self.draw([x - wide / 2.0, floor - mid * all, wide, all], WHITE.of(self.here), How { vehicle: true, ..How::default() })
    }
    fn zone(&self, m: &mut Motion, at: At, h: Hit) { if self.b.fade > 0.3 { m.zones.push((at.map(|v| v * self.k), h)) } }
    /// what the hands can do, as keys or as buttons, as far as there is room; the last of them can be pressed on. `skin`: a cap, what is on it, and the words
    fn hints(&mut self, m: &mut Motion, [x, y, end]: [f32; 3], f: &Face, hand: Hand, em: f32, [cap, on, words]: [Tone; 3]) {
        let (all, mut x) = (does(f), x);
        let long = |p: &Self, k: &str, what: &str| (p.wide(k, 14.0, BOLD).max(9.0) + 17.0, if what.is_empty() { 0.0 } else { p.wide(what, em, hand) + 9.0 });
        let (last, rest) = all.split_last().unwrap();
        let (a, b) = long(self, last.0, last.1);
        let mut room = end - x - a - b;
        // (the way back is always there)
        let mut some: Vec<_> = rest.iter().take_while(|h| { let (a, b) = long(self, h.0, h.1); room -= a + b + if h.1.is_empty() { 6.0 } else { 26.0 }; room >= 0.0 }).collect();
        while some.last().is_some_and(|h| h.1.is_empty()) { some.pop(); }
        for (n, (k, what)) in some.iter().copied().chain([last]).enumerate() {
            let (w, more) = long(self, k, what);
            let round = How { round: if f.pad { 13.0 } else { 6.0 }, ..How::default() };
            self.draw([x, y - 12.0, w, 26.0], BLACK.of(0.25), round);
            self.draw([x, y - 14.0, w, 26.0], cap, round);
            self.mid(x + w / 2.0, y + 4.0, k, 14.0, BOLD, on);
            if n == some.len() { self.zone(m, [x - 8.0, y - 24.0, w + more + 16.0, 46.0], Hit::Back) }
            if !what.is_empty() { self.say(x + w + 9.0, y + 5.0, what, em, hand, words); }
            x += w + more + if what.is_empty() { 6.0 } else { 26.0 }
        }
    }
    /// the rows of a page in the look's own colours, `k` times as large as in the usual one
    fn rows(&mut self, m: &mut Motion, f: &Face, [x, top, w, foot]: At, k: f32) {
        let Some(p) = &f.pane else { return };
        let (u, fade, from) = (self.b.u, self.b.fade, m.zones.len());
        let skin = self.b.dress.skin(self.room);
        let was = std::mem::replace(&mut self.b.skin, skin);
        let turned = if self.b.dress.still { 1.0 } else { ease((m.now - m.turned) / TURNS) };
        self.b.u = u * k;
        self.b.fade = fade * (0.4 + 0.6 * turned);
        super::pane(self.b, p, f.row, m, [x / k, top / k, w / k, foot / k], self.dt);
        let to = self.k * k;
        for z in &mut m.zones[from..] { z.0 = z.0.map(|v| v * to); if let Hit::Slide(_, a) = &mut z.1 { *a = a.map(|v| v * to) } }
        (self.b.u, self.b.fade, self.b.skin) = (u, fade, was)
    }
    /// what there is to say of the line in hand of the first page, where it has no page of its own
    fn note<'a>(&self, f: &'a Face) -> Option<&'a str> { f.pane.as_ref().filter(|p| f.row.is_none() && p.rows.is_empty() && !p.note.is_empty()).map(|p| p.note.as_str()) }
}
/// how high a line of a list is that has so much room, and how far it is scrolled so that `hand` is seen
fn steps(n: usize, room: f32, least: f32, most: f32, hand: f32) -> (f32, f32) { let step = (room / n as f32).clamp(least, most); let over = (n as f32 * step - room).max(0.0); (step, ((hand + 0.5) * step - room / 2.0).clamp(0.0, over)) }
/// the rows of a page in their groups: a title, and which rows
fn groups(rows: &[Item]) -> Vec<(String, Vec<usize>)> {
    let mut out: Vec<(String, Vec<usize>)> = vec![];
    for (n, i) in rows.iter().enumerate() { if i.kind == Kind::Head { out.push((i.name.clone(), vec![])) } else if i.pic.is_some() { if out.is_empty() { out.push(Default::default()) } out.last_mut().unwrap().1.push(n) } }
    out.retain(|g| !g.1.is_empty());
    out
}
/// is it the page of those that have a picture, which is not a list
fn pictures(f: &Face) -> bool { f.row.is_some() && f.pane.as_ref().is_some_and(|p| p.rows.iter().any(|i| i.pic.is_some())) }
/// light, as numbers of a page have it
fn tone(c: [f32; 3]) -> Tone { let v = c.map(|v| { let v = v.clamp(0.0, 1.0); ((if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }) * 255.0).round() as u32 }); Tone(v[0] << 16 | v[1] << 8 | v[2], 1.0) }
fn light(c: [f32; 3]) -> f32 { 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
/// a colour of the same kind that sends back so much light: what is written on it is as easy to read whatever it was
fn lit(c: [f32; 3], y: f32) -> Tone {
    let l = light(c).max(1e-4);
    let c = c.map(|v| v * y / l);
    let most = c[0].max(c[1]).max(c[2]);
    let k = if most > 0.9 { (0.9 - y) / (most - y).max(1e-4) } else { 1.0 };
    tone(c.map(|v| y + (v - y) * k))
}
/// what a wall of Garage sends back of a colour, and where a lamp shines on it
pub(super) fn wall(c: u32) -> u32 { garage::wall(c)[0] }
pub(super) fn lamp(c: u32) -> u32 { garage::wall(c)[1] }
/// how the tuning panel is drawn in a look
pub(super) fn skin(look: usize, room: [f32; 3]) -> Skin { match look { 1 => atlas::SKIN, 2 => garage::skin(room), 3 => wide::SKIN, _ => super::USUAL } }
/// all of the menu in one of the looks
pub(crate) fn page(b: &mut Brush, f: &Face, m: &mut Motion, shown: &Shown) {
    let look = b.dress.like;
    let dt = (m.now - m.drew).clamp(0.0, 0.1) as f32;
    (m.drew, m.side, m.most[0], m.across) = (m.now, 0.0, 0.0, false);
    m.zones.clear();
    let (was, fade) = (b.u, b.fade);
    let [u, w, h] = spread(b.size, shown.dense);
    (b.u, b.fade) = (u, if b.dress.still { 1.0 } else { ease((m.now - m.since) / OPENS) });
    let at = f.row.unwrap_or(f.at) as f32;
    let name = f.pane.as_ref().filter(|_| f.row.is_some()).map_or("", |p| p.title.as_str());
    let other = std::mem::replace(&mut m.look, look) != look;
    if m.page != name || other { m.page = name.into(); m.turned = m.now; (m.far[1], m.want[1], m.glide) = (0.0, 0.0, at); m.over.clear(); m.follow = true }
    // (the hand glides to where it is, but not all the way from one end to the other)
    if (m.glide - at).abs() > 6.0 || b.dress.still { m.glide = at }
    m.glide = near(m.glide, at, dt);
    if m.stands.0 != shown.id || shown.pose.is_none() { m.stands = (shown.id.clone(), m.now) }
    let paint = shown.pose.as_ref().map(|p| p.paint);
    let room = m.room.map_or(paint.unwrap_or(GREY), |r| paint.map_or(r, |p| std::array::from_fn(|i| r[i] + (p[i] - r[i]) * (1.0 - (-9.0 * dt).exp()))));
    let room = b.dress.room().unwrap_or(room);
    m.room = Some(room);
    // (one that is there when the menu opens is there at once)
    let here = if shown.pose.is_none() { 0.0 } else if m.stands.1 <= m.since { 1.0 } else { ease((m.now - m.stands.1) / 0.2) };
    let (hand, mut p) = (m.glide, Page { w, h, k: u / was, b, shown, here, room, dt });
    match look { 1 => atlas::page(&mut p, f, m, hand), 2 => garage::page(&mut p, f, m, hand), _ => wide::page(&mut p, f, m, hand) }
    (p.b.u, p.b.fade) = (was, fade);
    if let Some(c) = &f.card { m.zones.clear(); let s = std::mem::replace(&mut b.skin, b.dress.skin(room)); super::card(b, c, 1.0); b.skin = s }
}
