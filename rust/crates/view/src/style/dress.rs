//! A theme (`piedmont_engine::theme`) laid over one of the four looks. The looks are drawn as if there were none, in their own colours and
//! fonts, and `Brush` puts the theme's in place of each as it draws. Without a theme nothing is replaced.
use super::{three, Hand, Paint, Skin, Tone, NONE};
use piedmont_engine::theme::Theme;

/// a colour that is what it is: `Dress::tone` leaves it alone (over the 24 bits of the colour)
const SET: u32 = 1 << 24;
/// what is written has at least so much contrast to what it is written on: 4.5, and a little for what shines through
const LEAST: f32 = 4.7;

fn light(c: u32) -> f32 { let [r, g, b, _] = Tone(c, 1.0).ink(); 0.2126 * r + 0.7152 * g + 0.0722 * b }
pub(super) fn contrast(a: u32, b: u32) -> f32 { let (a, b) = (light(a) + 0.05, light(b) + 0.05); a.max(b) / a.min(b) }
/// so much of the second in the first
pub(super) fn mix(a: u32, b: u32, k: f32) -> u32 { [16, 8, 0].iter().fold(0, |all, by| { let v = |c: u32| (c >> by & 255) as f32; all | ((v(a) + (v(b) - v(a)) * k).round() as u32) << by }) }
/// the same colour, as much lighter or darker as it has to be to be read on all of these; true: it had to
fn readable(c: u32, on: &[u32]) -> (u32, bool) {
    let worst = |c: u32| on.iter().map(|o| contrast(c, *o)).fold(f32::MAX, f32::min);
    if worst(c) >= LEAST { return (c, false) }
    let to = if worst(0xffffff) >= worst(0) { 0xffffff } else { 0 };
    ((1..=20).map(|n| mix(c, to, n as f32 / 20.0)).find(|c| worst(*c) >= LEAST).unwrap_or(to), true)
}

