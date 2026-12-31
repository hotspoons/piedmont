//! How everything looks that is chosen or read over the picture, in one place, after the web game's (`ui/tokens.css`,
//! `ui/game.css`): colours, sizes, and the things a menu is made of. A screen says what it has (`Face`, `Item`) and this
//! draws it; no screen has a colour or a size of its own. All places are in points: see `unit`.
use crate::letters::{icon, Hand, Pen};
use piedmont_render::Rect;
use std::collections::HashMap;
pub(crate) mod dress;
pub mod three;
pub(crate) use dress::Dress;

/// a colour as a page has it, and how much of it there is
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Tone(pub u32, pub f32);
impl Tone {
    pub const fn of(self, much: f32) -> Tone { Tone(self.0, self.1 * much) }
    /// as the picture has it, which adds light and not the numbers of a page
    pub fn ink(self) -> [f32; 4] { let v = |s: u32| { let v = (self.0 >> s & 255) as f32 / 255.0; if v <= 0.040_45 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } }; [v(16), v(8), v(0), self.1] }
}
/// what is written: the first of all, labels, and hints and units
pub(crate) const INK: Tone = Tone(0xeceff3, 1.0);
pub(crate) const SOFT: Tone = Tone(0xb3bcc7, 1.0);
pub(crate) const FAINT: Tone = Tone(0x8d97a4, 1.0);
/// the one bright colour: what Enter will do, and what is on; and what is written on it
pub(crate) const ACCENT: Tone = Tone(0xffc533, 1.0);
pub(crate) const ON_ACCENT: Tone = Tone(0x1a1405, 1.0);
/// (a hair off the one before, so that a theme can tell them apart)
const ON_DANGER: Tone = Tone(0x1a1406, 1.0);
pub(crate) const WARN: Tone = Tone(0xf2995c, 1.0);
pub(crate) const DANGER: Tone = Tone(0xf0786f, 1.0);
/// what lies under it all, a well, a board, what is raised on it, a row under the hand, the way of a slider; and lines round them
const NIGHT: Tone = Tone(0x080a0d, 1.0);
const WELL: Tone = Tone(0x0e1013, 1.0);
pub(crate) const BOARD: Tone = Tone(0x15181c, 1.0);
pub(crate) const RAISED: Tone = Tone(0x1d2126, 1.0);
const LIFT: Tone = Tone(0x2b3037, 1.0);
const TRACK: Tone = Tone(0x3c434d, 1.0);
const LINE: Tone = Tone(0x262b31, 1.0);
pub(crate) const EDGE: Tone = Tone(0x3d4550, 1.0);
const WHITE: Tone = Tone(0xffffff, 1.0);
const NONE: Tone = Tone(0, 0.0);
/// The colours of a row and of all that stands in it: what lies under it and the stripe at its left; its name, what is said of it, a word at its end, and one that asks to be read; what is
/// dangerous and what went wrong; a well, the line round it and the way of a slider; what is on, and the knob; of a few choices the one that it is, and the others; arrows; and a key, the line round it, and what is written on it and on a pad's button
#[derive(Clone, Copy, Debug)]
pub(crate) struct Paint { plate: Tone, stripe: Tone, name: Tone, hint: Tone, says: Tone, value: Tone, danger: Tone, warn: Tone, well: Tone, line: Tone, track: Tone, fill: Tone, knob: Tone, picked: Tone, on_picked: Tone, other: Tone, arrow: Tone, cap: Tone, edge: Tone, key: Tone, button: Tone }
/// How a look has the rows of a page, which are the same rows in all of them (`Face`): its two fonts and how much larger they are than the usual one, a row and the one in hand, how round
/// and how slanted what lies under that is; what is written over the rows and under them, a board over it all, the line round that, and what makes the rest dark. `heads`: the page's title is written over them
#[derive(Clone, Copy, Debug)]
pub(crate) struct Skin { plain: Hand, bold: Hand, grow: f32, rest: Paint, hand: Paint, round: f32, lean: f32, over: Tone, soft: Tone, board: Tone, edge: Tone, night: Tone, on_board: Tone, heads: bool }
impl Paint {
    /// the knob of a switch that is on: it is seen on what fills the switch, which may be as light or as dark as the knob is
    fn lit(&self) -> Tone {
        let much = |t: Tone| [(16, 0.2126), (8, 0.7152), (0, 0.0722)].iter().map(|(by, part)| ((t.0 >> by & 255) as f32 / 255.0).powf(2.2) * part).sum::<f32>() + 0.05;
        let (a, b) = (much(self.fill), much(self.knob));
        if a.max(b) / a.min(b) < 2.0 { self.well } else { self.knob }
    }
}
const REST: Paint = Paint { plate: NONE, stripe: NONE, name: INK, hint: FAINT, says: SOFT, value: ACCENT, danger: DANGER, warn: WARN, well: WELL, line: LINE, track: TRACK, fill: ACCENT, knob: WHITE, picked: TRACK, on_picked: INK, other: FAINT, arrow: FAINT, cap: RAISED, edge: EDGE, key: SOFT, button: ACCENT };
const USUAL: Skin = Skin { plain: Hand(0), bold: Hand(1), grow: 1.0, rest: REST, hand: Paint { plate: Tone(LIFT.0, 0.95), stripe: ACCENT, hint: SOFT, says: INK, picked: ACCENT, on_picked: ON_ACCENT, arrow: ACCENT, ..REST }, round: R2, lean: 0.0, over: INK, soft: SOFT, board: BOARD, edge: EDGE, night: NIGHT, on_board: ACCENT, heads: true };
/// letters: units and caps, hints, what one reads, a page's title, the menu's own
const TINY: f32 = 12.0;
const SMALL: f32 = 13.0;
const BODY: f32 = 15.0;
const TITLE: f32 = 20.0;
const HEAD: f32 = 32.0;
/// the radius of what is small, of a row, and of a board
const R1: f32 = 5.0;
const R2: f32 = 8.0;
const R3: f32 = 12.0;
/// a line of hints, and a row with nothing under it
const LEAD: f32 = 18.0;
const ROW: f32 = 46.0;
/// inside of a row at either end, and between two things in it
const PAD: f32 = 14.0;
const GAP: f32 = 16.0;
/// up to so many choices with so many letters between them are all shown at once
const SEGMENTS: usize = 4;
const LETTERS: usize = 30;
/// s until the menu is all there, and a page of it
const OPENS: f64 = 0.16;
const TURNS: f64 = 0.12;

/// How many dots a point has: one where the picture is 720 high, and more on a larger one but not as much more, so that it also shows more. Never so many that a narrow one has less than 400 of them.
pub(crate) fn unit(size: [u32; 2]) -> f32 { let [w, h] = size.map(|v| v as f32); (if h <= 720.0 { (h / 720.0).max(0.85) } else { 1.0 + (h - 720.0) / 960.0 }).min(w / 400.0).max(0.4) }
pub(crate) fn cap(s: &str) -> String { let mut c = s.chars(); c.next().map_or(String::new(), |f| f.to_uppercase().chain(c).collect()) }
/// how much of its line a picture before a name takes
const PIC: f32 = 36.0;

