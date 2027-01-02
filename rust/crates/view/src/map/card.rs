//! What stands over the map: what there is to find, how it is moved, what its colours and pictures are, where one is
//! going, and who made its data. All of it is drawn with the map's own triangles, and what can be pressed is given back.
use super::{cells::{FILLS, LINES, RAIL, STREET, AVENUE, HIGHWAY, WATER, WAY}, ink::{rgba, stunt, Mark, Kind, Pen, Side, DARK, LILAC, PALE, ROSE, SAND, SKY}, lens::Lens, Atlas, Hands, LONG};
use piedmont_engine::World;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Act { Close, North, Closer, Further, Back, See([f64; 2]), Go, Remove, Credits, Find, /** which of the lines under what is typed */ Found(usize) }
/// left, top, width and height, dots
pub struct Button { pub at: [f64; 4], pub act: Act }
impl Button { pub fn has(&self, p: [f64; 2]) -> bool { let [x, y, w, h] = self.at; p[0] >= x && p[1] >= y && p[0] < x + w && p[1] < y + h } }

const DIM: u32 = crate::style::SOFT.0;
/// points: from the edge of the screen
const EDGE: f64 = 20.0;
/// the places worth a line in the legend
const KEY: [(&str, &str); 12] = [("fuel", "Fuel"), ("repair", "Repairs"), ("food", "Food"), ("cafe", "Coffee"), ("shop", "Shop"), ("hotel", "Hotel"), ("park", "Park"), ("school", "School"), ("health", "Health"), ("police", "Police"), ("library", "Library"), ("theatre", "Theater")];
const ROADS: [(&str, u8, f64); 5] = [("Highway", HIGHWAY, 6.0), ("Main road", AVENUE, 4.0), ("Street", STREET, 3.0), ("Railway", RAIL, 2.0), ("Your way", WAY, 5.0)];