/// the colours of a look, one for each part it plays there: the places of `theme::COLORS`, and what the others are made of
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Inks { pub page: u32, pub ink: u32, pub soft: u32, pub line: u32, pub accent: u32, pub on: u32, pub mark: u32, pub warn: u32 }
/// as the looks have them; what Garage stands in is the paint of the vehicle (`GREY`: none is known)
const OWN: [Inks; 4] = [
    Inks { page: 0x080a0d, ink: 0xeceff3, soft: 0xb3bcc7, line: 0x262b31, accent: 0xffc533, on: 0x1a1405, mark: 0xffc533, warn: 0xf2995c },
    Inks { page: 0x1f1b17, ink: 0xf1e6d0, soft: 0xbcab8e, line: 0x4d4336, accent: 0xbd2e18, on: 0xfff4e2, mark: 0xf47a5c, warn: 0xffb58a },
    Inks { page: 0x4a4f57, ink: 0xffffff, soft: 0xe2e6ec, line: 0x6c727b, accent: 0xffffff, on: 0x24272c, mark: 0xffffff, warn: 0xffdfab },
    Inks { page: 0x07090c, ink: 0xffffff, soft: 0xb9c1cb, line: 0x2c343d, accent: 0xd9ff43, on: 0x07090c, mark: 0xd9ff43, warn: 0xffb765 },
];
impl Inks {
    /// between the page and what is written on it
    fn lift(&self, k: f32) -> u32 { mix(self.page, self.ink, k) }
    /// `room`: the light a wall of Garage sends back where a lamp shines on it, which is what is written on there
    fn of(t: &Theme) -> (Inks, Vec<String>) {
        let own = OWN[t.like];
        let [page, ink, soft, line, accent, on, mark, warn] = t.colors;
        let mut i = Inks { page: page.unwrap_or(own.page), ink: ink.unwrap_or(own.ink), soft: soft.or(ink.map(|i| mix(i, page.unwrap_or(own.page), 0.25))).unwrap_or(own.soft), line: line.unwrap_or(own.line), accent: accent.unwrap_or(own.accent), on: on.unwrap_or(own.on), mark: own.mark, warn: warn.unwrap_or(own.warn) };
        let mut said = vec![];
        // (Garage's walls are as light as the room makes them, whatever colour they have)
        let garage = t.like == 2;
        if garage { i.page = three::wall(i.page) }
        // (on a grey that is neither light nor dark nothing can be read, and still less on what is raised from it)
        let room = |c: u32| contrast(c, 0).max(contrast(c, 0xffffff));
        if !garage && room(i.page) < 10.0 { let to = if light(i.page) > 0.3 { 0xffffff } else { 0 }; let was = i.page; i.page = (1..=20).map(|n| mix(was, to, n as f32 / 20.0)).find(|c| room(*c) >= 10.0).unwrap_or(to); if page.is_some() { said.push(format!("menu: nothing can be read on the page #{was:06x}, so it is #{:06x}", i.page)) } }
        // (Wide shot lets a little of the world through, which may be as light as snow or as dark as night)
        let wide = t.like == 3;
        let grounds = |i: &Inks, k: f32| [i.page, if garage { three::lamp(i.page) } else { mix(i.page, i.ink, k) }, if !wide { i.page } else if light(i.page) < 0.18 { mix(i.page, 0xffffff, 0.2) } else { mix(i.page, 0, 0.05) }];
        let mut mend = |name: &str, c: &mut u32, on: &[u32], given: bool| { let (to, had) = readable(*c, on); if had && given { said.push(format!("menu: {name} #{:06x} cannot be read on what it is written on, so it is #{to:06x}", *c)) } *c = to };
        // (what is raised from the page is so by the ink, so that has to be read on the page first)
        let mut to = Inks { ink: readable(i.ink, &[i.page]).0, ..i };
        to.ink = readable(to.ink, &grounds(&to, 0.24)).0;
        let g = grounds(&to, 0.24);
        mend("ink", &mut i.ink, &g, ink.is_some());
        i.ink = to.ink;
        let g = grounds(&i, 0.16);
        mend("soft", &mut i.soft, &g, soft.is_some());
        mend("warn", &mut i.warn, &g, warn.is_some());
        // (in Atlas the accent is a road and a pin; in the others letters have it too, on the page)
        if t.like != 1 { mend("accent", &mut i.accent, &g, accent.is_some()) }
        mend("on_accent", &mut i.on, &[i.accent], on.is_some());
        i.mark = mark.unwrap_or(if accent.is_some() { i.accent } else { own.mark });
        mend("mark", &mut i.mark, &g, mark.is_some());
        if line.is_none() && (page.is_some() || ink.is_some()) { i.line = i.lift(0.18) }
        (i, said)
    }
    /// what stands in place of a colour of the look; none: it is no colour of its own
    fn instead(&self, like: usize, c: u32) -> Option<u32> {
        use super as s;
        let deep = mix(self.accent, if light(self.on) > 0.2 { 0 } else { 0xffffff }, 0.35);
        let quiet = || readable(mix(self.soft, self.page, 0.2), &[self.page, self.lift(0.16)]).0;
        Some(match like {
            0 => match c {
                c if c == s::INK.0 || c == s::WHITE.0 => self.ink,
                c if c == s::SOFT.0 => self.soft,
                c if c == s::FAINT.0 => quiet(),
                c if c == s::ACCENT.0 => self.accent,
                c if c == s::ON_ACCENT.0 => self.on,
                c if c == s::ON_DANGER.0 => self.page,
                c if c == s::WARN.0 => self.warn,
                c if c == s::DANGER.0 => readable(c, &[self.page, self.lift(0.16)]).0,
                c if c == s::NIGHT.0 => self.page,
                c if c == s::WELL.0 => self.lift(0.03),
                c if c == s::BOARD.0 => self.lift(0.06),
                c if c == s::RAISED.0 => self.lift(0.1),
                c if c == s::LIFT.0 => self.lift(0.16),
                c if c == s::TRACK.0 => self.lift(0.24),
                c if c == s::LINE.0 => self.line,
                c if c == s::EDGE.0 => self.lift(0.28),
                _ => return None,
            },
            1 => match c {
                0x1f1b17 => self.page, 0x27221c => self.lift(0.04), 0xf1e6d0 => self.ink, 0xbcab8e => self.soft, 0x4d4336 => self.line, 0xbd2e18 => self.accent,
                0xf47a5c => self.mark, 0xfff4e2 => self.on, 0x741a0d => deep, 0xffb58a => self.warn, 0xa5834f => self.lift(0.45), 0xf6c667 => self.mark,
                _ => return None,
            },
            2 => match c { 0xffffff => self.ink, 0xe2e6ec => self.soft, 0xffd0ca | 0xffdfab => self.warn, _ => return None },
            _ => match c { 0x07090c => self.page, 0xffffff => self.ink, 0xb9c1cb => self.soft, 0x858e99 => quiet(), 0xd9ff43 => self.accent, 0x20262d => self.on, 0xffb765 => self.warn, 0x2c343d => self.line, _ => return None },
        })
    }
    /// the rows of a page and the tuning panel, in place of a look's own
    fn skin(&self, s: Skin, look: usize) -> Skin {
        let t = |c: u32| Tone(c | SET, 1.0);
        let (page, ink, soft, accent, on) = (t(self.page), t(self.ink), t(self.soft), t(self.accent), t(self.on));
        let away = if light(self.on) > 0.2 { 0 } else { 0xffffff };
        let (well, line, track) = (t(mix(self.accent, away, 0.25)), t(mix(self.accent, self.on, 0.35)), t(mix(self.accent, self.on, 0.4)));
        let (mark, warn, lift) = (t(self.mark), t(self.warn), |k: f32| t(self.lift(if look == 2 { k * 0.5 } else { k })));
        // (Garage's room has a light of its own, so that what is written on it can be read)
        let rest = Paint { plate: NONE, stripe: NONE, name: ink, hint: soft, says: soft, value: mark, danger: warn, warn, well: lift(0.03), line: t(self.line), track: lift(0.24), fill: accent, knob: ink, picked: lift(0.24), on_picked: ink, other: soft, arrow: soft, cap: lift(0.1), edge: lift(0.35), key: ink, button: mark };
        let hand = Paint { plate: accent, stripe: NONE, name: on, hint: on, says: on, value: on, danger: on, warn: on, well, line, track, fill: on, knob: on, picked: on, on_picked: accent, other: on, arrow: on, cap: on, edge: on, key: accent, button: accent };
        let board = if look == 2 { page } else { lift(0.06) };
        Skin { rest, hand, over: mark, soft, board, edge: lift(0.35), night: t(mix(self.page, 0, 0.5)), on_board: mark, ..s }
    }
}
/// How the map is printed that lies under Atlas: its lines (stream, path, rail, drive, street, collector, avenue, highway, ramp, the way there), what
/// is filled (built, green, wood, lot, water), roofs, the edges of roads, the ground; and its names, of water, of areas, of roads
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Print { pub lines: [u32; 10], pub fills: [u32; 5], pub roof: u32, pub casing: u32, pub ground: u32, pub names: [u32; 3] }
pub(crate) const PRINT: Print = Print {
    lines: [0x35565d, 0x4b4134, 0x5f5447, 0x51473a, 0x64584a, 0x786a57, 0x94773f, 0xb27a35, 0x9c7c42, 0xe2553a], fills: [0x2b251e, 0x2a3021, 0x252d1f, 0x2e2820, 0x1f363d],
    roof: 0x4a4136, casing: 0x15120f, ground: 0x27221c, names: [0x86b3ba, 0xa3ad7c, 0xcdbd9f],
};
fn print(t: &Theme, i: &Inks) -> Print {
    if t.map.iter().all(Option::is_none) && t.colors[0].is_none() && t.colors[1].is_none() { return Print { lines: { let mut l = PRINT.lines; if t.colors[4].is_some() { l[9] = i.accent } l }, ..PRINT } }
    let [land, water, green, built, road, highway, route] = t.map;
    let land = land.unwrap_or(i.lift(0.04));
    let up = |k: f32| mix(land, i.ink, k);
    let (water, green) = (water.unwrap_or(mix(land, 0x2f6f85, 0.4)), green.unwrap_or(mix(land, 0x4a7030, 0.2)));
    let (street, highway) = (road.unwrap_or(up(0.28)), highway.unwrap_or(mix(up(0.4), 0xd08a30, 0.6)));
    let collector = mix(street, i.ink, 0.12);
    let name = |c: u32| readable(c, &[land]).0;
    Print {
        lines: [mix(water, i.ink, 0.2), mix(land, street, 0.55), mix(land, street, 0.9), mix(land, street, 0.65), street, collector, mix(collector, highway, 0.5), highway, mix(highway, land, 0.2), route.unwrap_or(i.mark)],
        fills: [built.unwrap_or(up(0.03)), green, mix(green, 0, 0.12), up(0.05), water], roof: up(0.2), casing: mix(land, 0, 0.45), ground: land,
        names: [name(mix(water, i.ink, 0.6)), name(mix(green, i.ink, 0.6)), name(i.soft)],
    }
}