/// keys or buttons, and words beside them or instead
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Caps { pub caps: Vec<String>, pub words: String, /** something else asks for the same */ pub twice: bool }
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) enum Kind {
    /// it is done when it is chosen
    #[default] Act,
    /// it has a page
    Open,
    Switch(bool),
    /// all there is, and which it is
    Choice { of: Vec<String>, at: usize },
    /// one of many, and only that one is known
    Step(String),
    Slide { part: f32, says: String },
    Keys([Caps; 2]),
    /// a word is typed here, and somebody is at it
    Field { says: String, typing: bool },
    /// rows are folded under it, or shown
    Fold(bool),
    /// it cannot be chosen: a title over some rows, or something to know
    Head, Info(String),
}
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Item { pub icon: &'static str, /** a picture before its name, on a page */ pub pic: Option<char>, pub name: String, /** a word at its end */ pub value: String, /** what there is to say of it */ pub hint: String, /** and that is that something went wrong */ pub wrong: bool, pub kind: Kind, pub danger: bool, /** a new block begins with it */ pub gap: bool, /** it is not as it came */ pub moved: bool }
/// one page
#[derive(Debug, Default)]
pub(crate) struct Pane { pub title: String, pub note: String, pub rows: Vec<Item>, /** what is to be said of the row in hand, where the rows are too low for it */ pub help: Option<String> }
/// something that has to be answered first
#[derive(Debug)]
pub(crate) struct Card { pub title: String, pub ask: String, pub help: String }
/// the whole menu: a list on the left, and on the right what the line in hand has
#[derive(Debug, Default)]
pub(crate) struct Face { pub title: String, pub place: String, pub detail: String, pub nav: Vec<Item>, pub at: usize, pub pane: Option<Pane>, /** the row of the page that is in hand, if the hand is there */ pub row: Option<usize>, pub card: Option<Card>, /** who plays with a pad reads other keys */ pub pad: bool, pub credit: String }

/// What is under the mouse: a line of the list, a row, a step of its choice that way, one of its choices, its slider from where to where, or the way back.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Hit { Nav(usize), Row(usize), By(usize, i64), Put(usize, usize), Slide(usize, [f32; 2]), /** the way back, as Escape has it */ Back }
/// What the next picture has to know of this one.
#[derive(Default)]
pub(crate) struct Motion {
    /// s, by whoever has it, and as it was drawn last; since when it is open, and since when there is this page
    pub now: f64, drew: f64, since: f64, turned: f64, page: String,
    /// the list's and the page's: how far they are, how far they should be, and how far they can
    far: [f32; 2], want: [f32; 2], most: [f32; 2], /** the row in hand is to be seen */ pub follow: bool,
    /// how far each switch is over
    over: HashMap<String, f32>, zones: Vec<([f32; 4], Hit)>, /** where the page begins */ side: f32,
    /// of the three looks: which was drawn last, where its hand is on the way to the line it is on, and the colour of its room
    look: usize, glide: f32, room: Option<[f32; 3]>, /** the vehicle that was there last, and since when it is */ stands: (String, f64),
    /// The lines stand beside each other and not under each other: left and right go along them, and a mouse that lies over them moves nothing.
    pub across: bool,
}
impl Motion {
    pub fn open(&mut self) { (self.since, self.turned, self.far, self.want, self.follow) = (self.now, self.now, [0.0; 2], [0.0; 2], true); self.over.clear(); self.page.clear(); (self.look, self.across) = (0, false) }
    /// it has been drawn as it is once it is all there, and will be again
    pub fn rests(&self) -> bool { self.look > 0 && self.now - self.since > OPENS }
    /// that of a menu which has been open for a while
    pub fn rested() -> Motion { Motion { now: 10.0, drew: 10.0, ..Motion::default() } }
    /// the colour of the room of the look that has one
    pub fn room(&self) -> Option<[f32; 3]> { self.room }
    pub fn hit(&self, p: [f32; 2]) -> Option<Hit> { self.zones.iter().rev().find(|(b, _)| p[0] >= b[0] && p[1] >= b[1] && p[0] < b[0] + b[2] && p[1] < b[1] + b[3]).map(|z| z.1) }
    #[cfg(test)]
    pub fn find(&self, what: impl Fn(Hit) -> bool) -> Option<[f32; 2]> { self.zones.iter().find(|z| what(z.1)).map(|([x, y, w, h], _)| [x + w / 2.0, y + h / 2.0]) }
    /// the wheel, where the mouse is
    pub fn wheel(&mut self, x: f32, by: f32) { let i = usize::from(x >= self.side || self.most[0] <= 0.0); self.want[i] = (self.want[i] + by).clamp(0.0, self.most[i]); self.follow = false }
    fn scroll(&mut self, i: usize, dt: f32, high: f32, room: f32, hand: Option<[f32; 2]>) -> f32 {
        self.most[i] = (high - room).max(0.0);
        if let Some([top, end]) = hand.filter(|_| self.follow) { self.want[i] = self.want[i].min(top).max(end - room) }
        self.want[i] = self.want[i].clamp(0.0, self.most[i]);
        self.far[i] = near(self.far[i], self.want[i], dt).clamp(0.0, self.most[i]);
        self.far[i]
    }
}
/// the way to a place, quick at first
fn near(is: f32, to: f32, dt: f32) -> f32 { let v = is + (to - is) * (1.0 - (-18.0 * dt).exp()); if (v - to).abs() < 0.004 { to } else { v } }

type Box4 = [f32; 4];
/// Draws in points of a picture.
pub(crate) struct Brush<'a> { out: &'a mut Vec<Rect>, size: [f32; 2], u: f32, pen: &'a mut Pen, /** how much there is of all that is drawn */ fade: f32, skin: Skin, /** the theme its colours and fonts are replaced by */ pub dress: Dress }
impl<'a> Brush<'a> {
    pub fn new(out: &'a mut Vec<Rect>, size: [f32; 2], pen: &'a mut Pen) -> Self { Brush { out, size, u: unit(size.map(|v| v as u32)), pen, fade: 1.0, skin: USUAL, dress: Dress::default() } }
    /// in the colours of a look
    pub fn worn(self, skin: Skin, dress: Dress) -> Self { Brush { skin, dress, ..self } }
    fn ink(&self, tone: Tone) -> [f32; 4] { self.dress.tone(tone).ink() }
    pub fn room(&self) -> [f32; 2] { self.size.map(|v| v / self.u) }
    pub fn dots(&self) -> [u32; 2] { self.size.map(|v| v as u32) }
    /// whole dots of the picture, so that no edge is a blur
    fn shape(&mut self, at: Box4, tone: Tone, how: Box4) { self.leaning(at, tone, how, 0.0) }
    fn leaning(&mut self, [x, y, w, h]: Box4, tone: Tone, [round, line, soft, less]: Box4, lean: f32) {
        let ([sx, sy], u, mut ink) = (self.size, self.u, self.ink(tone));
        let [x, y, r, b] = [x, y, x + w, y + h].map(|v| (v * u).round());
        ink[3] *= self.fade;
        if ink[3] <= 0.002 || r <= x || b <= y { return }
        let size = [r - x, b - y];
        self.out.push(Rect { at: [x / sx, y / sy, size[0] / sx, size[1] / sy], ink, uv: [size[0], size[1], 0.0, 0.0], shape: [(round * u).min(size[0].min(size[1]) / 2.0), if line > 0.0 { (line * u).round().max(1.0) } else { 0.0 }, soft * u, less], more: [lean * u, 0.0, 0.0, 0.0], ..Rect::default() })
    }
    pub fn fill(&mut self, at: Box4, round: f32, tone: Tone) { self.shape(at, tone, [round, 0.0, 0.0, 0.0]) }
    pub fn edge(&mut self, at: Box4, round: f32, tone: Tone) { self.shape(at, tone, [round, 1.0, 0.0, 0.0]) }
    /// something that stands over the rest
    pub fn board(&mut self, at: Box4) {
        let [x, y, w, h] = at;
        self.shape([x - 16.0, y - 8.0, w + 32.0, h + 40.0], Tone(0, 0.6), [R3 + 16.0, 0.0, 28.0, 0.0]);
        let s = self.skin;
        self.fill(at, R3, s.board.of(0.97));
        self.edge(at, R3, s.edge)
    }
    /// One of the signs that the picture's own program draws (rect.wgsl): 1 an arrow that lies in space, turned and tilted by the first two of `how`, 2 a dart that points the way the first says, 0 up.
    fn sign(&mut self, kind: u8, [x, y, w, h]: Box4, tone: Tone, how: [f32; 2]) {
        let (u, [sx, sy], mut ink) = (self.u, self.size, self.ink(tone));
        ink[3] *= self.fade;
        self.out.push(Rect { at: [x * u / sx, y * u / sy, w * u / sx, h * u / sy], ink, uv: [w * u, h * u, -f32::from(kind), 0.0], shape: [how[0], how[1], 0.0, 0.0], ..Rect::default() })
    }
    /// a ring that is filled from its top to the right as far as `part`, 0 to 1; all in dots of the picture
    pub fn ring(&mut self, [x, y, w, h]: Box4, ink: [f32; 4], part: f32, wide: f32) { let [sx, sy] = self.size; self.out.push(Rect { at: [x / sx, y / sy, w / sx, h / sy], ink, uv: [w, h, -3.0, 0.0], shape: [part.clamp(0.0, 1.0), wide, 0.0, 0.0], ..Rect::default() }) }
    /// letters with a dark edge, in the middle at `x`, on nothing
    fn bare(&mut self, x: f32, mid: f32, s: &str, em: f32, tone: Tone) {
        let x = x - self.wide(s, true, em) / 2.0;
        for (i, j) in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)] { self.text(x + i, mid + j, s, em, true, Tone(0, 0.55)); }
        self.text(x, mid, s, em, true, tone);
    }
    /// which font that is in this look, and how large it is there
    fn hand(&self, bold: bool, em: f32) -> (Hand, f32) { (if bold { self.skin.bold } else { self.skin.plain }, em * self.skin.grow) }
    pub fn wide(&self, s: &str, bold: bool, em: f32) -> f32 { let (hand, em) = self.hand(bold, em); self.pen.wide(s, self.dress.hand(hand), em * self.u) / self.u }
    /// `mid`: half the height of its capitals; gives back where it ends
    pub fn text(&mut self, x: f32, mid: f32, s: &str, em: f32, bold: bool, tone: Tone) -> f32 { let (hand, em) = self.hand(bold, em); self.write(x, mid + 0.35 * em, s, em, hand, tone) }
    /// `foot`: where the letters stand
    fn write(&mut self, x: f32, foot: f32, s: &str, em: f32, hand: Hand, tone: Tone) -> f32 {
        let (u, mut ink, size, hand) = (self.u, self.ink(tone), self.size, self.dress.hand(hand));
        ink[3] *= self.fade;
        let (out, foot) = (&mut *self.out, (foot * u).round());
        self.pen.put(s, hand, em * u, x * u, |c, at| out.push(c.laid(at, foot, size, ink))) / u
    }
    fn icon(&mut self, x: f32, mid: f32, name: &str, side: f32, tone: Tone) { if let Some(c) = icon(name) { self.picture(x, mid, c, side, tone) } }
    /// one of the pictures that are written as letters, from `x`, its middle at a height
    fn picture(&mut self, x: f32, mid: f32, c: char, side: f32, tone: Tone) { self.write(x, mid + side * 0.5, c.encode_utf8(&mut [0; 4]), side, Hand(0), tone); }
    /// as much of a line as there is room for
    pub fn fit(&self, s: &str, bold: bool, em: f32, most: f32) -> String {
        if self.wide(s, bold, em) <= most { return s.into() }
        let (mut out, mut room) = (String::new(), most - self.wide("…", bold, em));
        for c in s.chars() { room -= self.wide(c.encode_utf8(&mut [0; 4]), bold, em); if room < 0.0 { break } out.push(c) }
        out.truncate(out.trim_end().len());
        out + "…"
    }
    /// in lines that are cut where there is a space, `lines` at most
    pub fn wrap(&self, s: &str, bold: bool, em: f32, most: f32, lines: usize) -> Vec<String> {
        let (mut out, space) = (vec![], self.wide(" ", bold, em));
        let mut words = s.split_whitespace().peekable();
        while let Some(w) = words.next_if(|_| out.len() < lines) {
            let (mut l, mut at) = (w.to_string(), self.wide(w, bold, em));
            // (the last one has all that is left, and is cut)
            let last = out.len() + 1 == lines;
            while let Some(w) = words.next_if(|w| last || at + space + self.wide(w, bold, em) <= most) { l.push(' '); l.push_str(w); at += space + self.wide(w, bold, em) }
            out.push(self.fit(&l, bold, em, most))
        }
        out
    }
    /// a key as it stands on a keyboard, or a round button; from `x`, and gives back where it ends
    fn cap(&mut self, x: f32, mid: f32, s: &str, pad: bool) -> f32 { let p = self.skin.rest; self.key(x, mid, s, pad, &p) }
    fn key(&mut self, x: f32, mid: f32, s: &str, pad: bool, p: &Paint) -> f32 {
        let (text, high) = (self.wide(s, false, TINY), 21.0);
        let wide = (text + 12.0).max(high + 1.0);
        let (at, round) = ([x, mid - high / 2.0, wide, high], if pad { high / 2.0 } else { R1 });
        self.fill(at, round, p.cap);
        self.edge(at, round, p.edge);
        self.text(x + (wide - text) / 2.0, mid, s, TINY, false, if pad { p.button } else { p.key });
        x + wide
    }
    fn cap_wide(&self, s: &str) -> f32 { (self.wide(s, false, TINY) + 12.0).max(22.0) }
    /// some of them, up to `right`; gives back where they begin
    fn caps(&mut self, right: f32, mid: f32, c: &Caps, pad: bool, most: f32, p: &Paint) -> f32 {
        let mut x = right;
        if !c.words.is_empty() { let s = self.fit(&c.words, false, SMALL, most); x -= self.wide(&s, false, SMALL); self.text(x, mid, &s, SMALL, false, p.hint); x -= 6.0 }
        for (i, s) in c.caps.iter().enumerate().rev() {
            let wide = self.cap_wide(s);
            if right - x + wide > most && i + 1 < c.caps.len() { x -= self.wide("…", false, SMALL); self.text(x, mid, "…", SMALL, false, p.hint); x -= 5.0; break }
            x -= wide;
            self.key(x, mid, s, pad, p);
            x -= 5.0
        }
        if c.twice { x -= 9.0; self.text(x, mid, "!", BODY, true, p.warn); x -= 5.0 }
        if c.caps.is_empty() && c.words.is_empty() { x -= self.wide("–", false, SMALL); self.text(x, mid, "–", SMALL, false, p.hint); }
        x
    }
    fn switch(&mut self, x: f32, mid: f32, over: f32, p: &Paint) {
        self.fill([x, mid - 10.0, 36.0, 20.0], 10.0, p.track);
        self.fill([x, mid - 10.0, 36.0, 20.0], 10.0, p.fill.of(over));
        self.knob(x + 10.0 + 16.0 * over, mid, if over > 0.5 { p.lit() } else { p.knob })
    }
    fn knob(&mut self, x: f32, mid: f32, tone: Tone) { self.shape([x - 10.0, mid - 9.0, 20.0, 20.0], Tone(0, 0.5), [10.0, 0.0, 5.0, 0.0]); self.fill([x - 7.0, mid - 7.0, 14.0, 14.0], 7.0, tone) }
    fn slider(&mut self, x: f32, wide: f32, mid: f32, part: f32, p: &Paint) {
        self.fill([x, mid - 2.0, wide, 4.0], 2.0, p.track);
        self.fill([x, mid - 2.0, wide * part, 4.0], 2.0, p.fill);
        self.knob(x + wide * part, mid, p.knob)
    }
    /// how far down the list is
    fn bar(&mut self, x: f32, top: f32, room: f32, far: f32, most: f32) {
        if most <= 0.0 || room <= 0.0 { return }
        let long = (room * room / (room + most)).max(24.0);
        self.fill([x, top + (room - long) * far / most, 4.0, long], 2.0, self.skin.edge)
    }

    /// how wide what stands at a row's end is, where it has all the room it wants
    fn end(&self, i: &Item) -> f32 {
        match &i.kind {
            Kind::Act | Kind::Open => if i.value.is_empty() { 12.0 } else { self.wide(&i.value, false, SMALL) },
            Kind::Switch(_) => 36.0,
            Kind::Choice { of, .. } if all(of) => of.iter().map(|s| self.wide(s, true, SMALL) + 24.0).sum::<f32>() + 6.0 + 2.0 * (of.len() - 1) as f32,
            Kind::Choice { .. } | Kind::Step(_) => STEPPER,
            Kind::Slide { .. } => SLIDER + 52.0,
            Kind::Keys(_) => 0.0,
            Kind::Head | Kind::Field { .. } | Kind::Fold(_) => 0.0,
            Kind::Info(s) => self.wide(s, false, BODY).min(260.0),
        }
    }
    fn plan(&self, i: &Item, wide: f32) -> Plan {
        if i.kind == Kind::Head { return Plan { high: if i.name.is_empty() { 14.0 } else { 40.0 }, name: vec![i.name.clone()], ..Plan::default() } }
        if let Kind::Keys(_) = i.kind { return Plan { high: 36.0, name: vec![i.name.clone()], ..Plan::default() } }
        let all = wide - 2.0 * PAD - if i.pic.is_some() { PIC } else { 0.0 };
        let end = self.end(i).min(all);
        // (where there is not room for both, what is chosen stands under its name)
        let under = all - end - GAP < 150.0;
        let room = if under { all } else { all - end - GAP };
        let name = self.wrap(&i.name, false, BODY, room, 2);
        let hint = self.wrap(&i.hint, false, SMALL, room.min(420.0), 6);
        let text = 20.0 * name.len() as f32 + if hint.is_empty() { 0.0 } else { LEAD * hint.len() as f32 + 1.0 };
        Plan { high: (text + 16.0 + if under { 38.0 } else { 0.0 }).max(ROW).round(), name, hint, text, under }
    }
    /// One row of a page: what it is, and on its right what it can be. `on`: it is in hand; `see`: how much of it can be seen.
    fn row(&mut self, n: usize, i: &Item, p: &Plan, [x, y, w]: [f32; 3], on: bool, m: &mut Motion, dt: f32) {
        let (right, live) = (x + w - PAD, self.fade > 0.3);
        if i.kind == Kind::Head { let s = self.fit(&i.name, true, SMALL, w - 2.0 * PAD); self.text(x + PAD, y + p.high - 13.0, &s, SMALL, true, self.skin.over); return }
        let (k, skin) = (if on { self.skin.hand } else { self.skin.rest }, self.skin);
        if on {
            self.leaning([x, y, w, p.high], k.plate, [skin.round, 0.0, 0.0, 0.0], skin.lean);
            self.fill([x, y + 8.0, 3.0, p.high - 16.0], 1.5, k.stripe)
        }
        let mut hit = |b: Box4, h: Hit| if live { m.zones.push((b, h)) };
        if !matches!(i.kind, Kind::Info(_)) { hit([x, y, w, p.high], Hit::Row(n)) }
        let tall = if p.under { p.high - 38.0 } else { p.high };
        let mid = if p.under { y + p.high - 26.0 } else { y + p.high / 2.0 };
        if let Kind::Keys([keys, pads]) = &i.kind {
            let last = self.caps(right, mid, pads, true, w * 0.34, &k);
            let first = self.caps((right - w * 0.3).min(last - 8.0), mid, keys, false, w * 0.38, &k);
            let s = self.fit(&i.name, false, BODY, first - x - PAD - 10.0);
            self.text(x + PAD, mid, &s, BODY, false, k.name);
            return
        }
        let mut line = y + (tall - p.text) / 2.0;
        let from = x + PAD + if i.pic.is_some() { PIC } else { 0.0 };
        if let Some(c) = i.pic { self.picture(x + PAD, y + tall / 2.0, c, 24.0, k.says) }
        for s in &p.name { self.text(from, line + 10.0, s, BODY, false, if i.danger { k.danger } else if matches!(i.kind, Kind::Info(_)) { k.says } else { k.name }); line += 20.0 }
        for s in &p.hint { self.text(from, line + 9.0, s, SMALL, false, if i.wrong { k.warn } else { k.hint }); line += LEAD }
        let most = w - 2.0 * PAD;
        match &i.kind {
            Kind::Act | Kind::Open => {
                let s = self.fit(&i.value, false, SMALL, most);
                let wide = self.wide(&s, false, SMALL);
                self.text(right - wide, mid, &s, SMALL, false, k.value);
            }
            Kind::Switch(is) => {
                let (to, was) = (f32::from(u8::from(*is)), m.over.get(&i.name).copied());
                let over = was.map_or(to, |v| near(v, to, dt));
                if was != Some(over) { m.over.insert(i.name.clone(), over); }
                self.switch(right - 36.0, mid, over, &k)
            }
            Kind::Choice { of, at } if all(of) && self.end(i) <= most => {
                let wide = self.end(i);
                let mut at_x = right - wide;
                self.fill([at_x, mid - 17.0, wide, 34.0], 10.0, k.well);
                self.edge([at_x, mid - 17.0, wide, 34.0], 10.0, k.line);
                at_x += 3.0;
                for (c, s) in of.iter().enumerate() {
                    let b = [at_x, mid - 14.0, self.wide(s, true, SMALL) + 24.0, 28.0];
                    if c == *at { self.fill(b, 7.0, k.picked) }
                    let long = self.wide(s, c == *at, SMALL);
                    self.text(b[0] + (b[2] - long) / 2.0, mid, s, SMALL, c == *at, if c == *at { k.on_picked } else { k.other });
                    if live { m.zones.push((b, Hit::Put(n, c))) }
                    at_x += b[2] + 2.0
                }
            }
            Kind::Choice { .. } | Kind::Step(_) => {
                let s = match &i.kind { Kind::Choice { of, at } => of.get(*at).map_or("", String::as_str), Kind::Step(s) => s, _ => "" };
                let wide = STEPPER.min(most);
                let left = right - wide;
                self.fill([left, mid - 17.0, wide, 34.0], 10.0, k.well);
                self.edge([left, mid - 17.0, wide, 34.0], 10.0, k.line);
                for (b, c, by) in [([left, mid - 17.0, 34.0, 34.0], "‹", -1), ([right - 34.0, mid - 17.0, 34.0, 34.0], "›", 1)] {
                    let long = self.wide(c, false, 20.0);
                    self.text(b[0] + (34.0 - long) / 2.0, mid - 1.0, c, 20.0, false, k.arrow);
                    if live { m.zones.push((b, Hit::By(n, by))) }
                }
                let s = self.fit(s, false, SMALL, wide - 72.0);
                let long = self.wide(&s, false, SMALL);
                self.text(left + (wide - long) / 2.0, mid, &s, SMALL, false, k.name);
            }
            Kind::Slide { part, says } => {
                let wide = SLIDER.min(most - 52.0);
                let long = self.wide(says, false, SMALL);
                self.text(right - long, mid, says, SMALL, false, k.says);
                let from = right - 52.0 - wide;
                self.slider(from, wide, mid, part.clamp(0.0, 1.0), &k);
                if live { m.zones.push(([from - 9.0, mid - 14.0, wide + 18.0, 28.0], Hit::Slide(n, [from, from + wide]))) }
            }
            Kind::Info(s) => { let s = self.fit(s, false, BODY, 260.0f32.min(most)); let long = self.wide(&s, false, BODY); self.text(right - long, mid, &s, BODY, false, k.name); }
            Kind::Keys(_) | Kind::Head | Kind::Field { .. } | Kind::Fold(_) => {}
        }
    }
}
/// how wide a choice of many is, and a slider
const STEPPER: f32 = 230.0;
const SLIDER: f32 = 180.0;
fn all(of: &[String]) -> bool { of.len() <= SEGMENTS && of.iter().map(|s| s.chars().count()).sum::<usize>() <= LETTERS }
/// how high a row is, and what is written in it
#[derive(Default)]
struct Plan { high: f32, name: Vec<String>, hint: Vec<String>, text: f32, under: bool }