/// how far, for a person: "350 ft", "1.2 mi", or "110 m", "1.9 km"
pub fn far_text(m: f64, metric: bool) -> String {
    if metric { return if m < 1000.0 { format!("{:.0} m", (m / 5.0).round() * 5.0) } else if m < 16_000.0 { format!("{:.1} km", m / 1000.0) } else { format!("{:.0} km", m / 1000.0) } }
    let ft = m * 3.28084;
    if ft < 1000.0 { format!("{:.0} ft", (ft / 10.0).round() * 10.0) } else if m < 16_000.0 { format!("{:.1} mi", m / 1609.34) } else { format!("{:.0} mi", m / 1609.34) }
}
/// what a hand can do, and the short press and the long one
fn hints(h: Hands, teleport: bool) -> Vec<(&'static str, &'static str)> {
    let mut v = match h {
        Hands::Pad => vec![("L", "Move"), ("R", "Rotate, tilt"), ("LT RT", "Zoom"), ("X", "Set destination"), ("Hold X", "Teleport"), ("Y", "Center on you"), ("B", "Close")],
        Hands::Keys => vec![("WASD", "Move"), ("Q E", "Rotate"), ("R F", "Tilt"), ("+ -", "Zoom"), ("X", "Set destination"), ("Hold X", "Teleport"), ("0", "Center on you"), ("/", "Search"), ("Esc", "Close")],
        Hands::Mouse => vec![("Drag", "Move"), ("Right drag", "Rotate, tilt"), ("Wheel", "Zoom"), ("Click", "Set destination"), ("Hold", "Teleport"), ("/", "Search"), ("Esc", "Close")],
    };
    if !teleport { v.retain(|h| h.1 != "Teleport") }
    v
}
/// over the small one: whose drawing it is
pub fn small(p: &mut Pen, l: &Lens, next: Option<(bool, f64)>, metric: bool) {
    let u = p.u;
    if let Some((left, far)) = next {
        let s = far_text(far, metric);
        let (x, y, h) = (7.0 * u, 7.0 * u, 24.0 * u);
        p.panel(x, y, Pen::wide(&s, 13.0 * u) + 36.0 * u, h, rgba(SAND, 1.0));
        // an arrow that comes from below and goes that way
        let to = |a: f64, b: f64| [x + (14.0 + if left { a } else { -a }) * u, y + h / 2.0 + b * u];
        let ink = rgba(DARK, 1.0);
        p.poly(&[to(-8.0, -2.5), to(-1.5, -7.5), to(-1.5, 2.5)], ink);
        p.poly(&[to(-2.0, -4.0), to(5.0, -4.0), to(5.0, -1.0), to(-2.0, -1.0)], ink);
        p.poly(&[to(2.0, -4.0), to(5.0, -4.0), to(5.0, 7.0), to(2.0, 7.0)], ink);
        p.text(&s, x + 27.0 * u, y + h / 2.0, 13.0 * u, Side::Left, ink);
    }
    p.turned("© OpenStreetMap", l.w - 6.0 * u, l.h - 8.0 * u, 8.5 * u, 0.0, Side::Right, rgba(DIM, 0.8), Some((1.2 * u, rgba(0x1b1f22, 0.8))));
}
pub fn panels(p: &mut Pen, a: &Atlas, w: &World, marks: &[Mark]) -> Vec<Button> {
    let (u, l) = (p.u, &a.view);
    let (e, wide, high) = (EDGE * u, l.w, l.h);
    let mut out: Vec<Button> = vec![];
    let over = |b: [f64; 4]| a.hands == Hands::Mouse && Button { at: b, act: Act::Close }.has(a.mouse);
    let button = |p: &mut Pen, out: &mut Vec<Button>, at: [f64; 4], act: Act| { if over(at) { p.panel(at[0], at[1], at[2], at[3], rgba(0xffffff, 0.12)) } out.push(Button { at, act }) };
    let narrow = wide / u < 900.0 || high / u < 560.0;

    // the name of the place, and what there is to find
    let edge = Some((2.0 * u, rgba(0x1b1f22, 0.9)));
    if let Some(s) = &w.site { p.turned(&crate::menu::called(&s.name), e, e + 14.0 * u, 24.0 * u, 0.0, Side::Left, rgba(PALE, 1.0), edge) }
    let you = super::place(w).0;
    let here = a.squares.town(you.at);
    if let Some(city) = &here { p.turned(city, e, e + 36.0 * u, 14.0 * u, 0.0, Side::Left, rgba(PALE, 1.0), edge) }
    let rows = std::iter::once(("You", you.at, None)).chain(marks.iter().filter(|m| !m.label.is_empty() && !matches!(m.kind, Kind::Stunt | Kind::Air)).take(9).map(|m| (m.label.as_str(), m.at, Some((m.kind, m.icon)))));
    let top = if here.is_some() { 56.0 } else { 38.0 };
    if !narrow { for (i, (s, at, kind)) in rows.enumerate() {
        let (x, y) = (e - 8.0 * u, e + top * u + i as f64 * 31.0 * u);
        let s: String = s.chars().take(34).collect();
        button(p, &mut out, [x, y, Pen::wide(&s, 14.0 * u) + 42.0 * u, 30.0 * u], Act::See(at));
        let (cx, cy) = (x + 16.0 * u, y + 15.0 * u);
        match kind {
            None => p.poly(&[[cx, cy - 7.0 * u], [cx + 6.0 * u, cy + 6.0 * u], [cx - 6.0 * u, cy + 6.0 * u]], rgba(0xffffff, 1.0)),
            Some((Kind::Goal | Kind::Own | Kind::Other, _)) => { let r = 6.0 * u; p.poly(&[[cx, cy - r], [cx + r, cy], [cx, cy + r], [cx - r, cy]], rgba(SAND, 1.0)) }
            Some((_, pic)) if !pic.is_empty() => p.icon(pic, cx, cy, 18.0 * u, rgba(0xffffff, 1.0), Some((2.0 * u, rgba(0x1b1f22, 0.9)))),
            Some((k, _)) => p.disc(cx, cy, 5.0 * u, rgba(if k == Kind::Yours { 0xffffff } else { 0x7fd6a2 }, 1.0)),
        }
        p.turned(&s, x + 32.0 * u, cy, 14.0 * u, 0.0, Side::Left, rgba(PALE, 1.0), edge);
    } }

    finder(p, a, w, &mut out, narrow, &button);

    // north, closer, further, back
    let s = 40.0 * u;
    let (x, y) = (wide - e - s, high / 2.0 - 2.0 * s);
    p.board(x, y, s, 4.0 * s);
    for (i, act) in [Act::North, Act::Closer, Act::Further, Act::Back].into_iter().enumerate() {
        let b = [x, y + i as f64 * s, s, s];
        button(p, &mut out, b, act);
        let (cx, cy, ink) = (b[0] + s / 2.0, b[1] + s / 2.0, rgba(PALE, 1.0));
        match act {
            Act::North => {
                let (sn, cs) = (l.yaw - std::f64::consts::FRAC_PI_2).sin_cos();
                let to = |a: f64, b: f64| [cx + (a * cs - b * sn) * u, cy + (a * sn + b * cs) * u];
                p.poly(&[to(0.0, -14.0), to(4.5, -7.0), to(-4.5, -7.0)], rgba(SAND, 1.0));
                let n = to(0.0, 3.0);
                p.turned("N", n[0], n[1], 13.0 * u, l.yaw - std::f64::consts::FRAC_PI_2, Side::Middle, ink, None);
            }
            Act::Back => { p.ring(cx, cy, 8.0 * u, 2.0 * u, 1.0, ink); p.disc(cx, cy, 2.5 * u, ink) }
            a => { p.rect(cx - 7.0 * u, cy - u, 14.0 * u, 2.0 * u, ink); if a == Act::Closer { p.rect(cx - u, cy - 7.0 * u, 2.0 * u, 14.0 * u, ink) } }
        }
    }
    let b = [wide - e - s, e, s, s];
    p.board(b[0], b[1], s, s);
    button(p, &mut out, b, Act::Close);
    for a in [std::f64::consts::FRAC_PI_4, -std::f64::consts::FRAC_PI_4] {
        let ((sn, cs), cx, cy) = (a.sin_cos(), b[0] + s / 2.0, b[1] + s / 2.0);
        let to = |a: f64, b: f64| [cx + (a * cs - b * sn) * u, cy + (a * sn + b * cs) * u];
        p.poly(&[to(-8.0, -1.0), to(8.0, -1.0), to(8.0, 1.0), to(-8.0, 1.0)], rgba(PALE, 1.0));
    }

    // what is what; of the stunts and the aircraft those there are
    if !narrow {
        let mut kinds: Vec<(&str, &str, u32)> = w.stunts().into_iter().flat_map(|s| &s.list).filter_map(|f| stunt(&f.piece)).map(|(pic, s)| (pic, s, LILAC)).collect();
        kinds.extend(marks.iter().filter(|m| m.kind == Kind::Air).map(|m| (m.icon, match m.icon { "m-jet" => "Jet", "m-plane" => "Propeller plane", _ => "Helicopter" }, SKY)));
        kinds.sort_unstable();
        kinds.dedup();
        let (step, col, n) = (19.0 * u, 104.0 * u, ROADS.len() + 1 + KEY.len() + kinds.len());
        let (w_, h) = (2.0 * col + 24.0 * u, n.div_ceil(2) as f64 * step + 14.0 * u);
        let (x, y) = (wide - e - w_, high - e - h);
        p.board(x, y, w_, h);
        for i in 0..n {
            let (cx, cy) = (x + 14.0 * u + (i % 2) as f64 * col, y + 7.0 * u + ((i / 2) as f64 + 0.5) * step);
            let bar = |p: &mut Pen, h: f64, c: u32| p.rect(cx, cy - h * u / 2.0, 14.0 * u, h * u, rgba(c, 1.0));
            let word = if let Some((s, k, h)) = ROADS.get(i) { bar(p, *h, LINES[*k as usize].0); s } else if i == ROADS.len() { bar(p, 9.0, FILLS[WATER as usize]); "Water" } else if let Some((pic, s, c)) = i.checked_sub(ROADS.len() + 1 + KEY.len()).map(|i| kinds[i]) { p.disc(cx + 7.0 * u, cy, 8.0 * u, rgba(c, 1.0)); p.icon(pic, cx + 7.0 * u, cy, 11.5 * u, rgba(DARK, 1.0), None); s } else { let (pic, s) = KEY[i - ROADS.len() - 1]; p.icon(pic, cx + 7.0 * u, cy, 14.0 * u, rgba(0xc9d2cc, 1.0), None); s };
            p.text(word, cx + 21.0 * u, cy, 11.5 * u, Side::Left, rgba(DIM, 1.0));
        }
    }

    // what the hands can do
    let all = hints(a.hands, a.teleport);
    let each = |(k, s): &(&str, &str)| Pen::wide(k, 11.5 * u) + Pen::wide(s, 11.5 * u) + 34.0 * u;
    let all: Vec<_> = if wide / u < 760.0 { all.into_iter().take(3).collect() } else { all };
    let sum = all.iter().map(each).sum::<f64>() + 8.0 * u;
    // (in the middle, unless the legend is there)
    let x = ((wide - sum) / 2.0).min(wide - e - if narrow { 0.0 } else { 244.0 * u } - sum).max(e);
    let y = high - e - 30.0 * u;
    p.board(x, y, sum, 30.0 * u);
    let mut at = x + 12.0 * u;
    for h in &all {
        let k = Pen::wide(h.0, 11.5 * u);
        p.cap(at - 5.0 * u, y + 6.0 * u, k + 9.0 * u, 18.0 * u);
        p.text(h.0, at, y + 15.0 * u, 11.5 * u, Side::Left, rgba(PALE, 1.0));
        p.text(h.1, at + k + 11.0 * u, y + 15.0 * u, 11.5 * u, Side::Left, rgba(DIM, 1.0));
        at += each(h);
    }

    // where one is going
    let mut y = y - 54.0 * u;
    if let Some(g) = a.goal {
        let far = far_text((g[0] - you.at[0]).hypot(g[1] - you.at[1]), w.wishes.metric);
        let s = match &a.guide.follow { Some(f) => format!("{} by road", far_text(f.left(), w.wishes.metric)), None if a.guide.none => format!("{far} away, no road goes there"), None => format!("{far} away") };
        let s = a.squares.town(g).map_or(s.clone(), |city| format!("{city} · {s}"));
        let (t, go, no) = (Pen::wide(&s, 14.0 * u), if a.teleport { Pen::wide("Teleport", 13.0 * u) + 24.0 * u } else { 0.0 }, Pen::wide("Remove", 13.0 * u) + 24.0 * u);
        let w_ = 38.0 * u + t + 14.0 * u + go + no + 6.0 * u;
        let x = (wide - w_) / 2.0;
        p.board(x, y, w_, 42.0 * u);
        p.icon("pin", x + 20.0 * u, y + 21.0 * u, 18.0 * u, rgba(ROSE, 1.0), None);
        p.text(&s, x + 36.0 * u, y + 21.0 * u, 14.0 * u, Side::Left, rgba(PALE, 1.0));
        let mut at = x + 38.0 * u + t + 14.0 * u;
        if a.teleport {
            p.panel(at, y + 6.0 * u, go, 30.0 * u, rgba(SAND, 1.0));
            button(p, &mut out, [at, y + 6.0 * u, go, 30.0 * u], Act::Go);
            p.text("Teleport", at + go / 2.0, y + 21.0 * u, 13.0 * u, Side::Middle, rgba(DARK, 1.0));
            at += go;
        }
        button(p, &mut out, [at, y + 6.0 * u, no, 30.0 * u], Act::Remove);
        p.text("Remove", at + no / 2.0, y + 21.0 * u, 13.0 * u, Side::Middle, rgba(PALE, 1.0));
        y -= 50.0 * u;
    }
    let said = if a.traveling() { Some("Traveling ...") } else { a.news.as_ref().map(|n| n.0.as_str()).or(a.squares.why.as_ref().map(|_| "The map could not be loaded")) };
    if let Some(s) = said { let w_ = Pen::wide(s, 14.0 * u) + 28.0 * u; p.board((wide - w_) / 2.0, y, w_, 40.0 * u); p.text(s, wide / 2.0, y + 20.0 * u, 14.0 * u, Side::Middle, rgba(SAND, 1.0)) }

    credits(p, a, &mut out, narrow, &button);

    // where a mark would go, for a hand without a pointer; and how long a press still has to be
    let c = [wide / 2.0, high / 2.0];
    if a.hands != Hands::Mouse { p.ring(c[0], c[1], 11.0 * u, 5.0 * u, 1.0, rgba(0x000000, 0.6)); p.ring(c[0], c[1], 11.0 * u, 2.0 * u, 1.0, rgba(0xffffff, 1.0)) }
    if let Some(h) = a.press.as_ref().filter(|h| a.teleport && !h.spent && h.t > 0.12) {
        p.ring(h.at[0], h.at[1], 20.0 * u, 6.0 * u, 1.0, rgba(0x000000, 0.45));
        p.ring(h.at[0], h.at[1], 20.0 * u, 4.0 * u, (h.t / LONG).min(1.0), rgba(SAND, 1.0));
    }
    out
}
/// the field at the top, and what is found under it
fn finder(p: &mut Pen, a: &Atlas, w: &World, out: &mut Vec<Button>, narrow: bool, button: Press) {
    let (u, f, wide) = (p.u, &a.find, a.view.w);
    let (e, h) = (EDGE * u, 34.0 * u);
    let w_ = (380.0 * u).min(wide - 2.0 * e - 50.0 * u);
    let (x, mut y) = (if narrow { e } else { (wide - w_) / 2.0 }, if narrow { e + 34.0 * u } else { e });
    let ink = |c: u32| rgba(c, 1.0);
    p.board(x, y, w_, h);
    if f.open { p.rect(x + 8.0 * u, y + h - 4.0 * u, w_ - 16.0 * u, 1.5 * u, ink(SAND)) }
    button(p, out, [x, y, w_, h], Act::Find);
    let mid = y + h / 2.0;
    if f.text.is_empty() && !f.open { p.text("Search for a street or place", x + 14.0 * u, mid, 14.0 * u, Side::Left, ink(DIM)) }
    else { p.text(&f.text, x + 14.0 * u, mid, 14.0 * u, Side::Left, ink(PALE)) }
    if !f.open { if a.hands != Hands::Pad { p.text("/", x + w_ - 14.0 * u, mid, 14.0 * u, Side::Right, ink(DIM)) } return }
    p.rect(x + 16.0 * u + Pen::wide(&f.text, 14.0 * u), mid - 9.0 * u, 1.5 * u, 18.0 * u, ink(SAND));
    y += h + 6.0 * u;
    let reads = a.squares.index.is_none() || a.squares.reads();
    let says = if f.text.is_empty() { Some("Searches this map only. Nothing is sent online") } else if f.bare { Some("No building has that number. Without it:") } else if !f.hits.is_empty() { None } else if reads { Some("Searching ...") } else if a.squares.part { Some("No results. Part of this map did not load") } else { Some("No results on this map") };
    let row = 30.0 * u;
    let high = f.hits.len() as f64 * row + if says.is_some() { row } else { 0.0 };
    p.board(x, y, w_, high);
    if let Some(s) = says { p.text(s, x + 14.0 * u, y + row / 2.0, 12.0 * u, Side::Left, ink(DIM)); y += row }
    let me = super::place(w).0.at;
    for (i, n) in f.hits.iter().enumerate() {
        if i == f.pick { p.panel(x, y, w_, row, rgba(0xffffff, 0.14)) }
        button(p, out, [x, y, w_, row], Act::Found(i));
        let far = far_text((n.at[0] - me[0]).hypot(n.at[1] - me[1]), w.wishes.metric);
        let right = if n.about.is_empty() { far } else { format!("{}   {far}", cut(&n.about, 11.5 * u, w_ * 0.35)) };
        let room = w_ - 40.0 * u - Pen::wide(&right, 11.5 * u);
        p.text(&cut(&n.name, 13.5 * u, room), x + 14.0 * u, y + row / 2.0, 13.5 * u, Side::Left, ink(PALE));
        p.text(&right, x + w_ - 14.0 * u, y + row / 2.0, 11.5 * u, Side::Right, ink(DIM));
        y += row
    }
}
/// as much of a line as there is room for
fn cut(s: &str, size: f64, room: f64) -> String {
    if Pen::wide(s, size) <= room { return s.into() }
    let mut t: String = s.into();
    while !t.is_empty() && Pen::wide(&t, size) + Pen::wide("...", size) > room { t.pop(); }
    t.trim_end().to_string() + "..."
}
type Press<'a> = &'a dyn Fn(&mut Pen, &mut Vec<Button>, [f64; 4], Act);
/// who made the data, at the bottom left: a line, those who ask to be named, or everybody
fn credits(p: &mut Pen, a: &Atlas, out: &mut Vec<Button>, narrow: bool, button: Press) {
    let (u, all) = (p.u, a.credits());
    if all.is_empty() { return }
    let mut rows: Vec<(String, u32)> = match a.credits {
        0 => vec![],
        1 => all.iter().filter(|c| c.asked).map(|c| (if c.licence.is_empty() { c.line.clone() } else { format!("{} ({})", c.line, c.licence) }, DIM)).collect(),
        _ => all.iter().flat_map(|c| [(c.what.to_string(), PALE), (format!("  {}{}", c.line, if c.licence.is_empty() { String::new() } else { format!(" ({})", c.licence) }), DIM)]).collect(),
    };
    rows.push((match a.credits { 0 => "© OpenStreetMap contributors · Credits", 1 => "All sources", _ => "Close" }.into(), SAND));
    let step = 17.0 * u;
    let (w, h) = (rows.iter().map(|r| Pen::wide(&r.0, 11.0 * u)).fold(0.0, f64::max) + 20.0 * u, rows.len() as f64 * step + 10.0 * u);
    // (on a narrow screen it is over the hints)
    let (x, y) = (EDGE * u, p_low(a, u, narrow || a.credits > 0) - h);
    p.board(x, y, w, h);
    for (i, (s, ink)) in rows.iter().enumerate() { p.text(s, x + 10.0 * u, y + 5.0 * u + (i as f64 + 0.5) * step, 11.0 * u, Side::Left, rgba(*ink, 1.0)) }
    button(p, out, [x, y + h - step - 5.0 * u, w, step + 5.0 * u], Act::Credits);
}
fn p_low(a: &Atlas, u: f64, narrow: bool) -> f64 { a.view.h - EDGE * u - if narrow || a.view.w / u < 1700.0 { 38.0 * u } else { 0.0 } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_long_name_is_cut() { assert_eq!(cut("Elm", 10.0, 500.0), "Elm"); let s = cut("A very long name of a place", 10.0, 80.0); assert!(s.ends_with("...") && s.len() < 20 && Pen::wide(&s, 10.0) <= 80.0) }
    #[test]
    fn how_far_as_people_say_it() { assert_eq!([30.0, 304.0, 3218.7, 48_280.0].map(|m| far_text(m, false)), ["100 ft", "1000 ft", "2.0 mi", "30 mi"]); assert_eq!([31.0, 1_240.0, 48_280.0].map(|m| far_text(m, true)), ["30 m", "1.2 km", "48 km"]) }
}