/// a family's fonts: for titles, to read, and heavier (`letters::HANDS`)
const FAMILY: [[u8; 3]; 5] = [[1, 0, 1], [2, 3, 3], [4, 6, 5], [7, 8, 9], [9, 8, 9]];
/// which of the fonts of a look are its titles, which are read, and which are the heavier of those
const PARTS: [[&[u8]; 3]; 4] = [[&[], &[0], &[1]], [&[2], &[3], &[]], [&[4], &[6], &[5]], [&[7], &[8], &[9]]];

/// a theme as it is drawn
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Dress { pub like: usize, inks: Option<Inks>, hands: [u8; 10], pub still: bool, pub print: Print }
impl Default for Dress { fn default() -> Self { Dress::plain(0) } }
impl Dress {
    /// a look as it comes
    pub fn plain(like: usize) -> Dress { Dress { like, inks: None, hands: std::array::from_fn(|n| n as u8), still: false, print: PRINT } }
    /// and what of the theme had to be other than it says
    pub fn of(t: &Theme) -> (Dress, Vec<String>) {
        let (mut d, mut said) = (Dress { still: t.still, ..Dress::plain(t.like) }, vec![]);
        if t.colors.iter().chain(&t.map).any(Option::is_some) { let (i, s) = Inks::of(t); d.print = print(t, &i); (d.inks, said) = (t.colors.iter().any(Option::is_some).then_some(i), s) }
        for (part, family) in [(0, t.titles), (1, t.text), (2, t.text)] { if let Some(f) = family { for n in PARTS[t.like][part] { d.hands[usize::from(*n)] = FAMILY[f][part] } } }
        (d, said)
    }
    pub(super) fn tone(&self, t: Tone) -> Tone {
        if t.0 & SET != 0 { return Tone(t.0 & 0xffffff, t.1) }
        match self.inks.and_then(|i| i.instead(self.like, t.0)) { Some(c) => Tone(c, t.1), None => t }
    }
    pub(super) fn hand(&self, h: Hand) -> Hand { Hand(self.hands[usize::from(h.0)]) }
    /// the fonts it is drawn with (`letters::HANDS`)
    pub fn fonts(&self) -> Vec<u8> { let mut all: Vec<u8> = PARTS[self.like].iter().flat_map(|p| p.iter()).chain(&[0, 1]).map(|n| self.hands[usize::from(*n)]).collect(); all.sort_unstable(); all.dedup(); all }
    /// the colour Garage's room has, if it is not that of the vehicle
    pub fn room(&self) -> Option<[f32; 3]> { self.inks.filter(|_| self.like == 2).map(|i| { let [r, g, b, _] = Tone(i.page, 1.0).ink(); [r, g, b] }) }
    pub fn skin(&self, room: [f32; 3]) -> Skin { let s = three::skin(self.like, self.room().unwrap_or(room)); match self.inks { Some(i) if self.like > 0 => i.skin(s, self.like), _ => s } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn dress(v: serde_json::Value) -> (Dress, Vec<String>) { let (t, bad) = Theme::read(&v); assert!(bad.is_empty(), "{bad:?}"); Dress::of(&t.unwrap()) }
    #[test]
    fn a_look_alone_changes_nothing() {
        for (n, l) in piedmont_engine::theme::LIKE.iter().enumerate() { assert_eq!(dress(json!(l)), (Dress::plain(n), vec![])) }
        let d = Dress::plain(1);
        assert_eq!((d.tone(Tone(0x1f1b17, 0.5)), d.hand(Hand(7))), (Tone(0x1f1b17, 0.5), Hand(7)));
    }
    #[test]
    fn none_that_comes_with_the_engine_has_a_light_page() {
        for i in OWN { assert!(light(i.page) < 0.1, "{:06x}", i.page) }
        assert!(light(PRINT.ground) < 0.1);
    }
    /// whatever somebody chooses: what is written can be read, on the page, on the row in hand, on the raised parts
    #[test]
    fn it_can_be_read_whatever_is_chosen() {
        let some = ["#000000", "#ffffff", "#808080", "#ff0000", "#00ff66", "#1030c0", "#ffe000", "#7a5c3e"];
        for like in 0..4 {
            for page in some { for ink in some { for accent in some {
                let t = Theme { like, colors: [page, ink, ink, accent, accent, ink, accent, ink].map(|c| u32::from_str_radix(&c[1..], 16).ok()), ..Theme::default() };
                let (i, _) = Inks::of(&t);
                let what = || format!("{like} {page} {ink} {accent}: {i:06x?}");
                for c in [i.ink, i.soft, i.mark, i.warn] { assert!(contrast(c, i.page) >= LEAST - 0.02, "{}", what()) }
                assert!(contrast(i.on, i.accent) >= LEAST - 0.02, "{}", what());
            } } }
        }
        assert!(!dress(json!({ "like": "atlas", "colors": { "page": "#202020", "ink": "#222222" } })).1.is_empty());
        assert!(dress(json!({ "like": "atlas", "colors": { "page": "#10202c", "accent": "#0f6f9c", "mark": "#7cc7ee" } })).1.is_empty());
    }
    #[test]
    fn a_font_takes_the_part_of_the_looks_own() {
        let (d, _) = dress(json!({ "like": "atlas", "fonts": { "titles": "league gothic", "text": "barlow" } }));
        assert_eq!([0, 1, 2, 3].map(|h| d.hand(Hand(h)).0), [0, 1, 7, 8]);
        let (d, _) = dress(json!({ "fonts": { "text": "archivo" } }));
        assert_eq!([0, 1].map(|h| d.hand(Hand(h)).0), [6, 5]);
    }
    #[test]
    fn the_map_is_printed_on_the_page() {
        let (d, _) = dress(json!({ "like": "atlas", "map": { "water": "#123456", "route": "#00ffff" } }));
        assert_eq!((d.print.fills[4], d.print.lines[9], d.inks), (0x123456, 0x00ffff, None));
        let (d, _) = dress(json!({ "like": "atlas", "colors": { "page": "#101c2c" } }));
        assert!(contrast(d.print.ground, 0x101c2c) < 1.3 && d.print.names.iter().all(|c| contrast(*c, d.print.ground) >= LEAST));
    }
}