/// The menu over the picture. Everything in it that the mouse can have is where it was drawn last.
pub(crate) fn menu(b: &mut Brush, f: &Face, m: &mut Motion) {
    let dt = (m.now - m.drew).clamp(0.0, 0.1) as f32;
    m.drew = m.now;
    m.zones.clear();
    let ([w, h], opened) = (b.room(), if b.dress.still { 1.0 } else { ease((m.now - m.since) / OPENS) });
    b.fade = opened;
    // (no blur behind it, which would be paid for with every picture: it is darker than the web's for that)
    b.shape([0.0, 0.0, w, h], NIGHT.of(0.97), [0.0, 0.0, 0.0, 0.06]);
    let (narrow, inside) = (w < 860.0, f.row.is_some());
    let side = (w * 0.05).clamp(16.0, 80.0);
    let wide = (w - 2.0 * side).min(1180.0);
    let (x, top, foot) = ((w - wide) / 2.0, (h * 0.08).clamp(16.0, 80.0), h - 46.0);
    if !narrow || !inside { list(b, f, m, [x, top, if narrow { wide } else { 296.0 }, foot], dt) }
    let from = if narrow { x } else { x + 296.0 + (w * 0.05).clamp(24.0, 72.0) };
    m.side = if narrow { 0.0 } else { from };
    if let Some(p) = f.pane.as_ref().filter(|_| !narrow || inside) {
        if m.page != p.title { m.page.clone_from(&p.title); m.turned = m.now; (m.far[1], m.want[1]) = (0.0, 0.0); m.over.clear() }
        let k = if b.dress.still { 1.0 } else { ease((m.now - m.turned) / TURNS) };
        b.fade = opened * (0.4 + 0.6 * k) * if inside { 1.0 } else { 0.8 };
        pane(b, p, f.row, m, [from + 10.0 * (1.0 - k), top, (x + wide - from).min(720.0), foot], dt)
    }
    b.fade = opened;
    // what the hands can do, and who made the map
    let does = does(f);
    let (mut at, mid) = (x + 6.0, h - 25.0);
    for (k, what) in &does {
        if at + b.cap_wide(k) + b.wide(what, false, SMALL) > x + wide { break }
        at = b.cap(at, mid, k, f.pad) + if what.is_empty() { 4.0 } else { 8.0 };
        if !what.is_empty() { at = b.text(at, mid, what, SMALL, false, FAINT) + 20.0 }
    }
    if !f.credit.is_empty() { let s = b.fit(&f.credit, false, TINY, x + wide - at - 10.0); let long = b.wide(&s, false, TINY); if long > 120.0 { b.text(x + wide - long - 6.0, mid, &s, TINY, false, FAINT.of(0.85)); } }
    if let Some(c) = &f.card { m.zones.clear(); card(b, c, opened) }
}
/// what the hands can do, as keys or as a pad's buttons; the last is the way back
fn does(f: &Face) -> Vec<(&'static str, &'static str)> {
    let kind = f.row.and_then(|r| f.pane.as_ref()?.rows.get(r)).map(|i| &i.kind);
    let (take, back) = if f.pad { ("A", "B") } else { ("Enter", "Esc") };
    match kind {
        None => vec![(take, "Select"), (back, "Resume")],
        Some(Kind::Choice { .. } | Kind::Step(_) | Kind::Slide { .. }) => vec![("←", ""), ("→", "Change"), (back, "Back")],
        Some(Kind::Switch(_)) => vec![(take, "Toggle"), (back, "Back")],
        Some(Kind::Keys(_)) => vec![(take, "Change"), ("→", "Add another"), ("←", "Default"), (if f.pad { "X" } else { "Backspace" }, "Clear"), (back, "Back")],
        Some(_) => vec![(take, "Select"), (back, "Back")],
    }
}
fn ease(k: f64) -> f32 { let k = k.clamp(0.0, 1.0) as f32; 1.0 - (1.0 - k) * (1.0 - k) }
/// the list on the left, `[left, top, wide, foot]`
fn list(b: &mut Brush, f: &Face, m: &mut Motion, [x, top, w, foot]: [f32; 4], dt: f32) {
    let whole = b.fade;
    // (on a low picture where one is stands beside the title and not under it)
    let low = foot - top < 460.0;
    let end = b.text(x + PAD, top + 18.0, &f.title, HEAD, true, INK);
    let mut y = top + 48.0;
    if low { let s = b.fit(&f.place, false, BODY, x + w - end - PAD); b.text(end + 12.0, top + 22.0, &s, BODY, false, SOFT); } else {
        for (s, tone) in [(&f.place, SOFT), (&f.detail, FAINT)] { if !s.is_empty() { for l in b.wrap(s, false, BODY, w - 2.0 * PAD, 2) { b.text(x + PAD, y + 10.0, &l, BODY, false, tone); y += 21.0 } } }
        y += 14.0
    }
    let (gaps, n) = (f.nav.iter().filter(|i| i.gap).count() as f32 * 12.0, f.nav.len() as f32);
    let room = foot - 8.0 - y;
    let high = ((room - gaps) / n - 2.0).clamp(33.0, 41.0).floor();
    let mut at = 0.0;
    let tops: Vec<f32> = f.nav.iter().map(|i| { if i.gap { at += 12.0 } let t = at; at += high + 2.0; t }).collect();
    let hand = tops.get(f.at).map(|t| [if f.at == 0 { 0.0 } else { *t }, t + high]);
    let far = m.scroll(0, dt, at - 2.0, room, hand);
    for (n, i) in f.nav.iter().enumerate() {
        let t = y + tops[n] - far;
        let see = seen(t, high, y, y + room);
        if see <= 0.0 { continue }
        b.fade = whole * see;
        let (on, mid) = (n == f.at, t + high / 2.0);
        let full = on && f.row.is_none();
        // (the one filled thing in the picture is what Enter will do)
        if full { b.fill([x, t, w, high], R2, if i.danger { DANGER } else { ACCENT }) } else if on { b.fill([x, t, w, high], R2, LIFT.of(0.9)) }
        let ink = if full && i.danger { ON_DANGER } else if full { ON_ACCENT } else if i.danger { DANGER } else if on { INK } else { SOFT };
        b.icon(x + PAD, mid, i.icon, 18.0, if full || on || i.danger { ink } else { FAINT });
        let from = x + PAD + 30.0;
        let mut right = x + w - PAD;
        if on && matches!(i.kind, Kind::Open) { b.text(right - 8.0, mid - 1.0, "›", 20.0, false, ink); }
        right -= 18.0;
        let long = b.wide(&i.name, full, BODY).min(right - from);
        if !i.value.is_empty() { let s = b.fit(&i.value, false, SMALL, right - from - long - 14.0); let v = b.wide(&s, false, SMALL); b.text(right - v, mid, &s, SMALL, false, if full { ON_ACCENT } else { FAINT }); }
        let s = b.fit(&i.name, full, BODY, right - from);
        b.text(from, mid, &s, BODY, full, ink);
        if see > 0.5 { m.zones.push(([x, t, w, high + 2.0], Hit::Nav(n))) }
    }
    b.fade = whole;
    b.bar(x + w + 5.0, y, room, far, m.most[0])
}
/// how much of something can be seen that is partly past an end of its list: it fades there, for nothing is cut off
fn seen(top: f32, high: f32, from: f32, to: f32) -> f32 { let out = (from - top).max(top + high - to).max(0.0); (1.0 - out / (high * 0.6)).clamp(0.0, 1.0) }
fn pane(b: &mut Brush, p: &Pane, row: Option<usize>, m: &mut Motion, [x, top, w, foot]: [f32; 4], dt: f32) {
    let whole = b.fade;
    let k = b.skin;
    if k.heads { let s = b.fit(&p.title, true, TITLE, w - 2.0 * PAD); b.text(x + PAD, top + 18.0, &s, TITLE, true, k.over); }
    let mut y = top + if k.heads { 44.0 } else { 0.0 };
    if !p.note.is_empty() { for l in b.wrap(&p.note, false, BODY, (w - 2.0 * PAD).min(520.0), 6) { b.text(x + PAD, y + 10.0, &l, BODY, false, k.soft); y += 21.0 } y += 10.0 }
    if p.rows.is_empty() { return }
    let mut foot = foot - 8.0;
    if let Some(s) = &p.help {
        foot -= 52.0;
        b.fill([x + PAD, foot + 6.0, w - 2.0 * PAD, 1.0], 0.0, k.edge);
        for (i, l) in b.wrap(s, false, SMALL, w - 2.0 * PAD, 2).iter().enumerate() { b.text(x + PAD, foot + 20.0 + LEAD * i as f32, l, SMALL, false, if s.starts_with('!') { k.rest.warn } else { k.soft }); }
    }
    let plans: Vec<Plan> = p.rows.iter().map(|i| b.plan(i, w)).collect();
    let mut at = 0.0;
    let tops: Vec<f32> = plans.iter().map(|p| { let t = at; at += p.high + 2.0; t }).collect();
    let room = foot - y;
    // (a title over the first row that can be chosen comes with it)
    let hand = row.and_then(|r| { let first = p.rows.iter().position(|i| !matches!(i.kind, Kind::Head | Kind::Info(_))) == Some(r); Some([if first { 0.0 } else { *tops.get(r)? - 6.0 }, tops.get(r)? + plans.get(r)?.high + 6.0]) });
    let far = m.scroll(1, dt, at - 2.0, room, hand);
    for (n, (i, plan)) in p.rows.iter().zip(&plans).enumerate() {
        let t = y + tops[n] - far;
        let see = seen(t, plan.high, y, y + room);
        if see <= 0.0 { continue }
        b.fade = whole * see;
        b.row(n, i, plan, [x, t, w], row == Some(n), m, dt)
    }
    b.fade = whole;
    b.bar(x + w + 5.0, y, room, far, m.most[1])
}
/// a question over everything else
fn card(b: &mut Brush, c: &Card, fade: f32) {
    let [w, h] = b.room();
    b.fade = fade;
    let k = b.skin;
    b.fill([0.0, 0.0, w, h], 0.0, k.night.of(0.85));
    let wide = 420.0f32.min(w - 32.0);
    let help = b.wrap(&c.help, false, SMALL, wide - 48.0, 5);
    let high = 116.0 + LEAD * help.len() as f32;
    let (x, y) = ((w - wide) / 2.0, (h - high) / 2.0);
    b.board([x, y, wide, high]);
    let mut mid = y + 34.0;
    for (s, em, bold, tone, step) in [(&c.title, TITLE, true, k.over, 34.0), (&c.ask, BODY, false, k.on_board, 30.0)] { let s = b.fit(s, bold, em, wide - 48.0); let long = b.wide(&s, bold, em); b.text((w - long) / 2.0, mid, &s, em, bold, tone); mid += step }
    for s in &help { let long = b.wide(s, false, SMALL); b.text((w - long) / 2.0, mid, s, SMALL, false, k.soft); mid += LEAD }
}

/// A board beside the game, which goes on: low rows with their name, a slider or a choice, and a number. What is seen of them, which of these is in hand, how many are over them, and how many there are.
#[derive(Default)]
pub(crate) struct Sheet { pub title: String, pub value: String, pub rows: Vec<Item>, pub on: Option<usize>, pub over: usize, pub all: usize, pub help: [String; 2] }
/// its rows, what is over them, what is under them, and what is beside them
pub(crate) const THIN: f32 = 28.0;
pub(crate) const BROW: f32 = 54.0;
pub(crate) const LEG: f32 = 84.0;
pub(crate) const BESIDE: f32 = 16.0;
/// where its sliders and choices begin, and how long a slider is
pub(crate) fn thin(wide: f32) -> (f32, f32) { let w = wide - 2.0 * BESIDE; (BESIDE + w * 0.45, w * 0.3) }
pub(crate) fn sheet(b: &mut Brush, at: Box4, s: &Sheet) {
    let ([x, y, w, h], (from, long)) = (at, thin(at[2]));
    let (left, right) = (x + BESIDE, x + w - BESIDE);
    b.board(at);
    let k = b.skin;
    b.icon(left, y + 27.0, "tuning", 18.0, k.soft);
    b.text(left + 28.0, y + 27.0, &s.title, TITLE, true, k.over);
    let wide = b.wide(&s.value, false, SMALL);
    b.text(right - wide, y + 27.0, &s.value, SMALL, false, k.soft);
    for (n, i) in s.rows.iter().enumerate() {
        let (top, on) = (y + BROW + n as f32 * THIN, s.on == Some(n));
        let mid = top + THIN / 2.0;
        let p = if on { k.hand } else { k.rest };
        if on { b.fill([x + 6.0, top, w - 12.0, THIN], R1, p.plate); b.fill([x + 6.0, top + 6.0, 3.0, THIN - 12.0], 1.5, p.stripe) }
        let bright = p.says;
        let end = match &i.kind {
            Kind::Field { says, typing } => {
                let b4 = [x + from, mid - 11.0, w - from - BESIDE, 22.0];
                b.fill(b4, R1, p.well);
                b.edge(b4, R1, if *typing { p.fill } else { p.edge });
                let none = says.is_empty() && !typing;
                let t = b.fit(if none { "Name or keyword" } else { says }, false, SMALL, b4[2] - 22.0);
                let to = b.text(b4[0] + 8.0, mid, &t, SMALL, false, if none { p.hint } else { p.name });
                if *typing { b.fill([to + 1.0, mid - 7.0, 1.5, 14.0], 0.0, p.fill) }
                b4[0]
            }
            Kind::Choice { of, at } => {
                let mut at_x = x + from;
                b.fill([at_x, mid - 11.0, w - from - BESIDE, 22.0], R1, p.well);
                let each = (w - from - BESIDE) / of.len() as f32;
                for (c, s) in of.iter().enumerate() {
                    if c == *at { b.fill([at_x + 2.0, mid - 9.0, each - 4.0, 18.0], R1 - 1.0, p.picked) }
                    let t = b.fit(s, c == *at, TINY, each - 8.0);
                    let long = b.wide(&t, c == *at, TINY);
                    b.text(at_x + (each - long) / 2.0, mid, &t, TINY, c == *at, if c == *at { p.on_picked } else { p.other });
                    at_x += each
                }
                x + from
            }
            Kind::Step(s) => {
                b.fill([x + from, mid - 11.0, w - from - BESIDE, 22.0], R1, p.well);
                for (c, at) in [("‹", x + from + 8.0), ("›", right - 14.0)] { b.text(at, mid - 1.0, c, 17.0, false, p.arrow); }
                let t = b.fit(s, false, SMALL, w - from - BESIDE - 48.0);
                let long = b.wide(&t, false, SMALL);
                b.text(x + from + (w - from - BESIDE - long) / 2.0, mid, &t, SMALL, false, p.name);
                x + from
            }
            Kind::Slide { part, says } => {
                let part = part.clamp(0.0, 1.0);
                b.fill([x + from, mid - 1.5, long, 3.0], 1.5, p.track);
                b.fill([x + from, mid - 1.5, long * part, 3.0], 1.5, p.fill);
                b.fill([x + from + long * part - 5.0, mid - 5.0, 10.0, 10.0], 5.0, p.knob);
                let t = b.fit(says, i.moved, SMALL, w - from - long - BESIDE - 12.0);
                let wide = b.wide(&t, i.moved, SMALL);
                b.text(right - wide, mid, &t, SMALL, i.moved, if i.moved { p.value } else { bright });
                x + from
            }
            Kind::Switch(is) => {
                b.fill([right - 28.0, mid - 8.0, 28.0, 16.0], 8.0, if *is { p.fill } else { p.track });
                b.fill([if *is { right - 14.0 } else { right - 26.0 }, mid - 6.0, 12.0, 12.0], 6.0, if *is { p.lit() } else { p.knob });
                right - 28.0
            }
            Kind::Fold(open) => {
                b.text(left, mid, if *open { "–" } else { "+" }, BODY, true, p.value);
                let t = b.wide(&i.value, false, SMALL);
                b.text(right - t, mid, &i.value, SMALL, false, p.value);
                right - t
            }
            _ => right,
        };
        let fold = matches!(i.kind, Kind::Fold(_));
        if i.moved { b.fill([left, mid - 2.5, 5.0, 5.0], 2.5, p.value) }
        let name = if fold { left + 16.0 } else if matches!(i.kind, Kind::Slide { .. } | Kind::Switch(_) | Kind::Info(_)) || i.moved { left + 12.0 } else { left };
        let t = b.fit(&i.name, fold, SMALL, end - name - 10.0);
        b.text(name, mid, &t, SMALL, fold, if fold { p.name } else if matches!(i.kind, Kind::Info(_)) { p.hint } else { bright });
    }
    let room = s.rows.len() as f32 * THIN;
    b.bar(x + w - 6.0, y + BROW, room, s.over as f32 * THIN, s.all.saturating_sub(s.rows.len()) as f32 * THIN);
    let foot = y + h - LEG;
    b.fill([left, foot + 8.0, w - 2.0 * BESIDE, 1.0], 0.0, k.edge);
    let mut mid = foot + 24.0;
    for (s, lines, tone) in [(&s.help[0], 2, k.soft), (&s.help[1], 1, k.soft)] { for l in b.wrap(s, false, SMALL, w - 2.0 * BESIDE, lines) { b.text(left, mid, &l, SMALL, false, tone); mid += LEAD } }
}
/// A line in the middle over the game, that far down the picture: what may be done, by which key, or how it ended.
pub(crate) fn pill(b: &mut Brush, part: f32, key: &str, s: &str, tone: Tone, great: bool) {
    let ([w, h], em) = (b.room(), if great { TITLE } else { BODY });
    let k = if key.is_empty() { 0.0 } else { b.cap_wide(key) + 10.0 };
    let s = b.fit(s, true, em, w - 64.0 - k);
    let (long, high) = (b.wide(&s, true, em) + k, em + 21.0);
    let (x, mid) = ((w - long) / 2.0, h * part + high / 2.0);
    let at = [x - 16.0, mid - high / 2.0, long + 32.0, high];
    b.fill(at, R3, BOARD.of(0.92));
    b.edge(at, R3, EDGE);
    if k > 0.0 { b.cap(x, mid, key, false); }
    b.text(x + k, mid, &s, em, true, tone);
}
/// A game's own list on the right, over the game: what each is and what it costs, whether it can be had, and which is in hand.
pub(crate) fn choices(b: &mut Brush, title: &str, rows: &[(String, String, bool)], at: usize, deep: bool) {
    let [w, h] = b.room();
    let wide = rows.iter().map(|r| b.wide(&r.0, false, BODY) + b.wide(&r.1, false, SMALL) + 60.0).chain([b.wide(title, true, TITLE) + 32.0]).fold(260.0, f32::max).min(460.0).min(w - 32.0).ceil();
    // (as many as there is room for, round the one that is chosen)
    const HIGH: f32 = 32.0;
    let room = (((h * 0.6) / HIGH) as usize).max(3);
    let from = (at + 1).saturating_sub(room);
    let seen = rows.len().saturating_sub(from).min(room);
    let (x, y) = (w - 20.0 - wide, (h * 0.2).max(20.0));
    b.board([x, y, wide, BROW + seen as f32 * HIGH + 50.0]);
    let t = b.fit(title, true, TITLE, wide - 32.0);
    b.text(x + 16.0, y + 27.0, &t, TITLE, true, INK);
    for (n, (name, end, can)) in rows.iter().enumerate().skip(from).take(room) {
        let (top, on) = (y + BROW + (n - from) as f32 * HIGH, n == at);
        let mid = top + HIGH / 2.0;
        if on { b.fill([x + 8.0, top + 1.0, wide - 16.0, HIGH - 2.0], R1, if *can { ACCENT } else { LIFT }) }
        let ink = if on && *can { ON_ACCENT } else if *can { INK } else { FAINT };
        let e = b.fit(end, false, SMALL, wide * 0.4);
        let long = b.wide(&e, false, SMALL);
        b.text(x + wide - 18.0 - long, mid, &e, SMALL, false, if on || !can { ink } else { SOFT });
        let s = b.fit(name, on, BODY, wide - 48.0 - long);
        b.text(x + 18.0, mid, &s, BODY, on, ink);
    }
    b.bar(x + wide - 6.0, y + BROW, seen as f32 * HIGH, from as f32 * HIGH, rows.len().saturating_sub(seen) as f32 * HIGH);
    let (mut to, mid) = (x + 16.0, y + BROW + seen as f32 * HIGH + 26.0);
    for (k, what) in [("A", "Select"), ("B", if deep { "Back" } else { "Close" })] { to = b.cap(to, mid, k, true) + 8.0; to = b.text(to, mid, what, SMALL, false, FAINT) + 18.0 }
}
/// m of points: where the arrow's lower edge is, under which the times of a race begin
const UNDER: f32 = 118.0;
/// the way to go, over the game at its upper edge: an arrow that lies in space, and how far it is
pub(crate) fn way(b: &mut Brush, turn: f32, tilt: f32, far: &str) {
    let x = b.room()[0] / 2.0;
    b.sign(1, [x - 46.0, 8.0, 92.0, 80.0], ACCENT, [turn, tilt]);
    b.bare(x, 99.0, far, BODY, INK)
}
/// what one goes to is out of sight that way; and the same for one's car, with how far that is
pub(crate) fn aside(b: &mut Brush, [x, y, a]: [f32; 3]) { b.sign(2, [x - 22.0, y - 22.0, 44.0, 44.0], ACCENT, [a, 0.0]) }
pub(crate) fn beside(b: &mut Brush, [x, y, a]: [f32; 3], far: &str) {
    b.sign(2, [x - 14.0, y - 14.0, 28.0, 28.0], INK, [a, 0.0]);
    let (long, w) = (b.wide(far, true, SMALL), b.room()[0]);
    b.bare(x.clamp(long / 2.0 + 8.0, w - long / 2.0 - 8.0), if y > 60.0 { y - 26.0 } else { y + 26.0 }, far, SMALL, INK)
}
/// one's car, from afar: a dart that points down at it
pub(crate) fn beacon(b: &mut Brush, [x, y]: [f32; 2], far: &str) { b.sign(2, [x - 20.0, y - 40.0, 40.0, 40.0], ACCENT, [std::f32::consts::PI, 0.0]); b.bare(x, y - 50.0, far, SMALL, INK) }
/// how a start stands: so many lamps are lit and so many s are left, or it is green
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Start { Count(usize, u32), Go }
/// The lamps of a start: one more for each second, and all of them at the end, with the word for it.
pub(crate) fn start(b: &mut Brush, s: Start) {
    const R: f32 = 15.0;
    let word = match s { Start::Count(_, left) => left.to_string(), Start::Go => "GO".into() };
    let (long, y) = (3.0 * (2.0 * R + 10.0) + 62.0, 24.0);
    let x = (b.room()[0] - long) / 2.0;
    let at = [x, y, long, 54.0];
    b.fill(at, R3, BOARD.of(0.92));
    b.edge(at, R3, EDGE);
    for i in 0..3 {
        let on = match s { Start::Count(n, _) => (i < n).then_some(Tone(0xff4a38, 1.0)), Start::Go => Some(Tone(0x35e07f, 1.0)) };
        let c = [x + 14.0 + i as f32 * (2.0 * R + 10.0), y + 27.0 - R, 2.0 * R, 2.0 * R];
        if let Some(t) = on { b.shape([c[0] - 9.0, c[1] - 9.0, c[2] + 18.0, c[3] + 18.0], t.of(0.4), [R + 9.0, 0.0, 14.0, 0.0]) }
        b.fill(c, R, on.unwrap_or(WELL));
        b.edge(c, R, EDGE)
    }
    let w = b.wide(&word, true, HEAD);
    b.text(x + long - 36.0 - w / 2.0, y + 27.0, &word, HEAD, true, INK);
}
/// The time at a gate, and against the best there was: an arrow and a word say so as well as a colour. `age`: s since then.
pub(crate) fn split(b: &mut Brush, name: &str, time: &str, diff: Option<(bool, String)>, age: f32) {
    // (it comes at once, a little larger, and goes softly)
    let (was, k) = (b.fade, (1.0 - age / 0.25).max(0.0));
    b.fade *= ((3.2 - age) / 0.5).clamp(0.0, 1.0);
    let end = diff.map(|(faster, s)| (if faster { format!("↑ {s} faster") } else { format!("↓ {s} slower") }, if faster { Tone(0x7fd8a4, 1.0) } else { WARN }));
    let name = b.fit(name, false, BODY, 220.0);
    let all = [b.wide(&name, false, BODY), b.wide(time, true, TITLE), end.as_ref().map_or(0.0, |e| b.wide(&e.0, true, BODY) + GAP)];
    let long = all.iter().sum::<f32>() + GAP + 32.0;
    let (x, mid) = ((b.room()[0] - long) / 2.0, UNDER + 21.0);
    let at = [x - 6.0 * k, mid - 21.0 - 3.0 * k, long + 12.0 * k, 42.0 + 6.0 * k];
    b.fill(at, R3, BOARD.of(0.92));
    b.edge(at, R3, if k > 0.0 { ACCENT } else { EDGE });
    let to = b.text(x + 16.0, mid, &name, BODY, false, SOFT) + GAP;
    let to = b.text(to, mid, time, TITLE, true, INK) + GAP;
    if let Some((s, tone)) = end { b.text(to, mid, &s, BODY, true, tone); }
    b.fade = was
}
/// A race one can enter: its name, what kind it is, a few numbers of it, and what to do.
pub(crate) fn race(b: &mut Brush, name: &str, kind: &str, rows: &[(&str, String)], todo: &str) {
    const HIGH: f32 = 25.0;
    let room = b.room();
    let wide = [b.wide(name, true, TITLE) + 32.0, b.wide(todo, false, SMALL) + 52.0].into_iter().fold(264.0, f32::max).min(360.0).min(room[0] - 32.0).ceil();
    let (x, y) = (room[0] - 20.0 - wide, 20.0);
    b.board([x, y, wide, 78.0 + rows.len() as f32 * HIGH + 42.0]);
    // (a chequered edge says what it is before one has read it)
    for i in 0..((wide - 32.0) / 6.0) as i32 { b.fill([x + 16.0 + i as f32 * 6.0, y + if i % 2 == 0 { 10.0 } else { 13.0 }, 6.0, 3.0], 0.0, SOFT) }
    let s = b.fit(name, true, TITLE, wide - 32.0);
    b.text(x + 16.0, y + 34.0, &s, TITLE, true, INK);
    b.text(x + 16.0, y + 57.0, kind, SMALL, false, ACCENT);
    let mut mid = y + 84.0;
    for (what, s) in rows {
        b.text(x + 16.0, mid, what, BODY, false, SOFT);
        let w = b.wide(s, true, BODY);
        b.text(x + wide - 16.0 - w, mid, s, BODY, true, INK);
        mid += HIGH
    }
    b.fill([x + 16.0, mid - 9.0, wide - 32.0, 1.0], 0.0, LINE);
    b.sign(2, [x + 13.0, mid + 5.0, 18.0, 18.0], ACCENT, [std::f32::consts::FRAC_PI_2, 0.0]);
    b.text(x + 36.0, mid + 14.0, todo, SMALL, false, INK);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_point_is_a_dot_and_more() {
        assert_eq!([[1280, 720], [1920, 1080], [3840, 2160], [2880, 1800]].map(unit), [1.0, 1.375, 2.5, 2.125]);
        // a narrow one has 400 of them across
        assert!((unit([800, 2000]) - 2.0).abs() < 1e-6 && unit([640, 360]) == 0.85);
    }
    #[test]
    fn colours_are_light() { let [r, _, _, a] = Tone(0x800000, 0.5).ink(); assert!((r - 0.2158).abs() < 1e-3 && a == 0.5) }
    #[test]
    fn lines_are_no_longer_than_there_is_room_for() {
        let (mut out, mut pen) = (vec![], Pen::default());
        let b = Brush::new(&mut out, [1280.0, 720.0], &mut pen);
        for s in ["a few words that go on and on and on until there is no room left for them", "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch", "short", ""] {
            for most in [60.0, 140.0, 300.0] { let v = b.wrap(s, false, BODY, most, 2); assert!(v.len() <= 2 && v.iter().all(|l| b.wide(l, false, BODY) <= most), "{v:?}") }
        }
        assert_eq!(b.wrap("one two", false, BODY, 300.0, 2), ["one two"]);
        assert!(b.wrap("a few words that go on and on", false, BODY, 80.0, 2)[1].ends_with('…'));
    }
}
